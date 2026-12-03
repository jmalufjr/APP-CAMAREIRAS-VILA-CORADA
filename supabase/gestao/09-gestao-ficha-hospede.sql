-- 09-gestao-ficha-hospede.sql
-- Area Gestao: FICHA DO HOSPEDE por link publico. A equipe gera, dentro da reserva, um link que expira; o hospede abre,
-- completa os dados dele (nome, documento, endereco, e-mail, telefone, quem recebe as notas) e anexa o documento.
-- ARQUIVO ESCRITO A MAO (nao sai do gerador do baseline). Migration ADITIVA: roda num banco em que gestao JA TEM DADOS.
--
-- O que faz, sempre e so dentro do schema gestao:
--   * cria 3 tabelas novas, todas com RLS ligado e NENHUMA politica:
--       guest_form_links        um link por reserva: resumo (SHA-256) do codigo do link, o codigo cifrado (para a
--                               equipe copiar de novo), situacao, validade e quantas fichas ja chegaram por ele;
--       guest_form_submissions  cada ficha enviada: o conteudo vai CIFRADO pelo servidor da area (AES-256-GCM), o
--                               banco nunca ve CPF, endereco nem e-mail em texto; so a conferencia da equipe muda;
--       guest_form_documents    o arquivo do documento (PDF ou foto), tambem cifrado, separado da ficha;
--   * cria 5 funcoes de escrita (security definer, search_path fixo em gestao) e 2 funcoes de gatilho;
--   * concede ao service_role so leitura nas tabelas e EXECUTE nas 5 funcoes; nada para PUBLIC, anon e authenticated.
-- O que NAO faz: nao toca em public, auth nem storage; nao altera tabela, funcao, gatilho nem linha que ja exista
--   (clients e client_reservations so sao LIDAS por guest_form_set_client); nao usa SQL montado em texto; nao apaga nada.
-- Seguranca do link: o codigo tem 256 bits aleatorios; o banco guarda so o resumo dele (procura) e uma copia cifrada
--   com a chave do servidor (para a equipe copiar o link de novo). Link vencido, desativado ou ja usado nao aceita ficha:
--   a conferencia e feita AQUI, dentro da mesma transacao que grava, com a linha do link travada.
--
-- COMO APLICAR: o arquivo ja abre e fecha a propria transacao (begin; ... commit;). Aplicar o conteudo que esta no
-- git (fim de linha LF). Primeiro na homologacao, depois na producao. Depois de aplicar, rodar
-- 09-gestao-ficha-hospede-verificacao.sql. Desfazer (so antes de chegar ficha): 09-gestao-ficha-hospede-rollback.sql.
-- O codigo da area funciona sem este arquivo: o botao da ficha mostra "aguardando atualizacao do banco" e o link
-- publico responde "link indisponivel".
begin;
set local client_encoding = 'UTF8';
set local search_path = '';
set local lock_timeout = '10s';
set local gestao.transacao_do_09 = 'aberta';

do $guarda$
begin
  if to_regclass('public.ota_settlement_batches') is not null or to_regclass('public.profiles') is null then
    raise exception 'GESTAO_BANCO_ERRADO (09): este nao e um banco do sistema hospedeiro; nada foi feito';
  end if;
  if coalesce(current_setting('gestao.transacao_do_09', true), '') <> 'aberta' then
    raise exception 'GESTAO_09_FORA_DE_TRANSACAO: aplicar o arquivo inteiro, com o begin e o commit dele; nada foi criado';
  end if;
  -- o cadastro de clientes (07) tem de estar aplicado: a ficha liga o titular ao cliente
  if to_regnamespace('gestao') is null or to_regclass('gestao.properties') is null
    or to_regclass('gestao.clients') is null or to_regclass('gestao.client_reservations') is null then
    raise exception 'GESTAO_09_SEM_07: o schema gestao e o cadastro de clientes (07) nao estao aplicados neste banco; nada foi feito';
  end if;
  if to_regclass('gestao.guest_form_links') is not null or to_regclass('gestao.guest_form_submissions') is not null
    or to_regclass('gestao.guest_form_documents') is not null
    or exists (select 1 from pg_proc p where p.pronamespace = 'gestao'::regnamespace
      and p.proname in ('guest_form_link_set', 'guest_form_submit', 'guest_form_set_client', 'guest_form_review',
        'guest_form_touch', 'guard_guest_form_submission', 'forbid_guest_form_row_change')) then
    raise exception 'GESTAO_09_JA_APLICADA: alguma tabela ou funcao desta migration ja existe; nada foi feito';
  end if;
  if current_user <> 'postgres' then
    raise exception 'GESTAO_09_PAPEL_ERRADO: a sessao esta como %, e o dono do schema tem de ser postgres; nada foi criado', current_user;
  end if;
