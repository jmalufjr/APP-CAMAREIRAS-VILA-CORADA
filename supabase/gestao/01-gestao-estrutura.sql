-- 01-gestao-estrutura.sql
-- Area Gestao: cria o schema "gestao" com a estrutura final do sistema de origem (vila-corada@00ec988), sem o legado.
-- ARQUIVO GERADO por migracao/tools/gerar-baseline.mjs a partir do dump de estrutura da origem. Nao editar a mao.
-- Conteudo: 4 enums, 4 sequences (2 CREATE SEQUENCE + 2 colunas identity), 38 tabelas, 307 constraints
-- (55 chaves estrangeiras), 107 indices, 48 funcoes (41 security definer), 19 gatilhos, RLS ligado nas 38 tabelas, 0 politicas.
-- Nao cria nada fora de gestao, nao concede nada a ninguem (os privilegios estao no 02) e nao copia dado nenhum.
--
-- COMO APLICAR: 01 e 02 juntos, em UMA transacao (begin; ... commit;), depois do 00 (ver README.md).
-- O primeiro bloco abaixo e a guarda, e e ele que cria o schema: confere o banco (sentinela), a transacao aberta e o papel,
-- e so entao roda "create schema gestao" SEM "if not exists" (se o schema ja existir, falha de proposito). Se a guarda
-- abortar, o schema nao e criado e todos os comandos seguintes falham por falta dele, mesmo num cliente que nao para no erro.
set local client_encoding = 'UTF8';
set local check_function_bodies = false;
set local search_path = '';
set local gestao.transacao_do_01_e_02 = 'aberta';

do $guarda$
begin
  -- guarda de banco certo (so leitura de catalogo): este arquivo nunca roda no banco do sistema de origem
  if to_regclass('public.ota_settlement_batches') is not null or to_regclass('public.profiles') is null then
    raise exception 'GESTAO_BANCO_ERRADO (01): este nao e um banco do sistema hospedeiro; nada foi feito';
  end if;
  if to_regclass('public.room_bills') is null and coalesce(current_setting('gestao.guarda_sem_room_bills', true), '') <> 'sim' then
    raise exception 'GESTAO_BANCO_ERRADO (01): falta a tabela room_bills do sistema hospedeiro; nada foi feito (em banco de estrutura antiga: set local gestao.guarda_sem_room_bills = ''sim'' na mesma transacao)';
  end if;
  -- fora de transacao o "set local" acima nao vale: a marca nao chega aqui
  if coalesce(current_setting('gestao.transacao_do_01_e_02', true), '') <> 'aberta' or current_setting('check_function_bodies') <> 'off' then
    raise exception 'GESTAO_01_FORA_DE_TRANSACAO: aplicar 01 e 02 dentro de uma unica transacao (begin; ... commit;); nada foi criado';
  end if;
  -- o arquivo nao troca o dono de nada: o dono de tudo e quem executa, e tem de ser o mesmo do sistema de origem
  if current_user <> 'postgres' then
    raise exception 'GESTAO_01_PAPEL_ERRADO: a sessao esta como %, e o dono do schema tem de ser postgres; nada foi criado', current_user;
  end if;
  execute 'create schema gestao';
end
$guarda$;

comment on schema gestao is 'Area Gestao. Origem: vila-corada@00ec988. Nunca conceder USAGE a anon/authenticated.';


CREATE TYPE "gestao"."app_user_role" AS ENUM (
    'administrator',
    'operator',
    'viewer'
);


CREATE TYPE "gestao"."manual_transaction_origin" AS ENUM (
    'cash',
    'pix',
    'debit_card',
    'credit_card',
    'virtual_card',
    'payment_link',
    'ota',
    'other'
);


CREATE TYPE "gestao"."manual_transaction_status" AS ENUM (
    'received',
    'pending',
    'canceled'
);


CREATE TYPE "gestao"."reservation_transaction_history_action" AS ENUM (
    'created',
    'updated',
    'deleted',
    'synced'
);


CREATE FUNCTION "gestao"."append_automatic_ota_batch"("target_property" "uuid", "target_key" "text", "target_title" "text", "target_channel" "text", "target_date" "date", "request_key" "uuid", "candidate_items" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $_$
declare
  b gestao.ota_settlement_batches;
  line jsonb;
  c gestao.stay_charges;
  existing_items jsonb := '[]'::jsonb;
  desired_items jsonb := '[]'::jsonb;
  pending_ids uuid[] := array[]::uuid[];
  item_count integer := 0;
  added integer := 0;
  result_batch_id uuid;
  commission bigint;
  confirmed boolean;
begin
  if target_property is null or request_key is null or target_channel not in ('booking','airbnb','decolar','expedia')
    or target_key is null or target_key !~ '^(booking|airbnb|decolar|expedia):[0-9]{4}-[0-9]{2}(-[0-9]{2})?:[0-9]+$'
    or split_part(target_key, ':', 1) <> target_channel
    or target_title is null or length(target_title) not between 2 and 120
    or target_date is null or jsonb_typeof(candidate_items) is distinct from 'array'
    or jsonb_array_length(candidate_items)>2000 then raise exception 'INVALID_BATCH'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_property::text||':ota-ledger',0));
  select * into b from gestao.ota_settlement_batches
    where property_id=target_property and automation_key=target_key for update;
  if found and b.status<>'open' then
    return jsonb_build_object('state','locked','added',0,'full',true);
  end if;
  if found then
    select coalesce(jsonb_agg(jsonb_build_object(
      'charge_id',i.charge_id,'source_cents',i.source_cents,
      'commission_cents',i.commission_cents) order by i.charge_id),'[]'::jsonb),count(*)
      into existing_items,item_count
      from gestao.ota_settlement_items i where i.property_id=target_property and i.batch_id=b.id and i.active;
    select coalesce(array_agg(i.charge_id),'{}'::uuid[]) into pending_ids
      from gestao.ota_settlement_items i where i.property_id=target_property
        and i.batch_id=b.id and i.active and not i.commission_confirmed;
  end if;
  desired_items:=existing_items;
  for line in select * from jsonb_array_elements(candidate_items) loop
    exit when item_count>=50;
    if line->>'charge_id' is null or line->>'source_cents' is null
      or jsonb_typeof(line->'commission_confirmed') is distinct from 'boolean' then raise exception 'INVALID_BATCH'; end if;
    confirmed:=(line->>'commission_confirmed')::boolean;
    commission:=coalesce((line->>'commission_cents')::bigint,0);
    select * into c from gestao.stay_charges where property_id=target_property
      and id=(line->>'charge_id')::uuid for update;
    if not found or c.source<>'stays' or c.kind<>'lodging' or c.collection_mode<>'ota'
      or c.status<>'active' or c.distributed_cents<>0 or c.amount_cents<>(line->>'source_cents')::bigint
      or commission<0 or (target_channel<>'expedia' and commission>=c.amount_cents)
      or exists(select 1 from gestao.ota_settlement_items i where i.property_id=target_property and i.charge_id=c.id)
    then continue; end if;
    desired_items:=desired_items||jsonb_build_array(jsonb_build_object(
      'charge_id',c.id,'source_cents',c.amount_cents,'commission_cents',commission));
    if not confirmed then pending_ids:=array_append(pending_ids,c.id); end if;
    item_count:=item_count+1;
    added:=added+1;
  end loop;
  if added=0 then return jsonb_build_object('state','unchanged','added',0,'full',item_count>=50); end if;
  if b.id is null then
    insert into gestao.ota_settlement_batches(property_id,title,channel,expected_date,automation_key)
      values(target_property,target_title,target_channel,target_date,target_key) returning * into b;
  end if;
  result_batch_id:=gestao.mutate_ota_batch(target_property,b.id,b.version,request_key,'save',
    jsonb_build_object('title',b.title,'channel',b.channel,'expected_date',b.expected_date,'items',desired_items),
    'Sistema Vila Corada','Agrupamento automático de hospedagens por regra da OTA');
  update gestao.ota_settlement_items set commission_confirmed=false
    where property_id=target_property and batch_id=result_batch_id and active and charge_id=any(pending_ids);
  update gestao.ota_settlement_history h set after_state=jsonb_set(h.after_state,'{items}',
    (select coalesce(jsonb_agg(to_jsonb(i)),'[]'::jsonb) from gestao.ota_settlement_items i
      where i.property_id=target_property and i.batch_id=result_batch_id and i.active))
    where h.property_id=target_property and h.request_id=request_key;
  return jsonb_build_object('state','updated','added',added,'full',item_count>=50);
end $_$;


CREATE FUNCTION "gestao"."associate_consumption_account"("target_property" "uuid", "target_account" "uuid", "expected_revision" integer, "review_snapshot" "jsonb", "charge_snapshot" "jsonb", "actor_name" "text") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare next_revision integer; cancelled_charge gestao.stay_charges; before_charge jsonb;
begin
  if target_property is null or target_account is null or actor_name is null
    or expected_revision is null or expected_revision < 0
    or nullif(review_snapshot->>'reservation_external_id', '') is null
    or nullif(review_snapshot->>'reservation_reference', '') is null
    or (charge_snapshot is not null and (
      charge_snapshot->>'account_id' is distinct from target_account::text
      or charge_snapshot->>'reservation_external_id' is distinct from review_snapshot->>'reservation_external_id'
      or charge_snapshot->>'reservation_reference' is distinct from review_snapshot->>'reservation_reference'
      or charge_snapshot->>'source_version' is distinct from review_snapshot->>'source_version'
      or charge_snapshot->>'amount_cents' is distinct from review_snapshot->>'source_total_cents'))
    then raise exception 'CONSUMPTION_ACTION_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_property::text || ':consumption-account:' || target_account::text, 0));
  if exists(select 1 from gestao.consumption_account_exclusions
    where property_id = target_property and account_id = target_account and excluded)
    then raise exception 'CONSUMPTION_EXCLUDED'; end if;
  if charge_snapshot is not null then
    select * into cancelled_charge from gestao.stay_charges where property_id = target_property
      and source = 'consumption_api' and source_key = 'consumption-account:' || target_account::text for update;
    if cancelled_charge.status = 'cancelled' then
      if cancelled_charge.distributed_cents <> 0 then raise exception 'CONSUMPTION_HAS_DISTRIBUTION'; end if;
      before_charge := to_jsonb(cancelled_charge);
      update gestao.stay_charges set status = 'active', revision = revision + 1, updated_at = now()
        where id = cancelled_charge.id;
      insert into gestao.stay_charge_history(property_id, charge_id, before_state, after_state, actor)
        select target_property, cancelled_charge.id, before_charge, to_jsonb(c), actor_name
        from gestao.stay_charges c where c.id = cancelled_charge.id;
    end if;
    perform gestao.import_consumption_account_charge(target_property, charge_snapshot, actor_name);
  end if;
  next_revision := gestao.review_consumption_account(target_property, target_account, 'link',
    expected_revision, review_snapshot, actor_name, 'Conta associada à reserva no painel de consumo');
  return next_revision;
end $$;


CREATE FUNCTION "gestao"."audit_reservation_invoice"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if tg_op = 'UPDATE' then
    if old.property_id <> new.property_id or old.reservation_external_id <> new.reservation_external_id
      or old.dps_number <> new.dps_number or (old.status = 'issued' and new.status <> 'cancelled') or new.revision <> old.revision + 1 then
      raise exception 'INVOICE_IMMUTABLE';
    end if;
    if not ((old.status in ('draft','rejected') and new.status in ('draft','submitting'))
      or (old.status in ('submitting','unknown') and new.status in ('unknown','rejected','issued'))
      or (old.status='issued' and new.status='cancelled') or (old.status='cancelled' and new.status='draft')) then
      raise exception 'INVOICE_TRANSITION_INVALID';
    end if;
    if old.status in ('submitting','unknown','issued') and (new.amount_cents <> old.amount_cents or new.snapshot_hash <> old.snapshot_hash) then
      raise exception 'INVOICE_SUBMITTED_IMMUTABLE';
    end if;
    if old.status='cancelled' and new.status='draft' then
      new.dps_number := nextval('gestao.reservation_invoices_dps_number_seq');
      new.number := null;
      new.scope := 'total';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;


CREATE FUNCTION "gestao"."backfill_stays_transaction_guest_names"("items" "jsonb") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare
  updated_count integer;
begin
  with incoming as (
    select source_key, nullif(guest_name, '') as guest_name
    from jsonb_to_recordset(items) as source(source_key text, guest_name text)
  ), updated as (
    update gestao.reservation_transactions transaction
    set guest_name = incoming.guest_name,
        description = format('Entrada · %s · reserva %s', incoming.guest_name, transaction.reservation_reference),
        updated_at = now()
    from incoming
    where transaction.source = 'stays'
      and transaction.deleted_at is null
      and transaction.source_key = incoming.source_key
      and incoming.guest_name is not null
      and transaction.guest_name is null
    returning transaction.id
  )
  select count(*) into updated_count from updated;
  return updated_count;
end;
$$;


CREATE FUNCTION "gestao"."backfill_stays_transaction_guest_names_by_reservation"("items" "jsonb") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare
  updated_count integer;
begin
  with incoming as (
    select reservation_external_id, nullif(guest_name, '') as guest_name
    from jsonb_to_recordset(items) as source(reservation_external_id text, guest_name text)
  ), updated as (
    update gestao.reservation_transactions transaction
    set guest_name = incoming.guest_name,
        description = format('Entrada · %s · reserva %s', incoming.guest_name, transaction.reservation_reference),
        updated_at = now()
    from incoming
    where transaction.source = 'stays'
      and transaction.deleted_at is null
      and transaction.reservation_external_id = incoming.reservation_external_id
      and incoming.guest_name is not null
      and transaction.guest_name is null
    returning transaction.id
  )
  select count(*) into updated_count from updated;
  return updated_count;
end;
$$;


CREATE FUNCTION "gestao"."bump_receipt_distribution_version"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
begin
  if tg_op = 'INSERT' then
    if new.distributed_cents <> 0 or new.distribution_version <> 0 then raise exception 'DISTRIBUTION_COUNTER_MISMATCH'; end if;
    return new;
  end if;
  if new.id <> old.id or new.property_id <> old.property_id then raise exception 'IMMUTABLE_RECEIPT_IDENTITY'; end if;
  if new.distributed_cents <> (select coalesce(sum(amount_cents), 0) from gestao.receipt_distributions
    where property_id = old.property_id and receipt_id = old.id and status = 'active') then
    raise exception 'DISTRIBUTION_COUNTER_MISMATCH';
  end if;
  new.distribution_version := old.distribution_version + 1;
  return new;
end $$;


