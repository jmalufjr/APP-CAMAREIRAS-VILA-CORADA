-- 13-gestao-notas-externas.sql
-- Area Gestao: NOTA DE HOSPEDAGEM EMITIDA FORA DO SISTEMA LIGADA A NOTA VERDADEIRA DO PORTAL NACIONAL.
-- As reservas com check-out ate 30/11/2026 foram marcadas como "nota emitida fora do sistema" (reservation_invoices com
-- number = 'EMITIDA-EXTERNA'), sem o XML da nota. Por isso a reserva mostrava a nota e nao conseguia abri-la. As notas
-- verdadeiras estao no acervo do portal nacional (fiscal_adn_entries, papel issuer). Este arquivo cria o vinculo entre a
-- marcacao e a nota do acervo; a area le o PDF e o XML da nota do acervo por esse vinculo.
-- ARQUIVO ESCRITO A MAO. Migration ADITIVA e IDEMPOTENTE: so cria (if not exists / create or replace); nao altera nem
-- apaga nenhuma linha que ja existe.
--
-- O que faz, sempre e so dentro do schema gestao:
--   * cria gestao.reservation_invoice_external_links: uma linha por vinculo marcacao -> nota do acervo. Desfazer NAO
--     apaga: preenche removed_at/removed_by. So um vinculo ativo por marcacao e por nota (chave de acesso);
--   * cria gestao.external_lodging_note_link (grava um lote de vinculos de uma vez, conferindo cada um) e
--     gestao.external_lodging_note_unlink (desfaz um vinculo). Sao as unicas portas de escrita do service_role.
-- O que NAO faz: nao toca em reservation_invoices, em fiscal_adn_entries nem em nenhuma outra tabela; nao toca em public,
-- auth nem storage.
--
-- COMO APLICAR: o arquivo ja abre e fecha a propria transacao. Aplicar o conteudo do git (fim de linha LF).
-- O codigo da area funciona antes deste arquivo: sem a tabela, a nota externa continua sem PDF, como hoje.
-- Desfazer: drop function gestao.external_lodging_note_link(uuid, jsonb, text);
--           drop function gestao.external_lodging_note_unlink(uuid, uuid, text);
--           drop table gestao.reservation_invoice_external_links;
begin;
set local client_encoding = 'UTF8';
set local search_path = '';
set local lock_timeout = '10s';
set local gestao.transacao_do_13 = 'aberta';

do $guarda$
begin
  if to_regclass('public.ota_settlement_batches') is not null or to_regclass('public.profiles') is null then
    raise exception 'GESTAO_BANCO_ERRADO (13): este nao e um banco do sistema hospedeiro; nada foi feito';
  end if;
  if coalesce(current_setting('gestao.transacao_do_13', true), '') <> 'aberta' then
    raise exception 'GESTAO_13_FORA_DE_TRANSACAO: aplicar o arquivo inteiro, com o begin e o commit dele; nada foi criado';
  end if;
  if to_regclass('gestao.reservation_invoices') is null or to_regclass('gestao.fiscal_adn_entries') is null then
    raise exception 'GESTAO_13_SEM_SCHEMA: as notas de hospedagem e o acervo do portal nao estao aplicados neste banco; nada foi feito';
  end if;
  if current_user <> 'postgres' then
    raise exception 'GESTAO_13_PAPEL_ERRADO: a sessao esta como %, e o dono do schema tem de ser postgres; nada foi criado', current_user;
  end if;
end
$guarda$;


-- =====================================================================================================================
-- 1. Tabela
-- =====================================================================================================================

