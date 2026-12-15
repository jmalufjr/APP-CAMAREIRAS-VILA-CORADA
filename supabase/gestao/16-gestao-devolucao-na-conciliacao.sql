-- =====================================================================================================================
-- 16 - Conciliar um credito descontando a devolucao feita ao hospede
-- Caso real (GW11J e GW12J): entrou um Pix de R$ 6.480,00 e, 18 minutos depois, saiu R$ 3.240,00 de volta para a mesma
-- pessoa. O que ficou e o que o sistema registrou. Ate aqui o credito nao fechava com as entradas e ficava em aberto.
-- ADITIVA e REAPLICAVEL. Nao altera nenhuma linha que ja existe.
--   * bank_statement_entries.refund_of_entry_id: na SAIDA, aponta para o credito de que ela foi descontada;
--   * match_bank_statement_group_with_refunds: a conciliacao em grupo, com as devolucoes a descontar do total do banco;
--   * match_bank_statement_group (mesma assinatura) passa a chamar a nova, sem devolucao: uma regra so;
--   * unmatch_bank_statement_entry solta tambem a devolucao; categorize_bank_statement_entry recusa a ja descontada.
-- O codigo novo da area precisa deste arquivo: aplicar ANTES de publicar.
-- Desfazer (so sem devolucao descontada): recriar as tres funcoes do arquivo 14, drop da funcao nova e da coluna.
-- =====================================================================================================================
begin;
set local client_encoding = 'UTF8';
set local search_path = '';
set local lock_timeout = '10s';

alter table gestao.bank_statement_entries add column if not exists refund_of_entry_id uuid;
do $regras$
begin
  if not exists (select 1 from pg_constraint where conname = 'bank_statement_entries_refund_of_fkey') then
    alter table gestao.bank_statement_entries add constraint bank_statement_entries_refund_of_fkey
      foreign key (refund_of_entry_id, property_id, account_id)
      references gestao.bank_statement_entries(id, property_id, account_id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'bank_statement_entries_refund_of_check') then
    alter table gestao.bank_statement_entries add constraint bank_statement_entries_refund_of_check
      check (refund_of_entry_id is null or (amount_cents < 0 and category_code is not distinct from 'devolucao_hospede'));
  end if;
end
$regras$;
create index if not exists bank_statement_entries_refund_of_idx
  on gestao.bank_statement_entries (refund_of_entry_id) where refund_of_entry_id is not null;

create or replace function gestao.categorize_bank_statement_entry(
  target_property uuid, target_account uuid, target_entry uuid, target_category text,
  note_text text, reservation_ref text, actor_name text) returns void
  language plpgsql security definer set search_path to 'gestao' as $$
declare bank_row gestao.bank_statement_entries%rowtype; category_row gestao.bank_entry_categories%rowtype;
  clean_note text := nullif(btrim(coalesce(note_text, '')), ''); clean_ref text := nullif(btrim(coalesce(reservation_ref, '')), '');
begin
  if auth.role() <> 'service_role' then raise exception 'BANK_MATCH_FORBIDDEN'; end if;
  if length(btrim(coalesce(actor_name, ''))) not between 1 and 100 or length(coalesce(clean_note, 'x')) > 300
    or length(coalesce(clean_ref, 'x')) > 80 then raise exception 'BANK_CATEGORY_INVALID'; end if;
  select * into bank_row from gestao.bank_statement_entries where id = target_entry and property_id = target_property
    and account_id = target_account for update;
  if not found or bank_row.matched_at is not null or bank_row.refund_of_entry_id is not null then raise exception 'BANK_ENTRY_UNAVAILABLE'; end if;
  if target_category is null then
    update gestao.bank_statement_entries set category_code = null, category_note = null, reservation_reference = null,
      categorized_by = null, categorized_at = null where id = target_entry;
    return;
  end if;
  select * into category_row from gestao.bank_entry_categories where code = target_category and active;
  if not found or (category_row.direction = 'credit') <> (bank_row.amount_cents > 0) then raise exception 'BANK_CATEGORY_INVALID'; end if;
  update gestao.bank_statement_entries set category_code = target_category, category_note = clean_note,
    reservation_reference = clean_ref, categorized_by = btrim(actor_name), categorized_at = now() where id = target_entry;
end;
$$;

-- N creditos com 1 entrada, ou 1 credito com N entradas. O total do banco e a soma dos creditos menos as devolucoes.
-- allow_difference e o limite (20% ou R$ 100,00) valem sobre o que ficou. Devolve a diferenca (banco - sistema).
create or replace function gestao.match_bank_statement_group_with_refunds(
  target_property uuid, target_account uuid, target_entries uuid[], target_receipts uuid[],
  target_refunds uuid[], allow_difference boolean, actor_name text) returns bigint
  language plpgsql security definer set search_path to 'gestao' as $$