CREATE FUNCTION "gestao"."create_reservation_financial_receipt"("target_property" "uuid", "reservation_external_id_text" "text", "request_key" "uuid", "receipt_data" "jsonb", "desired_items" "jsonb", "actor_name" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $_$
declare
  existing gestao.financial_receipts;
  target_id uuid;
  line jsonb;
  charge gestao.stay_charges;
  receipt_amount bigint;
  item_total numeric;
begin
  if target_property is null or request_key is null or actor_name is null or length(actor_name) not between 1 and 160
    or reservation_external_id_text is null or length(reservation_external_id_text) not between 1 and 120
    or jsonb_typeof(receipt_data) is distinct from 'object'
    or coalesce(receipt_data->>'effective_date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or coalesce(receipt_data->>'amount_cents', '') !~ '^[1-9][0-9]*$'
    or coalesce(receipt_data->>'method', '') not in ('bank_transfer','pix','cash','other')
    or length(coalesce(receipt_data->>'financial_account', '')) not between 2 and 120
    or length(coalesce(receipt_data->>'description', '')) > 200
    or jsonb_typeof(desired_items) is distinct from 'array' or jsonb_array_length(desired_items) not between 1 and 50
  then raise exception 'INVALID_RESERVATION_RECEIPT'; end if;
  perform (receipt_data->>'effective_date')::date;
  if (receipt_data->>'amount_cents')::numeric > 9007199254740991 then raise exception 'INVALID_RESERVATION_RECEIPT'; end if;
  receipt_amount := (receipt_data->>'amount_cents')::bigint;
  if exists (select 1 from jsonb_array_elements(desired_items) i where jsonb_typeof(i) is distinct from 'object'
    or coalesce(i->>'charge_id','') !~ '^[0-9a-f-]{36}$'
    or coalesce(i->>'amount_cents','') !~ '^[1-9][0-9]*$'
    or coalesce(i->>'revision','') !~ '^[0-9]+$')
    or (select count(distinct i->>'charge_id') from jsonb_array_elements(desired_items) i) <> jsonb_array_length(desired_items)
  then raise exception 'INVALID_RESERVATION_RECEIPT'; end if;
  select coalesce(sum((i->>'amount_cents')::numeric),0) into item_total from jsonb_array_elements(desired_items) i;
  if item_total <> receipt_amount then raise exception 'RECEIPT_DISTRIBUTION_MISMATCH'; end if;

  perform pg_advisory_xact_lock(hashtextextended(target_property::text || ':ota-ledger',0));
  select * into existing from gestao.financial_receipts where property_id=target_property and source='manual'
    and source_key='manual:' || request_key::text for update;
  if found then
    if existing.effective_date is distinct from (receipt_data->>'effective_date')::date
      or existing.amount_cents <> receipt_amount or existing.method <> receipt_data->>'method'
      or existing.financial_account <> receipt_data->>'financial_account'
      or existing.description is distinct from receipt_data->>'description'
      or existing.status='cancelled' or existing.distributed_cents <> receipt_amount
      or (select count(*) from gestao.receipt_distributions d where d.property_id=target_property
        and d.receipt_id=existing.id and d.status='active') <> jsonb_array_length(desired_items)
      or exists (select 1 from jsonb_array_elements(desired_items) i where not exists (
        select 1 from gestao.receipt_distributions d join gestao.stay_charges c
          on c.id=d.charge_id and c.property_id=d.property_id
        where d.property_id=target_property and d.receipt_id=existing.id and d.status='active'
          and d.charge_id=(i->>'charge_id')::uuid and d.amount_cents=(i->>'amount_cents')::bigint
          and c.reservation_external_id=reservation_external_id_text))
    then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return existing.id;
  end if;

  for line in select value from jsonb_array_elements(desired_items) order by value->>'charge_id' loop
    select * into charge from gestao.stay_charges where property_id=target_property
      and id=(line->>'charge_id')::uuid for update;
    if not found or charge.reservation_external_id<>reservation_external_id_text
      or charge.status<>'active' or charge.collection_mode<>'direct'
      or charge.revision<>(line->>'revision')::integer
      or charge.amount_cents-charge.distributed_cents<(line->>'amount_cents')::bigint
    then raise exception 'RESERVATION_DIRECT_BALANCE_INSUFFICIENT'; end if;
  end loop;
  insert into gestao.financial_receipts(property_id,effective_date,amount_cents,method,financial_account,
    external_reference,description,source,source_key,last_modified_by,last_modified_reason)
  values(target_property,(receipt_data->>'effective_date')::date,receipt_amount,receipt_data->>'method',
    receipt_data->>'financial_account',null,receipt_data->>'description','manual',
    'manual:' || request_key::text,actor_name,'Entrada e distribuição na reserva') returning id into target_id;
  perform gestao.replace_receipt_distributions(target_property,target_id,0,request_key,
    (select jsonb_agg(jsonb_build_object('charge_id',i->>'charge_id','amount_cents',(i->>'amount_cents')::bigint))
      from jsonb_array_elements(desired_items) i), actor_name,'Distribuição imediata na reserva');
  return target_id;
end $_$;


CREATE FUNCTION "gestao"."financial_account_balances"("target_property" "uuid") RETURNS TABLE("account_id" "uuid", "balance_cents" numeric)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
  select a.id, a.opening_balance_cents::numeric + coalesce(sum(m.amount_cents),0)
  from gestao.financial_accounts a left join gestao.financial_account_movements m
    on m.property_id=a.property_id and m.account_id=a.id
  where a.property_id=target_property group by a.id, a.opening_balance_cents
$$;


CREATE FUNCTION "gestao"."guard_consumption_review_link_before_finalize"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
begin
  if new.state = 'finalized' then
    if tg_op = 'INSERT' then raise exception 'CONSUMPTION_NOT_LINKED'; end if;
    if old.state = 'unlinked' then raise exception 'CONSUMPTION_NOT_LINKED'; end if;
  end if;
  return new;
end $$;


CREATE FUNCTION "gestao"."guard_finalized_consumption_charge"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
begin
  if old.source = 'consumption_api' and exists(
    select 1 from gestao.consumption_account_reviews r where r.property_id = old.property_id
      and r.account_id::text = replace(old.source_key, 'consumption-account:', '') and r.state = 'finalized'
  ) then raise exception 'CONSUMPTION_FINALIZED'; end if;
  return coalesce(new, old);
end $$;


CREATE FUNCTION "gestao"."guard_finalized_consumption_distribution"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
begin
  if exists(select 1 from gestao.stay_charges c join gestao.consumption_account_reviews r
      on r.property_id = c.property_id and r.account_id::text = replace(c.source_key, 'consumption-account:', '')
      where c.id = old.charge_id and c.property_id = old.property_id
        and c.source = 'consumption_api' and r.state = 'finalized')
  then raise exception 'CONSUMPTION_FINALIZED'; end if;
  return coalesce(new, old);
end $$;


CREATE FUNCTION "gestao"."guard_finalized_consumption_receipt"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
begin
  if old.status = 'reconciled' and (new.status <> 'reconciled' or new.amount_cents <> old.amount_cents)
    and exists(select 1 from gestao.receipt_distributions d join gestao.stay_charges c
      on c.id = d.charge_id and c.property_id = d.property_id
      join gestao.consumption_account_reviews r on r.property_id = c.property_id
        and r.account_id::text = replace(c.source_key, 'consumption-account:', '')
      where d.property_id = old.property_id and d.receipt_id = old.id and d.status = 'active'
        and c.source = 'consumption_api' and r.state = 'finalized')
  then raise exception 'CONSUMPTION_FINALIZED'; end if;
  return new;
end $$;


CREATE FUNCTION "gestao"."guard_ota_batch_pending_commission"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
begin
  if new.status='received' and old.status is distinct from 'received' and exists (
    select 1 from gestao.ota_settlement_items i
    where i.property_id=new.property_id and i.batch_id=new.id and i.active and not i.commission_confirmed
  ) then raise exception 'BATCH_COMMISSION_PENDING'; end if;
  return new;
end $$;


CREATE FUNCTION "gestao"."guard_ota_receipt"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
begin
 if exists(select 1 from gestao.ota_settlement_batches where property_id=old.property_id and receipt_id=old.id and status='received')
 and (new.amount_cents<>old.amount_cents or new.effective_date<>old.effective_date or new.method<>old.method
   or new.financial_account<>old.financial_account or new.status='cancelled' or new.distributed_cents<>old.distributed_cents) then raise exception 'BATCH_LOCKED'; end if;
 return new;
end $$;


CREATE FUNCTION "gestao"."import_bank_statement"("target_property" "uuid", "target_account" "uuid", "file_digest" "text", "statement_format" "text", "date_from" "date", "date_to" "date", "actor_name" "text", "statement_rows" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $_$
declare batch_id uuid; item jsonb; added integer := 0; total integer; existing_rows integer;
begin
  if auth.role() <> 'service_role' then raise exception 'BANK_IMPORT_FORBIDDEN'; end if;
  total := jsonb_array_length(statement_rows);
  if total not between 1 and 5000 or file_digest !~ '^[a-f0-9]{64}$' or statement_format not in ('ofx','xlsx')
    or length(btrim(actor_name)) not between 1 and 100 or date_from > date_to then raise exception 'BANK_IMPORT_INVALID'; end if;
  perform 1 from gestao.financial_accounts where id=target_account and property_id=target_property and kind='bank' and active=true for update;
  if not found then raise exception 'BANK_ACCOUNT_UNAVAILABLE'; end if;
  select id, inserted_rows into batch_id, existing_rows from gestao.bank_statement_imports
    where property_id=target_property and account_id=target_account and file_hash=file_digest;
  if batch_id is not null then return jsonb_build_object('importId',batch_id,'inserted',0,'duplicates',total,'alreadyImported',true); end if;
  insert into gestao.bank_statement_imports(property_id,account_id,file_hash,format,period_from,period_to,total_rows,inserted_rows,imported_by)
    values(target_property,target_account,file_digest,statement_format,date_from,date_to,total,0,actor_name) returning id into batch_id;
  for item in select value from jsonb_array_elements(statement_rows) loop
    if (item->>'sourceKey') !~ '^[a-f0-9]{64}$' or (item->>'postedOn')::date not between date_from and date_to
      or length(item->>'description') not between 1 and 300 or (item->>'amountCents')::bigint = 0
      then raise exception 'BANK_IMPORT_INVALID'; end if;
    insert into gestao.bank_statement_entries(property_id,account_id,import_id,source_key,fitid_hash,posted_on,amount_cents,description,document_number,bank_type)
      values(target_property,target_account,batch_id,item->>'sourceKey',item->>'fitidHash',(item->>'postedOn')::date,
        (item->>'amountCents')::bigint,item->>'description',item->>'documentNumber',item->>'bankType')
      on conflict (property_id,account_id,source_key) do nothing;
    if found then added := added + 1; end if;
  end loop;
  update gestao.bank_statement_imports set inserted_rows=added where id=batch_id;
  return jsonb_build_object('importId',batch_id,'inserted',added,'duplicates',total-added,'alreadyImported',false);
end;
$_$;


CREATE FUNCTION "gestao"."import_consumption_account_charge"("target_property" "uuid", "snapshot" "jsonb", "actor_name" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $_$
declare existing gestao.stay_charges; charge_id uuid; previous jsonb; source_key_text text;
  source_revision integer; charge_amount bigint; effective_amount bigint; moving boolean; incoming_items jsonb;
begin
  if target_property is null or actor_name is null or length(actor_name) not between 1 and 160
    or snapshot->>'account_id' is null or snapshot->>'reservation_external_id' is null
    or snapshot->>'reservation_reference' is null or snapshot->>'listing_name' is null
    or snapshot->>'source_version' is null or snapshot->>'amount_cents' is null
    or snapshot->>'competence_date' is null or snapshot->>'source_observed_at' is null
    or length(coalesce(snapshot->>'review_reason', '')) not between 10 and 300 then
    raise exception 'INVALID_CONSUMPTION_CHARGE';
  end if;
  if length(snapshot->>'account_id') > 100 or length(snapshot->>'reservation_external_id') > 120
    or length(snapshot->>'reservation_reference') > 120 or length(snapshot->>'listing_name') > 160
    or length(coalesce(snapshot->>'source_reservation_external_id', '')) > 120
    or (snapshot->>'source_version') !~ '^[0-9]{1,9}$'
    or (snapshot->>'amount_cents') !~ '^[0-9]{1,15}$' then raise exception 'INVALID_CONSUMPTION_CHARGE'; end if;
  incoming_items := snapshot->'items';
  if incoming_items is null or jsonb_typeof(incoming_items) <> 'array'
    or jsonb_array_length(incoming_items) < 1 or jsonb_array_length(incoming_items) > 200 then
    raise exception 'INVALID_CONSUMPTION_CHARGE'; end if;
  if exists(select 1 from jsonb_array_elements(incoming_items) item where jsonb_typeof(item) <> 'object'
    or length(coalesce(item->>'id', '')) not between 1 and 120
    or length(btrim(coalesce(item->>'description', ''))) not between 1 and 200
    or coalesce(item->>'category', '') not in ('minibar', 'pool_bar')
    or coalesce(item->>'quantity', '') !~ '^[0-9]{1,6}$'
    or coalesce(item->>'totalCents', '') !~ '^[0-9]{1,15}$'
    or coalesce(item->>'serviceChargeCents', '') !~ '^[0-9]{1,15}$') then
    raise exception 'INVALID_CONSUMPTION_CHARGE'; end if;
  if (select count(*) from jsonb_array_elements(incoming_items)) <>
     (select count(distinct item->>'id') from jsonb_array_elements(incoming_items) item) then
    raise exception 'INVALID_CONSUMPTION_CHARGE'; end if;
  source_revision := (snapshot->>'source_version')::integer;
  charge_amount := (snapshot->>'amount_cents')::bigint;
  if source_revision < 1 or charge_amount < 1 or charge_amount > 9007199254740991
    or (select sum((item->>'totalCents')::numeric) from jsonb_array_elements(incoming_items) item) <> charge_amount then
    raise exception 'INVALID_CONSUMPTION_CHARGE'; end if;
  source_key_text := 'consumption-account:' || (snapshot->>'account_id');
  perform pg_advisory_xact_lock(hashtextextended(target_property::text || ':' || source_key_text, 0));
  select * into existing from gestao.stay_charges where property_id = target_property
    and source = 'consumption_api' and source_key = source_key_text for update;
  if found then
    if existing.kind <> 'consumption' or existing.collection_mode <> 'direct' or existing.status <> 'active'
      or existing.source_version !~ '^[0-9]{1,9}$' then raise exception 'CONSUMPTION_IDENTITY_CONFLICT'; end if;
    if existing.source_version::integer > source_revision then raise exception 'CONSUMPTION_STALE_VERSION'; end if;
    if existing.source_version::integer = source_revision and
      (existing.source_amount_cents <> charge_amount or
       (existing.source_items is not null and existing.source_items <> incoming_items)) then
      raise exception 'CONSUMPTION_VERSION_CONFLICT'; end if;
    moving := existing.reservation_external_id <> snapshot->>'reservation_external_id';
    if moving and existing.distributed_cents > 0 then raise exception 'CONSUMPTION_MOVE_DISTRIBUTED'; end if;
    effective_amount := case when existing.local_items is null then charge_amount else existing.amount_cents end;
    if effective_amount < existing.distributed_cents then raise exception 'CHARGE_BELOW_DISTRIBUTED'; end if;
    if not moving and existing.reservation_reference = snapshot->>'reservation_reference'
      and existing.source_version::integer = source_revision
      and existing.source_items = incoming_items
      and existing.source_reservation_external_id is not distinct from nullif(snapshot->>'source_reservation_external_id', '') then
      return existing.id;
    end if;
    previous := to_jsonb(existing); charge_id := existing.id;
    update gestao.stay_charges set reservation_external_id = snapshot->>'reservation_external_id',
      reservation_reference = snapshot->>'reservation_reference', listing_name = snapshot->>'listing_name',
      amount_cents = effective_amount, source_amount_cents = charge_amount, source_items = incoming_items,
      source_version = source_revision::text, source_observed_at = (snapshot->>'source_observed_at')::timestamptz,
      competence_date = case when existing.local_items is null then (snapshot->>'competence_date')::date else existing.competence_date end,
      source_reservation_external_id = nullif(snapshot->>'source_reservation_external_id', ''),
      review_reason = snapshot->>'review_reason', reviewed_by = actor_name, reviewed_at = now(),
      revision = revision + 1, updated_at = now() where id = charge_id;
  else
    insert into gestao.stay_charges(property_id, reservation_external_id, reservation_reference, listing_name,
      kind, source, source_key, source_version, source_observed_at, description, collection_mode,
      amount_cents, source_amount_cents, source_items, competence_date,
      source_reservation_external_id, review_reason, reviewed_by, reviewed_at)
    values(target_property, snapshot->>'reservation_external_id', snapshot->>'reservation_reference',
      snapshot->>'listing_name', 'consumption', 'consumption_api', source_key_text,
      source_revision::text, (snapshot->>'source_observed_at')::timestamptz,
      'Consumo integrado do app', 'direct', charge_amount, charge_amount, incoming_items,
      (snapshot->>'competence_date')::date,
      nullif(snapshot->>'source_reservation_external_id', ''), snapshot->>'review_reason', actor_name, now())
    returning id into charge_id;
  end if;
  insert into gestao.stay_charge_history(property_id, charge_id, before_state, after_state, actor)
    select target_property, charge_id, previous, to_jsonb(c), actor_name from gestao.stay_charges c where c.id = charge_id;
  return charge_id;
end $_$;


CREATE FUNCTION "gestao"."independent_finance_ready"() RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'gestao'
    AS $$ select true $$;


CREATE FUNCTION "gestao"."independent_receipt_totals"("target_property_id" "uuid", "filter_date_from" "date" DEFAULT NULL::"date", "filter_date_to" "date" DEFAULT NULL::"date", "filter_method" "text" DEFAULT NULL::"text", "filter_status" "text" DEFAULT NULL::"text") RETURNS TABLE("item_count" bigint, "amount_cents" bigint, "reconciled_cents" bigint, "divergent_count" bigint)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'gestao'
    AS $$
  select count(*), coalesce(sum(r.amount_cents),0)::bigint,
    coalesce(sum(case when r.status='reconciled' then r.amount_cents else 0 end),0)::bigint,
    count(*) filter(where r.status='divergent')
  from gestao.financial_receipts r
  where r.property_id=target_property_id and r.status<>'cancelled'
    and (filter_date_from is null or r.effective_date>=filter_date_from)
    and (filter_date_to is null or r.effective_date<=filter_date_to)
    and (filter_method is null or r.method=filter_method)
    and (filter_status is null or r.status=filter_status)
$$;


CREATE FUNCTION "gestao"."independent_revenue_totals"("target_property_id" "uuid", "filter_channel" "text" DEFAULT NULL::"text", "filter_reservation" "text" DEFAULT NULL::"text", "filter_listing" "text" DEFAULT NULL::"text", "filter_competence_from" "date" DEFAULT NULL::"date", "filter_competence_to" "date" DEFAULT NULL::"date", "filter_expected_from" "date" DEFAULT NULL::"date", "filter_expected_to" "date" DEFAULT NULL::"date", "filter_status" "text" DEFAULT NULL::"text") RETURNS TABLE("item_count" bigint, "gross_cents" bigint, "commission_cents" bigint, "deduction_cents" bigint, "net_expected_cents" bigint, "platform_confirmed_cents" bigint, "commission_pending_count" bigint)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'gestao'
    AS $$
  select count(*), coalesce(sum(r.gross_cents),0)::bigint,
    coalesce(sum(r.commission_cents),0)::bigint, coalesce(sum(r.deduction_cents),0)::bigint,
    coalesce(sum(r.net_expected_cents),0)::bigint,
    coalesce(sum(case when r.platform_status='confirmed' then r.gross_cents else 0 end),0)::bigint,
    count(*) filter(where r.commission_cents is null)
  from gestao.reservation_receivables r
  where r.property_id=target_property_id and r.status not in ('cancelled','reversed')
    and (filter_channel is null or r.channel=filter_channel)
    and (filter_reservation is null or r.reservation_reference ilike '%'||filter_reservation||'%')
    and (filter_listing is null or r.listing_external_id=filter_listing)
    and (filter_competence_from is null or r.competence_date>=filter_competence_from)
    and (filter_competence_to is null or r.competence_date<=filter_competence_to)
    and (filter_expected_from is null or r.expected_payment_date>=filter_expected_from)
    and (filter_expected_to is null or r.expected_payment_date<=filter_expected_to)
    and (filter_status is null or r.status=filter_status)
$$;


CREATE FUNCTION "gestao"."ingest_fiscal_adn_batch"("target_property" "uuid", "target_environment" "text", "expected_nsu" bigint, "payload" "jsonb") RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $_$
declare
  current_nsu bigint;
  previous_nsu bigint;
  entry jsonb;
  item_nsu bigint;
  item_count integer;
begin
  if auth.role() <> 'service_role' then raise exception 'FISCAL_FORBIDDEN'; end if;
  if target_property is null or not exists(select 1 from gestao.properties where id = target_property)
    or target_environment not in ('production', 'restricted')
    or expected_nsu is null or expected_nsu < 0
    or payload is null or jsonb_typeof(payload) <> 'array'
    then raise exception 'FISCAL_BATCH_INVALID'; end if;
  item_count := jsonb_array_length(payload);
  if item_count > 100 then raise exception 'FISCAL_BATCH_LIMIT'; end if;

  insert into gestao.fiscal_adn_cursors(property_id, environment)
    values(target_property, target_environment) on conflict do nothing;
  select last_nsu into current_nsu from gestao.fiscal_adn_cursors
    where property_id = target_property and environment = target_environment for update;
  if current_nsu <> expected_nsu then raise exception 'FISCAL_CURSOR_CONFLICT'; end if;

  previous_nsu := expected_nsu;
  for entry in select value from jsonb_array_elements(payload) loop
    if jsonb_typeof(entry) <> 'object'
      or (entry->>'nsu') !~ '^[1-9][0-9]{0,18}$'
      or (entry->>'nsu')::numeric > 9223372036854775807
      or (entry->>'access_key') is null
      or length(entry->>'access_key') not between 1 and 100
      or (entry->>'document_type') not in ('NFSE', 'EVENTO')
      or ((entry->>'document_type') = 'EVENTO') <> (entry->>'event_type' is not null)
      or jsonb_typeof(entry->'company_roles') <> 'array'
      or (entry->>'generated_at') is null
      or (entry->>'payload_sha256') !~ '^[0-9a-f]{64}$'
      or (entry->>'payload_ciphertext') is null
      or (entry->>'payload_iv') is null
      or (entry->>'payload_tag') is null
      then raise exception 'FISCAL_ENTRY_INVALID'; end if;
    item_nsu := (entry->>'nsu')::bigint;
    if item_nsu <= previous_nsu then raise exception 'FISCAL_NSU_ORDER'; end if;
    previous_nsu := item_nsu;
    insert into gestao.fiscal_adn_entries(property_id, environment, nsu, access_key,
      document_type, event_type, company_roles, generated_at, payload_sha256, payload_ciphertext,
      payload_iv, payload_tag)
    values(target_property, target_environment, item_nsu, entry->>'access_key',
      entry->>'document_type', entry->>'event_type',
      array(select jsonb_array_elements_text(entry->'company_roles')),
      (entry->>'generated_at')::timestamptz,
      entry->>'payload_sha256', entry->>'payload_ciphertext', entry->>'payload_iv', entry->>'payload_tag');
  end loop;
  update gestao.fiscal_adn_cursors set last_nsu = previous_nsu,
    revision = revision + 1, last_checked_at = now(), updated_at = now()
    where property_id = target_property and environment = target_environment;
  return previous_nsu;
end $_$;


CREATE FUNCTION "gestao"."manage_consumption_account"("target_property" "uuid", "target_account" "uuid", "action_name" "text", "expected_review_revision" integer, "expected_exclusion_revision" integer, "actor_name" "text") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare review_row gestao.consumption_account_reviews; exclusion_row gestao.consumption_account_exclusions;
  charge_row gestao.stay_charges; before_review jsonb; before_charge jsonb; next_revision integer;
begin
  if target_property is null or target_account is null or action_name not in ('dissociate', 'exclude', 'restore')
    or expected_review_revision is null or expected_review_revision < 0
    or expected_exclusion_revision is null or expected_exclusion_revision < 0
    or actor_name is null or length(actor_name) not between 1 and 160 then
    raise exception 'CONSUMPTION_ACTION_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_property::text || ':consumption-account:' || target_account::text, 0));
  select * into review_row from gestao.consumption_account_reviews
    where property_id = target_property and account_id = target_account for update;
  if coalesce(review_row.revision, 0) <> expected_review_revision then raise exception 'CONSUMPTION_REVIEW_CONFLICT'; end if;
  select * into exclusion_row from gestao.consumption_account_exclusions
    where property_id = target_property and account_id = target_account for update;
  if coalesce(exclusion_row.revision, 0) <> expected_exclusion_revision then raise exception 'CONSUMPTION_REVIEW_CONFLICT'; end if;
  if action_name = 'restore' then
    if exclusion_row.account_id is null or not exclusion_row.excluded then raise exception 'CONSUMPTION_NOT_EXCLUDED'; end if;
    update gestao.consumption_account_exclusions set excluded = false, revision = revision + 1,
      changed_at = now(), changed_by = actor_name
      where property_id = target_property and account_id = target_account returning revision into next_revision;
    insert into gestao.consumption_account_exclusion_history(property_id, account_id, action, actor)
      values(target_property, target_account, 'restore', actor_name);
    return next_revision;
  end if;
  if review_row.state = 'finalized' then raise exception 'CONSUMPTION_FINALIZED'; end if;
  if action_name = 'exclude' and exclusion_row.excluded then raise exception 'CONSUMPTION_ALREADY_EXCLUDED'; end if;
  if action_name = 'dissociate' and exclusion_row.excluded then raise exception 'CONSUMPTION_EXCLUDED'; end if;
  select * into charge_row from gestao.stay_charges where property_id = target_property
    and source = 'consumption_api' and source_key = 'consumption-account:' || target_account::text for update;
  if charge_row.status = 'active' then
    if charge_row.distributed_cents > 0 then raise exception 'CONSUMPTION_HAS_DISTRIBUTION'; end if;
    before_charge := to_jsonb(charge_row);
    update gestao.stay_charges set status = 'cancelled', revision = revision + 1, updated_at = now()
      where id = charge_row.id;
    insert into gestao.stay_charge_history(property_id, charge_id, before_state, after_state, actor)
      select target_property, charge_row.id, before_charge, to_jsonb(c), actor_name
      from gestao.stay_charges c where c.id = charge_row.id;
  end if;
  if review_row.state = 'linked' then
    before_review := to_jsonb(review_row);
    update gestao.consumption_account_reviews set state = 'unlinked', reservation_external_id = null,
      reservation_reference = null, revision = revision + 1, reviewed_by = actor_name,
      review_reason = 'Reserva desassociada no painel de consumo', reviewed_at = now()
      where property_id = target_property and account_id = target_account;
    insert into gestao.consumption_account_review_history(property_id, account_id, action, before_state, after_state, actor, reason)
      select target_property, target_account, 'dissociate', before_review, to_jsonb(r), actor_name,
        'Reserva desassociada no painel de consumo' from gestao.consumption_account_reviews r
      where r.property_id = target_property and r.account_id = target_account;
  elsif action_name = 'dissociate' and charge_row.id is null then
    raise exception 'CONSUMPTION_NOT_LINKED';
  end if;
  if action_name = 'exclude' then
    if exclusion_row.account_id is null then
      insert into gestao.consumption_account_exclusions(property_id, account_id, changed_by)
        values(target_property, target_account, actor_name) returning revision into next_revision;
    else
      update gestao.consumption_account_exclusions set excluded = true, revision = revision + 1,
        changed_at = now(), changed_by = actor_name
        where property_id = target_property and account_id = target_account returning revision into next_revision;
    end if;
    insert into gestao.consumption_account_exclusion_history(property_id, account_id, action, actor)
      values(target_property, target_account, 'exclude', actor_name);
  else
    next_revision := 0;
  end if;
  return next_revision;
end $$;


CREATE FUNCTION "gestao"."match_bank_statement_entry"("target_property" "uuid", "target_account" "uuid", "target_entry" "uuid", "target_receipts" "uuid"[], "actor_name" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare bank_row gestao.bank_statement_entries%rowtype; receipt_row gestao.financial_receipts%rowtype; total bigint := 0; n integer;
begin
  if auth.role() <> 'service_role' then raise exception 'BANK_MATCH_FORBIDDEN'; end if;
  n := coalesce(array_length(target_receipts,1),0);
  if n not between 1 and 50 or (select count(distinct v) from unnest(target_receipts) v) <> n
    or length(btrim(actor_name)) not between 1 and 100 then raise exception 'BANK_MATCH_INVALID'; end if;
  select * into bank_row from gestao.bank_statement_entries where id=target_entry and property_id=target_property
    and account_id=target_account for update;
  if not found or bank_row.amount_cents <= 0 or bank_row.matched_at is not null then raise exception 'BANK_ENTRY_UNAVAILABLE'; end if;
  perform 1 from gestao.financial_accounts where id=target_account and property_id=target_property and kind='bank';
  if not found then raise exception 'BANK_ACCOUNT_UNAVAILABLE'; end if;
  perform set_config('app.bank_match_action','on',true);
  for receipt_row in select * from gestao.financial_receipts where id=any(target_receipts)
    and property_id=target_property and account_id=target_account order by id for update loop
    if receipt_row.status='cancelled' or exists(select 1 from gestao.bank_statement_matches
       where property_id=target_property and receipt_id=receipt_row.id and revoked_at is null) then raise exception 'BANK_RECEIPT_UNAVAILABLE'; end if;
    total := total + receipt_row.amount_cents;
    insert into gestao.bank_statement_matches(property_id,account_id,entry_id,receipt_id,previous_status,
      previous_reconciled_at,previous_reconciliation_note,matched_by)
      values(target_property,target_account,target_entry,receipt_row.id,receipt_row.status,
        receipt_row.reconciled_at,receipt_row.reconciliation_note,actor_name);
    update gestao.financial_receipts set status='reconciled',reconciled_at=coalesce(reconciled_at,now()),
      reconciliation_note='Conciliado com extrato bancário',last_modified_by=actor_name,
      last_modified_reason='Conciliação com extrato bancário',updated_at=now() where id=receipt_row.id;
  end loop;
  if (select count(*) from gestao.bank_statement_matches where entry_id=target_entry and revoked_at is null) <> n
    or total <> bank_row.amount_cents then raise exception 'BANK_MATCH_AMOUNT_MISMATCH'; end if;
  update gestao.bank_statement_entries set matched_at=now(),matched_by=actor_name where id=target_entry;
  perform set_config('app.bank_match_action','off',true);
end;
$$;


CREATE FUNCTION "gestao"."mutate_ota_batch"("target_property" "uuid", "target_batch" "uuid", "expected_version" integer, "request_key" "uuid", "action_name" "text", "payload" "jsonb", "actor_name" "text", "reason_text" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare b gestao.ota_settlement_batches; old_state jsonb; new_state jsonb; previous gestao.ota_settlement_history;
 request_doc jsonb; line jsonb; c gestao.stay_charges; r gestao.financial_receipts; target_id uuid; receipt_key uuid;
 gross bigint; commission bigint; net bigint; total numeric; distributions jsonb; own_receipt boolean;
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
     insert into gestao.ota_settlement_items(property_id,batch_id,charge_id,source_cents,gross_cents,commission_cents,net_cents)
       values(target_property,b.id,c.id,c.amount_cents,gross,commission,net);
   end loop;
   if exists(select 1 from gestao.ota_settlement_items where batch_id=b.id and active having sum(gross_cents)>9007199254740991 or sum(commission_cents)>9007199254740991 or sum(net_cents)>9007199254740991) then raise exception 'INVALID_BATCH_AMOUNT'; end if;
 elsif action_name='receive' then
   if b.status<>'open' then raise exception 'BATCH_NOT_OPEN'; end if;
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
end $$;


CREATE FUNCTION "gestao"."mutate_ota_batch_reviewed"("target_property" "uuid", "target_batch" "uuid", "expected_version" integer, "request_key" "uuid", "action_name" "text", "payload" "jsonb", "actor_name" "text", "reason_text" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare pending_ids uuid[] := array[]::uuid[]; result_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(target_property::text||':ota-ledger',0));
  if exists(select 1 from gestao.ota_settlement_history where property_id=target_property and request_id=request_key) then
    return gestao.mutate_ota_batch(target_property,target_batch,expected_version,request_key,
      action_name,payload,actor_name,reason_text);
  end if;
  if action_name='save' and target_batch is not null then
    select coalesce(array_agg(charge_id),'{}'::uuid[]) into pending_ids
      from gestao.ota_settlement_items
      where property_id=target_property and batch_id=target_batch and active and not commission_confirmed;
  end if;
  result_id:=gestao.mutate_ota_batch(target_property,target_batch,expected_version,request_key,
    action_name,payload,actor_name,reason_text);
  if action_name='save' and cardinality(pending_ids)>0 then
    update gestao.ota_settlement_items i set commission_confirmed=false
      where i.property_id=target_property and i.batch_id=result_id and i.active
        and i.charge_id=any(pending_ids)
        and not exists (
          select 1 from jsonb_array_elements(payload->'items') j
          where (j->>'charge_id')::uuid=i.charge_id and j->>'commission_confirmed'='true'
        );
    update gestao.ota_settlement_history h set after_state=jsonb_set(h.after_state,'{items}',
      (select coalesce(jsonb_agg(to_jsonb(i)),'[]'::jsonb) from gestao.ota_settlement_items i
        where i.property_id=target_property and i.batch_id=result_id and i.active))
      where h.property_id=target_property and h.request_id=request_key;
  end if;
  return result_id;
end $$;


CREATE FUNCTION "gestao"."prepare_stays_charge"("target_property" "uuid", "snapshot" "jsonb", "actor_name" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $_$
declare
  book gestao.reservation_price_books;
  previous_extra gestao.stay_charges;
  prior jsonb;
  lodging_cents bigint;
  extras_cents bigint;
  total_cents bigint;
  lodging_id uuid;
  extra_id uuid;
  extra_key text;
  split_known boolean;
begin
  if snapshot->>'source' is distinct from 'stays' or snapshot->>'kind' is distinct from 'lodging'
    or snapshot->>'source_key' is distinct from 'reservation:' || (snapshot->>'reservation_external_id') then
    raise exception 'INVALID_CHARGE';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(target_property::text || ':ota-ledger', 0));
  select * into book from gestao.reservation_price_books where property_id = target_property
    and reservation_external_id = snapshot->>'reservation_external_id';
  if found then
    if book.source_key is distinct from snapshot->>'price_source_key' then raise exception 'PRICING_SOURCE_CHANGED'; end if;
    total_cents := book.total_cents;
    select coalesce(sum((item->>'amountCents')::bigint) filter (where item->>'kind' = 'lodging'), 0),
      coalesce(sum((item->>'amountCents')::bigint) filter (where item->>'kind' = 'extra'), 0),
      not exists(select 1 from jsonb_array_elements(book.items) row_item where row_item->>'id' = 'stays-total')
      into lodging_cents, extras_cents, split_known
      from jsonb_array_elements(book.items) item;
  else
    total_cents := (snapshot->>'amount_cents')::bigint;
    split_known := snapshot->>'lodging_cents' ~ '^[0-9]+$' and snapshot->>'extras_cents' ~ '^-?[0-9]+$';
    if split_known then
      lodging_cents := (snapshot->>'lodging_cents')::bigint;
      extras_cents := (snapshot->>'extras_cents')::bigint;
      split_known := lodging_cents + extras_cents = total_cents;
    end if;
  end if;
  if not coalesce(split_known, false) or extras_cents < 0 then
    if snapshot->>'collection_mode' = 'ota' then raise exception 'CHARGE_COMPOSITION_UNAVAILABLE'; end if;
    -- Direct/unknown receipts remain on one direct aggregate when the source
    -- cannot be split safely. Never fabricate a negative cash charge.
    lodging_cents := total_cents;
    extras_cents := 0;
  end if;
  if lodging_cents is null or extras_cents is null or lodging_cents < 0 or extras_cents < 0
    or lodging_cents + extras_cents <> total_cents
    or (snapshot->>'collection_mode' = 'ota' and lodging_cents = 0) then
    raise exception 'CHARGE_COMPOSITION_UNAVAILABLE';
  end if;
  if exists(select 1 from gestao.ota_settlement_items i join gestao.stay_charges c on c.id = i.charge_id
    where i.property_id = target_property and i.active and c.source = 'stays'
      and c.source_key = snapshot->>'source_key' and i.source_cents <> lodging_cents) then
    raise exception 'BATCH_CHARGE_CHANGED';
  end if;
  snapshot := jsonb_set(snapshot, '{amount_cents}', to_jsonb(lodging_cents));
  lodging_id := gestao.prepare_stays_charge_core(target_property, snapshot, actor_name);

  extra_key := snapshot->>'source_key' || ':extras';
  select * into previous_extra from gestao.stay_charges where property_id = target_property
    and source = 'stays' and source_key = extra_key for update;
  prior := case when found then to_jsonb(previous_extra) else null end;
  if prior is not null and previous_extra.source_observed_at > (snapshot->>'source_observed_at')::timestamptz then
    raise exception 'STALE_CHARGE_SNAPSHOT';
  end if;
  if prior is not null and previous_extra.distributed_cents > extras_cents then
    raise exception 'CHARGE_BELOW_DISTRIBUTED';
  end if;
  if extras_cents > 0 or prior is not null then
    insert into gestao.stay_charges(property_id, reservation_external_id, reservation_reference, listing_name,
      kind, source, source_key, source_version, source_observed_at, description, collection_mode, amount_cents, competence_date)
    values(target_property, snapshot->>'reservation_external_id', snapshot->>'reservation_reference', snapshot->>'listing_name',
      'extra', 'stays', extra_key, snapshot->>'source_version', (snapshot->>'source_observed_at')::timestamptz,
      'Extras Stays · recebimento direto', 'direct', extras_cents, (snapshot->>'competence_date')::date)
    on conflict(property_id, source, source_key) do update set
      reservation_reference = excluded.reservation_reference, listing_name = excluded.listing_name,
      source_version = excluded.source_version, source_observed_at = excluded.source_observed_at,
      amount_cents = excluded.amount_cents, competence_date = excluded.competence_date,
      collection_mode = 'direct', revision = stay_charges.revision + 1, updated_at = now()
    returning id into extra_id;
    if prior is null or previous_extra.amount_cents is distinct from extras_cents
      or previous_extra.competence_date is distinct from (snapshot->>'competence_date')::date then
      insert into gestao.stay_charge_history(property_id, charge_id, before_state, after_state, actor)
      select target_property, extra_id, prior, to_jsonb(c), actor_name from gestao.stay_charges c where c.id = extra_id;
    end if;
  end if;
  return lodging_id;
end $_$;


CREATE FUNCTION "gestao"."prepare_stays_charge_core"("target_property" "uuid", "snapshot" "jsonb", "actor_name" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare item gestao.stay_charges; prior jsonb; target_id uuid;
begin
  if actor_name is null or length(actor_name) not between 1 and 160
    or snapshot->>'kind' is distinct from 'lodging'
    or snapshot->>'source' is distinct from 'stays'
    or snapshot->>'source_key' is distinct from 'reservation:' || (snapshot->>'reservation_external_id') then
    raise exception 'INVALID_CHARGE';
  end if;
  -- Serializes first insertion and updates for the same external identity.
  perform pg_advisory_xact_lock(hashtextextended(target_property::text || ':' || (snapshot->>'source_key'), 0));
  select * into item from gestao.stay_charges where property_id = target_property
    and source = 'stays' and source_key = snapshot->>'source_key' for update;
  prior := case when found then to_jsonb(item) else null end;
  if prior is not null and item.source_observed_at > (snapshot->>'source_observed_at')::timestamptz then
    raise exception 'STALE_CHARGE_SNAPSHOT';
  end if;
  if prior is not null and item.distributed_cents > (snapshot->>'amount_cents')::bigint then
    raise exception 'CHARGE_BELOW_DISTRIBUTED';
  end if;
  insert into gestao.stay_charges (property_id, reservation_external_id, reservation_reference, listing_name,
    kind, source, source_key, source_version, source_observed_at, description, collection_mode, amount_cents, competence_date)
  values (target_property, snapshot->>'reservation_external_id', snapshot->>'reservation_reference', snapshot->>'listing_name',
    'lodging', 'stays', snapshot->>'source_key', snapshot->>'source_version', (snapshot->>'source_observed_at')::timestamptz,
    snapshot->>'description', snapshot->>'collection_mode', (snapshot->>'amount_cents')::bigint, (snapshot->>'competence_date')::date)
  on conflict (property_id, source, source_key) do update set
    reservation_reference = excluded.reservation_reference, listing_name = excluded.listing_name,
    source_version = excluded.source_version, source_observed_at = excluded.source_observed_at,
    amount_cents = excluded.amount_cents, competence_date = excluded.competence_date,
    collection_mode = excluded.collection_mode, revision = stay_charges.revision + 1, updated_at = now()
  returning id into target_id;
  if prior is null or item.amount_cents is distinct from (snapshot->>'amount_cents')::bigint
    or item.competence_date is distinct from (snapshot->>'competence_date')::date
    or item.collection_mode is distinct from snapshot->>'collection_mode' then
    insert into gestao.stay_charge_history(property_id, charge_id, before_state, after_state, actor)
    select target_property, target_id, prior, to_jsonb(c), actor_name from gestao.stay_charges c where id = target_id;
  end if;
  return target_id;
end $$;


CREATE FUNCTION "gestao"."prevent_financial_physical_delete"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$ begin raise exception 'FINANCIAL_PHYSICAL_DELETE_FORBIDDEN' using errcode = '23514'; end; $$;


CREATE FUNCTION "gestao"."protect_bank_matched_receipt"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'gestao'
    AS $$
begin
  if current_setting('app.bank_match_action',true) is distinct from 'on'
    and exists(select 1 from gestao.bank_statement_matches where property_id=old.property_id
      and receipt_id=old.id and revoked_at is null) then raise exception 'BANK_MATCH_LOCKED'; end if;
  return new;
end;
$$;


CREATE FUNCTION "gestao"."protect_reconciled_financial_receipt"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'gestao'
    AS $$
begin
  if old.status = 'reconciled' then
    if new.status = 'reconciled' then
      if (new.effective_date, new.amount_cents, new.method, new.financial_account,
          new.external_reference, new.description)
        is distinct from
         (old.effective_date, old.amount_cents, old.method, old.financial_account,
          old.external_reference, old.description) then
        raise exception 'FINANCIAL_RECEIPT_REOPEN_REQUIRED' using errcode = '23514';
      end if;
    elsif new.reopened_at is null or new.reopened_by is null
      or new.last_modified_reason is null or new.reconciled_at is not null then
      raise exception 'FINANCIAL_RECEIPT_INVALID_REOPEN' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;


CREATE FUNCTION "gestao"."prune_performance_measurements"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'gestao'
    AS $$
begin
  delete from gestao.performance_measurements
  where recorded_at < now() - interval '90 days';
  return null;
end;
$$;


CREATE FUNCTION "gestao"."reclassify_reservation_line"("target_property" "uuid", "snapshot" "jsonb", "expected_revision" integer, "request_key" "uuid", "desired_items" "jsonb", "target_charge" "uuid", "expected_charge_revision" integer, "manual_charge_snapshot" "jsonb", "direction" "text", "actor_name" "text", "reason_text" "text", "client_input" "jsonb") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare previous gestao.reservation_price_history; resulting integer; charge gestao.stay_charges;
begin
  if direction not in ('extra_to_consumption', 'consumption_to_extra')
    or request_key is null or actor_name is null or reason_text is null
    or manual_charge_snapshot->>'reservation_external_id' is distinct from snapshot->>'reservation_external_id'
    or manual_charge_snapshot->>'reservation_reference' is distinct from snapshot->>'reservation_reference'
    or coalesce((manual_charge_snapshot->>'amount_cents')::bigint,0) <= 0
    or (direction = 'extra_to_consumption' and target_charge is not null)
    or (direction = 'consumption_to_extra' and (target_charge is null or expected_charge_revision is null))
  then raise exception 'INVALID_RECLASSIFICATION'; end if;

  perform pg_advisory_xact_lock(hashtextextended(target_property::text || ':ota-ledger',0));
  select * into previous from gestao.reservation_price_history
    where property_id=target_property and request_id=request_key;
  if found then
    if previous.request_payload is distinct from jsonb_build_object(
      'client_input',client_input,'actor',actor_name,'reference',snapshot->>'reservation_reference')
      then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return previous.resulting_revision;
  end if;

  if direction = 'consumption_to_extra' then
    select * into charge from gestao.stay_charges
      where property_id=target_property and id=target_charge
        and reservation_external_id=snapshot->>'reservation_external_id'
        and source='manual' and kind='consumption' and status='active' for update;
    if not found then raise exception 'CHARGE_NOT_FOUND'; end if;
    if charge.revision <> expected_charge_revision then raise exception 'DISTRIBUTION_CONFLICT'; end if;
    if charge.distributed_cents > 0 then raise exception 'CHARGE_BELOW_DISTRIBUTED'; end if;
  end if;

  resulting := gestao.save_reservation_price_book(target_property,snapshot,expected_revision,
    request_key,desired_items,actor_name,reason_text,client_input);
  perform gestao.save_manual_consumption(target_property,target_charge,expected_charge_revision,
    request_key,manual_charge_snapshot,actor_name,direction='consumption_to_extra');
  return resulting;
end $$;


CREATE FUNCTION "gestao"."reclassify_reservation_line_v2"("target_property" "uuid", "snapshot" "jsonb", "expected_revision" integer, "request_key" "uuid", "desired_items" "jsonb", "target_charge" "uuid", "expected_charge_revision" integer, "target_imported_charge" "uuid", "expected_imported_revision" integer, "source_extra_item_id" "text", "manual_charge_snapshot" "jsonb", "direction" "text", "actor_name" "text", "reason_text" "text", "client_input" "jsonb") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $_$
declare previous gestao.reservation_price_history; resulting integer; charge gestao.stay_charges;
  source_book gestao.reservation_price_books; source_line jsonb; source_amount bigint;
begin
  if direction not in ('extra_to_consumption', 'consumption_to_extra')
    or request_key is null or actor_name is null or reason_text is null
    or manual_charge_snapshot->>'reservation_external_id' is distinct from snapshot->>'reservation_external_id'
    or manual_charge_snapshot->>'reservation_reference' is distinct from snapshot->>'reservation_reference'
    or coalesce((manual_charge_snapshot->>'amount_cents')::bigint,0) <= 0
    or (direction = 'extra_to_consumption' and (target_charge is not null or source_extra_item_id is null))
    or (direction = 'consumption_to_extra' and (target_charge is null or expected_charge_revision is null
      or target_imported_charge is not null or source_extra_item_id is not null))
    or (target_imported_charge is null and expected_imported_revision is not null)
    or (target_imported_charge is not null and expected_imported_revision is null)
  then raise exception 'INVALID_RECLASSIFICATION'; end if;

  perform pg_advisory_xact_lock(hashtextextended(target_property::text || ':ota-ledger',0));
  select * into previous from gestao.reservation_price_history
    where property_id=target_property and request_id=request_key;
  if found then
    if previous.request_payload is distinct from jsonb_build_object(
      'client_input',client_input,'actor',actor_name,'reference',snapshot->>'reservation_reference')
      then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return previous.resulting_revision;
  end if;

  if direction = 'consumption_to_extra' then
    select * into charge from gestao.stay_charges
      where property_id=target_property and id=target_charge
        and reservation_external_id=snapshot->>'reservation_external_id'
        and source='manual' and kind='consumption' and status='active' for update;
    if not found then raise exception 'CHARGE_NOT_FOUND'; end if;
    if charge.revision <> expected_charge_revision then raise exception 'DISTRIBUTION_CONFLICT'; end if;
    if charge.distributed_cents > 0 then raise exception 'CHARGE_BELOW_DISTRIBUTED'; end if;
  else
    select * into source_book from gestao.reservation_price_books where property_id=target_property
      and reservation_external_id=snapshot->>'reservation_external_id' for update;
    if found and source_book.revision <> expected_revision then raise exception 'PRICING_CONFLICT'; end if;
    select value into source_line from jsonb_array_elements(coalesce(source_book.items,'[]'::jsonb))
      where value->>'id'=source_extra_item_id and value->>'kind'='extra';
    if source_line is null then
      if expected_revision <> 0 then raise exception 'PRICING_CONFLICT'; end if;
      -- At revision zero the source book is not stored yet; verify the removed
      -- line through the immutable Stays source snapshot supplied by the server.
      select value into source_line from jsonb_array_elements(coalesce(snapshot->'source_extra_items','[]'::jsonb))
        where value->>'id'=source_extra_item_id and value->>'kind'='extra';
    end if;
    if source_line is null or coalesce(source_line->>'amountCents','') !~ '^[1-9][0-9]*$'
      then raise exception 'PRICING_CONFLICT'; end if;
    source_amount := (source_line->>'amountCents')::bigint;
    if target_imported_charge is not null and source_amount <> (manual_charge_snapshot->>'amount_cents')::bigint
      then raise exception 'PRICING_CONFLICT'; end if;
    if target_imported_charge is null then
      if exists (select 1 from gestao.stay_charges c where c.property_id=target_property
        and c.reservation_external_id=snapshot->>'reservation_external_id'
        and c.source='consumption_api' and c.kind='consumption' and c.status='active'
        and c.amount_cents=source_amount and jsonb_array_length(coalesce(c.source_items,'[]'::jsonb))>0)
      then raise exception 'CONSUMPTION_DUPLICATE_REVIEW'; end if;
    else
      select * into charge from gestao.stay_charges where property_id=target_property
        and id=target_imported_charge and reservation_external_id=snapshot->>'reservation_external_id'
        and source='consumption_api' and kind='consumption' and status='active' for update;
      if not found or charge.revision<>expected_imported_revision or charge.amount_cents<>source_amount
        or charge.distributed_cents>0 or jsonb_array_length(coalesce(charge.source_items,'[]'::jsonb))=0
      then raise exception 'CONSUMPTION_LINK_CONFLICT'; end if;
      if exists(select 1 from gestao.reservation_extra_consumption_links
        where property_id=target_property and imported_charge_id=target_imported_charge)
      then raise exception 'CONSUMPTION_LINK_CONFLICT'; end if;
    end if;
  end if;

  resulting := gestao.save_reservation_price_book(target_property,snapshot,expected_revision,
    request_key,desired_items,actor_name,reason_text,client_input);
  if target_imported_charge is not null then
    insert into gestao.reservation_extra_consumption_links
      (property_id,reservation_external_id,extra_item_id,imported_charge_id,request_id,created_by)
      values(target_property,snapshot->>'reservation_external_id',source_extra_item_id,
        target_imported_charge,request_key,actor_name);
  else
    perform gestao.save_manual_consumption(target_property,target_charge,expected_charge_revision,
      request_key,manual_charge_snapshot,actor_name,direction='consumption_to_extra');
  end if;
  return resulting;
end $_$;


CREATE FUNCTION "gestao"."record_financial_history"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare
  kind text := tg_argv[0];
  action_name text;
  actor_name text;
  reason_text text;
  before_document jsonb;
  after_document jsonb;
begin
  before_document := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  after_document := to_jsonb(new);
  actor_name := coalesce(
    after_document ->> 'last_modified_by', after_document ->> 'created_by',
    before_document ->> 'last_modified_by', before_document ->> 'created_by', 'sistema'
  );
  reason_text := coalesce(
    after_document ->> 'last_modified_reason', after_document ->> 'reason',
    before_document ->> 'last_modified_reason', before_document ->> 'reason'
  );
  action_name := case
    when tg_op = 'INSERT' then case when kind in ('payout_allocation', 'financial_allocation') then 'allocated' else 'created' end
    when after_document ->> 'status' = 'cancelled' and before_document ->> 'status' <> 'cancelled' then 'cancelled'
    when after_document ->> 'status' = 'reversed' and before_document ->> 'status' <> 'reversed' then 'reversed'
    when after_document ->> 'reopened_at' is distinct from before_document ->> 'reopened_at' and after_document ->> 'reopened_at' is not null then 'reopened'
    when after_document ->> 'status' = 'reconciled' and before_document ->> 'status' <> 'reconciled' then 'reconciled'
    else 'updated' end;
  insert into gestao.financial_event_history(property_id, entity_type, entity_id, action, actor, reason, before_state, after_state)
  values (
    new.property_id, kind, new.id, action_name, actor_name, reason_text,
    case when tg_op = 'UPDATE' then before_document - array['guest_name','description','external_reference'] else null end,
    after_document - array['guest_name','description','external_reference']
  );
  return new;
end;
$$;


CREATE FUNCTION "gestao"."record_financial_receipt_movement"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare changed boolean;
begin
  if tg_op='INSERT' then changed := true;
  else changed := old.amount_cents is distinct from new.amount_cents
    or old.effective_date is distinct from new.effective_date
    or old.account_id is distinct from new.account_id
    or (old.status='cancelled') is distinct from (new.status='cancelled'); end if;
  if not changed then return new; end if;
  if tg_op='UPDATE' then
    if old.status<>'cancelled' then
      insert into gestao.financial_account_movements(property_id,account_id,receipt_id,movement_type,effective_date,amount_cents,actor,reason)
      values(old.property_id,old.account_id,old.id,'receipt_reverse',old.effective_date,-old.amount_cents,
        coalesce(new.last_modified_by,'sistema'),coalesce(new.last_modified_reason,'Correção da entrada'));
    end if;
  end if;
  if new.status<>'cancelled' then
    insert into gestao.financial_account_movements(property_id,account_id,receipt_id,movement_type,effective_date,amount_cents,actor,reason)
    values(new.property_id,new.account_id,new.id,'receipt_post',new.effective_date,new.amount_cents,
      coalesce(new.last_modified_by,'sistema'),coalesce(new.last_modified_reason,'Registro da entrada'));
  end if;
  return new;
end $$;


CREATE FUNCTION "gestao"."record_reservation_invoice_event"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  insert into gestao.reservation_invoice_events(property_id, invoice_id, status, revision, actor,sealed_payload,snapshot_hash,amount_cents,dps_number,number,scope)
    values(new.property_id,new.id,new.status,new.revision,new.actor,new.sealed_payload,new.snapshot_hash,new.amount_cents,new.dps_number,new.number,new.scope);
  return new;
end $$;


CREATE FUNCTION "gestao"."record_reservation_transaction_history"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
begin
  if tg_op = 'INSERT' then
    insert into gestao.reservation_transaction_history (property_id, transaction_id, reservation_external_id, action, after_state)
    values (
      new.property_id,
      new.id,
      new.reservation_external_id,
      (case when new.source = 'stays' then 'synced' else 'created' end)::gestao.reservation_transaction_history_action,
      to_jsonb(new) - array['guest_name', 'description']
    );
    return new;
  end if;
  if tg_op = 'UPDATE' then
    insert into gestao.reservation_transaction_history (property_id, transaction_id, reservation_external_id, action, before_state, after_state)
    values (
      new.property_id,
      new.id,
      new.reservation_external_id,
      (case when new.deleted_at is not null and old.deleted_at is null then 'deleted' else 'updated' end)::gestao.reservation_transaction_history_action,
      to_jsonb(old) - array['guest_name', 'description'],
      to_jsonb(new) - array['guest_name', 'description']
    );
    return new;
  end if;
  return old;
end;
$$;


CREATE FUNCTION "gestao"."replace_receipt_distributions"("target_property" "uuid", "target_receipt" "uuid", "expected_version" integer, "request_key" "uuid", "desired_items" "jsonb", "actor_name" "text", "reason_text" "text") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
begin
 perform pg_advisory_xact_lock(hashtextextended(target_property::text||':ota-ledger',0));
 if exists(select 1 from gestao.ota_settlement_batches where property_id=target_property and receipt_id=target_receipt)
 or exists(select 1 from gestao.ota_settlement_items i where i.property_id=target_property and i.active and (
   i.charge_id in(select (j->>'charge_id')::uuid from jsonb_array_elements(desired_items) j)
   or i.charge_id in(select charge_id from gestao.receipt_distributions where property_id=target_property and receipt_id=target_receipt and status='active'))) then raise exception 'BATCH_LOCKED'; end if;
 if exists(select 1 from jsonb_array_elements(desired_items) j
   join gestao.stay_charges c on c.id=(j->>'charge_id')::uuid and c.property_id=target_property
   where c.kind='lodging' and c.collection_mode='ota' and (j->>'amount_cents')::bigint > coalesce((select d.amount_cents
     from gestao.receipt_distributions d where d.property_id=target_property and d.receipt_id=target_receipt
       and d.charge_id=c.id and d.status='active'),0)) then raise exception 'OTA_LODGING_REQUIRES_BATCH'; end if;
 return gestao.replace_receipt_distributions_core(target_property,target_receipt,expected_version,request_key,desired_items,actor_name,reason_text);
end $$;


CREATE FUNCTION "gestao"."replace_receipt_distributions_core"("target_property" "uuid", "target_receipt" "uuid", "expected_version" integer, "request_key" "uuid", "desired_items" "jsonb", "actor_name" "text", "reason_text" "text") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $_$
declare
  receipt gestao.financial_receipts; previous gestao.receipt_distribution_changes;
  payload jsonb; before_items jsonb; total numeric; new_version integer; change record;
begin
  if jsonb_typeof(desired_items) is distinct from 'array' or jsonb_array_length(desired_items) > 50
    or request_key is null or actor_name is null or length(actor_name) not between 1 and 160
    or reason_text is null or length(trim(reason_text)) not between 3 and 300 then raise exception 'INVALID_DISTRIBUTION'; end if;
  if exists (select 1 from jsonb_array_elements(desired_items) i where jsonb_typeof(i) <> 'object'
    or jsonb_typeof(i->'amount_cents') is distinct from 'number'
    or not (i->>'amount_cents' ~ '^[1-9][0-9]*$')
    or (i->>'amount_cents')::numeric > 9007199254740991
    or i->>'charge_id' is null) then raise exception 'INVALID_DISTRIBUTION'; end if;
  if (select count(*) from jsonb_array_elements(desired_items)) <>
    (select count(distinct i->>'charge_id') from jsonb_array_elements(desired_items) i) then raise exception 'DUPLICATE_CHARGE'; end if;
  select * into receipt from gestao.financial_receipts where id = target_receipt and property_id = target_property for update;
  if not found then raise exception 'RECEIPT_NOT_FOUND'; end if;
  payload := jsonb_build_object('receipt', target_receipt, 'version', expected_version, 'items', desired_items, 'reason', reason_text, 'actor', actor_name);
  select * into previous from gestao.receipt_distribution_changes where property_id = target_property and request_id = request_key;
  if found then
    if previous.request_payload <> payload then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return previous.resulting_version;
  end if;
  if receipt.status = 'cancelled' then raise exception 'RECEIPT_CANCELLED'; end if;
  if receipt.distribution_version <> expected_version or expected_version is null then raise exception 'DISTRIBUTION_CONFLICT'; end if;
  select coalesce(sum((i->>'amount_cents')::numeric), 0) into total from jsonb_array_elements(desired_items) i;
  if total > receipt.amount_cents then raise exception 'RECEIPT_OVERDISTRIBUTED'; end if;
  -- Stable lock ordering serializes receipts sharing destinations. Counters are
  -- updated on locked rows; no unlocked aggregate can race another allocation.
  perform c.id from gestao.stay_charges c where c.property_id = target_property and (
    c.id in (select (i->>'charge_id')::uuid from jsonb_array_elements(desired_items) i)
    or c.id in (select charge_id from gestao.receipt_distributions where property_id = target_property and receipt_id = target_receipt and status = 'active')
  ) order by c.id for update;
  if (select count(*) from gestao.stay_charges where property_id = target_property
      and id in (select (i->>'charge_id')::uuid from jsonb_array_elements(desired_items) i)) <> jsonb_array_length(desired_items) then
    raise exception 'CHARGE_NOT_FOUND';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('charge_id', charge_id, 'amount_cents', amount_cents) order by charge_id), '[]')
    into before_items from gestao.receipt_distributions where property_id = target_property and receipt_id = target_receipt and status = 'active';
  for change in select charge_id, amount_cents from gestao.receipt_distributions
    where property_id = target_property and receipt_id = target_receipt and status = 'active' loop
    update gestao.stay_charges set distributed_cents = distributed_cents - change.amount_cents
      where property_id = target_property and id = change.charge_id;
  end loop;
  update gestao.receipt_distributions set status = 'reversed', reversed_at = now(), reversed_by = actor_name
    where property_id = target_property and receipt_id = target_receipt and status = 'active';
  for change in select (i->>'charge_id')::uuid charge_id, (i->>'amount_cents')::bigint amount_cents from jsonb_array_elements(desired_items) i loop
    update gestao.stay_charges set distributed_cents = distributed_cents + change.amount_cents
      where property_id = target_property and id = change.charge_id
        and status = 'active' and distributed_cents + change.amount_cents <= amount_cents;
    if not found then raise exception 'CHARGE_OVERDISTRIBUTED'; end if;
    insert into gestao.receipt_distributions(property_id, receipt_id, charge_id, amount_cents, created_by, reason)
      values (target_property, target_receipt, change.charge_id, change.amount_cents, actor_name, reason_text);
  end loop;
  update gestao.financial_receipts set distributed_cents = total::bigint,
    last_modified_by = actor_name, last_modified_reason = reason_text, updated_at = now()
    where property_id = target_property and id = target_receipt returning distribution_version into new_version;
  insert into gestao.receipt_distribution_changes(property_id, receipt_id, request_id, request_payload,
    before_items, after_items, resulting_version, actor, reason)
  values (target_property, target_receipt, request_key, payload, before_items, desired_items, new_version, actor_name, reason_text);
  return new_version;
end $_$;


CREATE FUNCTION "gestao"."resolve_financial_receipt_account"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare account_row gestao.financial_accounts;
begin
  if tg_op='INSERT' then
    select * into account_row from gestao.financial_accounts
      where property_id=new.property_id and name=new.financial_account and active;
    if not found then raise exception 'FINANCIAL_ACCOUNT_REQUIRED'; end if;
    new.account_id := account_row.id;
  elsif new.financial_account is distinct from old.financial_account then
    select * into account_row from gestao.financial_accounts
      where property_id=new.property_id and name=new.financial_account and active;
    if not found then raise exception 'FINANCIAL_ACCOUNT_REQUIRED'; end if;
    new.account_id := account_row.id;
  else
    new.account_id := old.account_id;
    select * into account_row from gestao.financial_accounts
      where property_id=new.property_id and id=new.account_id;
    if not found then raise exception 'FINANCIAL_ACCOUNT_REQUIRED'; end if;
  end if;
  if new.effective_date < account_row.opening_date then raise exception 'RECEIPT_BEFORE_OPENING_DATE'; end if;
  if (new.method='cash' and account_row.kind<>'cash')
    or (new.method in ('pix','bank_transfer') and account_row.kind<>'bank') then
    raise exception 'FINANCIAL_ACCOUNT_METHOD_MISMATCH'; end if;
  if tg_op='UPDATE' and new.account_id is distinct from old.account_id and old.distributed_cents > 0 then
    raise exception 'ACCOUNT_CHANGE_DISTRIBUTED'; end if;
  return new;
end $$;


CREATE FUNCTION "gestao"."review_consumption_account"("target_property" "uuid", "target_account" "uuid", "action_name" "text", "expected_revision" integer, "snapshot" "jsonb", "actor_name" "text", "reason_text" "text") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $_$
declare current_review gestao.consumption_account_reviews; before_review jsonb; charge gestao.stay_charges;
  reconciled_cents bigint; next_revision integer; source_key_text text;
begin
  if target_property is null or target_account is null or action_name not in ('link', 'finalize', 'reopen')
    or actor_name is null or length(actor_name) not between 1 and 160
    or reason_text is null or length(reason_text) not between 10 and 300
    or expected_revision is null or expected_revision < 0 then raise exception 'CONSUMPTION_REVIEW_INVALID'; end if;
  source_key_text := 'consumption-account:' || target_account::text;
  perform pg_advisory_xact_lock(hashtextextended(target_property::text || ':' || source_key_text, 0));
  select * into current_review from gestao.consumption_account_reviews
    where property_id = target_property and account_id = target_account for update;
  if found then
    if current_review.revision <> expected_revision then raise exception 'CONSUMPTION_REVIEW_CONFLICT'; end if;
    before_review := to_jsonb(current_review);
  elsif expected_revision <> 0 or action_name = 'reopen' then
    raise exception 'CONSUMPTION_REVIEW_CONFLICT';
  end if;

  if action_name = 'reopen' then
    if current_review.state <> 'finalized' then raise exception 'CONSUMPTION_NOT_FINALIZED'; end if;
    update gestao.consumption_account_reviews set state = 'linked', finalized_at = null,
      revision = revision + 1, reviewed_by = actor_name, review_reason = reason_text, reviewed_at = now()
      where property_id = target_property and account_id = target_account returning revision into next_revision;
  else
    if snapshot is null or nullif(snapshot->>'reservation_external_id', '') is null
      or nullif(snapshot->>'reservation_reference', '') is null
      or coalesce(snapshot->>'source_version', '') !~ '^[0-9]{1,9}$'
      or coalesce(snapshot->>'source_total_cents', '') !~ '^[0-9]{1,15}$'
      or snapshot->>'source_status' not in ('open', 'closed_pending_payment', 'paid')
      or jsonb_typeof(snapshot->'items') <> 'array'
      or length(snapshot->>'reservation_external_id') > 120
      or length(snapshot->>'reservation_reference') > 120 then raise exception 'CONSUMPTION_REVIEW_INVALID'; end if;
    if (snapshot->>'source_version')::integer < 1
      or (snapshot->>'source_total_cents')::bigint > 9007199254740991 then raise exception 'CONSUMPTION_REVIEW_INVALID'; end if;
    if current_review.state = 'finalized' then raise exception 'CONSUMPTION_FINALIZED'; end if;
    if current_review.source_version > (snapshot->>'source_version')::integer then raise exception 'CONSUMPTION_SOURCE_STALE'; end if;
    if action_name = 'finalize' then
      if snapshot->>'source_status' = 'open' then raise exception 'CONSUMPTION_ACCOUNT_OPEN'; end if;
      if (snapshot->>'source_total_cents')::bigint > 0 then
        select * into charge from gestao.stay_charges where property_id = target_property
          and source = 'consumption_api' and source_key = source_key_text for update;
        if not found or charge.status <> 'active' or charge.reservation_external_id <> snapshot->>'reservation_external_id'
          or charge.source_version <> snapshot->>'source_version'
          or charge.source_amount_cents is distinct from (snapshot->>'source_total_cents')::bigint
          or charge.amount_cents <> charge.distributed_cents then raise exception 'CONSUMPTION_NOT_FULLY_RECEIVED'; end if;
        perform r.id from gestao.financial_receipts r join gestao.receipt_distributions d
          on d.receipt_id = r.id and d.property_id = r.property_id
          where d.property_id = target_property and d.charge_id = charge.id and d.status = 'active'
          order by r.id for share of r;
        select coalesce(sum(d.amount_cents), 0)::bigint into reconciled_cents
          from gestao.receipt_distributions d join gestao.financial_receipts r
            on r.id = d.receipt_id and r.property_id = d.property_id
          where d.property_id = target_property and d.charge_id = charge.id
            and d.status = 'active' and r.status = 'reconciled';
        if reconciled_cents <> charge.amount_cents then raise exception 'CONSUMPTION_NOT_RECONCILED'; end if;
      elsif exists(select 1 from gestao.stay_charges where property_id = target_property
        and source = 'consumption_api' and source_key = source_key_text and status = 'active') then
        raise exception 'CONSUMPTION_ZERO_CHARGE_CONFLICT';
      end if;
    end if;
    if before_review is null then
      insert into gestao.consumption_account_reviews(property_id, account_id, reservation_external_id,
        reservation_reference, source_version, source_total_cents, source_items, state,
        reviewed_by, review_reason, finalized_at)
      values(target_property, target_account, snapshot->>'reservation_external_id', snapshot->>'reservation_reference',
        (snapshot->>'source_version')::integer, (snapshot->>'source_total_cents')::bigint, snapshot->'items',
        case when action_name = 'finalize' then 'finalized' else 'linked' end,
        actor_name, reason_text, case when action_name = 'finalize' then now() else null end)
      returning revision into next_revision;
    else
      update gestao.consumption_account_reviews set reservation_external_id = snapshot->>'reservation_external_id',
        reservation_reference = snapshot->>'reservation_reference', source_version = (snapshot->>'source_version')::integer,
        source_total_cents = (snapshot->>'source_total_cents')::bigint, source_items = snapshot->'items',
        state = case when action_name = 'finalize' then 'finalized' else 'linked' end,
        finalized_at = case when action_name = 'finalize' then now() else null end,
        revision = revision + 1, reviewed_by = actor_name, review_reason = reason_text, reviewed_at = now()
      where property_id = target_property and account_id = target_account returning revision into next_revision;
    end if;
  end if;
  insert into gestao.consumption_account_review_history(property_id, account_id, action, before_state, after_state, actor, reason)
    select target_property, target_account, action_name, before_review, to_jsonb(r), actor_name, reason_text
      from gestao.consumption_account_reviews r where r.property_id = target_property and r.account_id = target_account;
  return next_revision;
end $_$;


CREATE FUNCTION "gestao"."save_financial_account"("target_property" "uuid", "target_account" "uuid", "expected_revision" integer, "request_key" "uuid", "payload" "jsonb", "actor_name" "text", "reason_text" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $_$
declare existing gestao.financial_accounts; target_id uuid; prior jsonb; normalized_name text;
begin
  if target_property is null or request_key is null or actor_name is null or length(actor_name) not between 1 and 160
    or reason_text is null or length(btrim(reason_text)) not between 3 and 300
    or expected_revision is null or expected_revision < 0
    or coalesce(payload->>'kind','') not in ('bank','cash')
    or length(btrim(coalesce(payload->>'name',''))) not between 2 and 80
    or nullif(payload->>'opening_date','') is null
    or coalesce(payload->>'opening_balance_cents','') !~ '^-?[0-9]{1,16}$'
    or coalesce(payload->>'active','') not in ('true','false')
    then raise exception 'INVALID_FINANCIAL_ACCOUNT'; end if;
  normalized_name := btrim(payload->>'name');
  if target_account is null then
    if expected_revision <> 0 then raise exception 'ACCOUNT_CONFLICT'; end if;
    select * into existing from gestao.financial_accounts where property_id=target_property and creation_request_id=request_key;
    if found then
      if not exists(select 1 from gestao.financial_account_history where property_id=target_property
        and request_id=request_key and request_payload=payload) then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
      return existing.id;
    end if;
    insert into gestao.financial_accounts(property_id,name,kind,bank_code,bank_name,agency,account_number,
      account_digit,account_type,holder_name,holder_document,pix_key,opening_date,opening_balance_cents,
      active,creation_request_id,created_by,updated_by)
    values(target_property,normalized_name,payload->>'kind',nullif(payload->>'bank_code',''),
      nullif(payload->>'bank_name',''),nullif(payload->>'agency',''),nullif(payload->>'account_number',''),
      nullif(payload->>'account_digit',''),nullif(payload->>'account_type',''),nullif(payload->>'holder_name',''),
      nullif(payload->>'holder_document',''),nullif(payload->>'pix_key',''),(payload->>'opening_date')::date,
      (payload->>'opening_balance_cents')::bigint,coalesce((payload->>'active')::boolean,true),request_key,actor_name,actor_name)
    returning id into target_id;
  else
    if exists(select 1 from gestao.financial_account_history where property_id=target_property and request_id=request_key) then
      select account_id into target_id from gestao.financial_account_history where property_id=target_property
        and request_id=request_key and request_payload=payload;
      if target_id=target_account then return target_id; end if;
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    select * into existing from gestao.financial_accounts where property_id=target_property and id=target_account for update;
    if not found then raise exception 'ACCOUNT_NOT_FOUND'; end if;
    if existing.revision <> expected_revision then raise exception 'ACCOUNT_CONFLICT'; end if;
    if existing.kind <> payload->>'kind' and exists(select 1 from gestao.financial_account_movements
      where property_id=target_property and account_id=target_account) then raise exception 'ACCOUNT_KIND_LOCKED'; end if;
    if existing.name <> normalized_name and exists(select 1 from gestao.financial_account_movements
      where property_id=target_property and account_id=target_account) then raise exception 'ACCOUNT_NAME_LOCKED'; end if;
    if exists(select 1 from gestao.financial_account_movements where property_id=target_property and account_id=target_account
      and effective_date < (payload->>'opening_date')::date) then raise exception 'OPENING_DATE_AFTER_MOVEMENT'; end if;
    prior := to_jsonb(existing); target_id := existing.id;
    update gestao.financial_accounts set name=normalized_name,kind=payload->>'kind',
      bank_code=nullif(payload->>'bank_code',''),bank_name=nullif(payload->>'bank_name',''),
      agency=nullif(payload->>'agency',''),account_number=nullif(payload->>'account_number',''),
      account_digit=nullif(payload->>'account_digit',''),account_type=nullif(payload->>'account_type',''),
      holder_name=nullif(payload->>'holder_name',''),holder_document=nullif(payload->>'holder_document',''),
      pix_key=nullif(payload->>'pix_key',''),opening_date=(payload->>'opening_date')::date,
      opening_balance_cents=(payload->>'opening_balance_cents')::bigint,active=coalesce((payload->>'active')::boolean,true),
      revision=revision+1,updated_by=actor_name,updated_at=now() where id=target_id;
  end if;
  insert into gestao.financial_account_history(property_id,account_id,request_id,request_payload,before_state,after_state,actor,reason)
    select target_property,target_id,request_key,payload,prior,to_jsonb(a),actor_name,btrim(reason_text)
    from gestao.financial_accounts a where a.id=target_id;
  return target_id;
end $_$;


CREATE FUNCTION "gestao"."save_imported_consumption_adjustment"("target_property" "uuid", "target_charge" "uuid", "expected_revision" integer, "request_key" "uuid", "reservation_reference_text" "text", "adjustment" "jsonb", "actor_name" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $_$
declare existing gestao.stay_charges; prior jsonb; desired jsonb; original jsonb; new_total numeric;
begin
  if target_property is null or target_charge is null or request_key is null
    or reservation_reference_text is null or length(reservation_reference_text) not between 1 and 120
    or actor_name is null or length(actor_name) not between 1 and 160
    or expected_revision is null or expected_revision < 0
    or length(coalesce(adjustment->>'reason', '')) not between 10 and 300
    or nullif(adjustment->>'competence_date', '') is null then raise exception 'CONSUMPTION_ITEMS_INVALID'; end if;
  desired := adjustment->'items';
  if desired is null or jsonb_typeof(desired) <> 'array'
    or jsonb_array_length(desired) not between 1 and 200 then raise exception 'CONSUMPTION_ITEMS_INVALID'; end if;
  if exists(select 1 from jsonb_array_elements(desired) item where jsonb_typeof(item) <> 'object'
    or length(coalesce(item->>'id', '')) not between 1 and 120
    or length(btrim(coalesce(item->>'description', ''))) not between 1 and 200
    or coalesce(item->>'category', '') not in ('minibar', 'pool_bar')
    or coalesce(item->>'quantity', '') !~ '^[0-9]{1,6}$'
    or coalesce(item->>'quantity', '') ~ '^0+$'
    or coalesce(item->>'totalCents', '') !~ '^[0-9]{1,15}$') then
    raise exception 'CONSUMPTION_ITEMS_INVALID'; end if;
  if (select count(*) from jsonb_array_elements(desired)) <>
     (select count(distinct item->>'id') from jsonb_array_elements(desired) item) then
    raise exception 'CONSUMPTION_ITEMS_INVALID'; end if;
  new_total := (select sum((item->>'totalCents')::numeric) from jsonb_array_elements(desired) item);
  if new_total < 1 or new_total > 9007199254740991 then raise exception 'CONSUMPTION_ITEMS_INVALID'; end if;
  select * into existing from gestao.stay_charges where property_id = target_property and id = target_charge
    and reservation_reference = reservation_reference_text and source = 'consumption_api'
    and kind = 'consumption' and collection_mode = 'direct' and status = 'active' for update;
  if not found then raise exception 'CHARGE_UNAVAILABLE'; end if;
  if existing.local_adjustment_request_id = request_key then
    if existing.local_items = desired and existing.competence_date = (adjustment->>'competence_date')::date
      and existing.local_adjustment_reason = adjustment->>'reason' then return existing.id; end if;
    raise exception 'IDEMPOTENCY_CONFLICT';
  end if;
  if existing.revision <> expected_revision then raise exception 'CONSUMPTION_ADJUSTMENT_CONFLICT'; end if;
  if new_total < existing.distributed_cents then raise exception 'CHARGE_BELOW_DISTRIBUTED'; end if;
  original := coalesce(existing.source_items, adjustment->'source_items');
  if original is null or jsonb_typeof(original) <> 'array' or jsonb_array_length(original) < 1
    or (select sum((item->>'totalCents')::numeric) from jsonb_array_elements(original) item) <> existing.source_amount_cents then
    raise exception 'CONSUMPTION_SOURCE_CHANGED'; end if;
  prior := to_jsonb(existing);
  update gestao.stay_charges set source_items = original, local_items = desired, amount_cents = new_total::bigint,
    competence_date = (adjustment->>'competence_date')::date,
    local_adjustment_reason = adjustment->>'reason', local_adjusted_by = actor_name,
    local_adjusted_at = now(), local_adjustment_request_id = request_key,
    revision = revision + 1, updated_at = now() where id = existing.id;
  insert into gestao.stay_charge_history(property_id, charge_id, before_state, after_state, actor)
    select target_property, existing.id, prior, to_jsonb(c), actor_name from gestao.stay_charges c where c.id = existing.id;
  return existing.id;
end $_$;


CREATE FUNCTION "gestao"."save_manual_consumption"("target_property" "uuid", "target_charge" "uuid", "expected_revision" integer, "request_key" "uuid", "snapshot" "jsonb", "actor_name" "text", "cancel_charge" boolean DEFAULT false) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare item gestao.stay_charges; prior jsonb; target_id uuid;
begin
  if actor_name is null or length(actor_name) not between 1 and 160 or request_key is null then raise exception 'INVALID_CHARGE'; end if;
  if target_charge is null then
    if cancel_charge then raise exception 'INVALID_CHARGE'; end if;
    perform pg_advisory_xact_lock(hashtextextended(target_property::text || ':manual:' || request_key::text, 0));
    select * into item from gestao.stay_charges where property_id = target_property and source = 'manual' and source_key = request_key::text;
    if found then
      if item.reservation_external_id <> snapshot->>'reservation_external_id' or item.amount_cents <> (snapshot->>'amount_cents')::bigint
        or item.description <> snapshot->>'description' or item.competence_date <> (snapshot->>'competence_date')::date then
        raise exception 'IDEMPOTENCY_CONFLICT';
      end if;
      return item.id;
    end if;
    insert into gestao.stay_charges(property_id, reservation_external_id, reservation_reference, listing_name,
      kind, source, source_key, source_observed_at, description, collection_mode, amount_cents, competence_date)
    values (target_property, snapshot->>'reservation_external_id', snapshot->>'reservation_reference', snapshot->>'listing_name',
      'consumption', 'manual', request_key::text, now(), snapshot->>'description', 'direct',
      (snapshot->>'amount_cents')::bigint, (snapshot->>'competence_date')::date) returning id into target_id;
  else
    select * into item from gestao.stay_charges where property_id = target_property and id = target_charge
      and source = 'manual' and kind = 'consumption' and reservation_external_id = snapshot->>'reservation_external_id' for update;
    if not found or item.status <> 'active' then raise exception 'CHARGE_NOT_FOUND'; end if;
    if expected_revision is null or item.revision <> expected_revision then raise exception 'DISTRIBUTION_CONFLICT'; end if;
    if (cancel_charge and item.distributed_cents > 0) or item.distributed_cents > (snapshot->>'amount_cents')::bigint then
      raise exception 'CHARGE_BELOW_DISTRIBUTED';
    end if;
    prior := to_jsonb(item); target_id := item.id;
    update gestao.stay_charges set description = snapshot->>'description', amount_cents = (snapshot->>'amount_cents')::bigint,
      competence_date = (snapshot->>'competence_date')::date, status = case when cancel_charge then 'cancelled' else 'active' end,
      revision = revision + 1, updated_at = now() where id = target_id;
  end if;
  insert into gestao.stay_charge_history(property_id, charge_id, before_state, after_state, actor)
    select target_property, target_id, prior, to_jsonb(c), actor_name from gestao.stay_charges c where id = target_id;
  return target_id;
end $$;


CREATE FUNCTION "gestao"."save_operational_source_snapshot"("target_property" "uuid", "target_source" "text", "target_scope_hash" "text", "target_observed_at" timestamp with time zone, "target_item_count" integer, "target_payload_hash" "text", "target_payload_ciphertext" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'SNAPSHOT_FORBIDDEN';
  end if;
  insert into gestao.operational_source_snapshots
    (property_id, source, scope_hash, schema_version, observed_at, item_count, payload_hash, payload_ciphertext)
  values
    (target_property, target_source, target_scope_hash, 1, target_observed_at,
     target_item_count, target_payload_hash, target_payload_ciphertext)
  on conflict (property_id, source, scope_hash) do update
    set observed_at = excluded.observed_at, item_count = excluded.item_count,
        payload_hash = excluded.payload_hash, payload_ciphertext = excluded.payload_ciphertext,
        saved_at = now()
    where gestao.operational_source_snapshots.observed_at <= excluded.observed_at;

  -- Retire abandoned account/environment scopes during normal successful syncs.
  delete from gestao.operational_source_snapshots
    where property_id = target_property and saved_at < now() - interval '30 days';
end;
$$;


CREATE FUNCTION "gestao"."save_reservation_commission"("target_property" "uuid", "reservation_key" "text", "channel_name" "text", "lodging_amount" bigint, "commission_amount" bigint, "expected_revision" integer, "request_key" "uuid", "actor_name" "text", "reason_text" "text") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare current_row gestao.reservation_commission_overrides;
  previous gestao.reservation_commission_history;
  before_state jsonb; next_revision integer; request_doc jsonb;
begin
  if target_property is null or length(coalesce(reservation_key,'')) not between 1 and 160
    or channel_name is null or channel_name not in ('booking','airbnb','decolar','expedia')
    or lodging_amount is null or lodging_amount<=0 or lodging_amount>9007199254740991
    or commission_amount is null or commission_amount<0 or commission_amount>9007199254740991
    or (channel_name<>'expedia' and commission_amount>=lodging_amount)
    or expected_revision is null or expected_revision<0 or request_key is null
    or length(coalesce(actor_name,'')) not between 1 and 160
    or length(btrim(coalesce(reason_text,''))) not between 3 and 300
  then raise exception 'INVALID_COMMISSION'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_property::text||':ota-ledger',0));
  request_doc:=jsonb_build_object('reservation',reservation_key,'channel',channel_name,
    'lodging',lodging_amount,'commission',commission_amount,'version',expected_revision,
    'actor',actor_name,'reason',btrim(reason_text));
  select * into previous from gestao.reservation_commission_history
    where property_id=target_property and request_id=request_key;
  if found then
    if previous.request_payload<>request_doc then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return previous.resulting_revision;
  end if;
  if exists(select 1 from gestao.ota_settlement_items i join gestao.stay_charges c
    on c.property_id=i.property_id and c.id=i.charge_id
    where i.property_id=target_property and c.reservation_external_id=reservation_key and i.active)
  then raise exception 'COMMISSION_IN_BATCH'; end if;
  select * into current_row from gestao.reservation_commission_overrides
    where property_id=target_property and reservation_external_id=reservation_key for update;
  if coalesce(current_row.revision,0)<>expected_revision then raise exception 'COMMISSION_CONFLICT'; end if;
  before_state:=case when found then to_jsonb(current_row) else null end;
  next_revision:=expected_revision+1;
  insert into gestao.reservation_commission_overrides(property_id,reservation_external_id,channel,lodging_cents,
    commission_cents,revision,updated_by)
  values(target_property,reservation_key,channel_name,lodging_amount,commission_amount,next_revision,actor_name)
  on conflict(property_id,reservation_external_id) do update set channel=excluded.channel,
    lodging_cents=excluded.lodging_cents,commission_cents=excluded.commission_cents,
    revision=excluded.revision,updated_by=excluded.updated_by,updated_at=now();
  insert into gestao.reservation_commission_history(property_id,reservation_external_id,request_id,
    request_payload,before_state,after_state,resulting_revision,actor,reason)
  select target_property,reservation_key,request_key,request_doc,before_state,to_jsonb(o),next_revision,actor_name,btrim(reason_text)
    from gestao.reservation_commission_overrides o
    where o.property_id=target_property and o.reservation_external_id=reservation_key;
  return next_revision;
end $$;


CREATE FUNCTION "gestao"."save_reservation_price_book"("target_property" "uuid", "snapshot" "jsonb", "expected_revision" integer, "request_key" "uuid", "desired_items" "jsonb", "actor_name" "text", "reason_text" "text", "client_input" "jsonb") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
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
    gross_cents=(lodging_total+item.commission_cents)::bigint,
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
end $$;


CREATE FUNCTION "gestao"."save_reservation_price_book_core"("target_property" "uuid", "snapshot" "jsonb", "expected_revision" integer, "request_key" "uuid", "desired_items" "jsonb", "actor_name" "text", "reason_text" "text", "client_input" "jsonb") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $_$
declare book gestao.reservation_price_books; previous gestao.reservation_price_history; before_state jsonb;
 payload jsonb; total numeric; lodging_total numeric; resulting integer; line jsonb; charge gestao.stay_charges;
begin
 if request_key is null or expected_revision is null or expected_revision<0 or actor_name is null or length(actor_name) not between 1 and 160
   or reason_text is null or length(trim(reason_text)) not between 3 and 300 or jsonb_typeof(desired_items) is distinct from 'array' or jsonb_array_length(desired_items)>100
   or snapshot->>'price_source_key' is null or length(snapshot->>'price_source_key')>300 or snapshot->>'reservation_external_id' is null then raise exception 'INVALID_PRICING'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_property::text||':ota-ledger',0));
 payload:=jsonb_build_object('client_input',client_input,'actor',actor_name,'reference',snapshot->>'reservation_reference');
 select * into previous from gestao.reservation_price_history where property_id=target_property and request_id=request_key;
 if found then
   if previous.request_payload is distinct from payload then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
   return previous.resulting_revision;
 end if;
 for line in select value from jsonb_array_elements(desired_items) loop
   if jsonb_typeof(line) is distinct from 'object' or coalesce(line->>'id','') !~ '^[a-zA-Z0-9_-]{1,80}$'
     or coalesce(line->>'kind','') not in ('lodging','extra') or coalesce(line->>'source','') not in ('stays','manual')
     or length(trim(coalesce(line->>'description',''))) not between 1 and 200
     or jsonb_typeof(line->'amountCents') is distinct from 'number' or coalesce(line->>'amountCents','') !~ '^-?[0-9]+$'
     or abs((line->>'amountCents')::numeric)>9007199254740991
     or (line->>'kind'='lodging' and (line->>'amountCents')::numeric<0)
     or coalesce(line->>'competenceDate','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'INVALID_PRICING'; end if;
   perform (line->>'competenceDate')::date;
 end loop;
 if (select count(distinct value->>'id') from jsonb_array_elements(desired_items))<>jsonb_array_length(desired_items) then raise exception 'INVALID_PRICING'; end if;
 select coalesce(sum((value->>'amountCents')::numeric),0),
   coalesce(sum((value->>'amountCents')::numeric) filter(where value->>'kind'='lodging'),0)
   into total,lodging_total from jsonb_array_elements(desired_items);
 if total<0 or (select coalesce(sum(abs((value->>'amountCents')::numeric)),0) from jsonb_array_elements(desired_items))>9007199254740991 then raise exception 'INVALID_PRICING'; end if;
 select * into book from gestao.reservation_price_books where property_id=target_property and reservation_external_id=snapshot->>'reservation_external_id' for update;
 before_state:=case when found then to_jsonb(book) else null end;
 if coalesce(book.revision,0)<>expected_revision then raise exception 'PRICING_CONFLICT'; end if;
 select * into charge from gestao.stay_charges where property_id=target_property and source='stays' and source_key=snapshot->>'source_key' for update;
 if found and exists(select 1 from gestao.ota_settlement_items where property_id=target_property and charge_id=charge.id and active)
   and charge.amount_cents<>lodging_total then raise exception 'BATCH_LOCKED'; end if;
 resulting:=coalesce(book.revision,0)+1;
 insert into gestao.reservation_price_books(property_id,reservation_external_id,items,total_cents,source_key,source_total_cents,revision)
 values(target_property,snapshot->>'reservation_external_id',desired_items,total,snapshot->>'price_source_key',(snapshot->>'amount_cents')::bigint,resulting)
 on conflict(property_id,reservation_external_id) do update set items=excluded.items,total_cents=excluded.total_cents,source_key=excluded.source_key,
 source_total_cents=excluded.source_total_cents,revision=excluded.revision,updated_at=now();
 perform gestao.prepare_stays_charge(target_property,snapshot,actor_name);
 insert into gestao.reservation_price_history(property_id,reservation_external_id,request_id,request_payload,before_state,after_state,resulting_revision,actor,reason)
 select target_property,b.reservation_external_id,request_key,payload,before_state,to_jsonb(b),resulting,actor_name,reason_text
 from gestao.reservation_price_books b where b.property_id=target_property and b.reservation_external_id=snapshot->>'reservation_external_id';
 return resulting;
end $_$;


CREATE FUNCTION "gestao"."unmatch_bank_statement_entry"("target_property" "uuid", "target_account" "uuid", "target_entry" "uuid", "actor_name" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare bank_row gestao.bank_statement_entries%rowtype; linked record;
begin
  if auth.role() <> 'service_role' then raise exception 'BANK_MATCH_FORBIDDEN'; end if;
  if length(btrim(actor_name)) not between 1 and 100 then raise exception 'BANK_MATCH_INVALID'; end if;
  select * into bank_row from gestao.bank_statement_entries where id=target_entry and property_id=target_property
    and account_id=target_account for update;
  if not found or bank_row.matched_at is null then raise exception 'BANK_ENTRY_UNAVAILABLE'; end if;
  perform set_config('app.bank_match_action','on',true);
  for linked in select m.*,r.status as current_status from gestao.bank_statement_matches m
    join gestao.financial_receipts r on r.id=m.receipt_id and r.property_id=m.property_id
    where m.property_id=target_property and m.account_id=target_account and m.entry_id=target_entry and m.revoked_at is null
    order by m.receipt_id for update of r loop
    if linked.current_status <> 'reconciled' then raise exception 'BANK_RECEIPT_CHANGED'; end if;
    update gestao.financial_receipts set status=linked.previous_status,reconciled_at=linked.previous_reconciled_at,
      reconciliation_note=linked.previous_reconciliation_note,
      reopened_at=case when linked.previous_status <> 'reconciled' then now() else reopened_at end,
      reopened_by=case when linked.previous_status <> 'reconciled' then actor_name else reopened_by end,
      last_modified_by=actor_name,last_modified_reason='Conciliação bancária desfeita',updated_at=now()
      where id=linked.receipt_id;
    update gestao.bank_statement_matches set revoked_at=now(),revoked_by=actor_name where id=linked.id;
  end loop;
  update gestao.bank_statement_entries set matched_at=null,matched_by=null where id=target_entry;
  perform set_config('app.bank_match_action','off',true);
end;
$$;


CREATE TABLE "gestao"."app_users" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "username" "text" NOT NULL,
    "username_normalized" "text" GENERATED ALWAYS AS ("lower"("username")) STORED,
    "display_name" "text" NOT NULL,
    "password_hash" "text" NOT NULL,
    "role" "gestao"."app_user_role" DEFAULT 'operator'::"gestao"."app_user_role" NOT NULL,
    "page_access" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "app_users_display_name_check" CHECK ((("char_length"("display_name") >= 2) AND ("char_length"("display_name") <= 120))),
    CONSTRAINT "app_users_password_hash_check" CHECK ((("char_length"("password_hash") >= 40) AND ("char_length"("password_hash") <= 240))),
    CONSTRAINT "app_users_username_check" CHECK (("username" ~ '^[a-z0-9._-]{3,40}$'::"text"))
);


CREATE TABLE "gestao"."bank_statement_entries" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "account_id" "uuid" NOT NULL,
    "import_id" "uuid" NOT NULL,
    "source_key" "text" NOT NULL,
    "fitid_hash" "text",
    "posted_on" "date" NOT NULL,
    "amount_cents" bigint NOT NULL,
    "description" "text" NOT NULL,
    "document_number" "text",
    "bank_type" "text",
    "matched_at" timestamp with time zone,
    "matched_by" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "bank_statement_entries_amount_cents_check" CHECK ((("amount_cents" <> 0) AND (("amount_cents" >= '-9007199254740991'::bigint) AND ("amount_cents" <= '9007199254740991'::bigint)))),
    CONSTRAINT "bank_statement_entries_bank_type_check" CHECK ((("bank_type" IS NULL) OR (("length"("bank_type") >= 1) AND ("length"("bank_type") <= 80)))),
    CONSTRAINT "bank_statement_entries_description_check" CHECK ((("length"("description") >= 1) AND ("length"("description") <= 300))),
    CONSTRAINT "bank_statement_entries_document_number_check" CHECK ((("document_number" IS NULL) OR (("length"("document_number") >= 1) AND ("length"("document_number") <= 80)))),
    CONSTRAINT "bank_statement_entries_fitid_hash_check" CHECK ((("fitid_hash" IS NULL) OR ("fitid_hash" ~ '^[a-f0-9]{64}$'::"text"))),
    CONSTRAINT "bank_statement_entries_source_key_check" CHECK (("source_key" ~ '^[a-f0-9]{64}$'::"text"))
);


CREATE TABLE "gestao"."bank_statement_imports" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "account_id" "uuid" NOT NULL,
    "file_hash" "text" NOT NULL,
    "format" "text" NOT NULL,
    "period_from" "date" NOT NULL,
    "period_to" "date" NOT NULL,
    "total_rows" integer NOT NULL,
    "inserted_rows" integer NOT NULL,
    "imported_by" "text" NOT NULL,
    "imported_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "bank_statement_imports_check" CHECK (("period_to" >= "period_from")),
    CONSTRAINT "bank_statement_imports_check1" CHECK ((("inserted_rows" >= 0) AND ("inserted_rows" <= "total_rows"))),
    CONSTRAINT "bank_statement_imports_file_hash_check" CHECK (("file_hash" ~ '^[a-f0-9]{64}$'::"text")),
    CONSTRAINT "bank_statement_imports_format_check" CHECK (("format" = ANY (ARRAY['ofx'::"text", 'xlsx'::"text"]))),
    CONSTRAINT "bank_statement_imports_imported_by_check" CHECK ((("length"("imported_by") >= 1) AND ("length"("imported_by") <= 100))),
    CONSTRAINT "bank_statement_imports_total_rows_check" CHECK ((("total_rows" >= 1) AND ("total_rows" <= 5000)))
);


CREATE TABLE "gestao"."bank_statement_matches" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "account_id" "uuid" NOT NULL,
    "entry_id" "uuid" NOT NULL,
    "receipt_id" "uuid" NOT NULL,
    "previous_status" "text" NOT NULL,
    "previous_reconciled_at" timestamp with time zone,
    "previous_reconciliation_note" "text",
    "matched_by" "text" NOT NULL,
    "matched_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "revoked_by" "text",
    "revoked_at" timestamp with time zone
);


CREATE TABLE "gestao"."consumption_account_exclusion_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "account_id" "uuid" NOT NULL,
    "action" "text" NOT NULL,
    "actor" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "consumption_account_exclusion_history_action_check" CHECK (("action" = ANY (ARRAY['exclude'::"text", 'restore'::"text"]))),
    CONSTRAINT "consumption_account_exclusion_history_actor_check" CHECK ((("length"("actor") >= 1) AND ("length"("actor") <= 160)))
);


CREATE TABLE "gestao"."consumption_account_exclusions" (
    "property_id" "uuid" NOT NULL,
    "account_id" "uuid" NOT NULL,
    "excluded" boolean DEFAULT true NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "changed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "changed_by" "text" NOT NULL,
    CONSTRAINT "consumption_account_exclusions_changed_by_check" CHECK ((("length"("changed_by") >= 1) AND ("length"("changed_by") <= 160))),
    CONSTRAINT "consumption_account_exclusions_revision_check" CHECK (("revision" > 0))
);


CREATE TABLE "gestao"."consumption_account_review_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "account_id" "uuid" NOT NULL,
    "action" "text" NOT NULL,
    "before_state" "jsonb",
    "after_state" "jsonb" NOT NULL,
    "actor" "text" NOT NULL,
    "reason" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "consumption_account_review_history_action_check" CHECK (("action" = ANY (ARRAY['link'::"text", 'finalize'::"text", 'reopen'::"text", 'dissociate'::"text"]))),
    CONSTRAINT "consumption_account_review_history_actor_check" CHECK ((("length"("actor") >= 1) AND ("length"("actor") <= 160))),
    CONSTRAINT "consumption_account_review_history_reason_check" CHECK ((("length"("reason") >= 10) AND ("length"("reason") <= 300)))
);


