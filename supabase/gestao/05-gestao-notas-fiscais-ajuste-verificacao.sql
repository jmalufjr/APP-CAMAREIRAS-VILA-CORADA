-- 05-gestao-notas-fiscais-ajuste-verificacao.sql
-- Area Gestao: conferencias DEPOIS de aplicar o 05-gestao-notas-fiscais-ajuste.sql. SOMENTE LEITURA: a transacao e
-- aberta como "read only" e termina em rollback; nenhum comando aqui consegue escrever.
-- Uma linha por conferencia. Se alguma linha vier com ok = false, PARAR e entender antes de publicar o codigo.
-- (ok = null quer dizer "so registrar".) Confere so o que o 05 muda; a conferencia completa do schema continua sendo
-- a do 04-gestao-notas-fiscais-verificacao.sql (a versao revisada), que tem de passar inteira depois do 05.
-- Tambem serve para saber se um banco PRECISA do 05: rodada antes do ajuste, num banco com a primeira versao do 04,
-- ela mostra ok = false nas linhas das colunas, da constraint e das funcoes. Num banco que nasceu do 04 revisado
-- ela ja passa inteira, com ou sem o 05.
-- ANTES do ajuste, ler tambem a linha 38: ela ja mostra as series que vao parar com NFCE_NUMBER_REVIEW assim que o
-- 05 for aplicado, e a linha 36 da a quantidade de linhas para comparar depois (ver README.md, "Como aplicar o 05").
begin transaction read only;
with trocadas(nome) as (
  values ('guard_nfce_document'), ('reserve_nfce_document'), ('transition_nfce_document')
),
funcoes_04(nome) as (
  values ('forbid_fiscal_row_change'), ('guard_nfce_document'), ('record_nfce_document_event'),
    ('configure_nfce_numbering'), ('review_nfce_number'), ('reserve_nfce_document'), ('transition_nfce_document'),
    ('guard_fiscal_product_map'), ('record_fiscal_product_map_history'), ('acquire_fiscal_dfe_run'),
    ('release_fiscal_dfe_run'), ('ingest_fiscal_dfe_batch'), ('audit_reservation_invoice')
),
-- quem tem EXECUTE em cada funcao de gestao, pelo que esta gravado na funcao (grantee 0 = PUBLIC)
quem_executa(nome, papeis) as (
  select p.proname::text, coalesce((select string_agg(case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee)::text end, ',' order by case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee)::text end collate "C") from aclexplode(p.proacl) x where x.privilege_type = 'EXECUTE'), '(padrao: dono e PUBLIC)')
  from pg_proc p where p.pronamespace = 'gestao'::regnamespace
),
-- numero que a proxima reserva de cada serie pegaria de volta (o menor liberado, sem nota viva e nao pulado por pessoa)
proximo_reaproveitado(property_id, environment, series, number, concedidas) as (
  select distinct on (d.property_id, d.environment, d.series) d.property_id, d.environment, d.series, d.number,
    coalesce((to_jsonb(n)->'retry_grants'->>(d.number::text))::integer, 0)
  from gestao.nfce_documents d
    join gestao.nfce_numbering n on n.property_id = d.property_id and n.environment = d.environment and n.series = d.series
  where d.number_released_at is not null
    and not (coalesce(to_jsonb(n)->'retired_numbers', '[]'::jsonb) @> to_jsonb(d.number))
    and not exists (select 1 from gestao.nfce_documents u where u.property_id = d.property_id and u.environment = d.environment and u.series = d.series and u.number = d.number and u.number_released_at is null)
  order by d.property_id, d.environment, d.series, d.number
),
conferencias(ordem, item, obtido, esperado) as (
  values
    (1, 'transacao somente leitura', current_setting('transaction_read_only'), 'on'),
    (2, 'tabelas do 04 presentes', (select count(*)::text from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'r' and c.relname in ('nfce_numbering', 'nfce_documents', 'nfce_document_events', 'fiscal_product_map', 'fiscal_product_map_history', 'fiscal_dfe_cursors', 'fiscal_dfe_documents', 'fiscal_dfe_runs')), '8'),
    (3, 'nfce_numbering.retired_numbers: tipo, not null e valor padrao', (select format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else '' end || ' default ' || coalesce(pg_get_expr(d.adbin, d.adrelid), '(nenhum)') from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = to_regclass('gestao.nfce_numbering') and a.attname = 'retired_numbers' and a.attnum > 0 and not a.attisdropped), 'bigint[] not null default ''{}''::bigint[]'),
    (4, 'nfce_numbering.retry_grants: tipo, not null e valor padrao', (select format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else '' end || ' default ' || coalesce(pg_get_expr(d.adbin, d.adrelid), '(nenhum)') from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = to_regclass('gestao.nfce_numbering') and a.attname = 'retry_grants' and a.attnum > 0 and not a.attisdropped), 'jsonb not null default ''{}''::jsonb'),
    (5, 'colunas de nfce_numbering (as 8 da primeira versao do 04 mais as 2 novas)', (select coalesce(string_agg(a.attname, ',' order by a.attname), '') from pg_attribute a where a.attrelid = to_regclass('gestao.nfce_numbering') and a.attnum > 0 and not a.attisdropped), 'created_at,environment,last_number,property_id,retired_numbers,retry_grants,revision,series,updated_at,updated_by'),
    (6, 'constraint nfce_numbering_retry_grants_check (validada)', (select pg_get_constraintdef(k.oid) || case when k.convalidated then '' else ' (NAO VALIDADA)' end from pg_constraint k where k.conrelid = to_regclass('gestao.nfce_numbering') and k.conname = 'nfce_numbering_retry_grants_check'), 'CHECK ((jsonb_typeof(retry_grants) = ''object''::text))'),
    (7, 'constraints de nfce_numbering', (select count(*)::text from pg_constraint k where k.conrelid = to_regclass('gestao.nfce_numbering')), '8'),
    (8, 'constraints (PK, UNIQUE, CHECK, FK) em gestao', (select count(*)::text from pg_constraint k where k.connamespace = 'gestao'::regnamespace and k.contype in ('p','u','c','f','x') and k.conrelid <> 0), '422'),
    (9, 'linhas de nfce_numbering em que as colunas novas nao leem como lista e objeto', (select count(*)::text from gestao.nfce_numbering n where jsonb_typeof(to_jsonb(n)->'retired_numbers') is distinct from 'array' or jsonb_typeof(to_jsonb(n)->'retry_grants') is distinct from 'object'), '0'),
    (10, 'privilegios de tabela do service_role em nfce_numbering (so leitura; vale para as colunas novas)', (select coalesce(string_agg(p, ',' order by p collate "C"), '') from unnest(array['DELETE','INSERT','MAINTAIN','REFERENCES','SELECT','TRIGGER','TRUNCATE','UPDATE']) p where has_table_privilege('service_role', to_regclass('gestao.nfce_numbering'), p)), 'SELECT'),
    (11, 'colunas de nfce_numbering com privilegio proprio de coluna para algum papel', (select count(*)::text from pg_attribute a where a.attrelid = to_regclass('gestao.nfce_numbering') and a.attnum > 0 and not a.attisdropped and a.attacl is not null), '0'),
    (12, 'review_nfce_number: parametros e retorno', (select pg_get_function_identity_arguments(p.oid) || ' -> ' || pg_get_function_result(p.oid) from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.proname = 'review_nfce_number'), 'target_property uuid, target_environment text, target_series integer, target_number bigint, decision text, actor_name text -> integer'),
    (13, 'review_nfce_number: linguagem, security definer, search_path e dono', (select l.lanname || ', definer=' || p.prosecdef::text || ', ' || coalesce(array_to_string(p.proconfig, ';'), '(sem search_path)') || ', dono=' || pg_get_userbyid(p.proowner) from pg_proc p join pg_language l on l.oid = p.prolang where p.pronamespace = 'gestao'::regnamespace and p.proname = 'review_nfce_number'), 'plpgsql, definer=true, search_path=gestao, dono=postgres'),
    (14, 'review_nfce_number: quem tem EXECUTE (so o dono e o service_role)', (select q.papeis from quem_executa q where q.nome = 'review_nfce_number'), 'postgres,service_role'),
    (15, 'review_nfce_number: anon, authenticated ou PUBLIC conseguem executar', (select (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('public', p.oid, 'EXECUTE'))::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.proname = 'review_nfce_number'), 'false'),
    (16, 'review_nfce_number: service_role consegue executar', (select has_function_privilege('service_role', p.oid, 'EXECUTE')::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.proname = 'review_nfce_number'), 'true'),
    (17, 'md5 do corpo de guard_nfce_document (o do 04 revisado)', (select md5(p.prosrc) from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.proname = 'guard_nfce_document'), '85de452ef6344514345825c3c9d26415'),
    (18, 'md5 do corpo de reserve_nfce_document (o do 04 revisado)', (select md5(p.prosrc) from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.proname = 'reserve_nfce_document'), 'c470a12f66c6440d874dd617afc722dd'),
    (19, 'md5 do corpo de review_nfce_number (o do 04 revisado)', (select md5(p.prosrc) from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.proname = 'review_nfce_number'), '5fdfc146204a8fa47842c5a3710ac428'),
    (20, 'md5 do corpo de transition_nfce_document (o do 04 revisado)', (select md5(p.prosrc) from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.proname = 'transition_nfce_document'), '553913f5290a1e64c9fb5b625e65d142'),
    (21, 'md5 dos corpos das 13 funcoes do 04 (o mesmo valor da linha 10 da verificacao do 04 revisado)', (select md5(string_agg(md5(p.prosrc), '' order by p.proname)) from pg_proc p join funcoes_04 f on f.nome = p.proname where p.pronamespace = 'gestao'::regnamespace), 'ab99414da0e26dcea29459cee8ff6804'),
    (22, 'md5 dos corpos de todas as funcoes de gestao (o mesmo valor da linha 11 da verificacao do 04 revisado)', (select md5(string_agg(md5(p.prosrc), '' order by p.proname)) from pg_proc p where p.pronamespace = 'gestao'::regnamespace), 'd3cbd4b6c8bb14e2cc93081032ebc1ea'),
    (23, 'funcoes com CR (fim de linha do Windows) no corpo', (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and position(chr(13) in p.prosrc) > 0), '0'),
    (24, 'funcoes trocadas: parametros e retorno iguais aos de antes', (select coalesce(string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') -> ' || pg_get_function_result(p.oid), ' | ' order by p.proname), '') from pg_proc p join trocadas t on t.nome = p.proname where p.pronamespace = 'gestao'::regnamespace), 'guard_nfce_document() -> trigger | reserve_nfce_document(target_property uuid, target_environment text, target_series integer, request_key uuid, snapshot jsonb, actor_name text) -> gestao.nfce_documents | transition_nfce_document(target_property uuid, target_document uuid, expected_revision integer, next_status text, changes jsonb, actor_name text) -> gestao.nfce_documents'),
    (25, 'funcoes trocadas: plpgsql, security definer, search_path em gestao e dono postgres', (select count(*)::text from pg_proc p join trocadas t on t.nome = p.proname join pg_language l on l.oid = p.prolang where p.pronamespace = 'gestao'::regnamespace and l.lanname = 'plpgsql' and p.prosecdef and p.proconfig = array['search_path=gestao'] and pg_get_userbyid(p.proowner) = 'postgres'), '3'),
    (26, 'funcoes trocadas: quem tem EXECUTE (a de gatilho, so o dono; as outras, o dono e o service_role)', (select coalesce(string_agg(q.nome || ':' || q.papeis, ' ' order by q.nome), '') from quem_executa q join trocadas t on t.nome = q.nome), 'guard_nfce_document:postgres reserve_nfce_document:postgres,service_role transition_nfce_document:postgres,service_role'),
    (27, 'gatilho nfce_document_guard ligado e apontando para guard_nfce_document', (select count(*)::text from pg_trigger g join pg_proc p on p.oid = g.tgfoid where g.tgrelid = to_regclass('gestao.nfce_documents') and g.tgname = 'nfce_document_guard' and p.proname = 'guard_nfce_document' and g.tgenabled = 'O'), '1'),
    (28, 'funcoes em gestao', (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace), '60'),
    (29, 'funcoes security definer em gestao', (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.prosecdef), '53'),
    (30, 'funcoes de gestao que o service_role pode executar (41 do baseline + 7 do 04)', (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and has_function_privilege('service_role', p.oid, 'EXECUTE')), '48'),
    (31, 'funcoes de gestao que anon, authenticated ou PUBLIC podem executar', (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('public', p.oid, 'EXECUTE'))), '0'),
    (32, 'guard_nfce_document aceita completar o conteudo de nota ja cancelada', (select (position('old.status = ''cancelled'' and new.status = ''cancelled''' in p.prosrc) > 0)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.proname = 'guard_nfce_document'), 'true'),
    (33, 'reserve_nfce_document para a serie com NFCE_NUMBER_REVIEW e le as decisoes de pessoa', (select (position('raise exception ''NFCE_NUMBER_REVIEW:%'', reusable;' in p.prosrc) > 0 and position('not (d.number = any(retired))' in p.prosrc) > 0 and position('coalesce((grants->>(reusable::text))::integer, 0)' in p.prosrc) > 0)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.proname = 'reserve_nfce_document'), 'true'),
    (34, 'reserve_nfce_document ainda pula sozinha o numero recusado 3 vezes (regra da primeira versao)', (select (position('r.transmission_started_at is not null) < 3;' in p.prosrc) > 0)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.proname = 'reserve_nfce_document'), 'false'),
    (35, 'transition_nfce_document aceita so sealed_payload em nota ja cancelada', (select (position('elsif current_row.status = ''cancelled'' then' in p.prosrc) > 0 and position('when current_row.status = ''cancelled'' then current_row.cancelled_at' in p.prosrc) > 0)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.proname = 'transition_nfce_document'), 'true'),
    (36, 'linhas em nfce_numbering / nfce_documents / nfce_document_events (o 05 nao escreve linha)', (select (select count(*) from gestao.nfce_numbering)::text || ' / ' || (select count(*) from gestao.nfce_documents)::text || ' / ' || (select count(*) from gestao.nfce_document_events)::text), '(igual ao que havia antes de aplicar)'),
    (37, 'series com decisao de pessoa gravada (numero pulado ou tentativa liberada)', (select count(*)::text from gestao.nfce_numbering n where coalesce(to_jsonb(n)->'retired_numbers', '[]'::jsonb) <> '[]'::jsonb or coalesce(to_jsonb(n)->'retry_grants', '{}'::jsonb) <> '{}'::jsonb), '(0 logo depois de aplicar)'),
    (38, 'series que param com NFCE_NUMBER_REVIEW na proxima emissao, como ambiente/serie/numero', (select coalesce(string_agg(x.environment || '/' || x.series::text || '/' || x.number::text, ' ' order by x.environment, x.series, x.number), '') from proximo_reaproveitado x where (select count(*) from gestao.nfce_documents r where r.property_id = x.property_id and r.environment = x.environment and r.series = x.series and r.number = x.number and r.number_released_at is not null and r.transmission_started_at is not null and r.rejection_code is distinct from 'NOT_SENT') >= 3 + x.concedidas), '(vazio = nenhuma; cada item pede decisao de pessoa em Fiscal > Situacao)')
)
select ordem, item, obtido, esperado,
       case when esperado like '(%' then null else coalesce(obtido = esperado, false) end as ok   -- null = so registrar
from conferencias
order by ordem;
rollback;
