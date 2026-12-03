-- 06-gestao-consumo-produtos-verificacao.sql
-- Area Gestao: conferencias DEPOIS do 06-gestao-consumo-produtos.sql. SOMENTE LEITURA (transacao read only, termina em
-- rollback). Uma linha por conferencia; se alguma vier com ok = false, PARAR antes de publicar o codigo.
begin transaction read only;
with f as (
  select p.* from pg_proc p where p.oid = to_regprocedure('gestao.save_manual_consumption(uuid,uuid,integer,uuid,jsonb,text,boolean)')
),
quem as (
  select string_agg(r, ',' order by r collate "C") as papeis from (
    select case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee)::text end as r
    from f, aclexplode(f.proacl) x where x.privilege_type = 'EXECUTE') q
)
select * from (values
  (1, 'funcao existe', (select count(*)::text from f), '1'),
  (2, 'security definer', (select prosecdef::text from f), 'true'),
  (3, 'dono postgres', (select pg_get_userbyid(proowner)::text from f), 'postgres'),
  (4, 'search_path gestao', (select array_to_string(proconfig, ',') from f), 'search_path=gestao'),
  (5, 'grava produtos (local_items)', (select (position('local_items' in prosrc) > 0)::text from f), 'true'),
  (6, 'trava nota viva', (select (position('CONSUMPTION_NOTE_LIVE' in prosrc) > 0)::text from f), 'true'),
  (7, 'quem executa', (select papeis from quem), 'postgres,service_role'),
  (8, 'anon/authenticated sem USAGE no schema', (has_schema_privilege('anon', 'gestao', 'USAGE') or has_schema_privilege('authenticated', 'gestao', 'USAGE'))::text, 'false')
) as t(ordem, item, obtido, esperado), lateral (select obtido = esperado as ok) o
order by ordem;
rollback;
