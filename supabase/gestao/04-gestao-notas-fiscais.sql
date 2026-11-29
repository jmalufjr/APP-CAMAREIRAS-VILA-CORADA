-- 04-gestao-notas-fiscais.sql
-- Area Gestao: notas fiscais de consumo (NFC-e), vinculo de produtos e coleta de documentos da SEFAZ (NF-e e CT-e).
-- ARQUIVO ESCRITO A MAO (nao sai do gerador do baseline). Migration ADITIVA: roda num banco em que gestao JA TEM DADOS.
--
-- O que faz, sempre e so dentro do schema gestao:
--   * cria 8 tabelas novas (todas com RLS ligado e nenhuma politica), 2 sequences de coluna identity, 11 funcoes
--     (todas security definer, search_path fixo em gestao), 24 indices e 8 gatilhos, todos em tabelas NOVAS;
--   * substitui o corpo de UMA funcao existente, gestao.audit_reservation_invoice (decisao D4: a nota de hospedagem
--     pode nascer so com a hospedagem; ver o bloco "D4" mais abaixo);
--   * concede ao service_role so o necessario e fecha tudo para PUBLIC, anon e authenticated.
-- O que NAO faz: nao toca em public, auth nem storage; nao altera, nao reescreve e nao le linha de tabela existente;
--   nao cria coluna em tabela existente; nao usa SQL montado em texto (nenhum "execute"); nao apaga nada.
-- Travas: as 5 chaves estrangeiras para gestao.properties pedem uma trava curta nessa tabela (poucas linhas, quase
--   nunca escrita); as outras 4 apontam para tabelas criadas aqui. "lock_timeout" abaixo faz a migration DESISTIR em vez de ficar na fila se algo estiver preso.
--
-- COMO APLICAR: o arquivo ja abre e fecha a propria transacao (begin; ... commit;). Aplicar o conteudo que esta no
-- git (fim de linha LF), nunca a copia de trabalho de um clone do Windows. Ver README.md, secao "Notas fiscais (04)".
-- Depois de aplicar, rodar 04-gestao-notas-fiscais-verificacao.sql. O 03 deixa de bater nas contagens (e esperado).
begin;
set local client_encoding = 'UTF8';
set local search_path = '';
set local lock_timeout = '10s';
set local gestao.transacao_do_04 = 'aberta';

do $guarda$
begin
  -- guarda de banco certo (so leitura de catalogo): este arquivo nunca roda no banco do sistema de origem
  if to_regclass('public.ota_settlement_batches') is not null or to_regclass('public.profiles') is null then
    raise exception 'GESTAO_BANCO_ERRADO (04): este nao e um banco do sistema hospedeiro; nada foi feito';
  end if;
  if to_regclass('public.room_bills') is null and coalesce(current_setting('gestao.guarda_sem_room_bills', true), '') <> 'sim' then
    raise exception 'GESTAO_BANCO_ERRADO (04): falta a tabela room_bills do sistema hospedeiro; nada foi feito (em banco de estrutura antiga: set local gestao.guarda_sem_room_bills = ''sim'' na mesma transacao)';
  end if;
  -- fora de transacao o "set local" acima nao vale: a marca nao chega aqui
  if coalesce(current_setting('gestao.transacao_do_04', true), '') <> 'aberta' then
    raise exception 'GESTAO_04_FORA_DE_TRANSACAO: aplicar o arquivo inteiro, com o begin e o commit dele; nada foi criado';
  end if;
  -- o baseline (01 e 02) tem de estar aplicado
  if to_regnamespace('gestao') is null or to_regclass('gestao.properties') is null
    or to_regclass('gestao.reservation_invoices') is null or to_regclass('gestao.stay_charges') is null
    or to_regclass('gestao.fiscal_adn_cursors') is null then
    raise exception 'GESTAO_04_SEM_BASELINE: o schema gestao (01 e 02) nao esta aplicado neste banco; nada foi feito';
  end if;
  -- o arquivo nao e idempotente de proposito: segunda aplicacao para aqui, sem mexer em nada
  if to_regclass('gestao.nfce_documents') is not null or to_regclass('gestao.nfce_document_events') is not null
    or to_regclass('gestao.nfce_numbering') is not null or to_regclass('gestao.fiscal_product_map') is not null
    or to_regclass('gestao.fiscal_product_map_history') is not null or to_regclass('gestao.fiscal_dfe_cursors') is not null
    or to_regclass('gestao.fiscal_dfe_documents') is not null or to_regclass('gestao.fiscal_dfe_runs') is not null then
    raise exception 'GESTAO_04_JA_APLICADA: alguma tabela desta migration ja existe; nada foi feito';
  end if;
  -- o dono de tudo em gestao e o papel postgres (ver README.md); o arquivo nao troca dono de nada
  if current_user <> 'postgres' then
    raise exception 'GESTAO_04_PAPEL_ERRADO: a sessao esta como %, e o dono do schema tem de ser postgres; nada foi criado', current_user;
  end if;
  -- a funcao que o bloco D4 substitui tem de ser exatamente a do baseline
  if (select md5(p.prosrc) from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.proname = 'audit_reservation_invoice')
    is distinct from '00d5c3f1b69e13969c5ea1635976c3ef' then
    raise exception 'GESTAO_04_FUNCAO_INESPERADA: gestao.audit_reservation_invoice nao e a do baseline; nada foi feito';
  end if;
end
$guarda$;


-- =====================================================================================================================
-- 1. NFC-e (nota de consumo): numeracao, documento e historico
-- =====================================================================================================================

-- Um contador por (propriedade, ambiente, serie). So muda por funcao.
-- retired_numbers: numeros que uma PESSOA decidiu pular (ficam sem nota; a regularizar com a contabilidade).
-- retry_grants: tentativas a mais que uma PESSOA liberou para um numero recusado varias vezes ({"numero": quantidade}).
-- As duas colunas so mudam por gestao.review_nfce_number.
create table gestao.nfce_numbering (
  property_id uuid not null,
  environment text not null,
  series integer not null,
  last_number bigint not null default 0,
  retired_numbers bigint[] not null default '{}',
  retry_grants jsonb not null default '{}',
  revision bigint not null default 0,
  updated_by text not null,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint nfce_numbering_pkey primary key (property_id, environment, series),
  constraint nfce_numbering_property_id_fkey foreign key (property_id) references gestao.properties(id) on delete restrict,
  constraint nfce_numbering_environment_check check (environment in ('homologation', 'production')),
  constraint nfce_numbering_series_check check (series between 0 and 999),
  constraint nfce_numbering_last_number_check check (last_number between 0 and 999999999),
  constraint nfce_numbering_retry_grants_check check (jsonb_typeof(retry_grants) = 'object'),
  constraint nfce_numbering_revision_check check (revision >= 0),
  constraint nfce_numbering_updated_by_check check (length(updated_by) between 1 and 120)
);

-- Uma linha por TENTATIVA de emissao. A linha nasce 'submitting' antes de qualquer envio e nunca e apagada.
-- account_id e o id da conta de consumo (public.room_bills.id); nao ha chave estrangeira para fora de gestao.
-- O CPF do consumidor, os itens, o XML assinado, o protocolo e o nfeProc ficam cifrados em sealed_payload.
create table gestao.nfce_documents (
  id uuid not null default gen_random_uuid(),
  property_id uuid not null,
  environment text not null,
  series integer not null,
  number bigint not null,
  access_key text,
  account_id uuid not null,
  reservation_external_id text not null,
  reservation_reference text not null,
  status text not null default 'submitting',
  revision integer not null default 1,
  amount_cents bigint not null,
  service_fee_cents bigint not null default 0,
  service_fee_mode text not null default 'excluded',
  item_count integer not null,
  items_hash text not null,
  account_version bigint not null,
  consumer_identified boolean not null default false,
  sealed_payload text not null,
  transmission_started_at timestamp with time zone,
  rejection_code text,
  rejection_message text,
  protocol text,
  issued_at timestamp with time zone,
  cancelled_at timestamp with time zone,
  cancellation_protocol text,
  cancellation_reason text,
  number_released_at timestamp with time zone,
  actor text not null,
  request_id uuid not null,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint nfce_documents_pkey primary key (id),
  constraint nfce_documents_property_id_request_id_key unique (property_id, request_id),
  constraint nfce_documents_property_id_fkey foreign key (property_id) references gestao.properties(id) on delete restrict,
  constraint nfce_documents_environment_check check (environment in ('homologation', 'production')),
  constraint nfce_documents_series_check check (series between 0 and 999),
  constraint nfce_documents_number_check check (number between 1 and 999999999),
  constraint nfce_documents_access_key_check check (access_key is null or access_key ~ '^[0-9]{44}$'),
  constraint nfce_documents_reservation_external_id_check check (length(reservation_external_id) between 1 and 120),
  constraint nfce_documents_reservation_reference_check check (length(reservation_reference) between 1 and 120),
  constraint nfce_documents_status_check check (status in ('submitting', 'unknown', 'rejected', 'issued', 'cancelled')),
  constraint nfce_documents_revision_check check (revision > 0),
  constraint nfce_documents_amount_cents_check check (amount_cents between 1 and 999999999999),
  constraint nfce_documents_service_fee_cents_check check (service_fee_cents between 0 and 999999999999),
  constraint nfce_documents_service_fee_mode_check check (service_fee_mode in ('excluded', 'voutro')),
  constraint nfce_documents_item_count_check check (item_count between 1 and 990),
  constraint nfce_documents_items_hash_check check (items_hash ~ '^[0-9a-f]{64}$'),
  constraint nfce_documents_account_version_check check (account_version >= 0),
  constraint nfce_documents_sealed_payload_check check (length(sealed_payload) between 40 and 8388608),
  constraint nfce_documents_rejection_code_check check (rejection_code is null or length(rejection_code) between 1 and 40),
  constraint nfce_documents_rejection_message_check check (rejection_message is null or length(rejection_message) between 1 and 500),
  constraint nfce_documents_protocol_check check (protocol is null or protocol ~ '^[0-9]{15}$'),
  constraint nfce_documents_cancellation_protocol_check check (cancellation_protocol is null or cancellation_protocol ~ '^[0-9]{15}$'),
  constraint nfce_documents_cancellation_reason_check check (cancellation_reason is null or length(cancellation_reason) between 15 and 255),
  constraint nfce_documents_actor_check check (length(actor) between 1 and 120),
  -- quem comecou a transmitir ja tem chave de acesso; quem a SEFAZ pode ter recebido ja comecou a transmitir
  constraint nfce_documents_transmission_check check (transmission_started_at is null or access_key is not null),
  constraint nfce_documents_sent_check check (status not in ('unknown', 'issued', 'cancelled') or transmission_started_at is not null),
  constraint nfce_documents_issued_check check ((status in ('issued', 'cancelled')) = (protocol is not null)),
  constraint nfce_documents_issued_at_check check ((protocol is null) = (issued_at is null)),
  constraint nfce_documents_cancelled_check check ((status = 'cancelled') = (cancelled_at is not null)),
  constraint nfce_documents_cancellation_check check (status = 'cancelled' or (cancellation_protocol is null and cancellation_reason is null)),
  constraint nfce_documents_rejected_check check ((status = 'rejected') = (rejection_code is not null)),
  constraint nfce_documents_rejection_check check ((rejection_code is null) = (rejection_message is null)),
  constraint nfce_documents_number_released_check check (number_released_at is null or status = 'rejected')
);

