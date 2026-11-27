-- 02-gestao-permissoes.sql
-- Area Gestao: privilegios do schema "gestao". Aplicar logo depois do 01, na MESMA transacao.
-- ARQUIVO GERADO por migracao/tools/gerar-baseline.mjs. Nao editar a mao.
-- So o service_role recebe acesso, exatamente como no sistema de origem: 38 GRANT de tabela, 2 de coluna,
-- 4 de sequence e 41 de funcao (as 7 funcoes sem GRANT sao internas: so rodam por gatilho ou por outra funcao).
-- No fim, quatro REVOKE fecham tudo para PUBLIC, anon e authenticated. NUNCA conceder USAGE em gestao a anon/authenticated.
-- Nao ha ALTER DEFAULT PRIVILEGES: objeto novo em gestao nasce sem acesso para ninguem alem do dono.
-- Os 4 enums ficam com o USAGE padrao de PUBLIC, como na origem: sem USAGE no schema ninguem os alcanca (o 03 confere).
-- Primeiro bloco: guarda de banco certo e de "mesma transacao do 01". Ultimo bloco: aborta a transacao inteira se o
-- texto das funcoes nao entrou byte a byte (por exemplo, arquivo aplicado com fim de linha do Windows).
do $guarda$
begin
  -- guarda de banco certo (so leitura de catalogo): este arquivo nunca roda no banco do sistema de origem
  if to_regclass('public.ota_settlement_batches') is not null or to_regclass('public.profiles') is null then
    raise exception 'GESTAO_BANCO_ERRADO (02): este nao e um banco do sistema hospedeiro; nada foi feito';
  end if;
  if to_regclass('public.room_bills') is null and coalesce(current_setting('gestao.guarda_sem_room_bills', true), '') <> 'sim' then
    raise exception 'GESTAO_BANCO_ERRADO (02): falta a tabela room_bills do sistema hospedeiro; nada foi feito (em banco de estrutura antiga: set local gestao.guarda_sem_room_bills = ''sim'' na mesma transacao)';
  end if;
  if coalesce(current_setting('gestao.transacao_do_01_e_02', true), '') <> 'aberta' then
    raise exception 'GESTAO_02_FORA_DA_TRANSACAO_DO_01: o 02 so roda na mesma transacao do 01 (begin; 01; 02; commit;); nada foi concedido';
  end if;
end
$guarda$;

grant usage on schema gestao to service_role;