declare bank_row gestao.bank_statement_entries%rowtype; receipt_row gestao.financial_receipts%rowtype;
  bank_total bigint := 0; receipt_total bigint := 0; n_entries integer; n_receipts integer; found_entries integer := 0;
  found_receipts integer := 0; difference bigint; first_entry uuid; entry_id uuid;
  refund_ids uuid[] := coalesce(target_refunds, '{}'); refund_total bigint := 0; found_refunds integer := 0; first_posted date;
begin
  if auth.role() <> 'service_role' then raise exception 'BANK_MATCH_FORBIDDEN'; end if;
  n_entries := coalesce(array_length(target_entries, 1), 0); n_receipts := coalesce(array_length(target_receipts, 1), 0);
  if n_entries not between 1 and 20 or n_receipts not between 1 and 50 or (n_entries > 1 and n_receipts > 1)
    or (select count(distinct v) from unnest(target_entries) v) <> n_entries
    or (select count(distinct v) from unnest(target_receipts) v) <> n_receipts
    or cardinality(refund_ids) > 20 or (select count(distinct v) from unnest(refund_ids) v) <> cardinality(refund_ids)
    or length(btrim(coalesce(actor_name, ''))) not between 1 and 100 then raise exception 'BANK_MATCH_INVALID'; end if;
  perform 1 from gestao.financial_accounts where id = target_account and property_id = target_property and kind = 'bank';
  if not found then raise exception 'BANK_ACCOUNT_UNAVAILABLE'; end if;
  for bank_row in select * from gestao.bank_statement_entries where id = any(target_entries)
    and property_id = target_property and account_id = target_account order by id for update loop
    if bank_row.amount_cents <= 0 or bank_row.matched_at is not null then raise exception 'BANK_ENTRY_UNAVAILABLE'; end if;
    bank_total := bank_total + bank_row.amount_cents; found_entries := found_entries + 1;
    if first_entry is null then first_entry := bank_row.id; end if;
    first_posted := least(first_posted, bank_row.posted_on);
  end loop;
  if found_entries <> n_entries then raise exception 'BANK_ENTRY_UNAVAILABLE'; end if;
  -- Devolucao: saida da mesma conta, do mesmo dia do credito em diante, ainda livre e que e mesmo devolucao (ou sem categoria).
  for bank_row in select * from gestao.bank_statement_entries where id = any(refund_ids)
    and property_id = target_property and account_id = target_account order by id for update loop
    if bank_row.amount_cents >= 0 or bank_row.refund_of_entry_id is not null or bank_row.posted_on < first_posted
      or coalesce(bank_row.category_code, 'devolucao_hospede') <> 'devolucao_hospede' then raise exception 'BANK_REFUND_UNAVAILABLE'; end if;
    refund_total := refund_total - bank_row.amount_cents; found_refunds := found_refunds + 1;
  end loop;
  if found_refunds <> cardinality(refund_ids) or refund_total >= bank_total then raise exception 'BANK_REFUND_UNAVAILABLE'; end if;
  bank_total := bank_total - refund_total;
  perform set_config('app.bank_match_action', 'on', true);
  for receipt_row in select * from gestao.financial_receipts where id = any(target_receipts)
    and property_id = target_property and account_id = target_account order by id for update loop
    if receipt_row.status = 'cancelled' or exists(select 1 from gestao.bank_statement_matches
       where property_id = target_property and receipt_id = receipt_row.id and revoked_at is null) then
      raise exception 'BANK_RECEIPT_UNAVAILABLE'; end if;
    receipt_total := receipt_total + receipt_row.amount_cents; found_receipts := found_receipts + 1;
    foreach entry_id in array target_entries loop
      insert into gestao.bank_statement_matches(property_id, account_id, entry_id, receipt_id, previous_status,
        previous_reconciled_at, previous_reconciliation_note, matched_by)
        values(target_property, target_account, entry_id, receipt_row.id, receipt_row.status,
          receipt_row.reconciled_at, receipt_row.reconciliation_note, btrim(actor_name));
    end loop;
    update gestao.financial_receipts set status = 'reconciled', reconciled_at = coalesce(reconciled_at, now()),
      reconciliation_note = 'Conciliado com extrato bancário', last_modified_by = btrim(actor_name),
      last_modified_reason = 'Conciliação com extrato bancário', updated_at = now() where id = receipt_row.id;
  end loop;
  if found_receipts <> n_receipts then raise exception 'BANK_RECEIPT_UNAVAILABLE'; end if;
  difference := bank_total - receipt_total;
  if difference <> 0 and (not coalesce(allow_difference, false)
    or abs(difference) > greatest(10000, (bank_total * 20) / 100)) then raise exception 'BANK_MATCH_AMOUNT_MISMATCH'; end if;
  update gestao.bank_statement_entries set matched_at = now(), matched_by = btrim(actor_name), category_code = null,
    category_note = null, reservation_reference = null, categorized_by = null, categorized_at = null,
    difference_cents = case when id = first_entry then difference else 0 end
    where id = any(target_entries);
  update gestao.bank_statement_entries set refund_of_entry_id = first_entry, category_code = 'devolucao_hospede',
    categorized_by = coalesce(categorized_by, btrim(actor_name)), categorized_at = coalesce(categorized_at, now())
    where id = any(refund_ids);
  perform set_config('app.bank_match_action', 'off', true);
  return difference;