CREATE TABLE "gestao"."consumption_account_reviews" (
    "property_id" "uuid" NOT NULL,
    "account_id" "uuid" NOT NULL,
    "reservation_external_id" "text",
    "reservation_reference" "text",
    "source_version" integer NOT NULL,
    "source_total_cents" bigint NOT NULL,
    "source_items" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "state" "text" NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "reviewed_by" "text" NOT NULL,
    "review_reason" "text" NOT NULL,
    "reviewed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "finalized_at" timestamp with time zone,
    CONSTRAINT "consumption_account_reviews_check" CHECK ((("state" = 'finalized'::"text") = ("finalized_at" IS NOT NULL))),
    CONSTRAINT "consumption_account_reviews_reservation_external_id_check" CHECK ((("length"("reservation_external_id") >= 1) AND ("length"("reservation_external_id") <= 120))),
    CONSTRAINT "consumption_account_reviews_reservation_reference_check" CHECK ((("length"("reservation_reference") >= 1) AND ("length"("reservation_reference") <= 120))),
    CONSTRAINT "consumption_account_reviews_review_reason_check" CHECK ((("length"("review_reason") >= 10) AND ("length"("review_reason") <= 300))),
    CONSTRAINT "consumption_account_reviews_reviewed_by_check" CHECK ((("length"("reviewed_by") >= 1) AND ("length"("reviewed_by") <= 160))),
    CONSTRAINT "consumption_account_reviews_revision_check" CHECK (("revision" > 0)),
    CONSTRAINT "consumption_account_reviews_source_items_check" CHECK (("jsonb_typeof"("source_items") = 'array'::"text")),
    CONSTRAINT "consumption_account_reviews_source_total_cents_check" CHECK ((("source_total_cents" >= 0) AND ("source_total_cents" <= '9007199254740991'::bigint))),
    CONSTRAINT "consumption_account_reviews_source_version_check" CHECK (("source_version" > 0)),
    CONSTRAINT "consumption_account_reviews_state_check" CHECK (("state" = ANY (ARRAY['unlinked'::"text", 'linked'::"text", 'finalized'::"text"]))),
    CONSTRAINT "consumption_review_destination_check" CHECK (((("state" = 'unlinked'::"text") AND ("reservation_external_id" IS NULL) AND ("reservation_reference" IS NULL)) OR (("state" = ANY (ARRAY['linked'::"text", 'finalized'::"text"])) AND ("reservation_external_id" IS NOT NULL) AND ("reservation_reference" IS NOT NULL))))
);


