-- Nova forma de recebimento: "Conta da Érika" (erika_account).
--
-- Regra do negócio: o valor cai numa conta que não é a da pousada. Como o dinheiro (17), não aparece no extrato da Conta
-- Principal, então não tem o que esperar no banco: a entrada nasce conciliada.
-- 1) gestao.financial_receipts passa a aceitar a forma erika_account;
-- 2) gestao.create_reservation_financial_receipt (lançamento na reserva) também, sem outra mudança;
-- 3) gestao.settle_cash_receipt concilia a forma nova, com nota própria. O dinheiro continua igual.
-- Aditiva e repetível; nenhuma entrada existente muda. Rodar ANTES de publicar o código.

begin;

alter table gestao.financial_receipts drop constraint if exists financial_receipts_method_check;
alter table gestao.financial_receipts add constraint financial_receipts_method_check
  check (method in ('bank_transfer', 'pix', 'cash', 'erika_account', 'other'));

create or replace function gestao.settle_cash_receipt() returns trigger
language plpgsql set search_path to 'gestao'
as $$
begin
  if new.status <> 'unmatched' or not (new.method = 'erika_account' or gestao.is_cash_receipt(new.method, new.description)) then return new; end if;
  -- Reabrir (conciliada -> pendente) é o passo de quem vai corrigir a entrada: fica aberta até a correção ser salva.
  if tg_op = 'UPDATE' and old.status <> 'unmatched' then return new; end if;
  new.status := 'reconciled';
  new.reconciled_at := now();
  new.reconciliation_note := case when new.method = 'erika_account' then 'Recebido na Conta da Érika' else 'Recebido em dinheiro, em mãos' end;
  return new;
end $$;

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
    or coalesce(receipt_data->>'method', '') not in ('bank_transfer','pix','cash','erika_account','other')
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

commit;
