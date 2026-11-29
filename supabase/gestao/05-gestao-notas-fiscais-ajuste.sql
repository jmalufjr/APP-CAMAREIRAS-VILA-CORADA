-- 05-gestao-notas-fiscais-ajuste.sql
-- Area Gestao: AJUSTE da migration das notas fiscais. ARQUIVO ESCRITO A MAO (nao sai do gerador do baseline).
-- Leva um banco que recebeu a PRIMEIRA versao do 04-gestao-notas-fiscais.sql (a do commit 4915cdd) ao estado do 04
-- revisado, sem reaplicar o 04 (que criaria as tabelas de novo e por isso para em GESTAO_04_JA_APLICADA).
-- Roda num banco em que as tabelas do 04 JA TEM DADOS (notas de teste, nota de verdade, numeracao, vinculos, coleta).
--
-- O que faz, sempre e so dentro do schema gestao:
--   1. acrescenta 2 colunas em gestao.nfce_numbering: retired_numbers (bigint[]) e retry_grants (jsonb), as duas
--      "not null" com valor padrao constante ('{}'): o Postgres NAO reescreve a tabela nem toca nas linhas;
--   2. acrescenta a constraint nfce_numbering_retry_grants_check (retry_grants tem de ser um objeto json);
--   3. troca o corpo de 3 funcoes (assinatura, dono, security definer e search_path ficam como estavam):
--      gestao.guard_nfce_document, gestao.reserve_nfce_document e gestao.transition_nfce_document;
--   4. cria a funcao gestao.review_nfce_number (a decisao de pessoa sobre o numero recusado 3 vezes);
--   5. repete os revoke/grant do 04 para essas 4 funcoes (funcao nova nasce aberta para PUBLIC: o revoke fecha);
--   6. confere o resultado e desfaz tudo se algo nao bater.
-- O que NAO faz: nao toca em public, auth nem storage; nao altera e nao apaga linha de nenhuma tabela; nao cria
--   tabela, indice nem gatilho; nao usa SQL montado em texto; nao muda "Exposed schemas".
-- Unica leitura de linha: ao criar a constraint (item 2), o Postgres confere as linhas que ja existem em
--   gestao.nfce_numbering, numa passada pela tabela (uma linha por serie), sob a trava do "alter table". Isso so
--   acontece na primeira aplicacao. As guardas leem so o catalogo; nenhuma outra tabela e lida.
-- Diferenca que sobra para um banco que nasceu do 04 revisado: so nas 2 colunas novas, e so duas coisas.
--   (a) a POSICAO: aqui elas ficam no fim de gestao.nfce_numbering (la ficam antes de revision);
--   (b) a marca interna do Postgres de que o valor padrao vale para as linhas que ja existiam
--       (pg_attribute.atthasmissing = true, com '{}' em attmissingval). E ela que dispensa regravar as linhas.
--   Nada depende disso: as funcoes e a aplicacao usam as colunas pelo nome, e as linhas antigas leem '{}' nas duas.
-- Travas: os "alter table" pedem uma trava exclusiva curta em gestao.nfce_numbering (poucas linhas). O
--   "lock_timeout" abaixo faz o ajuste DESISTIR em vez de ficar na fila se uma emissao estiver segurando a tabela.
--
-- IDEMPOTENTE: pode rodar de novo (coluna com "if not exists", constraint so se faltar, "create or replace"). Num
-- banco que nasceu do 04 revisado nao muda nada: e inofensivo, mas tambem nao e necessario.
--
-- COMO APLICAR: o arquivo ja abre e fecha a propria transacao (begin; ... commit;). Aplicar o conteudo que esta no
-- git (fim de linha LF), nunca a copia de trabalho de um clone do Windows. Ver README.md, secao "Ajuste 05".
-- ANTES de aplicar, rodar 05-gestao-notas-fiscais-ajuste-verificacao.sql e ler a linha 38: serie listada ali para
-- com NFCE_NUMBER_REVIEW assim que este arquivo confirmar, e o codigo publicado antes da revisao nao sabe resolver
-- (mostra erro generico); nesse caso publicar o codigo novo logo em seguida.
-- Depois de aplicar, rodar 05-gestao-notas-fiscais-ajuste-verificacao.sql e 04-gestao-notas-fiscais-verificacao.sql.
begin;
set local client_encoding = 'UTF8';
set local search_path = '';
set local lock_timeout = '10s';
set local gestao.transacao_do_05 = 'aberta';

