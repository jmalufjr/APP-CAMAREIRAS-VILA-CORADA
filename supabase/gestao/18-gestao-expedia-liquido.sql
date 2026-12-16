-- 18-gestao-expedia-liquido.sql
-- Area Gestao: O LIQUIDO DA EXPEDIA E O QUE CAI NA CONTA. O 12 somava o ISS ao liquido da Stays e a entrada do lote
-- saia maior que o credito no banco. A conta certa, conferida em todos os lotes ja pagos, e:
--     liquido (Stays) = hospedagem - comissao + ISS        e        ISS = 5% de (hospedagem - comissao) = liquido / 21
-- Da comissao informada saem, sozinhos, o ISS e a hospedagem.
-- ARQUIVO ESCRITO A MAO (nao sai do gerador do baseline). IDEMPOTENTE: pode rodar de novo sem efeito.
--
-- O que faz, sempre e so dentro do schema gestao:
--   * cria gestao.expedia_iss_cents(liquido): o ISS que esta dentro do liquido;
--   * troca a regra de ota_settlement_items: net_cents = gross_cents - commission_cents + iss_cents;
--   * troca o corpo de gestao.mutate_ota_batch (mesma assinatura, mesmas permissoes): no save da Expedia calcula ISS e
--     hospedagem (um iss_cents vindo da tela e ignorado); no receive a entrada vale a soma dos liquidos;
--   * troca o corpo de gestao.save_reservation_price_book (mesma assinatura): ao mudar o liquido de uma reserva em lote
--     aberto da Expedia, recalcula ISS e hospedagem;
--   * corrige as linhas ativas da Expedia: hospedagem recalculada; ISS calculado so onde nao havia ISS informado.
-- O que NAO faz: nao muda o liquido de nenhuma reserva; nao altera entradas nem conciliacoes ja gravadas (as entradas
-- dos lotes ja recebidos sao corrigidas a parte); nao toca em public, auth nem storage; nao apaga nada.
--
-- COMO APLICAR: o arquivo ja abre e fecha a propria transacao (begin; ... commit;). Aplicar o conteudo que esta no
-- git (fim de linha LF), ANTES de publicar o codigo: a tela antiga continua funcionando com a funcao nova.
begin;
set local client_encoding = 'UTF8';
set local search_path = '';
set local lock_timeout = '10s';
set local gestao.transacao_do_18 = 'aberta';

do $guarda$
begin
  if to_regclass('public.ota_settlement_batches') is not null or to_regclass('public.profiles') is null then
    raise exception 'GESTAO_BANCO_ERRADO (18): este nao e um banco do sistema hospedeiro; nada foi feito';
  end if;
  if coalesce(current_setting('gestao.transacao_do_18', true), '') <> 'aberta' then
    raise exception 'GESTAO_18_FORA_DE_TRANSACAO: aplicar o arquivo inteiro, com o begin e o commit dele; nada foi criado';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'gestao' and table_name = 'ota_settlement_items' and column_name = 'iss_cents')
    or to_regprocedure('gestao.save_reservation_price_book(uuid,jsonb,integer,uuid,jsonb,text,text,jsonb)') is null then
    raise exception 'GESTAO_18_SEM_O_12: aplicar antes o 12-gestao-iss-expedia.sql; nada foi feito';
  end if;
  if current_user <> 'postgres' then
    raise exception 'GESTAO_18_PAPEL_ERRADO: a sessao esta como %, e o dono do schema tem de ser postgres; nada foi criado', current_user;
  end if;
end
$guarda$;


-- =====================================================================================================================
-- 1. ISS dentro do liquido
-- =====================================================================================================================

create or replace function gestao.expedia_iss_cents(net_amount bigint)
 returns bigint
 language sql
 immutable
 set search_path to ''
as $function$ select round(net_amount / 21.0)::bigint $function$;
revoke all on function gestao.expedia_iss_cents(bigint) from public, anon, authenticated;
grant execute on function gestao.expedia_iss_cents(bigint) to service_role;


