-- 09-gestao-ficha-hospede-verificacao.sql
-- Area Gestao: conferencias DEPOIS de aplicar o 09-gestao-ficha-hospede.sql. SOMENTE LEITURA: transacao "read only"
-- terminada em rollback. So le catalogo e conta linhas (nenhum dado pessoal: o conteudo das fichas e cifrado).
-- Uma linha por conferencia. Se alguma vier com ok = false, PARAR e entender antes de publicar o codigo.
begin transaction read only;
with tabelas(nome) as (
  values ('guest_form_links'), ('guest_form_submissions'), ('guest_form_documents')
),
funcoes_escrita(nome, assinatura) as (
  values ('guest_form_link_set', 'gestao.guest_form_link_set(uuid,text,text,text,text,text,timestamp with time zone,integer,text)'),
    ('guest_form_touch', 'gestao.guest_form_touch(text)'),
    ('guest_form_submit', 'gestao.guest_form_submit(text,text,text,integer,text,text)'),
    ('guest_form_set_client', 'gestao.guest_form_set_client(uuid,uuid,uuid)'),
    ('guest_form_review', 'gestao.guest_form_review(uuid,uuid,boolean,text)')
),
funcoes_gatilho(nome) as (
  values ('forbid_guest_form_row_change'), ('guard_guest_form_submission')
),
privilegios_tabela(tabela, papel, privilegio) as (
  select c.relname::text, case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee)::text end, x.privilege_type
  from pg_class c cross join lateral aclexplode(c.relacl) x
  where c.relnamespace = 'gestao'::regnamespace and c.relname in (select nome from tabelas) and x.grantee <> c.relowner
),
quem_executa(nome, papeis) as (
  select p.proname::text, case when p.proacl is null then '(padrao: dono e PUBLIC)' else coalesce((select string_agg(case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee)::text end, ',' order by 1) from aclexplode(p.proacl) x where x.privilege_type = 'EXECUTE' and x.grantee <> p.proowner), '(so o dono)') end
  from pg_proc p where p.pronamespace = 'gestao'::regnamespace
    and p.proname in (select nome from funcoes_escrita union all select nome from funcoes_gatilho)
),
conferencias(ordem, item, obtido, esperado) as (
  values
    (1, 'transacao somente leitura', current_setting('transaction_read_only'), 'on'),
    (2, 'tabelas novas existem',
      (select count(*)::text from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'r' and c.relname in (select nome from tabelas)), '3'),
    (3, 'RLS ligado nas 3 tabelas',
      (select count(*)::text from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relname in (select nome from tabelas) and c.relrowsecurity), '3'),
    (4, 'nenhuma politica nas 3 tabelas',
      (select count(*)::text from pg_policy p join pg_class c on c.oid = p.polrelid where c.relnamespace = 'gestao'::regnamespace and c.relname in (select nome from tabelas)), '0'),
    (5, 'dono das 3 tabelas e postgres',
      (select count(*)::text from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relname in (select nome from tabelas) and pg_get_userbyid(c.relowner) = 'postgres'), '3'),
    (6, 'privilegios de tabela de quem nao e dono',
      (select coalesce(string_agg(tabela || ':' || papel || ':' || privilegio, ',' order by tabela collate "C", papel collate "C", privilegio collate "C"), '') from privilegios_tabela),
      'guest_form_documents:service_role:SELECT,guest_form_links:service_role:SELECT,guest_form_submissions:service_role:SELECT'),
    (7, 'funcoes de escrita existem com a assinatura certa',
      (select count(*)::text from funcoes_escrita f where to_regprocedure(f.assinatura) is not null), '5'),
    (8, 'funcoes novas: security definer e search_path fixo em gestao',
      (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace
        and p.proname in (select nome from funcoes_escrita union all select nome from funcoes_gatilho)
        and p.prosecdef and p.proconfig = array['search_path=gestao']), '7'),
    (9, 'EXECUTE das funcoes de escrita: so service_role',
      (select string_agg(nome || '=' || papeis, ';' order by nome collate "C") from quem_executa where nome in (select nome from funcoes_escrita)),
      'guest_form_link_set=service_role;guest_form_review=service_role;guest_form_set_client=service_role;guest_form_submit=service_role;guest_form_touch=service_role'),
    (10, 'funcoes de gatilho: ninguem alem do dono executa',
      (select string_agg(nome || '=' || papeis, ';' order by nome collate "C") from quem_executa where nome in (select nome from funcoes_gatilho)),
      'forbid_guest_form_row_change=(so o dono);guard_guest_form_submission=(so o dono)'),
    (11, 'gatilhos das tabelas novas',
      (select count(*)::text from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'gestao'::regnamespace and c.relname in (select nome from tabelas) and not t.tgisinternal), '3'),
    (12, 'links (so contar)', (select count(*)::text from gestao.guest_form_links), null),
    (13, 'fichas (so contar)', (select count(*)::text from gestao.guest_form_submissions), null)
)
select ordem, item, obtido, esperado, case when esperado is null then null else obtido = esperado end as ok
from conferencias order by ordem;
rollback;
