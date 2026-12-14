-- 11-gestao-cortesia-hospedagem.sql
-- Area Gestao: CORTESIA 100% SEM NOTA DE HOSPEDAGEM. Reserva que foi cortesia total (nada a cobrar de hospedagem)
-- pode ser marcada como "Cortesia 100% (sem nota)": a nota de hospedagem (NFS-e) deixa de ser pendencia dela.
-- ARQUIVO ESCRITO A MAO (nao sai do gerador do baseline). Migration ADITIVA e IDEMPOTENTE: pode rodar de novo sem
-- efeito (create ... if not exists, create or replace, drop trigger if exists); roda num banco em que gestao JA TEM DADOS.
--
-- O que faz, sempre e so dentro do schema gestao:
--   * cria 1 tabela nova, com RLS ligado e NENHUMA politica:
--       reservation_invoice_waivers  uma linha por marcacao. Desfazer NAO apaga: preenche removed_at/removed_by
--                                    (historico completo de quem marcou, quem desfez e quando). So uma marcacao
--                                    ATIVA (removed_at vazio) por reserva, garantido por indice unico parcial;
--   * cria 2 funcoes de escrita (security definer, search_path fixo em gestao) e 1 funcao de gatilho;
--   * concede ao service_role so LEITURA na tabela e EXECUTE nas 2 funcoes; nada para PUBLIC, anon e authenticated.
-- Regras conferidas AQUI, dentro da mesma transacao que grava (alem do servidor da area):
--   * nao marca reserva com nota de hospedagem viva (gestao.reservation_invoices com status issued, submitting ou
--     unknown): LODGING_WAIVER_LIVE_INVOICE;
--   * nao marca duas vezes: LODGING_WAIVER_EXISTS; nao desfaz o que nao esta marcado: LODGING_WAIVER_NOT_FOUND.
--   O valor da nota (tem de ser exatamente R$ 0,00) vem da Stays e e conferido pelo servidor da area antes de chamar.
-- O que NAO faz: nao toca em public, auth nem storage; nao altera tabela, funcao, gatilho nem linha que ja exista
--   (reservation_invoices so e LIDA); nao apaga nada.
--
-- COMO APLICAR: o arquivo ja abre e fecha a propria transacao (begin; ... commit;). Aplicar o conteudo que esta no
-- git (fim de linha LF). O codigo da area funciona sem este arquivo: sem a tabela, nenhuma reserva aparece como
-- cortesia (a nota continua "Pendente", como antes) e marcar responde "aguardando atualizacao do banco".
-- Desfazer (so se nenhuma cortesia tiver sido marcada):
--   drop function gestao.lodging_waiver_set(uuid, text, text, text, text);
--   drop function gestao.lodging_waiver_remove(uuid, text, text);
--   drop table gestao.reservation_invoice_waivers;
--   drop function gestao.guard_reservation_invoice_waiver();
begin;
set local client_encoding = 'UTF8';
set local search_path = '';
set local lock_timeout = '10s';
set local gestao.transacao_do_11 = 'aberta';

do $guarda$
begin
  if to_regclass('public.ota_settlement_batches') is not null or to_regclass('public.profiles') is null then
    raise exception 'GESTAO_BANCO_ERRADO (11): este nao e um banco do sistema hospedeiro; nada foi feito';
  end if;
  if coalesce(current_setting('gestao.transacao_do_11', true), '') <> 'aberta' then
    raise exception 'GESTAO_11_FORA_DE_TRANSACAO: aplicar o arquivo inteiro, com o begin e o commit dele; nada foi criado';
  end if;
  if to_regnamespace('gestao') is null or to_regclass('gestao.properties') is null or to_regclass('gestao.reservation_invoices') is null then
    raise exception 'GESTAO_11_SEM_SCHEMA: o schema gestao e as notas de hospedagem nao estao aplicados neste banco; nada foi feito';
  end if;
  if current_user <> 'postgres' then
    raise exception 'GESTAO_11_PAPEL_ERRADO: a sessao esta como %, e o dono do schema tem de ser postgres; nada foi criado', current_user;
  end if;
