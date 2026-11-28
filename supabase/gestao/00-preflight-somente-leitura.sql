-- 00-preflight-somente-leitura.sql
-- Area Gestao: conferencias ANTES de aplicar o 01 e o 02. So SELECT; nao muda nada.
-- ARQUIVO GERADO por migracao/tools/gerar-baseline.mjs. Nao editar a mao.
-- Primeira consulta: uma linha por conferencia, com o valor obtido e o esperado. Se alguma linha vier com ok = false, PARAR.
-- (ok = null quer dizer "so registrar".) Segunda consulta: a fotografia do que ja existe no banco (schemas public, auth e
-- storage), para comparar com a mesma fotografia tirada pelo 03 depois da aplicacao: tem de ser identica.
-- Num banco sem as tabelas do sistema hospedeiro (profiles, api_service_tokens) a segunda consulta falha: nesse caso
-- retirar so a linha da tabela que nao existe e registrar.
-- A linha 14 e a primeira a olhar: sem OWNER TO, o papel da sessao vira dono de tudo o que o 01 cria. Se nao for o
-- esperado, PARAR (o 01 tambem recusa). Nao corrigir com "set role" nem com "alter ... owner to" improvisado.
with conferencias(ordem, item, obtido, esperado) as (
  values
    (1, 'schema gestao ainda nao existe', (select count(*)::text from pg_namespace where nspname in ('gestao')), '0'),
    (2, 'nao existe papel chamado gestao', (select count(*)::text from pg_roles where rolname = 'gestao'), '0'),
    (3, 'versao principal do Postgres', (select (current_setting('server_version_num')::int / 10000)::text), '17'),
    (4, 'papeis service_role, anon e authenticated existem', (select count(*)::text from pg_roles where rolname in ('service_role','anon','authenticated')), '3'),
    (5, 'service_role ignora RLS (rolbypassrls)', (select coalesce(bool_and(rolbypassrls), false)::text from pg_roles where rolname = 'service_role'), 'true'),
    (6, 'authenticator sem configuracao pgrst.* por papel', (select count(*)::text from pg_db_role_setting s join pg_roles r on r.oid = s.setrole, unnest(s.setconfig) c where r.rolname = 'authenticator' and c like 'pgrst.%'), '0'),
    (7, 'nenhum privilegio padrao ligado ao schema gestao', (select count(*)::text from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace where n.nspname = 'gestao'), '0'),
    (8, 'este NAO e o banco do sistema de origem (public.ota_settlement_batches nao existe)', (select (to_regclass('public.ota_settlement_batches') is null)::text), 'true'),
    (9, 'este e um banco do sistema hospedeiro (public.profiles existe)', (select (to_regclass('public.profiles') is not null)::text), 'true'),
    (10, 'public.room_bills existe', (select (to_regclass('public.room_bills') is not null)::text), '(true em producao e no ensaio local)'),
    (11, 'a funcao auth.role() existe (5 funcoes de gestao a chamam)', (select (to_regprocedure('auth.role()') is not null)::text), 'true'),
    (12, 'nenhum privilegio padrao global (sem schema): valeria tambem para objetos criados em gestao', (select count(*)::text from pg_default_acl where defaclnamespace = 0), '0'),
    (13, 'gatilhos em auth.users', (select count(*)::text from pg_trigger where tgrelid = to_regclass('auth.users')), '(registrar; o 03 tem de mostrar o mesmo numero)'),
    (14, 'papel da sessao (current_user): vira dono de tudo o que o 01 cria', (select current_user::text), 'postgres'),
    (15, 'papel de login da sessao (session_user)', (select session_user::text), '(registrar)'),
    (16, 'fuso horario da sessao (TimeZone), igual ao do sistema de origem', (select current_setting('TimeZone')), 'UTC'),
    (17, 'codificacao do banco (server_encoding), igual a do sistema de origem', (select current_setting('server_encoding')), 'UTF8'),
    (18, 'collation e ctype do banco', (select datcollate || ' / ' || datctype from pg_database where datname = current_database()), '(registrar; no sistema de origem: en_US.UTF-8 / en_US.UTF-8)'),
    (19, 'fuso horario fixado por papel ou por banco (mudaria as contas de data das funcoes)', (select coalesce(string_agg(coalesce(r.rolname, '(todos)') || ':' || c, ', ' order by r.rolname, c), '') from pg_db_role_setting s left join pg_roles r on r.oid = s.setrole, unnest(s.setconfig) c where c ilike 'timezone=%'), ''),
    (20, 'gatilhos de evento existentes (a plataforma recarrega o cache da Data API a cada DDL confirmado)', (select coalesce(string_agg(evtname || ':' || evtevent || ':' || evtenabled::text, ', ' order by evtname), '') from pg_event_trigger), '(registrar; o 03 tem de mostrar o mesmo)')
)
select ordem, item, obtido, esperado,
       case when esperado like '(%' then null else obtido = esperado end as ok   -- null = so registrar
from conferencias
order by ordem;

-- Fotografia (Apendice I.3 do plano de migracao): gravar o resultado.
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