end
$guarda$;


-- =====================================================================================================================
-- 1. Tabelas
-- =====================================================================================================================

-- Um link por reserva. token_hash: SHA-256 (hex) do codigo que vai no endereco; token_sealed: o mesmo codigo cifrado
-- pelo servidor (so ele decifra). status: 'active' (aceita ficha ate expires_at), 'inactive' (desativado pela equipe),
-- 'submitted' (a ficha chegou; fica inativo ate a equipe reativar). Vencido = 'active' com expires_at no passado.
create table gestao.guest_form_links (
  id uuid not null default gen_random_uuid(),
  property_id uuid not null,
  reservation_external_id text not null,
  reservation_reference text not null,
  token_hash text not null,
  token_sealed text not null,
  key_version smallint not null default 1,
  status text not null,
  expires_at timestamp with time zone not null,
  submissions integer not null default 0,
  last_submitted_at timestamp with time zone,
  last_opened_at timestamp with time zone,
  revision integer not null default 1,
  created_by text not null,
  updated_by text not null,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint guest_form_links_pkey primary key (id),
  constraint guest_form_links_id_property_id_key unique (id, property_id),
  constraint guest_form_links_reservation_key unique (property_id, reservation_external_id),
  constraint guest_form_links_token_hash_key unique (token_hash),
  constraint guest_form_links_property_id_fkey foreign key (property_id) references gestao.properties(id) on delete restrict,
  constraint guest_form_links_external_id_check check (length(reservation_external_id) between 1 and 120),
  constraint guest_form_links_reference_check check (reservation_reference ~ '^[A-Za-z0-9_-]{1,120}$'),
  constraint guest_form_links_token_hash_check check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint guest_form_links_token_sealed_check check (length(token_sealed) between 40 and 400),
  constraint guest_form_links_status_check check (status in ('active', 'inactive', 'submitted')),
  constraint guest_form_links_submissions_check check (submissions between 0 and 20),
  constraint guest_form_links_revision_check check (revision > 0),
  constraint guest_form_links_created_by_check check (length(created_by) between 1 and 120),
  constraint guest_form_links_updated_by_check check (length(updated_by) between 1 and 120)
);
create index guest_form_links_reference_idx on gestao.guest_form_links using btree (property_id, reservation_reference);

-- Cada ficha enviada. data_sealed: o conteudo inteiro, cifrado pelo servidor (o banco nao le). client_id: o cliente do
-- cadastro ligado depois do envio (uma vez so). reviewed_*: a conferencia da equipe (a unica outra coisa que muda).
create table gestao.guest_form_submissions (
  id uuid not null default gen_random_uuid(),
  property_id uuid not null,
  link_id uuid not null,
  reservation_external_id text not null,
  reservation_reference text not null,
  client_id uuid,
  data_sealed text not null,
  key_version smallint not null default 1,
  has_document boolean not null default false,
  reviewed_by text,
  reviewed_at timestamp with time zone,
  created_at timestamp with time zone not null default now(),
  constraint guest_form_submissions_pkey primary key (id),
  constraint guest_form_submissions_id_property_id_key unique (id, property_id),
  constraint guest_form_submissions_link_fkey foreign key (link_id, property_id)
    references gestao.guest_form_links(id, property_id) on delete restrict,
  constraint guest_form_submissions_client_fkey foreign key (client_id, property_id)
    references gestao.clients(id, property_id) on delete restrict,
  constraint guest_form_submissions_external_id_check check (length(reservation_external_id) between 1 and 120),
  constraint guest_form_submissions_reference_check check (reservation_reference ~ '^[A-Za-z0-9_-]{1,120}$'),
  constraint guest_form_submissions_data_check check (length(data_sealed) between 40 and 20000),
  constraint guest_form_submissions_review_check check ((reviewed_by is null) = (reviewed_at is null)
    and (reviewed_by is null or length(reviewed_by) between 1 and 120))
);
create index guest_form_submissions_reservation_idx on gestao.guest_form_submissions using btree (property_id, reservation_external_id, created_at desc);
create index guest_form_submissions_client_idx on gestao.guest_form_submissions using btree (property_id, client_id, created_at desc) where client_id is not null;