end
$guarda$;


-- =====================================================================================================================
-- 1. Tabela
-- =====================================================================================================================

-- Uma linha por marcacao de cortesia. reason: so 'courtesy' por enquanto. note: observacao opcional de quem marcou.
-- removed_at/removed_by: preenchidos uma vez, ao desfazer; a linha fica como historico.
create table if not exists gestao.reservation_invoice_waivers (
  id uuid not null default gen_random_uuid(),
  property_id uuid not null,
  reservation_external_id text not null,
  reservation_reference text not null,
  reason text not null default 'courtesy',
  note text,
  created_by text not null,
  created_at timestamp with time zone not null default now(),
  removed_by text,
  removed_at timestamp with time zone,
  constraint reservation_invoice_waivers_pkey primary key (id),
  constraint reservation_invoice_waivers_property_id_fkey foreign key (property_id) references gestao.properties(id) on delete restrict,
  constraint reservation_invoice_waivers_external_id_check check (length(reservation_external_id) between 1 and 120),
  constraint reservation_invoice_waivers_reference_check check (reservation_reference ~ '^[A-Za-z0-9_-]{1,120}$'),
  constraint reservation_invoice_waivers_reason_check check (reason in ('courtesy')),
  constraint reservation_invoice_waivers_note_check check (note is null or length(note) between 1 and 300),
  constraint reservation_invoice_waivers_created_by_check check (length(created_by) between 1 and 120),
  constraint reservation_invoice_waivers_removal_check check ((removed_by is null) = (removed_at is null)
    and (removed_by is null or length(removed_by) between 1 and 120))
);
-- So uma marcacao ativa por reserva.
create unique index if not exists reservation_invoice_waivers_active_key
  on gestao.reservation_invoice_waivers using btree (property_id, reservation_external_id) where removed_at is null;
create index if not exists reservation_invoice_waivers_reference_idx
  on gestao.reservation_invoice_waivers using btree (property_id, reservation_reference);


-- =====================================================================================================================
-- 2. Gatilho: a linha nunca muda, salvo desfazer (removed_at/removed_by, uma vez); nunca e apagada
-- =====================================================================================================================

create or replace function gestao.guard_reservation_invoice_waiver() returns trigger
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'LODGING_WAIVER_IMMUTABLE';
  end if;
  if old.id <> new.id or old.property_id <> new.property_id or old.reservation_external_id <> new.reservation_external_id
    or old.reservation_reference <> new.reservation_reference or old.reason <> new.reason
    or old.note is distinct from new.note or old.created_by <> new.created_by or old.created_at <> new.created_at
    or old.removed_at is not null or new.removed_at is null then
    raise exception 'LODGING_WAIVER_IMMUTABLE';
  end if;
  return new;
end $$;

drop trigger if exists reservation_invoice_waivers_guard on gestao.reservation_invoice_waivers;
create trigger reservation_invoice_waivers_guard before update or delete on gestao.reservation_invoice_waivers
  for each row execute function gestao.guard_reservation_invoice_waiver();


-- =====================================================================================================================
-- 3. Funcoes de escrita (as unicas portas de escrita do service_role)
-- =====================================================================================================================

-- Marca a reserva como cortesia 100% sem nota. Devolve o id da marcacao.
create or replace function gestao.lodging_waiver_set(p_property uuid, p_external text, p_reference text, p_note text, p_actor text)
  returns uuid
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
declare
  v_id uuid;
