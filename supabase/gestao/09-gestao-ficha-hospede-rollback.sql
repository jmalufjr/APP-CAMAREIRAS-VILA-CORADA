-- 09-gestao-ficha-hospede-rollback.sql
-- Area Gestao: DESFAZ o 09-gestao-ficha-hospede.sql. ARQUIVO ESCRITO A MAO.
-- Apaga so o que o 09 criou: as 3 tabelas da ficha do hospede e as 7 funcoes. Nao toca em clients nem em nenhuma
-- outra tabela de gestao, nem em public, auth ou storage.
-- SO SERVE ANTES DE CHEGAR FICHA: a guarda aborta (GESTAO_09_ROLLBACK_COM_DADOS) se houver ficha enviada. Links sem
-- ficha podem ser apagados (sao so convites). Depois disso, desfazer e apagar dado pessoal: decisao de pessoa, nao
-- este arquivo. Antes: publicar o codigo que nao depende do 09 (o codigo atual ja funciona sem ele).
-- COMO APLICAR: o arquivo ja abre e fecha a propria transacao (begin; ... commit;). Aplicar o conteudo que esta no git.
begin;
set local client_encoding = 'UTF8';
set local search_path = '';
set local lock_timeout = '10s';
set local gestao.transacao_do_09_rollback = 'aberta';

do $guarda$
begin
  if to_regclass('public.ota_settlement_batches') is not null or to_regclass('public.profiles') is null then
    raise exception 'GESTAO_BANCO_ERRADO (09 rollback): este nao e um banco do sistema hospedeiro; nada foi feito';
  end if;
  if coalesce(current_setting('gestao.transacao_do_09_rollback', true), '') <> 'aberta' then
    raise exception 'GESTAO_09_ROLLBACK_FORA_DE_TRANSACAO: aplicar o arquivo inteiro, com o begin e o commit dele; nada foi feito';
  end if;
  if current_user <> 'postgres' then
    raise exception 'GESTAO_09_ROLLBACK_PAPEL_ERRADO: a sessao esta como %; nada foi feito', current_user;
  end if;
  if to_regclass('gestao.guest_form_links') is null or to_regclass('gestao.guest_form_submissions') is null
    or to_regclass('gestao.guest_form_documents') is null then
    raise exception 'GESTAO_09_ROLLBACK_SEM_09: o 09 nao esta aplicado (inteiro) neste banco; nada foi feito';
  end if;
  if exists (select 1 from gestao.guest_form_submissions) or exists (select 1 from gestao.guest_form_documents) then
    raise exception 'GESTAO_09_ROLLBACK_COM_DADOS: ja chegou ficha de hospede; nada foi apagado';
  end if;
end
$guarda$;

drop table gestao.guest_form_documents;
drop table gestao.guest_form_submissions;
drop table gestao.guest_form_links;
drop function gestao.guest_form_link_set(uuid, text, text, text, text, text, timestamp with time zone, integer, text);
drop function gestao.guest_form_touch(text);
drop function gestao.guest_form_submit(text, text, text, integer, text, text);
drop function gestao.guest_form_set_client(uuid, uuid, uuid);
drop function gestao.guest_form_review(uuid, uuid, boolean, text);
drop function gestao.guard_guest_form_submission();
drop function gestao.forbid_guest_form_row_change();

commit;
