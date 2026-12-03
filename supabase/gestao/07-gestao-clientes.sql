-- 07-gestao-clientes.sql
-- Area Gestao: cadastro de CLIENTES (titular e acompanhantes das reservas, e quem recebe as notas fiscais).
-- ARQUIVO ESCRITO A MAO (nao sai do gerador do baseline). Migration ADITIVA: roda num banco em que gestao JA TEM DADOS.
--
-- O que faz, sempre e so dentro do schema gestao:
--   * cria 4 tabelas novas, todas com RLS ligado e NENHUMA politica:
--       clients              o cadastro (nome, CPF ou CNPJ, passaporte, telefone, e-mail, chave da Stays);
--       client_history       historico imutavel de clients, gravado por gatilho (uma linha por insercao e alteracao);
--       client_reservations  em que reserva cada cliente esteve (titular, acompanhante ou tomador da nota);
--       client_notes         nota fiscal emitida para o cliente (hospedagem = reservation_invoices.id,
--                            consumo = nfce_documents.id), gravada depois da emissao, imutavel;
--   * cria 1 sequence de coluna identity (client_history), 3 funcoes de escrita (security definer, search_path fixo
--     em gestao) e 3 funcoes de gatilho, com os gatilhos das tabelas NOVAS;
--   * concede ao service_role so leitura nas tabelas e EXECUTE nas 3 funcoes de escrita; nada para PUBLIC, anon e
--     authenticated.
-- O que NAO faz: nao toca em public, auth nem storage; nao altera tabela, funcao, gatilho nem linha que ja exista
--   (as tabelas das notas fiscais e stay_charges so sao LIDAS pela funcao link_client_note, para conferir que a nota
--   existe, esta emitida e e da reserva informada; nenhuma chave estrangeira aponta para elas, de proposito, para nao
--   pedir trava nelas); nao usa SQL
--   montado em texto (nenhum "execute"); nao apaga nada; nao muda "Exposed schemas".
-- Dados pessoais: so o minimo para identificar o cliente e emitir a nota. CPF, CNPJ, passaporte e telefone ficam
--   so com os numeros (letras e numeros no passaporte). Nada de data de nascimento, endereco ou documento de foto.
-- Travas: as 4 chaves estrangeiras para gestao.properties pedem uma trava curta nessa tabela (poucas linhas, quase
--   nunca escrita); as outras apontam para tabelas criadas aqui. "lock_timeout" faz a migration DESISTIR em vez de
--   ficar na fila se algo estiver preso.
--
-- COMO APLICAR: o arquivo ja abre e fecha a propria transacao (begin; ... commit;). Aplicar o conteudo que esta no
-- git (fim de linha LF), nunca a copia de trabalho de um clone do Windows. Depois de aplicar, rodar
-- 07-gestao-clientes-verificacao.sql. Desfazer (so antes de haver cliente cadastrado): 07-gestao-clientes-rollback.sql.
-- O codigo da area funciona sem este arquivo: a tela de clientes mostra "aguardando atualizacao do banco" e a
-- emissao de notas segue igual, so sem gravar o vinculo com o cliente.
begin;
set local client_encoding = 'UTF8';
set local search_path = '';
set local lock_timeout = '10s';
set local gestao.transacao_do_07 = 'aberta';