-- no maximo uma NFC-e viva por conta de consumo em cada ambiente
create unique index nfce_documents_live_account_key on gestao.nfce_documents using btree (property_id, environment, account_id)
  where status in ('submitting', 'unknown', 'issued');
-- um numero so pertence a uma linha; numero liberado (rejeicao com ausencia confirmada) pode ser usado por outra
create unique index nfce_documents_number_key on gestao.nfce_documents using btree (property_id, environment, series, number)
  where number_released_at is null;
create unique index nfce_documents_access_key_key on gestao.nfce_documents using btree (property_id, environment, access_key)
  where access_key is not null;
create index nfce_documents_released_idx on gestao.nfce_documents using btree (property_id, environment, series, number)
  where number_released_at is not null;
create index nfce_documents_reservation_idx on gestao.nfce_documents using btree (property_id, environment, reservation_external_id);
create index nfce_documents_list_idx on gestao.nfce_documents using btree (property_id, environment, created_at desc);

-- Historico imutavel: uma linha por insercao e por alteracao de gestao.nfce_documents, gravada por gatilho.
create table gestao.nfce_document_events (
  id bigint generated always as identity (sequence name gestao.nfce_document_events_id_seq),
  property_id uuid not null,
  document_id uuid not null,
  environment text not null,
  series integer not null,
  number bigint not null,
  access_key text,
  status text not null,
  revision integer not null,
  amount_cents bigint not null,
  sealed_payload text not null,
  transmission_started_at timestamp with time zone,
  rejection_code text,
  rejection_message text,
  protocol text,
  issued_at timestamp with time zone,
  cancelled_at timestamp with time zone,
  cancellation_protocol text,
  cancellation_reason text,
  number_released_at timestamp with time zone,
  actor text not null,
  created_at timestamp with time zone not null default now(),
  constraint nfce_document_events_pkey primary key (id),
  constraint nfce_document_events_document_id_revision_key unique (document_id, revision),
  constraint nfce_document_events_property_id_fkey foreign key (property_id) references gestao.properties(id) on delete restrict,
  constraint nfce_document_events_document_id_fkey foreign key (document_id) references gestao.nfce_documents(id) on delete restrict
);

create index nfce_document_events_property_idx on gestao.nfce_document_events using btree (property_id, created_at desc);


-- Recusa alteracao e remocao de linha de historico (e remocao de documento fiscal).
create function gestao.forbid_fiscal_row_change() returns trigger
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  raise exception 'FISCAL_ROW_IMMUTABLE';
end $$;

-- Maquina de estados da NFC-e. Vale para qualquer escrita, inclusive a das funcoes abaixo.
--   (insercao)  -> submitting, revisao 1, sem chave e sem transmissao
--   submitting  -> submitting (uma vez so: grava a chave e marca o inicio da transmissao) | unknown | rejected | issued
--   unknown     -> unknown | rejected | issued
--   issued      -> issued (so o conteudo cifrado) | cancelled
--   rejected    -> rejected (so para liberar o numero, uma vez)
--   cancelled   -> (nada)
create function gestao.guard_nfce_document() returns trigger
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'submitting' or new.revision <> 1 or new.access_key is not null
      or new.transmission_started_at is not null or new.number_released_at is not null then
      raise exception 'NFCE_TRANSITION_INVALID';
    end if;
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;
  if old.id <> new.id or old.property_id <> new.property_id or old.environment <> new.environment
    or old.series <> new.series or old.number <> new.number or old.account_id <> new.account_id
    or old.reservation_external_id <> new.reservation_external_id
    or old.reservation_reference <> new.reservation_reference
    or old.amount_cents <> new.amount_cents or old.service_fee_cents <> new.service_fee_cents
    or old.service_fee_mode <> new.service_fee_mode or old.item_count <> new.item_count
    or old.items_hash <> new.items_hash or old.account_version <> new.account_version
    or old.consumer_identified <> new.consumer_identified
    or old.request_id <> new.request_id or old.created_at <> new.created_at
    or new.revision <> old.revision + 1
    or (old.access_key is not null and new.access_key is distinct from old.access_key)
    or (old.transmission_started_at is not null and new.transmission_started_at is distinct from old.transmission_started_at)
    or (old.number_released_at is not null and new.number_released_at is distinct from old.number_released_at)
    or (old.protocol is not null and (new.protocol is distinct from old.protocol or new.issued_at is distinct from old.issued_at)) then
    raise exception 'NFCE_IMMUTABLE';
  end if;
  if not (
    (old.status = 'submitting' and new.status = 'submitting'
      and old.transmission_started_at is null and new.transmission_started_at is not null)
    or (old.status = 'submitting' and new.status in ('unknown', 'rejected', 'issued'))
    or (old.status = 'unknown' and new.status in ('unknown', 'rejected', 'issued'))
    or (old.status = 'issued' and new.status in ('issued', 'cancelled'))
    or (old.status = 'rejected' and new.status = 'rejected'
      and old.number_released_at is null and new.number_released_at is not null)
    -- nota ja cancelada: so o conteudo cifrado pode ser completado (documento de guarda do cancelamento)
    or (old.status = 'cancelled' and new.status = 'cancelled'
      and new.cancelled_at is not distinct from old.cancelled_at
      and new.cancellation_protocol is not distinct from old.cancellation_protocol
      and new.cancellation_reason is not distinct from old.cancellation_reason)
  ) then
    raise exception 'NFCE_TRANSITION_INVALID';
  end if;
  new.updated_at := now();
  return new;
end $$;

create function gestao.record_nfce_document_event() returns trigger
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  insert into gestao.nfce_document_events(property_id, document_id, environment, series, number, access_key, status,
    revision, amount_cents, sealed_payload, transmission_started_at, rejection_code, rejection_message, protocol,
    issued_at, cancelled_at, cancellation_protocol, cancellation_reason, number_released_at, actor)
  values(new.property_id, new.id, new.environment, new.series, new.number, new.access_key, new.status,
    new.revision, new.amount_cents, new.sealed_payload, new.transmission_started_at, new.rejection_code,
    new.rejection_message, new.protocol, new.issued_at, new.cancelled_at, new.cancellation_protocol,
    new.cancellation_reason, new.number_released_at, new.actor);
  return new;
end $$;

create trigger nfce_document_guard before insert or update on gestao.nfce_documents
  for each row execute function gestao.guard_nfce_document();
create trigger nfce_document_history after insert or update on gestao.nfce_documents
  for each row execute function gestao.record_nfce_document_event();
create trigger nfce_document_no_delete before delete on gestao.nfce_documents
  for each row execute function gestao.forbid_fiscal_row_change();
create trigger nfce_document_event_immutable before update or delete on gestao.nfce_document_events
  for each row execute function gestao.forbid_fiscal_row_change();


-- Ajusta o proximo numero de uma serie (por exemplo: a serie ja teve notas emitidas fora deste sistema).
-- So anda para a frente: nunca devolve um numero que este sistema ja reservou.
create function gestao.configure_nfce_numbering(target_property uuid, target_environment text, target_series integer,
    next_number bigint, actor_name text) returns bigint
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
declare
  current_last bigint;
begin
  if auth.role() <> 'service_role' then raise exception 'FISCAL_FORBIDDEN'; end if;
  if target_property is null or not exists(select 1 from gestao.properties where id = target_property)
    or target_environment is null or target_environment not in ('homologation', 'production')
    or target_series is null or target_series not between 0 and 999
    or next_number is null or next_number not between 1 and 999999999
    or actor_name is null or length(btrim(actor_name)) not between 1 and 120
    then raise exception 'NFCE_INPUT_INVALID'; end if;
  insert into gestao.nfce_numbering(property_id, environment, series, updated_by)
    values(target_property, target_environment, target_series, btrim(actor_name)) on conflict do nothing;
  select last_number into current_last from gestao.nfce_numbering
    where property_id = target_property and environment = target_environment and series = target_series for update;
  if next_number - 1 < current_last then raise exception 'NFCE_NUMBERING_BACKWARDS'; end if;
  update gestao.nfce_numbering set last_number = next_number - 1, revision = revision + 1,
    updated_by = btrim(actor_name), updated_at = now()
    where property_id = target_property and environment = target_environment and series = target_series;
  return next_number - 1;
end $$;

