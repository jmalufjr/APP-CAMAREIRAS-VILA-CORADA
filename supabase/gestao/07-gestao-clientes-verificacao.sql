-- 07-gestao-clientes-verificacao.sql
-- Area Gestao: conferencias DEPOIS de aplicar o 07-gestao-clientes.sql. SOMENTE LEITURA: a transacao e aberta como
-- "read only" e termina em rollback; nenhum comando aqui consegue escrever. So le catalogo (e conta linhas, sem
-- mostrar nenhum dado pessoal).
-- Uma linha por conferencia. Se alguma linha vier com ok = false, PARAR e entender antes de publicar o codigo.
-- (ok = null quer dizer "so registrar".)
-- Rodada ANTES do 07, ela mostra ok = false nas linhas das tabelas e funcoes: serve para saber se o banco precisa dele.
begin transaction read only;
with tabelas(nome) as (
  values ('clients'), ('client_history'), ('client_reservations'), ('client_notes')
),
funcoes_escrita(nome, assinatura) as (
  values ('save_client', 'gestao.save_client(uuid,uuid,integer,text,text,text,text,text,text,text)'),
    ('sync_stays_clients', 'gestao.sync_stays_clients(uuid,jsonb,jsonb,text)'),
    ('link_client_note', 'gestao.link_client_note(uuid,uuid,text,uuid,text,text,text)')
),
funcoes_gatilho(nome) as (
  values ('forbid_client_row_change'), ('guard_client'), ('record_client_history')
),
-- privilegios de tabela de quem nao e dono, pelo que esta gravado na tabela (grantee 0 = PUBLIC)
privilegios_tabela(tabela, papel, privilegio) as (
  select c.relname::text, case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee)::text end, x.privilege_type
  from pg_class c cross join lateral aclexplode(c.relacl) x
  where c.relnamespace = 'gestao'::regnamespace and c.relname in (select nome from tabelas) and x.grantee <> c.relowner
),
-- quem tem EXECUTE em cada funcao nova, alem do dono (grantee 0 = PUBLIC); acl nula = padrao (dono e PUBLIC)
quem_executa(nome, papeis) as (
  select p.proname::text, case when p.proacl is null then '(padrao: dono e PUBLIC)' else coalesce((select string_agg(case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee)::text end, ',' order by case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee)::text end collate "C") from aclexplode(p.proacl) x where x.privilege_type = 'EXECUTE' and x.grantee <> p.proowner), '(so o dono)') end
  from pg_proc p where p.pronamespace = 'gestao'::regnamespace
    and p.proname in (select nome from funcoes_escrita union all select nome from funcoes_gatilho)
),
conferencias(ordem, item, obtido, esperado) as (
  values
    (1, 'transacao somente leitura', current_setting('transaction_read_only'), 'on'),
    (2, 'papel da sessao (so registrar)', current_user::text, null),
    (3, 'tabelas novas existem',
      (select count(*)::text from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'r' and c.relname in (select nome from tabelas)), '4'),
    (4, 'RLS ligado nas 4 tabelas',
      (select count(*)::text from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relname in (select nome from tabelas) and c.relrowsecurity), '4'),
    (5, 'nenhuma politica nas 4 tabelas',
      (select count(*)::text from pg_policy p join pg_class c on c.oid = p.polrelid where c.relnamespace = 'gestao'::regnamespace and c.relname in (select nome from tabelas)), '0'),
    (6, 'dono das 4 tabelas e postgres',
      (select count(*)::text from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relname in (select nome from tabelas) and pg_get_userbyid(c.relowner) = 'postgres'), '4'),
    (7, 'privilegios de tabela de quem nao e dono',
      (select coalesce(string_agg(tabela || ':' || papel || ':' || privilegio, ',' order by tabela collate "C", papel collate "C", privilegio collate "C"), '') from privilegios_tabela),
      'client_history:service_role:SELECT,client_notes:service_role:SELECT,client_reservations:service_role:SELECT,clients:service_role:SELECT'),
    (8, 'nada para PUBLIC, anon e authenticated nas tabelas',
      (select count(*)::text from privilegios_tabela where papel in ('PUBLIC', 'anon', 'authenticated')), '0'),
    (9, 'sequence do historico sem privilegio para ninguem alem do dono',
      (select count(*)::text from pg_class c cross join lateral aclexplode(c.relacl) x where c.oid = to_regclass('gestao.client_history_id_seq') and x.grantee <> c.relowner), '0'),
    (10, 'funcoes de escrita existem com a assinatura certa',
      (select count(*)::text from funcoes_escrita f where to_regprocedure(f.assinatura) is not null), '3'),
    (11, 'funcoes novas: security definer e search_path fixo em gestao',
      (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace
        and p.proname in (select nome from funcoes_escrita union all select nome from funcoes_gatilho)
        and p.prosecdef and p.proconfig = array['search_path=gestao']), '6'),
    (12, 'dono das funcoes novas e postgres',
      (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace
        and p.proname in (select nome from funcoes_escrita union all select nome from funcoes_gatilho) and pg_get_userbyid(p.proowner) = 'postgres'), '6'),
    (13, 'EXECUTE das funcoes de escrita: so service_role',
      (select string_agg(nome || '=' || papeis, ';' order by nome collate "C") from quem_executa where nome in (select nome from funcoes_escrita)),
      'link_client_note=service_role;save_client=service_role;sync_stays_clients=service_role'),
    (14, 'funcoes de gatilho: ninguem alem do dono executa direto',
      (select string_agg(nome || '=' || papeis, ';' order by nome collate "C") from quem_executa where nome in (select nome from funcoes_gatilho)),
      'forbid_client_row_change=(so o dono);guard_client=(so o dono);record_client_history=(so o dono)'),
    (15, 'gatilhos das tabelas novas',
      (select string_agg(t.tgname::text, ',' order by t.tgname::text collate "C") from pg_trigger t join pg_class c on c.oid = t.tgrelid
        where c.relnamespace = 'gestao'::regnamespace and c.relname in (select nome from tabelas) and not t.tgisinternal),
      'client_history_immutable,client_notes_immutable,clients_guard,clients_history_trigger,clients_no_delete'),
    (16, 'indices unicos de documento e chave da Stays',
      (select string_agg(i.relname::text, ',' order by i.relname::text collate "C") from pg_index x join pg_class i on i.oid = x.indexrelid
        where x.indrelid = to_regclass('gestao.clients') and x.indisunique and not x.indisprimary and i.relname <> 'clients_id_property_id_key'),
      'clients_cnpj_key,clients_cpf_key,clients_passport_key,clients_stays_key_key'),
    (17, 'nenhuma chave estrangeira das tabelas novas aponta para as tabelas de notas fiscais',
      (select count(*)::text from pg_constraint k join pg_class c on c.oid = k.conrelid
        where k.contype = 'f' and c.relnamespace = 'gestao'::regnamespace and c.relname in (select nome from tabelas)
          and k.confrelid in (to_regclass('gestao.reservation_invoices'), to_regclass('gestao.nfce_documents'))), '0'),
    (18, 'schema gestao sem USAGE para anon e authenticated',
      (select count(*)::text from pg_namespace n cross join lateral aclexplode(n.nspacl) x
        where n.nspname = 'gestao' and (x.grantee = 0 or pg_get_userbyid(x.grantee) in ('anon', 'authenticated'))), '0'),
    (19, 'nenhuma funcao de gestao com CR (fim de linha do Windows)',
      (select count(*)::text from pg_proc p where p.pronamespace = 'gestao'::regnamespace and position(chr(13) in p.prosrc) > 0), '0'),
    (20, 'clientes cadastrados (so registrar)',
      case when to_regclass('gestao.clients') is null then 'tabela ausente' else (xpath('/row/n/text()', query_to_xml('select count(*) as n from gestao.clients', false, true, '')))[1]::text end, null),
    (21, 'notas vinculadas (so registrar)',
      case when to_regclass('gestao.client_notes') is null then 'tabela ausente' else (xpath('/row/n/text()', query_to_xml('select count(*) as n from gestao.client_notes', false, true, '')))[1]::text end, null)
)
select ordem, item, obtido, esperado,
  case when esperado is null then null else obtido is not distinct from esperado end as ok
from conferencias order by ordem;
rollback;