do $guarda$
begin
  -- guarda de banco certo (so leitura de catalogo), a mesma do 04: este arquivo nunca roda no banco do sistema de origem
  if to_regclass('public.ota_settlement_batches') is not null or to_regclass('public.profiles') is null then
    raise exception 'GESTAO_BANCO_ERRADO (05): este nao e um banco do sistema hospedeiro; nada foi feito';
  end if;
  if to_regclass('public.room_bills') is null and coalesce(current_setting('gestao.guarda_sem_room_bills', true), '') <> 'sim' then
    raise exception 'GESTAO_BANCO_ERRADO (05): falta a tabela room_bills do sistema hospedeiro; nada foi feito (em banco de estrutura antiga: set local gestao.guarda_sem_room_bills = ''sim'' na mesma transacao)';
  end if;
  -- fora de transacao o "set local" acima nao vale: a marca nao chega aqui
  if coalesce(current_setting('gestao.transacao_do_05', true), '') <> 'aberta' then
    raise exception 'GESTAO_05_FORA_DE_TRANSACAO: aplicar o arquivo inteiro, com o begin e o commit dele; nada foi feito';
  end if;
  -- o 04 (primeira versao ou revisado) tem de estar aplicado: as 8 tabelas dele existem
  if to_regnamespace('gestao') is null
    or to_regclass('gestao.nfce_numbering') is null or to_regclass('gestao.nfce_documents') is null
    or to_regclass('gestao.nfce_document_events') is null or to_regclass('gestao.fiscal_product_map') is null
    or to_regclass('gestao.fiscal_product_map_history') is null or to_regclass('gestao.fiscal_dfe_cursors') is null
    or to_regclass('gestao.fiscal_dfe_documents') is null or to_regclass('gestao.fiscal_dfe_runs') is null then
    raise exception 'GESTAO_05_SEM_04: o 04-gestao-notas-fiscais.sql nao esta aplicado neste banco; nada foi feito (banco novo: aplicar o 04 revisado, que ja traz este ajuste)';
  end if;
  -- o dono de tudo em gestao e o papel postgres (ver README.md); o arquivo nao troca dono de nada
  if current_user <> 'postgres' then
    raise exception 'GESTAO_05_PAPEL_ERRADO: a sessao esta como %, e o dono do schema tem de ser postgres; nada foi feito', current_user;
  end if;
  -- as 3 funcoes que este arquivo troca tem de ser exatamente as da primeira versao do 04 ou ja as do 04 revisado
  -- (segunda aplicacao deste arquivo, ou banco que nasceu do 04 revisado). Qualquer outro texto: parar e entender.
  if (select count(*) from pg_proc p where p.pronamespace = 'gestao'::regnamespace
        and p.proname in ('guard_nfce_document', 'reserve_nfce_document', 'transition_nfce_document')) <> 3
    or (select count(*) from pg_proc p where p.pronamespace = 'gestao'::regnamespace
        and ((p.proname = 'guard_nfce_document'
            and md5(p.prosrc) in ('e7662a8846c72d391f2885780612338e', '85de452ef6344514345825c3c9d26415'))
          or (p.proname = 'reserve_nfce_document'
            and md5(p.prosrc) in ('7b9b28fff0d453d44ec1b6c5eb7e2417', 'c470a12f66c6440d874dd617afc722dd'))
          or (p.proname = 'transition_nfce_document'
            and md5(p.prosrc) in ('5dc51aaa2846dd18c799777a0a7ec8e2', '553913f5290a1e64c9fb5b625e65d142')))) <> 3 then
    raise exception 'GESTAO_05_FUNCAO_INESPERADA: guard_nfce_document, reserve_nfce_document ou transition_nfce_document nao e a do 04 (nem a da primeira versao, nem a revisada); nada foi feito';
  end if;
  -- se a funcao nova ja existe, tem de ser exatamente a do 04 revisado
  if exists (select 1 from pg_proc p where p.pronamespace = 'gestao'::regnamespace and p.proname = 'review_nfce_number'
      and md5(p.prosrc) <> '5fdfc146204a8fa47842c5a3710ac428') then
    raise exception 'GESTAO_05_FUNCAO_INESPERADA: gestao.review_nfce_number ja existe com outro texto; nada foi feito';
  end if;