-- Reserva o proximo numero e grava o documento 'submitting' na MESMA transacao, antes de qualquer envio.
-- Idempotente por request_key: a mesma chamada repetida devolve a mesma linha, sem gastar outro numero.
-- Um numero liberado (rejeicao com ausencia confirmada na SEFAZ) e reaproveitado antes de avancar o contador.
-- Limite: um numero que ja foi TRANSMITIDO, recusado e liberado 3 vezes NAO e reaproveitado de novo nem pulado em
-- silencio: a reserva falha com NFCE_NUMBER_REVIEW:<numero> e nada e emitido na serie ate uma PESSOA decidir, por
-- gestao.review_nfce_number, se libera mais tentativas (a recusa era do conteudo e ja foi corrigida) ou se pula o
-- numero (a recusa e do proprio numero, por exemplo numero inutilizado fora deste sistema). Sem o limite, uma recusa
-- ligada ao numero faria toda emissao da serie pegar o mesmo numero e ser recusada de novo, para sempre; pulando
-- sozinho, tres recusas de conteudo na estreia deixariam a serie com um buraco sem ninguem ter decidido isso.
-- Numero pulado fica sem nota: e uma quebra de sequencia a regularizar com a contabilidade (este sistema nao faz
-- inutilizacao). Numero liberado sem transmissao (nada saiu para a SEFAZ: sem transmissao iniciada, ou recusa
-- NOT_SENT gravada quando o servidor nao conseguiu abrir a conexao) nao conta para o limite.
create function gestao.reserve_nfce_document(target_property uuid, target_environment text, target_series integer,
    request_key uuid, snapshot jsonb, actor_name text) returns gestao.nfce_documents
  language plpgsql security definer
  set search_path to 'gestao'
  as $_$
declare
  target_account uuid;
  existing gestao.nfce_documents;
  created gestao.nfce_documents;
  current_last bigint;
  retired bigint[];
  grants jsonb;
  attempts bigint;
  reusable bigint;
  chosen bigint;