GRANT ALL ON FUNCTION "gestao"."append_automatic_ota_batch"("target_property" "uuid", "target_key" "text", "target_title" "text", "target_channel" "text", "target_date" "date", "request_key" "uuid", "candidate_items" "jsonb") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."associate_consumption_account"("target_property" "uuid", "target_account" "uuid", "expected_revision" integer, "review_snapshot" "jsonb", "charge_snapshot" "jsonb", "actor_name" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."audit_reservation_invoice"() TO "service_role";

GRANT ALL ON FUNCTION "gestao"."backfill_stays_transaction_guest_names"("items" "jsonb") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."backfill_stays_transaction_guest_names_by_reservation"("items" "jsonb") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."bump_receipt_distribution_version"() TO "service_role";

GRANT ALL ON FUNCTION "gestao"."create_reservation_financial_receipt"("target_property" "uuid", "reservation_external_id_text" "text", "request_key" "uuid", "receipt_data" "jsonb", "desired_items" "jsonb", "actor_name" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."financial_account_balances"("target_property" "uuid") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."guard_consumption_review_link_before_finalize"() TO "service_role";

GRANT ALL ON FUNCTION "gestao"."guard_finalized_consumption_charge"() TO "service_role";

GRANT ALL ON FUNCTION "gestao"."guard_finalized_consumption_distribution"() TO "service_role";

GRANT ALL ON FUNCTION "gestao"."guard_finalized_consumption_receipt"() TO "service_role";

GRANT ALL ON FUNCTION "gestao"."import_bank_statement"("target_property" "uuid", "target_account" "uuid", "file_digest" "text", "statement_format" "text", "date_from" "date", "date_to" "date", "actor_name" "text", "statement_rows" "jsonb") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."import_consumption_account_charge"("target_property" "uuid", "snapshot" "jsonb", "actor_name" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."independent_finance_ready"() TO "service_role";

GRANT ALL ON FUNCTION "gestao"."independent_receipt_totals"("target_property_id" "uuid", "filter_date_from" "date", "filter_date_to" "date", "filter_method" "text", "filter_status" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."independent_revenue_totals"("target_property_id" "uuid", "filter_channel" "text", "filter_reservation" "text", "filter_listing" "text", "filter_competence_from" "date", "filter_competence_to" "date", "filter_expected_from" "date", "filter_expected_to" "date", "filter_status" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."ingest_fiscal_adn_batch"("target_property" "uuid", "target_environment" "text", "expected_nsu" bigint, "payload" "jsonb") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."manage_consumption_account"("target_property" "uuid", "target_account" "uuid", "action_name" "text", "expected_review_revision" integer, "expected_exclusion_revision" integer, "actor_name" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."match_bank_statement_entry"("target_property" "uuid", "target_account" "uuid", "target_entry" "uuid", "target_receipts" "uuid"[], "actor_name" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."mutate_ota_batch"("target_property" "uuid", "target_batch" "uuid", "expected_version" integer, "request_key" "uuid", "action_name" "text", "payload" "jsonb", "actor_name" "text", "reason_text" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."mutate_ota_batch_reviewed"("target_property" "uuid", "target_batch" "uuid", "expected_version" integer, "request_key" "uuid", "action_name" "text", "payload" "jsonb", "actor_name" "text", "reason_text" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."prepare_stays_charge"("target_property" "uuid", "snapshot" "jsonb", "actor_name" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."prevent_financial_physical_delete"() TO "service_role";

GRANT ALL ON FUNCTION "gestao"."protect_bank_matched_receipt"() TO "service_role";

GRANT ALL ON FUNCTION "gestao"."protect_reconciled_financial_receipt"() TO "service_role";

GRANT ALL ON FUNCTION "gestao"."prune_performance_measurements"() TO "service_role";

GRANT ALL ON FUNCTION "gestao"."reclassify_reservation_line"("target_property" "uuid", "snapshot" "jsonb", "expected_revision" integer, "request_key" "uuid", "desired_items" "jsonb", "target_charge" "uuid", "expected_charge_revision" integer, "manual_charge_snapshot" "jsonb", "direction" "text", "actor_name" "text", "reason_text" "text", "client_input" "jsonb") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."reclassify_reservation_line_v2"("target_property" "uuid", "snapshot" "jsonb", "expected_revision" integer, "request_key" "uuid", "desired_items" "jsonb", "target_charge" "uuid", "expected_charge_revision" integer, "target_imported_charge" "uuid", "expected_imported_revision" integer, "source_extra_item_id" "text", "manual_charge_snapshot" "jsonb", "direction" "text", "actor_name" "text", "reason_text" "text", "client_input" "jsonb") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."record_financial_history"() TO "service_role";

GRANT ALL ON FUNCTION "gestao"."record_reservation_invoice_event"() TO "service_role";

GRANT ALL ON FUNCTION "gestao"."record_reservation_transaction_history"() TO "service_role";

GRANT ALL ON FUNCTION "gestao"."replace_receipt_distributions"("target_property" "uuid", "target_receipt" "uuid", "expected_version" integer, "request_key" "uuid", "desired_items" "jsonb", "actor_name" "text", "reason_text" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."review_consumption_account"("target_property" "uuid", "target_account" "uuid", "action_name" "text", "expected_revision" integer, "snapshot" "jsonb", "actor_name" "text", "reason_text" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."save_financial_account"("target_property" "uuid", "target_account" "uuid", "expected_revision" integer, "request_key" "uuid", "payload" "jsonb", "actor_name" "text", "reason_text" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."save_imported_consumption_adjustment"("target_property" "uuid", "target_charge" "uuid", "expected_revision" integer, "request_key" "uuid", "reservation_reference_text" "text", "adjustment" "jsonb", "actor_name" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."save_manual_consumption"("target_property" "uuid", "target_charge" "uuid", "expected_revision" integer, "request_key" "uuid", "snapshot" "jsonb", "actor_name" "text", "cancel_charge" boolean) TO "service_role";

GRANT ALL ON FUNCTION "gestao"."save_operational_source_snapshot"("target_property" "uuid", "target_source" "text", "target_scope_hash" "text", "target_observed_at" timestamp with time zone, "target_item_count" integer, "target_payload_hash" "text", "target_payload_ciphertext" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."save_reservation_commission"("target_property" "uuid", "reservation_key" "text", "channel_name" "text", "lodging_amount" bigint, "commission_amount" bigint, "expected_revision" integer, "request_key" "uuid", "actor_name" "text", "reason_text" "text") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."save_reservation_price_book"("target_property" "uuid", "snapshot" "jsonb", "expected_revision" integer, "request_key" "uuid", "desired_items" "jsonb", "actor_name" "text", "reason_text" "text", "client_input" "jsonb") TO "service_role";

GRANT ALL ON FUNCTION "gestao"."unmatch_bank_statement_entry"("target_property" "uuid", "target_account" "uuid", "target_entry" "uuid", "actor_name" "text") TO "service_role";

GRANT ALL ON TABLE "gestao"."app_users" TO "service_role";

GRANT SELECT ON TABLE "gestao"."bank_statement_entries" TO "service_role";

GRANT SELECT ON TABLE "gestao"."bank_statement_imports" TO "service_role";

GRANT SELECT ON TABLE "gestao"."bank_statement_matches" TO "service_role";

GRANT SELECT ON TABLE "gestao"."consumption_account_exclusion_history" TO "service_role";

GRANT SELECT ON TABLE "gestao"."consumption_account_exclusions" TO "service_role";

GRANT SELECT ON TABLE "gestao"."consumption_account_review_history" TO "service_role";

GRANT SELECT ON TABLE "gestao"."consumption_account_reviews" TO "service_role";

GRANT SELECT ON TABLE "gestao"."financial_account_history" TO "service_role";

GRANT SELECT ON TABLE "gestao"."financial_account_movements" TO "service_role";

GRANT SELECT ON TABLE "gestao"."financial_accounts" TO "service_role";

GRANT ALL ON TABLE "gestao"."financial_event_history" TO "service_role";

GRANT ALL ON SEQUENCE "gestao"."financial_receipt_code_seq" TO "service_role";

GRANT ALL ON TABLE "gestao"."financial_receipts" TO "service_role";

GRANT SELECT ON TABLE "gestao"."financial_reset_audit" TO "service_role";

GRANT SELECT ON TABLE "gestao"."fiscal_adn_cursors" TO "service_role";

GRANT SELECT ON TABLE "gestao"."fiscal_adn_entries" TO "service_role";

GRANT SELECT,INSERT,UPDATE ON TABLE "gestao"."fiscal_sieg_coverage" TO "service_role";

GRANT SELECT,INSERT ON TABLE "gestao"."fiscal_sieg_documents" TO "service_role";

GRANT UPDATE("supplier_name") ON TABLE "gestao"."fiscal_sieg_documents" TO "service_role";

GRANT UPDATE("note_amount_cents") ON TABLE "gestao"."fiscal_sieg_documents" TO "service_role";

GRANT ALL ON TABLE "gestao"."operational_source_snapshots" TO "service_role";

GRANT SELECT ON TABLE "gestao"."ota_settlement_batches" TO "service_role";

GRANT SELECT ON TABLE "gestao"."ota_settlement_history" TO "service_role";

GRANT SELECT ON TABLE "gestao"."ota_settlement_items" TO "service_role";

GRANT ALL ON TABLE "gestao"."performance_measurements" TO "service_role";

GRANT ALL ON TABLE "gestao"."properties" TO "service_role";

GRANT SELECT ON TABLE "gestao"."receipt_distribution_changes" TO "service_role";

GRANT SELECT ON TABLE "gestao"."receipt_distributions" TO "service_role";

GRANT SELECT ON TABLE "gestao"."reservation_commission_history" TO "service_role";

GRANT SELECT ON TABLE "gestao"."reservation_commission_overrides" TO "service_role";

GRANT SELECT ON TABLE "gestao"."reservation_extra_consumption_links" TO "service_role";

GRANT ALL ON TABLE "gestao"."reservation_invoice_events" TO "service_role";

GRANT ALL ON SEQUENCE "gestao"."reservation_invoice_events_id_seq" TO "service_role";

GRANT ALL ON TABLE "gestao"."reservation_invoices" TO "service_role";

GRANT ALL ON SEQUENCE "gestao"."reservation_invoices_dps_number_seq" TO "service_role";

GRANT SELECT ON TABLE "gestao"."reservation_price_books" TO "service_role";

GRANT SELECT ON TABLE "gestao"."reservation_price_history" TO "service_role";

GRANT ALL ON TABLE "gestao"."reservation_receivables" TO "service_role";

GRANT ALL ON SEQUENCE "gestao"."reservation_transaction_code_seq" TO "service_role";

GRANT ALL ON TABLE "gestao"."reservation_transaction_history" TO "service_role";

GRANT ALL ON TABLE "gestao"."reservation_transactions" TO "service_role";

GRANT SELECT ON TABLE "gestao"."stay_charge_history" TO "service_role";

GRANT SELECT ON TABLE "gestao"."stay_charges" TO "service_role";


revoke all on all tables in schema gestao from public, anon, authenticated;
revoke all on all sequences in schema gestao from public, anon, authenticated;
revoke all on all functions in schema gestao from public, anon, authenticated;
revoke all on schema gestao from public, anon, authenticated;

do $guarda$
declare
  v_com_cr bigint;
  v_md5 text;
begin
  select count(*) filter (where position(chr(13) in p.prosrc) > 0), md5(string_agg(md5(p.prosrc), '' order by p.proname))
    into v_com_cr, v_md5
  from pg_proc p where p.pronamespace = 'gestao'::regnamespace;
  if v_com_cr > 0 then
    raise exception 'GESTAO_02_FIM_DE_LINHA: % funcao(oes) entraram com CR (fim de linha do Windows); transacao abortada, nada foi criado. Aplicar o conteudo do git, conferido por SHA-256', v_com_cr;
  end if;
  if v_md5 is distinct from 'ebd60fc0de566b95cb304f4615cbdd24' then
    raise exception 'GESTAO_02_FUNCOES_DIFERENTES: o texto das funcoes nao e o do arquivo gerado (md5 %); transacao abortada, nada foi criado', v_md5;
  end if;
end
$guarda$;