CREATE TABLE "gestao"."financial_account_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "account_id" "uuid" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "request_payload" "jsonb" NOT NULL,
    "before_state" "jsonb",
    "after_state" "jsonb" NOT NULL,
    "actor" "text" NOT NULL,
    "reason" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "financial_account_history_reason_check" CHECK ((("length"("reason") >= 3) AND ("length"("reason") <= 300)))
);


CREATE TABLE "gestao"."financial_account_movements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "account_id" "uuid" NOT NULL,
    "receipt_id" "uuid" NOT NULL,
    "movement_type" "text" NOT NULL,
    "effective_date" "date" NOT NULL,
    "amount_cents" bigint NOT NULL,
    "actor" "text" NOT NULL,
    "reason" "text" NOT NULL,
    "recorded_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "financial_account_movements_amount_cents_check" CHECK ((("amount_cents" <> 0) AND (("amount_cents" >= '-9007199254740991'::bigint) AND ("amount_cents" <= '9007199254740991'::bigint)))),
    CONSTRAINT "financial_account_movements_movement_type_check" CHECK (("movement_type" = ANY (ARRAY['receipt_post'::"text", 'receipt_reverse'::"text"])))
);


COMMENT ON TABLE "gestao"."financial_account_movements" IS 'Append-only postings. Balance = opening balance + sum of signed postings.';