-- =====================================================================================================================
-- 2. Regra e linhas
-- =====================================================================================================================

lock table gestao.ota_settlement_items in share row exclusive mode;
alter table gestao.ota_settlement_items drop constraint if exists ota_settlement_items_check;

with certo as (
  select i.id, case when i.iss_cents > 0 then i.iss_cents else gestao.expedia_iss_cents(i.net_cents) end as iss
    from gestao.ota_settlement_items i join gestao.ota_settlement_batches b on b.id = i.batch_id
    where b.channel = 'expedia' and i.active
)
update gestao.ota_settlement_items i set iss_cents = certo.iss, gross_cents = i.net_cents - certo.iss + i.commission_cents
  from certo where certo.id = i.id
    and (i.iss_cents <> certo.iss or i.gross_cents <> i.net_cents - certo.iss + i.commission_cents);

alter table gestao.ota_settlement_items add constraint ota_settlement_items_check
  check (net_cents = gross_cents - commission_cents + iss_cents);

comment on column gestao.ota_settlement_items.iss_cents is 'ISS que a Expedia repassa, ja dentro do liquido: net_cents = gross_cents - commission_cents + iss_cents. O que cai na conta e net_cents.';


-- =====================================================================================================================
-- 3. Funcoes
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
     -- Expedia: a Stays traz o liquido, que e o que cai na conta. O ISS (5% sobre hospedagem - comissao) sai dele e a
     -- comissao completa a hospedagem. Nas outras OTAs a Stays traz a hospedagem e a comissao sai dela.
     iss:=case when payload->>'channel'='expedia' then gestao.expedia_iss_cents(c.amount_cents) else 0 end;
     net:=case when payload->>'channel'='expedia' then c.amount_cents else c.amount_cents-commission end;
     gross:=net-iss+commission;
     if commission is null or commission<0 or net<=0 then raise exception 'INVALID_BATCH_AMOUNT'; end if;
     insert into gestao.ota_settlement_items(property_id,batch_id,charge_id,source_cents,gross_cents,commission_cents,net_cents,iss_cents)
       values(target_property,b.id,c.id,c.amount_cents,gross,commission,net,iss);
   end loop;
   if exists(select 1 from gestao.ota_settlement_items where batch_id=b.id and active having sum(gross_cents)>9007199254740991 or sum(commission_cents)>9007199254740991 or sum(net_cents)>9007199254740991) then raise exception 'INVALID_BATCH_AMOUNT'; end if;
 elsif action_name='receive' then
   if b.status<>'open' then raise exception 'BATCH_NOT_OPEN'; end if;
   -- A entrada vale o que cai na conta: o liquido. O ISS da Expedia ja esta dentro dele.
   select sum(net_cents),jsonb_agg(jsonb_build_object('charge_id',charge_id,'amount_cents',net_cents) order by charge_id)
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