begin
  if p_property is null or p_external is null or length(p_external) not between 1 and 120
    or p_reference is null or p_reference !~ '^[A-Za-z0-9_-]{1,120}$'
    or (p_note is not null and length(p_note) not between 1 and 300)
    or p_actor is null or length(p_actor) not between 1 and 120 then
    raise exception 'LODGING_WAIVER_INVALID';
  end if;
  -- A nota de hospedagem da reserva fica travada ate o fim da transacao: nao muda de situacao no meio da conferencia.
  perform 1 from gestao.reservation_invoices i
    where i.property_id = p_property and i.reservation_external_id = p_external for share;
  if exists (select 1 from gestao.reservation_invoices i
    where i.property_id = p_property and i.reservation_external_id = p_external and i.status in ('issued', 'submitting', 'unknown')) then
    raise exception 'LODGING_WAIVER_LIVE_INVOICE';
  end if;
  if exists (select 1 from gestao.reservation_invoice_waivers w
    where w.property_id = p_property and w.reservation_external_id = p_external and w.removed_at is null) then
    raise exception 'LODGING_WAIVER_EXISTS';
  end if;
  insert into gestao.reservation_invoice_waivers(property_id, reservation_external_id, reservation_reference, reason, note, created_by)
    values (p_property, p_external, p_reference, 'courtesy', p_note, p_actor)
    returning id into v_id;
  return v_id;
end $$;

-- Desfaz a marcacao ativa da reserva (pelo codigo curto da reserva). A linha fica, com quem desfez e quando.
create or replace function gestao.lodging_waiver_remove(p_property uuid, p_reference text, p_actor text)
  returns uuid
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
declare
  v_id uuid;
  v_count integer;
begin
  if p_property is null or p_reference is null or p_reference !~ '^[A-Za-z0-9_-]{1,120}$'
    or p_actor is null or length(p_actor) not between 1 and 120 then
    raise exception 'LODGING_WAIVER_INVALID';
  end if;
  select count(*) into v_count from gestao.reservation_invoice_waivers w
    where w.property_id = p_property and w.reservation_reference = p_reference and w.removed_at is null;
  if v_count = 0 then raise exception 'LODGING_WAIVER_NOT_FOUND'; end if;
  if v_count > 1 then raise exception 'LODGING_WAIVER_AMBIGUOUS'; end if;
  update gestao.reservation_invoice_waivers w set removed_at = now(), removed_by = p_actor
    where w.property_id = p_property and w.reservation_reference = p_reference and w.removed_at is null
    returning w.id into v_id;
  return v_id;
end $$;


-- =====================================================================================================================
-- 4. RLS e privilegios
-- =====================================================================================================================

alter table gestao.reservation_invoice_waivers enable row level security;

revoke all on table gestao.reservation_invoice_waivers from public, anon, authenticated, service_role;
revoke all on function gestao.guard_reservation_invoice_waiver() from public, anon, authenticated, service_role;
revoke all on function gestao.lodging_waiver_set(uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function gestao.lodging_waiver_remove(uuid, text, text) from public, anon, authenticated;

grant select on table gestao.reservation_invoice_waivers to service_role;
grant execute on function gestao.lodging_waiver_set(uuid, text, text, text, text) to service_role;
grant execute on function gestao.lodging_waiver_remove(uuid, text, text) to service_role;

comment on table gestao.reservation_invoice_waivers is 'Cortesia 100% sem nota de hospedagem: uma linha por marcacao; desfazer preenche removed_at/removed_by. So muda por funcao.';

do $guarda$
declare
  v_com_cr bigint;
begin
  select count(*) into v_com_cr from pg_proc p
    where p.pronamespace = 'gestao'::regnamespace and position(chr(13) in p.prosrc) > 0
      and p.proname in ('guard_reservation_invoice_waiver', 'lodging_waiver_set', 'lodging_waiver_remove');
  if v_com_cr > 0 then
    raise exception 'GESTAO_11_FIM_DE_LINHA: % funcao(oes) entraram com CR (fim de linha do Windows); transacao abortada, nada foi criado. Aplicar o conteudo do git', v_com_cr;
  end if;
end
$guarda$;

commit;