begin
  if auth.role() <> 'service_role' then raise exception 'FISCAL_FORBIDDEN'; end if;
  if target_property is null or not exists(select 1 from gestao.properties where id = target_property)
    or target_environment is null or target_environment not in ('homologation', 'production')
    or target_series is null or target_series not between 0 and 999
    or request_key is null
    or actor_name is null or length(btrim(actor_name)) not between 1 and 120
    or snapshot is null or jsonb_typeof(snapshot) <> 'object'
    or coalesce(snapshot->>'account_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    or coalesce(length(snapshot->>'reservation_external_id'), 0) not between 1 and 120
    or coalesce(length(snapshot->>'reservation_reference'), 0) not between 1 and 120
    or coalesce(snapshot->>'amount_cents', '') !~ '^[1-9][0-9]{0,11}$'
    or coalesce(snapshot->>'service_fee_cents', '') !~ '^(0|[1-9][0-9]{0,11})$'
    or coalesce(snapshot->>'service_fee_mode', '') not in ('excluded', 'voutro')
    or coalesce(snapshot->>'item_count', '') !~ '^[1-9][0-9]{0,2}$'
    or coalesce(snapshot->>'items_hash', '') !~ '^[0-9a-f]{64}$'
    or coalesce(snapshot->>'account_version', '') !~ '^(0|[1-9][0-9]{0,17})$'
    or coalesce(jsonb_typeof(snapshot->'consumer_identified'), '') <> 'boolean'
    or coalesce(length(snapshot->>'sealed_payload'), 0) not between 40 and 8388608
    then raise exception 'NFCE_INPUT_INVALID'; end if;
  target_account := (snapshot->>'account_id')::uuid;

  -- a linha do contador serializa todas as reservas da mesma serie
  insert into gestao.nfce_numbering(property_id, environment, series, updated_by)
    values(target_property, target_environment, target_series, btrim(actor_name)) on conflict do nothing;
  select last_number, retired_numbers, retry_grants into current_last, retired, grants from gestao.nfce_numbering
    where property_id = target_property and environment = target_environment and series = target_series for update;

  select * into existing from gestao.nfce_documents
    where property_id = target_property and request_id = request_key;
  if found then
    if existing.environment <> target_environment or existing.series <> target_series
      or existing.account_id <> target_account or existing.items_hash <> (snapshot->>'items_hash') then
      raise exception 'NFCE_REQUEST_REUSED';
    end if;
    return existing;
  end if;

  if exists(select 1 from gestao.nfce_documents
    where property_id = target_property and environment = target_environment and account_id = target_account
      and status in ('submitting', 'unknown', 'issued')) then
    raise exception 'NFCE_ACCOUNT_BUSY';
  end if;

  select min(d.number) into reusable from gestao.nfce_documents d
    where d.property_id = target_property and d.environment = target_environment and d.series = target_series
      and d.number_released_at is not null
      and not (d.number = any(retired))
      and not exists(select 1 from gestao.nfce_documents u
        where u.property_id = d.property_id and u.environment = d.environment and u.series = d.series
          and u.number = d.number and u.number_released_at is null);
  if reusable is not null then
    select count(*) into attempts from gestao.nfce_documents r
      where r.property_id = target_property and r.environment = target_environment and r.series = target_series
        and r.number = reusable and r.number_released_at is not null
        and r.transmission_started_at is not null and r.rejection_code is distinct from 'NOT_SENT';
    if attempts >= 3 + coalesce((grants->>(reusable::text))::integer, 0) then
      raise exception 'NFCE_NUMBER_REVIEW:%', reusable;
    end if;
    chosen := reusable;
  else
    chosen := current_last + 1;
    if chosen > 999999999 then raise exception 'NFCE_NUMBERING_EXHAUSTED'; end if;
    update gestao.nfce_numbering set last_number = chosen, revision = revision + 1,
      updated_by = btrim(actor_name), updated_at = now()
      where property_id = target_property and environment = target_environment and series = target_series;
  end if;

  insert into gestao.nfce_documents(property_id, environment, series, number, account_id, reservation_external_id,
    reservation_reference, status, revision, amount_cents, service_fee_cents, service_fee_mode, item_count, items_hash,
    account_version, consumer_identified, sealed_payload, actor, request_id)
  values(target_property, target_environment, target_series, chosen, target_account,
    snapshot->>'reservation_external_id', snapshot->>'reservation_reference', 'submitting', 1,
    (snapshot->>'amount_cents')::bigint, (snapshot->>'service_fee_cents')::bigint, snapshot->>'service_fee_mode',
    (snapshot->>'item_count')::integer, snapshot->>'items_hash', (snapshot->>'account_version')::bigint,
    (snapshot->>'consumer_identified')::boolean, snapshot->>'sealed_payload', btrim(actor_name), request_key)
  returning * into created;
  return created;
end $_$;

-- Decisao de PESSOA sobre um numero que a reserva recusou com NFCE_NUMBER_REVIEW (recusado 3 vezes depois de
-- transmitido). decision = 'retry': libera mais 3 tentativas com o mesmo numero (a recusa era do conteudo e ja foi
-- corrigida). decision = 'retire': o numero sai da fila e fica sem nota (quebra de sequencia a regularizar com a
-- contabilidade). So vale para numero liberado, sem nota viva e que ja atingiu o limite: nunca pula numero por engano.
-- Devolve o total de tentativas que o numero passa a poder ter (0 quando foi pulado).
create function gestao.review_nfce_number(target_property uuid, target_environment text, target_series integer,
    target_number bigint, decision text, actor_name text) returns integer
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
declare
  retired bigint[];
  grants jsonb;
  attempts bigint;
  allowed integer;
begin
  if auth.role() <> 'service_role' then raise exception 'FISCAL_FORBIDDEN'; end if;
  if target_property is null or target_environment is null or target_environment not in ('homologation', 'production')
    or target_series is null or target_series not between 0 and 999
    or target_number is null or target_number not between 1 and 999999999
    or decision is null or decision not in ('retry', 'retire')
    or actor_name is null or length(btrim(actor_name)) not between 1 and 120
    then raise exception 'NFCE_INPUT_INVALID'; end if;
  select retired_numbers, retry_grants into retired, grants from gestao.nfce_numbering
    where property_id = target_property and environment = target_environment and series = target_series for update;
  if not found then raise exception 'NFCE_NOT_FOUND'; end if;
  select count(*) into attempts from gestao.nfce_documents r
    where r.property_id = target_property and r.environment = target_environment and r.series = target_series
      and r.number = target_number and r.number_released_at is not null
      and r.transmission_started_at is not null and r.rejection_code is distinct from 'NOT_SENT';
  allowed := 3 + coalesce((grants->>(target_number::text))::integer, 0);
  if target_number = any(retired) or attempts < allowed
    or exists(select 1 from gestao.nfce_documents u
      where u.property_id = target_property and u.environment = target_environment and u.series = target_series
        and u.number = target_number and u.number_released_at is null) then
    raise exception 'NFCE_TRANSITION_INVALID';
  end if;
  if decision = 'retire' then
    update gestao.nfce_numbering set retired_numbers = array_append(retired, target_number), revision = revision + 1,
      updated_by = btrim(actor_name), updated_at = now()
      where property_id = target_property and environment = target_environment and series = target_series;
    return 0;
  end if;
  allowed := allowed + 3;
  update gestao.nfce_numbering set retry_grants = grants || jsonb_build_object(target_number::text, allowed - 3),
    revision = revision + 1, updated_by = btrim(actor_name), updated_at = now()
    where property_id = target_property and environment = target_environment and series = target_series;
  return allowed;
end $$;

-- Unica porta de mudanca de estado da NFC-e. Compare-and-swap pela revisao: so um chamador vence cada passo.
-- changes (objeto json; chaves desconhecidas sao recusadas):
--   sealed_payload (texto cifrado), access_key (44 digitos), transmission_started (true),
--   protocol (15 digitos), issued_at (data e hora ISO), rejection_code, rejection_message, release_number (true),
--   cancelled_at (data e hora ISO), cancellation_protocol (15 digitos), cancellation_reason (15 a 255 caracteres)
-- Regras por destino:
--   submitting: so antes da transmissao; exige access_key, sealed_payload e transmission_started = true
--   unknown:    exige transmissao iniciada
--   issued:     exige protocol, issued_at e sealed_payload (vindo de submitting/unknown) ou so sealed_payload (ja emitida)
--   rejected:   exige rejection_code e rejection_message. O numero e liberado sozinho quando nada chegou a ser
--               transmitido; depois de transmitir, so com release_number = true, que a aplicacao so pode mandar
--               quando a consulta de protocolo confirmou que a nota NAO consta na SEFAZ (cStat 217)
--   cancelled:  exige cancelled_at e sealed_payload; nota JA cancelada aceita so sealed_payload (para completar o
--               documento de guarda do cancelamento quando a consulta que registrou o cancelamento veio sem ele)
create function gestao.transition_nfce_document(target_property uuid, target_document uuid, expected_revision integer,
    next_status text, changes jsonb, actor_name text) returns gestao.nfce_documents
  language plpgsql security definer
  set search_path to 'gestao'
  as $_$
declare
  current_row gestao.nfce_documents;
  result_row gestao.nfce_documents;
  release boolean := false;
begin
  if auth.role() <> 'service_role' then raise exception 'FISCAL_FORBIDDEN'; end if;
  if target_property is null or target_document is null
    or expected_revision is null or expected_revision < 1
    or next_status is null or next_status not in ('submitting', 'unknown', 'rejected', 'issued', 'cancelled')
    or actor_name is null or length(btrim(actor_name)) not between 1 and 120
    or changes is null or jsonb_typeof(changes) <> 'object'
    or exists(select 1 from jsonb_object_keys(changes) as k(name) where k.name not in (
      'sealed_payload', 'access_key', 'transmission_started', 'protocol', 'issued_at', 'rejection_code',
      'rejection_message', 'release_number', 'cancelled_at', 'cancellation_protocol', 'cancellation_reason'))
    or (changes ? 'sealed_payload' and (jsonb_typeof(changes->'sealed_payload') <> 'string'
      or length(changes->>'sealed_payload') not between 40 and 8388608))
    or (changes ? 'access_key' and (changes->>'access_key') !~ '^[0-9]{44}$')
    or (changes ? 'transmission_started' and jsonb_typeof(changes->'transmission_started') <> 'boolean')
    or (changes ? 'release_number' and jsonb_typeof(changes->'release_number') <> 'boolean')
    or (changes ? 'protocol' and (changes->>'protocol') !~ '^[0-9]{15}$')
    or (changes ? 'cancellation_protocol' and (changes->>'cancellation_protocol') !~ '^[0-9]{15}$')
    or (changes ? 'issued_at' and (changes->>'issued_at') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}')
    or (changes ? 'cancelled_at' and (changes->>'cancelled_at') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}')
    or (changes ? 'rejection_code' and coalesce(length(changes->>'rejection_code'), 0) not between 1 and 40)
    or (changes ? 'rejection_message' and coalesce(length(changes->>'rejection_message'), 0) not between 1 and 500)
    or (changes ? 'cancellation_reason' and coalesce(length(changes->>'cancellation_reason'), 0) not between 15 and 255)
    then raise exception 'NFCE_INPUT_INVALID'; end if;

  select * into current_row from gestao.nfce_documents
    where id = target_document and property_id = target_property for update;
  if not found then raise exception 'NFCE_NOT_FOUND'; end if;
  if current_row.revision <> expected_revision then raise exception 'NFCE_CHANGED'; end if;

  if next_status = 'submitting' then
    if current_row.status <> 'submitting' or current_row.transmission_started_at is not null
      or not (changes ? 'access_key') or not (changes ? 'sealed_payload')
      or coalesce((changes->>'transmission_started')::boolean, false) is not true then
      raise exception 'NFCE_TRANSITION_INVALID';
    end if;
  elsif next_status = 'unknown' then
    if current_row.status not in ('submitting', 'unknown') or current_row.transmission_started_at is null then
      raise exception 'NFCE_TRANSITION_INVALID';
    end if;
  elsif next_status = 'issued' then
    if current_row.status = 'issued' then
      if not (changes ? 'sealed_payload') then raise exception 'NFCE_TRANSITION_INVALID'; end if;
    elsif current_row.status not in ('submitting', 'unknown') or current_row.transmission_started_at is null
      or not (changes ? 'protocol') or not (changes ? 'issued_at') or not (changes ? 'sealed_payload') then
      raise exception 'NFCE_TRANSITION_INVALID';
    end if;
  elsif next_status = 'rejected' then
    if current_row.status = 'rejected' then
      if current_row.number_released_at is not null
        or coalesce((changes->>'release_number')::boolean, false) is not true then
        raise exception 'NFCE_TRANSITION_INVALID';
      end if;
      release := true;
    else
      if current_row.status not in ('submitting', 'unknown')
        or not (changes ? 'rejection_code') or not (changes ? 'rejection_message') then
        raise exception 'NFCE_TRANSITION_INVALID';
      end if;
      release := current_row.transmission_started_at is null
        or coalesce((changes->>'release_number')::boolean, false);
    end if;
  elsif current_row.status = 'cancelled' then
    if not (changes ? 'sealed_payload') or (changes ? 'cancelled_at') or (changes ? 'cancellation_protocol')
      or (changes ? 'cancellation_reason') then
      raise exception 'NFCE_TRANSITION_INVALID';
    end if;
  else
    if current_row.status <> 'issued' or not (changes ? 'cancelled_at') or not (changes ? 'sealed_payload') then
      raise exception 'NFCE_TRANSITION_INVALID';
    end if;
  end if;

  update gestao.nfce_documents set
    status = next_status,
    revision = current_row.revision + 1,
    actor = btrim(actor_name),
    sealed_payload = coalesce(changes->>'sealed_payload', current_row.sealed_payload),
    access_key = case when next_status = 'submitting' then changes->>'access_key' else current_row.access_key end,
    transmission_started_at = case when next_status = 'submitting' then now() else current_row.transmission_started_at end,
    protocol = case when next_status = 'issued' and current_row.status <> 'issued' then changes->>'protocol'
      else current_row.protocol end,
    issued_at = case when next_status = 'issued' and current_row.status <> 'issued' then (changes->>'issued_at')::timestamptz
      else current_row.issued_at end,
    rejection_code = case when next_status = 'rejected' then coalesce(current_row.rejection_code, changes->>'rejection_code')
      else null end,
    rejection_message = case when next_status = 'rejected' then coalesce(current_row.rejection_message, changes->>'rejection_message')
      else null end,
    number_released_at = case when release then now() else current_row.number_released_at end,
    cancelled_at = case when current_row.status = 'cancelled' then current_row.cancelled_at
      when next_status = 'cancelled' then (changes->>'cancelled_at')::timestamptz else null end,
    cancellation_protocol = case when current_row.status = 'cancelled' then current_row.cancellation_protocol
      when next_status = 'cancelled' then changes->>'cancellation_protocol' else null end,
    cancellation_reason = case when current_row.status = 'cancelled' then current_row.cancellation_reason
      when next_status = 'cancelled' then changes->>'cancellation_reason' else null end
    where id = current_row.id
    returning * into result_row;
  return result_row;
end $_$;


-- =====================================================================================================================
-- 2. Vinculo aprovado por pessoa: produto real do bar/frigobar -> linha do catalogo contabil
-- =====================================================================================================================

-- product_id e o id do produto no sistema principal (minibar_items / poolbar_items); sem chave estrangeira para fora.
-- catalog_version + catalog_source_row apontam a linha do catalogo contabil versionado no codigo.
-- Remover um vinculo nao apaga a linha: status vira 'removed' e o historico guarda quem fez.
create table gestao.fiscal_product_map (
  property_id uuid not null,
  category text not null,
  product_id uuid not null,
  catalog_version text not null,
  catalog_source_row integer not null,
  product_name text not null,
  status text not null default 'approved',
  revision integer not null default 1,
  actor text not null,
  note text,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint fiscal_product_map_pkey primary key (property_id, category, product_id),
  constraint fiscal_product_map_property_id_fkey foreign key (property_id) references gestao.properties(id) on delete restrict,
  constraint fiscal_product_map_category_check check (category in ('minibar', 'pool_bar')),
  constraint fiscal_product_map_catalog_version_check check (catalog_version ~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  constraint fiscal_product_map_catalog_source_row_check check (catalog_source_row between 1 and 100000),
  constraint fiscal_product_map_product_name_check check (length(product_name) between 1 and 200),
  constraint fiscal_product_map_status_check check (status in ('approved', 'removed')),
  constraint fiscal_product_map_revision_check check (revision > 0),
  constraint fiscal_product_map_actor_check check (length(actor) between 1 and 120),
  constraint fiscal_product_map_note_check check (note is null or length(note) between 1 and 300)
);

create table gestao.fiscal_product_map_history (
  id bigint generated always as identity (sequence name gestao.fiscal_product_map_history_id_seq),
  property_id uuid not null,
  category text not null,
  product_id uuid not null,
  catalog_version text not null,
  catalog_source_row integer not null,
  product_name text not null,
  status text not null,
  revision integer not null,
  actor text not null,
  note text,
  created_at timestamp with time zone not null default now(),
  constraint fiscal_product_map_history_pkey primary key (id),
  constraint fiscal_product_map_history_revision_key unique (property_id, category, product_id, revision),
  constraint fiscal_product_map_history_map_fkey foreign key (property_id, category, product_id)
    references gestao.fiscal_product_map(property_id, category, product_id) on delete restrict
);

create function gestao.guard_fiscal_product_map() returns trigger
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  if tg_op = 'INSERT' then
    if new.revision <> 1 then raise exception 'FISCAL_PRODUCT_MAP_CHANGED'; end if;
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;
  if old.property_id <> new.property_id or old.category <> new.category or old.product_id <> new.product_id
    or old.created_at <> new.created_at then
    raise exception 'FISCAL_PRODUCT_MAP_IMMUTABLE';
  end if;
  if new.revision <> old.revision + 1 then raise exception 'FISCAL_PRODUCT_MAP_CHANGED'; end if;
  new.updated_at := now();
  return new;
end $$;

create function gestao.record_fiscal_product_map_history() returns trigger
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  insert into gestao.fiscal_product_map_history(property_id, category, product_id, catalog_version,
    catalog_source_row, product_name, status, revision, actor, note)
  values(new.property_id, new.category, new.product_id, new.catalog_version,
    new.catalog_source_row, new.product_name, new.status, new.revision, new.actor, new.note);
  return new;
end $$;

create trigger fiscal_product_map_guard before insert or update on gestao.fiscal_product_map
  for each row execute function gestao.guard_fiscal_product_map();
create trigger fiscal_product_map_history_trigger after insert or update on gestao.fiscal_product_map
  for each row execute function gestao.record_fiscal_product_map_history();
create trigger fiscal_product_map_no_delete before delete on gestao.fiscal_product_map
  for each row execute function gestao.forbid_fiscal_row_change();
create trigger fiscal_product_map_history_immutable before update or delete on gestao.fiscal_product_map_history
  for each row execute function gestao.forbid_fiscal_row_change();


-- =====================================================================================================================
-- 3. Coleta de documentos da SEFAZ (Distribuicao DFe): cursor por fonte, documentos e execucoes
-- =====================================================================================================================

-- Uma linha por fonte. 'nfe' e 'cte' guardam aqui o NSU da Distribuicao DFe; 'nfse' usa esta linha so para a
-- trava de execucao e para o bloqueio (o NSU da NFS-e continua em gestao.fiscal_adn_cursors).
-- ult_nsu nunca volta. blocked_until e a proxima consulta permitida pela SEFAZ. gaps e a lista de lacunas
-- [{"from": "000000000000123", "to": "000000000000130"}] a preencher por consulta de NSU.
create table gestao.fiscal_dfe_cursors (
  property_id uuid not null,
  source text not null,
  ult_nsu text not null default '000000000000000',
  max_nsu text not null default '000000000000000',
  blocked_until timestamp with time zone,
  last_checked_at timestamp with time zone,
  last_status text,
  last_status_code text,
  last_message text,
  gaps jsonb not null default '[]'::jsonb,
  running_since timestamp with time zone,
  running_token uuid,
  revision bigint not null default 0,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint fiscal_dfe_cursors_pkey primary key (property_id, source),
  constraint fiscal_dfe_cursors_property_id_fkey foreign key (property_id) references gestao.properties(id) on delete restrict,
  constraint fiscal_dfe_cursors_source_check check (source in ('nfe', 'cte', 'nfse')),
  constraint fiscal_dfe_cursors_ult_nsu_check check (ult_nsu ~ '^[0-9]{15}$'),
  constraint fiscal_dfe_cursors_max_nsu_check check (max_nsu ~ '^[0-9]{15}$'),
  constraint fiscal_dfe_cursors_last_status_check check (last_status is null or last_status in ('ok', 'empty', 'partial', 'blocked', 'failed')),
  constraint fiscal_dfe_cursors_last_status_code_check check (last_status_code is null or length(last_status_code) between 1 and 40),
  constraint fiscal_dfe_cursors_last_message_check check (last_message is null or length(last_message) between 1 and 300),
  constraint fiscal_dfe_cursors_gaps_check check (jsonb_typeof(gaps) = 'array'),
  constraint fiscal_dfe_cursors_running_check check ((running_since is null) = (running_token is null)),
  constraint fiscal_dfe_cursors_revision_check check (revision >= 0)
);

-- Uma linha por documento recebido (por NSU). O original (gzip do XML) fica cifrado, no mesmo formato do acervo
-- da NFS-e (AES-256-GCM, tres colunas em base64 e SHA-256 do XML aberto). As colunas de metadado existem so para
-- listar, buscar e filtrar sem abrir o XML.
--   kind: 'summary' (resumo), 'full' (XML completo), 'event' (evento), 'unreadable' (nao foi possivel ler; guardado)
--   is_current: entre as linhas da mesma nota (summary/full), so a melhor fica true (completa vence resumo)
--   cancels_document: evento que cancela a nota (a nota passa a 'cancelled' e nunca volta)
--   manifestation_*: ciencia/confirmacao da operacao (NF-e); full_fetch_*: tentativas de buscar o XML completo
--   *_document / *_name: SO EMPRESA. Fora da cifra fica so CNPJ (14 digitos) e a razao social que veio junto dele.
--     CPF e nome de pessoa fisica nunca sao gravados em claro (nem mascarados): continuam so dentro do XML cifrado.
--     As constraints abaixo recusam CPF e nome sem CNPJ, e a funcao de gravacao descarta o que vier fora disso.
create table gestao.fiscal_dfe_documents (
  id uuid not null default gen_random_uuid(),
  property_id uuid not null,
  source text not null,
  nsu text not null,
  schema_name text not null,
  kind text not null,
  access_key text,
  model text,
  number bigint,
  series integer,
  issuer_document text,
  issuer_name text,
  recipient_document text,
  recipient_name text,
  taker_document text,
  taker_name text,
  issued_at timestamp with time zone,
  amount_cents bigint,
  situation text,
  event_type text,
  event_description text,
  cancels_document boolean not null default false,
  company_roles text[] not null default '{}'::text[],
  is_current boolean not null default true,
  manifestation_state text not null default 'none',
  manifestation_code text,
  manifestation_at timestamp with time zone,
  manifestation_attempts integer not null default 0,
  full_fetch_attempts integer not null default 0,
  full_fetch_at timestamp with time zone,
  payload_sha256 text not null,
  payload_ciphertext text not null,
  payload_iv text not null,
  payload_tag text not null,
  imported_at timestamp with time zone not null default now(),
  constraint fiscal_dfe_documents_pkey primary key (id),
  constraint fiscal_dfe_documents_property_id_source_nsu_key unique (property_id, source, nsu),
  constraint fiscal_dfe_documents_property_id_source_fkey foreign key (property_id, source)
    references gestao.fiscal_dfe_cursors(property_id, source) on delete restrict,
  constraint fiscal_dfe_documents_source_check check (source in ('nfe', 'cte')),
  constraint fiscal_dfe_documents_nsu_check check (nsu ~ '^[0-9]{15}$'),
  constraint fiscal_dfe_documents_schema_name_check check (length(schema_name) between 1 and 80),
  constraint fiscal_dfe_documents_kind_check check (kind in ('summary', 'full', 'event', 'unreadable')),
  constraint fiscal_dfe_documents_access_key_check check (access_key is null or access_key ~ '^[0-9]{44}$'),
  constraint fiscal_dfe_documents_access_key_required_check check (kind = 'unreadable' or access_key is not null),
  constraint fiscal_dfe_documents_model_check check (model is null or model ~ '^[0-9]{2}$'),
  constraint fiscal_dfe_documents_number_check check (number is null or number between 0 and 999999999),
  constraint fiscal_dfe_documents_series_check check (series is null or series between 0 and 999),
  constraint fiscal_dfe_documents_issuer_document_check check (issuer_document is null or issuer_document ~ '^[0-9]{14}$'),
  constraint fiscal_dfe_documents_issuer_name_check check (issuer_name is null or (issuer_document is not null and length(issuer_name) between 1 and 200)),
  constraint fiscal_dfe_documents_recipient_document_check check (recipient_document is null or recipient_document ~ '^[0-9]{14}$'),
  constraint fiscal_dfe_documents_recipient_name_check check (recipient_name is null or (recipient_document is not null and length(recipient_name) between 1 and 200)),
  constraint fiscal_dfe_documents_taker_document_check check (taker_document is null or taker_document ~ '^[0-9]{14}$'),
  constraint fiscal_dfe_documents_taker_name_check check (taker_name is null or (taker_document is not null and length(taker_name) between 1 and 200)),
  constraint fiscal_dfe_documents_amount_cents_check check (amount_cents is null or amount_cents between 0 and 9007199254740991),
  constraint fiscal_dfe_documents_situation_check check (situation is null or situation in ('authorized', 'cancelled', 'denied')),
  constraint fiscal_dfe_documents_situation_kind_check check ((kind in ('summary', 'full')) = (situation is not null)),
  constraint fiscal_dfe_documents_event_type_check check (event_type is null or length(event_type) between 1 and 20),
  constraint fiscal_dfe_documents_event_kind_check check ((kind = 'event') = (event_type is not null)),
  constraint fiscal_dfe_documents_event_description_check check (event_description is null or length(event_description) between 1 and 200),
  constraint fiscal_dfe_documents_cancels_document_check check (not cancels_document or kind = 'event'),
  constraint fiscal_dfe_documents_company_roles_check check (company_roles <@ array['issuer', 'recipient', 'taker', 'sender', 'shipper', 'receiver', 'carrier', 'other']::text[]),
  constraint fiscal_dfe_documents_manifestation_state_check check (manifestation_state in ('none', 'acknowledged', 'confirmed', 'failed', 'expired')),
  constraint fiscal_dfe_documents_manifestation_code_check check (manifestation_code is null or length(manifestation_code) between 1 and 40),
  constraint fiscal_dfe_documents_manifestation_attempts_check check (manifestation_attempts between 0 and 1000),
  constraint fiscal_dfe_documents_full_fetch_attempts_check check (full_fetch_attempts between 0 and 1000),
  constraint fiscal_dfe_documents_payload_sha256_check check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  constraint fiscal_dfe_documents_payload_ciphertext_check check (length(payload_ciphertext) between 24 and 8388608),
  constraint fiscal_dfe_documents_payload_iv_check check (length(payload_iv) between 16 and 24),
  constraint fiscal_dfe_documents_payload_tag_check check (length(payload_tag) between 16 and 32)
);

create index fiscal_dfe_documents_access_key_idx on gestao.fiscal_dfe_documents using btree (property_id, source, access_key, nsu);
create index fiscal_dfe_documents_list_idx on gestao.fiscal_dfe_documents using btree (property_id, source, issued_at desc nulls last, nsu desc)
  where is_current and kind in ('summary', 'full');
create index fiscal_dfe_documents_issuer_idx on gestao.fiscal_dfe_documents using btree (property_id, source, issuer_document)
  where is_current and kind in ('summary', 'full');
create index fiscal_dfe_documents_pending_idx on gestao.fiscal_dfe_documents using btree (property_id, source, issued_at)
  where is_current and kind = 'summary';

-- Diario das execucoes da coleta. O id da execucao e o token da trava.
create table gestao.fiscal_dfe_runs (
  id uuid not null default gen_random_uuid(),
  property_id uuid not null,
  source text not null,
  trigger_kind text not null,
  status text not null default 'running',
  actor text not null,
  started_at timestamp with time zone not null default now(),
  finished_at timestamp with time zone,
  documents integer not null default 0,
  batches integer not null default 0,
  status_code text,
  message text,
  ult_nsu_before text,
  ult_nsu_after text,
  constraint fiscal_dfe_runs_pkey primary key (id),
  constraint fiscal_dfe_runs_property_id_source_fkey foreign key (property_id, source)
    references gestao.fiscal_dfe_cursors(property_id, source) on delete restrict,
  constraint fiscal_dfe_runs_trigger_kind_check check (trigger_kind in ('cron', 'manual', 'opportunistic')),
  constraint fiscal_dfe_runs_status_check check (status in ('running', 'ok', 'empty', 'partial', 'blocked', 'failed', 'abandoned')),
  constraint fiscal_dfe_runs_finished_check check ((status = 'running') = (finished_at is null)),
  constraint fiscal_dfe_runs_actor_check check (length(actor) between 1 and 120),
  constraint fiscal_dfe_runs_documents_check check (documents >= 0),
  constraint fiscal_dfe_runs_batches_check check (batches >= 0),
  constraint fiscal_dfe_runs_status_code_check check (status_code is null or length(status_code) between 1 and 40),
  constraint fiscal_dfe_runs_message_check check (message is null or length(message) between 1 and 300),
  constraint fiscal_dfe_runs_ult_nsu_before_check check (ult_nsu_before is null or ult_nsu_before ~ '^[0-9]{15}$'),
  constraint fiscal_dfe_runs_ult_nsu_after_check check (ult_nsu_after is null or ult_nsu_after ~ '^[0-9]{15}$')
);

create index fiscal_dfe_runs_list_idx on gestao.fiscal_dfe_runs using btree (property_id, source, started_at desc);


-- Pede a trava de execucao de uma fonte. Uma execucao por fonte por vez; respeita blocked_until.
-- Trava parada ha mais de 10 minutos e tomada (a execucao anterior fica 'abandoned').
-- Falha fechada para 'nfe' e 'cte': a execucao abandonada pode ter consultado a SEFAZ e nao ter conseguido gravar o
-- tempo de espera que ela pediu. Na duvida, nao se consulta: o inicio dela passa a valer como ultima checagem e a
-- fonte fica bloqueada ate 65 minutos depois desse inicio (o mesmo intervalo que a aplicacao grava em blocked_until).
-- Para 'nfse' (portal nacional, sem essa regra de 1 hora) a trava parada so e tomada, como antes.
-- Devolve {"acquired": true, "token": ..., "ult_nsu": ..., "max_nsu": ..., "gaps": [...]} ou
-- {"acquired": false, "reason": "running" | "blocked", "running_since": ..., "blocked_until": ...}.
create function gestao.acquire_fiscal_dfe_run(target_property uuid, target_source text, trigger_name text,
    actor_name text) returns jsonb
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
declare
  cursor_row gestao.fiscal_dfe_cursors;
  run_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'FISCAL_FORBIDDEN'; end if;
  if target_property is null or not exists(select 1 from gestao.properties where id = target_property)
    or target_source is null or target_source not in ('nfe', 'cte', 'nfse')
    or trigger_name is null or trigger_name not in ('cron', 'manual', 'opportunistic')
    or actor_name is null or length(btrim(actor_name)) not between 1 and 120
    then raise exception 'FISCAL_DFE_INPUT_INVALID'; end if;
  insert into gestao.fiscal_dfe_cursors(property_id, source)
    values(target_property, target_source) on conflict do nothing;
  select * into cursor_row from gestao.fiscal_dfe_cursors
    where property_id = target_property and source = target_source for update;
  if cursor_row.running_since is not null and cursor_row.running_since > now() - interval '10 minutes' then
    return jsonb_build_object('acquired', false, 'reason', 'running', 'running_since', cursor_row.running_since,
      'blocked_until', cursor_row.blocked_until, 'last_checked_at', cursor_row.last_checked_at);
  end if;
  if cursor_row.running_token is not null then
    update gestao.fiscal_dfe_runs set status = 'abandoned', finished_at = now(), ult_nsu_after = cursor_row.ult_nsu
      where id = cursor_row.running_token and status = 'running';
    if target_source in ('nfe', 'cte') then
      -- vale mesmo quando esta chamada termina sem a trava: a funcao retorna normalmente e a gravacao fica
      update gestao.fiscal_dfe_cursors set running_since = null, running_token = null,
        last_checked_at = cursor_row.running_since, last_status = 'failed', last_status_code = 'ABANDONED',
        last_message = E'A \u00faltima busca n\u00e3o terminou. Por seguran\u00e7a, a pr\u00f3xima consulta espera cerca de uma hora.',
        blocked_until = case when blocked_until is null or blocked_until < cursor_row.running_since + interval '65 minutes'
          then cursor_row.running_since + interval '65 minutes' else blocked_until end,
        revision = revision + 1, updated_at = now()
        where property_id = target_property and source = target_source
        returning * into cursor_row;
    end if;
  end if;
  if cursor_row.blocked_until is not null and cursor_row.blocked_until > now() then
    return jsonb_build_object('acquired', false, 'reason', 'blocked', 'running_since', null,
      'blocked_until', cursor_row.blocked_until, 'last_checked_at', cursor_row.last_checked_at);
  end if;
  insert into gestao.fiscal_dfe_runs(property_id, source, trigger_kind, actor, ult_nsu_before)
    values(target_property, target_source, trigger_name, btrim(actor_name), cursor_row.ult_nsu)
    returning id into run_id;
  update gestao.fiscal_dfe_cursors set running_since = now(), running_token = run_id,
    revision = revision + 1, updated_at = now()
    where property_id = target_property and source = target_source;
  return jsonb_build_object('acquired', true, 'token', run_id, 'ult_nsu', cursor_row.ult_nsu,
    'max_nsu', cursor_row.max_nsu, 'gaps', cursor_row.gaps, 'blocked_until', cursor_row.blocked_until,
    'last_checked_at', cursor_row.last_checked_at);
end $$;

-- Solta a trava e fecha a execucao. outcome (objeto json; chaves desconhecidas sao recusadas):
--   status ('ok' | 'empty' | 'partial' | 'blocked' | 'failed'), status_code, message, blocked_until (data e hora ISO),
--   documents, batches
-- blocked_until nunca encurta: vale o maior entre o que ja estava gravado e o informado.
-- Devolve false (sem mexer no cursor) quando a trava ja nao pertence a este token.
create function gestao.release_fiscal_dfe_run(target_property uuid, target_source text, run_token uuid,
    outcome jsonb) returns boolean
  language plpgsql security definer
  set search_path to 'gestao'
  as $_$
declare
  cursor_row gestao.fiscal_dfe_cursors;
  next_blocked timestamp with time zone;
begin
  if auth.role() <> 'service_role' then raise exception 'FISCAL_FORBIDDEN'; end if;
  if target_property is null or target_source is null or target_source not in ('nfe', 'cte', 'nfse')
    or run_token is null or outcome is null or jsonb_typeof(outcome) <> 'object'
    or exists(select 1 from jsonb_object_keys(outcome) as k(name) where k.name not in (
      'status', 'status_code', 'message', 'blocked_until', 'documents', 'batches'))
    or coalesce(outcome->>'status', '') not in ('ok', 'empty', 'partial', 'blocked', 'failed')
    or (outcome ? 'status_code' and outcome->>'status_code' is not null and length(outcome->>'status_code') not between 1 and 40)
    or (outcome ? 'message' and outcome->>'message' is not null and length(outcome->>'message') not between 1 and 300)
    or (outcome ? 'blocked_until' and outcome->>'blocked_until' is not null
      and (outcome->>'blocked_until') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}')
    or (outcome ? 'documents' and coalesce(outcome->>'documents', '') !~ '^[0-9]{1,6}$')
    or (outcome ? 'batches' and coalesce(outcome->>'batches', '') !~ '^[0-9]{1,6}$')
    then raise exception 'FISCAL_DFE_INPUT_INVALID'; end if;
  select * into cursor_row from gestao.fiscal_dfe_cursors
    where property_id = target_property and source = target_source for update;
  if not found or cursor_row.running_token is distinct from run_token then
    return false;
  end if;
  next_blocked := (outcome->>'blocked_until')::timestamptz;
  update gestao.fiscal_dfe_runs set status = outcome->>'status', finished_at = now(),
    status_code = outcome->>'status_code', message = outcome->>'message',
    documents = coalesce((outcome->>'documents')::integer, 0), batches = coalesce((outcome->>'batches')::integer, 0),
    ult_nsu_after = cursor_row.ult_nsu
    where id = run_token and status = 'running';
  update gestao.fiscal_dfe_cursors set running_since = null, running_token = null,
    last_checked_at = now(), last_status = outcome->>'status', last_status_code = outcome->>'status_code',
    last_message = outcome->>'message',
    blocked_until = case when next_blocked is null then blocked_until
      when blocked_until is null or next_blocked > blocked_until then next_blocked else blocked_until end,
    revision = revision + 1, updated_at = now()
    where property_id = target_property and source = target_source;
  return true;
end $_$;

-- Grava um lote da Distribuicao DFe e move o cursor na MESMA transacao. So quem tem a trava grava.
-- cursor_changes (objeto json; chaves desconhecidas sao recusadas):
--   ult_nsu, max_nsu (15 digitos; so sobem, nunca voltam), gaps (lista nova de lacunas), blocked_until (ISO; so aumenta)
-- payload: lista de ate 100 documentos, cada um com
--   nsu, schema_name, kind, access_key, model, number, series, issuer_document, issuer_name, recipient_document,
--   recipient_name, taker_document, taker_name, issued_at, amount_cents, situation, event_type, event_description,
--   cancels_document, company_roles, payload_sha256, payload_ciphertext, payload_iv, payload_tag
-- Documento ja gravado (mesmo NSU) e ignorado. Regras mantidas aqui: nota completa nunca volta a resumo
-- (is_current) e nota cancelada nunca volta a autorizada. Dos participantes (emitente, destinatario, tomador) so
-- CNPJ e razao social sao gravados; CPF e nome de pessoa fisica sao descartados aqui mesmo que a aplicacao os mande.
-- Devolve {"ult_nsu": ..., "max_nsu": ..., "inserted": n, "duplicates": n}.
create function gestao.ingest_fiscal_dfe_batch(target_property uuid, target_source text, run_token uuid,
    expected_ult_nsu text, cursor_changes jsonb, payload jsonb) returns jsonb
  language plpgsql security definer
  set search_path to 'gestao'
  as $_$
declare
  cursor_row gestao.fiscal_dfe_cursors;
  entry jsonb;
  gap jsonb;
  next_ult text;
  next_max text;
  next_gaps jsonb;
  next_blocked timestamp with time zone;
  entry_kind text;
  entry_key text;
  entry_situation text;
  new_id uuid;
  best_id uuid;
  previous_row gestao.fiscal_dfe_documents;
  inserted_count integer := 0;
  duplicate_count integer := 0;
begin
  if auth.role() <> 'service_role' then raise exception 'FISCAL_FORBIDDEN'; end if;
  if target_property is null or target_source is null or target_source not in ('nfe', 'cte')
    or run_token is null
    or expected_ult_nsu is null or expected_ult_nsu !~ '^[0-9]{15}$'
    or cursor_changes is null or jsonb_typeof(cursor_changes) <> 'object'
    or exists(select 1 from jsonb_object_keys(cursor_changes) as k(name) where k.name not in (
      'ult_nsu', 'max_nsu', 'gaps', 'blocked_until'))
    or (cursor_changes ? 'ult_nsu' and coalesce(cursor_changes->>'ult_nsu', '') !~ '^[0-9]{15}$')
    or (cursor_changes ? 'max_nsu' and coalesce(cursor_changes->>'max_nsu', '') !~ '^[0-9]{15}$')
    or (cursor_changes ? 'gaps' and (jsonb_typeof(cursor_changes->'gaps') <> 'array'
      or jsonb_array_length(cursor_changes->'gaps') > 500))
    or (cursor_changes ? 'blocked_until' and cursor_changes->>'blocked_until' is not null
      and (cursor_changes->>'blocked_until') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}')
    or payload is null or jsonb_typeof(payload) <> 'array'
    then raise exception 'FISCAL_BATCH_INVALID'; end if;
  if jsonb_array_length(payload) > 100 then raise exception 'FISCAL_BATCH_LIMIT'; end if;

  select * into cursor_row from gestao.fiscal_dfe_cursors
    where property_id = target_property and source = target_source for update;
  if not found or cursor_row.running_token is distinct from run_token then
    raise exception 'FISCAL_DFE_LOCK_LOST';
  end if;
  if cursor_row.ult_nsu <> expected_ult_nsu then raise exception 'FISCAL_CURSOR_CONFLICT'; end if;

  -- o cursor so sobe (texto de 15 digitos com zeros: a ordem do texto e a ordem do numero)
  next_ult := cursor_row.ult_nsu;
  if cursor_changes ? 'ult_nsu' and (cursor_changes->>'ult_nsu') > next_ult then
    next_ult := cursor_changes->>'ult_nsu';
  end if;
  next_max := cursor_row.max_nsu;
  if cursor_changes ? 'max_nsu' and (cursor_changes->>'max_nsu') > next_max then
    next_max := cursor_changes->>'max_nsu';
  end if;
  if next_ult > next_max then next_max := next_ult; end if;
  next_gaps := cursor_row.gaps;
  if cursor_changes ? 'gaps' then
    for gap in select value from jsonb_array_elements(cursor_changes->'gaps') loop
      if jsonb_typeof(gap) <> 'object'
        or coalesce(gap->>'from', '') !~ '^[0-9]{15}$' or coalesce(gap->>'to', '') !~ '^[0-9]{15}$'
        or (gap->>'from') > (gap->>'to') or (gap->>'to') > next_ult then
        raise exception 'FISCAL_GAPS_INVALID';
      end if;
    end loop;
    next_gaps := cursor_changes->'gaps';
  end if;
  next_blocked := (cursor_changes->>'blocked_until')::timestamptz;

  for entry in select value from jsonb_array_elements(payload) loop
    if jsonb_typeof(entry) <> 'object'
      or coalesce(entry->>'nsu', '') !~ '^[0-9]{15}$'
      or coalesce(length(entry->>'schema_name'), 0) not between 1 and 80
      or coalesce(entry->>'kind', '') not in ('summary', 'full', 'event', 'unreadable')
      or (entry->>'access_key' is not null and (entry->>'access_key') !~ '^[0-9]{44}$')
      or (entry->>'number' is not null and (entry->>'number') !~ '^[0-9]{1,9}$')
      or (entry->>'series' is not null and (entry->>'series') !~ '^[0-9]{1,3}$')
      or (entry->>'amount_cents' is not null and (entry->>'amount_cents') !~ '^[0-9]{1,16}$')
      or (entry->>'issued_at' is not null and (entry->>'issued_at') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}')
      or (entry ? 'cancels_document' and jsonb_typeof(entry->'cancels_document') not in ('boolean', 'null'))
      or (entry ? 'company_roles' and jsonb_typeof(entry->'company_roles') not in ('array', 'null'))
      or coalesce(entry->>'payload_sha256', '') !~ '^[0-9a-f]{64}$'
      or entry->>'payload_ciphertext' is null or entry->>'payload_iv' is null or entry->>'payload_tag' is null
      then raise exception 'FISCAL_ENTRY_INVALID'; end if;
    entry_kind := entry->>'kind';
    entry_key := entry->>'access_key';
    entry_situation := entry->>'situation';
    previous_row := null;
    if entry_kind in ('summary', 'full') then
      if entry_key is null or entry_situation is null then raise exception 'FISCAL_ENTRY_INVALID'; end if;
      select * into previous_row from gestao.fiscal_dfe_documents d
        where d.property_id = target_property and d.source = target_source and d.access_key = entry_key
          and d.kind in ('summary', 'full')
        order by d.is_current desc, d.nsu desc limit 1;
      -- nota cancelada nunca volta a autorizada: vale o evento ja recebido e o que ja estava gravado
      if entry_situation <> 'cancelled' and (
        exists(select 1 from gestao.fiscal_dfe_documents d
          where d.property_id = target_property and d.source = target_source and d.access_key = entry_key
            and d.kind in ('summary', 'full') and d.situation = 'cancelled')
        or exists(select 1 from gestao.fiscal_dfe_documents d
          where d.property_id = target_property and d.source = target_source and d.access_key = entry_key
            and d.kind = 'event' and d.cancels_document)) then
        entry_situation := 'cancelled';
      end if;
    end if;

    new_id := null;
    insert into gestao.fiscal_dfe_documents(property_id, source, nsu, schema_name, kind, access_key, model, number,
      series, issuer_document, issuer_name, recipient_document, recipient_name, taker_document, taker_name, issued_at,
      amount_cents, situation, event_type, event_description, cancels_document, company_roles,
      manifestation_state, manifestation_code, manifestation_at, manifestation_attempts, full_fetch_attempts,
      full_fetch_at, payload_sha256, payload_ciphertext, payload_iv, payload_tag)
    values(target_property, target_source, entry->>'nsu', entry->>'schema_name', entry_kind, entry_key,
      entry->>'model', (entry->>'number')::bigint, (entry->>'series')::integer,
      -- so empresa fica em claro: documento que nao e CNPJ (CPF, por exemplo) e o nome que veio com ele sao descartados
      case when (entry->>'issuer_document') ~ '^[0-9]{14}$' then entry->>'issuer_document' end,
      case when (entry->>'issuer_document') ~ '^[0-9]{14}$' then nullif(left(entry->>'issuer_name', 200), '') end,
      case when (entry->>'recipient_document') ~ '^[0-9]{14}$' then entry->>'recipient_document' end,
      case when (entry->>'recipient_document') ~ '^[0-9]{14}$' then nullif(left(entry->>'recipient_name', 200), '') end,
      case when (entry->>'taker_document') ~ '^[0-9]{14}$' then entry->>'taker_document' end,
      case when (entry->>'taker_document') ~ '^[0-9]{14}$' then nullif(left(entry->>'taker_name', 200), '') end,
      (entry->>'issued_at')::timestamptz,
      (entry->>'amount_cents')::bigint, entry_situation, entry->>'event_type', entry->>'event_description',
      coalesce((entry->>'cancels_document')::boolean, false),
      case when jsonb_typeof(entry->'company_roles') = 'array'
        then array(select jsonb_array_elements_text(entry->'company_roles')) else '{}'::text[] end,
      coalesce(previous_row.manifestation_state, 'none'), previous_row.manifestation_code,
      previous_row.manifestation_at, coalesce(previous_row.manifestation_attempts, 0),
      coalesce(previous_row.full_fetch_attempts, 0), previous_row.full_fetch_at,
      entry->>'payload_sha256', entry->>'payload_ciphertext', entry->>'payload_iv', entry->>'payload_tag')
    on conflict (property_id, source, nsu) do nothing
    returning id into new_id;
    if new_id is null then
      duplicate_count := duplicate_count + 1;
      continue;
    end if;
    inserted_count := inserted_count + 1;

    if entry_kind in ('summary', 'full') then
      -- entre as linhas da mesma nota: completa vence resumo; no empate, o NSU mais alto
      select d.id into best_id from gestao.fiscal_dfe_documents d
        where d.property_id = target_property and d.source = target_source and d.access_key = entry_key
          and d.kind in ('summary', 'full')
        order by (d.kind = 'full') desc, d.nsu desc limit 1;
      update gestao.fiscal_dfe_documents d set is_current = (d.id = best_id)
        where d.property_id = target_property and d.source = target_source and d.access_key = entry_key
          and d.kind in ('summary', 'full') and d.is_current <> (d.id = best_id);
      if entry_situation = 'cancelled' then
        update gestao.fiscal_dfe_documents d set situation = 'cancelled'
          where d.property_id = target_property and d.source = target_source and d.access_key = entry_key
            and d.kind in ('summary', 'full') and d.situation <> 'cancelled';
      end if;
    elsif entry_kind = 'event' and coalesce((entry->>'cancels_document')::boolean, false) then
      update gestao.fiscal_dfe_documents d set situation = 'cancelled'
        where d.property_id = target_property and d.source = target_source and d.access_key = entry_key
          and d.kind in ('summary', 'full') and d.situation <> 'cancelled';
    end if;
  end loop;

  update gestao.fiscal_dfe_cursors set ult_nsu = next_ult, max_nsu = next_max, gaps = next_gaps,
    blocked_until = case when next_blocked is null then blocked_until
      when blocked_until is null or next_blocked > blocked_until then next_blocked else blocked_until end,
    revision = revision + 1, updated_at = now()
    where property_id = target_property and source = target_source;
  return jsonb_build_object('ult_nsu', next_ult, 'max_nsu', next_max, 'inserted', inserted_count,
    'duplicates', duplicate_count);
end $_$;


-- =====================================================================================================================
-- 4. D4: a nota de hospedagem (NFS-e) pode nascer so com a hospedagem
-- =====================================================================================================================
-- Unica mudanca em objeto que ja existia. O gatilho reservation_invoice_guard continua o mesmo e continua
-- apontando para esta funcao; so o corpo muda, em dois pontos:
--   (a) ao reabrir uma nota cancelada (cancelled -> draft) o scope NAO e mais forcado para 'total': vale o que a
--       aplicacao gravar. Numero novo de DPS e number nulo continuam;
--   (b) depois de enviada (submitting, unknown, issued) o scope passa a ser imutavel, como o valor e o hash.
-- O banco NAO escolhe o scope: aceita os dois valores ja permitidos pela coluna, 'total' (nota com o consumo
-- dentro) e 'lodging_only' (consumo em NFC-e), em nota nova e em nota reaberta. Quem decide caso a caso e a regra
-- unica de "onde o consumo sai" da aplicacao: enquanto a NFC-e nao esta ligada em producao a nota continua 'total';
-- com ela ligada, a nota nova e 'lodging_only'. A coluna, a constraint reservation_invoices_scope_check e o
-- valor padrao ('total') ficam como estao no baseline.
-- Notas ja existentes nao mudam: nenhuma linha e lida nem escrita aqui. Dono, search_path vazio e privilegios da
-- funcao ficam como estavam (create or replace preserva). A guarda de md5 do 02 so roda na aplicacao original do
-- baseline; depois desta migration a linha 29 do 03 (md5 das funcoes) deixa de bater, e isso e esperado.
create or replace function gestao.audit_reservation_invoice() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
begin
  if tg_op = 'UPDATE' then
    if old.property_id <> new.property_id or old.reservation_external_id <> new.reservation_external_id
      or old.dps_number <> new.dps_number or (old.status = 'issued' and new.status <> 'cancelled') or new.revision <> old.revision + 1 then
      raise exception 'INVOICE_IMMUTABLE';
    end if;
    if not ((old.status in ('draft','rejected') and new.status in ('draft','submitting'))
      or (old.status in ('submitting','unknown') and new.status in ('unknown','rejected','issued'))
      or (old.status='issued' and new.status='cancelled') or (old.status='cancelled' and new.status='draft')) then
      raise exception 'INVOICE_TRANSITION_INVALID';
    end if;
    if old.status in ('submitting','unknown','issued') and (new.amount_cents <> old.amount_cents or new.snapshot_hash <> old.snapshot_hash
      or new.scope <> old.scope) then
      raise exception 'INVOICE_SUBMITTED_IMMUTABLE';
    end if;
    if old.status='cancelled' and new.status='draft' then
      new.dps_number := nextval('gestao.reservation_invoices_dps_number_seq');
      new.number := null;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;


-- =====================================================================================================================
-- 5. RLS, privilegios e comentarios
-- =====================================================================================================================

alter table gestao.nfce_numbering enable row level security;
alter table gestao.nfce_documents enable row level security;
alter table gestao.nfce_document_events enable row level security;
alter table gestao.fiscal_product_map enable row level security;
alter table gestao.fiscal_product_map_history enable row level security;
alter table gestao.fiscal_dfe_cursors enable row level security;
alter table gestao.fiscal_dfe_documents enable row level security;
alter table gestao.fiscal_dfe_runs enable row level security;

-- nada para PUBLIC, anon e authenticated (funcao nova nasce com EXECUTE para PUBLIC: o revoke abaixo tira)
revoke all on table gestao.nfce_numbering, gestao.nfce_documents, gestao.nfce_document_events,
  gestao.fiscal_product_map, gestao.fiscal_product_map_history, gestao.fiscal_dfe_cursors,
  gestao.fiscal_dfe_documents, gestao.fiscal_dfe_runs from public, anon, authenticated, service_role;
revoke all on sequence gestao.nfce_document_events_id_seq, gestao.fiscal_product_map_history_id_seq
  from public, anon, authenticated, service_role;
revoke all on function gestao.forbid_fiscal_row_change() from public, anon, authenticated, service_role;
revoke all on function gestao.guard_nfce_document() from public, anon, authenticated, service_role;
revoke all on function gestao.record_nfce_document_event() from public, anon, authenticated, service_role;
revoke all on function gestao.guard_fiscal_product_map() from public, anon, authenticated, service_role;
revoke all on function gestao.record_fiscal_product_map_history() from public, anon, authenticated, service_role;
revoke all on function gestao.configure_nfce_numbering(uuid, text, integer, bigint, text) from public, anon, authenticated;
revoke all on function gestao.review_nfce_number(uuid, text, integer, bigint, text, text) from public, anon, authenticated;
revoke all on function gestao.reserve_nfce_document(uuid, text, integer, uuid, jsonb, text) from public, anon, authenticated;
revoke all on function gestao.transition_nfce_document(uuid, uuid, integer, text, jsonb, text) from public, anon, authenticated;
revoke all on function gestao.acquire_fiscal_dfe_run(uuid, text, text, text) from public, anon, authenticated;
revoke all on function gestao.release_fiscal_dfe_run(uuid, text, uuid, jsonb) from public, anon, authenticated;
revoke all on function gestao.ingest_fiscal_dfe_batch(uuid, text, uuid, text, jsonb, jsonb) from public, anon, authenticated;

-- service_role: leitura em tudo; escrita so por funcao, menos onde o gatilho ja guarda a regra
grant select on table gestao.nfce_numbering to service_role;
grant select on table gestao.nfce_documents to service_role;
grant select on table gestao.nfce_document_events to service_role;
grant select, insert, update on table gestao.fiscal_product_map to service_role;
grant select on table gestao.fiscal_product_map_history to service_role;
grant select on table gestao.fiscal_dfe_cursors to service_role;
grant select on table gestao.fiscal_dfe_documents to service_role;
grant update (manifestation_state, manifestation_code, manifestation_at, manifestation_attempts,
  full_fetch_attempts, full_fetch_at) on table gestao.fiscal_dfe_documents to service_role;
grant select on table gestao.fiscal_dfe_runs to service_role;
grant all on function gestao.configure_nfce_numbering(uuid, text, integer, bigint, text) to service_role;
grant all on function gestao.review_nfce_number(uuid, text, integer, bigint, text, text) to service_role;
grant all on function gestao.reserve_nfce_document(uuid, text, integer, uuid, jsonb, text) to service_role;
grant all on function gestao.transition_nfce_document(uuid, uuid, integer, text, jsonb, text) to service_role;
grant all on function gestao.acquire_fiscal_dfe_run(uuid, text, text, text) to service_role;
grant all on function gestao.release_fiscal_dfe_run(uuid, text, uuid, jsonb) to service_role;
grant all on function gestao.ingest_fiscal_dfe_batch(uuid, text, uuid, text, jsonb, jsonb) to service_role;

comment on table gestao.nfce_numbering is 'NFC-e: ultimo numero reservado por propriedade, ambiente e serie. So muda por funcao.';
comment on table gestao.nfce_documents is 'NFC-e: uma linha por tentativa de emissao de uma conta de consumo. Conteudo sensivel so em sealed_payload (cifrado).';
comment on table gestao.nfce_document_events is 'NFC-e: historico imutavel de gestao.nfce_documents, gravado por gatilho.';
comment on table gestao.fiscal_product_map is 'Vinculo aprovado por pessoa entre produto do bar/frigobar e linha do catalogo contabil.';
comment on table gestao.fiscal_product_map_history is 'Historico imutavel de gestao.fiscal_product_map, gravado por gatilho.';
comment on table gestao.fiscal_dfe_cursors is 'Coleta SEFAZ: cursor, bloqueio e trava de execucao por fonte. ult_nsu nunca volta.';
comment on table gestao.fiscal_dfe_documents is 'Coleta SEFAZ: NF-e e CT-e recebidos, um por NSU, com o original cifrado.';
comment on table gestao.fiscal_dfe_runs is 'Coleta SEFAZ: diario das execucoes. O id e o token da trava.';

-- ultima guarda: aborta tudo se o texto das funcoes entrou com fim de linha do Windows
do $guarda$
declare
  v_com_cr bigint;
begin
  select count(*) into v_com_cr from pg_proc p
    where p.pronamespace = 'gestao'::regnamespace and position(chr(13) in p.prosrc) > 0;
  if v_com_cr > 0 then
    raise exception 'GESTAO_04_FIM_DE_LINHA: % funcao(oes) entraram com CR (fim de linha do Windows); transacao abortada, nada foi criado. Aplicar o conteudo do git, conferido por SHA-256', v_com_cr;
  end if;
end
$guarda$;

commit;