end
$guarda$;


-- =====================================================================================================================
-- 1. gestao.nfce_numbering: as 2 colunas da decisao de pessoa sobre numero recusado
-- =====================================================================================================================
-- retired_numbers: numeros que uma PESSOA decidiu pular (ficam sem nota; a regularizar com a contabilidade).
-- retry_grants: tentativas a mais que uma PESSOA liberou para um numero recusado varias vezes ({"numero": quantidade}).
-- As duas colunas so mudam por gestao.review_nfce_number. Valor padrao constante: as linhas que ja existem passam a
-- mostrar '{}' sem serem regravadas. O service_role continua so com leitura na tabela (o SELECT que ele ja tem vale
-- para as colunas novas); nenhum privilegio de tabela muda aqui.
alter table gestao.nfce_numbering add column if not exists retired_numbers bigint[] not null default '{}';
alter table gestao.nfce_numbering add column if not exists retry_grants jsonb not null default '{}';

-- constraint so se ainda nao existir (SQL estatico: nada e montado em texto)
do $ajuste$
begin
  if not exists (select 1 from pg_constraint k
      where k.conrelid = 'gestao.nfce_numbering'::regclass and k.conname = 'nfce_numbering_retry_grants_check') then
    alter table gestao.nfce_numbering
      add constraint nfce_numbering_retry_grants_check check (jsonb_typeof(retry_grants) = 'object');
  end if;
end
$ajuste$;


-- =====================================================================================================================
-- 2. Funcoes: os corpos abaixo sao os do 04 revisado, byte a byte
-- =====================================================================================================================

-- Maquina de estados da NFC-e. O que muda: a nota JA cancelada passa a aceitar cancelled -> cancelled, e so para
-- completar o conteudo cifrado (o documento de guarda do cancelamento); data, protocolo e motivo nao mudam.
-- O gatilho nfce_document_guard continua o mesmo e continua apontando para esta funcao.
create or replace function gestao.guard_nfce_document() returns trigger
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

