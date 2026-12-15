-- =====================================================================================================================
-- 15 - Baixa automatica de lote OTA so com credito no extrato do banco
-- Regra do dono (15/12/2026): lote so vale como recebido se estiver conciliado. A baixa e a conciliacao acontecem na
-- mesma transacao: se uma falhar, nenhuma fica gravada. So cria uma funcao; nao altera tabela nem dado existente.
-- Reaplicavel. Desfazer: drop function gestao.receive_ota_batch_from_bank(uuid, uuid, integer, uuid, uuid, uuid, text, text);
-- =====================================================================================================================
begin;

create or replace function gestao.receive_ota_batch_from_bank(
  target_property uuid, target_batch uuid, expected_version integer, request_key uuid,
  target_account uuid, target_entry uuid, actor_name text, reason_text text) returns uuid
  language plpgsql security definer set search_path to 'gestao' as $$
declare account_name text; bank_row gestao.bank_statement_entries%rowtype; batch_key uuid; receipt_key uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'BANK_MATCH_FORBIDDEN'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_property::text || ':ota-ledger', 0));
  select name into account_name from gestao.financial_accounts
    where id = target_account and property_id = target_property and kind = 'bank' and active;
  if not found then raise exception 'BANK_ACCOUNT_UNAVAILABLE'; end if;
  select * into bank_row from gestao.bank_statement_entries
    where id = target_entry and property_id = target_property and account_id = target_account for update;
  if not found or bank_row.amount_cents <= 0 or bank_row.matched_at is not null then raise exception 'BANK_ENTRY_UNAVAILABLE'; end if;
  -- A data da entrada e a do credito no banco, nunca a prevista na Stays.
  batch_key := gestao.mutate_ota_batch_reviewed(target_property, target_batch, expected_version, request_key, 'receive',
    jsonb_build_object('effective_date', bank_row.posted_on, 'account', account_name, 'receipt_id', null), actor_name, reason_text);
  select receipt_id into receipt_key from gestao.ota_settlement_batches
    where id = batch_key and property_id = target_property and status = 'received';
  if receipt_key is null then raise exception 'BATCH_RECEIPT_MISMATCH'; end if;
  -- Sem diferenca: o credito tem de ser exatamente o valor do lote (senao BANK_MATCH_AMOUNT_MISMATCH desfaz tudo).
  perform gestao.match_bank_statement_group(target_property, target_account, array[target_entry], array[receipt_key], false, actor_name);
  return batch_key;
end;
$$;

revoke all on function gestao.receive_ota_batch_from_bank(uuid, uuid, integer, uuid, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function gestao.receive_ota_batch_from_bank(uuid, uuid, integer, uuid, uuid, uuid, text, text) to service_role;

commit;
