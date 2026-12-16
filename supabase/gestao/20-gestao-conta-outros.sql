-- Conta "Outros": onde fica o que entrou pela Conta da Érika.
--
-- Regra do negócio: esse valor não caiu no Banco do Brasil (Conta Principal), então não pode somar no saldo dele. É de antes
-- de a empresa ser regularizada e só existe para bater as conciliações. A entrada já nasce conciliada (19).
-- 1) novo tipo de conta 'other' (fora do banco), sem dados bancários, como o caixa;
-- 2) cria a conta "Outros" da Vila Corada, com saldo zero e aceitando datas desde 01/01/2025;
-- 3) entrada da Conta da Érika só entra em conta 'other'; dinheiro não entra nela. Pix e transferência continuam só em banco;
-- 4) trocar uma entrada para (ou de) Conta da Érika pode mudar a conta mesmo já distribuída: o total da reserva não muda.
-- Aditiva e repetível. Rodar ANTES de publicar o código.

begin;

alter table gestao.financial_accounts drop constraint if exists financial_accounts_kind_check;
alter table gestao.financial_accounts add constraint financial_accounts_kind_check check (kind in ('bank', 'cash', 'other'));
alter table gestao.financial_accounts drop constraint if exists financial_accounts_check;
alter table gestao.financial_accounts add constraint financial_accounts_check check (
  (kind in ('cash', 'other') and bank_code is null and bank_name is null and agency is null and account_number is null
    and account_digit is null and account_type is null and holder_name is null and holder_document is null and pix_key is null)
  or (kind = 'bank' and bank_code is not null and bank_name is not null and agency is not null and account_number is not null
    and account_type is not null and holder_name is not null and holder_document is not null));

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
    or coalesce(payload->>'kind','') not in ('bank','cash','other')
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
  if new.method in ('pix','bank_transfer') and account_row.kind<>'bank'
    or new.method='erika_account' and account_row.kind<>'other'
    or new.method='cash' and account_row.kind='other' then
    raise exception 'FINANCIAL_ACCOUNT_METHOD_MISMATCH'; end if;
  if tg_op='UPDATE' and new.account_id is distinct from old.account_id and old.distributed_cents > 0
    -- Entrada lançada no banco que na verdade caiu na conta da Érika (ou o contrário): troca a conta sem desfazer a distribuição.
    and new.method <> 'erika_account' and old.method <> 'erika_account' then
    raise exception 'ACCOUNT_CHANGE_DISTRIBUTED'; end if;
  return new;
end $function$;

do $$
declare property uuid;
begin
  select id into property from gestao.properties where name = 'Vila Corada';
  if property is null or exists(select 1 from gestao.financial_accounts where property_id = property and kind = 'other') then return; end if;
  perform gestao.save_financial_account(property, null, 0, 'e51a0000-0000-4000-8000-000000000020',
    jsonb_build_object('name', 'Outros', 'kind', 'other', 'opening_date', '2025-01-01', 'opening_balance_cents', '0', 'active', true),
    'kaliel', 'Conta fora do banco, para a Conta da Érika');
end $$;

commit;