do $guarda$
begin
  -- guarda de banco certo (so leitura de catalogo), a mesma do 04: este arquivo nunca roda no banco do sistema de origem
  if to_regclass('public.ota_settlement_batches') is not null or to_regclass('public.profiles') is null then
    raise exception 'GESTAO_BANCO_ERRADO (07): este nao e um banco do sistema hospedeiro; nada foi feito';
  end if;
  if to_regclass('public.room_bills') is null and coalesce(current_setting('gestao.guarda_sem_room_bills', true), '') <> 'sim' then
    raise exception 'GESTAO_BANCO_ERRADO (07): falta a tabela room_bills do sistema hospedeiro; nada foi feito (em banco de estrutura antiga: set local gestao.guarda_sem_room_bills = ''sim'' na mesma transacao)';
  end if;
  -- fora de transacao o "set local" acima nao vale: a marca nao chega aqui
  if coalesce(current_setting('gestao.transacao_do_07', true), '') <> 'aberta' then
    raise exception 'GESTAO_07_FORA_DE_TRANSACAO: aplicar o arquivo inteiro, com o begin e o commit dele; nada foi criado';
  end if;
  -- o baseline e as notas fiscais (04) tem de estar aplicados: a funcao link_client_note le as duas tabelas de notas
  if to_regnamespace('gestao') is null or to_regclass('gestao.properties') is null
    or to_regclass('gestao.reservation_invoices') is null or to_regclass('gestao.nfce_documents') is null then
    raise exception 'GESTAO_07_SEM_04: o schema gestao (01 e 02) e as notas fiscais (04) nao estao aplicados neste banco; nada foi feito';
  end if;
  -- o arquivo nao e idempotente de proposito: segunda aplicacao para aqui, sem mexer em nada
  if to_regclass('gestao.clients') is not null or to_regclass('gestao.client_history') is not null
    or to_regclass('gestao.client_reservations') is not null or to_regclass('gestao.client_notes') is not null
    or exists (select 1 from pg_proc p where p.pronamespace = 'gestao'::regnamespace
      and p.proname in ('guard_client', 'record_client_history', 'forbid_client_row_change',
        'save_client', 'sync_stays_clients', 'link_client_note')) then
    raise exception 'GESTAO_07_JA_APLICADA: alguma tabela ou funcao desta migration ja existe; nada foi feito';
  end if;
  -- o dono de tudo em gestao e o papel postgres (ver README.md); o arquivo nao troca dono de nada
  if current_user <> 'postgres' then
    raise exception 'GESTAO_07_PAPEL_ERRADO: a sessao esta como %, e o dono do schema tem de ser postgres; nada foi criado', current_user;
  end if;
end
$guarda$;


-- =====================================================================================================================
-- 1. Tabelas
-- =====================================================================================================================

