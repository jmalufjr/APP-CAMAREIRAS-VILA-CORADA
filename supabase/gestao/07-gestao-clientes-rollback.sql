-- 07-gestao-clientes-rollback.sql
-- Area Gestao: DESFAZ o 07-gestao-clientes.sql (cadastro de clientes). ARQUIVO ESCRITO A MAO.
-- Apaga so o que o 07 criou: as 4 tabelas (clients, client_history, client_reservations, client_notes), a sequence do
-- historico e as 6 funcoes. Nao toca em nenhuma outra tabela de gestao (as notas fiscais continuam como estao: o
-- vinculo com o cliente fica so em client_notes) nem em public, auth ou storage.
--
-- SO SERVE ANTES DE HAVER DADO: a guarda aborta (GESTAO_07_ROLLBACK_COM_DADOS) se qualquer uma das 4 tabelas tiver
-- linha. Depois que a area comecar a cadastrar clientes, desfazer e apagar dado pessoal e historico: isso pede uma
-- decisao de pessoa e outro procedimento, nunca este arquivo.
-- Antes: publicar o codigo que nao depende do 07 (o codigo atual ja funciona sem ele: mostra "aguardando
-- atualizacao do banco"). Depois: rodar 07-gestao-clientes-verificacao.sql, que deve mostrar ok = false nas linhas
-- das tabelas e funcoes (elas nao existem mais).
--
-- COMO APLICAR: o arquivo ja abre e fecha a propria transacao (begin; ... commit;). Aplicar o conteudo que esta no git.
begin;
set local client_encoding = 'UTF8';
set local search_path = '';
set local lock_timeout = '10s';
set local gestao.transacao_do_07_rollback = 'aberta';

do $guarda$
declare
  v_linhas bigint := 0;
begin
  if to_regclass('public.ota_settlement_batches') is not null or to_regclass('public.profiles') is null then
    raise exception 'GESTAO_BANCO_ERRADO (07 rollback): este nao e um banco do sistema hospedeiro; nada foi feito';
  end if;
  if coalesce(current_setting('gestao.transacao_do_07_rollback', true), '') <> 'aberta' then
    raise exception 'GESTAO_07_ROLLBACK_FORA_DE_TRANSACAO: aplicar o arquivo inteiro, com o begin e o commit dele; nada foi feito';
  end if;
  if current_user <> 'postgres' then
    raise exception 'GESTAO_07_ROLLBACK_PAPEL_ERRADO: a sessao esta como %, e o dono do schema tem de ser postgres; nada foi feito', current_user;
  end if;
  if to_regclass('gestao.clients') is null or to_regclass('gestao.client_history') is null
    or to_regclass('gestao.client_reservations') is null or to_regclass('gestao.client_notes') is null then
    raise exception 'GESTAO_07_ROLLBACK_SEM_07: o 07 nao esta aplicado (inteiro) neste banco; nada foi feito';
  end if;
  -- nada de fora das 4 tabelas pode depender delas (chave estrangeira ou visao)
  if exists (select 1 from pg_constraint k join pg_class c on c.oid = k.conrelid
      where k.contype = 'f' and k.confrelid in (to_regclass('gestao.clients'), to_regclass('gestao.client_history'),
        to_regclass('gestao.client_reservations'), to_regclass('gestao.client_notes'))
        and c.relname not in ('clients', 'client_history', 'client_reservations', 'client_notes'))
    or exists (select 1 from pg_depend d join pg_rewrite r on r.oid = d.objid
      where d.refobjid in (to_regclass('gestao.clients'), to_regclass('gestao.client_history'),
        to_regclass('gestao.client_reservations'), to_regclass('gestao.client_notes'))) then
    raise exception 'GESTAO_07_ROLLBACK_DEPENDENTES: algo fora do 07 depende das tabelas de clientes; nada foi feito';
  end if;
  select (select count(*) from gestao.clients) + (select count(*) from gestao.client_history)
    + (select count(*) from gestao.client_reservations) + (select count(*) from gestao.client_notes) into v_linhas;
  if v_linhas > 0 then
    raise exception 'GESTAO_07_ROLLBACK_COM_DADOS: as tabelas de clientes tem % linha(s); este arquivo nao apaga dado. Nada foi feito', v_linhas;
  end if;
end
$guarda$;

-- sem "cascade": se algo inesperado depender destes objetos, o drop falha e a transacao inteira e desfeita
drop table gestao.client_notes;
drop table gestao.client_reservations;
drop table gestao.client_history;
drop table gestao.clients;
drop function gestao.save_client(uuid, uuid, integer, text, text, text, text, text, text, text);
drop function gestao.sync_stays_clients(uuid, jsonb, jsonb, text);
drop function gestao.link_client_note(uuid, uuid, text, uuid, text, text, text);
drop function gestao.guard_client();
drop function gestao.record_client_history();
drop function gestao.forbid_client_row_change();

commit;