-- O documento anexado (PDF, JPG ou PNG), cifrado. Uma linha por ficha, no maximo. Nao muda nem se apaga.
create table gestao.guest_form_documents (
  submission_id uuid not null,
  property_id uuid not null,
  mime_type text not null,
  size_bytes integer not null,
  sha256 text not null,
  content_sealed text not null,
  key_version smallint not null default 1,
  created_at timestamp with time zone not null default now(),
  constraint guest_form_documents_pkey primary key (submission_id),
  constraint guest_form_documents_submission_fkey foreign key (submission_id, property_id)
    references gestao.guest_form_submissions(id, property_id) on delete restrict,
  constraint guest_form_documents_mime_check check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  constraint guest_form_documents_size_check check (size_bytes between 1 and 4194304),
  constraint guest_form_documents_sha256_check check (sha256 ~ '^[0-9a-f]{64}$'),
  -- base64 do arquivo cifrado: 4 MB viram pouco menos de 5,6 milhoes de caracteres
  constraint guest_form_documents_content_check check (length(content_sealed) between 40 and 5600000)
);


-- =====================================================================================================================
-- 2. Gatilhos
-- =====================================================================================================================

create function gestao.forbid_guest_form_row_change() returns trigger
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  raise exception 'GUEST_FORM_ROW_IMMUTABLE';
end $$;

-- Ficha enviada: o conteudo nunca muda; so client_id (uma vez, de vazio para preenchido) e a conferencia.
create function gestao.guard_guest_form_submission() returns trigger
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  if old.id <> new.id or old.property_id <> new.property_id or old.link_id <> new.link_id
    or old.reservation_external_id <> new.reservation_external_id or old.reservation_reference <> new.reservation_reference
    or old.data_sealed <> new.data_sealed or old.key_version <> new.key_version or old.has_document <> new.has_document
    or old.created_at <> new.created_at
    or (old.client_id is not null and new.client_id is distinct from old.client_id) then
    raise exception 'GUEST_FORM_SUBMISSION_IMMUTABLE';
  end if;
  return new;
end $$;

create trigger guest_form_submissions_guard before update on gestao.guest_form_submissions
  for each row execute function gestao.guard_guest_form_submission();
create trigger guest_form_submissions_no_delete before delete on gestao.guest_form_submissions
  for each row execute function gestao.forbid_guest_form_row_change();
create trigger guest_form_documents_immutable before update or delete on gestao.guest_form_documents
  for each row execute function gestao.forbid_guest_form_row_change();


-- =====================================================================================================================
-- 3. Funcoes de escrita (as unicas portas de escrita do service_role)
-- =====================================================================================================================

-- Link da reserva, pela equipe. p_action:
--   'issue'      gera (ou troca) o codigo: o link anterior para de valer na hora; fica ativo ate p_expires_at;
--   'reactivate' o mesmo codigo volta a valer ate p_expires_at (para o hospede usar o link que ja recebeu);
--   'deactivate' para de aceitar ficha agora.
-- p_revision: a revisao que a tela viu (null so quando a reserva ainda nao tem link): outra pessoa mexeu antes =
-- GUEST_FORM_LINK_CHANGED. Validade: entre agora e 30 dias. Devolve {id, revision, status, expires_at}.
create function gestao.guest_form_link_set(p_property uuid, p_external text, p_reference text, p_action text,
  p_token_hash text, p_token_sealed text, p_expires_at timestamp with time zone, p_revision integer, p_actor text) returns jsonb
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
declare
  v_link gestao.guest_form_links;