-- Reserva do proximo numero. O que muda: um numero que ja foi TRANSMITIDO, recusado e liberado 3 vezes NAO e mais
-- pulado em silencio: a reserva falha com NFCE_NUMBER_REVIEW:<numero> e nada e emitido na serie ate uma PESSOA
-- decidir por gestao.review_nfce_number. Numero pulado por pessoa (retired_numbers) sai da fila; tentativas
-- liberadas por pessoa (retry_grants) somam ao limite; recusa NOT_SENT (nada saiu para a SEFAZ) nao conta.
create or replace function gestao.reserve_nfce_document(target_property uuid, target_environment text, target_series integer,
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

-- FUNCAO NOVA. Decisao de PESSOA sobre um numero que a reserva recusou com NFCE_NUMBER_REVIEW (recusado 3 vezes
-- depois de transmitido). decision = 'retry': libera mais 3 tentativas com o mesmo numero (a recusa era do conteudo
-- e ja foi corrigida). decision = 'retire': o numero sai da fila e fica sem nota (quebra de sequencia a regularizar
-- com a contabilidade). So vale para numero liberado, sem nota viva e que ja atingiu o limite.
-- Devolve o total de tentativas que o numero passa a poder ter (0 quando foi pulado).
create or replace function gestao.review_nfce_number(target_property uuid, target_environment text, target_series integer,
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

-- Unica porta de mudanca de estado da NFC-e. O que muda: nota JA cancelada aceita so sealed_payload (para completar
-- o documento de guarda do cancelamento quando a consulta que registrou o cancelamento veio sem ele); data,
-- protocolo e motivo do cancelamento ficam os que ja estavam gravados.
create or replace function gestao.transition_nfce_document(target_property uuid, target_document uuid, expected_revision integer,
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
-- 3. Privilegios (os mesmos do 04 para estas 4 funcoes)
-- =====================================================================================================================
-- "create or replace" preserva os privilegios das 3 funcoes trocadas; repetir aqui nao muda nada nelas e deixa o
-- estado escrito. A funcao nova nasce aberta para PUBLIC: o revoke abaixo fecha.
revoke all on function gestao.guard_nfce_document() from public, anon, authenticated, service_role;
revoke all on function gestao.review_nfce_number(uuid, text, integer, bigint, text, text) from public, anon, authenticated;
revoke all on function gestao.reserve_nfce_document(uuid, text, integer, uuid, jsonb, text) from public, anon, authenticated;
revoke all on function gestao.transition_nfce_document(uuid, uuid, integer, text, jsonb, text) from public, anon, authenticated;

grant all on function gestao.review_nfce_number(uuid, text, integer, bigint, text, text) to service_role;
grant all on function gestao.reserve_nfce_document(uuid, text, integer, uuid, jsonb, text) to service_role;
grant all on function gestao.transition_nfce_document(uuid, uuid, integer, text, jsonb, text) to service_role;

-- ultima guarda: desfaz tudo se o resultado nao for exatamente o do 04 revisado
do $guarda$
declare
  v_com_cr bigint;
begin
  select count(*) into v_com_cr from pg_proc p
    where p.pronamespace = 'gestao'::regnamespace and position(chr(13) in p.prosrc) > 0;
  if v_com_cr > 0 then
    raise exception 'GESTAO_05_FIM_DE_LINHA: % funcao(oes) entraram com CR (fim de linha do Windows); transacao abortada, nada foi mudado. Aplicar o conteudo do git, conferido por SHA-256', v_com_cr;
  end if;
  if (select count(*) from pg_proc p where p.pronamespace = 'gestao'::regnamespace
        and p.prosecdef and p.proconfig = array['search_path=gestao']
        and ((p.proname = 'guard_nfce_document' and md5(p.prosrc) = '85de452ef6344514345825c3c9d26415')
          or (p.proname = 'reserve_nfce_document' and md5(p.prosrc) = 'c470a12f66c6440d874dd617afc722dd')
          or (p.proname = 'review_nfce_number' and md5(p.prosrc) = '5fdfc146204a8fa47842c5a3710ac428')
          or (p.proname = 'transition_nfce_document' and md5(p.prosrc) = '553913f5290a1e64c9fb5b625e65d142'))) <> 4 then
    raise exception 'GESTAO_05_FUNCOES_DIFERENTES: o texto das 4 funcoes nao entrou no banco byte a byte (ou security definer e search_path nao sao os do 04); transacao abortada, nada foi mudado';
  end if;
  if (select count(*) from pg_attribute a join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = 'gestao.nfce_numbering'::regclass and a.attnum > 0 and not a.attisdropped and a.attnotnull
          and ((a.attname = 'retired_numbers' and format_type(a.atttypid, a.atttypmod) = 'bigint[]'
              and pg_get_expr(d.adbin, d.adrelid) = '''{}''::bigint[]')
            or (a.attname = 'retry_grants' and format_type(a.atttypid, a.atttypmod) = 'jsonb'
              and pg_get_expr(d.adbin, d.adrelid) = '''{}''::jsonb'))) <> 2
    or not exists (select 1 from pg_constraint k
        where k.conrelid = 'gestao.nfce_numbering'::regclass and k.conname = 'nfce_numbering_retry_grants_check'
          and k.contype = 'c' and k.convalidated
          and pg_get_constraintdef(k.oid) = 'CHECK ((jsonb_typeof(retry_grants) = ''object''::text))') then
    raise exception 'GESTAO_05_ESTRUTURA_DIFERENTE: as colunas retired_numbers e retry_grants ou a constraint nfce_numbering_retry_grants_check nao ficaram como no 04 revisado; transacao abortada, nada foi mudado';
  end if;
end
$guarda$;

commit;
