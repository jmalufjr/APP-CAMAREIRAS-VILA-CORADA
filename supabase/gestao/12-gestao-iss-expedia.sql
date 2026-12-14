-- 12-gestao-iss-expedia.sql
-- Area Gestao: ISS NO REPASSE DA EXPEDIA. A Expedia tira a comissao do total, soma o ISS ao liquido e transfere
-- esse valor: repasse na conta = liquido + ISS. A Stays so informa o liquido.
-- ARQUIVO ESCRITO A MAO (nao sai do gerador do baseline). Migration ADITIVA e IDEMPOTENTE: pode rodar de novo sem
-- efeito (add column if not exists, create or replace); roda num banco em que gestao JA TEM DADOS.
--
-- O que faz, sempre e so dentro do schema gestao:
--   * acrescenta ota_settlement_items.iss_cents (bigint, padrao 0, nunca negativo). Linhas existentes ficam com 0,
--     ou seja, nenhum lote ja gravado muda de valor;
--   * troca o corpo de gestao.mutate_ota_batch (mesma assinatura, mesmas permissoes):
--       save:    le iss_cents de cada linha. Linha SEM a chave iss_cents mantem o ISS que a reserva ja tinha neste
--                lote (assim o agrupamento automatico, a retirada de reserva cancelada e a tela da reserva, que nao
--                conhecem o ISS, nao o apagam). ISS maior que zero so e aceito na Expedia: INVALID_BATCH_AMOUNT;
--       receive: a entrada criada pelo lote vale a soma de (liquido + ISS); cada hospedagem continua recebendo so o
--                proprio liquido, e o ISS fica na entrada sem destino. Entrada ja existente tem de valer liquido + ISS.
--   net_cents continua sendo gross - commission (o liquido da hospedagem). Nada mais muda.
-- O que NAO faz: nao toca em public, auth nem storage; nao altera nenhuma outra funcao, gatilho ou linha; nao apaga nada.
--
-- COMO APLICAR: o arquivo ja abre e fecha a propria transacao (begin; ... commit;). Aplicar o conteudo que esta no
-- git (fim de linha LF). O codigo da area funciona antes deste arquivo: sem a coluna, todo ISS vale 0.
-- Desfazer (so se nenhum ISS tiver sido gravado): recriar mutate_ota_batch pelo 01-gestao-estrutura.sql e
--   alter table gestao.ota_settlement_items drop column iss_cents;
begin;
set local client_encoding = 'UTF8';
set local search_path = '';
set local lock_timeout = '10s';
set local gestao.transacao_do_12 = 'aberta';

do $guarda$
begin
  if to_regclass('public.ota_settlement_batches') is not null or to_regclass('public.profiles') is null then
    raise exception 'GESTAO_BANCO_ERRADO (12): este nao e um banco do sistema hospedeiro; nada foi feito';
  end if;
  if coalesce(current_setting('gestao.transacao_do_12', true), '') <> 'aberta' then
    raise exception 'GESTAO_12_FORA_DE_TRANSACAO: aplicar o arquivo inteiro, com o begin e o commit dele; nada foi criado';
  end if;
  if to_regclass('gestao.ota_settlement_items') is null or to_regprocedure('gestao.mutate_ota_batch(uuid,uuid,integer,uuid,text,jsonb,text,text)') is null then
    raise exception 'GESTAO_12_SEM_SCHEMA: os lotes OTA nao estao aplicados neste banco; nada foi feito';
  end if;
  if current_user <> 'postgres' then
    raise exception 'GESTAO_12_PAPEL_ERRADO: a sessao esta como %, e o dono do schema tem de ser postgres; nada foi criado', current_user;
  end if;
end
$guarda$;


-- =====================================================================================================================
-- 1. Coluna
-- =====================================================================================================================

alter table gestao.ota_settlement_items add column if not exists iss_cents bigint not null default 0;

do $coluna$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'gestao.ota_settlement_items'::regclass
      and conname = 'ota_settlement_items_iss_cents_check') then
    alter table gestao.ota_settlement_items add constraint ota_settlement_items_iss_cents_check check (iss_cents >= 0);
  end if;
end
$coluna$;

comment on column gestao.ota_settlement_items.iss_cents is 'ISS que a OTA (so Expedia) soma ao liquido no repasse. Repasse na conta = net_cents + iss_cents.';


-- =====================================================================================================================
-- 2. Funcao
-- =====================================================================================================================

create or replace function gestao.mutate_ota_batch(target_property uuid, target_batch uuid, expected_version integer, request_key uuid, action_name text, payload jsonb, actor_name text, reason_text text)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'gestao'
as $function$
declare b gestao.ota_settlement_batches; old_state jsonb; new_state jsonb; previous gestao.ota_settlement_history;
 request_doc jsonb; line jsonb; c gestao.stay_charges; r gestao.financial_receipts; target_id uuid; receipt_key uuid;
 gross bigint; commission bigint; net bigint; iss bigint; total numeric; distributions jsonb; own_receipt boolean;
