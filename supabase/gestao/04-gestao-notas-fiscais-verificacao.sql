-- 04-gestao-notas-fiscais-verificacao.sql
-- Area Gestao: conferencias DEPOIS de aplicar o 04-gestao-notas-fiscais.sql. SOMENTE LEITURA: a transacao e aberta
-- como "read only" e termina em rollback; nenhum comando aqui consegue escrever.
-- Uma linha por conferencia. Se alguma linha vier com ok = false, PARAR e entender antes de publicar o codigo.
-- (ok = null quer dizer "so registrar".) Os totais ja contam o baseline (01 e 02) mais o 04: por isso o 03, que
-- espera so o baseline, deixa de bater nas contagens e no md5 das funcoes depois do 04. Isso e esperado.
begin transaction read only;
with novas(nome) as (
  values ('nfce_numbering'), ('nfce_documents'), ('nfce_document_events'), ('fiscal_product_map'),
    ('fiscal_product_map_history'), ('fiscal_dfe_cursors'), ('fiscal_dfe_documents'), ('fiscal_dfe_runs')
),
funcoes_04(nome) as (
  values ('forbid_fiscal_row_change'), ('guard_nfce_document'), ('record_nfce_document_event'),
    ('configure_nfce_numbering'), ('review_nfce_number'), ('reserve_nfce_document'), ('transition_nfce_document'),
    ('guard_fiscal_product_map'), ('record_fiscal_product_map_history'), ('acquire_fiscal_dfe_run'),
    ('release_fiscal_dfe_run'), ('ingest_fiscal_dfe_batch'), ('audit_reservation_invoice')
),
conferencias(ordem, item, obtido, esperado) as (
  values
    (1, 'transacao somente leitura', current_setting('transaction_read_only'), 'on'),
    (2, 'tabelas novas do 04 presentes', (select count(*)::text from pg_class c join novas v on v.nome = c.relname where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'r'), '8'),
    (3, 'tabelas novas do 04 com RLS ligado', (select count(*)::text from pg_class c join novas v on v.nome = c.relname where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'r' and c.relrowsecurity), '8'),
    (4, 'tabelas em gestao', (select count(*)::text from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'r'), '46'),
    (5, 'tabelas de gestao com RLS ligado', (select count(*)::text from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'r' and c.relrowsecurity), '46'),
    (6, 'politicas em gestao', (select count(*)::text from pg_policies where schemaname = 'gestao'), '0'),
    (7, 'funcoes em gestao', (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace), '60'),
    (8, 'funcoes security definer em gestao', (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.prosecdef), '53'),
    (9, 'funcoes do 04 presentes (12 novas + a substituida)', (select count(*)::text from pg_proc p join funcoes_04 f on f.nome = p.proname where p.pronamespace = 'gestao'::regnamespace), '13'),
    (10, 'md5 dos corpos das 13 funcoes do 04 (prova de que o arquivo entrou byte a byte)', (select md5(string_agg(md5(p.prosrc), '' order by p.proname)) from pg_proc p join funcoes_04 f on f.nome = p.proname where p.pronamespace = 'gestao'::regnamespace), 'ab99414da0e26dcea29459cee8ff6804'),
    (11, 'md5 dos corpos de todas as funcoes de gestao (baseline + 04)', (select md5(string_agg(md5(p.prosrc), '' order by p.proname)) from pg_proc p where p.pronamespace = 'gestao'::regnamespace), 'd3cbd4b6c8bb14e2cc93081032ebc1ea'),
    (12, 'funcoes com CR (fim de linha do Windows) no corpo', (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and position(chr(13) in p.prosrc) > 0), '0'),
    (13, 'D4: audit_reservation_invoice ainda forca scope total', (select (p.prosrc like '%new.scope := %')::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.proname = 'audit_reservation_invoice'), 'false'),
    (14, 'D4: gatilho reservation_invoice_guard continua na funcao audit_reservation_invoice', (select count(*)::text from pg_trigger g join pg_proc p on p.oid = g.tgfoid where g.tgrelid = 'gestao.reservation_invoices'::regclass and g.tgname = 'reservation_invoice_guard' and p.proname = 'audit_reservation_invoice' and g.tgenabled = 'O'), '1'),
    (15, 'funcoes cujo search_path fixo nao e gestao nem vazio (so a do baseline)', (select coalesce(string_agg(p.proname, ',' order by p.proname), '') from pg_proc p where p.pronamespace = 'gestao'::regnamespace and not coalesce(p.proconfig && array['search_path=gestao', 'search_path=""'], false)), 'prevent_financial_physical_delete'),
    (16, 'gatilhos nao internos em tabelas de gestao', (select count(*)::text from pg_trigger g join pg_class c on c.oid = g.tgrelid where c.relnamespace = 'gestao'::regnamespace and not g.tgisinternal), '27'),
    (17, 'gatilhos desligados em tabelas de gestao', (select count(*)::text from pg_trigger g join pg_class c on c.oid = g.tgrelid where c.relnamespace = 'gestao'::regnamespace and not g.tgisinternal and g.tgenabled <> 'O'), '0'),
    (18, 'sequences em gestao', (select count(*)::text from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'S'), '6'),
    (19, 'indices em gestao', (select count(*)::text from pg_indexes where schemaname = 'gestao'), '131'),
    (20, 'constraints (PK, UNIQUE, CHECK, FK) em gestao', (select count(*)::text from pg_constraint k where k.connamespace = 'gestao'::regnamespace and k.contype in ('p','u','c','f','x') and k.conrelid <> 0), '422'),
    (21, 'chaves estrangeiras em gestao', (select count(*)::text from pg_constraint k where k.connamespace = 'gestao'::regnamespace and k.contype = 'f'), '64'),
    (22, 'chaves estrangeiras de gestao apontando para fora de gestao', (select count(*)::text from pg_constraint k join pg_class r on r.oid = k.confrelid where k.connamespace = 'gestao'::regnamespace and k.contype = 'f' and r.relnamespace <> k.connamespace), '0'),
    (23, 'anon tem USAGE em gestao', (select has_schema_privilege('anon', 'gestao', 'USAGE')::text), 'false'),
    (24, 'authenticated tem USAGE em gestao', (select has_schema_privilege('authenticated', 'gestao', 'USAGE')::text), 'false'),
    (25, 'service_role tem USAGE em gestao', (select has_schema_privilege('service_role', 'gestao', 'USAGE')::text), 'true'),
    (26, 'tabelas de gestao com algum privilegio para anon, authenticated ou PUBLIC', (select count(*)::text from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'r' and (has_table_privilege('anon', c.oid, 'DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE') or has_table_privilege('authenticated', c.oid, 'DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE') or exists (select 1 from aclexplode(c.relacl) x where x.grantee = 0))), '0'),
    (27, 'colunas de gestao com algum privilegio para anon, authenticated ou PUBLIC', (select count(*)::text from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and (has_column_privilege('anon', c.oid, a.attnum, 'INSERT, REFERENCES, SELECT, UPDATE') or has_column_privilege('authenticated', c.oid, a.attnum, 'INSERT, REFERENCES, SELECT, UPDATE') or exists (select 1 from aclexplode(a.attacl) x where x.grantee = 0))), '0'),
    (28, 'sequences de gestao que anon ou authenticated podem usar', (select count(*)::text from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'S' and (has_sequence_privilege('anon', c.oid, 'USAGE') or has_sequence_privilege('authenticated', c.oid, 'USAGE') or has_sequence_privilege('anon', c.oid, 'SELECT') or has_sequence_privilege('authenticated', c.oid, 'SELECT'))), '0'),
    (29, 'funcoes de gestao que anon ou authenticated podem executar', (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))), '0'),
    (30, 'funcoes de gestao que PUBLIC pode executar', (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and has_function_privilege('public', p.oid, 'EXECUTE')), '0'),
    (31, 'funcoes de gestao que o service_role pode executar (41 do baseline + 7 do 04)', (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and has_function_privilege('service_role', p.oid, 'EXECUTE')), '48'),
    (32, 'funcoes do 04 que o service_role pode executar', (select coalesce(string_agg(p.proname, ',' order by p.proname), '') from pg_proc p join funcoes_04 f on f.nome = p.proname where p.pronamespace = 'gestao'::regnamespace and p.proname <> 'audit_reservation_invoice' and has_function_privilege('service_role', p.oid, 'EXECUTE')), 'acquire_fiscal_dfe_run,configure_nfce_numbering,ingest_fiscal_dfe_batch,release_fiscal_dfe_run,reserve_nfce_document,review_nfce_number,transition_nfce_document'),
    (33, 'privilegios de tabela do service_role nas tabelas do 04', (select string_agg(c.relname || ':' || coalesce((select string_agg(p, ',' order by p collate "C") from unnest(array['DELETE','INSERT','MAINTAIN','REFERENCES','SELECT','TRIGGER','TRUNCATE','UPDATE']) p where has_table_privilege('service_role', c.oid, p)), ''), ' ' order by c.relname collate "C") from pg_class c join novas v on v.nome = c.relname where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'r'), 'fiscal_dfe_cursors:SELECT fiscal_dfe_documents:SELECT fiscal_dfe_runs:SELECT fiscal_product_map:INSERT,SELECT,UPDATE fiscal_product_map_history:SELECT nfce_document_events:SELECT nfce_documents:SELECT nfce_numbering:SELECT'),
    (34, 'colunas de fiscal_dfe_documents que o service_role pode alterar', (select coalesce(string_agg(a.attname, ',' order by a.attname), '') from pg_attribute a where a.attrelid = to_regclass('gestao.fiscal_dfe_documents') and a.attnum > 0 and not a.attisdropped and has_column_privilege('service_role', a.attrelid, a.attnum, 'UPDATE')), 'full_fetch_at,full_fetch_attempts,manifestation_at,manifestation_attempts,manifestation_code,manifestation_state'),
    (35, 'sequences do 04 que o service_role pode usar (a escrita e so por gatilho)', (select count(*)::text from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'S' and c.relname in ('nfce_document_events_id_seq', 'fiscal_product_map_history_id_seq') and (has_sequence_privilege('service_role', c.oid, 'USAGE') or has_sequence_privilege('service_role', c.oid, 'UPDATE'))), '0'),
    (36, 'privilegios padrao ligados ao schema gestao', (select count(*)::text from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace where n.nspname = 'gestao'), '0'),
    (37, 'dono do schema gestao', (select pg_get_userbyid(n.nspowner)::text from pg_namespace n where n.nspname = 'gestao'), 'postgres'),
    (38, 'tabelas, indices, sequences, funcoes e tipos de gestao com dono diferente de postgres', (select ((select count(*) from pg_class c where c.relnamespace = 'gestao'::regnamespace and pg_get_userbyid(c.relowner) <> 'postgres') + (select count(*) from pg_proc p where p.pronamespace = 'gestao'::regnamespace and pg_get_userbyid(p.proowner) <> 'postgres') + (select count(*) from pg_type t where t.typnamespace = 'gestao'::regnamespace and pg_get_userbyid(t.typowner) <> 'postgres'))::text), '0'),
    (39, 'indices unicos parciais da NFC-e (conta viva, numero, chave)', (select count(*)::text from pg_indexes where schemaname = 'gestao' and indexname in ('nfce_documents_live_account_key', 'nfce_documents_number_key', 'nfce_documents_access_key_key') and indexdef like 'CREATE UNIQUE INDEX%WHERE%'), '3'),
    (40, 'coleta: constraints de documento de fiscal_dfe_documents que aceitam so CNPJ (CPF nunca fica em claro)', (select count(*)::text from pg_constraint k where k.conrelid = to_regclass('gestao.fiscal_dfe_documents') and k.conname in ('fiscal_dfe_documents_issuer_document_check', 'fiscal_dfe_documents_recipient_document_check', 'fiscal_dfe_documents_taker_document_check') and position('^[0-9]{14}$' in pg_get_constraintdef(k.oid)) > 0 and position('{11}' in pg_get_constraintdef(k.oid)) = 0), '3'),
    (41, 'coleta: constraints de nome de fiscal_dfe_documents que so aceitam nome junto de CNPJ', (select count(*)::text from pg_constraint k where k.conrelid = to_regclass('gestao.fiscal_dfe_documents') and k.conname in ('fiscal_dfe_documents_issuer_name_check', 'fiscal_dfe_documents_recipient_name_check', 'fiscal_dfe_documents_taker_name_check') and pg_get_constraintdef(k.oid) like '%\_document IS NOT NULL%'), '3'),
    (42, 'hospedagem: a coluna scope aceita total e lodging_only (constraint do baseline intacta; o banco nao forca nenhum)', (select (pg_get_constraintdef(k.oid) like '%''total''%' and pg_get_constraintdef(k.oid) like '%''lodging\_only''%')::text from pg_constraint k where k.conrelid = to_regclass('gestao.reservation_invoices') and k.conname = 'reservation_invoices_scope_check'), 'true'),
    (43, 'linhas em nfce_documents / nfce_numbering / fiscal_product_map', (select (select count(*) from gestao.nfce_documents)::text || ' / ' || (select count(*) from gestao.nfce_numbering)::text || ' / ' || (select count(*) from gestao.fiscal_product_map)::text), '(0 / 0 / 0 logo depois de aplicar)'),
    (44, 'linhas em fiscal_dfe_cursors / fiscal_dfe_documents / fiscal_dfe_runs', (select (select count(*) from gestao.fiscal_dfe_cursors)::text || ' / ' || (select count(*) from gestao.fiscal_dfe_documents)::text || ' / ' || (select count(*) from gestao.fiscal_dfe_runs)::text), '(0 / 0 / 0 logo depois de aplicar)'),
    (45, 'notas de hospedagem por scope e status (nao mudam com o 04)', (select coalesce(string_agg(scope || ':' || status || '=' || n::text, ' ' order by scope, status), '') from (select scope, status, count(*) as n from gestao.reservation_invoices group by scope, status) x), '(igual ao que havia antes de aplicar)')
)
select ordem, item, obtido, esperado,
       case when esperado like '(%' then null else obtido = esperado end as ok   -- null = so registrar
from conferencias
order by ordem;
rollback;
