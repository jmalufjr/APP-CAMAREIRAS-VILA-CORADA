-- Dinheiro lançado já entra conciliado.
--
-- Regra do negócio: dinheiro só é lançado quando já está em mãos. Ele não passa pelo banco, então não tem o que esperar
-- no extrato. Vale para o lançamento na reserva, em Transações, para o que vem da Stays e para o consumo pago à camareira.
-- 1) a Conta Principal passa a aceitar a forma "cash" (antes só uma conta do tipo caixa aceitava, e não existe nenhuma);
-- 2) entrada em dinheiro nasce conciliada, e volta a ficar conciliada ao ser salva depois de reaberta para corrigir.
-- Aditiva e repetível. Rodar ANTES de publicar o código.

begin;

-- Mesma regra de isCashReceipt (src/gestao/lib/finance/bank-entry-situation.ts).
create or replace function gestao.is_cash_receipt(receipt_method text, receipt_description text) returns boolean
language sql immutable set search_path to 'gestao'
as $$
  select receipt_method = 'cash'
    or (receipt_method = 'other' and btrim(coalesce(receipt_description, '')) ~* '^dinheiro \(stays\)|· dinheiro ·')
$$;

create or replace function gestao.settle_cash_receipt() returns trigger
language plpgsql set search_path to 'gestao'
as $$
begin
  if new.status <> 'unmatched' or not gestao.is_cash_receipt(new.method, new.description) then return new; end if;
  -- Reabrir (conciliada -> pendente) é o passo de quem vai corrigir a entrada: fica aberta até a correção ser salva.
  if tg_op = 'UPDATE' and old.status <> 'unmatched' then return new; end if;
  new.status := 'reconciled';
  new.reconciled_at := now();
  new.reconciliation_note := 'Recebido em dinheiro, em mãos';
  return new;
end $$;

drop trigger if exists financial_receipts_cash_settled on gestao.financial_receipts;
create trigger financial_receipts_cash_settled before insert or update on gestao.financial_receipts
  for each row execute function gestao.settle_cash_receipt();

create or replace function gestao.resolve_financial_receipt_account() returns trigger
language plpgsql security definer set search_path to 'gestao'
as $$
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
  if new.method in ('pix','bank_transfer') and account_row.kind<>'bank' then
    raise exception 'FINANCIAL_ACCOUNT_METHOD_MISMATCH'; end if;
  if tg_op='UPDATE' and new.account_id is distinct from old.account_id and old.distributed_cents > 0 then
    raise exception 'ACCOUNT_CHANGE_DISTRIBUTED'; end if;
  return new;
end $$;

revoke all on function gestao.is_cash_receipt(text, text) from public, anon, authenticated;
revoke all on function gestao.settle_cash_receipt() from public, anon, authenticated;
grant execute on function gestao.is_cash_receipt(text, text) to service_role;

commit;
