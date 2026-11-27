-- 99-gestao-rollback.sql
-- Area Gestao: DESFAZ o 01 e o 02 (apaga o schema "gestao" inteiro). Rodar em UMA transacao.
-- ARQUIVO GERADO por migracao/tools/gerar-baseline.mjs. Nao editar a mao.
-- ATENCAO: depois da carga de dados este arquivo apagaria os dados da area. Por isso a guarda abaixo recusa quando
-- alguma tabela de gestao tem linhas; so passa com  set local gestao.rollback_com_dados = 'sim';  na mesma transacao,
-- decisao que exige autorizacao escrita. Antes de rodar: tirar gestao de "Exposed schemas" da Data API, se ja estiver la.
-- Passo 1: lista o que existe FORA de gestao e depende de algo de gestao. Tem de voltar vazio.
-- Passo 2: guarda. Aborta se o passo 1 nao for vazio ou se houver dados.
-- Passo 3: o unico comando destrutivo. Cita o schema por extenso e so alcanca gestao.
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
  )
select pg_describe_object(d.classid, d.objid, d.objsubid) as dependente_de_fora,
       pg_describe_object(d.refclassid, d.refobjid, d.refobjsubid) as objeto_de_gestao,
       d.deptype as tipo
from pg_depend d
join obj alvo on alvo.classid = d.refclassid and alvo.objid = d.refobjid
left join obj dep on dep.classid = d.classid and dep.objid = d.objid
where alvo.nsp = 'gestao'::regnamespace
  and dep.nsp is distinct from 'gestao'::regnamespace
  and d.deptype <> 'i'
order by 1, 2;

do $guarda$
declare
  v_dependentes bigint;
  v_com_linhas text := '';
  v_tem boolean;
  v_tabela record;
begin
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
  )
  select count(*) into v_dependentes
  from pg_depend d
  join obj alvo on alvo.classid = d.refclassid and alvo.objid = d.refobjid
  left join obj dep on dep.classid = d.classid and dep.objid = d.objid
  where alvo.nsp = 'gestao'::regnamespace
    and dep.nsp is distinct from 'gestao'::regnamespace
    and d.deptype <> 'i';
  if v_dependentes > 0 then
    raise exception 'GESTAO_ROLLBACK_DEPENDENTES_DE_FORA: % objeto(s) fora de gestao dependem de gestao; nada foi apagado', v_dependentes;
  end if;
  for v_tabela in select c.relname from pg_class c where c.relnamespace = 'gestao'::regnamespace and c.relkind = 'r' order by c.relname loop
    execute format('select exists (select 1 from gestao.%I)', v_tabela.relname) into v_tem;
    if v_tem then v_com_linhas := v_com_linhas || ' ' || v_tabela.relname; end if;
  end loop;
  if v_com_linhas <> '' and coalesce(current_setting('gestao.rollback_com_dados', true), '') <> 'sim' then
    raise exception 'GESTAO_ROLLBACK_COM_DADOS: ha linhas em:%; nada foi apagado', v_com_linhas;
  end if;
end
$guarda$;

drop schema gestao cascade;