begin
  if p_property is null or p_external is null or length(p_external) not between 1 and 120
    or p_reference is null or p_reference !~ '^[A-Za-z0-9_-]{1,120}$'
    or p_action not in ('issue', 'reactivate', 'deactivate')
    or p_actor is null or length(p_actor) not between 1 and 120 then
    raise exception 'GUEST_FORM_INVALID';
  end if;
  if p_action in ('issue', 'reactivate') and (p_expires_at is null or p_expires_at <= now() or p_expires_at > now() + interval '31 days') then
    raise exception 'GUEST_FORM_INVALID';
  end if;
  if p_action = 'issue' and (p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
    or p_token_sealed is null or length(p_token_sealed) not between 40 and 400) then
    raise exception 'GUEST_FORM_INVALID';
  end if;
  select * into v_link from gestao.guest_form_links l
    where l.property_id = p_property and l.reservation_external_id = p_external for update;
  if not found then
    if p_action <> 'issue' or p_revision is not null then raise exception 'GUEST_FORM_LINK_CHANGED'; end if;
    insert into gestao.guest_form_links(property_id, reservation_external_id, reservation_reference, token_hash,
        token_sealed, status, expires_at, created_by, updated_by)
      values(p_property, p_external, p_reference, p_token_hash, p_token_sealed, 'active', p_expires_at, p_actor, p_actor)
      returning * into v_link;
  else
    if p_revision is null or v_link.revision <> p_revision then raise exception 'GUEST_FORM_LINK_CHANGED'; end if;
    update gestao.guest_form_links l set
        token_hash = case when p_action = 'issue' then p_token_hash else l.token_hash end,
        token_sealed = case when p_action = 'issue' then p_token_sealed else l.token_sealed end,
        status = case when p_action = 'deactivate' then 'inactive' else 'active' end,
        expires_at = case when p_action = 'deactivate' then least(l.expires_at, now()) else p_expires_at end,
        reservation_reference = p_reference,
        revision = l.revision + 1, updated_by = p_actor, updated_at = now()
      where l.id = v_link.id
      returning * into v_link;
  end if;
  return jsonb_build_object('id', v_link.id, 'revision', v_link.revision, 'status', v_link.status, 'expires_at', v_link.expires_at);
end $$;

-- Abertura do link pelo hospede: so registra quando (para a equipe saber que ele abriu). Link desconhecido: nada.
create function gestao.guest_form_touch(p_token_hash text) returns void
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then return; end if;
  update gestao.guest_form_links l set last_opened_at = now()
    where l.token_hash = p_token_hash and l.status = 'active' and l.expires_at > now()
      and (l.last_opened_at is null or l.last_opened_at < now() - interval '1 minute');
end $$;

-- Ficha enviada pelo hospede. O link tem de existir, estar ativo e dentro da validade: confere com a linha travada e
-- grava na mesma transacao (dois envios ao mesmo tempo: o segundo encontra o link ja usado). Depois do envio o link
-- fica 'submitted' (nao aceita outra ficha ate a equipe reativar). Devolve {id, property_id, external_id, reference}.
create function gestao.guest_form_submit(p_token_hash text, p_data_sealed text, p_document_mime text,
  p_document_size integer, p_document_sha256 text, p_document_sealed text) returns jsonb
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
declare
  v_link gestao.guest_form_links;
  v_id uuid;
  v_has_document boolean := p_document_sealed is not null;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
    or p_data_sealed is null or length(p_data_sealed) not between 40 and 20000 then
    raise exception 'GUEST_FORM_INVALID';
  end if;
  if v_has_document and (p_document_mime not in ('application/pdf', 'image/jpeg', 'image/png')
    or p_document_size is null or p_document_size not between 1 and 4194304
    or p_document_sha256 is null or p_document_sha256 !~ '^[0-9a-f]{64}$'
    or length(p_document_sealed) not between 40 and 5600000) then
    raise exception 'GUEST_FORM_INVALID';
  end if;
  select * into v_link from gestao.guest_form_links l where l.token_hash = p_token_hash for update;
  if not found or v_link.status <> 'active' or v_link.expires_at <= now() then
    raise exception 'GUEST_FORM_LINK_CLOSED';
  end if;
  if v_link.submissions >= 20 then raise exception 'GUEST_FORM_LINK_CLOSED'; end if;
  insert into gestao.guest_form_submissions(property_id, link_id, reservation_external_id, reservation_reference,
      data_sealed, has_document)
    values(v_link.property_id, v_link.id, v_link.reservation_external_id, v_link.reservation_reference,
      p_data_sealed, v_has_document)
    returning id into v_id;
  if v_has_document then
    insert into gestao.guest_form_documents(submission_id, property_id, mime_type, size_bytes, sha256, content_sealed)
      values(v_id, v_link.property_id, p_document_mime, p_document_size, p_document_sha256, p_document_sealed);
  end if;
  update gestao.guest_form_links l set status = 'submitted', submissions = l.submissions + 1,
      last_submitted_at = now(), revision = l.revision + 1, updated_by = 'hospede', updated_at = now()
    where l.id = v_link.id;
  return jsonb_build_object('id', v_id, 'property_id', v_link.property_id,
    'external_id', v_link.reservation_external_id, 'reference', v_link.reservation_reference);
