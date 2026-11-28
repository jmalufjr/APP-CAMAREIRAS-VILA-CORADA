-- 03-gestao-verificacao.sql
-- Area Gestao: conferencias DEPOIS de aplicar o 01 e o 02. So SELECT; nao muda nada.
-- ARQUIVO GERADO por migracao/tools/gerar-baseline.mjs. Nao editar a mao.
-- Primeira consulta: uma linha por conferencia. Se alguma linha vier com ok = false, PARAR e desfazer com o 99.
-- (ok = null quer dizer "so registrar".) Segunda consulta: a mesma fotografia do 00; tem de sair identica a de antes.
-- As linhas 1 a 20 sao o Apendice I.5 do plano de migracao; as demais sao conferencias a mais.
-- As linhas 31 e 32 (dono) sao as primeiras a olhar: tudo em gestao tem de pertencer ao mesmo papel do sistema de origem.
with obj(classid, objid, nsp) as (
    select 'pg_class'::regclass::oid, c.oid, c.relnamespace from pg_class c
    union all select 'pg_proc'::regclass::oid, p.oid, p.pronamespace from pg_proc p
    union all select 'pg_type'::regclass::oid, t.oid, t.typnamespace from pg_type t
    union all select 'pg_constraint'::regclass::oid, k.oid, k.connamespace from pg_constraint k
    union all select 'pg_operator'::regclass::oid, o.oid, o.oprnamespace from pg_operator o
    union all select 'pg_collation'::regclass::oid, l.oid, l.collnamespace from pg_collation l
    union all select 'pg_opclass'::regclass::oid, oc.oid, oc.opcnamespace from pg_opclass oc
    union all select 'pg_statistic_ext'::regclass::oid, se.oid, se.stxnamespace from pg_statistic_ext se
    union all select 'pg_trigger'::regclass::oid, g.oid, c.relnamespace from pg_trigger g join pg_class c on c.oid = g.tgrelid
    union all select 'pg_attrdef'::regclass::oid, d.oid, c.relnamespace from pg_attrdef d join pg_class c on c.oid = d.adrelid
    union all select 'pg_rewrite'::regclass::oid, r.oid, c.relnamespace from pg_rewrite r join pg_class c on c.oid = r.ev_class
    union all select 'pg_policy'::regclass::oid, y.oid, c.relnamespace from pg_policy y join pg_class c on c.oid = y.polrelid
    union all select 'pg_namespace'::regclass::oid, n.oid, n.oid from pg_namespace n
  ),