-- rule: como o vinculo foi achado. 'reference' = o codigo da reserva esta escrito no texto da nota;
-- 'amount' = mesmo valor, data perto do check-out e o melhor nome; 'manual' = escolhido por uma pessoa.
create table if not exists gestao.reservation_invoice_external_links (
  id uuid not null default gen_random_uuid(),
  property_id uuid not null,
  invoice_id uuid not null,
  reservation_external_id text not null,
  nsu bigint not null,
  access_key text not null,
  note_number text not null,
  issued_at timestamp with time zone,
  amount_cents bigint not null,
  rule text not null,
  created_by text not null,
  created_at timestamp with time zone not null default now(),
  removed_by text,
  removed_at timestamp with time zone,
  constraint reservation_invoice_external_links_pkey primary key (id),
  constraint reservation_invoice_external_links_property_id_fkey foreign key (property_id) references gestao.properties(id) on delete restrict,
  constraint reservation_invoice_external_links_invoice_id_fkey foreign key (invoice_id) references gestao.reservation_invoices(id) on delete restrict,
  constraint reservation_invoice_external_links_external_id_check check (length(reservation_external_id) between 1 and 120),
  constraint reservation_invoice_external_links_nsu_check check (nsu > 0),
  constraint reservation_invoice_external_links_key_check check (access_key ~ '^[0-9]{50}$'),
  constraint reservation_invoice_external_links_number_check check (note_number ~ '^[0-9]{1,20}$'),
  constraint reservation_invoice_external_links_amount_check check (amount_cents >= 0),
  constraint reservation_invoice_external_links_rule_check check (rule in ('reference', 'amount', 'manual')),
  constraint reservation_invoice_external_links_created_by_check check (length(created_by) between 1 and 120),
  constraint reservation_invoice_external_links_removal_check check ((removed_by is null) = (removed_at is null)
    and (removed_by is null or length(removed_by) between 1 and 120))
);
create unique index if not exists reservation_invoice_external_links_invoice_key
  on gestao.reservation_invoice_external_links using btree (property_id, invoice_id) where removed_at is null;
create unique index if not exists reservation_invoice_external_links_access_key
  on gestao.reservation_invoice_external_links using btree (property_id, access_key) where removed_at is null;
create index if not exists reservation_invoice_external_links_reservation_idx
  on gestao.reservation_invoice_external_links using btree (property_id, reservation_external_id);


-- =====================================================================================================================
-- 2. Gatilho: a linha nunca muda, salvo desfazer (removed_at/removed_by, uma vez); nunca e apagada
-- =====================================================================================================================

create or replace function gestao.guard_reservation_invoice_external_link() returns trigger
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'EXTERNAL_NOTE_LINK_IMMUTABLE';
  end if;
  if old.id <> new.id or old.property_id <> new.property_id or old.invoice_id <> new.invoice_id
    or old.reservation_external_id <> new.reservation_external_id or old.nsu <> new.nsu or old.access_key <> new.access_key
    or old.note_number <> new.note_number or old.issued_at is distinct from new.issued_at or old.amount_cents <> new.amount_cents
    or old.rule <> new.rule or old.created_by <> new.created_by or old.created_at <> new.created_at
    or old.removed_at is not null or new.removed_at is null then
    raise exception 'EXTERNAL_NOTE_LINK_IMMUTABLE';
  end if;
  return new;
end $$;

drop trigger if exists reservation_invoice_external_links_guard on gestao.reservation_invoice_external_links;
create trigger reservation_invoice_external_links_guard before update or delete on gestao.reservation_invoice_external_links
  for each row execute function gestao.guard_reservation_invoice_external_link();


-- =====================================================================================================================
-- 3. Funcoes de escrita
-- =====================================================================================================================

-- Grava um lote de vinculos. p_links: [{invoice_id, nsu, access_key, note_number, issued_at, amount_cents, rule}].
-- Cada vinculo e conferido: a marcacao tem de ser uma nota externa emitida e ainda sem vinculo; a nota tem de estar no
-- acervo (producao, NFS-e emitida pela pousada) e ainda sem vinculo. Uma linha que nao passa aborta o lote inteiro.
-- Devolve quantos vinculos foram gravados.
create or replace function gestao.external_lodging_note_link(p_property uuid, p_links jsonb, p_actor text)
  returns integer
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
declare
  v_line jsonb;
  v_invoice gestao.reservation_invoices;
  v_count integer := 0;