begin
 if request_key is null or actor_name is null or length(actor_name) not between 1 and 160 or reason_text is null or length(trim(reason_text)) not between 3 and 300
 or action_name is null or action_name not in ('save','receive','reverse','cancel') or expected_version is null then raise exception 'INVALID_BATCH'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_property::text||':ota-ledger',0));
 request_doc:=jsonb_build_object('batch',target_batch,'version',expected_version,'action',action_name,'payload',payload,'actor',actor_name,'reason',reason_text);
 select * into previous from gestao.ota_settlement_history where property_id=target_property and request_id=request_key;
 if found then
   if previous.request_payload<>request_doc then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
   return previous.batch_id;
 end if;
 if target_batch is null then
   if action_name<>'save' or expected_version<>0 then raise exception 'INVALID_BATCH'; end if;
   insert into gestao.ota_settlement_batches(property_id,title,channel,expected_date)
     values(target_property,payload->>'title',payload->>'channel',(payload->>'expected_date')::date) returning * into b;
 else
   select * into b from gestao.ota_settlement_batches where property_id=target_property and id=target_batch for update;
   if not found then raise exception 'BATCH_NOT_FOUND'; end if;
   if b.version<>expected_version then raise exception 'BATCH_CONFLICT'; end if;
 end if;
 target_id:=b.id;
 old_state:=jsonb_build_object('batch',to_jsonb(b),'items',(select coalesce(jsonb_agg(to_jsonb(i)),'[]') from gestao.ota_settlement_items i where batch_id=b.id and active));
 if action_name='save' then
   if b.status<>'open' then raise exception 'BATCH_NOT_OPEN'; end if;
   if jsonb_typeof(payload->'items') is distinct from 'array' or jsonb_array_length(payload->'items')>50 then raise exception 'INVALID_BATCH'; end if;
   update gestao.ota_settlement_batches set title=payload->>'title',channel=payload->>'channel',expected_date=(payload->>'expected_date')::date where id=b.id;
   update gestao.ota_settlement_items set active=false where batch_id=b.id and active;
   perform id from gestao.stay_charges where property_id=target_property and id in(select (j->>'charge_id')::uuid from jsonb_array_elements(payload->'items') j) order by id for update;
   for line in select * from jsonb_array_elements(payload->'items') loop
     select * into c from gestao.stay_charges where property_id=target_property and id=(line->>'charge_id')::uuid;
     if not found or c.source<>'stays' or c.kind<>'lodging' or c.collection_mode<>'ota' or c.status<>'active' or c.distributed_cents<>0 then raise exception 'BATCH_CHARGE_UNAVAILABLE'; end if;
     if c.amount_cents<>(line->>'source_cents')::bigint then raise exception 'BATCH_CHARGE_CHANGED'; end if;
     if exists(select 1 from gestao.ota_settlement_items where property_id=target_property and charge_id=c.id and active) then raise exception 'CHARGE_IN_BATCH'; end if;
     commission:=(line->>'commission_cents')::bigint;
     gross:=c.amount_cents + case when payload->>'channel'='expedia' then commission else 0 end;
     net:=gross-commission;
     if commission is null or commission<0 or net<=0 then raise exception 'INVALID_BATCH_AMOUNT'; end if;
     -- ISS: a linha que traz a chave decide; a que nao traz mantem o ISS desta reserva neste lote (so na Expedia).
     if line ? 'iss_cents' then
       if jsonb_typeof(line->'iss_cents') is distinct from 'number' or not (line->>'iss_cents' ~ '^[0-9]+$') then raise exception 'INVALID_BATCH_AMOUNT'; end if;
       iss:=(line->>'iss_cents')::bigint;
       if iss>0 and payload->>'channel'<>'expedia' then raise exception 'INVALID_BATCH_AMOUNT'; end if;
     elsif payload->>'channel'='expedia' then
       select coalesce(max((x->>'iss_cents')::bigint),0) into iss from jsonb_array_elements(old_state->'items') x where x->>'charge_id'=c.id::text;
     else
       iss:=0;
     end if;
     insert into gestao.ota_settlement_items(property_id,batch_id,charge_id,source_cents,gross_cents,commission_cents,net_cents,iss_cents)
       values(target_property,b.id,c.id,c.amount_cents,gross,commission,net,iss);
   end loop;
   if exists(select 1 from gestao.ota_settlement_items where batch_id=b.id and active having sum(gross_cents)>9007199254740991 or sum(commission_cents)>9007199254740991 or sum(net_cents+iss_cents)>9007199254740991) then raise exception 'INVALID_BATCH_AMOUNT'; end if;
 elsif action_name='receive' then
   if b.status<>'open' then raise exception 'BATCH_NOT_OPEN'; end if;
   -- A entrada vale o que cai na conta (liquido + ISS); a hospedagem recebe so o proprio liquido.
   select sum(net_cents+iss_cents),jsonb_agg(jsonb_build_object('charge_id',charge_id,'amount_cents',net_cents) order by charge_id)
     into total,distributions from gestao.ota_settlement_items where batch_id=b.id and active;
   if total is null or total<=0 or total>9007199254740991 then raise exception 'BATCH_EMPTY'; end if;
   receipt_key:=nullif(payload->>'receipt_id','')::uuid; own_receipt:=receipt_key is null;
   if own_receipt then
     insert into gestao.financial_receipts(property_id,effective_date,amount_cents,method,financial_account,description,source,source_key,last_modified_by,last_modified_reason)
       values(target_property,(payload->>'effective_date')::date,total::bigint,'bank_transfer',payload->>'account',left('Lote OTA · '||b.title,200),'manual','ota-batch:'||request_key,actor_name,reason_text) returning * into r;
   else
     select * into r from gestao.financial_receipts where property_id=target_property and id=receipt_key for update;
     if not found or r.status not in ('unmatched','reconciled') or r.amount_cents<>total or r.distributed_cents<>0 or r.method<>'bank_transfer'
       or exists(select 1 from gestao.ota_settlement_batches where property_id=target_property and receipt_id=r.id) then raise exception 'BATCH_RECEIPT_MISMATCH'; end if;
   end if;
   perform c2.id from gestao.stay_charges c2 join gestao.ota_settlement_items i on i.charge_id=c2.id and i.property_id=c2.property_id
     where i.batch_id=b.id and i.active order by c2.id for update of c2;
   if exists(select 1 from gestao.ota_settlement_items i join gestao.stay_charges c2 on c2.id=i.charge_id where i.batch_id=b.id and i.active
     and (c2.amount_cents<>i.source_cents or c2.distributed_cents<>0 or c2.status<>'active')) then raise exception 'BATCH_CHARGE_CHANGED'; end if;
   perform gestao.replace_receipt_distributions_core(target_property,r.id,r.distribution_version,request_key,distributions,actor_name,reason_text);
   update gestao.ota_settlement_batches set status='received',receipt_id=r.id,receipt_created=own_receipt where id=b.id;
 elsif action_name='reverse' then
   if b.status<>'received' then raise exception 'BATCH_NOT_RECEIVED'; end if;
   select * into r from gestao.financial_receipts where property_id=target_property and id=b.receipt_id for update;
   if r.status='reconciled' then raise exception 'BATCH_REOPEN_RECEIPT'; end if;
   update gestao.ota_settlement_batches set status='open',receipt_id=null,receipt_created=false where id=b.id;
   perform gestao.replace_receipt_distributions_core(target_property,r.id,r.distribution_version,request_key,'[]',actor_name,reason_text);
   if b.receipt_created then update gestao.financial_receipts set status='cancelled',cancelled_at=now(),last_modified_by=actor_name,last_modified_reason=reason_text where id=r.id; end if;
 else
   if b.status<>'open' then raise exception 'BATCH_NOT_OPEN'; end if;
   update gestao.ota_settlement_items set active=false where batch_id=b.id and active;
   update gestao.ota_settlement_batches set status='cancelled' where id=b.id;
 end if;
 update gestao.ota_settlement_batches set version=version+1,updated_at=now() where id=b.id;
 new_state:=jsonb_build_object('batch',(select to_jsonb(x) from gestao.ota_settlement_batches x where id=b.id),'items',(select coalesce(jsonb_agg(to_jsonb(i)),'[]') from gestao.ota_settlement_items i where batch_id=b.id and active));
 insert into gestao.ota_settlement_history(property_id,batch_id,request_id,request_payload,action,reason,actor,before_state,after_state)
   values(target_property,b.id,request_key,request_doc,action_name,reason_text,actor_name,old_state,new_state);
 return b.id;
end $function$;

do $guarda$
declare
  v_com_cr bigint;
begin
  select count(*) into v_com_cr from pg_proc p
    where p.pronamespace = 'gestao'::regnamespace and position(chr(13) in p.prosrc) > 0 and p.proname = 'mutate_ota_batch';
  if v_com_cr > 0 then
    raise exception 'GESTAO_12_FIM_DE_LINHA: a funcao entrou com CR (fim de linha do Windows); transacao abortada, nada foi criado. Aplicar o conteudo do git';
  end if;
end
$guarda$;

commit;