end;
$$;

create or replace function gestao.match_bank_statement_group(
  target_property uuid, target_account uuid, target_entries uuid[], target_receipts uuid[],
  allow_difference boolean, actor_name text) returns bigint
  language sql security definer set search_path to 'gestao' as $$
  select gestao.match_bank_statement_group_with_refunds(target_property, target_account, target_entries, target_receipts,
    '{}'::uuid[], allow_difference, actor_name);
$$;

-- Desfaz o grupo inteiro: todos os creditos ligados as mesmas entradas do credito informado, e as devolucoes descontadas.
create or replace function gestao.unmatch_bank_statement_entry(
  target_property uuid, target_account uuid, target_entry uuid, actor_name text) returns void
  language plpgsql security definer set search_path to 'gestao' as $$
declare bank_row gestao.bank_statement_entries%rowtype; linked record; group_receipts uuid[]; group_entries uuid[];
begin
  if auth.role() <> 'service_role' then raise exception 'BANK_MATCH_FORBIDDEN'; end if;
  if length(btrim(coalesce(actor_name, ''))) not between 1 and 100 then raise exception 'BANK_MATCH_INVALID'; end if;
  select * into bank_row from gestao.bank_statement_entries where id = target_entry and property_id = target_property
    and account_id = target_account for update;
  if not found or bank_row.matched_at is null then raise exception 'BANK_ENTRY_UNAVAILABLE'; end if;
  select array_agg(distinct receipt_id) into group_receipts from gestao.bank_statement_matches
    where property_id = target_property and account_id = target_account and entry_id = target_entry and revoked_at is null;
  select array_agg(distinct entry_id) into group_entries from gestao.bank_statement_matches
    where property_id = target_property and account_id = target_account and receipt_id = any(coalesce(group_receipts, '{}'))
      and revoked_at is null;
  group_entries := coalesce(group_entries, array[target_entry]);
  perform 1 from gestao.bank_statement_entries where id = any(group_entries) order by id for update;
  perform set_config('app.bank_match_action', 'on', true);
  for linked in select distinct on (m.receipt_id) m.receipt_id, m.previous_status, m.previous_reconciled_at,
      m.previous_reconciliation_note, r.status as current_status
    from gestao.bank_statement_matches m
    join gestao.financial_receipts r on r.id = m.receipt_id and r.property_id = m.property_id
    where m.property_id = target_property and m.account_id = target_account and m.entry_id = any(group_entries)
      and m.revoked_at is null
    order by m.receipt_id, m.matched_at, m.id loop
    perform 1 from gestao.financial_receipts where id = linked.receipt_id for update;
    if linked.current_status <> 'reconciled' then raise exception 'BANK_RECEIPT_CHANGED'; end if;
    update gestao.financial_receipts set status = linked.previous_status, reconciled_at = linked.previous_reconciled_at,
      reconciliation_note = linked.previous_reconciliation_note,
      reopened_at = case when linked.previous_status <> 'reconciled' then now() else reopened_at end,
      reopened_by = case when linked.previous_status <> 'reconciled' then btrim(actor_name) else reopened_by end,
      last_modified_by = btrim(actor_name), last_modified_reason = 'Conciliação bancária desfeita', updated_at = now()
      where id = linked.receipt_id;
  end loop;
  update gestao.bank_statement_matches set revoked_at = now(), revoked_by = btrim(actor_name)
    where property_id = target_property and account_id = target_account and entry_id = any(group_entries) and revoked_at is null;
  update gestao.bank_statement_entries set matched_at = null, matched_by = null, difference_cents = 0
    where id = any(group_entries);
  -- A devolucao fica livre, e continua classificada como devolucao.
  update gestao.bank_statement_entries set refund_of_entry_id = null
    where property_id = target_property and account_id = target_account and refund_of_entry_id = any(group_entries);
  perform set_config('app.bank_match_action', 'off', true);
end;
$$;

revoke all on function gestao.match_bank_statement_group_with_refunds(uuid, uuid, uuid[], uuid[], uuid[], boolean, text) from public, anon, authenticated;
revoke all on function gestao.match_bank_statement_group(uuid, uuid, uuid[], uuid[], boolean, text) from public, anon, authenticated;
revoke all on function gestao.unmatch_bank_statement_entry(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function gestao.categorize_bank_statement_entry(uuid, uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function gestao.match_bank_statement_group_with_refunds(uuid, uuid, uuid[], uuid[], uuid[], boolean, text) to service_role;
grant execute on function gestao.match_bank_statement_group(uuid, uuid, uuid[], uuid[], boolean, text) to service_role;
grant execute on function gestao.unmatch_bank_statement_entry(uuid, uuid, uuid, text) to service_role;
grant execute on function gestao.categorize_bank_statement_entry(uuid, uuid, uuid, text, text, text, text) to service_role;

commit;