CREATE TABLE "gestao"."financial_accounts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "kind" "text" NOT NULL,
    "bank_code" "text",
    "bank_name" "text",
    "agency" "text",
    "account_number" "text",
    "account_digit" "text",
    "account_type" "text",
    "holder_name" "text",
    "holder_document" "text",
    "pix_key" "text",
    "opening_date" "date" NOT NULL,
    "opening_balance_cents" bigint NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "revision" integer DEFAULT 0 NOT NULL,
    "creation_request_id" "uuid" NOT NULL,
    "created_by" "text" NOT NULL,
    "updated_by" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "financial_accounts_account_digit_check" CHECK ((("account_digit" IS NULL) OR (("length"("btrim"("account_digit")) >= 1) AND ("length"("btrim"("account_digit")) <= 4)))),
    CONSTRAINT "financial_accounts_account_number_check" CHECK ((("account_number" IS NULL) OR (("length"("btrim"("account_number")) >= 1) AND ("length"("btrim"("account_number")) <= 30)))),
    CONSTRAINT "financial_accounts_account_type_check" CHECK ((("account_type" IS NULL) OR ("account_type" = ANY (ARRAY['checking'::"text", 'savings'::"text", 'payment'::"text"])))),
    CONSTRAINT "financial_accounts_agency_check" CHECK ((("agency" IS NULL) OR (("length"("btrim"("agency")) >= 1) AND ("length"("btrim"("agency")) <= 20)))),
    CONSTRAINT "financial_accounts_bank_code_check" CHECK ((("bank_code" IS NULL) OR ("bank_code" ~ '^[0-9]{3}$'::"text"))),
    CONSTRAINT "financial_accounts_bank_name_check" CHECK ((("bank_name" IS NULL) OR (("length"("btrim"("bank_name")) >= 2) AND ("length"("btrim"("bank_name")) <= 120)))),
    CONSTRAINT "financial_accounts_check" CHECK (((("kind" = 'cash'::"text") AND ("bank_code" IS NULL) AND ("bank_name" IS NULL) AND ("agency" IS NULL) AND ("account_number" IS NULL) AND ("account_digit" IS NULL) AND ("account_type" IS NULL) AND ("holder_name" IS NULL) AND ("holder_document" IS NULL) AND ("pix_key" IS NULL)) OR (("kind" = 'bank'::"text") AND ("bank_code" IS NOT NULL) AND ("bank_name" IS NOT NULL) AND ("agency" IS NOT NULL) AND ("account_number" IS NOT NULL) AND ("account_type" IS NOT NULL) AND ("holder_name" IS NOT NULL) AND ("holder_document" IS NOT NULL)))),
    CONSTRAINT "financial_accounts_holder_document_check" CHECK ((("holder_document" IS NULL) OR ("holder_document" ~ '^[0-9]{11}([0-9]{3})?$'::"text"))),
    CONSTRAINT "financial_accounts_holder_name_check" CHECK ((("holder_name" IS NULL) OR (("length"("btrim"("holder_name")) >= 2) AND ("length"("btrim"("holder_name")) <= 160)))),
    CONSTRAINT "financial_accounts_kind_check" CHECK (("kind" = ANY (ARRAY['bank'::"text", 'cash'::"text"]))),
    CONSTRAINT "financial_accounts_name_check" CHECK ((("length"("btrim"("name")) >= 2) AND ("length"("btrim"("name")) <= 80))),
    CONSTRAINT "financial_accounts_opening_balance_cents_check" CHECK ((("opening_balance_cents" >= '-9007199254740991'::bigint) AND ("opening_balance_cents" <= '9007199254740991'::bigint))),
    CONSTRAINT "financial_accounts_pix_key_check" CHECK ((("pix_key" IS NULL) OR (("length"("btrim"("pix_key")) >= 3) AND ("length"("btrim"("pix_key")) <= 160))))
);


