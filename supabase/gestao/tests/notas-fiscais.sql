-- Teste SQL da area Gestao para a migration 04-gestao-notas-fiscais.sql. ESCRITO A MAO (os outros 5 sao gerados).
-- Prova: privilegios fechados e RLS ligado nas 8 tabelas novas; numeracao da NFC-e (ajuste so para a frente, reserva
-- idempotente, uma nota viva por conta, reaproveitamento de numero liberado e o limite de 3 recusas transmitidas,
-- que para a serie ate uma pessoa decidir: tentar de novo com o mesmo numero ou pular o numero);
-- maquina de estados e historico imutavel; vinculo de produtos com revisao e historico; coleta DFe (trava, bloqueio,
-- NSU que nunca volta, completa vence resumo, cancelada nao volta, CPF e nome de pessoa fisica fora das colunas,
-- execucao abandonada que bloqueia nfe/cte e nao bloqueia nfse); e a mudanca D4 (o banco aceita 'total' e
-- 'lodging_only' conforme a aplicacao gravar, sem forcar nenhum; o scope fica imutavel depois do envio e sobrevive
-- ao cancelamento).
-- Todos os dados sao sinteticos e tudo e desfeito pelo rollback final. As sequences NAO voltam com o rollback:
-- por isso a guarda abaixo recusa banco com dados.
begin;
-- Guarda: recusa rodar se gestao.properties tiver linhas (banco com dados). Ela NAO distingue banco de ensaio de
-- producao ou homologacao com o schema gestao recem-criado e vazio: rode SO em banco de ensaio local, com
-- psql -v ON_ERROR_STOP=1 (ver ../README.md, secao "Testes").
do $guarda$
begin
  if exists (select 1 from gestao.properties) then
    raise exception 'GESTAO_TESTE_BANCO_COM_DADOS: gestao.properties tem linhas; estes testes so rodam em banco de ensaio sem dados';
  end if;
end
$guarda$;
insert into gestao.properties(name) values ('Vila Corada');
do $$
declare
  p uuid;
  t text;
  doc gestao.nfce_documents;
  other gestao.nfce_documents;
  third gestao.nfce_documents;
  account_a uuid := '11111111-1111-4111-8111-111111111111';
  account_b uuid := '22222222-2222-4222-8222-222222222222';
  account_c uuid := '33333333-3333-4333-8333-333333333333';
  product uuid := '44444444-4444-4444-8444-444444444444';
  request_a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  sealed text := repeat('A', 64);
  key_a text := '24' || repeat('1', 42);
  key_c text := '24' || repeat('3', 42);
  key_n text := '24' || repeat('7', 42);
  key_p text := '24' || repeat('8', 42);
  stale_token uuid;
  lock_result jsonb;
  token uuid;
  ingest jsonb;
  invoice uuid;
  old_dps bigint;
  affected integer;