conferencias(ordem, item, obtido, esperado) as (
  values
    (1, 'tabelas em gestao', (select count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'gestao' and c.relkind = 'r'), '38'),
    (2, 'tabelas de gestao com RLS ligado', (select count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'gestao' and c.relkind = 'r' and c.relrowsecurity), '38'),
    (3, 'enums em gestao', (select count(*)::text from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'gestao' and t.typtype = 'e'), '4'),
    (4, 'funcoes em gestao', (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gestao'), '48'),
    (5, 'funcoes security definer em gestao', (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gestao' and p.prosecdef), '41'),
    (6, 'gatilhos nao internos em tabelas de gestao', (select count(*)::text from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'gestao' and not g.tgisinternal), '19'),
    (7, 'sequences em gestao', (select count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'gestao' and c.relkind = 'S'), '4'),
    (8, 'chaves estrangeiras em gestao', (select count(*)::text from pg_constraint k join pg_namespace n on n.oid = k.connamespace where n.nspname = 'gestao' and k.contype = 'f'), '55'),
    (9, 'politicas em gestao', (select count(*)::text from pg_policies where schemaname = 'gestao'), '0'),
    (10, 'anon tem USAGE em gestao', (select has_schema_privilege('anon', 'gestao', 'USAGE')::text), 'false'),
    (11, 'authenticated tem USAGE em gestao', (select has_schema_privilege('authenticated', 'gestao', 'USAGE')::text), 'false'),
    (12, 'service_role tem USAGE em gestao', (select has_schema_privilege('service_role', 'gestao', 'USAGE')::text), 'true'),
    (13, 'tabelas de gestao com algum privilegio para anon, authenticated ou PUBLIC', (select count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'gestao' and c.relkind = 'r' and (has_table_privilege('anon', c.oid, 'DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE') or has_table_privilege('authenticated', c.oid, 'DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE') or exists (select 1 from aclexplode(c.relacl) x where x.grantee = 0))), '0'),
    (14, 'funcoes de gestao que anon ou authenticated podem executar', (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gestao' and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))), '0'),
    (15, 'funcoes cujo search_path fixo nao e gestao nem vazio', (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gestao' and not coalesce(p.proconfig && array['search_path=gestao', 'search_path=""'], false)), '1'),
    (16, 'qual e essa funcao', (select coalesce(string_agg(p.proname, ',' order by p.proname), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gestao' and not coalesce(p.proconfig && array['search_path=gestao', 'search_path=""'], false)), 'prevent_financial_physical_delete'),
    (17, 'funcoes de gestao com public na configuracao', (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gestao' and array_to_string(p.proconfig, ',') ~ '\mpublic\M'), '0'),
    (18, 'chaves estrangeiras de gestao apontando para fora de gestao', (select count(*)::text from pg_constraint k join pg_namespace n on n.oid = k.connamespace join pg_class r on r.oid = k.confrelid where n.nspname = 'gestao' and k.contype = 'f' and r.relnamespace <> n.oid), '0'),
    (19, 'dependencias de objetos de gestao para objetos de public, auth ou storage', (select count(*)::text from pg_depend d join obj dep on dep.classid = d.classid and dep.objid = d.objid join obj alvo on alvo.classid = d.refclassid and alvo.objid = d.refobjid join pg_namespace na on na.oid = alvo.nsp where dep.nsp = 'gestao'::regnamespace and na.nspname in ('public','auth','storage')), '0'),
    (20, 'gatilhos em auth.users', (select count(*)::text from pg_trigger where tgrelid = to_regclass('auth.users')), '(igual ao numero registrado pelo 00)'),
    (21, 'funcoes de gestao que PUBLIC pode executar', (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gestao' and has_function_privilege('public', p.oid, 'EXECUTE')), '0'),
    (22, 'funcoes de gestao que o service_role pode executar', (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gestao' and has_function_privilege('service_role', p.oid, 'EXECUTE')), '41'),
    (23, 'tabelas de gestao que o service_role pode ler', (select count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'gestao' and c.relkind = 'r' and has_table_privilege('service_role', c.oid, 'SELECT')), '38'),
    (24, 'colunas de gestao com algum privilegio para anon, authenticated ou PUBLIC', (select count(*)::text from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'gestao' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and (has_column_privilege('anon', c.oid, a.attnum, 'INSERT, REFERENCES, SELECT, UPDATE') or has_column_privilege('authenticated', c.oid, a.attnum, 'INSERT, REFERENCES, SELECT, UPDATE') or exists (select 1 from aclexplode(a.attacl) x where x.grantee = 0))), '0'),
    (25, 'sequences de gestao que anon ou authenticated podem usar', (select count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'gestao' and c.relkind = 'S' and (has_sequence_privilege('anon', c.oid, 'USAGE') or has_sequence_privilege('authenticated', c.oid, 'USAGE') or has_sequence_privilege('anon', c.oid, 'SELECT') or has_sequence_privilege('authenticated', c.oid, 'SELECT'))), '0'),
    (26, 'privilegios padrao ligados ao schema gestao', (select count(*)::text from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace where n.nspname = 'gestao'), '0'),
    (27, 'indices em gestao', (select count(*)::text from pg_indexes where schemaname = 'gestao'), '107'),
    (28, 'constraints (PK, UNIQUE, CHECK, FK) em gestao', (select count(*)::text from pg_constraint k join pg_namespace n on n.oid = k.connamespace where n.nspname = 'gestao' and k.contype in ('p','u','c','f','x') and k.conrelid <> 0), '307'),
    (29, 'md5 dos corpos das funcoes (prova de que o 01 foi aplicado byte a byte)', (select md5(string_agg(md5(p.prosrc), '' order by p.proname)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gestao'), 'ebd60fc0de566b95cb304f4615cbdd24'),
    (30, 'funcoes com CR (fim de linha do Windows) no corpo', (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gestao' and position(chr(13) in p.prosrc) > 0), '0'),
    (31, 'dono do schema gestao', (select pg_get_userbyid(n.nspowner)::text from pg_namespace n where n.nspname = 'gestao'), 'postgres'),
    (32, 'tabelas, indices, sequences, funcoes e tipos de gestao com dono diferente de postgres', (select ((select count(*) from pg_class c where c.relnamespace = 'gestao'::regnamespace and pg_get_userbyid(c.relowner) <> 'postgres') + (select count(*) from pg_proc p where p.pronamespace = 'gestao'::regnamespace and pg_get_userbyid(p.proowner) <> 'postgres') + (select count(*) from pg_type t where t.typnamespace = 'gestao'::regnamespace and pg_get_userbyid(t.typowner) <> 'postgres'))::text), '0'),
    (33, 'md5 da matriz de privilegios do service_role (tabela, coluna, sequence e funcao), calculado dos GRANT do 02', (select md5(string_agg(l, '|' order by l collate "C")) from (select 't:' || c.relname || ':' || coalesce((select string_agg(p, ',' order by p collate "C") from unnest(array['DELETE','INSERT','MAINTAIN','REFERENCES','SELECT','TRIGGER','TRUNCATE','UPDATE']) p where has_table_privilege('service_role', c.oid, p)), '') as l from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'r' union all select 'c:' || c.relname || '.' || a.attname || ':' || string_agg(p, ',' order by p collate "C") from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped cross join unnest(array['INSERT','REFERENCES','SELECT','UPDATE']) p where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'r' and has_column_privilege('service_role', c.oid, a.attnum, p) and not has_table_privilege('service_role', c.oid, p) group by c.relname, a.attname union all select 's:' || c.relname || ':' || coalesce((select string_agg(p, ',' order by p collate "C") from unnest(array['SELECT','UPDATE','USAGE']) p where has_sequence_privilege('service_role', c.oid, p)), '') from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'S' union all select 'f:' || p.proname || ':' || case when has_function_privilege('service_role', p.oid, 'EXECUTE') then 'EXECUTE' else '' end from pg_proc p where p.pronamespace = 'gestao'::regnamespace) x), '7e0ee44169783c3b76d4725af87c4a18'),
    (34, 'enums de gestao com privilegio proprio (ficam com o USAGE padrao, como na origem; sem USAGE no schema ninguem os alcanca)', (select count(*)::text from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'gestao' and t.typtype = 'e' and t.typacl is not null), '0'),
    (35, 'md5 dos comentarios de tabela e de coluna (prova de que os acentos entraram certos)', (select md5(string_agg(d.description, '|' order by c.relname collate "C", d.objsubid)) from pg_description d join pg_class c on c.oid = d.objoid and d.classoid = 'pg_class'::regclass where c.relnamespace = 'gestao'::regnamespace), '07b3675f8c9f13cfd1c6a8734f25ad84'),
    (36, 'md5 dos defaults de texto com acento', (select md5(string_agg(pg_get_expr(d.adbin, d.adrelid), '|' order by c.relname collate "C", d.adnum)) from pg_attrdef d join pg_class c on c.oid = d.adrelid where c.relnamespace = 'gestao'::regnamespace and pg_get_expr(d.adbin, d.adrelid) ~ '[^\x01-\x7F]'), '94e7be4c68b709c2b40a34348ab361aa'),
    (37, 'gatilhos de evento existentes', (select coalesce(string_agg(evtname || ':' || evtevent || ':' || evtenabled::text, ', ' order by evtname), '') from pg_event_trigger), '(igual ao registrado pelo 00)'),
    (38, 'linhas somadas de todas as tabelas de gestao', (select coalesce(sum((xpath('/row/n/text()', query_to_xml(format('select count(*) as n from gestao.%I', c.relname), false, true, '')))[1]::text::bigint), 0)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'gestao' and c.relkind = 'r'), '(0 antes da carga de dados)')
)
select ordem, item, obtido, esperado,
       case when esperado like '(%' then null else obtido = esperado end as ok   -- null = so registrar
from conferencias
order by ordem;

-- Fotografia (Apendice I.3 do plano de migracao): tem de sair identica a do 00.
select jsonb_build_object(
  'schemas', (select jsonb_agg(nspname order by nspname) from pg_namespace
              where nspname !~ '^pg_' and nspname not in ('information_schema','gestao','gestao_carga')),
  'tabelas', (select jsonb_object_agg(n, c) from (select n.nspname n, count(*) c from pg_class k join pg_namespace n on n.oid = k.relnamespace
              where k.relkind = 'r' and n.nspname in ('public','auth','storage') group by 1) x),
  'colunas_md5', (select md5(string_agg(table_schema||'.'||table_name||'.'||column_name||':'||data_type||':'||is_nullable||':'||coalesce(column_default,''), '|'
              order by table_schema, table_name, ordinal_position)) from information_schema.columns where table_schema in ('public','auth','storage')),
  'funcoes_public', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'),
  'funcoes_md5', (select md5(string_agg(md5(pg_get_functiondef(p.oid)), '' order by p.oid::regprocedure::text))
              from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind in ('f','p')),
  'policies', (select count(*) from pg_policies where schemaname in ('public','storage')),
  'policies_md5', (select md5(string_agg(schemaname||'.'||tablename||'.'||policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,''), '|'
              order by schemaname, tablename, policyname)) from pg_policies where schemaname in ('public','storage')),
  'triggers_md5', (select md5(string_agg(t.tgrelid::regclass::text||':'||t.tgname||':'||pg_get_triggerdef(t.oid), '|' order by t.tgrelid::regclass::text, t.tgname))
              from pg_trigger t join pg_class k on k.oid = t.tgrelid join pg_namespace n on n.oid = k.relnamespace
              where not t.tgisinternal and n.nspname not in ('gestao','gestao_carga')),
  'triggers_auth_users', (select count(*) from pg_trigger where tgrelid = 'auth.users'::regclass),
  'enums_md5', (select md5(string_agg(n.nspname||'.'||t.typname||':'||e.enumlabel, '|' order by n.nspname, t.typname, e.enumsortorder))
              from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'public'),
  'views', (select count(*) from pg_views where schemaname = 'public'),
  'grants_md5', (select md5(string_agg(table_schema||'.'||table_name||':'||grantee||':'||privilege_type, '|' order by table_schema, table_name, grantee, privilege_type))
              from information_schema.role_table_grants where table_schema = 'public'),
  'default_acl', (select count(*) from pg_default_acl),
  'authenticator_cfg', (select coalesce(jsonb_agg(c order by c), '[]'::jsonb) from pg_db_role_setting s join pg_roles r on r.oid = s.setrole, unnest(s.setconfig) c where r.rolname = 'authenticator'),
  'papeis', (select jsonb_agg(rolname order by rolname) from pg_roles where rolname !~ '^pg_'),
  'membros_md5', (select md5(string_agg(r.rolname||'>'||m.rolname, '|' order by r.rolname, m.rolname))
              from pg_auth_members am join pg_roles r on r.oid = am.roleid join pg_roles m on m.oid = am.member),
  'auth_users', (select count(*) from auth.users),
  'profiles', (select count(*) from public.profiles),
  'api_service_tokens', (select count(*) from public.api_service_tokens),
  'buckets', (select count(*) from storage.buckets),
  'migrations_registradas', (select count(*) from supabase_migrations.schema_migrations)
) as fotografia;