COMMENT ON TABLE "gestao"."financial_accounts" IS 'Internal bank/cash ledger accounts, not a live bank balance or banking connection.';


CREATE TABLE "gestao"."financial_event_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "entity_type" "text" NOT NULL,
    "entity_id" "uuid" NOT NULL,
    "action" "text" NOT NULL,
    "actor" "text",
    "reason" "text",
    "before_state" "jsonb",
    "after_state" "jsonb",
    "occurred_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "financial_event_history_action_check" CHECK (("action" = ANY (ARRAY['created'::"text", 'updated'::"text", 'cancelled'::"text", 'reversed'::"text", 'reopened'::"text", 'allocated'::"text", 'reconciled'::"text"]))),
    CONSTRAINT "financial_event_history_entity_type_check" CHECK (("entity_type" = ANY (ARRAY['receivable'::"text", 'payout_batch'::"text", 'payout_allocation'::"text", 'financial_receipt'::"text", 'financial_allocation'::"text"]))),
    CONSTRAINT "financial_event_history_reason_check" CHECK ((("reason" IS NULL) OR (("char_length"("reason") >= 3) AND ("char_length"("reason") <= 300))))
);


CREATE SEQUENCE "gestao"."financial_receipt_code_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


CREATE TABLE "gestao"."financial_receipts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "receipt_code" "text" DEFAULT ('REC-'::"text" || "lpad"(("nextval"('"gestao"."financial_receipt_code_seq"'::"regclass"))::"text", 8, '0'::"text")) NOT NULL,
    "effective_date" "date" NOT NULL,
    "amount_cents" bigint NOT NULL,
    "method" "text" NOT NULL,
    "financial_account" "text" DEFAULT 'Banco do Brasil'::"text" NOT NULL,
    "external_reference" "text",
    "description" "text",
    "source" "text" DEFAULT 'manual'::"text" NOT NULL,
    "source_key" "text" DEFAULT ("gen_random_uuid"())::"text" NOT NULL,
    "status" "text" DEFAULT 'unmatched'::"text" NOT NULL,
    "reconciliation_note" "text",
    "last_modified_by" "text",
    "last_modified_reason" "text",
    "reconciled_at" timestamp with time zone,
    "reopened_at" timestamp with time zone,
    "reopened_by" "text",
    "cancelled_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "distribution_version" integer DEFAULT 0 NOT NULL,
    "distributed_cents" bigint DEFAULT 0 NOT NULL,
    "account_id" "uuid" NOT NULL,
    CONSTRAINT "cancelled_receipt_distribution_check" CHECK ((("status" <> 'cancelled'::"text") OR ("distributed_cents" = 0))),
    CONSTRAINT "financial_receipts_amount_cents_check" CHECK (("amount_cents" > 0)),
    CONSTRAINT "financial_receipts_check" CHECK ((("status" <> 'reconciled'::"text") OR ("reconciled_at" IS NOT NULL))),
    CONSTRAINT "financial_receipts_check1" CHECK ((("status" <> 'cancelled'::"text") OR (("cancelled_at" IS NOT NULL) AND ("last_modified_reason" IS NOT NULL)))),
    CONSTRAINT "financial_receipts_description_check" CHECK ((("description" IS NULL) OR (("char_length"("description") >= 1) AND ("char_length"("description") <= 200)))),
    CONSTRAINT "financial_receipts_external_reference_check" CHECK ((("external_reference" IS NULL) OR (("char_length"("external_reference") >= 1) AND ("char_length"("external_reference") <= 160)))),
    CONSTRAINT "financial_receipts_financial_account_check" CHECK ((("char_length"("financial_account") >= 2) AND ("char_length"("financial_account") <= 120))),
    CONSTRAINT "financial_receipts_last_modified_reason_check" CHECK ((("last_modified_reason" IS NULL) OR (("char_length"("last_modified_reason") >= 3) AND ("char_length"("last_modified_reason") <= 300)))),
    CONSTRAINT "financial_receipts_method_check" CHECK (("method" = ANY (ARRAY['bank_transfer'::"text", 'pix'::"text", 'cash'::"text", 'other'::"text"]))),
    CONSTRAINT "financial_receipts_reconciliation_note_check" CHECK ((("reconciliation_note" IS NULL) OR (("char_length"("reconciliation_note") >= 3) AND ("char_length"("reconciliation_note") <= 300)))),
    CONSTRAINT "financial_receipts_source_check" CHECK (("source" = 'manual'::"text")),
    CONSTRAINT "financial_receipts_status_check" CHECK (("status" = ANY (ARRAY['unmatched'::"text", 'partially_allocated'::"text", 'allocated'::"text", 'reconciled'::"text", 'cancelled'::"text", 'divergent'::"text"]))),
    CONSTRAINT "receipt_distribution_amount_check" CHECK ((("distributed_cents" >= 0) AND ("distributed_cents" <= "amount_cents")))
);


COMMENT ON TABLE "gestao"."financial_receipts" IS 'Créditos efetivos em conta, criados manualmente nesta fase; nunca gerados pela Stays.';


CREATE TABLE "gestao"."financial_reset_audit" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "receipts_removed" integer NOT NULL,
    "distributions_removed" integer NOT NULL,
    "reason" "text" NOT NULL,
    "occurred_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


CREATE TABLE "gestao"."fiscal_adn_cursors" (
    "property_id" "uuid" NOT NULL,
    "environment" "text" NOT NULL,
    "last_nsu" bigint DEFAULT 0 NOT NULL,
    "revision" bigint DEFAULT 0 NOT NULL,
    "last_checked_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "fiscal_adn_cursors_environment_check" CHECK (("environment" = ANY (ARRAY['production'::"text", 'restricted'::"text"]))),
    CONSTRAINT "fiscal_adn_cursors_last_nsu_check" CHECK (("last_nsu" >= 0)),
    CONSTRAINT "fiscal_adn_cursors_revision_check" CHECK (("revision" >= 0))
);