begin
  if p_property is null or jsonb_typeof(p_links) is distinct from 'array' or jsonb_array_length(p_links) not between 1 and 1000
    or p_actor is null or length(p_actor) not between 1 and 120 then
    raise exception 'EXTERNAL_NOTE_LINK_INVALID';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_property::text || ':external-note-links', 0));
  for v_line in select value from jsonb_array_elements(p_links) loop
    if jsonb_typeof(v_line) is distinct from 'object'
      or coalesce(v_line->>'invoice_id', '') !~ '^[0-9a-f-]{36}$'
      or coalesce(v_line->>'nsu', '') !~ '^[1-9][0-9]{0,18}$'
      or coalesce(v_line->>'access_key', '') !~ '^[0-9]{50}$'
      or coalesce(v_line->>'note_number', '') !~ '^[0-9]{1,20}$'
      or coalesce(v_line->>'amount_cents', '') !~ '^[0-9]{1,15}$'
      or coalesce(v_line->>'rule', '') not in ('reference', 'amount', 'manual') then
      raise exception 'EXTERNAL_NOTE_LINK_INVALID';
    end if;
    select * into v_invoice from gestao.reservation_invoices
      where property_id = p_property and id = (v_line->>'invoice_id')::uuid for share;
    if not found or v_invoice.status <> 'issued' or v_invoice.number <> 'EMITIDA-EXTERNA' then
      raise exception 'EXTERNAL_NOTE_LINK_NOT_EXTERNAL';
    end if;
    if not exists (select 1 from gestao.fiscal_adn_entries a where a.property_id = p_property and a.environment = 'production'
      and a.document_type = 'NFSE' and 'issuer' = any(a.company_roles)
      and a.nsu = (v_line->>'nsu')::bigint and a.access_key = v_line->>'access_key') then
      raise exception 'EXTERNAL_NOTE_LINK_NOTE_NOT_FOUND';
    end if;
    if exists (select 1 from gestao.reservation_invoice_external_links l where l.property_id = p_property and l.removed_at is null
      and (l.invoice_id = v_invoice.id or l.access_key = v_line->>'access_key')) then
      raise exception 'EXTERNAL_NOTE_LINK_EXISTS';
    end if;
    insert into gestao.reservation_invoice_external_links(property_id, invoice_id, reservation_external_id, nsu, access_key,
      note_number, issued_at, amount_cents, rule, created_by)
    values (p_property, v_invoice.id, v_invoice.reservation_external_id, (v_line->>'nsu')::bigint, v_line->>'access_key',
      v_line->>'note_number', nullif(v_line->>'issued_at', '')::timestamptz, (v_line->>'amount_cents')::bigint, v_line->>'rule', p_actor);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- Desfaz o vinculo ativo de uma marcacao. A linha fica, com quem desfez e quando.
create or replace function gestao.external_lodging_note_unlink(p_property uuid, p_invoice uuid, p_actor text)
  returns uuid
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
declare
  v_id uuid;
begin
  if p_property is null or p_invoice is null or p_actor is null or length(p_actor) not between 1 and 120 then
    raise exception 'EXTERNAL_NOTE_LINK_INVALID';
  end if;
  update gestao.reservation_invoice_external_links l set removed_at = now(), removed_by = p_actor
    where l.property_id = p_property and l.invoice_id = p_invoice and l.removed_at is null
    returning l.id into v_id;
  if v_id is null then raise exception 'EXTERNAL_NOTE_LINK_NOT_FOUND'; end if;
  return v_id;
end $$;


-- =====================================================================================================================
-- 4. RLS e privilegios
-- =====================================================================================================================

alter table gestao.reservation_invoice_external_links enable row level security;

revoke all on table gestao.reservation_invoice_external_links from public, anon, authenticated, service_role;
revoke all on function gestao.guard_reservation_invoice_external_link() from public, anon, authenticated, service_role;
revoke all on function gestao.external_lodging_note_link(uuid, jsonb, text) from public, anon, authenticated;
revoke all on function gestao.external_lodging_note_unlink(uuid, uuid, text) from public, anon, authenticated;

grant select on table gestao.reservation_invoice_external_links to service_role;
grant execute on function gestao.external_lodging_note_link(uuid, jsonb, text) to service_role;
grant execute on function gestao.external_lodging_note_unlink(uuid, uuid, text) to service_role;

comment on table gestao.reservation_invoice_external_links is 'Nota de hospedagem emitida fora do sistema (EMITIDA-EXTERNA) ligada a nota do acervo do portal nacional. Desfazer preenche removed_at/removed_by. So muda por funcao.';

do $guarda$
declare
  v_com_cr bigint;
begin
  select count(*) into v_com_cr from pg_proc p
    where p.pronamespace = 'gestao'::regnamespace and position(chr(13) in p.prosrc) > 0
      and p.proname in ('guard_reservation_invoice_external_link', 'external_lodging_note_link', 'external_lodging_note_unlink');
  if v_com_cr > 0 then
    raise exception 'GESTAO_13_FIM_DE_LINHA: % funcao(oes) entraram com CR (fim de linha do Windows); transacao abortada, nada foi criado. Aplicar o conteudo do git', v_com_cr;
  end if;
end
$guarda$;

commit;