end $$;

-- Liga a ficha ao cliente do cadastro (uma vez so). O cliente tem de estar na reserva da ficha.
create function gestao.guest_form_set_client(p_property uuid, p_submission uuid, p_client uuid) returns void
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  if p_property is null or p_submission is null or p_client is null then raise exception 'GUEST_FORM_INVALID'; end if;
  if not exists (select 1 from gestao.guest_form_submissions s
      join gestao.client_reservations r on r.property_id = s.property_id
        and r.reservation_external_id = s.reservation_external_id and r.client_id = p_client
      where s.id = p_submission and s.property_id = p_property) then
    raise exception 'GUEST_FORM_CLIENT_MISMATCH';
  end if;
  update gestao.guest_form_submissions s set client_id = p_client
    where s.id = p_submission and s.property_id = p_property and s.client_id is null;
end $$;

-- Conferencia da equipe: marca (p_reviewed true) ou desmarca a ficha como conferida.
create function gestao.guest_form_review(p_property uuid, p_submission uuid, p_reviewed boolean, p_actor text) returns void
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  if p_property is null or p_submission is null or p_reviewed is null
    or p_actor is null or length(p_actor) not between 1 and 120 then
    raise exception 'GUEST_FORM_INVALID';
  end if;
  update gestao.guest_form_submissions s set
      reviewed_by = case when p_reviewed then p_actor end,
      reviewed_at = case when p_reviewed then now() end
    where s.id = p_submission and s.property_id = p_property;
  if not found then raise exception 'GUEST_FORM_NOT_FOUND'; end if;
end $$;


-- =====================================================================================================================
-- 4. RLS, privilegios e comentarios
-- =====================================================================================================================

alter table gestao.guest_form_links enable row level security;
alter table gestao.guest_form_submissions enable row level security;
alter table gestao.guest_form_documents enable row level security;

revoke all on table gestao.guest_form_links, gestao.guest_form_submissions, gestao.guest_form_documents
  from public, anon, authenticated, service_role;
revoke all on function gestao.forbid_guest_form_row_change() from public, anon, authenticated, service_role;
revoke all on function gestao.guard_guest_form_submission() from public, anon, authenticated, service_role;
revoke all on function gestao.guest_form_link_set(uuid, text, text, text, text, text, timestamp with time zone, integer, text) from public, anon, authenticated;
revoke all on function gestao.guest_form_touch(text) from public, anon, authenticated;
revoke all on function gestao.guest_form_submit(text, text, text, integer, text, text) from public, anon, authenticated;
revoke all on function gestao.guest_form_set_client(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function gestao.guest_form_review(uuid, uuid, boolean, text) from public, anon, authenticated;

grant select on table gestao.guest_form_links to service_role;
grant select on table gestao.guest_form_submissions to service_role;
grant select on table gestao.guest_form_documents to service_role;
grant execute on function gestao.guest_form_link_set(uuid, text, text, text, text, text, timestamp with time zone, integer, text) to service_role;
grant execute on function gestao.guest_form_touch(text) to service_role;
grant execute on function gestao.guest_form_submit(text, text, text, integer, text, text) to service_role;
grant execute on function gestao.guest_form_set_client(uuid, uuid, uuid) to service_role;
grant execute on function gestao.guest_form_review(uuid, uuid, boolean, text) to service_role;

comment on table gestao.guest_form_links is 'Link publico da ficha do hospede, um por reserva. Guarda so o resumo e a copia cifrada do codigo. So muda por funcao.';
comment on table gestao.guest_form_submissions is 'Fichas enviadas pelo hospede (conteudo cifrado pelo servidor da area). So a conferencia e o cliente ligado mudam.';
comment on table gestao.guest_form_documents is 'Documento anexado na ficha (PDF ou foto), cifrado. Imutavel.';

do $guarda$
declare
  v_com_cr bigint;
begin
  select count(*) into v_com_cr from pg_proc p
    where p.pronamespace = 'gestao'::regnamespace and position(chr(13) in p.prosrc) > 0;
  if v_com_cr > 0 then
    raise exception 'GESTAO_09_FIM_DE_LINHA: % funcao(oes) entraram com CR (fim de linha do Windows); transacao abortada, nada foi criado. Aplicar o conteudo do git', v_com_cr;
  end if;
end
$guarda$;

commit;