CREATE TABLE "gestao"."fiscal_adn_entries" (
    "property_id" "uuid" NOT NULL,
    "environment" "text" NOT NULL,
    "nsu" bigint NOT NULL,
    "access_key" "text" NOT NULL,
    "document_type" "text" NOT NULL,
    "event_type" "text",
    "company_roles" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "generated_at" timestamp with time zone NOT NULL,
    "payload_sha256" "text" NOT NULL,
    "payload_ciphertext" "text" NOT NULL,
    "payload_iv" "text" NOT NULL,
    "payload_tag" "text" NOT NULL,
    "imported_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "fiscal_adn_entries_access_key_check" CHECK ((("length"("access_key") >= 1) AND ("length"("access_key") <= 100))),
    CONSTRAINT "fiscal_adn_entries_check" CHECK ((("document_type" = 'EVENTO'::"text") = ("event_type" IS NOT NULL))),
    CONSTRAINT "fiscal_adn_entries_company_roles_check" CHECK (("company_roles" <@ ARRAY['issuer'::"text", 'recipient'::"text", 'intermediary'::"text"])),
    CONSTRAINT "fiscal_adn_entries_document_type_check" CHECK (("document_type" = ANY (ARRAY['NFSE'::"text", 'EVENTO'::"text"]))),
    CONSTRAINT "fiscal_adn_entries_event_type_check" CHECK ((("event_type" IS NULL) OR (("length"("event_type") >= 1) AND ("length"("event_type") <= 100)))),
    CONSTRAINT "fiscal_adn_entries_nsu_check" CHECK (("nsu" > 0)),
    CONSTRAINT "fiscal_adn_entries_payload_ciphertext_check" CHECK ((("length"("payload_ciphertext") >= 24) AND ("length"("payload_ciphertext") <= 8388608))),
    CONSTRAINT "fiscal_adn_entries_payload_iv_check" CHECK ((("length"("payload_iv") >= 16) AND ("length"("payload_iv") <= 24))),
    CONSTRAINT "fiscal_adn_entries_payload_sha256_check" CHECK (("payload_sha256" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "fiscal_adn_entries_payload_tag_check" CHECK ((("length"("payload_tag") >= 16) AND ("length"("payload_tag") <= 32)))
);


CREATE TABLE "gestao"."fiscal_sieg_coverage" (
    "property_id" "uuid" NOT NULL,
    "period" "text" NOT NULL,
    "cutoff_date" "date" NOT NULL,
    "source_rows" integer NOT NULL,
    "imported_rows" integer NOT NULL,
    "observed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "note" "text" DEFAULT 'SIEG Notas baixadas; conferência contábil pendente'::"text" NOT NULL,
    CONSTRAINT "fiscal_sieg_coverage_check" CHECK (("to_char"(("cutoff_date")::timestamp with time zone, 'YYYY-MM'::"text") = "period")),
    CONSTRAINT "fiscal_sieg_coverage_check1" CHECK ((("imported_rows" >= 0) AND ("imported_rows" <= "source_rows"))),
    CONSTRAINT "fiscal_sieg_coverage_period_check" CHECK (("period" ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'::"text")),
    CONSTRAINT "fiscal_sieg_coverage_source_rows_check" CHECK (("source_rows" >= 0))
);


CREATE TABLE "gestao"."fiscal_sieg_documents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "identity_hash" "text" NOT NULL,
    "model" "text" NOT NULL,
    "company_role" "text" NOT NULL,
    "access_key_suffix" "text" NOT NULL,
    "source_period" "text" NOT NULL,
    "issued_at" timestamp with time zone,
    "pdf_available" boolean NOT NULL,
    "zip_sha256" "text" NOT NULL,
    "xml_sha256" "text" NOT NULL,
    "pdf_sha256" "text",
    "archive_ciphertext" "text" NOT NULL,
    "imported_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "supplier_name" "text",
    "note_amount_cents" bigint,
    CONSTRAINT "fiscal_sieg_documents_access_key_suffix_check" CHECK (("access_key_suffix" ~ '^[0-9]{6}$'::"text")),
    CONSTRAINT "fiscal_sieg_documents_archive_ciphertext_check" CHECK ((("length"("archive_ciphertext") >= 70) AND ("length"("archive_ciphertext") <= 16777216))),
    CONSTRAINT "fiscal_sieg_documents_check" CHECK (("pdf_available" = ("pdf_sha256" IS NOT NULL))),
    CONSTRAINT "fiscal_sieg_documents_company_role_check" CHECK (("company_role" = ANY (ARRAY['issuer'::"text", 'recipient'::"text", 'other'::"text"]))),
    CONSTRAINT "fiscal_sieg_documents_identity_hash_check" CHECK (("identity_hash" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "fiscal_sieg_documents_model_check" CHECK (("model" = ANY (ARRAY['NFE'::"text", 'CTE'::"text", 'NFSE'::"text"]))),
    CONSTRAINT "fiscal_sieg_documents_note_amount_cents_check" CHECK ((("note_amount_cents" IS NULL) OR ("note_amount_cents" >= 0))),
    CONSTRAINT "fiscal_sieg_documents_pdf_sha256_check" CHECK ((("pdf_sha256" IS NULL) OR ("pdf_sha256" ~ '^[0-9a-f]{64}$'::"text"))),
    CONSTRAINT "fiscal_sieg_documents_source_period_check" CHECK (("source_period" ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'::"text")),
    CONSTRAINT "fiscal_sieg_documents_supplier_name_check" CHECK ((("supplier_name" IS NULL) OR (("length"("supplier_name") >= 1) AND ("length"("supplier_name") <= 200)))),
    CONSTRAINT "fiscal_sieg_documents_xml_sha256_check" CHECK (("xml_sha256" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "fiscal_sieg_documents_zip_sha256_check" CHECK (("zip_sha256" ~ '^[0-9a-f]{64}$'::"text"))
);


CREATE TABLE "gestao"."operational_source_snapshots" (
    "property_id" "uuid" NOT NULL,
    "source" "text" NOT NULL,
    "scope_hash" "text" NOT NULL,
    "schema_version" smallint NOT NULL,
    "observed_at" timestamp with time zone NOT NULL,
    "item_count" integer NOT NULL,
    "payload_hash" "text" NOT NULL,
    "payload_ciphertext" "text" NOT NULL,
    "saved_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "operational_source_snapshots_item_count_check" CHECK (("item_count" >= 0)),
    CONSTRAINT "operational_source_snapshots_payload_ciphertext_check" CHECK ((("octet_length"("payload_ciphertext") >= 40) AND ("octet_length"("payload_ciphertext") <= 12000000))),
    CONSTRAINT "operational_source_snapshots_payload_hash_check" CHECK (("payload_hash" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "operational_source_snapshots_schema_version_check" CHECK (("schema_version" = 1)),
    CONSTRAINT "operational_source_snapshots_scope_hash_check" CHECK (("scope_hash" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "operational_source_snapshots_source_check" CHECK (("source" = ANY (ARRAY['stays'::"text", 'consumos'::"text"])))
);


CREATE TABLE "gestao"."ota_settlement_batches" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "channel" "text" NOT NULL,
    "expected_date" "date",
    "status" "text" DEFAULT 'open'::"text" NOT NULL,
    "version" integer DEFAULT 0 NOT NULL,
    "receipt_id" "uuid",
    "receipt_created" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "automation_key" "text",
    CONSTRAINT "ota_settlement_batches_channel_check" CHECK (("channel" = ANY (ARRAY['booking'::"text", 'airbnb'::"text", 'decolar'::"text", 'expedia'::"text"]))),
    CONSTRAINT "ota_settlement_batches_check" CHECK ((("status" = 'received'::"text") = ("receipt_id" IS NOT NULL))),
    CONSTRAINT "ota_settlement_batches_status_check" CHECK (("status" = ANY (ARRAY['open'::"text", 'received'::"text", 'cancelled'::"text"]))),
    CONSTRAINT "ota_settlement_batches_title_check" CHECK ((("length"("title") >= 2) AND ("length"("title") <= 120)))
);


CREATE TABLE "gestao"."ota_settlement_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "batch_id" "uuid" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "request_payload" "jsonb" NOT NULL,
    "action" "text" NOT NULL,
    "reason" "text" NOT NULL,
    "actor" "text" NOT NULL,
    "before_state" "jsonb",
    "after_state" "jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


CREATE TABLE "gestao"."ota_settlement_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "batch_id" "uuid" NOT NULL,
    "charge_id" "uuid" NOT NULL,
    "source_cents" bigint NOT NULL,
    "gross_cents" bigint NOT NULL,
    "commission_cents" bigint NOT NULL,
    "net_cents" bigint NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "commission_confirmed" boolean DEFAULT true NOT NULL,
    CONSTRAINT "ota_settlement_items_check" CHECK (("net_cents" = ("gross_cents" - "commission_cents"))),
    CONSTRAINT "ota_settlement_items_commission_cents_check" CHECK (("commission_cents" >= 0)),
    CONSTRAINT "ota_settlement_items_gross_cents_check" CHECK ((("gross_cents" >= 1) AND ("gross_cents" <= '9007199254740991'::bigint))),
    CONSTRAINT "ota_settlement_items_net_cents_check" CHECK (("net_cents" > 0)),
    CONSTRAINT "ota_settlement_items_source_cents_check" CHECK (("source_cents" > 0))
);


CREATE TABLE "gestao"."performance_measurements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "route_key" "text" NOT NULL,
    "stage" "text" NOT NULL,
    "source" "text" NOT NULL,
    "duration_ms" integer NOT NULL,
    "outcome" "text" NOT NULL,
    "environment" "text" NOT NULL,
    "recorded_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "performance_measurements_duration_ms_check" CHECK ((("duration_ms" >= 0) AND ("duration_ms" <= 120000))),
    CONSTRAINT "performance_measurements_environment_check" CHECK (("environment" = ANY (ARRAY['development'::"text", 'preview'::"text", 'production'::"text", 'unknown'::"text"]))),
    CONSTRAINT "performance_measurements_outcome_check" CHECK (("outcome" = ANY (ARRAY['ok'::"text", 'error'::"text"]))),
    CONSTRAINT "performance_measurements_route_key_check" CHECK (("route_key" = ANY (ARRAY['reservations_list'::"text", 'reservation_detail'::"text", 'lodging_revenue'::"text"]))),
    CONSTRAINT "performance_measurements_source_check" CHECK (("source" = ANY (ARRAY['server'::"text", 'browser'::"text"]))),
    CONSTRAINT "performance_measurements_stage_check" CHECK (("stage" = ANY (ARRAY['server_render'::"text", 'browser_ready'::"text", 'modal_open'::"text"])))
);


COMMENT ON TABLE "gestao"."performance_measurements" IS 'Medições técnicas agregáveis. Não armazena usuário, IP, URL, reserva, hóspede, valores, payloads ou cookies. Retenção operacional: 90 dias.';


CREATE TABLE "gestao"."properties" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "timezone" "text" DEFAULT 'America/Recife'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "properties_name_check" CHECK ((("char_length"("name") >= 1) AND ("char_length"("name") <= 120)))
);


CREATE TABLE "gestao"."receipt_distribution_changes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "receipt_id" "uuid" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "request_payload" "jsonb" NOT NULL,
    "before_items" "jsonb" NOT NULL,
    "after_items" "jsonb" NOT NULL,
    "resulting_version" integer NOT NULL,
    "actor" "text" NOT NULL,
    "reason" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "receipt_distribution_changes_reason_check" CHECK ((("length"("reason") >= 3) AND ("length"("reason") <= 300)))
);


CREATE TABLE "gestao"."receipt_distributions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "receipt_id" "uuid" NOT NULL,
    "charge_id" "uuid" NOT NULL,
    "amount_cents" bigint NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "created_by" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "reversed_at" timestamp with time zone,
    "reversed_by" "text",
    "reason" "text" NOT NULL,
    CONSTRAINT "receipt_distributions_amount_cents_check" CHECK ((("amount_cents" >= 1) AND ("amount_cents" <= '9007199254740991'::bigint))),
    CONSTRAINT "receipt_distributions_check" CHECK (((("status" = 'active'::"text") AND ("reversed_at" IS NULL) AND ("reversed_by" IS NULL)) OR (("status" = 'reversed'::"text") AND ("reversed_at" IS NOT NULL) AND ("reversed_by" IS NOT NULL)))),
    CONSTRAINT "receipt_distributions_reason_check" CHECK ((("length"("reason") >= 3) AND ("length"("reason") <= 300))),
    CONSTRAINT "receipt_distributions_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'reversed'::"text"])))
);


COMMENT ON TABLE "gestao"."receipt_distributions" IS 'Where actual money was applied. Never a second financial receipt; OTA commissions are not deducted here.';


CREATE TABLE "gestao"."reservation_commission_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "reservation_external_id" "text" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "request_payload" "jsonb" NOT NULL,
    "before_state" "jsonb",
    "after_state" "jsonb" NOT NULL,
    "resulting_revision" integer NOT NULL,
    "actor" "text" NOT NULL,
    "reason" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "reservation_commission_history_reason_check" CHECK ((("length"("btrim"("reason")) >= 3) AND ("length"("btrim"("reason")) <= 300)))
);


CREATE TABLE "gestao"."reservation_commission_overrides" (
    "property_id" "uuid" NOT NULL,
    "reservation_external_id" "text" NOT NULL,
    "channel" "text" NOT NULL,
    "lodging_cents" bigint NOT NULL,
    "commission_cents" bigint NOT NULL,
    "revision" integer NOT NULL,
    "updated_by" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "reservation_commission_overrides_channel_check" CHECK (("channel" = ANY (ARRAY['booking'::"text", 'airbnb'::"text", 'decolar'::"text", 'expedia'::"text"]))),
    CONSTRAINT "reservation_commission_overrides_check" CHECK ((("channel" = 'expedia'::"text") OR ("commission_cents" < "lodging_cents"))),
    CONSTRAINT "reservation_commission_overrides_commission_cents_check" CHECK ((("commission_cents" >= 0) AND ("commission_cents" <= '9007199254740991'::bigint))),
    CONSTRAINT "reservation_commission_overrides_lodging_cents_check" CHECK ((("lodging_cents" >= 1) AND ("lodging_cents" <= '9007199254740991'::bigint))),
    CONSTRAINT "reservation_commission_overrides_revision_check" CHECK (("revision" > 0))
);


CREATE TABLE "gestao"."reservation_extra_consumption_links" (
    "property_id" "uuid" NOT NULL,
    "reservation_external_id" "text" NOT NULL,
    "extra_item_id" "text" NOT NULL,
    "imported_charge_id" "uuid" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "created_by" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


CREATE TABLE "gestao"."reservation_invoice_events" (
    "id" bigint NOT NULL,
    "property_id" "uuid" NOT NULL,
    "invoice_id" "uuid" NOT NULL,
    "status" "text" NOT NULL,
    "revision" integer NOT NULL,
    "actor" "text" NOT NULL,
    "sealed_payload" "text" NOT NULL,
    "snapshot_hash" "text" NOT NULL,
    "amount_cents" bigint NOT NULL,
    "dps_number" bigint NOT NULL,
    "number" "text",
    "scope" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "gestao"."reservation_invoice_events" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "gestao"."reservation_invoice_events_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


CREATE TABLE "gestao"."reservation_invoices" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "reservation_external_id" "text" NOT NULL,
    "dps_number" bigint NOT NULL,
    "status" "text" NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "amount_cents" bigint NOT NULL,
    "snapshot_hash" "text" NOT NULL,
    "sealed_payload" "text" NOT NULL,
    "number" "text",
    "scope" "text" DEFAULT 'total'::"text" NOT NULL,
    "actor" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "reservation_invoices_amount_cents_check" CHECK ((("amount_cents" > 0) AND ("amount_cents" <= '999999999999'::bigint))),
    CONSTRAINT "reservation_invoices_check" CHECK ((("status" = ANY (ARRAY['issued'::"text", 'cancelled'::"text"])) = ("number" IS NOT NULL))),
    CONSTRAINT "reservation_invoices_revision_check" CHECK (("revision" > 0)),
    CONSTRAINT "reservation_invoices_scope_check" CHECK (("scope" = ANY (ARRAY['total'::"text", 'lodging_only'::"text"]))),
    CONSTRAINT "reservation_invoices_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'submitting'::"text", 'unknown'::"text", 'rejected'::"text", 'issued'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "gestao"."reservation_invoices" ALTER COLUMN "dps_number" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "gestao"."reservation_invoices_dps_number_seq"
    START WITH 2
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


CREATE TABLE "gestao"."reservation_price_books" (
    "property_id" "uuid" NOT NULL,
    "reservation_external_id" "text" NOT NULL,
    "items" "jsonb" NOT NULL,
    "total_cents" bigint NOT NULL,
    "source_key" "text" NOT NULL,
    "source_total_cents" bigint NOT NULL,
    "revision" integer NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "reservation_price_books_items_check" CHECK (("jsonb_typeof"("items") = 'array'::"text")),
    CONSTRAINT "reservation_price_books_revision_check" CHECK (("revision" > 0)),
    CONSTRAINT "reservation_price_books_total_cents_check" CHECK ((("total_cents" >= 0) AND ("total_cents" <= '9007199254740991'::bigint)))
);


CREATE TABLE "gestao"."reservation_price_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "reservation_external_id" "text" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "request_payload" "jsonb" NOT NULL,
    "before_state" "jsonb",
    "after_state" "jsonb" NOT NULL,
    "resulting_revision" integer NOT NULL,
    "actor" "text" NOT NULL,
    "reason" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


CREATE TABLE "gestao"."reservation_receivables" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "legacy_transaction_id" "uuid",
    "transaction_code" "text",
    "reservation_external_id" "text" NOT NULL,
    "reservation_reference" "text" NOT NULL,
    "listing_external_id" "text" NOT NULL,
    "listing_name" "text" NOT NULL,
    "guest_name" "text",
    "channel" "text" NOT NULL,
    "nature" "text" NOT NULL,
    "gross_cents" bigint NOT NULL,
    "commission_cents" bigint,
    "deduction_cents" bigint DEFAULT 0 NOT NULL,
    "adjustment_cents" bigint DEFAULT 0 NOT NULL,
    "net_expected_cents" bigint,
    "competence_date" "date" NOT NULL,
    "expected_payment_date_imported" "date",
    "expected_payment_date" "date",
    "expected_payment_window_end" "date",
    "expected_payment_source" "text" DEFAULT 'policy'::"text" NOT NULL,
    "platform_event_date" "date",
    "platform_status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "source" "text" NOT NULL,
    "source_key" "text" NOT NULL,
    "source_external_id" "text",
    "source_status" "text",
    "commission_source" "text" NOT NULL,
    "data_quality" "text" DEFAULT 'complete'::"text" NOT NULL,
    "status" "text" DEFAULT 'projected'::"text" NOT NULL,
    "last_modified_by" "text",
    "last_modified_reason" "text",
    "reopened_at" timestamp with time zone,
    "reopened_by" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "payment_method" "text",
    CONSTRAINT "reservation_receivables_channel_check" CHECK (("channel" = ANY (ARRAY['direct'::"text", 'site'::"text", 'booking'::"text", 'airbnb'::"text", 'decolar'::"text", 'expedia'::"text", 'other'::"text"]))),
    CONSTRAINT "reservation_receivables_check" CHECK (((("commission_cents" IS NULL) AND ("net_expected_cents" IS NULL)) OR (("commission_cents" IS NOT NULL) AND ("net_expected_cents" = ((("gross_cents" - "commission_cents") - "deduction_cents") + "adjustment_cents"))))),
    CONSTRAINT "reservation_receivables_check1" CHECK ((("expected_payment_window_end" IS NULL) OR ("expected_payment_date" IS NULL) OR ("expected_payment_window_end" >= "expected_payment_date"))),
    CONSTRAINT "reservation_receivables_commission_cents_check" CHECK ((("commission_cents" IS NULL) OR ("commission_cents" >= 0))),
    CONSTRAINT "reservation_receivables_commission_source_check" CHECK (("commission_source" = ANY (ARRAY['stays'::"text", 'manual'::"text", 'unavailable'::"text", 'not_applicable'::"text"]))),
    CONSTRAINT "reservation_receivables_data_quality_check" CHECK (("data_quality" = ANY (ARRAY['complete'::"text", 'commission_pending'::"text", 'date_pending'::"text", 'link_pending'::"text", 'review_required'::"text"]))),
    CONSTRAINT "reservation_receivables_deduction_cents_check" CHECK (("deduction_cents" >= 0)),
    CONSTRAINT "reservation_receivables_expected_payment_source_check" CHECK (("expected_payment_source" = ANY (ARRAY['policy'::"text", 'stays'::"text", 'manual'::"text", 'extranet'::"text"]))),
    CONSTRAINT "reservation_receivables_gross_cents_check" CHECK (("gross_cents" > 0)),
    CONSTRAINT "reservation_receivables_last_modified_reason_check" CHECK ((("last_modified_reason" IS NULL) OR (("char_length"("last_modified_reason") >= 3) AND ("char_length"("last_modified_reason") <= 300)))),
    CONSTRAINT "reservation_receivables_listing_external_id_check" CHECK ((("char_length"("listing_external_id") >= 1) AND ("char_length"("listing_external_id") <= 120))),
    CONSTRAINT "reservation_receivables_listing_name_check" CHECK ((("char_length"("listing_name") >= 1) AND ("char_length"("listing_name") <= 160))),
    CONSTRAINT "reservation_receivables_nature_check" CHECK (("nature" = ANY (ARRAY['direct_charge'::"text", 'ota_charge'::"text", 'adjustment'::"text", 'reversal'::"text"]))),
    CONSTRAINT "reservation_receivables_net_expected_cents_check" CHECK ((("net_expected_cents" IS NULL) OR ("net_expected_cents" >= 0))),
    CONSTRAINT "reservation_receivables_payment_method_check" CHECK (("payment_method" = ANY (ARRAY['pix'::"text", 'cash'::"text", 'bank_transfer'::"text", 'credit_card'::"text", 'debit_card'::"text", 'payment_link'::"text", 'ota'::"text", 'other'::"text"]))),
    CONSTRAINT "reservation_receivables_platform_status_check" CHECK (("platform_status" = ANY (ARRAY['pending'::"text", 'confirmed'::"text", 'cancelled'::"text", 'unavailable'::"text"]))),
    CONSTRAINT "reservation_receivables_reservation_external_id_check" CHECK ((("char_length"("reservation_external_id") >= 1) AND ("char_length"("reservation_external_id") <= 120))),
    CONSTRAINT "reservation_receivables_reservation_reference_check" CHECK ((("char_length"("reservation_reference") >= 1) AND ("char_length"("reservation_reference") <= 120))),
    CONSTRAINT "reservation_receivables_source_check" CHECK (("source" = ANY (ARRAY['manual'::"text", 'stays'::"text", 'legacy'::"text"]))),
    CONSTRAINT "reservation_receivables_status_check" CHECK (("status" = ANY (ARRAY['projected'::"text", 'awaiting_event'::"text", 'awaiting_payout'::"text", 'partially_settled'::"text", 'settled'::"text", 'overdue'::"text", 'cancelled'::"text", 'reversed'::"text", 'divergent'::"text"])))
);


COMMENT ON TABLE "gestao"."reservation_receivables" IS 'Fonte canônica da receita de hospedagem; eventos Stays não representam crédito bancário.';


COMMENT ON COLUMN "gestao"."reservation_receivables"."payment_method" IS 'Recorded payment method, independent of sales channel. NULL means unknown.';


CREATE SEQUENCE "gestao"."reservation_transaction_code_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


CREATE TABLE "gestao"."reservation_transaction_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "transaction_id" "uuid" NOT NULL,
    "reservation_external_id" "text" NOT NULL,
    "action" "gestao"."reservation_transaction_history_action" NOT NULL,
    "before_state" "jsonb",
    "after_state" "jsonb",
    "occurred_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


CREATE TABLE "gestao"."reservation_transactions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "reservation_external_id" "text" NOT NULL,
    "reservation_reference" "text" NOT NULL,
    "listing_external_id" "text" NOT NULL,
    "listing_name" "text" NOT NULL,
    "guest_name" "text",
    "description" "text" NOT NULL,
    "amount_cents" bigint NOT NULL,
    "origin" "gestao"."manual_transaction_origin" NOT NULL,
    "origin_detail" "text",
    "status" "gestao"."manual_transaction_status" DEFAULT 'pending'::"gestao"."manual_transaction_status" NOT NULL,
    "payment_date" "date",
    "competence_date" "date" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "source" "text" DEFAULT 'manual'::"text" NOT NULL,
    "source_key" "text" DEFAULT ("gen_random_uuid"())::"text" NOT NULL,
    "source_status" "text",
    "deleted_at" timestamp with time zone,
    "transaction_code" "text" DEFAULT ('VC-TXN-'::"text" || "lpad"(("nextval"('"gestao"."reservation_transaction_code_seq"'::"regclass"))::"text", 7, '0'::"text")) NOT NULL,
    "commission_cents" bigint,
    "commission_source" "text" DEFAULT 'unavailable'::"text" NOT NULL,
    "expected_payment_date" "date",
    "expected_payment_date_source" "text",
    "canceled_at" timestamp with time zone,
    "canceled_reason" "text",
    CONSTRAINT "manual_reservation_transactions_amount_cents_check" CHECK (("amount_cents" > 0)),
    CONSTRAINT "manual_reservation_transactions_description_check" CHECK ((("char_length"("description") >= 1) AND ("char_length"("description") <= 300))),
    CONSTRAINT "manual_reservation_transactions_listing_external_id_check" CHECK ((("char_length"("listing_external_id") >= 1) AND ("char_length"("listing_external_id") <= 120))),
    CONSTRAINT "manual_reservation_transactions_listing_name_check" CHECK ((("char_length"("listing_name") >= 1) AND ("char_length"("listing_name") <= 160))),
    CONSTRAINT "manual_reservation_transactions_origin_detail_check" CHECK ((("origin_detail" IS NULL) OR (("char_length"("origin_detail") >= 1) AND ("char_length"("origin_detail") <= 160)))),
    CONSTRAINT "manual_reservation_transactions_reservation_external_id_check" CHECK ((("char_length"("reservation_external_id") >= 1) AND ("char_length"("reservation_external_id") <= 120))),
    CONSTRAINT "manual_reservation_transactions_reservation_reference_check" CHECK ((("char_length"("reservation_reference") >= 1) AND ("char_length"("reservation_reference") <= 120))),
    CONSTRAINT "reservation_transactions_canceled_reason_check" CHECK ((("canceled_reason" IS NULL) OR (("char_length"("canceled_reason") >= 3) AND ("char_length"("canceled_reason") <= 300)))),
    CONSTRAINT "reservation_transactions_commission_cents_check" CHECK ((("commission_cents" IS NULL) OR ("commission_cents" >= 0))),
    CONSTRAINT "reservation_transactions_commission_source_check" CHECK (("commission_source" = ANY (ARRAY['stays'::"text", 'manual'::"text", 'unavailable'::"text"]))),
    CONSTRAINT "reservation_transactions_expected_payment_date_source_check" CHECK (("expected_payment_date_source" = ANY (ARRAY['policy'::"text", 'stays'::"text", 'manual'::"text"]))),
    CONSTRAINT "reservation_transactions_source_check" CHECK (("source" = ANY (ARRAY['manual'::"text", 'stays'::"text"])))
);


CREATE TABLE "gestao"."stay_charge_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "charge_id" "uuid" NOT NULL,
    "before_state" "jsonb",
    "after_state" "jsonb" NOT NULL,
    "actor" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


CREATE TABLE "gestao"."stay_charges" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "property_id" "uuid" NOT NULL,
    "reservation_external_id" "text" NOT NULL,
    "reservation_reference" "text" NOT NULL,
    "listing_name" "text" NOT NULL,
    "kind" "text" NOT NULL,
    "source" "text" NOT NULL,
    "source_key" "text" NOT NULL,
    "source_version" "text",
    "source_observed_at" timestamp with time zone NOT NULL,
    "description" "text" NOT NULL,
    "collection_mode" "text" NOT NULL,
    "amount_cents" bigint NOT NULL,
    "distributed_cents" bigint DEFAULT 0 NOT NULL,
    "competence_date" "date" NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "revision" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "source_reservation_external_id" "text",
    "review_reason" "text",
    "reviewed_by" "text",
    "reviewed_at" timestamp with time zone,
    "source_amount_cents" bigint,
    "source_items" "jsonb",
    "local_items" "jsonb",
    "local_adjustment_reason" "text",
    "local_adjusted_by" "text",
    "local_adjusted_at" timestamp with time zone,
    "local_adjustment_request_id" "uuid",
    CONSTRAINT "consumption_local_items_check" CHECK ((("local_items" IS NULL) OR ("jsonb_typeof"("local_items") = 'array'::"text"))),
    CONSTRAINT "consumption_local_reason_check" CHECK ((("local_adjustment_reason" IS NULL) OR (("length"("local_adjustment_reason") >= 10) AND ("length"("local_adjustment_reason") <= 300)))),
    CONSTRAINT "consumption_review_reason_length" CHECK ((("review_reason" IS NULL) OR (("length"("review_reason") >= 10) AND ("length"("review_reason") <= 300)))),
    CONSTRAINT "consumption_source_amount_check" CHECK ((("source_amount_cents" IS NULL) OR (("source_amount_cents" >= 1) AND ("source_amount_cents" <= '9007199254740991'::bigint)))),
    CONSTRAINT "consumption_source_items_check" CHECK ((("source_items" IS NULL) OR ("jsonb_typeof"("source_items") = 'array'::"text"))),
    CONSTRAINT "stay_charges_amount_cents_check" CHECK (((("amount_cents" >= 0) AND ("amount_cents" <= '9007199254740991'::bigint)) AND (("amount_cents" > 0) OR ("source" = 'stays'::"text")))),
    CONSTRAINT "stay_charges_check" CHECK ((("distributed_cents" >= 0) AND ("distributed_cents" <= "amount_cents"))),
    CONSTRAINT "stay_charges_check1" CHECK ((("status" <> 'cancelled'::"text") OR ("distributed_cents" = 0))),
    CONSTRAINT "stay_charges_collection_mode_check" CHECK (("collection_mode" = ANY (ARRAY['direct'::"text", 'ota'::"text", 'unknown'::"text"]))),
    CONSTRAINT "stay_charges_description_check" CHECK ((("length"("description") >= 1) AND ("length"("description") <= 200))),
    CONSTRAINT "stay_charges_kind_check" CHECK (("kind" = ANY (ARRAY['lodging'::"text", 'extra'::"text", 'consumption'::"text"]))),
    CONSTRAINT "stay_charges_listing_name_check" CHECK ((("length"("listing_name") >= 1) AND ("length"("listing_name") <= 160))),
    CONSTRAINT "stay_charges_reservation_external_id_check" CHECK ((("length"("reservation_external_id") >= 1) AND ("length"("reservation_external_id") <= 120))),
    CONSTRAINT "stay_charges_reservation_reference_check" CHECK ((("length"("reservation_reference") >= 1) AND ("length"("reservation_reference") <= 120))),
    CONSTRAINT "stay_charges_source_check" CHECK (("source" = ANY (ARRAY['stays'::"text", 'manual'::"text", 'consumption_api'::"text"]))),
    CONSTRAINT "stay_charges_source_key_check" CHECK ((("length"("source_key") >= 1) AND ("length"("source_key") <= 240))),
    CONSTRAINT "stay_charges_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'cancelled'::"text"]))),
    CONSTRAINT "stay_charges_stays_identity_check" CHECK ((("source" <> 'stays'::"text") OR (("kind" = 'lodging'::"text") AND ("source_key" = ('reservation:'::"text" || "reservation_external_id"))) OR (("kind" = 'extra'::"text") AND ("source_key" = (('reservation:'::"text" || "reservation_external_id") || ':extras'::"text")))))
);


COMMENT ON TABLE "gestao"."stay_charges" IS 'Stays lodging and direct Stays extras are separate partitions of the same reservation total; consumption remains separate.';


ALTER TABLE ONLY "gestao"."app_users"
    ADD CONSTRAINT "app_users_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."app_users"
    ADD CONSTRAINT "app_users_property_id_username_normalized_key" UNIQUE ("property_id", "username_normalized");


ALTER TABLE ONLY "gestao"."bank_statement_entries"
    ADD CONSTRAINT "bank_statement_entries_id_property_id_account_id_key" UNIQUE ("id", "property_id", "account_id");


ALTER TABLE ONLY "gestao"."bank_statement_entries"
    ADD CONSTRAINT "bank_statement_entries_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."bank_statement_entries"
    ADD CONSTRAINT "bank_statement_entries_property_id_account_id_source_key_key" UNIQUE ("property_id", "account_id", "source_key");


ALTER TABLE ONLY "gestao"."bank_statement_imports"
    ADD CONSTRAINT "bank_statement_imports_id_property_id_account_id_key" UNIQUE ("id", "property_id", "account_id");


ALTER TABLE ONLY "gestao"."bank_statement_imports"
    ADD CONSTRAINT "bank_statement_imports_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."bank_statement_imports"
    ADD CONSTRAINT "bank_statement_imports_property_id_account_id_file_hash_key" UNIQUE ("property_id", "account_id", "file_hash");


ALTER TABLE ONLY "gestao"."bank_statement_matches"
    ADD CONSTRAINT "bank_statement_matches_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."consumption_account_exclusion_history"
    ADD CONSTRAINT "consumption_account_exclusion_history_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."consumption_account_exclusions"
    ADD CONSTRAINT "consumption_account_exclusions_pkey" PRIMARY KEY ("property_id", "account_id");


ALTER TABLE ONLY "gestao"."consumption_account_review_history"
    ADD CONSTRAINT "consumption_account_review_history_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."consumption_account_reviews"
    ADD CONSTRAINT "consumption_account_reviews_pkey" PRIMARY KEY ("property_id", "account_id");


ALTER TABLE ONLY "gestao"."financial_account_history"
    ADD CONSTRAINT "financial_account_history_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."financial_account_history"
    ADD CONSTRAINT "financial_account_history_property_id_request_id_key" UNIQUE ("property_id", "request_id");


ALTER TABLE ONLY "gestao"."financial_account_movements"
    ADD CONSTRAINT "financial_account_movements_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."financial_accounts"
    ADD CONSTRAINT "financial_accounts_id_property_id_key" UNIQUE ("id", "property_id");


ALTER TABLE ONLY "gestao"."financial_accounts"
    ADD CONSTRAINT "financial_accounts_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."financial_accounts"
    ADD CONSTRAINT "financial_accounts_property_id_creation_request_id_key" UNIQUE ("property_id", "creation_request_id");


ALTER TABLE ONLY "gestao"."financial_accounts"
    ADD CONSTRAINT "financial_accounts_property_id_name_key" UNIQUE ("property_id", "name");


ALTER TABLE ONLY "gestao"."financial_event_history"
    ADD CONSTRAINT "financial_event_history_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."financial_receipts"
    ADD CONSTRAINT "financial_receipts_id_property_id_key" UNIQUE ("id", "property_id");


ALTER TABLE ONLY "gestao"."financial_receipts"
    ADD CONSTRAINT "financial_receipts_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."financial_receipts"
    ADD CONSTRAINT "financial_receipts_property_id_receipt_code_key" UNIQUE ("property_id", "receipt_code");


ALTER TABLE ONLY "gestao"."financial_receipts"
    ADD CONSTRAINT "financial_receipts_property_id_source_source_key_key" UNIQUE ("property_id", "source", "source_key");


ALTER TABLE ONLY "gestao"."financial_reset_audit"
    ADD CONSTRAINT "financial_reset_audit_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."fiscal_adn_cursors"
    ADD CONSTRAINT "fiscal_adn_cursors_pkey" PRIMARY KEY ("property_id", "environment");


ALTER TABLE ONLY "gestao"."fiscal_adn_entries"
    ADD CONSTRAINT "fiscal_adn_entries_pkey" PRIMARY KEY ("property_id", "environment", "nsu");


ALTER TABLE ONLY "gestao"."fiscal_sieg_coverage"
    ADD CONSTRAINT "fiscal_sieg_coverage_pkey" PRIMARY KEY ("property_id", "period");


ALTER TABLE ONLY "gestao"."fiscal_sieg_documents"
    ADD CONSTRAINT "fiscal_sieg_documents_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."fiscal_sieg_documents"
    ADD CONSTRAINT "fiscal_sieg_documents_property_id_identity_hash_key" UNIQUE ("property_id", "identity_hash");


ALTER TABLE ONLY "gestao"."reservation_transactions"
    ADD CONSTRAINT "manual_reservation_transactions_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."operational_source_snapshots"
    ADD CONSTRAINT "operational_source_snapshots_pkey" PRIMARY KEY ("property_id", "source", "scope_hash");


ALTER TABLE ONLY "gestao"."ota_settlement_batches"
    ADD CONSTRAINT "ota_settlement_batches_id_property_id_key" UNIQUE ("id", "property_id");


ALTER TABLE ONLY "gestao"."ota_settlement_batches"
    ADD CONSTRAINT "ota_settlement_batches_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."ota_settlement_history"
    ADD CONSTRAINT "ota_settlement_history_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."ota_settlement_history"
    ADD CONSTRAINT "ota_settlement_history_property_id_request_id_key" UNIQUE ("property_id", "request_id");


ALTER TABLE ONLY "gestao"."ota_settlement_items"
    ADD CONSTRAINT "ota_settlement_items_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."performance_measurements"
    ADD CONSTRAINT "performance_measurements_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."properties"
    ADD CONSTRAINT "properties_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."receipt_distribution_changes"
    ADD CONSTRAINT "receipt_distribution_changes_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."receipt_distribution_changes"
    ADD CONSTRAINT "receipt_distribution_changes_property_id_request_id_key" UNIQUE ("property_id", "request_id");


ALTER TABLE ONLY "gestao"."receipt_distributions"
    ADD CONSTRAINT "receipt_distributions_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."reservation_commission_history"
    ADD CONSTRAINT "reservation_commission_history_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."reservation_commission_history"
    ADD CONSTRAINT "reservation_commission_history_property_id_request_id_key" UNIQUE ("property_id", "request_id");


ALTER TABLE ONLY "gestao"."reservation_commission_overrides"
    ADD CONSTRAINT "reservation_commission_overrides_pkey" PRIMARY KEY ("property_id", "reservation_external_id");


ALTER TABLE ONLY "gestao"."reservation_extra_consumption_links"
    ADD CONSTRAINT "reservation_extra_consumption_links_pkey" PRIMARY KEY ("property_id", "reservation_external_id", "extra_item_id");


ALTER TABLE ONLY "gestao"."reservation_extra_consumption_links"
    ADD CONSTRAINT "reservation_extra_consumption_property_id_imported_charge_i_key" UNIQUE ("property_id", "imported_charge_id");


ALTER TABLE ONLY "gestao"."reservation_invoice_events"
    ADD CONSTRAINT "reservation_invoice_events_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."reservation_invoices"
    ADD CONSTRAINT "reservation_invoices_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."reservation_invoices"
    ADD CONSTRAINT "reservation_invoices_property_id_dps_number_key" UNIQUE ("property_id", "dps_number");


ALTER TABLE ONLY "gestao"."reservation_invoices"
    ADD CONSTRAINT "reservation_invoices_property_id_reservation_external_id_key" UNIQUE ("property_id", "reservation_external_id");


ALTER TABLE ONLY "gestao"."reservation_price_books"
    ADD CONSTRAINT "reservation_price_books_pkey" PRIMARY KEY ("property_id", "reservation_external_id");


ALTER TABLE ONLY "gestao"."reservation_price_history"
    ADD CONSTRAINT "reservation_price_history_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."reservation_price_history"
    ADD CONSTRAINT "reservation_price_history_property_id_request_id_key" UNIQUE ("property_id", "request_id");


ALTER TABLE ONLY "gestao"."reservation_receivables"
    ADD CONSTRAINT "reservation_receivables_id_property_id_key" UNIQUE ("id", "property_id");


ALTER TABLE ONLY "gestao"."reservation_receivables"
    ADD CONSTRAINT "reservation_receivables_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."reservation_receivables"
    ADD CONSTRAINT "reservation_receivables_property_id_source_key_key" UNIQUE ("property_id", "source_key");


ALTER TABLE ONLY "gestao"."reservation_transaction_history"
    ADD CONSTRAINT "reservation_transaction_history_pkey" PRIMARY KEY ("id");


ALTER TABLE "gestao"."reservation_transactions"
    ADD CONSTRAINT "reservation_transactions_canceled_audit_check" CHECK ((("status" <> 'canceled'::"gestao"."manual_transaction_status") OR (("canceled_at" IS NOT NULL) AND ("canceled_reason" IS NOT NULL)))) NOT VALID;


ALTER TABLE ONLY "gestao"."reservation_transactions"
    ADD CONSTRAINT "reservation_transactions_property_source_key_key" UNIQUE ("property_id", "source_key");


ALTER TABLE "gestao"."reservation_transactions"
    ADD CONSTRAINT "reservation_transactions_received_payment_date_check" CHECK ((("status" <> 'received'::"gestao"."manual_transaction_status") OR ("payment_date" IS NOT NULL))) NOT VALID;


ALTER TABLE ONLY "gestao"."reservation_transactions"
    ADD CONSTRAINT "reservation_transactions_transaction_code_key" UNIQUE ("transaction_code");


ALTER TABLE ONLY "gestao"."stay_charge_history"
    ADD CONSTRAINT "stay_charge_history_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."stay_charges"
    ADD CONSTRAINT "stay_charges_id_property_id_key" UNIQUE ("id", "property_id");


ALTER TABLE ONLY "gestao"."stay_charges"
    ADD CONSTRAINT "stay_charges_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "gestao"."stay_charges"
    ADD CONSTRAINT "stay_charges_property_id_source_source_key_key" UNIQUE ("property_id", "source", "source_key");


CREATE INDEX "app_users_property_active_idx" ON "gestao"."app_users" USING "btree" ("property_id", "is_active", "username_normalized");


CREATE UNIQUE INDEX "bank_statement_active_pair_idx" ON "gestao"."bank_statement_matches" USING "btree" ("property_id", "entry_id", "receipt_id") WHERE ("revoked_at" IS NULL);


CREATE UNIQUE INDEX "bank_statement_active_receipt_idx" ON "gestao"."bank_statement_matches" USING "btree" ("property_id", "receipt_id") WHERE ("revoked_at" IS NULL);


CREATE INDEX "bank_statement_entries_view_idx" ON "gestao"."bank_statement_entries" USING "btree" ("property_id", "account_id", "posted_on" DESC, "id" DESC);


CREATE INDEX "bank_statement_matches_entry_idx" ON "gestao"."bank_statement_matches" USING "btree" ("property_id", "entry_id", "revoked_at");


CREATE INDEX "consumption_exclusion_history_account_idx" ON "gestao"."consumption_account_exclusion_history" USING "btree" ("property_id", "account_id", "created_at" DESC);


CREATE INDEX "consumption_review_history_account_idx" ON "gestao"."consumption_account_review_history" USING "btree" ("property_id", "account_id", "created_at" DESC);


CREATE INDEX "financial_account_movements_account_idx" ON "gestao"."financial_account_movements" USING "btree" ("property_id", "account_id", "effective_date" DESC, "recorded_at" DESC);


CREATE INDEX "financial_account_movements_receipt_idx" ON "gestao"."financial_account_movements" USING "btree" ("property_id", "receipt_id");


CREATE INDEX "financial_accounts_property_idx" ON "gestao"."financial_accounts" USING "btree" ("property_id", "active", "name");


CREATE INDEX "financial_event_history_entity_idx" ON "gestao"."financial_event_history" USING "btree" ("property_id", "entity_type", "entity_id", "occurred_at" DESC);


CREATE INDEX "financial_receipts_account_idx" ON "gestao"."financial_receipts" USING "btree" ("property_id", "account_id", "effective_date" DESC);


CREATE INDEX "financial_receipts_property_date_idx" ON "gestao"."financial_receipts" USING "btree" ("property_id", "effective_date" DESC, "created_at" DESC);


CREATE INDEX "financial_receipts_property_status_idx" ON "gestao"."financial_receipts" USING "btree" ("property_id", "status", "effective_date" DESC);


CREATE INDEX "fiscal_adn_entries_access_key_idx" ON "gestao"."fiscal_adn_entries" USING "btree" ("property_id", "environment", "access_key", "nsu");


CREATE INDEX "fiscal_adn_entries_generated_idx" ON "gestao"."fiscal_adn_entries" USING "btree" ("property_id", "environment", "generated_at" DESC, "nsu" DESC);


CREATE INDEX "fiscal_sieg_documents_list_idx" ON "gestao"."fiscal_sieg_documents" USING "btree" ("property_id", "issued_at" DESC NULLS LAST, "imported_at" DESC);


CREATE INDEX "fiscal_sieg_documents_model_idx" ON "gestao"."fiscal_sieg_documents" USING "btree" ("property_id", "model", "company_role", "issued_at" DESC NULLS LAST);


CREATE INDEX "fiscal_sieg_documents_period_idx" ON "gestao"."fiscal_sieg_documents" USING "btree" ("property_id", "source_period");


CREATE INDEX "manual_reservation_transactions_property_competence_idx" ON "gestao"."reservation_transactions" USING "btree" ("property_id", "competence_date" DESC);


CREATE INDEX "manual_reservation_transactions_reservation_idx" ON "gestao"."reservation_transactions" USING "btree" ("property_id", "reservation_external_id");


CREATE UNIQUE INDEX "ota_batch_receipt_unique" ON "gestao"."ota_settlement_batches" USING "btree" ("property_id", "receipt_id") WHERE ("receipt_id" IS NOT NULL);


CREATE INDEX "ota_item_batch" ON "gestao"."ota_settlement_items" USING "btree" ("property_id", "batch_id");


CREATE UNIQUE INDEX "ota_item_one_active_batch" ON "gestao"."ota_settlement_items" USING "btree" ("property_id", "charge_id") WHERE "active";


CREATE UNIQUE INDEX "ota_settlement_automation_key_unique" ON "gestao"."ota_settlement_batches" USING "btree" ("property_id", "automation_key") WHERE ("automation_key" IS NOT NULL);


CREATE INDEX "performance_measurements_property_route_recorded_idx" ON "gestao"."performance_measurements" USING "btree" ("property_id", "route_key", "recorded_at" DESC);


CREATE UNIQUE INDEX "properties_name_lower_key" ON "gestao"."properties" USING "btree" ("lower"("name"));


CREATE INDEX "receipt_distribution_changes_receipt_idx" ON "gestao"."receipt_distribution_changes" USING "btree" ("property_id", "receipt_id", "created_at" DESC);


CREATE UNIQUE INDEX "receipt_distributions_active_key" ON "gestao"."receipt_distributions" USING "btree" ("property_id", "receipt_id", "charge_id") WHERE ("status" = 'active'::"text");


CREATE INDEX "receipt_distributions_charge_idx" ON "gestao"."receipt_distributions" USING "btree" ("property_id", "charge_id", "status");


CREATE INDEX "reservation_commission_history_reservation_idx" ON "gestao"."reservation_commission_history" USING "btree" ("property_id", "reservation_external_id", "created_at" DESC);


CREATE UNIQUE INDEX "reservation_receivables_legacy_transaction_key" ON "gestao"."reservation_receivables" USING "btree" ("property_id", "legacy_transaction_id") WHERE ("legacy_transaction_id" IS NOT NULL);


CREATE INDEX "reservation_receivables_listing_idx" ON "gestao"."reservation_receivables" USING "btree" ("property_id", "listing_external_id");


CREATE INDEX "reservation_receivables_property_channel_idx" ON "gestao"."reservation_receivables" USING "btree" ("property_id", "channel", "status");


CREATE INDEX "reservation_receivables_property_competence_idx" ON "gestao"."reservation_receivables" USING "btree" ("property_id", "competence_date" DESC);


CREATE INDEX "reservation_receivables_property_status_expected_idx" ON "gestao"."reservation_receivables" USING "btree" ("property_id", "status", "expected_payment_date");


CREATE INDEX "reservation_receivables_reservation_idx" ON "gestao"."reservation_receivables" USING "btree" ("property_id", "reservation_external_id", "created_at" DESC);


CREATE INDEX "reservation_transaction_history_reservation_idx" ON "gestao"."reservation_transaction_history" USING "btree" ("property_id", "reservation_external_id", "occurred_at" DESC);


CREATE INDEX "reservation_transactions_active_commission_idx" ON "gestao"."reservation_transactions" USING "btree" ("property_id", "commission_source") WHERE ("deleted_at" IS NULL);


CREATE INDEX "reservation_transactions_active_expected_payment_idx" ON "gestao"."reservation_transactions" USING "btree" ("property_id", "expected_payment_date") WHERE ("deleted_at" IS NULL);


CREATE INDEX "reservation_transactions_active_reservation_idx" ON "gestao"."reservation_transactions" USING "btree" ("property_id", "reservation_external_id") WHERE ("deleted_at" IS NULL);


CREATE INDEX "stay_charges_reservation_idx" ON "gestao"."stay_charges" USING "btree" ("property_id", "reservation_external_id");


CREATE TRIGGER "consumption_review_link_before_finalize" BEFORE INSERT OR UPDATE OF "state" ON "gestao"."consumption_account_reviews" FOR EACH ROW EXECUTE FUNCTION "gestao"."guard_consumption_review_link_before_finalize"();


CREATE TRIGGER "finalized_consumption_charge_guard" BEFORE DELETE OR UPDATE ON "gestao"."stay_charges" FOR EACH ROW EXECUTE FUNCTION "gestao"."guard_finalized_consumption_charge"();


CREATE TRIGGER "finalized_consumption_distribution_guard" BEFORE DELETE OR UPDATE ON "gestao"."receipt_distributions" FOR EACH ROW EXECUTE FUNCTION "gestao"."guard_finalized_consumption_distribution"();


CREATE TRIGGER "finalized_consumption_receipt_guard" BEFORE UPDATE OF "status", "amount_cents" ON "gestao"."financial_receipts" FOR EACH ROW EXECUTE FUNCTION "gestao"."guard_finalized_consumption_receipt"();


CREATE TRIGGER "financial_receipts_account_movement" AFTER INSERT OR UPDATE ON "gestao"."financial_receipts" FOR EACH ROW EXECUTE FUNCTION "gestao"."record_financial_receipt_movement"();


CREATE TRIGGER "financial_receipts_bank_match_guard" BEFORE UPDATE ON "gestao"."financial_receipts" FOR EACH ROW EXECUTE FUNCTION "gestao"."protect_bank_matched_receipt"();


CREATE TRIGGER "financial_receipts_distribution_version" BEFORE INSERT OR UPDATE ON "gestao"."financial_receipts" FOR EACH ROW EXECUTE FUNCTION "gestao"."bump_receipt_distribution_version"();


CREATE TRIGGER "financial_receipts_history_trigger" AFTER INSERT OR UPDATE ON "gestao"."financial_receipts" FOR EACH ROW EXECUTE FUNCTION "gestao"."record_financial_history"('financial_receipt');


CREATE TRIGGER "financial_receipts_no_delete" BEFORE DELETE ON "gestao"."financial_receipts" FOR EACH ROW EXECUTE FUNCTION "gestao"."prevent_financial_physical_delete"();


CREATE TRIGGER "financial_receipts_ota_guard" BEFORE UPDATE ON "gestao"."financial_receipts" FOR EACH ROW EXECUTE FUNCTION "gestao"."guard_ota_receipt"();


CREATE TRIGGER "financial_receipts_reconciliation_guard" BEFORE UPDATE ON "gestao"."financial_receipts" FOR EACH ROW EXECUTE FUNCTION "gestao"."protect_reconciled_financial_receipt"();


CREATE TRIGGER "financial_receipts_resolve_account" BEFORE INSERT OR UPDATE ON "gestao"."financial_receipts" FOR EACH ROW EXECUTE FUNCTION "gestao"."resolve_financial_receipt_account"();


CREATE TRIGGER "ota_batch_pending_commission_guard" BEFORE UPDATE OF "status" ON "gestao"."ota_settlement_batches" FOR EACH ROW EXECUTE FUNCTION "gestao"."guard_ota_batch_pending_commission"();


CREATE TRIGGER "performance_measurements_retention" AFTER INSERT ON "gestao"."performance_measurements" FOR EACH STATEMENT EXECUTE FUNCTION "gestao"."prune_performance_measurements"();


CREATE TRIGGER "reservation_invoice_guard" BEFORE UPDATE ON "gestao"."reservation_invoices" FOR EACH ROW EXECUTE FUNCTION "gestao"."audit_reservation_invoice"();


CREATE TRIGGER "reservation_invoice_history" AFTER INSERT OR UPDATE ON "gestao"."reservation_invoices" FOR EACH ROW EXECUTE FUNCTION "gestao"."record_reservation_invoice_event"();


CREATE TRIGGER "reservation_receivables_history_trigger" AFTER INSERT OR UPDATE ON "gestao"."reservation_receivables" FOR EACH ROW EXECUTE FUNCTION "gestao"."record_financial_history"('receivable');


CREATE TRIGGER "reservation_receivables_no_delete" BEFORE DELETE ON "gestao"."reservation_receivables" FOR EACH ROW EXECUTE FUNCTION "gestao"."prevent_financial_physical_delete"();


CREATE TRIGGER "reservation_transactions_history_trigger" AFTER INSERT OR UPDATE ON "gestao"."reservation_transactions" FOR EACH ROW EXECUTE FUNCTION "gestao"."record_reservation_transaction_history"();


ALTER TABLE ONLY "gestao"."app_users"
    ADD CONSTRAINT "app_users_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."bank_statement_entries"
    ADD CONSTRAINT "bank_statement_entries_account_id_property_id_fkey" FOREIGN KEY ("account_id", "property_id") REFERENCES "gestao"."financial_accounts"("id", "property_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."bank_statement_entries"
    ADD CONSTRAINT "bank_statement_entries_import_id_property_id_account_id_fkey" FOREIGN KEY ("import_id", "property_id", "account_id") REFERENCES "gestao"."bank_statement_imports"("id", "property_id", "account_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."bank_statement_imports"
    ADD CONSTRAINT "bank_statement_imports_account_id_property_id_fkey" FOREIGN KEY ("account_id", "property_id") REFERENCES "gestao"."financial_accounts"("id", "property_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."bank_statement_imports"
    ADD CONSTRAINT "bank_statement_imports_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."bank_statement_matches"
    ADD CONSTRAINT "bank_statement_matches_account_id_property_id_fkey" FOREIGN KEY ("account_id", "property_id") REFERENCES "gestao"."financial_accounts"("id", "property_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."bank_statement_matches"
    ADD CONSTRAINT "bank_statement_matches_entry_id_property_id_account_id_fkey" FOREIGN KEY ("entry_id", "property_id", "account_id") REFERENCES "gestao"."bank_statement_entries"("id", "property_id", "account_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."bank_statement_matches"
    ADD CONSTRAINT "bank_statement_matches_receipt_id_property_id_fkey" FOREIGN KEY ("receipt_id", "property_id") REFERENCES "gestao"."financial_receipts"("id", "property_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."consumption_account_exclusion_history"
    ADD CONSTRAINT "consumption_account_exclusion_histo_property_id_account_id_fkey" FOREIGN KEY ("property_id", "account_id") REFERENCES "gestao"."consumption_account_exclusions"("property_id", "account_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."consumption_account_exclusions"
    ADD CONSTRAINT "consumption_account_exclusions_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."consumption_account_review_history"
    ADD CONSTRAINT "consumption_account_review_history_property_id_account_id_fkey" FOREIGN KEY ("property_id", "account_id") REFERENCES "gestao"."consumption_account_reviews"("property_id", "account_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."consumption_account_reviews"
    ADD CONSTRAINT "consumption_account_reviews_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."financial_account_history"
    ADD CONSTRAINT "financial_account_history_account_id_property_id_fkey" FOREIGN KEY ("account_id", "property_id") REFERENCES "gestao"."financial_accounts"("id", "property_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."financial_account_movements"
    ADD CONSTRAINT "financial_account_movements_account_id_property_id_fkey" FOREIGN KEY ("account_id", "property_id") REFERENCES "gestao"."financial_accounts"("id", "property_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."financial_account_movements"
    ADD CONSTRAINT "financial_account_movements_receipt_id_property_id_fkey" FOREIGN KEY ("receipt_id", "property_id") REFERENCES "gestao"."financial_receipts"("id", "property_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."financial_accounts"
    ADD CONSTRAINT "financial_accounts_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."financial_event_history"
    ADD CONSTRAINT "financial_event_history_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."financial_receipts"
    ADD CONSTRAINT "financial_receipts_account_fk" FOREIGN KEY ("account_id", "property_id") REFERENCES "gestao"."financial_accounts"("id", "property_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."financial_receipts"
    ADD CONSTRAINT "financial_receipts_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."financial_reset_audit"
    ADD CONSTRAINT "financial_reset_audit_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."fiscal_adn_cursors"
    ADD CONSTRAINT "fiscal_adn_cursors_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."fiscal_adn_entries"
    ADD CONSTRAINT "fiscal_adn_entries_property_id_environment_fkey" FOREIGN KEY ("property_id", "environment") REFERENCES "gestao"."fiscal_adn_cursors"("property_id", "environment") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."fiscal_sieg_coverage"
    ADD CONSTRAINT "fiscal_sieg_coverage_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."fiscal_sieg_documents"
    ADD CONSTRAINT "fiscal_sieg_documents_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."reservation_transactions"
    ADD CONSTRAINT "manual_reservation_transactions_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."operational_source_snapshots"
    ADD CONSTRAINT "operational_source_snapshots_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "gestao"."ota_settlement_batches"
    ADD CONSTRAINT "ota_settlement_batches_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id");


ALTER TABLE ONLY "gestao"."ota_settlement_batches"
    ADD CONSTRAINT "ota_settlement_batches_receipt_id_property_id_fkey" FOREIGN KEY ("receipt_id", "property_id") REFERENCES "gestao"."financial_receipts"("id", "property_id");


ALTER TABLE ONLY "gestao"."ota_settlement_history"
    ADD CONSTRAINT "ota_settlement_history_batch_id_property_id_fkey" FOREIGN KEY ("batch_id", "property_id") REFERENCES "gestao"."ota_settlement_batches"("id", "property_id");


ALTER TABLE ONLY "gestao"."ota_settlement_history"
    ADD CONSTRAINT "ota_settlement_history_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id");


ALTER TABLE ONLY "gestao"."ota_settlement_items"
    ADD CONSTRAINT "ota_settlement_items_batch_id_property_id_fkey" FOREIGN KEY ("batch_id", "property_id") REFERENCES "gestao"."ota_settlement_batches"("id", "property_id");


ALTER TABLE ONLY "gestao"."ota_settlement_items"
    ADD CONSTRAINT "ota_settlement_items_charge_id_property_id_fkey" FOREIGN KEY ("charge_id", "property_id") REFERENCES "gestao"."stay_charges"("id", "property_id");


ALTER TABLE ONLY "gestao"."ota_settlement_items"
    ADD CONSTRAINT "ota_settlement_items_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id");


ALTER TABLE ONLY "gestao"."performance_measurements"
    ADD CONSTRAINT "performance_measurements_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."receipt_distribution_changes"
    ADD CONSTRAINT "receipt_distribution_changes_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."receipt_distribution_changes"
    ADD CONSTRAINT "receipt_distribution_changes_receipt_id_property_id_fkey" FOREIGN KEY ("receipt_id", "property_id") REFERENCES "gestao"."financial_receipts"("id", "property_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."receipt_distributions"
    ADD CONSTRAINT "receipt_distributions_charge_id_property_id_fkey" FOREIGN KEY ("charge_id", "property_id") REFERENCES "gestao"."stay_charges"("id", "property_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."receipt_distributions"
    ADD CONSTRAINT "receipt_distributions_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."receipt_distributions"
    ADD CONSTRAINT "receipt_distributions_receipt_id_property_id_fkey" FOREIGN KEY ("receipt_id", "property_id") REFERENCES "gestao"."financial_receipts"("id", "property_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."reservation_commission_history"
    ADD CONSTRAINT "reservation_commission_histor_property_id_reservation_exte_fkey" FOREIGN KEY ("property_id", "reservation_external_id") REFERENCES "gestao"."reservation_commission_overrides"("property_id", "reservation_external_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."reservation_commission_overrides"
    ADD CONSTRAINT "reservation_commission_overrides_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."reservation_extra_consumption_links"
    ADD CONSTRAINT "reservation_extra_consumption_imported_charge_id_property__fkey" FOREIGN KEY ("imported_charge_id", "property_id") REFERENCES "gestao"."stay_charges"("id", "property_id");


ALTER TABLE ONLY "gestao"."reservation_extra_consumption_links"
    ADD CONSTRAINT "reservation_extra_consumption_links_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id");


ALTER TABLE ONLY "gestao"."reservation_invoice_events"
    ADD CONSTRAINT "reservation_invoice_events_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "gestao"."reservation_invoices"("id");


ALTER TABLE ONLY "gestao"."reservation_invoice_events"
    ADD CONSTRAINT "reservation_invoice_events_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id");


ALTER TABLE ONLY "gestao"."reservation_invoices"
    ADD CONSTRAINT "reservation_invoices_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id");


ALTER TABLE ONLY "gestao"."reservation_price_books"
    ADD CONSTRAINT "reservation_price_books_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id");


ALTER TABLE ONLY "gestao"."reservation_price_history"
    ADD CONSTRAINT "reservation_price_history_property_id_reservation_external_fkey" FOREIGN KEY ("property_id", "reservation_external_id") REFERENCES "gestao"."reservation_price_books"("property_id", "reservation_external_id");


ALTER TABLE ONLY "gestao"."reservation_receivables"
    ADD CONSTRAINT "reservation_receivables_legacy_transaction_id_fkey" FOREIGN KEY ("legacy_transaction_id") REFERENCES "gestao"."reservation_transactions"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."reservation_receivables"
    ADD CONSTRAINT "reservation_receivables_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."reservation_transaction_history"
    ADD CONSTRAINT "reservation_transaction_history_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."reservation_transaction_history"
    ADD CONSTRAINT "reservation_transaction_history_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "gestao"."reservation_transactions"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."stay_charge_history"
    ADD CONSTRAINT "stay_charge_history_charge_id_property_id_fkey" FOREIGN KEY ("charge_id", "property_id") REFERENCES "gestao"."stay_charges"("id", "property_id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."stay_charge_history"
    ADD CONSTRAINT "stay_charge_history_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "gestao"."stay_charges"
    ADD CONSTRAINT "stay_charges_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "gestao"."properties"("id") ON DELETE RESTRICT;


ALTER TABLE "gestao"."app_users" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."bank_statement_entries" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."bank_statement_imports" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."bank_statement_matches" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."consumption_account_exclusion_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."consumption_account_exclusions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."consumption_account_review_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."consumption_account_reviews" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."financial_account_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."financial_account_movements" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."financial_accounts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."financial_event_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."financial_receipts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."financial_reset_audit" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."fiscal_adn_cursors" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."fiscal_adn_entries" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."fiscal_sieg_coverage" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."fiscal_sieg_documents" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."operational_source_snapshots" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."ota_settlement_batches" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."ota_settlement_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."ota_settlement_items" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."performance_measurements" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."properties" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."receipt_distribution_changes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."receipt_distributions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."reservation_commission_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."reservation_commission_overrides" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."reservation_extra_consumption_links" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."reservation_invoice_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."reservation_invoices" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."reservation_price_books" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."reservation_price_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."reservation_receivables" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."reservation_transaction_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."reservation_transactions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."stay_charge_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "gestao"."stay_charges" ENABLE ROW LEVEL SECURITY;