-- Um cliente por pessoa (ou empresa). Reconhecido, nesta ordem, pelo CPF, pelo CNPJ, pelo passaporte e pela chave da
-- Stays (stays_key: "client:<_idclient>" do titular, "guest:<id>" ou "guest:<reserva>:<resumo do nome>" do
-- acompanhante sem documento). Cada um desses e unico na propriedade quando preenchido.
-- source: quem criou ('stays' = sincronizacao da reserva; 'manual' = tela de clientes ou confirmacao da nota).
-- A sincronizacao da Stays so PREENCHE campo vazio: nunca troca o que uma pessoa corrigiu.
-- Nao se apaga cliente (gatilho): ele pode ter nota fiscal vinculada.
create table gestao.clients (
  id uuid not null default gen_random_uuid(),
  property_id uuid not null,
  name text not null,
  cpf text,
  cnpj text,
  passport text,
  phone text,
  email text,
  stays_key text,
  source text not null,
  revision integer not null default 1,
  created_by text not null,
  updated_by text not null,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint clients_pkey primary key (id),
  constraint clients_id_property_id_key unique (id, property_id),
  constraint clients_property_id_fkey foreign key (property_id) references gestao.properties(id) on delete restrict,
  constraint clients_name_check check (length(name) between 2 and 150 and name = btrim(name)),
  constraint clients_cpf_check check (cpf is null or cpf ~ '^[0-9]{11}$'),
  constraint clients_cnpj_check check (cnpj is null or cnpj ~ '^[0-9]{14}$'),
  -- uma pessoa tem CPF; uma empresa, CNPJ: nunca os dois no mesmo cadastro
  constraint clients_one_tax_id_check check (cpf is null or cnpj is null),
  constraint clients_passport_check check (passport is null or passport ~ '^[A-Z0-9]{5,20}$'),
  constraint clients_phone_check check (phone is null or phone ~ '^[0-9]{10,15}$'),
  constraint clients_email_check check (email is null or (length(email) between 6 and 80 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')),
  constraint clients_stays_key_check check (stays_key is null or length(stays_key) between 3 and 200),
  constraint clients_source_check check (source in ('stays', 'manual')),
  constraint clients_revision_check check (revision > 0),
  constraint clients_created_by_check check (length(created_by) between 1 and 120),
  constraint clients_updated_by_check check (length(updated_by) between 1 and 120)
);
create unique index clients_cpf_key on gestao.clients using btree (property_id, cpf) where cpf is not null;
create unique index clients_cnpj_key on gestao.clients using btree (property_id, cnpj) where cnpj is not null;
create unique index clients_passport_key on gestao.clients using btree (property_id, passport) where passport is not null;
create unique index clients_stays_key_key on gestao.clients using btree (property_id, stays_key) where stays_key is not null;
create index clients_name_idx on gestao.clients using btree (property_id, lower(name));

-- Historico imutavel: o estado inteiro do cadastro a cada insercao e alteracao (como stay_charge_history).
create table gestao.client_history (
  id bigint generated always as identity (sequence name gestao.client_history_id_seq),
  property_id uuid not null,
  client_id uuid not null,
  revision integer not null,
  before_state jsonb,
  after_state jsonb not null,
  actor text not null,
  created_at timestamp with time zone not null default now(),
  constraint client_history_pkey primary key (id),
  constraint client_history_revision_key unique (property_id, client_id, revision),
  constraint client_history_client_fkey foreign key (client_id, property_id)
    references gestao.clients(id, property_id) on delete restrict,
  constraint client_history_actor_check check (length(actor) between 1 and 120)
);

-- Em que reserva o cliente esteve. role: 'titular' e 'acompanhante' vem da Stays; 'tomador' = recebeu a nota da
-- reserva sem constar como hospede (quem paga a conta). Titular vence acompanhante, que vence tomador.
create table gestao.client_reservations (
  property_id uuid not null,
  client_id uuid not null,
  reservation_external_id text not null,
  reservation_reference text not null,
  role text not null,
  check_in_date date,
  check_out_date date,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint client_reservations_pkey primary key (property_id, client_id, reservation_external_id),
  constraint client_reservations_client_fkey foreign key (client_id, property_id)
    references gestao.clients(id, property_id) on delete restrict,
  constraint client_reservations_external_id_check check (length(reservation_external_id) between 1 and 120),
  constraint client_reservations_reference_check check (reservation_reference ~ '^[A-Za-z0-9_-]{1,120}$'),
  constraint client_reservations_role_check check (role in ('titular', 'acompanhante', 'tomador')),
  constraint client_reservations_dates_check check (check_in_date is null or check_out_date is null or check_out_date >= check_in_date)
);
create index client_reservations_reservation_idx on gestao.client_reservations using btree (property_id, reservation_external_id);
create index client_reservations_reference_idx on gestao.client_reservations using btree (property_id, reservation_reference);

-- Nota fiscal emitida para o cliente. document_id e o id da nota (sem chave estrangeira para as tabelas fiscais, de
-- proposito: nao pedir trava nelas); link_client_note confere que a nota existe e esta emitida antes de gravar.
-- Uma nota pertence a um cliente so. A linha nao muda nem se apaga (gatilho).
create table gestao.client_notes (
  id uuid not null default gen_random_uuid(),
  property_id uuid not null,
  client_id uuid not null,
  note_kind text not null,
  document_id uuid not null,
  reservation_external_id text not null,
  reservation_reference text not null,
  actor text not null,
  created_at timestamp with time zone not null default now(),
  constraint client_notes_pkey primary key (id),
  constraint client_notes_document_key unique (property_id, note_kind, document_id),
  constraint client_notes_client_fkey foreign key (client_id, property_id)
    references gestao.clients(id, property_id) on delete restrict,
  constraint client_notes_kind_check check (note_kind in ('lodging', 'consumption')),
  constraint client_notes_external_id_check check (length(reservation_external_id) between 1 and 120),
  constraint client_notes_reference_check check (reservation_reference ~ '^[A-Za-z0-9_-]{1,120}$'),
  constraint client_notes_actor_check check (length(actor) between 1 and 120)
);
create index client_notes_client_idx on gestao.client_notes using btree (property_id, client_id, created_at desc);


-- =====================================================================================================================
-- 2. Gatilhos: regras que valem para qualquer escrita
-- =====================================================================================================================

create function gestao.forbid_client_row_change() returns trigger
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  raise exception 'CLIENT_ROW_IMMUTABLE';
end $$;

-- Cadastro: nasce na revisao 1; cada alteracao sobe a revisao em 1; id, propriedade, origem e criacao nao mudam.
create function gestao.guard_client() returns trigger
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  if tg_op = 'INSERT' then
    if new.revision <> 1 then raise exception 'CLIENT_CHANGED'; end if;
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;
  if old.id <> new.id or old.property_id <> new.property_id or old.source <> new.source
    or old.created_by <> new.created_by or old.created_at <> new.created_at then
    raise exception 'CLIENT_IMMUTABLE';
  end if;
  if new.revision <> old.revision + 1 then raise exception 'CLIENT_CHANGED'; end if;
  new.updated_at := now();
  return new;
end $$;

create function gestao.record_client_history() returns trigger
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
begin
  insert into gestao.client_history(property_id, client_id, revision, before_state, after_state, actor)
  values(new.property_id, new.id, new.revision, case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new), new.updated_by);
  return new;
end $$;

create trigger clients_guard before insert or update on gestao.clients
  for each row execute function gestao.guard_client();
create trigger clients_history_trigger after insert or update on gestao.clients
  for each row execute function gestao.record_client_history();
create trigger clients_no_delete before delete on gestao.clients
  for each row execute function gestao.forbid_client_row_change();
create trigger client_history_immutable before update or delete on gestao.client_history
  for each row execute function gestao.forbid_client_row_change();
create trigger client_notes_immutable before update or delete on gestao.client_notes
  for each row execute function gestao.forbid_client_row_change();


-- =====================================================================================================================
-- 3. Funcoes de escrita (as unicas portas de escrita do service_role)
-- =====================================================================================================================

-- Cadastro feito por pessoa (tela de clientes ou confirmacao da nota). p_client null = cliente novo.
-- Cliente novo com documento (CPF, CNPJ ou passaporte) que ja existe: nada e gravado e volta o cadastro que ja existe
-- (created = false), para a tela usar o mesmo cliente. Alteracao: p_revision tem de ser a revisao atual
-- (CLIENT_CHANGED se outra pessoa mexeu antes); documento de outro cliente = CLIENT_DUPLICATE.
-- Campo vazio apaga o valor (a pessoa corrigiu); o nome e sempre obrigatorio.
create function gestao.save_client(p_property uuid, p_client uuid, p_revision integer, p_name text, p_cpf text,
  p_cnpj text, p_passport text, p_phone text, p_email text, p_actor text) returns jsonb
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
declare
  v_name text := nullif(btrim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g')), '');
  v_cpf text := nullif(btrim(coalesce(p_cpf, '')), '');
  v_cnpj text := nullif(btrim(coalesce(p_cnpj, '')), '');
  v_passport text := nullif(upper(btrim(coalesce(p_passport, ''))), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_existing gestao.clients;
  v_id uuid;
  v_revision integer;
begin
  if p_property is null or p_actor is null or length(p_actor) not between 1 and 120 or v_name is null then
    raise exception 'CLIENT_INVALID';
  end if;
  -- uma escrita de cadastro por vez na propriedade: a procura por documento e a gravacao nao disputam com a Stays
  perform pg_advisory_xact_lock(hashtext('gestao.clients'), hashtext(p_property::text));
  if p_client is null then
    select * into v_existing from gestao.clients c where c.property_id = p_property
      and ((v_cpf is not null and c.cpf = v_cpf) or (v_cnpj is not null and c.cnpj = v_cnpj)
        or (v_passport is not null and c.passport = v_passport))
      order by c.created_at limit 1;
    if found then
      return jsonb_build_object('id', v_existing.id, 'revision', v_existing.revision, 'created', false);
    end if;
    insert into gestao.clients(property_id, name, cpf, cnpj, passport, phone, email, source, created_by, updated_by)
      values(p_property, v_name, v_cpf, v_cnpj, v_passport, v_phone, v_email, 'manual', p_actor, p_actor)
      returning id, revision into v_id, v_revision;
    return jsonb_build_object('id', v_id, 'revision', v_revision, 'created', true);
  end if;
  select * into v_existing from gestao.clients c where c.id = p_client and c.property_id = p_property for update;
  if not found then raise exception 'CLIENT_NOT_FOUND'; end if;
  if p_revision is null or v_existing.revision <> p_revision then raise exception 'CLIENT_CHANGED'; end if;
  if exists (select 1 from gestao.clients c where c.property_id = p_property and c.id <> p_client
      and ((v_cpf is not null and c.cpf = v_cpf) or (v_cnpj is not null and c.cnpj = v_cnpj)
        or (v_passport is not null and c.passport = v_passport))) then
    raise exception 'CLIENT_DUPLICATE';
  end if;
  update gestao.clients set name = v_name, cpf = v_cpf, cnpj = v_cnpj, passport = v_passport, phone = v_phone,
      email = v_email, revision = revision + 1, updated_by = p_actor
    where id = p_client and property_id = p_property
    returning id, revision into v_id, v_revision;
  return jsonb_build_object('id', v_id, 'revision', v_revision, 'created', false);
end $$;

-- Titular e acompanhantes de UMA reserva lida da Stays. p_reservation: {external_id, reference, check_in, check_out}.
-- p_people: [{role, name, cpf, passport, phone, email, stays_key}], ja conferidos pelo servidor da area.
-- Cada pessoa e procurada pelo CPF, depois pelo passaporte, depois pela chave da Stays; achou, so PREENCHE o que esta
-- vazio no cadastro (nunca troca nome nem valor que ja existe); nao achou, cria. Documento que ja e de outro
-- cliente nao e copiado. Depois grava (ou atualiza) a ligacao com a reserva. Devolve quantas pessoas foram gravadas.
create function gestao.sync_stays_clients(p_property uuid, p_reservation jsonb, p_people jsonb, p_actor text) returns integer
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
declare
  v_external text := p_reservation->>'external_id';
  v_reference text := p_reservation->>'reference';
  v_check_in date := nullif(p_reservation->>'check_in', '')::date;
  v_check_out date := nullif(p_reservation->>'check_out', '')::date;
  v_person jsonb;
  v_role text;
  v_name text;
  v_cpf text;
  v_passport text;
  v_phone text;
  v_email text;
  v_key text;
  v_client gestao.clients;
  v_count integer := 0;
begin
  if p_property is null or p_actor is null or length(p_actor) not between 1 and 120
    or v_external is null or v_reference is null or jsonb_typeof(p_people) is distinct from 'array'
    or jsonb_array_length(p_people) > 60 then
    raise exception 'CLIENT_INVALID';
  end if;
  perform pg_advisory_xact_lock(hashtext('gestao.clients'), hashtext(p_property::text));
  for v_person in select value from jsonb_array_elements(p_people) loop
    v_role := v_person->>'role';
    v_name := nullif(btrim(regexp_replace(coalesce(v_person->>'name', ''), '[[:space:]]+', ' ', 'g')), '');
    v_cpf := nullif(v_person->>'cpf', '');
    v_passport := nullif(upper(coalesce(v_person->>'passport', '')), '');
    v_phone := nullif(v_person->>'phone', '');
    v_email := nullif(lower(coalesce(v_person->>'email', '')), '');
    v_key := nullif(v_person->>'stays_key', '');
    if coalesce(v_role, '') not in ('titular', 'acompanhante') or v_name is null or length(v_name) < 2 then continue; end if;
    v_name := btrim(left(v_name, 150));
    -- e-mail ou telefone fora do formato da tabela nao impedem o cadastro: ficam de fora
    if v_email is not null and (length(v_email) not between 6 and 80 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then v_email := null; end if;
    if v_phone is not null and v_phone !~ '^[0-9]{10,15}$' then v_phone := null; end if;
    if v_cpf is not null and v_cpf !~ '^[0-9]{11}$' then v_cpf := null; end if;
    if v_passport is not null and v_passport !~ '^[A-Z0-9]{5,20}$' then v_passport := null; end if;
    if v_key is not null and length(v_key) not between 3 and 200 then v_key := null; end if;

    v_client := null;
    if v_cpf is not null then
      select * into v_client from gestao.clients c where c.property_id = p_property and c.cpf = v_cpf for update;
    end if;
    if v_client.id is null and v_passport is not null then
      select * into v_client from gestao.clients c where c.property_id = p_property and c.passport = v_passport for update;
    end if;
    if v_client.id is null and v_key is not null then
      -- a chave da Stays so vale se o cadastro achado nao tem outro CPF
      select * into v_client from gestao.clients c where c.property_id = p_property and c.stays_key = v_key
        and (v_cpf is null or c.cpf is null or c.cpf = v_cpf) for update;
    end if;

    if v_client.id is null then
      insert into gestao.clients(property_id, name, cpf, passport, phone, email, stays_key, source, created_by, updated_by)
        values(p_property, v_name, v_cpf,
          case when v_cpf is null then v_passport end, v_phone, v_email,
          case when v_key is not null and not exists (select 1 from gestao.clients c where c.property_id = p_property and c.stays_key = v_key) then v_key end,
          'stays', p_actor, p_actor)
        returning * into v_client;
    else
      -- so preenche o que esta vazio, e so com valor que nao e de outro cliente
      if (v_client.cpf is null and v_client.cnpj is null and v_cpf is not null
          and not exists (select 1 from gestao.clients c where c.property_id = p_property and c.cpf = v_cpf))
        or (v_client.passport is null and v_client.cpf is null and v_cpf is null and v_passport is not null
          and not exists (select 1 from gestao.clients c where c.property_id = p_property and c.passport = v_passport))
        or (v_client.phone is null and v_phone is not null)
        or (v_client.email is null and v_email is not null)
        or (v_client.stays_key is null and v_key is not null
          and not exists (select 1 from gestao.clients c where c.property_id = p_property and c.stays_key = v_key)) then
        update gestao.clients c set
            cpf = case when c.cpf is null and c.cnpj is null and v_cpf is not null
              and not exists (select 1 from gestao.clients o where o.property_id = p_property and o.cpf = v_cpf) then v_cpf else c.cpf end,
            passport = case when c.passport is null and c.cpf is null and v_cpf is null and v_passport is not null
              and not exists (select 1 from gestao.clients o where o.property_id = p_property and o.passport = v_passport) then v_passport else c.passport end,
            phone = coalesce(c.phone, v_phone),
            email = coalesce(c.email, v_email),
            stays_key = case when c.stays_key is null and v_key is not null
              and not exists (select 1 from gestao.clients o where o.property_id = p_property and o.stays_key = v_key) then v_key else c.stays_key end,
            revision = c.revision + 1, updated_by = p_actor
          where c.id = v_client.id and c.property_id = p_property;
      end if;
    end if;

    insert into gestao.client_reservations as r(property_id, client_id, reservation_external_id, reservation_reference,
        role, check_in_date, check_out_date)
      values(p_property, v_client.id, v_external, v_reference, v_role, v_check_in, v_check_out)
      on conflict (property_id, client_id, reservation_external_id) do update set
        reservation_reference = excluded.reservation_reference,
        role = case when r.role = 'titular' or excluded.role = 'titular' then 'titular' else 'acompanhante' end,
        check_in_date = excluded.check_in_date, check_out_date = excluded.check_out_date, updated_at = now()
      where r.reservation_reference is distinct from excluded.reservation_reference
        or r.role is distinct from (case when r.role = 'titular' or excluded.role = 'titular' then 'titular' else 'acompanhante' end)
        or r.check_in_date is distinct from excluded.check_in_date or r.check_out_date is distinct from excluded.check_out_date;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- Vincula ao cliente uma nota JA EMITIDA. p_kind 'lodging' = gestao.reservation_invoices.id (status 'issued');
-- 'consumption' = gestao.nfce_documents.id (status 'issued', ambiente de producao: nota de teste nao entra no
-- cadastro). A nota so e LIDA aqui. p_tax_id = o CPF ou CNPJ de quem recebeu a nota, que o servidor da area le do
-- conteudo cifrado da propria nota (nunca o que a tela mandou): o cliente tem de ter esse documento, senao
-- CLIENT_DOCUMENT_MISMATCH (o vinculo nao muda depois, entao nunca vai para o cliente errado).
-- Reserva da nota: a de consumo guarda a referencia; a de hospedagem so o id da reserva, entao p_reference tem de
-- ja estar ligada a esse id em alguma tabela da area (contas, notas de consumo ou cadastro vindo da Stays), senao
-- NOTE_REFERENCE_UNKNOWN (o servidor completa o cadastro da reserva com a Stays e tenta de novo).
-- Nota ja vinculada fica com o cliente de antes (devolve o id dele). Tambem registra o cliente na reserva da nota
-- como 'tomador', se ele ainda nao estava nela.
create function gestao.link_client_note(p_property uuid, p_client uuid, p_kind text, p_document uuid, p_reference text,
  p_tax_id text, p_actor text) returns uuid
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
declare
  v_external text;
  v_reference text;
  v_owner uuid;
begin
  if p_property is null or p_client is null or p_document is null or p_kind not in ('lodging', 'consumption')
    or p_tax_id is null or p_tax_id !~ '^([0-9]{11}|[0-9]{14})$'
    or p_actor is null or length(p_actor) not between 1 and 120 then
    raise exception 'CLIENT_INVALID';
  end if;
  if not exists (select 1 from gestao.clients c where c.id = p_client and c.property_id = p_property) then
    raise exception 'CLIENT_NOT_FOUND';
  end if;
  if not exists (select 1 from gestao.clients c where c.id = p_client and c.property_id = p_property
      and (c.cpf = p_tax_id or c.cnpj = p_tax_id)) then
    raise exception 'CLIENT_DOCUMENT_MISMATCH';
  end if;
  if p_kind = 'lodging' then
    select i.reservation_external_id into v_external from gestao.reservation_invoices i
      where i.id = p_document and i.property_id = p_property and i.status = 'issued';
    if v_external is null then raise exception 'NOTE_NOT_ISSUED'; end if;
    if p_reference is null or p_reference !~ '^[A-Za-z0-9_-]{1,120}$' then raise exception 'CLIENT_INVALID'; end if;
    if not exists (select 1 from gestao.stay_charges s where s.property_id = p_property
          and s.reservation_external_id = v_external and s.reservation_reference = p_reference)
      and not exists (select 1 from gestao.nfce_documents d where d.property_id = p_property
          and d.reservation_external_id = v_external and d.reservation_reference = p_reference)
      and not exists (select 1 from gestao.client_reservations r where r.property_id = p_property
          and r.reservation_external_id = v_external and r.reservation_reference = p_reference
          and r.role in ('titular', 'acompanhante')) then
      raise exception 'NOTE_REFERENCE_UNKNOWN';
    end if;
    v_reference := p_reference;
  else
    select d.reservation_external_id, d.reservation_reference into v_external, v_reference from gestao.nfce_documents d
      where d.id = p_document and d.property_id = p_property and d.status = 'issued' and d.environment = 'production';
    if v_external is null then raise exception 'NOTE_NOT_ISSUED'; end if;
    if v_reference !~ '^[A-Za-z0-9_-]{1,120}$' then raise exception 'CLIENT_INVALID'; end if;
  end if;
  insert into gestao.client_notes(property_id, client_id, note_kind, document_id, reservation_external_id,
      reservation_reference, actor)
    values(p_property, p_client, p_kind, p_document, v_external, v_reference, p_actor)
    on conflict (property_id, note_kind, document_id) do nothing;
  select n.client_id into v_owner from gestao.client_notes n
    where n.property_id = p_property and n.note_kind = p_kind and n.document_id = p_document;
  insert into gestao.client_reservations(property_id, client_id, reservation_external_id, reservation_reference, role)
    values(p_property, v_owner, v_external, v_reference, 'tomador')
    on conflict (property_id, client_id, reservation_external_id) do nothing;
  return v_owner;
end $$;


-- =====================================================================================================================
-- 4. RLS, privilegios e comentarios
-- =====================================================================================================================

alter table gestao.clients enable row level security;
alter table gestao.client_history enable row level security;
alter table gestao.client_reservations enable row level security;
alter table gestao.client_notes enable row level security;

-- nada para PUBLIC, anon e authenticated (funcao nova nasce com EXECUTE para PUBLIC: o revoke abaixo tira)
revoke all on table gestao.clients, gestao.client_history, gestao.client_reservations, gestao.client_notes
  from public, anon, authenticated, service_role;
revoke all on sequence gestao.client_history_id_seq from public, anon, authenticated, service_role;
revoke all on function gestao.forbid_client_row_change() from public, anon, authenticated, service_role;
revoke all on function gestao.guard_client() from public, anon, authenticated, service_role;
revoke all on function gestao.record_client_history() from public, anon, authenticated, service_role;
revoke all on function gestao.save_client(uuid, uuid, integer, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function gestao.sync_stays_clients(uuid, jsonb, jsonb, text) from public, anon, authenticated;
revoke all on function gestao.link_client_note(uuid, uuid, text, uuid, text, text, text) from public, anon, authenticated;

-- service_role: so leitura nas tabelas; toda escrita passa pelas 3 funcoes
grant select on table gestao.clients to service_role;
grant select on table gestao.client_history to service_role;
grant select on table gestao.client_reservations to service_role;
grant select on table gestao.client_notes to service_role;
grant execute on function gestao.save_client(uuid, uuid, integer, text, text, text, text, text, text, text) to service_role;
grant execute on function gestao.sync_stays_clients(uuid, jsonb, jsonb, text) to service_role;
grant execute on function gestao.link_client_note(uuid, uuid, text, uuid, text, text, text) to service_role;

comment on table gestao.clients is 'Clientes: titular e acompanhantes das reservas e quem recebe as notas. Dado pessoal minimo. So muda por funcao.';
comment on table gestao.client_history is 'Historico imutavel de gestao.clients, gravado por gatilho.';
comment on table gestao.client_reservations is 'Reservas de cada cliente (titular, acompanhante ou tomador da nota).';
comment on table gestao.client_notes is 'Notas fiscais emitidas para cada cliente (id da nota de hospedagem ou de consumo). Imutavel.';

-- ultima guarda: aborta tudo se o texto das funcoes entrou com fim de linha do Windows
do $guarda$
declare
  v_com_cr bigint;
begin
  select count(*) into v_com_cr from pg_proc p
    where p.pronamespace = 'gestao'::regnamespace and position(chr(13) in p.prosrc) > 0;
  if v_com_cr > 0 then
    raise exception 'GESTAO_07_FIM_DE_LINHA: % funcao(oes) entraram com CR (fim de linha do Windows); transacao abortada, nada foi criado. Aplicar o conteudo do git', v_com_cr;
  end if;
end
$guarda$;

commit;