create or replace function gestao.save_reservation_price_book(target_property uuid, snapshot jsonb, expected_revision integer, request_key uuid, desired_items jsonb, actor_name text, reason_text text, client_input jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'gestao'
AS $function$
declare
  charge gestao.stay_charges;
  item gestao.ota_settlement_items;
  batch gestao.ota_settlement_batches;
  prior gestao.reservation_price_history;
  before_state jsonb;
  after_state jsonb;
  lodging_total numeric;
  resulting integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(target_property::text||':ota-ledger',0));
  select * into prior from gestao.reservation_price_history
    where property_id=target_property and request_id=request_key;
  if found then
    return gestao.save_reservation_price_book_core(target_property,snapshot,expected_revision,
      request_key,desired_items,actor_name,reason_text,client_input);
  end if;
  if jsonb_typeof(desired_items) is distinct from 'array' then raise exception 'INVALID_PRICING'; end if;
  select coalesce(sum((value->>'amountCents')::numeric) filter(where value->>'kind'='lodging'),0)
    into lodging_total from jsonb_array_elements(desired_items);
  select * into charge from gestao.stay_charges
    where property_id=target_property and source='stays' and source_key=snapshot->>'source_key' for update;
  if not found or charge.amount_cents=lodging_total then
    return gestao.save_reservation_price_book_core(target_property,snapshot,expected_revision,
      request_key,desired_items,actor_name,reason_text,client_input);
  end if;
  select i.* into item from gestao.ota_settlement_items i
    where i.property_id=target_property and i.charge_id=charge.id and i.active for update;
  if not found then
    return gestao.save_reservation_price_book_core(target_property,snapshot,expected_revision,
      request_key,desired_items,actor_name,reason_text,client_input);
  end if;
  select * into batch from gestao.ota_settlement_batches
    where property_id=target_property and id=item.batch_id for update;
  if not found or batch.channel<>'expedia' or batch.status<>'open'
    or charge.collection_mode<>'ota' or charge.distributed_cents<>0
    or lodging_total<=0 or lodging_total>9007199254740991
    or lodging_total+item.commission_cents>9007199254740991
  then raise exception 'BATCH_LOCKED'; end if;
  before_state:=jsonb_build_object('batch',to_jsonb(batch),'items',(
    select coalesce(jsonb_agg(to_jsonb(i)),'[]'::jsonb)
      from gestao.ota_settlement_items i where i.property_id=target_property and i.batch_id=batch.id and i.active));
  -- The existing price-book and charge guards only allow a changed amount
  -- outside an active batch. Hide this one line inside the same transaction,
  -- then restore it with the new amount before commit. No other session sees it.
  update gestao.ota_settlement_items set active=false where id=item.id;
  resulting:=gestao.save_reservation_price_book_core(target_property,snapshot,expected_revision,
    request_key,desired_items,actor_name,reason_text,client_input);
  if not exists(select 1 from gestao.stay_charges c where c.property_id=target_property
    and c.id=charge.id and c.amount_cents=lodging_total and c.distributed_cents=0)
  then raise exception 'BATCH_CHARGE_CHANGED'; end if;
  update gestao.ota_settlement_items set source_cents=lodging_total::bigint,
    iss_cents=gestao.expedia_iss_cents(lodging_total::bigint),
    gross_cents=lodging_total::bigint-gestao.expedia_iss_cents(lodging_total::bigint)+item.commission_cents,
    net_cents=lodging_total::bigint,active=true where id=item.id;
  update gestao.ota_settlement_batches set version=version+1,updated_at=now() where id=batch.id;
  after_state:=jsonb_build_object('batch',(
    select to_jsonb(b) from gestao.ota_settlement_batches b where b.id=batch.id),'items',(
    select coalesce(jsonb_agg(to_jsonb(i)),'[]'::jsonb)
      from gestao.ota_settlement_items i where i.property_id=target_property and i.batch_id=batch.id and i.active));
  insert into gestao.ota_settlement_history(property_id,batch_id,request_id,request_payload,action,reason,actor,before_state,after_state)
    values(target_property,batch.id,request_key,
      jsonb_build_object('reservation',snapshot->>'reservation_external_id','source','price_book',
        'previous_lodging_cents',item.source_cents,'lodging_cents',lodging_total),
      'price_adjust',reason_text,actor_name,before_state,after_state);
  return resulting;
end $function$;

do $guarda$
declare
  v_com_cr bigint;
begin
  select count(*) into v_com_cr from pg_proc p
    where p.pronamespace = 'gestao'::regnamespace and position(chr(13) in p.prosrc) > 0
      and p.proname in ('mutate_ota_batch', 'save_reservation_price_book', 'expedia_iss_cents');
  if v_com_cr > 0 then
    raise exception 'GESTAO_18_FIM_DE_LINHA: a funcao entrou com CR (fim de linha do Windows); transacao abortada, nada foi criado. Aplicar o conteudo do git';
  end if;
end
$guarda$;

commit;
