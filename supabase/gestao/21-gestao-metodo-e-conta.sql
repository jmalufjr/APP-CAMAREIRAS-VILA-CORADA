-- Método é como a pessoa pagou; conta é onde o dinheiro caiu.
--
-- Corrige 19 e 20, em que "Conta da Érika" era um método. Regra do negócio (15/12/2026):
--   métodos: transferência, Pix, dinheiro, cartão de crédito, cartão de débito e outro;
--   contas:  Conta Principal (Banco do Brasil), Conta da Érika, Cartão de crédito e Outros.
-- 1) a forma erika_account deixa de existir; entram credit_card e debit_card;
-- 2) cria as contas "Conta da Érika" (tipo other) e "Cartão de crédito" (tipo card, provisória: sem taxas nem maquininha);
-- 3) quem decide se a entrada já nasce conciliada é a conta: tipo other (Conta da Érika, Outros) sim, porque não passa pelo
--    banco da pousada; cartão não, porque ainda vai cair no banco com a taxa descontada. Dinheiro continua como na 17;
-- 4) o que já foi lançado como "Conta da Érika" vira Pix (era Pix antes da troca) na Conta da Érika, sem mexer na reserva;
-- 5) trocar a conta de uma entrada já distribuída é permitido quando uma das contas é other ou card.
-- Repetível. Rodar ANTES de publicar o código.

begin;

alter table gestao.financial_accounts drop constraint if exists financial_accounts_kind_check;
alter table gestao.financial_accounts add constraint financial_accounts_kind_check check (kind in ('bank', 'cash', 'other', 'card'));
alter table gestao.financial_accounts drop constraint if exists financial_accounts_check;
alter table gestao.financial_accounts add constraint financial_accounts_check check (
  (kind in ('cash', 'other', 'card') and bank_code is null and bank_name is null and agency is null and account_number is null
    and account_digit is null and account_type is null and holder_name is null and holder_document is null and pix_key is null)
  or (kind = 'bank' and bank_code is not null and bank_name is not null and agency is not null and account_number is not null
    and account_type is not null and holder_name is not null and holder_document is not null));

create or replace function gestao.settle_cash_receipt() returns trigger
language plpgsql set search_path to 'gestao'
as $$
declare is_cash boolean;
begin
  if new.status <> 'unmatched' then return new; end if;
  is_cash := gestao.is_cash_receipt(new.method, new.description);
  if not is_cash and not exists(select 1 from gestao.financial_accounts
    where property_id = new.property_id and name = new.financial_account and kind = 'other') then return new; end if;
  -- Reabrir (conciliada -> pendente) é o passo de quem vai corrigir a entrada: fica aberta até a correção ser salva.
  if tg_op = 'UPDATE' and old.status <> 'unmatched' then return new; end if;
  new.status := 'reconciled';
  new.reconciled_at := now();
  new.reconciliation_note := case when is_cash then 'Recebido em dinheiro, em mãos' else 'Recebido fora do banco da pousada: ' || new.financial_account end;
  return new;
end $$;

create or replace function gestao.save_financial_account(target_property uuid, target_account uuid, expected_revision integer, request_key uuid, payload jsonb, actor_name text, reason_text text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'gestao'
AS $function$
declare existing gestao.financial_accounts; target_id uuid; prior jsonb; normalized_name text;
begin
  if target_property is null or request_key is null or actor_name is null or length(actor_name) not between 1 and 160
    or reason_text is null or length(btrim(reason_text)) not between 3 and 300
    or expected_revision is null or expected_revision < 0
    or coalesce(payload->>'kind','') not in ('bank','cash','other','card')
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
end $function$;

create or replace function gestao.resolve_financial_receipt_account()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'gestao'
AS $function$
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
  -- Mesma regra de accountAcceptsMethod (src/gestao/lib/finance/financial-accounts.ts).
  if account_row.kind='card' and new.method not in ('credit_card','debit_card')
    or account_row.kind='cash' and new.method not in ('cash','other') then
    raise exception 'FINANCIAL_ACCOUNT_METHOD_MISMATCH'; end if;
  if tg_op='UPDATE' and new.account_id is distinct from old.account_id and old.distributed_cents > 0
    -- Entrada lançada no banco que na verdade caiu na conta da Érika, em Outros ou no cartão (ou o contrário): troca a conta
    -- sem desfazer a distribuição. O total da reserva não muda.
    and account_row.kind not in ('other','card')
    and not exists(select 1 from gestao.financial_accounts a where a.property_id=old.property_id and a.id=old.account_id and a.kind in ('other','card'))
  then raise exception 'ACCOUNT_CHANGE_DISTRIBUTED'; end if;
  return new;
end $function$;

create or replace function gestao.create_reservation_financial_receipt(target_property uuid, reservation_external_id_text text, request_key uuid, receipt_data jsonb, desired_items jsonb, actor_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'gestao'
AS $function$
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
    or coalesce(receipt_data->>'method', '') not in ('bank_transfer','pix','cash','credit_card','debit_card','other')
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
end $function$;

do $$
declare property uuid;
begin
  select id into property from gestao.properties where name = 'Vila Corada';
  if property is null then return; end if;
  if not exists(select 1 from gestao.financial_accounts where property_id = property and name = 'Conta da Érika') then
    perform gestao.save_financial_account(property, null, 0, 'e51a0000-0000-4000-8000-000000000021',
      jsonb_build_object('name', 'Conta da Érika', 'kind', 'other', 'opening_date', '2025-01-01', 'opening_balance_cents', '0', 'active', true),
      'kaliel', 'Conta fora do banco da pousada, de antes de regularizar a empresa');
  end if;
  if not exists(select 1 from gestao.financial_accounts where property_id = property and name = 'Cartão de crédito') then
    perform gestao.save_financial_account(property, null, 0, 'ca4d0000-0000-4000-8000-000000000021',
      jsonb_build_object('name', 'Cartão de crédito', 'kind', 'card', 'opening_date', '2025-01-01', 'opening_balance_cents', '0', 'active', true),
      'kaliel', 'Conta provisória para os recebimentos no cartão');
  end if;

  -- Conciliada só muda depois de reaberta; ao salvar na Conta da Érika ela volta a ficar conciliada sozinha.
  update gestao.financial_receipts set status = 'unmatched', reconciled_at = null, reopened_at = now(), reopened_by = 'kaliel',
    last_modified_by = 'kaliel', last_modified_reason = 'Método e conta separados', updated_at = now()
    where property_id = property and method = 'erika_account' and status = 'reconciled';
  update gestao.financial_receipts set method = 'pix', financial_account = 'Conta da Érika',
    last_modified_by = 'kaliel', last_modified_reason = 'Pix na Conta da Érika', updated_at = now()
    where property_id = property and method = 'erika_account' and status = 'unmatched';
  update gestao.financial_receipts set method = 'pix', last_modified_by = 'kaliel', last_modified_reason = 'Método e conta separados', updated_at = now()
    where property_id = property and method = 'erika_account';
end $$;

alter table gestao.financial_receipts drop constraint if exists financial_receipts_method_check;
alter table gestao.financial_receipts add constraint financial_receipts_method_check
  check (method in ('bank_transfer', 'pix', 'cash', 'credit_card', 'debit_card', 'other'));

commit;