begin
  select id into p from gestao.properties where name = 'Vila Corada';

  -- 1. privilegios e RLS
  foreach t in array array['nfce_numbering', 'nfce_documents', 'nfce_document_events', 'fiscal_product_map',
    'fiscal_product_map_history', 'fiscal_dfe_cursors', 'fiscal_dfe_documents', 'fiscal_dfe_runs'] loop
    if has_table_privilege('anon', 'gestao.' || t, 'SELECT') or has_table_privilege('authenticated', 'gestao.' || t, 'SELECT')
      or has_table_privilege('authenticated', 'gestao.' || t, 'INSERT')
      or not has_table_privilege('service_role', 'gestao.' || t, 'SELECT')
      or not (select relrowsecurity from pg_class where oid = ('gestao.' || t)::regclass) then
      raise exception 'TEST_PRIVILEGES_FAILED %', t;
    end if;
  end loop;
  if has_table_privilege('service_role', 'gestao.nfce_documents', 'INSERT')
    or has_table_privilege('service_role', 'gestao.nfce_documents', 'UPDATE')
    or has_table_privilege('service_role', 'gestao.nfce_document_events', 'DELETE')
    or has_table_privilege('service_role', 'gestao.fiscal_dfe_documents', 'INSERT')
    or has_table_privilege('service_role', 'gestao.fiscal_dfe_documents', 'UPDATE')
    or not has_column_privilege('service_role', 'gestao.fiscal_dfe_documents', 'manifestation_state', 'UPDATE')
    or has_column_privilege('service_role', 'gestao.fiscal_dfe_documents', 'situation', 'UPDATE')
    or has_table_privilege('service_role', 'gestao.fiscal_product_map', 'DELETE')
    or has_function_privilege('anon', 'gestao.reserve_nfce_document(uuid, text, integer, uuid, jsonb, text)', 'EXECUTE')
    or has_function_privilege('authenticated', 'gestao.ingest_fiscal_dfe_batch(uuid, text, uuid, text, jsonb, jsonb)', 'EXECUTE')
    or has_function_privilege('public', 'gestao.transition_nfce_document(uuid, uuid, integer, text, jsonb, text)', 'EXECUTE')
    or has_function_privilege('service_role', 'gestao.guard_nfce_document()', 'EXECUTE')
    or not has_function_privilege('service_role', 'gestao.acquire_fiscal_dfe_run(uuid, text, text, text)', 'EXECUTE') then
    raise exception 'TEST_GRANTS_FAILED';
  end if;

  -- 2. numeracao: ajuste so para a frente, reserva idempotente, uma nota viva por conta
  if gestao.configure_nfce_numbering(p, 'homologation', 1, 5, 'synthetic-actor') <> 4 then raise exception 'TEST_NUMBERING_START'; end if;
  begin
    perform gestao.configure_nfce_numbering(p, 'homologation', 1, 3, 'synthetic-actor');
    raise exception 'TEST_NUMBERING_WENT_BACK';
  exception when others then if sqlerrm <> 'NFCE_NUMBERING_BACKWARDS' then raise; end if; end;
  doc := gestao.reserve_nfce_document(p, 'homologation', 1, request_a, jsonb_build_object(
    'account_id', account_a, 'reservation_external_id', 'synthetic-external', 'reservation_reference', 'QA01',
    'amount_cents', 1500, 'service_fee_cents', 100, 'service_fee_mode', 'excluded', 'item_count', 2,
    'items_hash', repeat('a', 64), 'account_version', 7, 'consumer_identified', false, 'sealed_payload', sealed), 'synthetic-actor');
  if doc.number <> 5 or doc.status <> 'submitting' or doc.revision <> 1 or doc.access_key is not null then raise exception 'TEST_RESERVE_FAILED'; end if;
  other := gestao.reserve_nfce_document(p, 'homologation', 1, request_a, jsonb_build_object(
    'account_id', account_a, 'reservation_external_id', 'synthetic-external', 'reservation_reference', 'QA01',
    'amount_cents', 1500, 'service_fee_cents', 100, 'service_fee_mode', 'excluded', 'item_count', 2,
    'items_hash', repeat('a', 64), 'account_version', 7, 'consumer_identified', false, 'sealed_payload', sealed), 'synthetic-actor');
  if other.id <> doc.id or (select last_number from gestao.nfce_numbering where property_id = p and environment = 'homologation' and series = 1) <> 5 then
    raise exception 'TEST_RESERVE_NOT_IDEMPOTENT';
  end if;
  begin
    perform gestao.reserve_nfce_document(p, 'homologation', 1, request_a, jsonb_build_object(
      'account_id', account_b, 'reservation_external_id', 'synthetic-external', 'reservation_reference', 'QA01',
      'amount_cents', 1500, 'service_fee_cents', 0, 'service_fee_mode', 'excluded', 'item_count', 1,
      'items_hash', repeat('a', 64), 'account_version', 1, 'consumer_identified', false, 'sealed_payload', sealed), 'synthetic-actor');
    raise exception 'TEST_REQUEST_REUSE_ACCEPTED';
  exception when others then if sqlerrm <> 'NFCE_REQUEST_REUSED' then raise; end if; end;
  begin
    perform gestao.reserve_nfce_document(p, 'homologation', 1, gen_random_uuid(), jsonb_build_object(
      'account_id', account_a, 'reservation_external_id', 'synthetic-external', 'reservation_reference', 'QA01',
      'amount_cents', 1500, 'service_fee_cents', 0, 'service_fee_mode', 'excluded', 'item_count', 1,
      'items_hash', repeat('b', 64), 'account_version', 8, 'consumer_identified', false, 'sealed_payload', sealed), 'synthetic-actor');
    raise exception 'TEST_SECOND_LIVE_NOTE_ACCEPTED';
  exception when others then if sqlerrm <> 'NFCE_ACCOUNT_BUSY' then raise; end if; end;
  -- producao tem numeracao propria e a mesma conta pode ter nota la
  other := gestao.reserve_nfce_document(p, 'production', 1, gen_random_uuid(), jsonb_build_object(
    'account_id', account_a, 'reservation_external_id', 'synthetic-external', 'reservation_reference', 'QA01',
    'amount_cents', 1500, 'service_fee_cents', 0, 'service_fee_mode', 'voutro', 'item_count', 1,
    'items_hash', repeat('a', 64), 'account_version', 7, 'consumer_identified', true, 'sealed_payload', sealed), 'synthetic-actor');
  if other.number <> 1 or other.environment <> 'production' then raise exception 'TEST_ENVIRONMENTS_SHARE_NUMBERING'; end if;
  begin
    perform gestao.reserve_nfce_document(p, 'homologation', 1, gen_random_uuid(), jsonb_build_object('account_id', account_b), 'synthetic-actor');
    raise exception 'TEST_INCOMPLETE_SNAPSHOT_ACCEPTED';
  exception when others then if sqlerrm <> 'NFCE_INPUT_INVALID' then raise; end if; end;

  -- 3. maquina de estados
  begin
    perform gestao.transition_nfce_document(p, doc.id, 1, 'issued', jsonb_build_object(
      'protocol', repeat('1', 15), 'issued_at', '2026-11-29T10:00:00-03:00', 'sealed_payload', sealed), 'synthetic-actor');
    raise exception 'TEST_ISSUED_WITHOUT_TRANSMISSION';
  exception when others then if sqlerrm <> 'NFCE_TRANSITION_INVALID' then raise; end if; end;
  begin
    perform gestao.transition_nfce_document(p, doc.id, 1, 'submitting', jsonb_build_object(
      'access_key', key_a, 'sealed_payload', sealed, 'transmission_started', true, 'unknown_key', 1), 'synthetic-actor');
    raise exception 'TEST_UNKNOWN_KEY_ACCEPTED';
  exception when others then if sqlerrm <> 'NFCE_INPUT_INVALID' then raise; end if; end;
  doc := gestao.transition_nfce_document(p, doc.id, 1, 'submitting', jsonb_build_object(
    'access_key', key_a, 'sealed_payload', sealed, 'transmission_started', true), 'synthetic-actor');
  if doc.revision <> 2 or doc.access_key <> key_a or doc.transmission_started_at is null then raise exception 'TEST_TRANSMISSION_MARK_FAILED'; end if;
  begin
    perform gestao.transition_nfce_document(p, doc.id, 1, 'unknown', '{}'::jsonb, 'synthetic-actor');
    raise exception 'TEST_STALE_REVISION_ACCEPTED';
  exception when others then if sqlerrm <> 'NFCE_CHANGED' then raise; end if; end;
  begin
    perform gestao.transition_nfce_document(p, doc.id, 2, 'submitting', jsonb_build_object(
      'access_key', key_a, 'sealed_payload', sealed, 'transmission_started', true), 'synthetic-actor');
    raise exception 'TEST_SECOND_TRANSMISSION_ACCEPTED';
  exception when others then if sqlerrm <> 'NFCE_TRANSITION_INVALID' then raise; end if; end;
  doc := gestao.transition_nfce_document(p, doc.id, 2, 'unknown', '{}'::jsonb, 'synthetic-actor');
  doc := gestao.transition_nfce_document(p, doc.id, 3, 'unknown', jsonb_build_object('sealed_payload', sealed || 'B'), 'synthetic-actor');
  begin
    perform gestao.transition_nfce_document(p, doc.id, 4, 'cancelled', jsonb_build_object(
      'cancelled_at', '2026-11-29T11:00:00-03:00', 'sealed_payload', sealed), 'synthetic-actor');
    raise exception 'TEST_CANCEL_BEFORE_ISSUE_ACCEPTED';
  exception when others then if sqlerrm <> 'NFCE_TRANSITION_INVALID' then raise; end if; end;
  doc := gestao.transition_nfce_document(p, doc.id, 4, 'issued', jsonb_build_object(
    'protocol', repeat('1', 15), 'issued_at', '2026-11-29T10:00:00-03:00', 'sealed_payload', sealed), 'synthetic-actor');
  if doc.status <> 'issued' or doc.protocol <> repeat('1', 15) or doc.issued_at is null then raise exception 'TEST_ISSUE_FAILED'; end if;
  doc := gestao.transition_nfce_document(p, doc.id, 5, 'issued', jsonb_build_object(
    'protocol', repeat('9', 15), 'sealed_payload', sealed || 'C'), 'synthetic-actor');
  if doc.protocol <> repeat('1', 15) then raise exception 'TEST_PROTOCOL_CHANGED'; end if;
  begin
    perform gestao.transition_nfce_document(p, doc.id, 6, 'rejected', jsonb_build_object(
      'rejection_code', '999', 'rejection_message', 'synthetic'), 'synthetic-actor');
    raise exception 'TEST_ISSUED_REJECTED';
  exception when others then if sqlerrm <> 'NFCE_TRANSITION_INVALID' then raise; end if; end;
  begin
    update gestao.nfce_documents set amount_cents = 1, revision = revision + 1 where id = doc.id;
    raise exception 'TEST_AMOUNT_CHANGED';
  exception when others then if sqlerrm <> 'NFCE_IMMUTABLE' then raise; end if; end;
  begin
    delete from gestao.nfce_documents where id = doc.id;
    raise exception 'TEST_DOCUMENT_DELETED';
  exception when others then if sqlerrm <> 'FISCAL_ROW_IMMUTABLE' then raise; end if; end;
  begin
    update gestao.nfce_document_events set actor = 'synthetic-other' where document_id = doc.id;
    raise exception 'TEST_HISTORY_CHANGED';
  exception when others then if sqlerrm <> 'FISCAL_ROW_IMMUTABLE' then raise; end if; end;
  doc := gestao.transition_nfce_document(p, doc.id, 6, 'cancelled', jsonb_build_object(
    'cancelled_at', '2026-11-29T11:00:00-03:00', 'cancellation_protocol', repeat('2', 15),
    'cancellation_reason', 'Cancelamento sintetico de teste', 'sealed_payload', sealed), 'synthetic-actor');
  if doc.status <> 'cancelled' or doc.cancelled_at is null or doc.revision <> 7 then raise exception 'TEST_CANCEL_FAILED'; end if;
  if (select count(*) from gestao.nfce_document_events where document_id = doc.id) <> 7 then raise exception 'TEST_HISTORY_INCOMPLETE'; end if;
  begin
    perform gestao.transition_nfce_document(p, doc.id, 7, 'issued', jsonb_build_object('sealed_payload', sealed), 'synthetic-actor');
    raise exception 'TEST_CANCELLED_REVIVED';
  exception when others then if sqlerrm <> 'NFCE_TRANSITION_INVALID' then raise; end if; end;
  -- nota ja cancelada: so o conteudo cifrado pode ser completado (documento de guarda do cancelamento que chegou depois)
  doc := gestao.transition_nfce_document(p, doc.id, 7, 'cancelled', jsonb_build_object('sealed_payload', sealed), 'synthetic-actor');
  if doc.status <> 'cancelled' or doc.revision <> 8 or doc.cancelled_at is null or doc.cancellation_protocol <> repeat('2', 15)
    or doc.cancellation_reason <> 'Cancelamento sintetico de teste' then raise exception 'TEST_CANCEL_PAYLOAD_COMPLETION_FAILED'; end if;
  begin
    perform gestao.transition_nfce_document(p, doc.id, 8, 'cancelled', jsonb_build_object(
      'sealed_payload', sealed, 'cancellation_reason', 'Outro motivo sintetico de teste'), 'synthetic-actor');
    raise exception 'TEST_CANCEL_REASON_CHANGED';
  exception when others then if sqlerrm <> 'NFCE_TRANSITION_INVALID' then raise; end if; end;
  begin
    update gestao.nfce_documents set cancellation_reason = 'Outro motivo sintetico de teste', revision = revision + 1 where id = doc.id;
    raise exception 'TEST_CANCEL_REASON_CHANGED_DIRECTLY';
  exception when others then if sqlerrm <> 'NFCE_TRANSITION_INVALID' then raise; end if; end;

  -- 4. numero liberado: sozinho quando nada foi transmitido; depois de transmitir, so com ausencia confirmada
  other := gestao.reserve_nfce_document(p, 'homologation', 1, gen_random_uuid(), jsonb_build_object(
    'account_id', account_b, 'reservation_external_id', 'synthetic-external', 'reservation_reference', 'QA01',
    'amount_cents', 900, 'service_fee_cents', 0, 'service_fee_mode', 'excluded', 'item_count', 1,
    'items_hash', repeat('b', 64), 'account_version', 1, 'consumer_identified', false, 'sealed_payload', sealed), 'synthetic-actor');
  if other.number <> 6 then raise exception 'TEST_NEXT_NUMBER_FAILED'; end if;
  other := gestao.transition_nfce_document(p, other.id, 1, 'rejected', jsonb_build_object(
    'rejection_code', 'NAO_ENVIADA', 'rejection_message', 'Falha antes do envio'), 'synthetic-actor');
  if other.number_released_at is null then raise exception 'TEST_UNSENT_NUMBER_NOT_RELEASED'; end if;
  third := gestao.reserve_nfce_document(p, 'homologation', 1, gen_random_uuid(), jsonb_build_object(
    'account_id', account_c, 'reservation_external_id', 'synthetic-external', 'reservation_reference', 'QA01',
    'amount_cents', 700, 'service_fee_cents', 0, 'service_fee_mode', 'excluded', 'item_count', 1,
    'items_hash', repeat('c', 64), 'account_version', 1, 'consumer_identified', false, 'sealed_payload', sealed), 'synthetic-actor');
  if third.number <> 6 then raise exception 'TEST_RELEASED_NUMBER_NOT_REUSED'; end if;
  third := gestao.transition_nfce_document(p, third.id, 1, 'submitting', jsonb_build_object(
    'access_key', key_c, 'sealed_payload', sealed, 'transmission_started', true), 'synthetic-actor');
  third := gestao.transition_nfce_document(p, third.id, 2, 'rejected', jsonb_build_object(
    'rejection_code', '878', 'rejection_message', 'Rejeicao sintetica'), 'synthetic-actor');
  if third.number_released_at is not null then raise exception 'TEST_SENT_NUMBER_RELEASED_WITHOUT_PROOF'; end if;
  other := gestao.reserve_nfce_document(p, 'homologation', 1, gen_random_uuid(), jsonb_build_object(
    'account_id', account_b, 'reservation_external_id', 'synthetic-external', 'reservation_reference', 'QA01',
    'amount_cents', 900, 'service_fee_cents', 0, 'service_fee_mode', 'excluded', 'item_count', 1,
    'items_hash', repeat('b', 64), 'account_version', 1, 'consumer_identified', false, 'sealed_payload', sealed), 'synthetic-actor');
  if other.number <> 7 then raise exception 'TEST_UNRELEASED_NUMBER_REUSED'; end if;
  third := gestao.transition_nfce_document(p, third.id, 3, 'rejected', jsonb_build_object('release_number', true), 'synthetic-actor');
  if third.number_released_at is null or third.rejection_code <> '878' then raise exception 'TEST_RELEASE_AFTER_PROOF_FAILED'; end if;
  begin
    perform gestao.transition_nfce_document(p, third.id, 4, 'rejected', jsonb_build_object('release_number', true), 'synthetic-actor');
    raise exception 'TEST_DOUBLE_RELEASE_ACCEPTED';
  exception when others then if sqlerrm <> 'NFCE_TRANSITION_INVALID' then raise; end if; end;
  -- limite de reaproveitamento: o numero 6 ja foi transmitido, recusado e liberado 1 vez; volta mais 2 vezes. Na 3a
  -- recusa transmitida a reserva PARA com NFCE_NUMBER_REVIEW:6: nada e pulado em silencio; uma pessoa decide.
  for attempt in 1..2 loop
    third := gestao.reserve_nfce_document(p, 'homologation', 1, gen_random_uuid(), jsonb_build_object(
      'account_id', account_c, 'reservation_external_id', 'synthetic-external', 'reservation_reference', 'QA01',
      'amount_cents', 700, 'service_fee_cents', 0, 'service_fee_mode', 'excluded', 'item_count', 1,
      'items_hash', repeat('c', 64), 'account_version', 1, 'consumer_identified', false, 'sealed_payload', sealed), 'synthetic-actor');
    if third.number <> 6 then raise exception 'TEST_RELEASED_NUMBER_NOT_REUSED_AGAIN %', attempt; end if;
    third := gestao.transition_nfce_document(p, third.id, 1, 'submitting', jsonb_build_object(
      'access_key', '24' || repeat((3 + attempt)::text, 42), 'sealed_payload', sealed, 'transmission_started', true), 'synthetic-actor');
    third := gestao.transition_nfce_document(p, third.id, 2, 'rejected', jsonb_build_object(
      'rejection_code', '206', 'rejection_message', 'Rejeicao sintetica ligada ao numero', 'release_number', true), 'synthetic-actor');
    if third.number_released_at is null then raise exception 'TEST_RELEASE_WITH_REJECTION_FAILED %', attempt; end if;
  end loop;
  begin
    perform gestao.reserve_nfce_document(p, 'homologation', 1, gen_random_uuid(), jsonb_build_object(
      'account_id', account_c, 'reservation_external_id', 'synthetic-external', 'reservation_reference', 'QA01',
      'amount_cents', 700, 'service_fee_cents', 0, 'service_fee_mode', 'excluded', 'item_count', 1,
      'items_hash', repeat('c', 64), 'account_version', 1, 'consumer_identified', false, 'sealed_payload', sealed), 'synthetic-actor');
    raise exception 'TEST_NUMBER_SKIPPED_OR_REUSED_WITHOUT_REVIEW';
  exception when others then if sqlerrm <> 'NFCE_NUMBER_REVIEW:6' then raise; end if; end;
  if (select last_number from gestao.nfce_numbering where property_id = p and environment = 'homologation' and series = 1) <> 7 then
    raise exception 'TEST_COUNTER_MOVED_DURING_REVIEW';
  end if;
  -- a decisao so vale para o numero que esta em revisao
  begin
    perform gestao.review_nfce_number(p, 'homologation', 1, 7, 'retire', 'synthetic-actor');
    raise exception 'TEST_REVIEW_OF_NUMBER_NOT_IN_REVIEW';
  exception when others then if sqlerrm <> 'NFCE_TRANSITION_INVALID' then raise; end if; end;
  begin
    perform gestao.review_nfce_number(p, 'homologation', 1, 6, 'outra', 'synthetic-actor');
    raise exception 'TEST_REVIEW_DECISION_ACCEPTED';
  exception when others then if sqlerrm <> 'NFCE_INPUT_INVALID' then raise; end if; end;
  -- 'retry': mais 3 tentativas com o MESMO numero (a recusa era do conteudo e ja foi corrigida)
  if gestao.review_nfce_number(p, 'homologation', 1, 6, 'retry', 'synthetic-actor') <> 6 then raise exception 'TEST_RETRY_GRANT_FAILED'; end if;
  third := gestao.reserve_nfce_document(p, 'homologation', 1, gen_random_uuid(), jsonb_build_object(
      'account_id', account_c, 'reservation_external_id', 'synthetic-external', 'reservation_reference', 'QA01',
      'amount_cents', 700, 'service_fee_cents', 0, 'service_fee_mode', 'excluded', 'item_count', 1,
      'items_hash', repeat('c', 64), 'account_version', 1, 'consumer_identified', false, 'sealed_payload', sealed), 'synthetic-actor');
  if third.number <> 6 then raise exception 'TEST_RETRY_NOT_REUSED'; end if;
  -- falha antes de qualquer envio (o servidor nao abriu a conexao): o numero volta e a tentativa NAO conta para o limite
  third := gestao.transition_nfce_document(p, third.id, 1, 'submitting', jsonb_build_object(
    'access_key', '24' || lpad('900', 42, '0'), 'sealed_payload', sealed, 'transmission_started', true), 'synthetic-actor');
  third := gestao.transition_nfce_document(p, third.id, 2, 'rejected', jsonb_build_object(
    'rejection_code', 'NOT_SENT', 'rejection_message', 'Nada foi enviado', 'release_number', true), 'synthetic-actor');
  for attempt in 1..3 loop
    third := gestao.reserve_nfce_document(p, 'homologation', 1, gen_random_uuid(), jsonb_build_object(
      'account_id', account_c, 'reservation_external_id', 'synthetic-external', 'reservation_reference', 'QA01',
      'amount_cents', 700, 'service_fee_cents', 0, 'service_fee_mode', 'excluded', 'item_count', 1,
      'items_hash', repeat('c', 64), 'account_version', 1, 'consumer_identified', false, 'sealed_payload', sealed), 'synthetic-actor');
    if third.number <> 6 then raise exception 'TEST_RETRY_ATTEMPT_NOT_REUSED %', attempt; end if;
    third := gestao.transition_nfce_document(p, third.id, 1, 'submitting', jsonb_build_object(
      'access_key', '24' || lpad((900 + attempt)::text, 42, '0'), 'sealed_payload', sealed, 'transmission_started', true), 'synthetic-actor');
    third := gestao.transition_nfce_document(p, third.id, 2, 'rejected', jsonb_build_object(
      'rejection_code', '878', 'rejection_message', 'Rejeicao sintetica de conteudo', 'release_number', true), 'synthetic-actor');
  end loop;
  begin
    perform gestao.reserve_nfce_document(p, 'homologation', 1, gen_random_uuid(), jsonb_build_object(
      'account_id', account_c, 'reservation_external_id', 'synthetic-external', 'reservation_reference', 'QA01',
      'amount_cents', 700, 'service_fee_cents', 0, 'service_fee_mode', 'excluded', 'item_count', 1,
      'items_hash', repeat('c', 64), 'account_version', 1, 'consumer_identified', false, 'sealed_payload', sealed), 'synthetic-actor');
    raise exception 'TEST_SECOND_REVIEW_SKIPPED';
  exception when others then if sqlerrm <> 'NFCE_NUMBER_REVIEW:6' then raise; end if; end;
  -- 'retire': o numero sai da fila por decisao de pessoa e o contador avanca
  if gestao.review_nfce_number(p, 'homologation', 1, 6, 'retire', 'synthetic-actor') <> 0 then raise exception 'TEST_RETIRE_FAILED'; end if;
  third := gestao.reserve_nfce_document(p, 'homologation', 1, gen_random_uuid(), jsonb_build_object(
      'account_id', account_c, 'reservation_external_id', 'synthetic-external', 'reservation_reference', 'QA01',
      'amount_cents', 700, 'service_fee_cents', 0, 'service_fee_mode', 'excluded', 'item_count', 1,
      'items_hash', repeat('c', 64), 'account_version', 1, 'consumer_identified', false, 'sealed_payload', sealed), 'synthetic-actor');
  if third.number <> 8 or (select last_number from gestao.nfce_numbering where property_id = p and environment = 'homologation' and series = 1) <> 8 then
    raise exception 'TEST_RETIRED_NUMBER_REUSED';
  end if;
  begin
    perform gestao.review_nfce_number(p, 'homologation', 1, 6, 'retry', 'synthetic-actor');
    raise exception 'TEST_RETIRED_NUMBER_REVIEWED_AGAIN';
  exception when others then if sqlerrm <> 'NFCE_TRANSITION_INVALID' then raise; end if; end;

  -- 5. chamador sem ser o service_role e recusado dentro da funcao
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  begin
    perform gestao.configure_nfce_numbering(p, 'homologation', 1, 50, 'synthetic-actor');
    raise exception 'TEST_ROLE_ACCEPTED';
  exception when others then if sqlerrm <> 'FISCAL_FORBIDDEN' then raise; end if; end;
  begin
    perform gestao.review_nfce_number(p, 'homologation', 1, 6, 'retry', 'synthetic-actor');
    raise exception 'TEST_REVIEW_ROLE_ACCEPTED';
  exception when others then if sqlerrm <> 'FISCAL_FORBIDDEN' then raise; end if; end;
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

  -- 6. vinculo de produtos: revisao, remocao sem apagar, historico
  insert into gestao.fiscal_product_map(property_id, category, product_id, catalog_version, catalog_source_row, product_name, actor)
    values(p, 'minibar', product, '2026-11-08', 7, 'Produto sintetico', 'synthetic-actor');
  update gestao.fiscal_product_map set status = 'removed', revision = 2, actor = 'synthetic-actor'
    where property_id = p and category = 'minibar' and product_id = product and revision = 1;
  begin
    update gestao.fiscal_product_map set status = 'approved', revision = 2 where property_id = p and product_id = product;
    raise exception 'TEST_MAP_REVISION_REUSED';
  exception when others then if sqlerrm <> 'FISCAL_PRODUCT_MAP_CHANGED' then raise; end if; end;
  begin
    delete from gestao.fiscal_product_map where property_id = p;
    raise exception 'TEST_MAP_DELETED';
  exception when others then if sqlerrm <> 'FISCAL_ROW_IMMUTABLE' then raise; end if; end;
  begin
    insert into gestao.fiscal_product_map(property_id, category, product_id, catalog_version, catalog_source_row, product_name, actor)
      values(p, 'kitchen', gen_random_uuid(), '2026-11-08', 7, 'Produto sintetico', 'synthetic-actor');
    raise exception 'TEST_MAP_CATEGORY_ACCEPTED';
  exception when check_violation then null; end;
  if (select count(*) from gestao.fiscal_product_map_history where property_id = p and product_id = product) <> 2 then
    raise exception 'TEST_MAP_HISTORY_INCOMPLETE';
  end if;

  -- 7. coleta DFe: trava, cursor que nunca volta, completa vence resumo, cancelada nao volta, bloqueio
  begin
    perform gestao.ingest_fiscal_dfe_batch(p, 'nfe', gen_random_uuid(), repeat('0', 15), '{}'::jsonb, '[]'::jsonb);
    raise exception 'TEST_INGEST_WITHOUT_LOCK';
  exception when others then if sqlerrm <> 'FISCAL_DFE_LOCK_LOST' then raise; end if; end;
  lock_result := gestao.acquire_fiscal_dfe_run(p, 'nfe', 'manual', 'synthetic-actor');
  if (lock_result->>'acquired')::boolean is not true or lock_result->>'ult_nsu' <> repeat('0', 15) then raise exception 'TEST_LOCK_FAILED'; end if;
  token := (lock_result->>'token')::uuid;
  if (gestao.acquire_fiscal_dfe_run(p, 'nfe', 'cron', 'synthetic-actor')->>'reason') <> 'running' then raise exception 'TEST_SECOND_RUN_ACCEPTED'; end if;
  if (gestao.acquire_fiscal_dfe_run(p, 'cte', 'cron', 'synthetic-actor')->>'acquired')::boolean is not true then raise exception 'TEST_SOURCES_SHARE_LOCK'; end if;
  ingest := gestao.ingest_fiscal_dfe_batch(p, 'nfe', token, repeat('0', 15),
    jsonb_build_object('ult_nsu', '000000000000050', 'max_nsu', '000000000000090'),
    jsonb_build_array(jsonb_build_object('nsu', '000000000000010', 'schema_name', 'resNFe_v1.01.xsd', 'kind', 'summary',
      'access_key', key_n, 'model', '55', 'number', 123, 'series', 1, 'issuer_document', '11222333000181',
      'issuer_name', 'Fornecedor Sintetico', 'issued_at', '2026-11-20T09:00:00-03:00', 'amount_cents', 12345,
      'situation', 'authorized', 'company_roles', jsonb_build_array('recipient'), 'payload_sha256', repeat('a', 64),
      'payload_ciphertext', repeat('A', 40), 'payload_iv', repeat('A', 16), 'payload_tag', repeat('A', 24))));
  if ingest->>'ult_nsu' <> '000000000000050' or (ingest->>'inserted')::integer <> 1 then raise exception 'TEST_INGEST_FAILED'; end if;
  begin
    perform gestao.ingest_fiscal_dfe_batch(p, 'nfe', token, repeat('0', 15), '{}'::jsonb, '[]'::jsonb);
    raise exception 'TEST_STALE_CURSOR_ACCEPTED';
  exception when others then if sqlerrm <> 'FISCAL_CURSOR_CONFLICT' then raise; end if; end;
  begin
    perform gestao.ingest_fiscal_dfe_batch(p, 'nfe', token, '000000000000050',
      jsonb_build_object('gaps', jsonb_build_array(jsonb_build_object('from', '000000000000060', 'to', '000000000000055'))), '[]'::jsonb);
    raise exception 'TEST_INVALID_GAP_ACCEPTED';
  exception when others then if sqlerrm <> 'FISCAL_GAPS_INVALID' then raise; end if; end;
  -- pedido de voltar o cursor e ignorado; a nota completa chega; o mesmo NSU repetido nao duplica
  ingest := gestao.ingest_fiscal_dfe_batch(p, 'nfe', token, '000000000000050',
    jsonb_build_object('ult_nsu', '000000000000020', 'gaps', jsonb_build_array(jsonb_build_object('from', '000000000000030', 'to', '000000000000035'))),
    jsonb_build_array(
      jsonb_build_object('nsu', '000000000000010', 'schema_name', 'resNFe_v1.01.xsd', 'kind', 'summary', 'access_key', key_n,
        'situation', 'authorized', 'payload_sha256', repeat('a', 64), 'payload_ciphertext', repeat('A', 40),
        'payload_iv', repeat('A', 16), 'payload_tag', repeat('A', 24)),
      jsonb_build_object('nsu', '000000000000060', 'schema_name', 'procNFe_v4.00.xsd', 'kind', 'full', 'access_key', key_n,
        'situation', 'authorized', 'amount_cents', 12345, 'payload_sha256', repeat('b', 64),
        'payload_ciphertext', repeat('A', 40), 'payload_iv', repeat('A', 16), 'payload_tag', repeat('A', 24))));
  if ingest->>'ult_nsu' <> '000000000000050' or (ingest->>'duplicates')::integer <> 1 or (ingest->>'inserted')::integer <> 1 then raise exception 'TEST_CURSOR_WENT_BACK'; end if;
  if (select jsonb_array_length(gaps) from gestao.fiscal_dfe_cursors where property_id = p and source = 'nfe') <> 1 then raise exception 'TEST_GAPS_NOT_SAVED'; end if;
  if (select kind from gestao.fiscal_dfe_documents where property_id = p and source = 'nfe' and access_key = key_n and is_current) <> 'full'
    or (select count(*) from gestao.fiscal_dfe_documents where property_id = p and access_key = key_n and is_current) <> 1 then
    raise exception 'TEST_FULL_DID_NOT_WIN';
  end if;
  -- ciencia registrada pela aplicacao (colunas liberadas) segue para a proxima linha da mesma nota
  update gestao.fiscal_dfe_documents set manifestation_state = 'acknowledged', manifestation_code = '135',
    manifestation_at = now(), manifestation_attempts = 1 where property_id = p and source = 'nfe' and access_key = key_n;
  -- evento de cancelamento marca a nota; resumo "autorizado" que chega depois nao desfaz e nao vira a linha atual
  perform gestao.ingest_fiscal_dfe_batch(p, 'nfe', token, '000000000000050', '{}'::jsonb, jsonb_build_array(
    jsonb_build_object('nsu', '000000000000070', 'schema_name', 'procEventoNFe_v1.00.xsd', 'kind', 'event', 'access_key', key_n,
      'event_type', '110111', 'event_description', 'Cancelamento', 'cancels_document', true, 'payload_sha256', repeat('c', 64),
      'payload_ciphertext', repeat('A', 40), 'payload_iv', repeat('A', 16), 'payload_tag', repeat('A', 24)),
    jsonb_build_object('nsu', '000000000000080', 'schema_name', 'resNFe_v1.01.xsd', 'kind', 'summary', 'access_key', key_n,
      'situation', 'authorized', 'payload_sha256', repeat('d', 64), 'payload_ciphertext', repeat('A', 40),
      'payload_iv', repeat('A', 16), 'payload_tag', repeat('A', 24))));
  if exists(select 1 from gestao.fiscal_dfe_documents where property_id = p and access_key = key_n and kind in ('summary', 'full') and situation <> 'cancelled')
    or (select kind from gestao.fiscal_dfe_documents where property_id = p and access_key = key_n and is_current and kind <> 'event') <> 'full'
    or (select manifestation_state from gestao.fiscal_dfe_documents where property_id = p and nsu = '000000000000080') <> 'acknowledged' then
    raise exception 'TEST_CANCELLED_NOTE_REVIVED';
  end if;
  begin
    perform gestao.ingest_fiscal_dfe_batch(p, 'nfe', token, '000000000000050', '{}'::jsonb, jsonb_build_array(
      jsonb_build_object('nsu', '000000000000081', 'schema_name', 'x', 'kind', 'summary', 'payload_sha256', repeat('d', 64),
        'payload_ciphertext', repeat('A', 40), 'payload_iv', repeat('A', 16), 'payload_tag', repeat('A', 24))));
    raise exception 'TEST_NOTE_WITHOUT_KEY_ACCEPTED';
  exception when others then if sqlerrm <> 'FISCAL_ENTRY_INVALID' then raise; end if; end;
  -- so empresa fica em claro: CPF e nome de pessoa fisica sao descartados na gravacao (o XML cifrado continua
  -- inteiro) e a tabela recusa CPF e nome sem CNPJ, venha de onde vier
  perform gestao.ingest_fiscal_dfe_batch(p, 'nfe', token, '000000000000050', '{}'::jsonb, jsonb_build_array(
    jsonb_build_object('nsu', '000000000000082', 'schema_name', 'procNFe_v4.00.xsd', 'kind', 'full', 'access_key', key_p,
      'situation', 'authorized', 'issuer_document', '12345678901', 'issuer_name', 'Pessoa Sintetica',
      'recipient_document', '11222333000181', 'recipient_name', 'Empresa Sintetica', 'taker_name', 'Nome Sem Documento',
      'payload_sha256', repeat('e', 64), 'payload_ciphertext', repeat('A', 40), 'payload_iv', repeat('A', 16), 'payload_tag', repeat('A', 24))));
  if not exists(select 1 from gestao.fiscal_dfe_documents where property_id = p and source = 'nfe' and nsu = '000000000000082'
      and issuer_document is null and issuer_name is null and taker_document is null and taker_name is null
      and recipient_document = '11222333000181' and recipient_name = 'Empresa Sintetica') then
    raise exception 'TEST_PERSON_DATA_STORED';
  end if;
  begin
    update gestao.fiscal_dfe_documents set issuer_document = '12345678901' where property_id = p and nsu = '000000000000082';
    raise exception 'TEST_CPF_ACCEPTED';
  exception when check_violation then null; end;
  begin
    update gestao.fiscal_dfe_documents set taker_name = 'Pessoa Sintetica' where property_id = p and nsu = '000000000000082';
    raise exception 'TEST_NAME_WITHOUT_CNPJ_ACCEPTED';
  exception when check_violation then null; end;
  if gestao.release_fiscal_dfe_run(p, 'nfe', gen_random_uuid(), jsonb_build_object('status', 'ok')) then raise exception 'TEST_FOREIGN_RELEASE_ACCEPTED'; end if;
  if not gestao.release_fiscal_dfe_run(p, 'nfe', token, jsonb_build_object('status', 'blocked', 'status_code', '656',
    'message', 'Consumo indevido', 'blocked_until', to_char(now() + interval '65 minutes', 'YYYY-MM-DD"T"HH24:MI:SSOF'), 'documents', 3, 'batches', 3)) then
    raise exception 'TEST_RELEASE_FAILED';
  end if;
  lock_result := gestao.acquire_fiscal_dfe_run(p, 'nfe', 'manual', 'synthetic-actor');
  if (lock_result->>'acquired')::boolean or lock_result->>'reason' <> 'blocked' then raise exception 'TEST_BLOCK_IGNORED'; end if;
  if (select status from gestao.fiscal_dfe_runs where id = token) <> 'blocked'
    or (select last_status_code from gestao.fiscal_dfe_cursors where property_id = p and source = 'nfe') <> '656'
    or (select running_token from gestao.fiscal_dfe_cursors where property_id = p and source = 'nfe') is not null then
    raise exception 'TEST_RUN_NOT_CLOSED';
  end if;
  begin
    perform gestao.ingest_fiscal_dfe_batch(p, 'nfe', token, '000000000000050', '{}'::jsonb, '[]'::jsonb);
    raise exception 'TEST_INGEST_AFTER_RELEASE';
  exception when others then if sqlerrm <> 'FISCAL_DFE_LOCK_LOST' then raise; end if; end;
  -- falha fechada: a execucao do CT-e (acima) nunca soltou a trava. Passados os 10 minutos a trava e tomada, mas a
  -- fonte NAO e consultada: fica bloqueada ate 65 minutos depois do inicio da execucao abandonada
  select running_token into stale_token from gestao.fiscal_dfe_cursors where property_id = p and source = 'cte';
  update gestao.fiscal_dfe_cursors set running_since = now() - interval '20 minutes' where property_id = p and source = 'cte';
  lock_result := gestao.acquire_fiscal_dfe_run(p, 'cte', 'manual', 'synthetic-actor');
  if (lock_result->>'acquired')::boolean or lock_result->>'reason' <> 'blocked'
    or (lock_result->>'blocked_until')::timestamptz <> now() + interval '45 minutes'
    or (select status from gestao.fiscal_dfe_runs where id = stale_token) <> 'abandoned'
    or not exists(select 1 from gestao.fiscal_dfe_cursors where property_id = p and source = 'cte'
      and running_token is null and running_since is null and last_status = 'failed' and last_status_code = 'ABANDONED'
      and last_checked_at = now() - interval '20 minutes' and blocked_until = now() + interval '45 minutes'
      and last_message like 'A %ltima busca n%o terminou.%') then
    raise exception 'TEST_ABANDONED_RUN_NOT_BLOCKED';
  end if;
  -- vencido o prazo, a fonte volta a rodar normalmente
  update gestao.fiscal_dfe_cursors set blocked_until = now() - interval '1 minute' where property_id = p and source = 'cte';
  lock_result := gestao.acquire_fiscal_dfe_run(p, 'cte', 'manual', 'synthetic-actor');
  if (lock_result->>'acquired')::boolean is not true or (lock_result->>'last_checked_at')::timestamptz <> now() - interval '20 minutes' then
    raise exception 'TEST_EXPIRED_BLOCK_KEPT';
  end if;
  -- a NFS-e (portal nacional) nao tem a regra de 1 hora: a trava parada so e tomada
  lock_result := gestao.acquire_fiscal_dfe_run(p, 'nfse', 'cron', 'synthetic-actor');
  stale_token := (lock_result->>'token')::uuid;
  update gestao.fiscal_dfe_cursors set running_since = now() - interval '20 minutes' where property_id = p and source = 'nfse';
  lock_result := gestao.acquire_fiscal_dfe_run(p, 'nfse', 'manual', 'synthetic-actor');
  if (lock_result->>'acquired')::boolean is not true
    or (select status from gestao.fiscal_dfe_runs where id = stale_token) <> 'abandoned'
    or (select blocked_until from gestao.fiscal_dfe_cursors where property_id = p and source = 'nfse') is not null then
    raise exception 'TEST_NFSE_STALE_LOCK_NOT_TAKEN';
  end if;

  -- 8. D4: scope 'lodging_only' fica imutavel depois do envio e sobrevive ao cancelamento
  insert into gestao.reservation_invoices(property_id, reservation_external_id, status, amount_cents, snapshot_hash, sealed_payload, actor, scope)
    values(p, 'synthetic-lodging-only', 'draft', 12345, 'synthetic-hash', 'synthetic-encrypted', 'synthetic-actor', 'lodging_only')
    returning id into invoice;
  update gestao.reservation_invoices set status = 'submitting', revision = 2 where id = invoice;
  begin
    update gestao.reservation_invoices set status = 'unknown', revision = 3, scope = 'total' where id = invoice;
    raise exception 'TEST_SUBMITTED_SCOPE_CHANGED';
  exception when others then if sqlerrm <> 'INVOICE_SUBMITTED_IMMUTABLE' then raise; end if; end;
  update gestao.reservation_invoices set status = 'issued', revision = 3, number = '321' where id = invoice;
  select dps_number into old_dps from gestao.reservation_invoices where id = invoice;
  update gestao.reservation_invoices set status = 'cancelled', revision = 4 where id = invoice;
  update gestao.reservation_invoices set status = 'draft', revision = 5, number = null where id = invoice;
  get diagnostics affected = row_count;
  if affected <> 1 or (select scope from gestao.reservation_invoices where id = invoice) <> 'lodging_only'
    or (select dps_number from gestao.reservation_invoices where id = invoice) = old_dps
    or (select number from gestao.reservation_invoices where id = invoice) is not null then
    raise exception 'TEST_D4_SCOPE_FORCED';
  end if;
  update gestao.reservation_invoices set revision = 6, scope = 'total' where id = invoice;
  if (select scope from gestao.reservation_invoices where id = invoice) <> 'total' then raise exception 'TEST_DRAFT_SCOPE_LOCKED'; end if;

  -- 9. o banco nao escolhe o scope: 'total' (consumo dentro da nota) vale do mesmo jeito que 'lodging_only'
  -- nota nova sem scope informado nasce 'total' (valor padrao do baseline)
  insert into gestao.reservation_invoices(property_id, reservation_external_id, status, amount_cents, snapshot_hash, sealed_payload, actor)
    values(p, 'synthetic-total', 'draft', 23456, 'synthetic-hash', 'synthetic-encrypted', 'synthetic-actor')
    returning id into invoice;
  if (select scope from gestao.reservation_invoices where id = invoice) <> 'total' then raise exception 'TEST_DEFAULT_SCOPE_CHANGED'; end if;
  update gestao.reservation_invoices set status = 'submitting', revision = 2 where id = invoice;
  begin
    update gestao.reservation_invoices set status = 'unknown', revision = 3, scope = 'lodging_only' where id = invoice;
    raise exception 'TEST_SUBMITTED_TOTAL_SCOPE_CHANGED';
  exception when others then if sqlerrm <> 'INVOICE_SUBMITTED_IMMUTABLE' then raise; end if; end;
  update gestao.reservation_invoices set status = 'issued', revision = 3, number = '322' where id = invoice;
  -- a nota emitida 'total' continua registrada como 'total' quando e cancelada (o consumo estava dentro dela)
  begin
    update gestao.reservation_invoices set status = 'cancelled', revision = 4, scope = 'lodging_only' where id = invoice;
    raise exception 'TEST_ISSUED_TOTAL_SCOPE_CHANGED';
  exception when others then if sqlerrm <> 'INVOICE_SUBMITTED_IMMUTABLE' then raise; end if; end;
  update gestao.reservation_invoices set status = 'cancelled', revision = 4 where id = invoice;
  -- reaberta sem informar scope: continua 'total' (nada e forcado para nenhum dos dois lados)
  update gestao.reservation_invoices set status = 'draft', revision = 5, number = null where id = invoice;
  if (select scope from gestao.reservation_invoices where id = invoice) <> 'total' then raise exception 'TEST_REOPENED_TOTAL_SCOPE_CHANGED'; end if;
  -- e a aplicacao pode trocar no rascunho, quando a regra de "onde o consumo sai" mudou depois do cancelamento
  update gestao.reservation_invoices set revision = 6, scope = 'lodging_only' where id = invoice;
  update gestao.reservation_invoices set status = 'submitting', revision = 7 where id = invoice;
  if (select scope from gestao.reservation_invoices where id = invoice) <> 'lodging_only' then raise exception 'TEST_DRAFT_SCOPE_NOT_ACCEPTED'; end if;
  -- reabertura que ja troca o scope no mesmo comando (cancelled -> draft) tambem e aceita
  insert into gestao.reservation_invoices(property_id, reservation_external_id, status, amount_cents, snapshot_hash, sealed_payload, actor, scope)
    values(p, 'synthetic-reopen', 'draft', 34567, 'synthetic-hash', 'synthetic-encrypted', 'synthetic-actor', 'total')
    returning id into invoice;
  update gestao.reservation_invoices set status = 'submitting', revision = 2 where id = invoice;
  update gestao.reservation_invoices set status = 'issued', revision = 3, number = '323' where id = invoice;
  update gestao.reservation_invoices set status = 'cancelled', revision = 4 where id = invoice;
  update gestao.reservation_invoices set status = 'draft', revision = 5, number = null, scope = 'lodging_only' where id = invoice;
  if (select scope from gestao.reservation_invoices where id = invoice) <> 'lodging_only' then raise exception 'TEST_REOPEN_SCOPE_NOT_ACCEPTED'; end if;
  begin
    update gestao.reservation_invoices set revision = 6, scope = 'consumption_only' where id = invoice;
    raise exception 'TEST_UNKNOWN_SCOPE_ACCEPTED';
  exception when check_violation then null; end;
end $$;
rollback;
