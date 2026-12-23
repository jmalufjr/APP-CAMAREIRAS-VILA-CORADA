-- ============================================================================
-- Camareiras Vila Corada - Schema do banco de dados (Supabase / PostgreSQL)
-- Execute este arquivo no SQL Editor do Supabase (projeto novo, schema public)
-- ============================================================================

-- ---------- EXTENSIONS ----------
create extension if not exists "uuid-ossp";

-- ---------- ENUMS ----------
create type user_role as enum ('admin', 'camareira', 'manutencao', 'gerente_operacional');
create type checklist_type as enum ('arrumacao', 'preparacao', 'troca', 'somente_chegada', 'somente_saida');
create type task_status as enum ('pendente', 'em_andamento', 'aguardando_revisao', 'em_revisao', 'aguardando_correcao', 'em_correcao', 'concluido', 'cancelado');
create type table_shape as enum ('round', 'rect', 'square');
create type occurrence_status as enum ('pendente', 'selecionada', 'resolvida');
create type maintenance_execution_type as enum ('nao_tecnico', 'tecnico');
create type maintenance_item_status as enum ('pendente', 'selecionada');
create type room_bill_status as enum ('aberta', 'fechada', 'reaberta', 'paga');
-- Método de pagamento informado pela camareira ao confirmar "Pagamento
-- efetuado" — não há pagamento parcial nem estorno neste app.
create type payment_method as enum (
  'pix',
  'cartao_credito',
  'cartao_debito',
  'transferencia_bancaria',
  'dinheiro',
  'boleto'
);
-- 'unica' cobre o dia normal (1 conta por quarto, como sempre foi); os
-- outros dois só existem num dia de Saída com Chegada em que a conta do
-- hóspede que sai ainda não foi paga quando o hóspede novo chega.
create type room_bill_guest_slot as enum ('unica', 'saida_hoje', 'chegada_hoje');
-- Forma de pagamento do lado FORNECEDOR (a pousada pagando uma compra/
-- despesa) — diferente de payment_method acima, que é do lado HÓSPEDE
-- (pagando a própria conta de consumo). 'a_prazo' não é uma forma de
-- pagamento de verdade, é a ausência dele por ora (ver expense_payment_status).
-- Módulo Contábil Leva 2 — PRD_compras&contabil.md seção 22.3 item 12.
create type supplier_payment_method as enum ('banco_pix', 'dinheiro', 'cartao_corporativo', 'a_prazo');
create type expense_payment_status as enum ('pago', 'pendente');
create type comanda_status as enum ('original', 'cancelada', 'editada');
-- Módulo de compras/despesas/estoque (PRD_compras.md) — ver schema.sql
-- mais abaixo, seção "COMPRAS, DESPESAS E ESTOQUE".
create type inventory_movement_type as enum (
  'compra',
  'baixa_manual',
  'baixa_consumo_hospede',
  'ajuste_contagem'
);
create type inventory_count_status as enum ('em_andamento', 'concluida');
create type purchase_request_status as enum ('pendente', 'atendido', 'cancelado');
-- Módulo Contábil (PRD_compras&contabil.md): plano de contas contábil +
-- partidas dobradas — dimensão "que TIPO de movimento é isso", nunca
-- confundir com centro de custo ("de qual PARTE da pousada é isso").
create type ledger_account_group as enum ('ativo', 'passivo', 'receita', 'custo', 'despesa');
create type ledger_entry_status as enum ('confirmado', 'estornado');
create type ledger_entry_direction as enum ('debito', 'credito');

-- ---------- PROFILES ----------
-- Espelha auth.users com dados de perfil e papel (admin | camareira)
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role user_role not null default 'camareira',
  name text not null,
  phone text,
  email text, -- e-mail de contato (cadastro da camareira)
  login_email text not null unique, -- e-mail sintético usado apenas para autenticação (auth.users.email)
  active boolean not null default true,
  created_at timestamptz not null default now(),
  -- Nota de qualidade do serviço (comissão de serviços nas suítes e no
  -- café) — valor único e contínuo por camareira, não "por mês";
  -- editável pelo admin a qualquer momento, entre 0 e 10.
  service_quality_score integer not null default 10
    check (service_quality_score between 0 and 10)
);

-- ---------- ROOMS (Quartos) ----------
create table rooms (
  id uuid primary key default uuid_generate_v4(),
  number text not null unique,
  name text,
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now(),
  -- Mapeamento pro "listing" correspondente na API da Stays (ver
  -- README.md seção 6.3 e PRD_regrasdenegocio.md).
  stays_listing_id text unique
);

-- ---------- CHECKLIST ITEMS (catálogo global de itens) ----------
create table checklist_items (
  id uuid primary key default uuid_generate_v4(),
  type checklist_type not null,
  label text not null,
  description text,
  position int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- ROOM <-> CHECKLIST ITEM (itens próprios de cada quarto) ----------
create table room_checklist_items (
  room_id uuid not null references rooms(id) on delete cascade,
  checklist_item_id uuid not null references checklist_items(id) on delete cascade,
  position int not null default 0,
  primary key (room_id, checklist_item_id)
);

-- ---------- OCCURRENCE CATEGORIES (categorias de ocorrências) ----------
create table occurrence_categories (
  id uuid primary key default uuid_generate_v4(),
  name text not null unique,
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);

-- ---------- BREAKFAST TABLES (mesas do café da manhã / layout) ----------
create table breakfast_tables (
  id uuid primary key default uuid_generate_v4(),
  label text not null,
  shape table_shape not null default 'round',
  seats int not null default 2,
  pos_x numeric not null default 0,
  pos_y numeric not null default 0,
  width numeric not null default 80,
  height numeric not null default 80,
  -- Tamanho (pequeno/medio/grande): cada um 50% maior que o anterior; width/height guardam as dimensões do tamanho.
  size text not null default 'pequeno' check (size in ('pequeno', 'medio', 'grande')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- COMMISSION SETTINGS (valor da comissão por mesa) ----------
create table commission_settings (
  id int primary key default 1,
  value_per_table numeric(10,2) not null default 10.00,
  updated_at timestamptz not null default now(),
  constraint single_row check (id = 1)
);
insert into commission_settings (id, value_per_table) values (1, 10.00);

-- ---------- COMMISSION STATEMENTS (demonstrativo de comissão de serviços
-- nas suítes e no café, gerado sob demanda pelo admin) ----------
-- Captura a nota de cada camareira no momento do cálculo, junto com o
-- percentual de serviços e o pote do último período fechado (naturalmente
-- estáveis, não precisam de congelamento próprio). O período não
-- acompanha o mês calendário — fecha sempre no dia 25 (ver
-- closedPeriodRange em src/lib/commission-math.ts), pra dar tempo de
-- conferir e pagar antes do mês virar; period_end guarda a data desse
-- fechamento (sempre um dia 25). Recalcular substitui as linhas daquele
-- período. A comissão de bar (10%) não é gravada aqui — é sempre
-- recalculada ao vivo, também por ser estável pra um período fechado.
create table commission_statements (
  id uuid primary key default uuid_generate_v4(),
  period_end date not null,
  camareira_id uuid references profiles(id) on delete set null,
  camareira_name text not null,
  service_percentage numeric(6,3) not null default 0,
  score integer not null,
  suites_cafe_amount numeric(10,2) not null default 0,
  generated_at timestamptz not null default now(),
  generated_by uuid references profiles(id) on delete set null,
  unique (period_end, camareira_id)
);

-- ---------- RECEIPT SETTINGS (e-mail da contabilidade p/ recibo em PDF) ----------
create table receipt_settings (
  id int primary key default 1,
  accounting_email text,
  updated_at timestamptz not null default now(),
  constraint single_row check (id = 1)
);
insert into receipt_settings (id, accounting_email) values (1, null);

-- ---------- DAILY ROOM TASKS (tarefas diárias de arrumação/preparação) ----------
create table daily_room_tasks (
  id uuid primary key default uuid_generate_v4(),
  date date not null,
  room_id uuid not null references rooms(id) on delete cascade,
  task_type checklist_type not null,
  assigned_to uuid references profiles(id) on delete set null,
  status task_status not null default 'pendente',
  -- momento em que a camareira reivindicou (clicou "Escolher") a tarefa;
  -- diferente de started_at, que marca o primeiro toque no checklist.
  claimed_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  released_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  created_by uuid references profiles(id),
  cancelled_by uuid references profiles(id) on delete set null,
  cancelled_at timestamptz,
  -- true quando o admin definiu/alterou manualmente o tipo de trabalho
  -- deste quarto neste dia: a sincronização com a Stays não sobrescreve
  -- (PRD_regrasdenegocio.md seção 1).
  stays_locked boolean not null default false,
  unique (date, room_id, task_type)
);

-- ---------- DAILY ROOM TASK EXCLUSIONS (lápide: "sem trabalho" de propósito) ----------
-- Ver PRD_regrasdenegocio.md seção 1 / CLAUDE.md Parte 15: quando o admin
-- escolhe explicitamente "Sem trabalho" pra uma suíte/dia (apagando a
-- linha de daily_room_tasks, que exige task_type not null), grava aqui em
-- vez de só deletar — sem isso, a sincronização (automática ou manual não
-- forçada) recriaria a tarefa na próxima execução, por não sobrar nenhuma
-- linha viva pra carregar a preferência do admin. A sincronização forçada
-- ignora esta tabela de propósito.
create table daily_room_task_exclusions (
  date date not null,
  room_id uuid not null references rooms(id) on delete cascade,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (date, room_id)
);

-- ---------- DAILY ROOM TASK CHECKS (itens marcados) ----------
create table daily_room_task_checks (
  id uuid primary key default uuid_generate_v4(),
  daily_room_task_id uuid not null references daily_room_tasks(id) on delete cascade,
  checklist_item_id uuid not null references checklist_items(id) on delete cascade,
  checked boolean not null default false,
  checked_at timestamptz,
  unique (daily_room_task_id, checklist_item_id)
);

-- ---------- DAILY ROOM TASK OCCURRENCES (ocorrências registradas) ----------
create table daily_room_task_occurrences (
  id uuid primary key default uuid_generate_v4(),
  daily_room_task_id uuid not null references daily_room_tasks(id) on delete cascade,
  occurrence_category_id uuid not null references occurrence_categories(id),
  description text,
  status occurrence_status not null default 'pendente',
  selected_by uuid references profiles(id) on delete set null,
  selected_at timestamptz,
  resolved_by uuid references profiles(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- DAILY ROOM TASK OCCURRENCE PHOTOS (fotos de uma ocorrência) ----------
-- Uma ocorrência pode ter várias fotos (sem limite). storage_path aponta pro
-- arquivo dentro do bucket privado "occurrence-photos" (ver mais abaixo);
-- a leitura sempre passa por uma URL assinada gerada na hora (nunca um link
-- público permanente) — mesmo espírito de nunca persistir arquivo/link que
-- já existia pro PDF de recibo (gerado sob demanda). As fotos permanecem
-- indefinidamente, mesmo depois da ocorrência ser resolvida — viram parte
-- do histórico da tarefa (só são apagadas se a camareira remover a foto ou
-- a ocorrência inteira antes de liberar a suíte).
create table daily_room_task_occurrence_photos (
  id uuid primary key default uuid_generate_v4(),
  occurrence_id uuid not null references daily_room_task_occurrences(id) on delete cascade,
  storage_path text not null,
  uploaded_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------- DAILY BREAKFAST (mesas de café por dia) ----------
create table daily_breakfast (
  id uuid primary key default uuid_generate_v4(),
  date date not null,
  table_id uuid not null references breakfast_tables(id) on delete cascade,
  guest_count int not null default 0,
  notes text,
  value_per_table_snapshot numeric(10,2) not null default 10.00,
  created_at timestamptz not null default now(),
  stays_locked boolean not null default false,
  unique (date, table_id)
);

-- ---------- DAILY BREAKFAST ROOM ASSIGNMENTS (suíte(s) alocada(s) em cada mesa) ----------
-- Uma suíte só pode estar em uma mesa por dia; a Mesa 7 (maior capacidade)
-- pode receber mais de uma suíte — ver PRD_regrasdenegocio.md seção 4.
-- Complementa daily_breakfast (guest_count da mesa continua manual, não
-- somado automaticamente a partir daqui nesta primeira versão).
create table daily_breakfast_room_assignments (
  id uuid primary key default uuid_generate_v4(),
  date date not null,
  table_id uuid not null references breakfast_tables(id) on delete cascade,
  room_id uuid not null references rooms(id) on delete cascade,
  guest_count int not null default 0 check (guest_count >= 0),
  created_at timestamptz not null default now(),
  stays_locked boolean not null default false,
  unique (date, room_id)
);

-- ---------- DAILY BREAKFAST ROOM EXCLUSIONS (lápide: suíte removida de propósito) ----------
-- Ver PRD_regrasdenegocio.md seção 1 / CLAUDE.md Parte 15: quando o admin
-- remove uma suíte de uma mesa sem realocá-la em outra, grava aqui em vez
-- de só deletar a linha de daily_breakfast_room_assignments — sem isso, a
-- sincronização (automática ou manual não forçada) recolocaria a suíte em
-- alguma mesa na próxima execução, por não sobrar nenhuma linha viva pra
-- carregar a preferência do admin. A sincronização forçada ignora esta
-- tabela de propósito.
create table daily_breakfast_room_exclusions (
  date date not null,
  room_id uuid not null references rooms(id) on delete cascade,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (date, room_id)
);

-- ---------- DAILY BREAKFAST SETTINGS (observação geral do dia + comissão do dia) ----------
-- A observação do dia é de edição exclusiva do admin, exibida pra
-- camareira acima do layout de mesas. "Total de mesas" e os 4 campos de
-- contagem por tamanho de mesa do PRD seção 4 (quantidade de mesas de
-- 1/2/3 hóspedes, hóspedes na Mesa 07) não são colunas aqui — são sempre
-- calculados na hora a partir de daily_breakfast_room_assignments
-- (`computeTableSizeCounts`, ver CLAUDE.md Partes 16 e 17), nunca
-- persistidos.
--
-- eligible_suites_count e commission_value_snapshot são gravados sempre
-- que a sincronização com a Stays roda (automática ou forçada, nunca pelo
-- admin diretamente): quantas suítes atendem a regra de ocupação pro café
-- da manhã naquele dia (checkInDate < data <= checkOutDate), independente
-- de terem sido efetivamente alocadas a alguma mesa, e o valor da
-- comissão vigente naquele momento. É a base do cálculo de comissão do
-- dia (quantidade × valor) — meses já fechados no Histórico usam o valor
-- congelado aqui; o mês corrente sempre usa o valor atual do campo de
-- comissão, não este.
--
-- eligible_suites_count é anulável de propósito: null significa "essa
-- data nunca foi sincronizada sob esta regra" (dias anteriores a quando
-- essa coluna passou a existir), e a aplicação cai de volta pra regra
-- antiga (contagem de daily_breakfast_room_assignments) nesse caso — uma
-- mudança de regra nunca deve zerar retroativamente um valor que já
-- tinha sido calculado sob a regra anterior.
create table daily_breakfast_settings (
  date date primary key,
  notes text,
  eligible_suites_count int,
  commission_value_snapshot numeric(10,2) not null default 0,
  -- "Cafés servidos" (Módulo Contábil Leva 5) — null = usa o total de
  -- hóspedes hospedados calculado na hora; um valor aqui é sempre um
  -- TETO que só pode ser reduzido, nunca aumentado (ver
  -- setBreakfastGuestsServed).
  guests_served int,
  updated_at timestamptz not null default now()
);

-- ---------- DAILY ARRIVALS (chegadas previstas do dia) ----------
-- nights/guest_count: sincronizáveis com a Stays (PRD seção 3);
-- expected_time/notes nunca são tocados pela sincronização, de propósito.
create table daily_arrivals (
  id uuid primary key default uuid_generate_v4(),
  date date not null,
  room_id uuid not null references rooms(id) on delete cascade,
  guest_name text not null,
  expected_time time,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  nights int,
  guest_count int,
  stays_locked boolean not null default false,
  unique (date, room_id)
);

-- ---------- DAILY DEPARTURES (saídas previstas do dia) ----------
-- guest_name: sincronizável com a Stays (nome de quem está saindo, mesmo
-- padrão de daily_arrivals.guest_name); notes nunca é tocado pela
-- sincronização, de propósito.
create table daily_departures (
  id uuid primary key default uuid_generate_v4(),
  date date not null,
  room_id uuid not null references rooms(id) on delete cascade,
  guest_name text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  stays_locked boolean not null default false,
  unique (date, room_id)
);

-- ---------- MAINTENANCE CATEGORIES (categorias de manutenção preventiva) ----------
-- start_date: data em que a categoria teve (ou terá) sua primeira
-- manutenção; serve de âncora do cronograma para os itens que a seguem
-- (ver maintenance_items.follows_category_start_date). Alterá-la recalcula
-- next_due_date desses itens (função recompute_category_schedule).
create table maintenance_categories (
  id uuid primary key default uuid_generate_v4(),
  name text not null unique,
  active boolean not null default true,
  position int not null default 0,
  start_date date,
  created_at timestamptz not null default now()
);

-- ---------- MAINTENANCE ITEMS (itens de manutenção preventiva, por categoria) ----------
-- next_due_date/status/selected_by/selected_at guardam o ciclo atual do item;
-- ao concluir, o item volta para 'pendente' com next_due_date empurrada pela
-- periodicidade, e a conclusão fica registrada em maintenance_completions.
-- follows_category_start_date/start_date: por padrão o item segue a data
-- inicial da categoria; se um item teve sua primeira manutenção em outra
-- data, follows_category_start_date fica false e start_date guarda a data
-- própria dele, que passa a ser a âncora do seu cronograma (independente da
-- categoria) — ver função recompute_item_schedule.
create table maintenance_items (
  id uuid primary key default uuid_generate_v4(),
  category_id uuid not null references maintenance_categories(id) on delete cascade,
  label text not null,
  description text,
  execution_type maintenance_execution_type not null,
  periodicity_days int not null check (periodicity_days > 0),
  next_due_date date not null default current_date,
  status maintenance_item_status not null default 'pendente',
  selected_by uuid references profiles(id) on delete set null,
  selected_at timestamptz,
  active boolean not null default true,
  position int not null default 0,
  follows_category_start_date boolean not null default true,
  start_date date,
  created_at timestamptz not null default now()
);

-- ---------- MAINTENANCE COMPLETIONS (histórico de execuções concluídas) ----------
create table maintenance_completions (
  id uuid primary key default uuid_generate_v4(),
  item_id uuid not null references maintenance_items(id) on delete cascade,
  due_date date not null,
  completed_by uuid references profiles(id) on delete set null,
  completed_at timestamptz not null default now(),
  external_technician_name text,
  created_at timestamptz not null default now()
);

-- ---------- MINIBAR ITEMS (catálogo de consumo de frigobar) ----------
create table minibar_items (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  price numeric(10,2) not null check (price >= 0),
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);

-- ---------- POOLBAR ITEMS (catálogo do bar da piscina, por categoria) ----------
create table poolbar_items (
  id uuid primary key default uuid_generate_v4(),
  category text,
  name text not null,
  price numeric(10,2) not null check (price >= 0),
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);

-- ---------- ROOM BILLS (conta de bar/frigobar por quarto) ----------
-- Ciclo único por quarto que governa tanto frigobar quanto bar da piscina:
-- aberta -> fechada (camareira bloqueada) -> reaberta (volta a aceitar
-- lançamentos, admin pode editar itens) -> paga (uma conta 'aberta' nova
-- nasce automaticamente). Cada (quarto, guest_slot) tem no máximo 1 conta
-- não-paga — guest_slot é 'unica' quase sempre (mesmo comportamento de
-- sempre: 1 conta por quarto); só vira 'saida_hoje'/'chegada_hoje' num dia
-- de Saída com Chegada em que o hóspede que sai ainda não pagou quando o
-- novo chega, pra nunca misturar o consumo dos dois.
create table room_bills (
  id uuid primary key default uuid_generate_v4(),
  room_id uuid not null references rooms(id) on delete cascade,
  status room_bill_status not null default 'aberta',
  guest_slot room_bill_guest_slot not null default 'unica',
  -- Só para exibição (nunca usado como chave) — nome do hóspede buscado
  -- na Stays, melhor esforço, pode ficar null.
  guest_name_hint text,
  -- Referência opaca (_id da reserva) — nunca o nome do hóspede — pra uma
  -- futura API de consumos ligar a conta paga à reserva correspondente.
  stays_reservation_id text,
  -- Incrementada a cada mudança nesta conta OU em qualquer item/comanda
  -- dela (via trigger — ver bump_room_bill_version/bump_parent_bill_*
  -- mais abaixo), junto com updated_at. Base do histórico de mudanças
  -- versionado (room_bill_change_events) usado pela API de consumos.
  version int not null default 1,
  updated_at timestamptz not null default now(),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid references profiles(id) on delete set null,
  reopened_at timestamptz,
  reopened_by uuid references profiles(id) on delete set null,
  paid_at timestamptz,
  paid_by uuid references profiles(id) on delete set null,
  -- Forma de pagamento informada pela camareira ao registrar o pagamento
  -- (ver pay_room_bill mais abaixo) — null até a conta ser paga.
  payment_method payment_method,
  -- Se o recibo em PDF daquela conta paga foi mandado com sucesso por
  -- e-mail (ver pay_room_bill/mark_receipt_email_sent mais abaixo).
  receipt_email_sent boolean not null default false,
  -- A taxa de serviço de 10% sobre o bar não é obrigatória por lei — o
  -- hóspede pode recusar o pagamento dela ao fechar a conta. Quando isso
  -- acontece, nenhuma comanda desta conta gera comissão de 10% pra quem a
  -- lançou (ver set_room_bill_service_charge_waived mais abaixo).
  service_charge_waived boolean not null default false,
  -- Falso quando o hóspede desta conta já tem uma reserva ativa em OUTRA
  -- suíte hoje (trocou de quarto) — a conta continua existindo/visível
  -- pra fechar/pagar, só sai do seletor de "novo pedido" de comanda, que
  -- passa a oferecer somente a conta da suíte nova (ver
  -- syncRoomBillForActiveReservation/stays-sync.ts).
  available_for_new_orders boolean not null default true
);
create unique index room_bills_one_active_per_room_slot
  on room_bills(room_id, guest_slot) where status <> 'paga';

-- ---------- ROOM BILL MINIBAR ITEMS (lançamentos de frigobar por conta) ----------
-- price_snapshot preserva o preço vigente no momento do lançamento; a
-- quantidade é única por (conta, item) e acumula lançamentos de qualquer
-- camareira/admin enquanto a conta estiver aberta ou reaberta.
create table room_bill_minibar_items (
  id uuid primary key default uuid_generate_v4(),
  bill_id uuid not null references room_bills(id) on delete cascade,
  minibar_item_id uuid not null references minibar_items(id) on delete cascade,
  quantity int not null default 0 check (quantity >= 0),
  price_snapshot numeric(10,2) not null,
  updated_at timestamptz not null default now(),
  unique (bill_id, minibar_item_id)
);

-- ---------- BAR COMANDAS (pedidos de bar da piscina, um por vez, por quarto) ----------
-- O consumo de bar da piscina passa a ser controlado por comandas em vez de
-- um valor acumulado editado diretamente por item (era assim que
-- room_bill_poolbar_items funcionava, removida nesta parte). Uma comanda
-- sempre pertence à conta corrente (room_bills) do quarto no momento em
-- que foi criada/editada; sequence_number é por conta (bill_id),
-- reiniciando em 1 sempre que uma conta nova nasce (ao pagar a anterior).
create table bar_comandas (
  id uuid primary key default uuid_generate_v4(),
  room_id uuid not null references rooms(id) on delete cascade,
  bill_id uuid not null references room_bills(id) on delete cascade,
  sequence_number int not null,
  -- Número exibido nas telas ("Comanda #N"): sequencial por mês (pela
  -- ordem de lançamento, 1 em diante), reiniciando a cada mês — diferente
  -- de sequence_number, que é por conta corrente do quarto e usado só
  -- internamente. Atribuído uma única vez em submit_comanda, nunca
  -- recalculado numa edição.
  monthly_number int,
  status comanda_status not null default 'original',
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  last_action_by uuid references profiles(id) on delete set null,
  last_action_at timestamptz not null default now(),
  unique (bill_id, sequence_number)
);

create table bar_comanda_items (
  id uuid primary key default uuid_generate_v4(),
  comanda_id uuid not null references bar_comandas(id) on delete cascade,
  poolbar_item_id uuid not null references poolbar_items(id) on delete cascade,
  quantity int not null check (quantity > 0),
  price_snapshot numeric(10,2) not null,
  unique (comanda_id, poolbar_item_id)
);

-- ============================================================================
-- ROW LEVEL SECURITY
-- ============================================================================
alter table profiles enable row level security;
alter table rooms enable row level security;
alter table checklist_items enable row level security;
alter table room_checklist_items enable row level security;
alter table occurrence_categories enable row level security;
alter table breakfast_tables enable row level security;
alter table commission_settings enable row level security;
alter table commission_statements enable row level security;
alter table receipt_settings enable row level security;
alter table daily_room_tasks enable row level security;
alter table daily_room_task_checks enable row level security;
alter table daily_room_task_occurrences enable row level security;
alter table daily_room_task_occurrence_photos enable row level security;
alter table daily_breakfast enable row level security;
alter table daily_breakfast_room_assignments enable row level security;
alter table daily_breakfast_room_exclusions enable row level security;
alter table daily_room_task_exclusions enable row level security;
alter table daily_breakfast_settings enable row level security;
alter table daily_arrivals enable row level security;
alter table daily_departures enable row level security;
alter table maintenance_categories enable row level security;
alter table maintenance_items enable row level security;
alter table maintenance_completions enable row level security;
alter table minibar_items enable row level security;
alter table poolbar_items enable row level security;
alter table room_bills enable row level security;
alter table room_bill_minibar_items enable row level security;
alter table bar_comandas enable row level security;
alter table bar_comanda_items enable row level security;

-- Helper: is the current user an admin?
create or replace function is_admin() returns boolean as $$
  select exists (
    select 1 from profiles where id = auth.uid() and role = 'admin' and active = true
  );
$$ language sql security definer stable;

-- Helper: is the current user a funcionário de manutenção?
create or replace function is_manutencao() returns boolean as $$
  select exists (
    select 1 from profiles where id = auth.uid() and role = 'manutencao' and active = true
  );
$$ language sql security definer stable;

-- Helper: is the current user a camareira?
create or replace function is_camareira() returns boolean as $$
  select exists (
    select 1 from profiles where id = auth.uid() and role = 'camareira' and active = true
  );
$$ language sql security definer stable;

-- profiles: user can read own profile; admin can read/write all
create policy "profiles_select_own_or_admin" on profiles for select
  using (id = auth.uid() or is_admin());
create policy "profiles_admin_all" on profiles for all
  using (is_admin()) with check (is_admin());
-- funcionário de manutenção precisa ler o nome da camareira que registrou cada
-- ocorrência e o nome de colegas que selecionaram/resolveram outras ocorrências
create policy "profiles_manutencao_select_camareiras" on profiles for select
  using (is_manutencao() and role in ('camareira', 'manutencao'));
-- camareira precisa ver o nome de qual colega registrou/editou/cancelou uma
-- comanda (tela "Comanda"), mesmo quando não foi ela mesma
create policy "profiles_camareira_select_camareiras" on profiles for select
  using (is_camareira() and role = 'camareira');

-- rooms: everyone authenticated can read; only admin writes
create policy "rooms_select_authenticated" on rooms for select using (auth.uid() is not null);
create policy "rooms_admin_write" on rooms for insert with check (is_admin());
create policy "rooms_admin_update" on rooms for update using (is_admin());
create policy "rooms_admin_delete" on rooms for delete using (is_admin());

-- checklist_items
create policy "checklist_items_select_authenticated" on checklist_items for select using (auth.uid() is not null);
create policy "checklist_items_admin_write" on checklist_items for insert with check (is_admin());
create policy "checklist_items_admin_update" on checklist_items for update using (is_admin());
create policy "checklist_items_admin_delete" on checklist_items for delete using (is_admin());

-- room_checklist_items
create policy "rci_select_authenticated" on room_checklist_items for select using (auth.uid() is not null);
create policy "rci_admin_write" on room_checklist_items for insert with check (is_admin());
create policy "rci_admin_update" on room_checklist_items for update using (is_admin());
create policy "rci_admin_delete" on room_checklist_items for delete using (is_admin());

-- occurrence_categories
create policy "occ_cat_select_authenticated" on occurrence_categories for select using (auth.uid() is not null);
create policy "occ_cat_admin_write" on occurrence_categories for insert with check (is_admin());
create policy "occ_cat_admin_update" on occurrence_categories for update using (is_admin());
create policy "occ_cat_admin_delete" on occurrence_categories for delete using (is_admin());

-- breakfast_tables
create policy "bt_select_authenticated" on breakfast_tables for select using (auth.uid() is not null);
create policy "bt_admin_write" on breakfast_tables for insert with check (is_admin());
create policy "bt_admin_update" on breakfast_tables for update using (is_admin());
create policy "bt_admin_delete" on breakfast_tables for delete using (is_admin());

-- commission_settings
create policy "cs_select_authenticated" on commission_settings for select using (auth.uid() is not null);
create policy "cs_admin_update" on commission_settings for update using (is_admin());

-- commission_statements
create policy "cst_admin_all" on commission_statements for all using (is_admin()) with check (is_admin());

-- receipt_settings
create policy "rs_select_authenticated" on receipt_settings for select using (auth.uid() is not null);
create policy "rs_admin_update" on receipt_settings for update using (is_admin());

-- daily_room_tasks: admin full; camareira can see her own tasks plus unclaimed ones (to
-- choose from), can claim an unclaimed task, and can update/finish tasks she already owns.
create policy "drt_admin_all" on daily_room_tasks for all using (is_admin()) with check (is_admin());
create policy "drt_camareira_select" on daily_room_tasks for select
  using (assigned_to = auth.uid());
create policy "drt_camareira_select_available" on daily_room_tasks for select
  using (assigned_to is null);
create policy "drt_camareira_update_own" on daily_room_tasks for update
  using (assigned_to = auth.uid())
  with check (assigned_to = auth.uid());
create policy "drt_camareira_claim" on daily_room_tasks for update
  using (assigned_to is null)
  with check (assigned_to = auth.uid());
-- funcionário de manutenção só usa esta tabela para enxergar em qual quarto/dia/camareira
-- se deu cada ocorrência (join a partir de daily_room_task_occurrences); leitura ampla.
create policy "drt_manutencao_select" on daily_room_tasks for select
  using (is_manutencao());

-- daily_room_task_checks: admin full; camareira can read/update checks of her own tasks
create policy "drtc_admin_all" on daily_room_task_checks for all using (is_admin()) with check (is_admin());
create policy "drtc_camareira_select" on daily_room_task_checks for select
  using (exists (select 1 from daily_room_tasks t where t.id = daily_room_task_id and t.assigned_to = auth.uid()));
create policy "drtc_camareira_update" on daily_room_task_checks for update
  using (exists (select 1 from daily_room_tasks t where t.id = daily_room_task_id and t.assigned_to = auth.uid()))
  with check (exists (select 1 from daily_room_tasks t where t.id = daily_room_task_id and t.assigned_to = auth.uid()));

-- daily_room_task_occurrences: admin full; camareira can insert/select occurrences of her own tasks
create policy "drto_admin_all" on daily_room_task_occurrences for all using (is_admin()) with check (is_admin());
create policy "drto_camareira_select" on daily_room_task_occurrences for select
  using (exists (select 1 from daily_room_tasks t where t.id = daily_room_task_id and t.assigned_to = auth.uid()));
create policy "drto_camareira_insert" on daily_room_task_occurrences for insert
  with check (exists (select 1 from daily_room_tasks t where t.id = daily_room_task_id and t.assigned_to = auth.uid()));
-- Bug real pré-existente, encontrado ao testar a Parte 48 (fotos de
-- ocorrência): nunca existiu uma policy de DELETE pra camareira nesta
-- tabela — o botão "X" de apagar uma ocorrência inteira sempre falhava
-- silenciosamente (RLS bloqueava, 0 linhas afetadas, sem erro nenhum).
create policy "drto_camareira_delete" on daily_room_task_occurrences for delete
  using (exists (select 1 from daily_room_tasks t where t.id = daily_room_task_id and t.assigned_to = auth.uid()));

-- daily_room_task_occurrences: funcionário de manutenção vê toda ocorrência ainda não
-- resolvida (garante pelo menos hoje/ontem, e mantém as mais antigas até serem
-- resolvidas); some da tela assim que marcada como resolvida.
create policy "drto_manutencao_select" on daily_room_task_occurrences for select
  using (is_manutencao() and status <> 'resolvida');

-- daily_room_task_occurrence_photos: mesmo espelhamento de acesso da
-- ocorrência a que a foto pertence — admin tudo; camareira lê/insere/apaga
-- só fotos de ocorrências das próprias tarefas; manutenção lê fotos de
-- ocorrências ainda não resolvidas. O upload/leitura do arquivo em si
-- (bytes no bucket) sempre passa pelo client admin/service-role dentro de
-- Server Actions (ver src/lib/actions/occurrence-photos.ts) — só esta
-- tabela de metadados (caminho do arquivo) é que passa por RLS normal.
create policy "drtop_admin_all" on daily_room_task_occurrence_photos for all using (is_admin()) with check (is_admin());
create policy "drtop_camareira_select" on daily_room_task_occurrence_photos for select
  using (exists (
    select 1 from daily_room_task_occurrences o
    join daily_room_tasks t on t.id = o.daily_room_task_id
    where o.id = occurrence_id and t.assigned_to = auth.uid()
  ));
create policy "drtop_camareira_insert" on daily_room_task_occurrence_photos for insert
  with check (exists (
    select 1 from daily_room_task_occurrences o
    join daily_room_tasks t on t.id = o.daily_room_task_id
    where o.id = occurrence_id and t.assigned_to = auth.uid()
  ));
create policy "drtop_camareira_delete" on daily_room_task_occurrence_photos for delete
  using (exists (
    select 1 from daily_room_task_occurrences o
    join daily_room_tasks t on t.id = o.daily_room_task_id
    where o.id = occurrence_id and t.assigned_to = auth.uid()
  ));
create policy "drtop_manutencao_select" on daily_room_task_occurrence_photos for select
  using (exists (
    select 1 from daily_room_task_occurrences o
    where o.id = occurrence_id and is_manutencao() and o.status <> 'resolvida'
  ));

-- Selecionar/resolver uma ocorrência é feito por funções security definer
-- (abaixo), não por policy de UPDATE: evita depender da combinação de
-- múltiplas policies permissivas de UPDATE na mesma tabela.
create or replace function select_occurrence(occ_id uuid) returns void as $$
begin
  if not is_manutencao() then
    raise exception 'not authorized';
  end if;

  update daily_room_task_occurrences
  set status = 'selecionada', selected_by = auth.uid(), selected_at = now()
  where id = occ_id and status = 'pendente';
end;
$$ language plpgsql security definer;

create or replace function resolve_occurrence(occ_id uuid) returns void as $$
begin
  if not is_manutencao() then
    raise exception 'not authorized';
  end if;

  update daily_room_task_occurrences
  set status = 'resolvida', resolved_by = auth.uid(), resolved_at = now()
  where id = occ_id and selected_by = auth.uid();
end;
$$ language plpgsql security definer;

-- Marcar/desmarcar um item de checklist é feito por função security definer:
-- colapsa em 1 round trip o que seriam 1 select + até 3 updates sequenciais
-- (check + status da tarefa + started_at), reduzindo o delay percebido pela
-- camareira ao clicar no item.
create or replace function toggle_daily_room_task_check(p_check_id uuid, p_checked boolean)
returns void as $$
declare
  v_task_id uuid;
begin
  select daily_room_task_id into v_task_id
  from daily_room_task_checks
  where id = p_check_id;

  if v_task_id is null then
    raise exception 'check not found';
  end if;

  if not exists (
    select 1 from daily_room_tasks
    where id = v_task_id and assigned_to = auth.uid()
  ) then
    raise exception 'not authorized';
  end if;

  update daily_room_task_checks
  set checked = p_checked, checked_at = case when p_checked then now() else null end
  where id = p_check_id;

  update daily_room_tasks
  set status = 'em_andamento'
  where id = v_task_id and status = 'pendente';

  update daily_room_tasks
  set started_at = now()
  where id = v_task_id and started_at is null;
end;
$$ language plpgsql security definer;

-- Cancela um serviço pendente (dia anterior) ainda não reivindicado por
-- ninguém. Usa função security definer (em vez de mais uma policy de UPDATE
-- na mesma tabela, que já tem drt_camareira_update_own/drt_camareira_claim)
-- para não repetir o problema já documentado de policies de UPDATE
-- combinadas cobrindo mais de uma transição de estado na mesma tabela.
create or replace function cancel_daily_room_task(p_task_id uuid) returns void as $$
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;

  update daily_room_tasks
  set status = 'cancelado', cancelled_by = auth.uid(), cancelled_at = now()
  where id = p_task_id and status = 'pendente' and assigned_to is null;
end;
$$ language plpgsql security definer;

-- Camareira cancela a própria escolha de uma suíte já reivindicada (antes
-- de finalizar): devolve o serviço pra lista de disponíveis, apagando tudo
-- que foi preenchido nessa reivindicação. Diferente de cancel_daily_room_task
-- acima, que só cancela um serviço PENDENTE ainda não reivindicado por
-- ninguém. Precisa ser security definer porque drt_camareira_update_own
-- exige with check (assigned_to = auth.uid()), que rejeitaria a transição
-- assigned_to -> null.
create or replace function cancel_own_claimed_task(p_task_id uuid) returns void as $$
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;

  if not exists (
    select 1 from daily_room_tasks
    where id = p_task_id and assigned_to = auth.uid() and status in ('pendente', 'em_andamento')
  ) then
    raise exception 'not authorized';
  end if;

  delete from daily_room_task_occurrences where daily_room_task_id = p_task_id;

  update daily_room_task_checks
  set checked = false, checked_at = null
  where daily_room_task_id = p_task_id;

  update daily_room_tasks
  set assigned_to = null, claimed_at = null, started_at = null, status = 'pendente', notes = null
  where id = p_task_id;
end;
$$ language plpgsql security definer;

-- Permite ao admin reordenar itens de checklist (arrumação/troca/preparação
-- chegada) e itens de manutenção preventiva, incluindo inserir um item novo
-- em qualquer posição (primeiro, último ou intermediária). Recebe a lista
-- completa de ids já na ordem final desejada (escopada por type/category_id)
-- e reescreve a coluna position de todos eles em 1 round trip.
create or replace function reorder_checklist_items(p_type checklist_type, p_ordered_ids uuid[])
returns void as $$
begin
  if not is_admin() then
    raise exception 'not authorized';
  end if;

  update checklist_items ci
  set position = x.idx
  from unnest(p_ordered_ids) with ordinality as x(id, idx)
  where ci.id = x.id and ci.type = p_type;
end;
$$ language plpgsql security definer;

create or replace function reorder_maintenance_items(p_category_id uuid, p_ordered_ids uuid[])
returns void as $$
begin
  if not is_admin() then
    raise exception 'not authorized';
  end if;

  update maintenance_items mi
  set position = x.idx
  from unnest(p_ordered_ids) with ordinality as x(id, idx)
  where mi.id = x.id and mi.category_id = p_category_id;
end;
$$ language plpgsql security definer;

-- daily_breakfast: everyone authenticated reads; only admin writes
create policy "db_select_authenticated" on daily_breakfast for select using (auth.uid() is not null);
create policy "db_admin_write" on daily_breakfast for insert with check (is_admin());
create policy "db_admin_update" on daily_breakfast for update using (is_admin());
create policy "db_admin_delete" on daily_breakfast for delete using (is_admin());

-- daily_breakfast_room_assignments: everyone authenticated reads; only admin writes
create policy "dbra_select_authenticated" on daily_breakfast_room_assignments for select using (auth.uid() is not null);
create policy "dbra_admin_write" on daily_breakfast_room_assignments for insert with check (is_admin());
create policy "dbra_admin_update" on daily_breakfast_room_assignments for update using (is_admin());
create policy "dbra_admin_delete" on daily_breakfast_room_assignments for delete using (is_admin());

-- daily_breakfast_room_exclusions / daily_room_task_exclusions: everyone
-- authenticated reads; only admin writes (só insert/delete — não há campo
-- pra atualizar, ver CLAUDE.md Parte 15).
create policy "dbre_select_authenticated" on daily_breakfast_room_exclusions for select using (auth.uid() is not null);
create policy "dbre_admin_insert" on daily_breakfast_room_exclusions for insert with check (is_admin());
create policy "dbre_admin_delete" on daily_breakfast_room_exclusions for delete using (is_admin());

create policy "drte_select_authenticated" on daily_room_task_exclusions for select using (auth.uid() is not null);
create policy "drte_admin_insert" on daily_room_task_exclusions for insert with check (is_admin());
create policy "drte_admin_delete" on daily_room_task_exclusions for delete using (is_admin());

-- daily_breakfast_settings: everyone authenticated reads; only admin writes
create policy "dbs_select_authenticated" on daily_breakfast_settings for select using (auth.uid() is not null);
create policy "dbs_admin_write" on daily_breakfast_settings for insert with check (is_admin());
create policy "dbs_admin_update" on daily_breakfast_settings for update using (is_admin());
create policy "dbs_admin_delete" on daily_breakfast_settings for delete using (is_admin());

-- daily_arrivals: everyone authenticated reads; only admin writes
create policy "da_select_authenticated" on daily_arrivals for select using (auth.uid() is not null);
create policy "da_admin_write" on daily_arrivals for insert with check (is_admin());
create policy "da_admin_update" on daily_arrivals for update using (is_admin());
create policy "da_admin_delete" on daily_arrivals for delete using (is_admin());

-- daily_departures: everyone authenticated reads; only admin writes
create policy "dd_select_authenticated" on daily_departures for select using (auth.uid() is not null);
create policy "dd_admin_write" on daily_departures for insert with check (is_admin());
create policy "dd_admin_update" on daily_departures for update using (is_admin());
create policy "dd_admin_delete" on daily_departures for delete using (is_admin());

-- maintenance_categories / maintenance_items / maintenance_completions:
-- todo autenticado lê (admin e funcionário de manutenção usam essas telas);
-- só admin edita direto. Selecionar/concluir itens é feito por funções
-- security definer abaixo, não por policy de UPDATE (mesmo motivo do fix
-- aplicado às ocorrências: evita a combinação de múltiplas policies de
-- UPDATE permissivas na mesma tabela).
create policy "mc_select_authenticated" on maintenance_categories for select using (auth.uid() is not null);
create policy "mc_admin_write" on maintenance_categories for insert with check (is_admin());
create policy "mc_admin_update" on maintenance_categories for update using (is_admin());
create policy "mc_admin_delete" on maintenance_categories for delete using (is_admin());

create policy "mi_select_authenticated" on maintenance_items for select using (auth.uid() is not null);
create policy "mi_admin_write" on maintenance_items for insert with check (is_admin());
create policy "mi_admin_update" on maintenance_items for update using (is_admin());
create policy "mi_admin_delete" on maintenance_items for delete using (is_admin());

create policy "mcomp_select_authenticated" on maintenance_completions for select using (auth.uid() is not null);

-- Seleciona (reivindica) para si todos os itens pendentes de uma categoria
-- cuja data prevista caia no intervalo informado (o "card" de uma semana
-- específica, corrente ou atrasada).
create or replace function claim_maintenance_category(cat_id uuid, due_from date, due_to date) returns void as $$
begin
  if not is_manutencao() then
    raise exception 'not authorized';
  end if;

  update maintenance_items
  set status = 'selecionada', selected_by = auth.uid(), selected_at = now()
  where category_id = cat_id
    and active = true
    and status = 'pendente'
    and next_due_date between due_from and due_to;
end;
$$ language plpgsql security definer;

-- Conclui os itens não técnicos (internos), da categoria e do intervalo de
-- datas informados, selecionados pelo próprio funcionário; registra
-- histórico e agenda o próximo ciclo.
create or replace function complete_maintenance_nao_tecnico(cat_id uuid, due_from date, due_to date) returns void as $$
declare
  r record;
begin
  if not is_manutencao() then
    raise exception 'not authorized';
  end if;

  for r in
    select id, next_due_date, periodicity_days
    from maintenance_items
    where category_id = cat_id
      and execution_type = 'nao_tecnico'
      and status = 'selecionada'
      and selected_by = auth.uid()
      and next_due_date between due_from and due_to
  loop
    insert into maintenance_completions (item_id, due_date, completed_by)
    values (r.id, r.next_due_date, auth.uid());

    update maintenance_items
    set status = 'pendente', selected_by = null, selected_at = null,
        next_due_date = current_date + r.periodicity_days
    where id = r.id;
  end loop;
end;
$$ language plpgsql security definer;

-- Conclui os itens técnicos (externos), da categoria e do intervalo de datas
-- informados, selecionados pelo próprio funcionário; o funcionário registra
-- apenas o nome do técnico externo e fica registrado como quem supervisionou.
create or replace function complete_maintenance_tecnico(cat_id uuid, due_from date, due_to date, external_name text) returns void as $$
declare
  r record;
begin
  if not is_manutencao() then
    raise exception 'not authorized';
  end if;
  if external_name is null or btrim(external_name) = '' then
    raise exception 'external technician name is required';
  end if;

  for r in
    select id, next_due_date, periodicity_days
    from maintenance_items
    where category_id = cat_id
      and execution_type = 'tecnico'
      and status = 'selecionada'
      and selected_by = auth.uid()
      and next_due_date between due_from and due_to
  loop
    insert into maintenance_completions (item_id, due_date, completed_by, external_technician_name)
    values (r.id, r.next_due_date, auth.uid(), btrim(external_name));

    update maintenance_items
    set status = 'pendente', selected_by = null, selected_at = null,
        next_due_date = current_date + r.periodicity_days
    where id = r.id;
  end loop;
end;
$$ language plpgsql security definer;

-- Dada uma data de início e uma periodicidade em dias, calcula a próxima
-- data prevista: a própria data de início, se ainda não chegou, ou a
-- primeira ocorrência do ciclo (início + N*periodicidade) a partir de hoje.
create or replace function compute_next_due_date(p_start_date date, p_periodicity_days int)
returns date as $$
  select case
    when p_start_date >= current_date then p_start_date
    else p_start_date + (
      ceil((current_date - p_start_date)::numeric / p_periodicity_days) * p_periodicity_days
    )::int
  end;
$$ language sql stable;

-- Recalcula next_due_date de todos os itens da categoria que seguem a data
-- inicial dela (chamada sempre que o admin define/altera essa data).
create or replace function recompute_category_schedule(p_category_id uuid)
returns void as $$
declare
  v_start_date date;
begin
  if not is_admin() then
    raise exception 'not authorized';
  end if;

  select start_date into v_start_date from maintenance_categories where id = p_category_id;
  if v_start_date is null then
    return;
  end if;

  update maintenance_items
  set next_due_date = compute_next_due_date(v_start_date, periodicity_days)
  where category_id = p_category_id and follows_category_start_date = true;
end;
$$ language plpgsql security definer;

-- Recalcula next_due_date de um único item, a partir da data inicial da
-- categoria (se ele a segue) ou da sua própria data inicial (se não segue).
create or replace function recompute_item_schedule(p_item_id uuid)
returns void as $$
declare
  v_follows boolean;
  v_own_start date;
  v_cat_start date;
  v_periodicity int;
  v_anchor date;
begin
  if not is_admin() then
    raise exception 'not authorized';
  end if;

  select mi.follows_category_start_date, mi.start_date, mi.periodicity_days, mc.start_date
    into v_follows, v_own_start, v_periodicity, v_cat_start
  from maintenance_items mi
  join maintenance_categories mc on mc.id = mi.category_id
  where mi.id = p_item_id;

  v_anchor := case when v_follows then v_cat_start else v_own_start end;
  if v_anchor is null then
    return;
  end if;

  update maintenance_items set next_due_date = compute_next_due_date(v_anchor, v_periodicity) where id = p_item_id;
end;
$$ language plpgsql security definer;

-- minibar_items: todo autenticado lê (camareira usa a lista); só admin edita
create policy "mbi_select_authenticated" on minibar_items for select using (auth.uid() is not null);
create policy "mbi_admin_write" on minibar_items for insert with check (is_admin());
create policy "mbi_admin_update" on minibar_items for update using (is_admin());
create policy "mbi_admin_delete" on minibar_items for delete using (is_admin());

-- poolbar_items: todo autenticado lê; só admin edita
create policy "pbi_select_authenticated" on poolbar_items for select using (auth.uid() is not null);
create policy "pbi_admin_write" on poolbar_items for insert with check (is_admin());
create policy "pbi_admin_update" on poolbar_items for update using (is_admin());
create policy "pbi_admin_delete" on poolbar_items for delete using (is_admin());

-- room_bills: todo autenticado lê (camareira precisa saber se a conta está
-- fechada/reaberta); só admin muda o status (fechar/reabrir/pagar).
create policy "rb_select_authenticated" on room_bills for select using (auth.uid() is not null);
create policy "rb_admin_all" on room_bills for all using (is_admin()) with check (is_admin());

-- room_bill_minibar_items: admin sempre pode; camareira só quando a conta
-- corrente do quarto está aberta ou reaberta (bloqueada quando fechada).
create policy "rbmi_select_authenticated" on room_bill_minibar_items for select using (auth.uid() is not null);
create policy "rbmi_admin_all" on room_bill_minibar_items for all using (is_admin()) with check (is_admin());
create policy "rbmi_camareira_insert" on room_bill_minibar_items for insert
  with check (
    exists (select 1 from profiles where id = auth.uid() and role = 'camareira' and active = true)
    and exists (select 1 from room_bills b where b.id = bill_id and b.status in ('aberta', 'reaberta'))
  );
create policy "rbmi_camareira_update" on room_bill_minibar_items for update
  using (exists (select 1 from room_bills b where b.id = bill_id and b.status in ('aberta', 'reaberta')))
  with check (exists (select 1 from room_bills b where b.id = bill_id and b.status in ('aberta', 'reaberta')));

-- bar_comandas/bar_comanda_items: leitura para qualquer autenticado; escrita
-- só via funções security definer (submit_comanda/edit_comanda/cancel_comanda
-- etc.), nunca INSERT/UPDATE direto pela camareira.
create policy "bc_select_authenticated" on bar_comandas for select using (auth.uid() is not null);
create policy "bc_admin_all" on bar_comandas for all using (is_admin()) with check (is_admin());

create policy "bci_select_authenticated" on bar_comanda_items for select using (auth.uid() is not null);
create policy "bci_admin_all" on bar_comanda_items for all using (is_admin()) with check (is_admin());

insert into minibar_items (name, price, position) values
  ('Água sem gás', 5.00, 1),
  ('Água com gás', 6.00, 2),
  ('Refrigerante', 10.00, 3),
  ('Cerveja', 12.00, 4),
  ('Café expresso', 7.00, 5);

insert into poolbar_items (category, name, price, position) values
  ('Petiscos', 'Bolinho de Bacalhau (10un)', 60.00, 1),
  ('Petiscos', 'Pastel Camarão (6un)', 55.00, 2),
  ('Petiscos', 'Pastel de Queijo (6un)', 50.00, 3),
  ('Petiscos', 'Caldo de Camarão', 45.00, 4),
  ('Petiscos', 'Camarão Alho Óleo c/Macaxeira', 90.00, 5),
  ('Petiscos', 'Macaxeira frita', 30.00, 6),
  ('Petiscos', 'Camarão frito', 60.00, 7),
  ('Petiscos', 'Filé Camarão c/Macaxeira', 110.00, 8),
  ('Petiscos', 'Filé Mignon trinchado c/Macaxeira', 85.00, 9),
  ('Petiscos', 'Salada trivial', 60.00, 10),
  ('Petiscos', 'Americano', 30.00, 11),
  ('Bebidas', 'Caipirinha', 25.00, 12),
  ('Bebidas', 'Caipiroska Smirnoff', 35.00, 13),
  ('Bebidas', 'Caipiroska Absolut', 45.00, 14),
  ('Bebidas', 'Caipifruta Cachaça', 30.00, 15),
  ('Bebidas', 'Caipifruta Smirnoff', 40.00, 16),
  ('Bebidas', 'Gim Tônica à moda da casa (Tanqueray)', 50.00, 17),
  ('Bebidas', 'Campari', 15.00, 18),
  ('Bebidas', 'Água de Coco', 8.00, 19),
  ('Bebidas', 'Água sem gás', 5.00, 20),
  ('Bebidas', 'Água com gás', 6.00, 21),
  ('Bebidas', 'Refrigerante', 10.00, 22),
  ('Bebidas', 'Cerveja', 12.00, 23),
  ('Bebidas', 'Café expresso', 7.00, 24);

-- Não há seed de room_bills aqui porque rooms só é populado depois, por
-- seed.sql: a conta 'aberta' de cada quarto é criada sob demanda pelo
-- próprio app (Server Action) na primeira vez que é necessária.

-- Garante (e retorna) a conta não-paga corrente de um quarto, criando-a se
-- ainda não existir. Só admin pode inserir em room_bills via RLS comum, mas
-- qualquer usuário autenticado (inclusive camareira, ao lançar consumo pela
-- primeira vez num quarto novo) precisa conseguir garantir essa conta —
-- daí a função security definer, no mesmo padrão de select_occurrence etc.
create or replace function ensure_room_bill(p_room_id uuid, p_guest_slot room_bill_guest_slot default 'unica')
returns room_bills as $$
declare
  v_bill room_bills;
begin
  if auth.uid() is null then
    raise exception 'not authorized';
  end if;

  select * into v_bill from room_bills where room_id = p_room_id and guest_slot = p_guest_slot and status <> 'paga' limit 1;
  if v_bill.id is not null then
    return v_bill;
  end if;

  insert into room_bills (room_id, status, guest_slot) values (p_room_id, 'aberta', p_guest_slot) returning * into v_bill;
  return v_bill;
end;
$$ language plpgsql security definer;

-- Cria uma comanda nova para o quarto informado, na conta corrente dele.
-- p_items: jsonb tipo [{"item_id": "uuid", "quantity": 2}, ...] (itens com
-- quantidade 0 são ignorados). Bloqueia se a conta do quarto está fechada.
create or replace function submit_comanda(p_room_id uuid, p_items jsonb, p_guest_slot room_bill_guest_slot default 'unica')
returns uuid as $$
declare
  v_bill_id uuid;
  v_bill_status room_bill_status;
  v_comanda_id uuid;
  v_next_seq int;
  v_next_monthly int;
  v_item jsonb;
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;

  select id, status into v_bill_id, v_bill_status
  from room_bills where room_id = p_room_id and guest_slot = p_guest_slot and status <> 'paga'
  for update;

  if v_bill_id is null then
    insert into room_bills (room_id, status, guest_slot) values (p_room_id, 'aberta', p_guest_slot)
    returning id, status into v_bill_id, v_bill_status;
  end if;

  if v_bill_status = 'fechada' then
    raise exception 'A conta deste quarto está fechada.';
  end if;

  select coalesce(max(sequence_number), 0) + 1 into v_next_seq
  from bar_comandas where bill_id = v_bill_id;

  select coalesce(max(monthly_number), 0) + 1 into v_next_monthly
  from bar_comandas
  where created_at >= date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';

  insert into bar_comandas (room_id, bill_id, sequence_number, monthly_number, status, created_by, last_action_by)
  values (p_room_id, v_bill_id, v_next_seq, v_next_monthly, 'original', auth.uid(), auth.uid())
  returning id into v_comanda_id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if (v_item->>'quantity')::int > 0 then
      insert into bar_comanda_items (comanda_id, poolbar_item_id, quantity, price_snapshot)
      select v_comanda_id, (v_item->>'item_id')::uuid, (v_item->>'quantity')::int, pi.price
      from poolbar_items pi where pi.id = (v_item->>'item_id')::uuid;
    end if;
  end loop;

  -- Baixa de estoque no momento do pedido (Módulo Contábil Leva 4) — via
  -- ficha técnica, mesma soma por ingrediente de sempre.
  insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_room_bill_id, notes)
  select r.inventory_item_id, 'baixa_consumo_hospede',
    -sum(bci.quantity * r.portions_count * r.amount_per_portion), v_bill_id,
    'Baixa automática ao registrar a comanda'
  from bar_comanda_items bci
  join inventory_item_recipes r on r.poolbar_item_id = bci.poolbar_item_id
  where bci.comanda_id = v_comanda_id and bci.quantity > 0
  group by r.inventory_item_id;

  return v_comanda_id;
end;
$$ language plpgsql security definer;

-- Edita uma comanda existente: pode trocar o quarto (e, com ele, a conta e
-- a numeração passam a ser as do novo quarto) e substitui todos os itens
-- pelos informados. Bloqueia se a comanda já foi cancelada, se a conta
-- atual da comanda está fechada ou já foi paga, ou se a conta de destino
-- está fechada.
create or replace function edit_comanda(p_comanda_id uuid, p_room_id uuid, p_items jsonb, p_guest_slot room_bill_guest_slot default 'unica')
returns void as $$
declare
  v_old_bill_id uuid;
  v_old_bill_status room_bill_status;
  v_old_comanda_status comanda_status;
  v_old_seq int;
  v_new_bill_id uuid;
  v_new_bill_status room_bill_status;
  v_next_seq int;
  v_item jsonb;
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;

  select c.bill_id, c.status, c.sequence_number, b.status
    into v_old_bill_id, v_old_comanda_status, v_old_seq, v_old_bill_status
  from bar_comandas c
  join room_bills b on b.id = c.bill_id
  where c.id = p_comanda_id
  for update of c;

  if v_old_bill_id is null then
    raise exception 'Comanda não encontrada.';
  end if;
  if v_old_comanda_status = 'cancelada' then
    raise exception 'Comanda cancelada não pode ser editada.';
  end if;
  if v_old_bill_status not in ('aberta', 'reaberta') then
    raise exception 'A conta deste quarto está fechada ou já foi paga.';
  end if;

  select id, status into v_new_bill_id, v_new_bill_status
  from room_bills where room_id = p_room_id and guest_slot = p_guest_slot and status <> 'paga'
  for update;

  if v_new_bill_id is null then
    insert into room_bills (room_id, status, guest_slot) values (p_room_id, 'aberta', p_guest_slot)
    returning id, status into v_new_bill_id, v_new_bill_status;
  end if;

  if v_new_bill_status = 'fechada' then
    raise exception 'A conta deste quarto está fechada.';
  end if;

  if v_new_bill_id <> v_old_bill_id then
    select coalesce(max(sequence_number), 0) + 1 into v_next_seq
    from bar_comandas where bill_id = v_new_bill_id;
  else
    v_next_seq := v_old_seq;
  end if;

  update bar_comandas
  set room_id = p_room_id,
      bill_id = v_new_bill_id,
      sequence_number = v_next_seq,
      status = 'editada',
      last_action_by = auth.uid(),
      last_action_at = now()
  where id = p_comanda_id;

  -- Estorna o estoque dos itens ANTIGOS (já baixado quando a comanda foi
  -- lançada/editada da última vez) antes de substituí-los.
  insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_room_bill_id, notes)
  select r.inventory_item_id, 'baixa_consumo_hospede',
    sum(bci.quantity * r.portions_count * r.amount_per_portion), v_old_bill_id,
    'Estorno de estoque — comanda editada'
  from bar_comanda_items bci
  join inventory_item_recipes r on r.poolbar_item_id = bci.poolbar_item_id
  where bci.comanda_id = p_comanda_id and bci.quantity > 0
  group by r.inventory_item_id;

  delete from bar_comanda_items where comanda_id = p_comanda_id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if (v_item->>'quantity')::int > 0 then
      insert into bar_comanda_items (comanda_id, poolbar_item_id, quantity, price_snapshot)
      select p_comanda_id, (v_item->>'item_id')::uuid, (v_item->>'quantity')::int, pi.price
      from poolbar_items pi where pi.id = (v_item->>'item_id')::uuid;
    end if;
  end loop;

  -- Baixa o estoque dos itens NOVOS.
  insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_room_bill_id, notes)
  select r.inventory_item_id, 'baixa_consumo_hospede',
    -sum(bci.quantity * r.portions_count * r.amount_per_portion), v_new_bill_id,
    'Baixa automática ao editar a comanda'
  from bar_comanda_items bci
  join inventory_item_recipes r on r.poolbar_item_id = bci.poolbar_item_id
  where bci.comanda_id = p_comanda_id and bci.quantity > 0
  group by r.inventory_item_id;
end;
$$ language plpgsql security definer;

-- p_ingredients_recovered: desde o Módulo Contábil Leva 4, deixou de ser
-- opcional perguntar isso ao cancelar — o estoque já foi baixado no
-- momento do pedido, então cancelar precisa decidir explicitamente se ele
-- volta (true, prato não chegou a ser preparado) ou fica baixado (false,
-- já foi preparado/perdido). Só restaura na primeira vez que a comanda é
-- de fato cancelada (uma chamada redundante numa já cancelada não
-- restaura de novo).
create or replace function cancel_comanda(p_comanda_id uuid, p_ingredients_recovered boolean)
returns void as $$
declare
  v_bill_id uuid;
  v_bill_status room_bill_status;
  v_old_status comanda_status;
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;

  select c.bill_id, c.status, b.status into v_bill_id, v_old_status, v_bill_status
  from bar_comandas c
  join room_bills b on b.id = c.bill_id
  where c.id = p_comanda_id
  for update of c;

  if v_bill_id is null then
    raise exception 'Comanda não encontrada.';
  end if;
  if v_bill_status not in ('aberta', 'reaberta') then
    raise exception 'A conta deste quarto está fechada ou já foi paga.';
  end if;

  update bar_comandas
  set status = 'cancelada', last_action_by = auth.uid(), last_action_at = now()
  where id = p_comanda_id and status <> 'cancelada';

  if v_old_status <> 'cancelada' and p_ingredients_recovered then
    insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_room_bill_id, notes)
    select r.inventory_item_id, 'baixa_consumo_hospede',
      sum(bci.quantity * r.portions_count * r.amount_per_portion), v_bill_id,
      'Estorno de estoque — comanda cancelada (ingredientes recuperados)'
    from bar_comanda_items bci
    join inventory_item_recipes r on r.poolbar_item_id = bci.poolbar_item_id
    where bci.comanda_id = p_comanda_id and bci.quantity > 0
    group by r.inventory_item_id;
  end if;
end;
$$ language plpgsql security definer;

-- Fechar/reabrir/marcar como paga a conta do quarto: agora ação da
-- camareira (antes era do admin).
create or replace function close_room_bill(p_room_id uuid, p_guest_slot room_bill_guest_slot default 'unica')
returns void as $$
declare
  v_bill_id uuid;
  v_status room_bill_status;
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;

  select id, status into v_bill_id, v_status
  from room_bills where room_id = p_room_id and guest_slot = p_guest_slot and status <> 'paga'
  for update;
  if v_bill_id is null then
    insert into room_bills (room_id, status, guest_slot) values (p_room_id, 'aberta', p_guest_slot)
    returning id, status into v_bill_id, v_status;
  end if;
  if v_status = 'fechada' then
    raise exception 'A conta deste quarto já está fechada.';
  end if;

  update room_bills set status = 'fechada', closed_at = now(), closed_by = auth.uid() where id = v_bill_id;
end;
$$ language plpgsql security definer;

create or replace function reopen_room_bill(p_room_id uuid, p_guest_slot room_bill_guest_slot default 'unica')
returns void as $$
declare
  v_bill_id uuid;
  v_status room_bill_status;
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;

  select id, status into v_bill_id, v_status
  from room_bills where room_id = p_room_id and guest_slot = p_guest_slot and status <> 'paga'
  for update;
  if v_status is distinct from 'fechada' then
    raise exception 'Só é possível reabrir uma conta fechada.';
  end if;

  update room_bills set status = 'reaberta', reopened_at = now(), reopened_by = auth.uid() where id = v_bill_id;
end;
$$ language plpgsql security definer;

-- Devolve o id da conta recém-paga: o código usa isso pra gerar e mandar
-- por e-mail o recibo em PDF daquela conta específica logo em seguida.
-- Recebe também o método de pagamento escolhido pela camareira (não há
-- valor parcial nem estorno neste app — o total é sempre o já calculado).
-- Ao pagar, só nasce uma conta nova 'única' se não sobrar nenhuma outra
-- conta não-paga pro mesmo quarto — evita criar uma terceira conta quando
-- a de "chegada de hoje" já está ativa ao pagar a de "saída de hoje".
create or replace function pay_room_bill(p_room_id uuid, p_payment_method payment_method, p_guest_slot room_bill_guest_slot default 'unica')
returns uuid as $$
declare
  v_bill_id uuid;
  v_status room_bill_status;
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;

  select id, status into v_bill_id, v_status
  from room_bills where room_id = p_room_id and guest_slot = p_guest_slot and status <> 'paga'
  for update;
  if v_status is distinct from 'fechada' then
    raise exception 'Feche a conta antes de registrar o pagamento.';
  end if;

  update room_bills
  set status = 'paga', paid_at = now(), paid_by = auth.uid(), payment_method = p_payment_method
  where id = v_bill_id;

  if not exists (select 1 from room_bills where room_id = p_room_id and status <> 'paga') then
    insert into room_bills (room_id, status, guest_slot) values (p_room_id, 'aberta', 'unica');
  end if;

  return v_bill_id;
end;
$$ language plpgsql security definer;

-- Grava se o e-mail do recibo (PDF da conta paga) foi enviado com sucesso —
-- o envio em si é "melhor esforço" e nunca bloqueia o pagamento; isso só
-- registra o resultado pra o admin ver e poder reenviar manualmente.
create or replace function mark_receipt_email_sent(p_bill_id uuid, p_sent boolean)
returns void as $$
begin
  if not (is_camareira() or is_admin()) then
    raise exception 'not authorized';
  end if;

  update room_bills set receipt_email_sent = p_sent where id = p_bill_id;
end;
$$ language plpgsql security definer;

-- Isenta (ou volta a cobrar) a taxa de serviço de 10% da conta corrente do
-- quarto — ação da camareira, permitida em qualquer status não pago.
create or replace function set_room_bill_service_charge_waived(p_room_id uuid, p_waived boolean, p_guest_slot room_bill_guest_slot default 'unica')
returns void as $$
declare
  v_bill_id uuid;
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;

  select id into v_bill_id
  from room_bills where room_id = p_room_id and guest_slot = p_guest_slot and status <> 'paga'
  for update;
  if v_bill_id is null then
    insert into room_bills (room_id, status, guest_slot) values (p_room_id, 'aberta', p_guest_slot) returning id into v_bill_id;
  end if;

  update room_bills set service_charge_waived = p_waived where id = v_bill_id;
end;
$$ language plpgsql security definer;

-- ============================================================================
-- API DE CONSUMOS (PRD_consumos-api-joao-v1.md) — tokens de serviço e
-- histórico de mudanças versionado
-- ============================================================================

-- Tokens de acesso de serviço pra API externa de consumos (item 5) — nunca
-- guardamos o token em texto puro, só o hash SHA-256; o valor real só é
-- mostrado uma vez, no momento da criação, na tela do admin.
create table api_service_tokens (
  id uuid primary key default uuid_generate_v4(),
  label text not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  created_by uuid references profiles(id) on delete set null,
  revoked_at timestamptz
);
alter table api_service_tokens enable row level security;
-- Gestão (listar/criar/revogar) é sempre pelo admin, via sessão normal do
-- app. A validação da própria API externa (rotas /api/integration/v1/*)
-- roda com o client admin/service-role, sem passar por RLS — mesmo padrão
-- já usado pela integração com a Stays.
create policy api_service_tokens_admin_all on api_service_tokens
  for all using (is_admin()) with check (is_admin());

-- Histórico de mudanças versionado (item 4 — endpoint /changes).
-- Implementado via trigger no banco, não em código TypeScript: garante que
-- NENHUM ponto de escrita (Server Action, função SQL security definer,
-- sincronização com a Stays) pode esquecer de registrar uma mudança,
-- porque nenhum deles precisa saber que isso existe.
create table room_bill_change_events (
  id bigserial primary key,
  bill_id uuid not null references room_bills(id) on delete cascade,
  version int not null,
  occurred_at timestamptz not null default now()
);
create index room_bill_change_events_bill_id_idx on room_bill_change_events(bill_id);
alter table room_bill_change_events enable row level security;
-- Só a API externa lê isso (via client admin/service-role, sem RLS);
-- dentro do app, só o admin teria motivo de inspecionar.
create policy room_bill_change_events_admin_select on room_bill_change_events
  for select using (is_admin());

-- Incrementa version/updated_at a cada UPDATE de room_bills — roda ANTES
-- de gravar a linha, então nunca dispara outro UPDATE (sem risco de
-- recursão), diferente de tentar fazer isso num AFTER trigger.
create or replace function bump_room_bill_version() returns trigger as $$
begin
  if tg_op = 'UPDATE' then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$$ language plpgsql;

create trigger room_bills_bump_version
before insert or update on room_bills
for each row execute function bump_room_bill_version();

-- Registra o evento depois que a linha (já com version/updated_at certos)
-- foi de fato gravada. `security definer` porque uma mudança feita pela
-- camareira chega aqui via um UPDATE em room_bills que ela mesma não tem
-- permissão de fazer direto (só via funções security definer específicas)
-- — sem isso, o INSERT falharia sob RLS pra qualquer papel que não seja
-- admin (ver migration 049).
create or replace function log_room_bill_change_event() returns trigger as $$
begin
  insert into room_bill_change_events (bill_id, version) values (new.id, new.version);
  return new;
end;
$$ language plpgsql security definer;

create trigger room_bills_log_change
after insert or update on room_bills
for each row execute function log_room_bill_change_event();

-- Qualquer mudança nos itens/comandas de uma conta também precisa contar
-- como mudança da conta — dispara o mesmo mecanismo acima com um UPDATE
-- "vazio" na conta pai (o SET não muda valor nenhum por si só; quem
-- incrementa version de verdade é o trigger BEFORE já criado acima).
-- `security definer`: a camareira não tem policy de UPDATE direta em
-- room_bills (só via funções específicas), então esse UPDATE combinaria
-- zero linhas sob RLS pra ela — sem erro nenhum, mas também sem nunca
-- disparar o gatilho de version/log (ver migration 049).
create or replace function bump_parent_bill_direct() returns trigger as $$
declare
  v_bill_id uuid;
begin
  v_bill_id := coalesce(new.bill_id, old.bill_id);
  update room_bills set version = version where id = v_bill_id;
  return coalesce(new, old);
end;
$$ language plpgsql security definer;

create trigger room_bill_minibar_items_bump_bill
after insert or update or delete on room_bill_minibar_items
for each row execute function bump_parent_bill_direct();

create trigger bar_comandas_bump_bill
after insert or update or delete on bar_comandas
for each row execute function bump_parent_bill_direct();

-- bar_comanda_items só tem comanda_id — resolve bill_id via bar_comandas
-- antes do mesmo UPDATE "vazio". `security definer` pelo mesmo motivo de
-- bump_parent_bill_direct acima.
create or replace function bump_parent_bill_via_comanda() returns trigger as $$
declare
  v_comanda_id uuid;
  v_bill_id uuid;
begin
  v_comanda_id := coalesce(new.comanda_id, old.comanda_id);
  select bill_id into v_bill_id from bar_comandas where id = v_comanda_id;
  if v_bill_id is not null then
    update room_bills set version = version where id = v_bill_id;
  end if;
  return coalesce(new, old);
end;
$$ language plpgsql security definer;

create trigger bar_comanda_items_bump_bill
after insert or update or delete on bar_comanda_items
for each row execute function bump_parent_bill_via_comanda();

-- ---------- STORAGE (fotos de ocorrência de manutenção) ----------
-- Bucket privado (nunca público) — leitura sempre via URL assinada gerada
-- na hora pelo servidor, nunca um link permanente. Todo acesso ao arquivo
-- em si (upload e leitura) passa pelo client admin/service-role dentro de
-- Server Actions (ver src/lib/actions/occurrence-photos.ts e
-- src/lib/occurrence-photos.ts), então não é preciso nenhuma policy de
-- storage.objects — o service role já ignora RLS. Só a tabela de metadados
-- (daily_room_task_occurrence_photos, acima) passa por RLS normal.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'occurrence-photos',
  'occurrence-photos',
  false,
  5242880, -- 5 MB por arquivo (fotos já chegam comprimidas pelo navegador antes do envio)
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

-- ============================================================================
-- COMPRAS, DESPESAS E ESTOQUE (PRD_compras.md)
-- ============================================================================
-- Resumo do modelo (ver PRD_compras.md pro raciocínio completo):
-- - "Despesa" (expenses/expense_items) é o registro de TUDO que a pousada
--   gasta, com ou sem relação a estoque.
-- - "Estoque" (inventory_items/inventory_movements) é só a fatia das
--   despesas que corresponde a itens consumíveis — e o saldo de cada item
--   nunca é um número guardado à parte: é sempre a soma de todos os
--   movimentos dele (mesmo princípio de "nunca sincronizar o que pode ser
--   calculado na hora" já estabelecido neste projeto nas Partes 16/17).
-- - Papéis: camareira só dá baixa de estoque; funcionário de manutenção dá
--   baixa e também registra compras; admin faz tudo, incluindo cadastro de
--   categorias/itens e contagem física periódica.

-- ---------- INVENTORY ITEMS (catálogo de itens controláveis em estoque) ----------
-- coverage_days ("dias de folga", ver "Itens de estoque e ciclo de
-- compras", PRD_compras.md seção 21): substitui o antigo grupo de giro
-- (tela/tabela excluídas) — direto no item, sempre presente (padrão 7),
-- editável. portion_weight_kg: só pros itens controlados por "porção"
-- (ex.: macaxeira, camarão, filé mignon) — peso médio de 1 porção em kg,
-- usado só pra converter "porções necessárias" em "kg a comprar".
create table inventory_items (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  unit text not null default 'un',
  barcode text unique,
  reorder_point numeric(12,3) not null default 0,
  coverage_days int not null default 7 check (coverage_days > 0),
  portion_weight_kg numeric(10,4),
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now(),
  -- Quebra de estoque (ver seção "INVENTORY COUNT LINES" abaixo): limites
  -- editáveis pelo admin, sempre positivos, com incrementos de 1%.
  quebra_maxima_admitida_pct numeric(6,2) not null default 20 check (quebra_maxima_admitida_pct > 0),
  indice_relativo_maximo_pct numeric(6,2) not null default 200 check (indice_relativo_maximo_pct > 0),
  -- Agrupamento pro relatório de custo do café da manhã (ex.: "Frutas e
  -- ovos" somados como 1 item só, por não termos controle fino de
  -- estoque sobre eles) — null = o item aparece com o próprio nome.
  cost_report_group text,
  -- "É perecível?" (Módulo Contábil Leva 5) — decide como o item entra
  -- no custo do café da manhã: perecível = 100% do comprado no período;
  -- não perecível = o que foi baixado manualmente, valorizado pelo custo
  -- médio. Editável pelo admin, nunca uma lista fixa de nomes.
  is_perishable boolean not null default false,
  -- Validade (migration 077): prazo do produto em dias e quantos dias
  -- antes do vencimento o sistema avisa.
  shelf_life_days int check (shelf_life_days is null or shelf_life_days > 0),
  expiry_alert_days int not null default 7 check (expiry_alert_days >= 0)
);

-- "1 garrafa = 0,75 (unidade-base do item)" — migration 077.
create table inventory_item_unit_conversions (
  id uuid primary key default uuid_generate_v4(),
  inventory_item_id uuid not null references inventory_items(id) on delete cascade,
  unit_name text not null,
  factor numeric(14,6) not null check (factor > 0),
  created_at timestamptz not null default now()
);
create unique index inventory_item_unit_conversions_uq on inventory_item_unit_conversions (inventory_item_id, lower(unit_name));

-- ---------- PLANO DE CONTAS: centro → subcentro → item de custo ----------
-- Substitui por completo o modelo antigo de "categoria de gasto"
-- (Partes 19/20) — ver PRD_compras.md seção 21. "Item de custo" é a
-- conta mais analítica (toda compra/despesa se liga a um item de custo
-- ou a um ativo permanente, nunca a um "centro"/"subcentro" direto —
-- esses dois níveis são só classificação/organização, com rateio
-- percentual em cada um).
-- Centro de custo — item de custo liga direto aqui (sem subcentro no
-- meio, removido no Módulo Contábil Leva 1, ver
-- PRD_compras&contabil.md seção 22.3 item 2; até então havia uma camada
-- de subcentro entre os dois). count_frequency_days: usado pro aviso de
-- contagem física (cada centro é um grupo de contagem próprio).
create table cost_centers (
  id uuid primary key default uuid_generate_v4(),
  name text not null unique,
  count_frequency_days int check (count_frequency_days is null or count_frequency_days > 0),
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);

-- Itens de custo: a conta mais analítica — pode ou não representar
-- estoque (is_inventory). Quando representa, liga a um item de estoque
-- já existente (cadastro separado, nunca a mesma linha — confirmado com
-- o proprietário) — é esse vínculo que faz uma compra lançada nesse item
-- de custo também dar entrada no saldo de estoque dele.
-- Cadastro de produtos (PRD seção 5.1, migration 076): um produto É um
-- item de custo (is_product) + o item de estoque ligado, quando controla
-- estoque. product_type null = "não classificado".
create type product_type as enum (
  'revenda', 'ingrediente_receita', 'material_consumo', 'material_limpeza', 'embalagem', 'outro'
);

create table product_categories (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);
create unique index product_categories_name_uq on product_categories (lower(name));

create table cost_items (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  is_inventory boolean not null default false,
  inventory_item_id uuid references inventory_items(id) on delete set null,
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now(),
  is_product boolean not null default false,
  sku text,
  description text,
  category_id uuid references product_categories(id) on delete set null,
  product_type product_type
);
create unique index cost_items_inventory_item_uq on cost_items (inventory_item_id) where inventory_item_id is not null;
create unique index cost_items_sku_uq on cost_items (lower(sku)) where sku is not null;

-- Item que controla estoque é sempre produto — garantido no banco.
create or replace function cost_items_set_product_flag() returns trigger as $$
begin
  if new.is_inventory then
    new.is_product := true;
  end if;
  return new;
end;
$$ language plpgsql;

create trigger cost_items_product_flag
before insert or update on cost_items
for each row execute function cost_items_set_product_flag();

-- Um item de custo pode pertencer a mais de 1 centro (ex.: "água" em
-- Hospedagem, Café da manhã e Bar da piscina ao mesmo tempo) — o rateio
-- diz quanto do gasto daquele item vai pra cada centro em que aparece.
create table cost_item_centers (
  cost_item_id uuid not null references cost_items(id) on delete cascade,
  center_id uuid not null references cost_centers(id) on delete cascade,
  alloc_pct numeric(6,2) not null check (alloc_pct > 0 and alloc_pct <= 100),
  primary key (cost_item_id, center_id)
);

-- ---------- MÓDULO CONTÁBIL: plano de contas contábil + partidas dobradas ----------
-- Ver PRD_compras&contabil.md seção 22. `code` é o identificador estável
-- usado pelo código do app (nunca editável depois de criado); `display_code`
-- é só o "1.01" cosmético que aparece pro usuário no balancete/livro-razão.
create table ledger_accounts (
  id uuid primary key default uuid_generate_v4(),
  code text not null unique,
  display_code text,
  name text not null,
  account_group ledger_account_group not null,
  requires_cost_center boolean not null default false,
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);

-- Um "lançamento" é 1 evento econômico que gera 2+ linhas (débito/
-- crédito). Nunca é apagado depois de confirmado — uma correção sempre
-- nasce como um novo lançamento de estorno (reverses_entry_id).
create table ledger_entries (
  id uuid primary key default uuid_generate_v4(),
  entry_date date not null,
  document_date date,
  cash_date date,
  description text not null,
  origin text not null,
  source_type text,
  source_id uuid,
  status ledger_entry_status not null default 'confirmado',
  reverses_entry_id uuid references ledger_entries(id) on delete set null,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index ledger_entries_source_idx on ledger_entries (source_type, source_id);
create index ledger_entries_entry_date_idx on ledger_entries (entry_date);

-- Uma linha = 1 débito OU 1 crédito, numa conta, com centro de custo
-- opcional. A soma dos débitos de um lançamento sempre bate com a soma
-- dos créditos — garantido por post_ledger_entry, nunca confiado a um
-- INSERT direto.
create table ledger_entry_lines (
  id uuid primary key default uuid_generate_v4(),
  entry_id uuid not null references ledger_entries(id) on delete cascade,
  account_id uuid not null references ledger_accounts(id),
  cost_center_id uuid references cost_centers(id),
  direction ledger_entry_direction not null,
  amount numeric(12,2) not null check (amount > 0),
  created_at timestamptz not null default now()
);
create index ledger_entry_lines_entry_idx on ledger_entry_lines (entry_id);
create index ledger_entry_lines_account_idx on ledger_entry_lines (account_id);

-- Único jeito de criar um lançamento — nunca INSERT direto pelo client.
-- Recebe as linhas como JSON e confere débitos=créditos (1 centavo de
-- tolerância pra arredondamento) antes de gravar qualquer coisa.
create or replace function post_ledger_entry(
  p_entry_date date,
  p_document_date date,
  p_cash_date date,
  p_description text,
  p_origin text,
  p_source_type text,
  p_source_id uuid,
  p_lines jsonb
) returns uuid as $$
declare
  v_entry_id uuid;
  v_total_debito numeric := 0;
  v_total_credito numeric := 0;
  v_line jsonb;
  v_line_count int;
begin
  if auth.uid() is null then
    raise exception 'not authorized';
  end if;

  select count(*) into v_line_count from jsonb_array_elements(p_lines);
  if v_line_count < 2 then
    raise exception 'Um lançamento precisa de pelo menos 2 linhas (1 débito e 1 crédito).';
  end if;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    if (v_line->>'direction') = 'debito' then
      v_total_debito := v_total_debito + (v_line->>'amount')::numeric;
    elsif (v_line->>'direction') = 'credito' then
      v_total_credito := v_total_credito + (v_line->>'amount')::numeric;
    else
      raise exception 'direction inválida: %', v_line->>'direction';
    end if;
  end loop;

  if abs(v_total_debito - v_total_credito) > 0.01 then
    raise exception 'Lançamento desbalanceado: débitos % ≠ créditos %', v_total_debito, v_total_credito;
  end if;

  insert into ledger_entries (entry_date, document_date, cash_date, description, origin, source_type, source_id, created_by)
  values (p_entry_date, p_document_date, p_cash_date, p_description, p_origin, p_source_type, p_source_id, auth.uid())
  returning id into v_entry_id;

  insert into ledger_entry_lines (entry_id, account_id, cost_center_id, direction, amount)
  select
    v_entry_id,
    la.id,
    nullif(elem->>'cost_center_id', '')::uuid,
    (elem->>'direction')::ledger_entry_direction,
    (elem->>'amount')::numeric
  from jsonb_array_elements(p_lines) elem
  join ledger_accounts la on la.code = (elem->>'account_code');

  if (select count(*) from jsonb_array_elements(p_lines)) <> (select count(*) from ledger_entry_lines where entry_id = v_entry_id) then
    raise exception 'Uma ou mais contas (account_code) não foram encontradas no plano de contas.';
  end if;

  return v_entry_id;
end;
$$ language plpgsql security definer;

-- Estorna um lançamento confirmado: marca o original como 'estornado' e
-- cria um novo lançamento espelhado (débito↔crédito invertidos),
-- preservando o histórico dos dois.
create or replace function reverse_ledger_entry(p_entry_id uuid, p_reason text) returns uuid as $$
declare
  v_new_entry_id uuid;
  v_original ledger_entries%rowtype;
begin
  if auth.uid() is null then
    raise exception 'not authorized';
  end if;

  select * into v_original from ledger_entries where id = p_entry_id;
  if not found then
    raise exception 'Lançamento não encontrado.';
  end if;
  if v_original.status = 'estornado' then
    raise exception 'Este lançamento já foi estornado.';
  end if;

  insert into ledger_entries (entry_date, document_date, cash_date, description, origin, source_type, source_id, reverses_entry_id, created_by)
  values (current_date, v_original.document_date, v_original.cash_date, coalesce(p_reason, 'Estorno de: ' || v_original.description), 'estorno', v_original.source_type, v_original.source_id, p_entry_id, auth.uid())
  returning id into v_new_entry_id;

  insert into ledger_entry_lines (entry_id, account_id, cost_center_id, direction, amount)
  select
    v_new_entry_id,
    l.account_id,
    l.cost_center_id,
    (case when l.direction = 'debito' then 'credito' else 'debito' end)::ledger_entry_direction,
    l.amount
  from ledger_entry_lines l
  where l.entry_id = p_entry_id;

  update ledger_entries set status = 'estornado' where id = p_entry_id;

  return v_new_entry_id;
end;
$$ language plpgsql security definer;

-- Conta do plano de contas CONTÁBIL que o gasto de um item de custo
-- posta nos lançamentos automáticos (Módulo Contábil Leva 2) — null
-- usa um padrão genérico (estoque-outros se representa estoque,
-- outras-despesas se não), sempre editável pelo admin em "Plano de
-- itens de custo". Coluna separada (não inline em `create table
-- cost_items` acima) porque `ledger_accounts` só existe a partir
-- daqui.
alter table cost_items add column ledger_account_code text references ledger_accounts(code);

-- ---------- FICHA TÉCNICA (receita): ingrediente(s) por produto do cardápio ----------
-- Um ingrediente pode alimentar vários produtos (frigobar OU bar da
-- piscina, nunca os dois na mesma linha), e um produto pode consumir
-- vários ingredientes. portions_count (quantas porções do ingrediente vão
-- no prato) × amount_per_portion (quanto, na unidade própria do
-- ingrediente — kg/L/un — tem 1 porção) = total consumido por pedido. O
-- estoque e a lista de compras sempre mostram só o ingrediente, nunca a
-- origem (frigobar/bar, qual prato) — ver PRD_compras.md.
create table inventory_item_recipes (
  id uuid primary key default uuid_generate_v4(),
  inventory_item_id uuid not null references inventory_items(id) on delete cascade,
  minibar_item_id uuid references minibar_items(id) on delete cascade,
  poolbar_item_id uuid references poolbar_items(id) on delete cascade,
  portions_count numeric(10,3) not null default 1 check (portions_count > 0),
  amount_per_portion numeric(12,4) not null default 0 check (amount_per_portion >= 0),
  -- Unidade em que a quantidade foi digitada (só exibição; o valor acima
  -- é sempre na unidade-base) — migration 077.
  display_unit text,
  created_at timestamptz not null default now(),
  check (
    (minibar_item_id is not null and poolbar_item_id is null) or
    (minibar_item_id is null and poolbar_item_id is not null)
  )
);
create unique index inv_item_recipes_minibar_uq on inventory_item_recipes (inventory_item_id, minibar_item_id)
  where minibar_item_id is not null;
create unique index inv_item_recipes_poolbar_uq on inventory_item_recipes (inventory_item_id, poolbar_item_id)
  where poolbar_item_id is not null;

-- ---------- PEDIDOS DE COMPRA (sinal visual da camareira/manutenção) ----------
-- Cada pedido é uma linha própria, nunca mesclada com outra — pedidos
-- pendentes do mesmo item se somam na visão do admin. Quem pediu pode
-- editar/cancelar só o próprio pedido, enquanto 'pendente'; o admin só
-- cancela "o total" de um item (todas as linhas pendentes de uma vez) via
-- cancel_purchase_requests_for_item.
create table purchase_requests (
  id uuid primary key default uuid_generate_v4(),
  inventory_item_id uuid not null references inventory_items(id) on delete cascade,
  requested_qty numeric(12,3) not null check (requested_qty > 0),
  notes text,
  status purchase_request_status not null default 'pendente',
  requested_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- FORNECEDORES (Módulo Contábil Leva 2) ----------
-- Cadastro de verdade — substitui os antigos campos de texto livre
-- `expenses.supplier_name`/`fixed_assets.supplier_name`, que nem
-- batiam entre si por causa de maiúscula/minúscula.
create table suppliers (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  cpf_cnpj text,
  email text,
  phone text,
  address text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index suppliers_name_uq on suppliers (lower(name));

-- ---------- EXPENSES (despesas/compras — cabeçalho) ----------
-- A despesa em si já carrega o estado "pago"/"pendente" — não existe
-- uma tabela separada de "conta a pagar": a despesa É a obrigação
-- enquanto pendente. "Pagar" só atualiza esta mesma linha (status/
-- paid_at/forma) e gera o lançamento contábil de liquidação, sem
-- reconhecer a despesa de novo (ver pay_expense em
-- src/lib/actions/expenses.ts). competence_date é a data de
-- competência contábil (pode diferir de `date`, a data do documento).
create table expenses (
  id uuid primary key default uuid_generate_v4(),
  date date not null default current_date,
  competence_date date not null default current_date,
  document_number text,
  supplier_id uuid references suppliers(id) on delete set null,
  total_amount numeric(12,2) not null default 0 check (total_amount >= 0),
  payment_method supplier_payment_method,
  payment_status expense_payment_status not null default 'pago',
  due_date date,
  paid_at timestamptz,
  receipt_storage_path text,
  nfce_url text,
  notes text,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------- ATIVO PERMANENTE ----------
-- Bens duráveis — nunca é um custo do período, só registro patrimonial.
-- Categorias e o catálogo de "tipos" (fixed_asset_catalog_items) seguem
-- o plano de contas de ativo permanente (PRD_compras.md seção 21).
create table asset_categories (
  id uuid primary key default uuid_generate_v4(),
  name text not null unique,
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);

-- Catálogo de "tipos" de ativo permanente (ex.: "Televisores", "Bombas
-- de piscina") — serve de sugestão de nome ao registrar um bem comprado
-- de verdade; não tem saldo nem quantidade, é só uma lista de nomes
-- reaproveitáveis, como o "item de custo" serve pra despesas.
create table fixed_asset_catalog_items (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  category_id uuid not null references asset_categories(id),
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);

-- Cada linha é 1 bem específico comprado (não um "tipo") — marca,
-- modelo, valor, garantia e local são próprios daquela unidade.
create table fixed_assets (
  id uuid primary key default uuid_generate_v4(),
  category_id uuid not null references asset_categories(id),
  catalog_item_id uuid references fixed_asset_catalog_items(id) on delete set null,
  name text not null,
  brand text,
  model text,
  purchase_date date,
  purchase_value numeric(12,2),
  warranty_until date,
  supplier_id uuid references suppliers(id) on delete set null,
  location text,
  notes text,
  active boolean not null default true,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------- EXPENSE ITEMS (linhas de uma despesa) ----------
-- Toda linha aponta pra UM item de custo (compra ligada a estoque ou
-- despesa pura) OU pra UM ativo permanente comprado — nunca os dois (ver
-- PRD_compras.md seção 21; substitui inventory_item_id/category_id das
-- Partes 19/20).
create table expense_items (
  id uuid primary key default uuid_generate_v4(),
  expense_id uuid not null references expenses(id) on delete cascade,
  cost_item_id uuid references cost_items(id) on delete set null,
  fixed_asset_id uuid references fixed_assets(id) on delete set null,
  description text not null,
  quantity numeric(12,3) not null default 1 check (quantity > 0),
  unit_cost numeric(14,6) not null default 0 check (unit_cost >= 0),
  -- O que o usuário digitou (ex.: 24 garrafas a R$18) — informativo;
  -- quantity/unit_cost acima ficam sempre na unidade-base (migration 077).
  purchase_quantity numeric(12,3),
  purchase_unit text,
  purchase_unit_cost numeric(14,6),
  expiry_date date,
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  -- Desconto/frete/tributos (Módulo Contábil Leva 2) — guardados só
  -- pra transparência/auditoria; `subtotal` acima já vem calculado
  -- pelo formulário como o custo líquido final (ver ExpenseItemInput
  -- em src/lib/actions/expenses.ts). Tributo recuperável nunca compõe
  -- o custo.
  discount numeric(12,2) not null default 0 check (discount >= 0),
  freight_and_other_costs numeric(12,2) not null default 0 check (freight_and_other_costs >= 0),
  recoverable_tax numeric(12,2) not null default 0 check (recoverable_tax >= 0),
  non_recoverable_tax numeric(12,2) not null default 0 check (non_recoverable_tax >= 0),
  created_at timestamptz not null default now(),
  constraint expense_items_one_target check (not (cost_item_id is not null and fixed_asset_id is not null))
);

-- ---------- INVENTORY COUNT SESSIONS (contagem física periódica) ----------
-- count_group_name: contagem organizada por CENTRO de custo (até o
-- Módulo Contábil Leva 1, era por nome de subcentro, agrupando vários
-- centros de mesmo nome numa contagem só — decisão da Parte 21; a
-- camada de subcentro foi removida, então o agrupamento passou a ser
-- por centro inteiro). null = "todos os itens".
create table inventory_count_sessions (
  id uuid primary key default uuid_generate_v4(),
  count_group_name text,
  status inventory_count_status not null default 'em_andamento',
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

-- No máximo 1 sessão "em_andamento" por grupo (e 1 só pra "todos os
-- itens", count_group_name null) — evita sessões duplicadas vazias por
-- clique duplo/corrida (ver PRD_compras.md seção 17.8).
create unique index inventory_count_sessions_one_open_per_group
  on inventory_count_sessions (coalesce(count_group_name, ''))
  where status = 'em_andamento';

-- ---------- INVENTORY COUNT LINES (uma linha por item contado) ----------
-- quebra_pct/quebra_12m_pct/indice_relativo_pct: calculados e gravados uma
-- única vez, no momento em que a sessão é FECHADA — são fatos congelados
-- sobre o que aconteceu naquela contagem (nunca recalculados depois, nem
-- quando os limites do item mudam) — ver PRD_compras.md seção 18 e a
-- migration 060 pro raciocínio completo.
create table inventory_count_lines (
  id uuid primary key default uuid_generate_v4(),
  session_id uuid not null references inventory_count_sessions(id) on delete cascade,
  inventory_item_id uuid not null references inventory_items(id) on delete cascade,
  theoretical_qty numeric(12,3) not null,
  counted_qty numeric(12,3),
  quebra_pct numeric(8,2),
  quebra_12m_pct numeric(8,2),
  indice_relativo_pct numeric(8,2),
  created_at timestamptz not null default now(),
  unique (session_id, inventory_item_id)
);

-- ---------- INVENTORY MOVEMENTS (todo evento que muda o saldo — nunca apagado) ----------
-- unit_cost/total_value (Módulo Contábil Leva 3): custo médio ponderado
-- móvel e valor monetário de CADA movimento, gravados sozinhos por um
-- trigger `before insert` (ver compute_inventory_movement_value abaixo)
-- — nunca calculados/gravados pelo código da aplicação, pra nenhum call
-- site (baixa manual, baixa automática, ajuste de contagem, compra)
-- poder esquecer de fazer isso.
create table inventory_movements (
  id uuid primary key default uuid_generate_v4(),
  inventory_item_id uuid not null references inventory_items(id) on delete cascade,
  movement_type inventory_movement_type not null,
  quantity numeric(12,3) not null,
  unit_cost numeric(14,6) not null default 0,
  total_value numeric(12,2) not null default 0,
  reference_expense_item_id uuid references expense_items(id) on delete cascade,
  reference_room_bill_id uuid references room_bills(id) on delete set null,
  reference_count_line_id uuid references inventory_count_lines(id) on delete set null,
  notes text,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Pra uma COMPRA: usa o custo líquido já calculado na despesa (subtotal,
-- já com desconto/frete/tributo não recuperável aplicados — Módulo
-- Contábil Leva 2). Pra qualquer outro tipo de movimento (baixa manual,
-- baixa automática de consumo, ajuste de contagem): usa o custo médio
-- vigente ANTES deste movimento — numa trigger `before insert`, consultar
-- a própria tabela reflete exatamente o estado "antes", já que esta linha
-- ainda não foi gravada. `security definer` (mesmo padrão de toda trigger
-- deste schema).
create or replace function compute_inventory_movement_value() returns trigger as $$
declare
  v_subtotal numeric;
  v_exp_qty numeric;
  v_avg_cost numeric;
begin
  if new.movement_type = 'compra' then
    select subtotal, quantity into v_subtotal, v_exp_qty
    from expense_items where id = new.reference_expense_item_id;

    new.total_value := coalesce(v_subtotal, 0);
    new.unit_cost := case when coalesce(v_exp_qty, 0) > 0 then round(v_subtotal / v_exp_qty, 6) else 0 end;
  else
    select coalesce(sum(total_value), 0) / nullif(sum(quantity), 0)
    into v_avg_cost
    from inventory_movements
    where inventory_item_id = new.inventory_item_id;

    new.unit_cost := coalesce(v_avg_cost, 0);
    new.total_value := round(new.quantity * coalesce(v_avg_cost, 0), 2);
  end if;

  return new;
end;
$$ language plpgsql security definer;

create trigger inventory_movements_compute_value
before insert on inventory_movements
for each row execute function compute_inventory_movement_value();

-- `value`/`avg_cost`: sempre derivados por soma dos movimentos (mesma
-- filosofia já usada pra `balance`), nunca materializados à parte —
-- elimina qualquer risco de desvio entre um valor guardado e a soma real.
create view inventory_balances
with (security_invoker = true) as
select
  inventory_item_id,
  coalesce(sum(quantity), 0) as balance,
  coalesce(sum(total_value), 0) as value,
  case when coalesce(sum(quantity), 0) > 0 then sum(total_value) / sum(quantity) else 0 end as avg_cost
from inventory_movements
group by inventory_item_id;

-- Uma linha por contagem FECHADA, com nome/subcentro(s) do item, os
-- limites ATUAIS do item (de propósito, não congelados — mudar o limite
-- só afeta futuras decisões de outlier, nunca o que já foi calculado) e a
-- data da contagem anterior do mesmo item via LAG() — evita recalcular
-- isso em JavaScript em três lugares diferentes (tela de contagem,
-- Histórico, Resumo Executivo).
create view inventory_count_line_history
with (security_invoker = true) as
select
  cl.id,
  cl.session_id,
  cl.inventory_item_id,
  ii.name as item_name,
  ii.unit,
  coalesce(
    (select string_agg(distinct cc.name, ' / ' order by cc.name)
     from cost_items ci
     join cost_item_centers cic on cic.cost_item_id = ci.id
     join cost_centers cc on cc.id = cic.center_id
     where ci.inventory_item_id = ii.id),
    '—'
  ) as category_name,
  cl.theoretical_qty,
  cl.counted_qty,
  (cl.counted_qty - cl.theoretical_qty) as diferenca,
  cl.quebra_pct,
  cl.quebra_12m_pct,
  cl.indice_relativo_pct,
  ii.quebra_maxima_admitida_pct,
  ii.indice_relativo_maximo_pct,
  cs2.closed_at,
  lag(cs2.closed_at) over (partition by cl.inventory_item_id order by cs2.closed_at) as previous_count_date
from inventory_count_lines cl
join inventory_count_sessions cs2 on cs2.id = cl.session_id
join inventory_items ii on ii.id = cl.inventory_item_id
where cs2.status = 'concluida' and cl.counted_qty is not null;

alter table asset_categories enable row level security;
alter table fixed_asset_catalog_items enable row level security;
alter table fixed_assets enable row level security;
alter table cost_centers enable row level security;
alter table cost_items enable row level security;
alter table product_categories enable row level security;
alter table inventory_item_unit_conversions enable row level security;
alter table cost_item_centers enable row level security;
alter table ledger_accounts enable row level security;
alter table ledger_entries enable row level security;
alter table ledger_entry_lines enable row level security;
alter table inventory_items enable row level security;
alter table inventory_item_recipes enable row level security;
alter table purchase_requests enable row level security;
alter table suppliers enable row level security;
alter table expenses enable row level security;
alter table expense_items enable row level security;
alter table inventory_count_sessions enable row level security;
alter table inventory_count_lines enable row level security;
alter table inventory_movements enable row level security;

create policy "asset_categories_select_authenticated" on asset_categories for select using (auth.uid() is not null);
create policy "asset_categories_admin_write" on asset_categories for all using (is_admin()) with check (is_admin());

create policy "fixed_asset_catalog_items_select_authenticated" on fixed_asset_catalog_items for select using (auth.uid() is not null);
create policy "fixed_asset_catalog_items_admin_write" on fixed_asset_catalog_items for all using (is_admin()) with check (is_admin());

create policy "fixed_assets_admin_all" on fixed_assets for all using (is_admin()) with check (is_admin());

create policy "cost_centers_select_authenticated" on cost_centers for select using (auth.uid() is not null);
create policy "cost_centers_admin_write" on cost_centers for all using (is_admin()) with check (is_admin());

create policy "cost_items_select_authenticated" on cost_items for select using (auth.uid() is not null);
create policy "cost_items_insert_admin_manutencao" on cost_items for insert with check (is_admin() or is_manutencao());
create policy "cost_items_admin_update" on cost_items for update using (is_admin());
create policy "cost_items_admin_delete" on cost_items for delete using (is_admin());

create policy "product_categories_select_authenticated" on product_categories for select using (auth.uid() is not null);
create policy "product_categories_admin_write" on product_categories for all using (is_admin()) with check (is_admin());

create policy "unit_conv_select_authenticated" on inventory_item_unit_conversions for select using (auth.uid() is not null);
create policy "unit_conv_admin_write" on inventory_item_unit_conversions for all using (is_admin()) with check (is_admin());

create policy "cost_item_centers_select_authenticated" on cost_item_centers for select using (auth.uid() is not null);
create policy "cost_item_centers_admin_write" on cost_item_centers for all using (is_admin()) with check (is_admin());

create policy "ledger_accounts_select_authenticated" on ledger_accounts for select using (auth.uid() is not null);
create policy "ledger_accounts_admin_write" on ledger_accounts for all using (is_admin()) with check (is_admin());

-- Ninguém grava direto em ledger_entries/ledger_entry_lines — sempre via
-- post_ledger_entry/reverse_ledger_entry (security definer).
create policy "ledger_entries_select_authenticated" on ledger_entries for select using (auth.uid() is not null);
create policy "ledger_entry_lines_select_authenticated" on ledger_entry_lines for select using (auth.uid() is not null);

create policy "inv_items_select_authenticated" on inventory_items for select using (auth.uid() is not null);
create policy "inv_items_insert_admin_manutencao" on inventory_items for insert
  with check (is_admin() or is_manutencao());
create policy "inv_items_admin_update" on inventory_items for update using (is_admin());
create policy "inv_items_admin_delete" on inventory_items for delete using (is_admin());

create policy "inv_recipes_select_authenticated" on inventory_item_recipes
  for select using (auth.uid() is not null);
create policy "inv_recipes_admin_write" on inventory_item_recipes
  for all using (is_admin()) with check (is_admin());

create policy "purchase_req_select_own_or_admin" on purchase_requests
  for select using (requested_by = auth.uid() or is_admin());
create policy "purchase_req_insert_own" on purchase_requests
  for insert with check (
    requested_by = auth.uid() and (is_camareira() or is_manutencao() or is_admin())
  );
create policy "purchase_req_update_own_pending" on purchase_requests
  for update using (requested_by = auth.uid() and status = 'pendente')
  with check (requested_by = auth.uid());

create policy "suppliers_select_authenticated" on suppliers for select using (auth.uid() is not null);
create policy "suppliers_insert_admin_manutencao" on suppliers for insert with check (is_admin() or is_manutencao());
create policy "suppliers_admin_update" on suppliers for update using (is_admin());
create policy "suppliers_admin_delete" on suppliers for delete using (is_admin());

create policy "expenses_select_admin_manutencao" on expenses for select
  using (is_admin() or is_manutencao());
create policy "expenses_insert_admin_manutencao" on expenses for insert
  with check (is_admin() or is_manutencao());
create policy "expenses_admin_update" on expenses for update using (is_admin());
create policy "expenses_admin_delete" on expenses for delete using (is_admin());

create policy "exp_items_select_admin_manutencao" on expense_items for select
  using (is_admin() or is_manutencao());
create policy "exp_items_insert_admin_manutencao" on expense_items for insert
  with check (is_admin() or is_manutencao());
create policy "exp_items_admin_delete" on expense_items for delete using (is_admin());

create policy "count_sessions_admin_all" on inventory_count_sessions for all
  using (is_admin()) with check (is_admin());
create policy "count_lines_admin_all" on inventory_count_lines for all
  using (is_admin()) with check (is_admin());

create policy "inv_mov_select_authenticated" on inventory_movements for select using (auth.uid() is not null);
create policy "inv_mov_insert_baixa_manual" on inventory_movements for insert
  with check (
    movement_type = 'baixa_manual'
    and created_by = auth.uid()
    and (is_camareira() or is_manutencao() or is_admin())
  );
create policy "inv_mov_admin_all" on inventory_movements for all using (is_admin()) with check (is_admin());

-- Entrada de estoque automática ao lançar um item de compra — mesmo
-- espírito do histórico de mudanças via trigger da Parte 44. Qualquer
-- compra do item também resolve TODOS os pedidos de compra pendentes
-- dele (status 'atendido'), independentemente da quantidade comprada ter
-- sido suficiente ou não — o pedido da equipe é só um sinal visual, não
-- uma meta a bater. A sugestão CALCULADA pelo sistema continua refletindo
-- sozinha uma compra insuficiente, por nunca ser persistida (ver view
-- inventory_purchase_suggestions mais abaixo).
create or replace function create_movement_from_expense_item() returns trigger as $$
begin
  if new.inventory_item_id is not null then
    insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_expense_item_id, created_by)
    values (
      new.inventory_item_id,
      'compra',
      new.quantity,
      new.id,
      (select created_by from expenses where id = new.expense_id)
    );

    update purchase_requests
    set status = 'atendido', updated_at = now()
    where inventory_item_id = new.inventory_item_id and status = 'pendente';
  end if;
  return new;
end;
$$ language plpgsql security definer;

create trigger expense_items_create_movement
after insert on expense_items
for each row execute function create_movement_from_expense_item();

-- Frigobar: baixa/estorno atômico no momento do LANÇAMENTO (Módulo
-- Contábil Leva 4 — substitui a antiga baixa no momento do pagamento).
-- Ler a quantidade antiga, calcular o delta e gravar a nova precisam
-- acontecer juntos, sem brecha pra condição de corrida (duas chamadas
-- concorrentes lendo a mesma quantidade "antiga" ao mesmo tempo).
create or replace function set_minibar_consumption(p_bill_id uuid, p_minibar_item_id uuid, p_quantity int)
returns void as $$
declare
  v_bill_status room_bill_status;
  v_price numeric;
  v_old_quantity int;
  v_new_quantity int;
  v_delta int;
begin
  if not (is_camareira() or is_admin()) then
    raise exception 'not authorized';
  end if;

  select status into v_bill_status from room_bills where id = p_bill_id for update;
  if v_bill_status is null then
    raise exception 'Conta não encontrada.';
  end if;
  if v_bill_status = 'fechada' then
    raise exception 'A conta desta suíte está fechada. Não é possível registrar consumo.';
  end if;

  select price into v_price from minibar_items where id = p_minibar_item_id;
  if v_price is null then
    raise exception 'Item de frigobar não encontrado.';
  end if;

  select quantity into v_old_quantity
  from room_bill_minibar_items
  where bill_id = p_bill_id and minibar_item_id = p_minibar_item_id
  for update;
  v_old_quantity := coalesce(v_old_quantity, 0);
  v_new_quantity := greatest(0, p_quantity);

  insert into room_bill_minibar_items (bill_id, minibar_item_id, quantity, price_snapshot, updated_at)
  values (p_bill_id, p_minibar_item_id, v_new_quantity, v_price, now())
  on conflict (bill_id, minibar_item_id)
  do update set quantity = excluded.quantity, price_snapshot = excluded.price_snapshot, updated_at = excluded.updated_at;

  v_delta := v_new_quantity - v_old_quantity;
  if v_delta <> 0 then
    insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_room_bill_id, notes)
    select r.inventory_item_id, 'baixa_consumo_hospede', -(v_delta * r.portions_count * r.amount_per_portion), p_bill_id,
      case when v_delta > 0
        then 'Baixa automática ao lançar consumo de frigobar'
        else 'Estorno de estoque — frigobar reduzido'
      end
    from inventory_item_recipes r
    where r.minibar_item_id = p_minibar_item_id;
  end if;
end;
$$ language plpgsql security definer;

-- Fechar uma contagem física: grava ajustes só onde há diferença de
-- verdade, marca a sessão como concluída.
create or replace function close_inventory_count_session(p_session_id uuid) returns void as $$
begin
  if not is_admin() then
    raise exception 'not authorized';
  end if;

  insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_count_line_id, created_by, notes)
  select
    l.inventory_item_id,
    'ajuste_contagem',
    l.counted_qty - l.theoretical_qty,
    l.id,
    auth.uid(),
    'Ajuste de contagem física'
  from inventory_count_lines l
  where l.session_id = p_session_id
    and l.counted_qty is not null
    and l.counted_qty <> l.theoretical_qty;

  update inventory_count_sessions
  set status = 'concluida', closed_at = now()
  where id = p_session_id and status = 'em_andamento';
end;
$$ language plpgsql security definer;

-- Cancelamento em massa de pedidos de compra pelo admin (security definer
-- porque mexe em linhas de outras pessoas, fora da policy "própria e
-- pendente" de purchase_requests).
create or replace function cancel_purchase_requests_for_item(p_inventory_item_id uuid) returns void as $$
begin
  if not is_admin() then
    raise exception 'not authorized';
  end if;
  update purchase_requests
  set status = 'cancelado', updated_at = now()
  where inventory_item_id = p_inventory_item_id and status = 'pendente';
end;
$$ language plpgsql security definer;

-- Giro semanal (consumo real dos últimos 60 dias, convertido pra "por
-- semana" só pra legibilidade — o cálculo continua em dias por baixo).
create view inventory_weekly_turnover
with (security_invoker = true) as
select inventory_item_id,
  (coalesce(sum(-quantity), 0) / 60.0) * 7 as weekly_consumption
from inventory_movements
where movement_type in ('baixa_manual', 'baixa_consumo_hospede')
  and created_at >= now() - interval '60 days'
group by inventory_item_id;

-- Ponto de reposição calculado = giro semanal ÷ 7 × dias de folga do
-- próprio item (coverage_days, sempre presente desde a Parte 21 — antes
-- vinha de um "grupo de giro" separado, e um item sem grupo ficava sem
-- cálculo; isso não existe mais porque os itens perecíveis sem controle
-- fino, que usavam esse "sem grupo" de propósito, agora nem chegam a ser
-- item de estoque).
create view inventory_purchase_suggestions
with (security_invoker = true) as
select
  ii.id as inventory_item_id,
  coalesce(ib.balance, 0) as balance,
  coalesce(wt.weekly_consumption, 0) as weekly_consumption,
  ii.coverage_days,
  (coalesce(wt.weekly_consumption, 0) / 7.0) * ii.coverage_days as calculated_reorder_point,
  ii.reorder_point as manual_reorder_point,
  ii.portion_weight_kg
from inventory_items ii
left join inventory_balances ib on ib.inventory_item_id = ii.id
left join inventory_weekly_turnover wt on wt.inventory_item_id = ii.id
where ii.active;

-- Dispensa da sugestão CALCULADA pelo admin (não a confunda com os
-- pedidos visuais da equipe, que já tinham cancelamento desde o início).
-- Como a sugestão nunca é persistida, dispensar guarda o saldo no momento
-- da dispensa — ela só vale enquanto esse saldo não mudar de novo (ver
-- getPurchaseList, que compara os dois na hora de ler).
create table inventory_suggestion_dismissals (
  inventory_item_id uuid primary key references inventory_items(id) on delete cascade,
  dismissed_balance numeric(12,3) not null,
  dismissed_by uuid references profiles(id) on delete set null,
  dismissed_at timestamptz not null default now()
);

alter table inventory_suggestion_dismissals enable row level security;
create policy "inv_suggestion_dismissals_admin_all" on inventory_suggestion_dismissals
  for all using (is_admin()) with check (is_admin());

-- Bucket privado pras fotos/PDFs de recibo/nota — mesmo padrão de
-- "occurrence-photos" acima; aceita PDF além de foto, pra leitura de
-- notas fiscais formais emitidas nesse formato.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'expense-receipts',
  'expense-receipts',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do nothing;

-- Plano de contas inicial (centro → subcentro → item de custo) — ver
-- PRD_compras.md seção 21 pro plano completo com a fonte de cada linha.
-- Rateio inicial sempre em partes iguais entre os subcentros de que cada
-- item participa (resto de arredondamento pro primeiro, em ordem
-- alfabética, garantindo soma exata de 100). Ver migration
-- 065_plano_de_contas_seed.sql pra o texto completo e comentado desta
-- mesma lógica — mantido idêntico aqui pra uma instalação nova nascer
-- com o mesmo plano de contas que a nuvem/produção já têm.
create temp table raw_items (item_name text, is_inventory boolean, subcenter_name text, center_name text);
insert into raw_items (item_name, is_inventory, subcenter_name, center_name) values
('água', false, 'Gerais', 'Hospedagem'), ('luz', false, 'Gerais', 'Hospedagem'), ('internet', false, 'Gerais', 'Hospedagem'),
('dedetização', false, 'Gerais', 'Hospedagem'), ('limpeza coqueiros', false, 'Gerais', 'Hospedagem'), ('impostos e taxas', false, 'Gerais', 'Hospedagem'),
('amenities', true, 'Materiais das suítes', 'Hospedagem'), ('travesseiros', true, 'Materiais das suítes', 'Hospedagem'),
('papel higiênico', true, 'Materiais das suítes', 'Hospedagem'), ('sacos de lixo', true, 'Materiais das suítes', 'Hospedagem'),
('secador de cabelo', true, 'Materiais das suítes', 'Hospedagem'),
('toalhas de banho', true, 'Enxoval de cama e banho', 'Hospedagem'), ('toalhas de rosto', true, 'Enxoval de cama e banho', 'Hospedagem'),
('lençóis', true, 'Enxoval de cama e banho', 'Hospedagem'), ('fronhas', true, 'Enxoval de cama e banho', 'Hospedagem'),
('capas protetoras de travesseiro', true, 'Enxoval de cama e banho', 'Hospedagem'), ('capas protetoras de colchão', true, 'Enxoval de cama e banho', 'Hospedagem'),
('salário dos funcionários de manutenção', false, 'Mão de obra de hospedagem', 'Hospedagem'), ('salário das camareiras', false, 'Mão de obra de hospedagem', 'Hospedagem'),
('encargos', false, 'Mão de obra de hospedagem', 'Hospedagem'), ('cesta básica', false, 'Mão de obra de hospedagem', 'Hospedagem'),
('plano de saúde', false, 'Mão de obra de hospedagem', 'Hospedagem'), ('transporte', false, 'Mão de obra de hospedagem', 'Hospedagem'),
('outros materiais de jardinagem', false, 'Materiais de Jardim', 'Hospedagem'), ('adubo', false, 'Materiais de Jardim', 'Hospedagem'),
('plantas', false, 'Materiais de Jardim', 'Hospedagem'), ('remédios de plantas', false, 'Materiais de Jardim', 'Hospedagem'),
('mangueiras', false, 'Materiais de Jardim', 'Hospedagem'), ('conectores de mangueiras', false, 'Materiais de Jardim', 'Hospedagem'),
('torneiras de jardim', false, 'Materiais de Jardim', 'Hospedagem'), ('aspersores', false, 'Materiais de Jardim', 'Hospedagem'),
('outros materiais de irrigação', false, 'Materiais de Jardim', 'Hospedagem'),
('outros materiais de piscina', true, 'Materiais de Piscina', 'Hospedagem'), ('cloro', true, 'Materiais de Piscina', 'Hospedagem'),
('clarificante', true, 'Materiais de Piscina', 'Hospedagem'), ('barrilha', true, 'Materiais de Piscina', 'Hospedagem'),
('pastilhas de cloro', true, 'Materiais de Piscina', 'Hospedagem'), ('fluidos de medidores', true, 'Materiais de Piscina', 'Hospedagem'),
('toalhas de piscina', true, 'Materiais de Piscina', 'Hospedagem'),
('outros materiais de manutenção', false, 'Materiais de Manutenção', 'Hospedagem'), ('lâmpadas', true, 'Materiais de Manutenção', 'Hospedagem'),
('fita isolante', true, 'Materiais de Manutenção', 'Hospedagem'), ('fita veda rosca', true, 'Materiais de Manutenção', 'Hospedagem'),
('cola de cano', true, 'Materiais de Manutenção', 'Hospedagem'), ('silicone', true, 'Materiais de Manutenção', 'Hospedagem'),
('lubrificantes', true, 'Materiais de Manutenção', 'Hospedagem'), ('antioxidantes', true, 'Materiais de Manutenção', 'Hospedagem'),
('lixas', false, 'Materiais de Manutenção', 'Hospedagem'), ('peças de reposição', true, 'Materiais de Manutenção', 'Hospedagem'),
('parafusos', false, 'Materiais de Manutenção', 'Hospedagem'), ('porcas', false, 'Materiais de Manutenção', 'Hospedagem'),
('prendedores de toldo', false, 'Materiais de Manutenção', 'Hospedagem'), ('fio elétrico', false, 'Materiais de Manutenção', 'Hospedagem'),
('tomadas', true, 'Materiais de Manutenção', 'Hospedagem'), ('interruptores', true, 'Materiais de Manutenção', 'Hospedagem'),
('outros materiais elétricos', true, 'Materiais de Manutenção', 'Hospedagem'), ('outros materiais hidráulicos', true, 'Materiais de Manutenção', 'Hospedagem'),
('rejunte', false, 'Materiais de Manutenção', 'Hospedagem'), ('tintas de parede', true, 'Materiais de Manutenção', 'Hospedagem'),
('cimento', false, 'Materiais de Manutenção', 'Hospedagem'), ('argamassa', false, 'Materiais de Manutenção', 'Hospedagem'),
('areia', false, 'Materiais de Manutenção', 'Hospedagem'), ('colas em geral', false, 'Materiais de Manutenção', 'Hospedagem'),
('impermeabilizantes', false, 'Materiais de Manutenção', 'Hospedagem'), ('cabos', false, 'Materiais de Manutenção', 'Hospedagem'),
('filtros', false, 'Materiais de Manutenção', 'Hospedagem'), ('conduites', false, 'Materiais de Manutenção', 'Hospedagem'),
('conectores em geral', false, 'Materiais de Manutenção', 'Hospedagem'), ('conexões hidráulicas', false, 'Materiais de Manutenção', 'Hospedagem'),
('canos', false, 'Materiais de Manutenção', 'Hospedagem'), ('eletrodutos', false, 'Materiais de Manutenção', 'Hospedagem'),
('telhas', false, 'Materiais de Manutenção', 'Hospedagem'), ('carrinho de mão', true, 'Materiais de Manutenção', 'Hospedagem'),
('sacos de lixo', true, 'Materiais de Manutenção', 'Hospedagem'), ('escovão', false, 'Materiais de Manutenção', 'Hospedagem'),
('escada', false, 'Materiais de Manutenção', 'Hospedagem'), ('caibros', false, 'Materiais de Manutenção', 'Hospedagem'),
('ripas', false, 'Materiais de Manutenção', 'Hospedagem'), ('linhas de madeira', false, 'Materiais de Manutenção', 'Hospedagem'),
('toras de eucalipto', false, 'Materiais de Manutenção', 'Hospedagem'), ('tábuas', false, 'Materiais de Manutenção', 'Hospedagem'),
('medidores em geral', false, 'Materiais de Manutenção', 'Hospedagem'),
('alicates', false, 'Ferramentas', 'Hospedagem'), ('chaves de fenda', false, 'Ferramentas', 'Hospedagem'),
('chaves estrela', false, 'Ferramentas', 'Hospedagem'), ('chaves allen', false, 'Ferramentas', 'Hospedagem'),
('martelos', false, 'Ferramentas', 'Hospedagem'), ('chaves inglesas', false, 'Ferramentas', 'Hospedagem'),
('chaves de cano', false, 'Ferramentas', 'Hospedagem'), ('serrinha', false, 'Ferramentas', 'Hospedagem'),
('trenas', false, 'Ferramentas', 'Hospedagem'), ('outras ferramentas de manutenção', false, 'Ferramentas', 'Hospedagem'),
('Stays (CMS)', false, 'Honorários administrativos', 'Hospedagem'), ('Invictos (Comercial e Atendimento)', false, 'Honorários administrativos', 'Hospedagem'),
('Financeiro (Márcia)', false, 'Honorários administrativos', 'Hospedagem'), ('Contabilidade (Simone Perla)', false, 'Honorários administrativos', 'Hospedagem'),
('outras honorários administrativos', false, 'Honorários administrativos', 'Hospedagem'), ('pró-labore', false, 'Honorários administrativos', 'Hospedagem'),
('detergente', true, 'Materiais de limpeza', 'Hospedagem'), ('álcool', true, 'Materiais de limpeza', 'Hospedagem'),
('água sanitária', true, 'Materiais de limpeza', 'Hospedagem'), ('perfume de ambiente', false, 'Materiais de limpeza', 'Hospedagem'),
('desinfetante', true, 'Materiais de limpeza', 'Hospedagem'), ('veja multiuso', true, 'Materiais de limpeza', 'Hospedagem'),
('limpa vidros', true, 'Materiais de limpeza', 'Hospedagem'), ('baldes', true, 'Materiais de limpeza', 'Hospedagem'),
('vassouras', true, 'Materiais de limpeza', 'Hospedagem'), ('rodos', true, 'Materiais de limpeza', 'Hospedagem'),
('panos de limpeza', false, 'Materiais de limpeza', 'Hospedagem'), ('estopas', false, 'Materiais de limpeza', 'Hospedagem'),
('buchas', false, 'Materiais de limpeza', 'Hospedagem'), ('sabão líquido', true, 'Materiais de limpeza', 'Hospedagem'),
('sabão em pó', true, 'Materiais de limpeza', 'Hospedagem'), ('sabão em barra', true, 'Materiais de limpeza', 'Hospedagem'),
('borrifadores', false, 'Materiais de limpeza', 'Hospedagem'), ('outros materiais de limpeza', false, 'Materiais de limpeza', 'Hospedagem'),

('água', false, 'Gerais', 'Café da manhã'), ('luz', false, 'Gerais', 'Café da manhã'), ('gás', false, 'Gerais', 'Café da manhã'),
('impostos e taxas', false, 'Gerais', 'Café da manhã'),
('frutas', false, 'Alimentos', 'Café da manhã'), ('ovos', false, 'Alimentos', 'Café da manhã'), ('café', true, 'Alimentos', 'Café da manhã'),
('chocolate', true, 'Alimentos', 'Café da manhã'), ('farinha de trigo', true, 'Alimentos', 'Café da manhã'), ('manteiga', true, 'Alimentos', 'Café da manhã'),
('margarina', true, 'Alimentos', 'Café da manhã'), ('requeijão', true, 'Alimentos', 'Café da manhã'), ('cream cheese', true, 'Alimentos', 'Café da manhã'),
('croissants', true, 'Alimentos', 'Café da manhã'), ('pães', true, 'Alimentos', 'Café da manhã'), ('salgadinhos', false, 'Alimentos', 'Café da manhã'),
('brioches', false, 'Alimentos', 'Café da manhã'), ('bolos', false, 'Alimentos', 'Café da manhã'), ('açúcar', true, 'Alimentos', 'Café da manhã'),
('sal', true, 'Alimentos', 'Café da manhã'), ('adoçante', true, 'Alimentos', 'Café da manhã'), ('mel', true, 'Alimentos', 'Café da manhã'),
('legumes', false, 'Alimentos', 'Café da manhã'), ('verduras', false, 'Alimentos', 'Café da manhã'), ('linguiças', true, 'Alimentos', 'Café da manhã'),
('bacon', true, 'Alimentos', 'Café da manhã'), ('queijos', true, 'Alimentos', 'Café da manhã'), ('presuntos', true, 'Alimentos', 'Café da manhã'),
('farinha de tapioca', true, 'Alimentos', 'Café da manhã'), ('farinha de cuscuz', true, 'Alimentos', 'Café da manhã'), ('pimenta', false, 'Alimentos', 'Café da manhã'),
('temperos', false, 'Alimentos', 'Café da manhã'),
('salário das camareiras', false, 'Mão de obra de café da manhã', 'Café da manhã'), ('encargos', false, 'Mão de obra de café da manhã', 'Café da manhã'),
('cesta básica', false, 'Mão de obra de café da manhã', 'Café da manhã'), ('plano de saúde', false, 'Mão de obra de café da manhã', 'Café da manhã'),
('transporte', false, 'Mão de obra de café da manhã', 'Café da manhã'),
('copos', false, 'Materiais de café da manhã', 'Café da manhã'), ('xícaras', false, 'Materiais de café da manhã', 'Café da manhã'),
('pires', false, 'Materiais de café da manhã', 'Café da manhã'), ('pratos', false, 'Materiais de café da manhã', 'Café da manhã'),
('talheres', false, 'Materiais de café da manhã', 'Café da manhã'), ('jogos americanos', false, 'Materiais de café da manhã', 'Café da manhã'),
('panos de prato', false, 'Materiais de café da manhã', 'Café da manhã'), ('guardanapos', false, 'Materiais de café da manhã', 'Café da manhã'),
('papéis toalha', false, 'Materiais de café da manhã', 'Café da manhã'), ('utensílios de cozinha', false, 'Materiais de café da manhã', 'Café da manhã'),
('Stays (CMS)', false, 'Honorários administrativos', 'Café da manhã'), ('Invictos (Comercial e Atendimento)', false, 'Honorários administrativos', 'Café da manhã'),
('Financeiro (Márcia)', false, 'Honorários administrativos', 'Café da manhã'), ('Contabilidade (Simone Perla)', false, 'Honorários administrativos', 'Café da manhã'),
('outras honorários administrativos', false, 'Honorários administrativos', 'Café da manhã'), ('pró-labore', false, 'Honorários administrativos', 'Café da manhã'),
('detergente', true, 'Materiais de limpeza', 'Café da manhã'), ('álcool', true, 'Materiais de limpeza', 'Café da manhã'),
('água sanitária', true, 'Materiais de limpeza', 'Café da manhã'), ('perfume de ambiente', false, 'Materiais de limpeza', 'Café da manhã'),
('desinfetante', true, 'Materiais de limpeza', 'Café da manhã'), ('veja multiuso', true, 'Materiais de limpeza', 'Café da manhã'),
('limpa vidros', true, 'Materiais de limpeza', 'Café da manhã'), ('baldes', true, 'Materiais de limpeza', 'Café da manhã'),
('vassouras', true, 'Materiais de limpeza', 'Café da manhã'), ('rodos', true, 'Materiais de limpeza', 'Café da manhã'),
('panos de limpeza', false, 'Materiais de limpeza', 'Café da manhã'), ('estopas', false, 'Materiais de limpeza', 'Café da manhã'),
('buchas', false, 'Materiais de limpeza', 'Café da manhã'), ('sabão líquido', true, 'Materiais de limpeza', 'Café da manhã'),
('sabão em pó', true, 'Materiais de limpeza', 'Café da manhã'), ('sabão em barra', true, 'Materiais de limpeza', 'Café da manhã'),
('borrifadores', false, 'Materiais de limpeza', 'Café da manhã'), ('outros materiais de limpeza', false, 'Materiais de limpeza', 'Café da manhã'),

('água', false, 'Gerais', 'Bar de piscina'), ('luz', false, 'Gerais', 'Bar de piscina'), ('gás', false, 'Gerais', 'Bar de piscina'),
('impostos e taxas', false, 'Gerais', 'Bar de piscina'),
('manteiga', true, 'Alimentos', 'Bar de piscina'), ('margarina', true, 'Alimentos', 'Bar de piscina'), ('pães', true, 'Alimentos', 'Bar de piscina'),
('açúcar', true, 'Alimentos', 'Bar de piscina'), ('sal', true, 'Alimentos', 'Bar de piscina'), ('adoçante', true, 'Alimentos', 'Bar de piscina'),
('carnes', true, 'Alimentos', 'Bar de piscina'), ('camarões', true, 'Alimentos', 'Bar de piscina'), ('queijos', true, 'Alimentos', 'Bar de piscina'),
('ovos', false, 'Alimentos', 'Bar de piscina'), ('presuntos', true, 'Alimentos', 'Bar de piscina'), ('macaxeira', true, 'Alimentos', 'Bar de piscina'),
('batatas fritas', true, 'Alimentos', 'Bar de piscina'), ('temperos', false, 'Alimentos', 'Bar de piscina'), ('massa de pastel', true, 'Alimentos', 'Bar de piscina'),
('bolinhos de bacalhau', true, 'Alimentos', 'Bar de piscina'),
('Vodka Smirnoff', true, 'Bebidas', 'Bar de piscina'), ('Vodka Absolut', true, 'Bebidas', 'Bar de piscina'), ('Cachaça', true, 'Bebidas', 'Bar de piscina'),
('Campari', true, 'Bebidas', 'Bar de piscina'), ('Gim Tanqueray', true, 'Bebidas', 'Bar de piscina'), ('Água de Coco', true, 'Bebidas', 'Bar de piscina'),
('Água com gás', true, 'Bebidas', 'Bar de piscina'), ('Água sem gás', true, 'Bebidas', 'Bar de piscina'), ('Refrigerante', true, 'Bebidas', 'Bar de piscina'),
('Cerveja', true, 'Bebidas', 'Bar de piscina'), ('Café expresso', true, 'Bebidas', 'Bar de piscina'),
('salário das camareiras', false, 'Mão de obra de bar da piscina', 'Bar de piscina'), ('encargos', false, 'Mão de obra de bar da piscina', 'Bar de piscina'),
('cesta básica', false, 'Mão de obra de bar da piscina', 'Bar de piscina'), ('plano de saúde', false, 'Mão de obra de bar da piscina', 'Bar de piscina'),
('transporte', false, 'Mão de obra de bar da piscina', 'Bar de piscina'),
('taças', false, 'Materiais de bar da piscina', 'Bar de piscina'), ('palitos', false, 'Materiais de bar da piscina', 'Bar de piscina'),
('canudos', false, 'Materiais de bar da piscina', 'Bar de piscina'), ('mexedores de drink', false, 'Materiais de bar da piscina', 'Bar de piscina'),
('copos', false, 'Materiais de bar da piscina', 'Bar de piscina'), ('pratos', false, 'Materiais de bar da piscina', 'Bar de piscina'),
('talheres', false, 'Materiais de bar da piscina', 'Bar de piscina'), ('guardanapos', false, 'Materiais de bar da piscina', 'Bar de piscina'),
('papéis toalha', false, 'Materiais de bar da piscina', 'Bar de piscina'), ('utensílios de cozinha', false, 'Materiais de bar da piscina', 'Bar de piscina'),
('Stays (CMS)', false, 'Honorários administrativos', 'Bar de piscina'), ('Invictos (Comercial e Atendimento)', false, 'Honorários administrativos', 'Bar de piscina'),
('Financeiro (Márcia)', false, 'Honorários administrativos', 'Bar de piscina'), ('Contabilidade (Simone Perla)', false, 'Honorários administrativos', 'Bar de piscina'),
('outras honorários administrativos', false, 'Honorários administrativos', 'Bar de piscina'), ('pró-labore', false, 'Honorários administrativos', 'Bar de piscina'),
('detergente', true, 'Materiais de limpeza', 'Bar de piscina'), ('álcool', true, 'Materiais de limpeza', 'Bar de piscina'),
('água sanitária', true, 'Materiais de limpeza', 'Bar de piscina'), ('perfume de ambiente', false, 'Materiais de limpeza', 'Bar de piscina'),
('desinfetante', true, 'Materiais de limpeza', 'Bar de piscina'), ('veja multiuso', true, 'Materiais de limpeza', 'Bar de piscina'),
('limpa vidros', true, 'Materiais de limpeza', 'Bar de piscina'), ('baldes', true, 'Materiais de limpeza', 'Bar de piscina'),
('vassouras', true, 'Materiais de limpeza', 'Bar de piscina'), ('rodos', true, 'Materiais de limpeza', 'Bar de piscina'),
('panos de limpeza', false, 'Materiais de limpeza', 'Bar de piscina'), ('estopas', false, 'Materiais de limpeza', 'Bar de piscina'),
('buchas', false, 'Materiais de limpeza', 'Bar de piscina'), ('sabão líquido', true, 'Materiais de limpeza', 'Bar de piscina'),
('sabão em pó', true, 'Materiais de limpeza', 'Bar de piscina'), ('sabão em barra', true, 'Materiais de limpeza', 'Bar de piscina'),
('borrifadores', false, 'Materiais de limpeza', 'Bar de piscina'), ('outros materiais de limpeza', false, 'Materiais de limpeza', 'Bar de piscina'),

('luz', false, 'Gerais', 'Frigobar'), ('Água com gás', true, 'Bebidas', 'Frigobar'), ('Água sem gás', true, 'Bebidas', 'Frigobar'),
('Refrigerante', true, 'Bebidas', 'Frigobar'), ('Cerveja', true, 'Bebidas', 'Frigobar'), ('Café expresso', true, 'Bebidas', 'Frigobar');

insert into cost_centers (name, position)
select name, row_number() over ()
from (select distinct center_name as name from raw_items) t;

-- 5º centro obrigatório (PRD_compras&contabil.md, seção 22.1, item 2.1):
-- custos administrativos e gastos compartilhados não atribuíveis
-- diretamente a um dos quatro centros acima. Nasce sem nenhum item de
-- custo ligado — quem liga é o admin, em "Plano de itens de custo".
insert into cost_centers (name, position)
values ('Administração e áreas comuns', (select coalesce(max(position), 0) + 1 from cost_centers))
on conflict (name) do nothing;

create temp table item_map (item_name text, cost_item_id uuid);
do $$
declare r record; v_item_id uuid; v_inv_id uuid;
begin
  for r in select item_name, bool_or(is_inventory) as is_inventory from raw_items group by item_name order by item_name loop
    v_inv_id := null;
    if r.is_inventory then
      select id into v_inv_id from inventory_items where lower(name) = lower(r.item_name) limit 1;
      if v_inv_id is null then
        insert into inventory_items (name, unit) values (r.item_name, 'un') returning id into v_inv_id;
      end if;
    end if;
    insert into cost_items (name, is_inventory, inventory_item_id) values (r.item_name, r.is_inventory, v_inv_id) returning id into v_item_id;
    insert into item_map values (r.item_name, v_item_id);
  end loop;
end $$;

-- Item de custo → centro, direto (sem subcentro no meio — removido no
-- Módulo Contábil Leva 1, PRD_compras&contabil.md seção 22.3 item 2).
-- Rateio igual entre os centros distintos em que cada item aparece,
-- com a sobra de arredondamento absorvida pelo primeiro centro em
-- ordem alfabética (garante soma exata de 100%).
insert into cost_item_centers (cost_item_id, center_id, alloc_pct)
select im.cost_item_id, cc.id,
  floor(100.0 / cnt.n) + case when rn.rn = 1 then 100 - cnt.n * floor(100.0 / cnt.n) else 0 end
from (select distinct item_name, center_name from raw_items) ri
join item_map im on im.item_name = ri.item_name
join cost_centers cc on cc.name = ri.center_name
join (select item_name, count(distinct center_name) as n from raw_items group by item_name) cnt on cnt.item_name = ri.item_name
join (
  select item_name, center_name, row_number() over (partition by item_name order by center_name) as rn
  from (select distinct item_name, center_name from raw_items) t
) rn on rn.item_name = ri.item_name and rn.center_name = ri.center_name;

-- Categorias de produto iniciais = nomes dos antigos subcentros que
-- classificavam itens de estoque (migration 076); cada item de estoque
-- recebe a do primeiro subcentro em que aparecia.
insert into product_categories (name, position) values
  ('Alimentos', 1), ('Bebidas', 2), ('Materiais de limpeza', 3), ('Materiais das suítes', 4),
  ('Enxoval de cama e banho', 5), ('Materiais de Piscina', 6), ('Materiais de Manutenção', 7);

update cost_items ci
set category_id = pc.id
from (select distinct on (item_name) item_name, subcenter_name from raw_items where is_inventory order by item_name, ctid) r
join product_categories pc on lower(pc.name) = lower(r.subcenter_name)
where lower(ci.name) = lower(r.item_name) and ci.is_product;

-- Itens claramente ADMINISTRATIVOS passam 100% pro 5º centro
-- ("Administração e áreas comuns") — decisão do proprietário em
-- 16/10/2026 (migration 075). Luz, água, internet e demais itens
-- compartilhados ficam como estão.
delete from cost_item_centers
where cost_item_id in (
  select id from cost_items
  where name in (
    'Contabilidade (Simone Perla)', 'Financeiro (Márcia)', 'Stays (CMS)',
    'Invictos (Comercial e Atendimento)', 'outras honorários administrativos', 'pró-labore', 'impostos e taxas'
  )
);
insert into cost_item_centers (cost_item_id, center_id, alloc_pct)
select ci.id, cc.id, 100
from cost_items ci
cross join cost_centers cc
where cc.name = 'Administração e áreas comuns'
  and ci.name in (
    'Contabilidade (Simone Perla)', 'Financeiro (Márcia)', 'Stays (CMS)',
    'Invictos (Comercial e Atendimento)', 'outras honorários administrativos', 'pró-labore', 'impostos e taxas'
  );

-- Categorias e catálogo de ativo permanente iniciais.
insert into asset_categories (name, position) values
  ('Máquinas', 1), ('Metais e louças banho', 2), ('Aparelhos', 3);

insert into fixed_asset_catalog_items (name, category_id, position)
select v.name, ac.id, v.pos
from (values
  ('Bombas de piscina', 1), ('Bombas pressurizadoras', 2), ('Bombas de irrigação', 3), ('Bombas de poço', 4),
  ('Boilers', 5), ('Aquecedores Cardal', 6), ('Filtros de piscina', 7), ('Politrizes', 8), ('Maquitas', 9), ('Furadeiras', 10)
) as v(name, pos) cross join lateral (select id from asset_categories where name = 'Máquinas') ac;

insert into fixed_asset_catalog_items (name, category_id, position)
select v.name, ac.id, v.pos
from (values
  ('Torneiras', 1), ('Chuveiros', 2), ('Vasos sanitários', 3), ('Registros', 4), ('Ralos', 5), ('Pias', 6), ('Espelhos', 7)
) as v(name, pos) cross join lateral (select id from asset_categories where name = 'Metais e louças banho') ac;

insert into fixed_asset_catalog_items (name, category_id, position)
select v.name, ac.id, v.pos
from (values
  ('Televisores', 1), ('Roteadores', 2), ('Frigobares', 3), ('Refrigeradores', 4), ('Freezers', 5), ('Bebedouros', 6),
  ('Filtros de água', 7), ('Máquinas de café', 8), ('Ar condicionados', 9), ('Máquinas de lavar', 10),
  ('Lavadoras pressurizada', 11), ('Aspiradores de pó', 12), ('Câmeras', 13), ('Controladoras', 14),
  ('Computadores', 15), ('Laptops', 16), ('Impressoras', 17)
) as v(name, pos) cross join lateral (select id from asset_categories where name = 'Aparelhos') ac;

-- Plano de contas contábil inicial (PRD_compras&contabil.md seção 22.1,
-- seção 6). `requires_cost_center`: contas de Ativo/Passivo "de
-- posição" (Caixa, Banco, Estoques, Fornecedores a pagar etc.) não
-- precisam de centro; Receita/Custo/Despesa sempre fazem mais sentido
-- com centro, pra alimentar os relatórios por centro.
insert into ledger_accounts (code, display_code, name, account_group, requires_cost_center) values
  ('caixa', '1.01', 'Caixa', 'ativo', false),
  ('banco', '1.02', 'Banco', 'ativo', false),
  ('consumos-a-liquidar', '1.03', 'Consumos de bar/frigobar a liquidar no checkout', 'ativo', false),
  ('estoque-bebidas', '1.04', 'Estoque Central de bebidas', 'ativo', false),
  ('estoque-alimentos', '1.05', 'Estoque Central de alimentos/ingredientes', 'ativo', false),
  ('estoque-limpeza', '1.06', 'Estoque de materiais de limpeza e amenidades', 'ativo', false),
  ('estoque-outros', '1.07', 'Outros estoques operacionais', 'ativo', false),
  ('equipamentos-imobilizado', '1.08', 'Equipamentos e imobilizado', 'ativo', false),
  ('depreciacao-acumulada', '1.09', 'Depreciação acumulada', 'ativo', false),

  ('fornecedores-a-pagar', '2.01', 'Fornecedores a pagar', 'passivo', false),
  ('despesas-a-pagar', '2.02', 'Despesas operacionais a pagar', 'passivo', false),
  ('salarios-a-pagar', '2.03', 'Salários/encargos a pagar', 'passivo', false),
  ('tributos-a-pagar', '2.04', 'Tributos e taxas a pagar', 'passivo', false),
  ('outras-obrigacoes', '2.05', 'Outras obrigações operacionais', 'passivo', false),

  ('receita-bebidas-bar', '3.01', 'Receita de bebidas — Bar da piscina', 'receita', true),
  ('receita-petiscos-bar', '3.02', 'Receita de petiscos — Bar da piscina', 'receita', true),
  ('receita-drinks-bar', '3.03', 'Receita de drinks — Bar da piscina', 'receita', true),
  ('receita-bebidas-frigobar', '3.04', 'Receita de bebidas — Frigobar', 'receita', true),
  ('descontos-bar-frigobar', '3.05', 'Descontos concedidos no bar/frigobar', 'receita', true),
  ('cancelamentos-bar-frigobar', '3.06', 'Cancelamentos/devoluções do bar/frigobar', 'receita', true),

  ('cmv-bebidas-bar', '4.01', 'CMV de bebidas — Bar da piscina', 'custo', true),
  ('custo-petiscos-bar', '4.02', 'Custo de ingredientes/petiscos — Bar da piscina', 'custo', true),
  ('custo-drinks-bar', '4.03', 'Custo de ingredientes/drinks — Bar da piscina', 'custo', true),
  ('cmv-bebidas-frigobar', '4.04', 'CMV de bebidas — Frigobar', 'custo', true),
  ('custo-cafe-manha', '4.05', 'Custo de alimentos e bebidas consumidos — Café da manhã', 'custo', true),
  ('materiais-limpeza-hospedagem', '4.06', 'Materiais de limpeza e amenidades — Hospedagem', 'custo', true),
  ('lavanderia-hospedagem', '4.07', 'Lavanderia — Hospedagem', 'custo', true),
  ('mao-de-obra-operacional', '4.08', 'Mão de obra operacional', 'custo', true),
  ('perdas-estoque', '4.09', 'Perdas e desperdícios de estoque', 'custo', true),

  ('energia-eletrica', '5.01', 'Energia elétrica', 'despesa', true),
  ('agua-esgoto', '5.02', 'Água e esgoto', 'despesa', true),
  ('gas', '5.03', 'Gás', 'despesa', true),
  ('internet-telefonia', '5.04', 'Internet e telefonia', 'despesa', true),
  ('manutencao', '5.05', 'Manutenção', 'despesa', true),
  ('jardinagem', '5.06', 'Jardinagem', 'despesa', true),
  ('piscina', '5.07', 'Piscina', 'despesa', true),
  ('limpeza-areas-comuns', '5.08', 'Limpeza de áreas comuns', 'despesa', true),
  ('contabilidade-servicos', '5.09', 'Contabilidade e serviços profissionais', 'despesa', true),
  ('material-administrativo', '5.10', 'Material administrativo', 'despesa', true),
  ('tarifas-bancarias', '5.11', 'Tarifas bancárias', 'despesa', false),
  ('despesas-financeiras', '5.12', 'Despesas financeiras', 'despesa', false),
  ('pessoal-administrativo', '5.13', 'Despesas com pessoal administrativo', 'despesa', true),
  ('outras-despesas', '5.14', 'Outras despesas operacionais', 'despesa', true);

-- =====================================================================
-- Migrations 078 e 079 (forma final — as funções abaixo SUBSTITUEM as
-- versões anteriores deste arquivo: post_ledger_entry, reverse_ledger_entry,
-- create_movement_from_expense_item, submit/edit/cancel_comanda e
-- set_minibar_consumption).
-- =====================================================================

-- 078: motor de lançamentos automáticos (partidas dobradas) para TODO fato
-- contábil — compra/despesa (já existia, agora com item e café), consumo de
-- bar/frigobar (custo no estoque + receita no fechamento da conta +
-- recebimento no pagamento), baixa manual e ajuste de inventário. Tudo por
-- gatilho no banco, pra nenhum ponto de escrita poder esquecer.

-- ---------- Item de custo em cada linha do livro ----------
alter table ledger_entry_lines add column if not exists cost_item_id uuid references cost_items(id) on delete set null;
create index if not exists ledger_entry_lines_cost_item_idx on ledger_entry_lines (cost_item_id);

-- Núcleo do lançamento (sem checagem de usuário — usado por gatilhos).
create or replace function post_ledger_entry_core(
  p_entry_date date,
  p_document_date date,
  p_cash_date date,
  p_description text,
  p_origin text,
  p_source_type text,
  p_source_id uuid,
  p_lines jsonb,
  p_created_by uuid
) returns uuid as $$
declare
  v_entry_id uuid;
  v_total_debito numeric := 0;
  v_total_credito numeric := 0;
  v_line jsonb;
  v_line_count int;
begin
  select count(*) into v_line_count from jsonb_array_elements(p_lines);
  if v_line_count < 2 then
    raise exception 'Um lançamento precisa de pelo menos 2 linhas (1 débito e 1 crédito).';
  end if;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    if (v_line->>'direction') = 'debito' then
      v_total_debito := v_total_debito + (v_line->>'amount')::numeric;
    elsif (v_line->>'direction') = 'credito' then
      v_total_credito := v_total_credito + (v_line->>'amount')::numeric;
    else
      raise exception 'direction inválida: %', v_line->>'direction';
    end if;
  end loop;

  if abs(v_total_debito - v_total_credito) > 0.01 then
    raise exception 'Lançamento desbalanceado: débitos % ≠ créditos %', v_total_debito, v_total_credito;
  end if;

  insert into ledger_entries (entry_date, document_date, cash_date, description, origin, source_type, source_id, created_by)
  values (p_entry_date, p_document_date, p_cash_date, p_description, p_origin, p_source_type, p_source_id, p_created_by)
  returning id into v_entry_id;

  insert into ledger_entry_lines (entry_id, account_id, cost_center_id, cost_item_id, direction, amount)
  select
    v_entry_id,
    la.id,
    nullif(elem->>'cost_center_id', '')::uuid,
    nullif(elem->>'cost_item_id', '')::uuid,
    (elem->>'direction')::ledger_entry_direction,
    (elem->>'amount')::numeric
  from jsonb_array_elements(p_lines) elem
  join ledger_accounts la on la.code = (elem->>'account_code');

  if (select count(*) from jsonb_array_elements(p_lines)) <> (select count(*) from ledger_entry_lines where entry_id = v_entry_id) then
    raise exception 'Uma ou mais contas (account_code) não foram encontradas no plano de contas.';
  end if;

  return v_entry_id;
end;
$$ language plpgsql security definer;
revoke execute on function post_ledger_entry_core(date, date, date, text, text, text, uuid, jsonb, uuid) from public, anon, authenticated;

create or replace function post_ledger_entry(
  p_entry_date date,
  p_document_date date,
  p_cash_date date,
  p_description text,
  p_origin text,
  p_source_type text,
  p_source_id uuid,
  p_lines jsonb
) returns uuid as $$
begin
  if auth.uid() is null then
    raise exception 'not authorized';
  end if;
  return post_ledger_entry_core(p_entry_date, p_document_date, p_cash_date, p_description, p_origin, p_source_type, p_source_id, p_lines, auth.uid());
end;
$$ language plpgsql security definer;

create or replace function reverse_ledger_entry_core(p_entry_id uuid, p_reason text, p_created_by uuid) returns uuid as $$
declare
  v_new_entry_id uuid;
  v_original ledger_entries%rowtype;
begin
  select * into v_original from ledger_entries where id = p_entry_id;
  if not found then
    raise exception 'Lançamento não encontrado.';
  end if;
  if v_original.status = 'estornado' then
    raise exception 'Este lançamento já foi estornado.';
  end if;

  insert into ledger_entries (entry_date, document_date, cash_date, description, origin, source_type, source_id, reverses_entry_id, created_by)
  values ((now() at time zone 'America/Sao_Paulo')::date, v_original.document_date, v_original.cash_date, coalesce(p_reason, 'Estorno de: ' || v_original.description), 'estorno', v_original.source_type, v_original.source_id, p_entry_id, p_created_by)
  returning id into v_new_entry_id;

  insert into ledger_entry_lines (entry_id, account_id, cost_center_id, cost_item_id, direction, amount)
  select v_new_entry_id, l.account_id, l.cost_center_id, l.cost_item_id,
    (case when l.direction = 'debito' then 'credito' else 'debito' end)::ledger_entry_direction, l.amount
  from ledger_entry_lines l
  where l.entry_id = p_entry_id;

  update ledger_entries set status = 'estornado' where id = p_entry_id;
  return v_new_entry_id;
end;
$$ language plpgsql security definer;
revoke execute on function reverse_ledger_entry_core(uuid, text, uuid) from public, anon, authenticated;

create or replace function reverse_ledger_entry(p_entry_id uuid, p_reason text) returns uuid as $$
begin
  if auth.uid() is null then
    raise exception 'not authorized';
  end if;
  return reverse_ledger_entry_core(p_entry_id, p_reason, auth.uid());
end;
$$ language plpgsql security definer;

-- ---------- Colunas novas ----------
-- Destino do consumo/baixa: centro de custo onde o ativo foi consumido.
alter table inventory_movements add column if not exists consumption_center_id uuid references cost_centers(id) on delete set null;
-- Baixa manual por perda/quebra (vai pra "Perdas e desperdícios") em vez de consumo.
alter table inventory_movements add column if not exists is_loss boolean not null default false;
-- Linha de compra destinada ao café da manhã: custo reconhecido na compra, não entra no estoque.
alter table expense_items add column if not exists for_breakfast boolean not null default false;
-- Rateio próprio desta linha de despesa (substitui o rateio padrão do item de custo): [{center_id, alloc_pct}].
alter table expense_items add column if not exists center_split jsonb;

-- Gatilho BEFORE: carimba o centro de consumo vindo das funções de bar/frigobar.
create or replace function set_movement_consumption_center() returns trigger as $$
declare
  v_name text;
begin
  if new.consumption_center_id is null and new.movement_type = 'baixa_consumo_hospede' then
    v_name := nullif(current_setting('app.consumption_center', true), '');
    if v_name is not null then
      select id into new.consumption_center_id from cost_centers where name = v_name;
    end if;
  end if;
  return new;
end;
$$ language plpgsql;
drop trigger if exists inventory_movements_consumption_center on inventory_movements;
create trigger inventory_movements_consumption_center
before insert on inventory_movements
for each row execute function set_movement_consumption_center();

-- ---------- Lançamento automático de cada movimento de estoque ----------
create or replace function post_inventory_movement_ledger() returns trigger as $$
declare
  v_cost_item_id uuid;
  v_ledger_code text;
  v_stock_account text;
  v_counter text;
  v_center uuid;
  v_center_name text;
  v_value numeric;
  v_item_name text;
  v_origin text;
  v_desc text;
  v_date date;
  v_lines jsonb;
begin
  if new.movement_type = 'compra' then
    return new;
  end if;
  v_value := round(abs(new.total_value), 2);
  if v_value <= 0 then
    return new;
  end if;

  select ci.id, ci.ledger_account_code into v_cost_item_id, v_ledger_code
  from cost_items ci where ci.inventory_item_id = new.inventory_item_id limit 1;
  v_stock_account := coalesce(v_ledger_code, 'estoque-outros');
  select name into v_item_name from inventory_items where id = new.inventory_item_id;
  v_date := (new.created_at at time zone 'America/Sao_Paulo')::date;
  v_center := new.consumption_center_id;
  select name into v_center_name from cost_centers where id = v_center;

  if new.movement_type = 'baixa_consumo_hospede' then
    v_origin := 'consumo';
    v_desc := case when new.total_value < 0 then 'Consumo de ' else 'Estorno de consumo de ' end
      || coalesce(lower(v_center_name), 'bar/frigobar') || ' — ' || coalesce(v_item_name, 'item');
    if v_center_name = 'Frigobar' then
      v_counter := 'cmv-bebidas-frigobar';
    else
      v_counter := case v_stock_account
        when 'estoque-bebidas' then 'cmv-bebidas-bar'
        when 'estoque-alimentos' then 'custo-petiscos-bar'
        else 'custo-drinks-bar' end;
    end if;
  elsif new.movement_type = 'baixa_manual' then
    v_origin := 'baixa-manual';
    if new.is_loss then
      v_desc := 'Perda/quebra de estoque — ' || coalesce(v_item_name, 'item');
      v_counter := 'perdas-estoque';
    else
      v_desc := 'Baixa manual de estoque — ' || coalesce(v_item_name, 'item') || coalesce(' (' || v_center_name || ')', '');
      v_counter := case v_center_name
        when 'Café da manhã' then 'custo-cafe-manha'
        when 'Frigobar' then 'cmv-bebidas-frigobar'
        when 'Hospedagem' then 'materiais-limpeza-hospedagem'
        when 'Administração e áreas comuns' then 'material-administrativo'
        when 'Bar de piscina' then (case v_stock_account
          when 'estoque-bebidas' then 'cmv-bebidas-bar'
          when 'estoque-alimentos' then 'custo-petiscos-bar'
          else 'custo-drinks-bar' end)
        else 'perdas-estoque' end;
    end if;
  elsif new.movement_type = 'ajuste_contagem' then
    v_origin := 'inventario';
    v_desc := case when new.total_value < 0 then 'Ajuste de inventário (falta) — ' else 'Ajuste de inventário (sobra) — ' end || coalesce(v_item_name, 'item');
    v_counter := 'perdas-estoque';
  else
    return new;
  end if;

  -- Perdas/ajustes sem destino explícito: usa o centro principal do item.
  if v_center is null and v_cost_item_id is not null then
    select center_id into v_center from cost_item_centers where cost_item_id = v_cost_item_id order by alloc_pct desc limit 1;
  end if;

  if new.total_value < 0 then
    v_lines := jsonb_build_array(
      jsonb_build_object('account_code', v_counter, 'cost_center_id', v_center, 'cost_item_id', v_cost_item_id, 'direction', 'debito', 'amount', v_value),
      jsonb_build_object('account_code', v_stock_account, 'cost_center_id', null, 'cost_item_id', v_cost_item_id, 'direction', 'credito', 'amount', v_value));
  else
    v_lines := jsonb_build_array(
      jsonb_build_object('account_code', v_stock_account, 'cost_center_id', null, 'cost_item_id', v_cost_item_id, 'direction', 'debito', 'amount', v_value),
      jsonb_build_object('account_code', v_counter, 'cost_center_id', v_center, 'cost_item_id', v_cost_item_id, 'direction', 'credito', 'amount', v_value));
  end if;

  perform post_ledger_entry_core(v_date, v_date, null, v_desc, v_origin, 'inventory_movements', new.id, v_lines, new.created_by);
  return new;
end;
$$ language plpgsql security definer;
drop trigger if exists inventory_movements_post_ledger on inventory_movements;
create trigger inventory_movements_post_ledger
after insert on inventory_movements
for each row execute function post_inventory_movement_ledger();

-- ---------- Receita do consumo (fechamento) e recebimento (pagamento) ----------
create or replace function post_room_bill_ledger() returns trigger as $$
declare
  v_lines jsonb := '[]'::jsonb;
  v_total numeric := 0;
  v_amount numeric;
  v_bar_center uuid;
  v_frigo_center uuid;
  v_bar_total numeric := 0;
  v_service numeric;
  v_rec record;
  v_entry_id uuid;
  v_suite text;
  v_date date := (now() at time zone 'America/Sao_Paulo')::date;
  v_cash text;
begin
  if new.status = old.status then
    return new;
  end if;

  select number into v_suite from rooms where id = new.room_id;
  select id into v_bar_center from cost_centers where name = 'Bar de piscina';
  select id into v_frigo_center from cost_centers where name = 'Frigobar';

  if new.status = 'fechada' then
    for v_rec in
      select
        case
          when pi.category = 'Petiscos' then 'receita-petiscos-bar'
          when lower(pi.name) in ('água com gás', 'água sem gás', 'água de coco', 'café expresso', 'campari', 'cerveja', 'refrigerante') then 'receita-bebidas-bar'
          else 'receita-drinks-bar'
        end as account_code,
        sum(bci.quantity * bci.price_snapshot) as amount
      from bar_comanda_items bci
      join bar_comandas c on c.id = bci.comanda_id
      join poolbar_items pi on pi.id = bci.poolbar_item_id
      where c.bill_id = new.id and c.status <> 'cancelada' and bci.quantity > 0
      group by 1
    loop
      v_amount := round(v_rec.amount, 2);
      if v_amount > 0 then
        v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_code', v_rec.account_code, 'cost_center_id', v_bar_center, 'direction', 'credito', 'amount', v_amount));
        v_total := v_total + v_amount;
        v_bar_total := v_bar_total + v_amount;
      end if;
    end loop;

    select round(coalesce(sum(quantity * price_snapshot), 0), 2) into v_amount from room_bill_minibar_items where bill_id = new.id;
    if v_amount > 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_code', 'receita-bebidas-frigobar', 'cost_center_id', v_frigo_center, 'direction', 'credito', 'amount', v_amount));
      v_total := v_total + v_amount;
    end if;

    if v_bar_total > 0 and not coalesce(new.service_charge_waived, false) then
      v_service := round(v_bar_total * 0.10, 2);
      if v_service > 0 then
        v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_code', 'salarios-a-pagar', 'cost_center_id', null, 'direction', 'credito', 'amount', v_service));
        v_total := v_total + v_service;
      end if;
    end if;

    if v_total > 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_code', 'consumos-a-liquidar', 'cost_center_id', null, 'direction', 'debito', 'amount', v_total));
      perform post_ledger_entry_core(v_date, v_date, null, 'Consumo de bar/frigobar — suíte ' || coalesce(v_suite, '?') || ' (conta fechada)', 'consumo-fechamento', 'room_bills', new.id, v_lines, null);
    end if;

  elsif old.status = 'fechada' and new.status = 'reaberta' then
    for v_entry_id in
      select id from ledger_entries where source_type = 'room_bills' and source_id = new.id and origin = 'consumo-fechamento' and status = 'confirmado'
    loop
      perform reverse_ledger_entry_core(v_entry_id, 'Conta reaberta — estorno da receita do consumo (suíte ' || coalesce(v_suite, '?') || ')', null);
    end loop;

  elsif new.status = 'paga' then
    select coalesce(sum(l.amount), 0) into v_total
    from ledger_entries e
    join ledger_entry_lines l on l.entry_id = e.id
    join ledger_accounts a on a.id = l.account_id
    where e.source_type = 'room_bills' and e.source_id = new.id and e.origin = 'consumo-fechamento'
      and e.status = 'confirmado' and a.code = 'consumos-a-liquidar' and l.direction = 'debito';
    if v_total > 0 then
      v_cash := case when new.payment_method = 'dinheiro' then 'caixa' else 'banco' end;
      perform post_ledger_entry_core(v_date, v_date, v_date,
        'Recebimento do consumo — suíte ' || coalesce(v_suite, '?') || coalesce(' (' || new.payment_method::text || ')', ''),
        'recebimento', 'room_bills', new.id,
        jsonb_build_array(
          jsonb_build_object('account_code', v_cash, 'cost_center_id', null, 'direction', 'debito', 'amount', v_total),
          jsonb_build_object('account_code', 'consumos-a-liquidar', 'cost_center_id', null, 'direction', 'credito', 'amount', v_total)),
        null);
    end if;
  end if;

  return new;
end;
$$ language plpgsql security definer;
drop trigger if exists room_bills_post_ledger on room_bills;
create trigger room_bills_post_ledger
after update of status on room_bills
for each row execute function post_room_bill_ledger();

-- ---------- Funções que baixam estoque, agora carimbando o centro de consumo ----------
create or replace function create_movement_from_expense_item() returns trigger as $$
declare
  v_inventory_item_id uuid;
begin
  if new.cost_item_id is not null then
    select inventory_item_id into v_inventory_item_id from cost_items where id = new.cost_item_id;
    if v_inventory_item_id is not null and not new.for_breakfast then
      insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_expense_item_id, created_by)
      values (
        v_inventory_item_id,
        'compra',
        new.quantity,
        new.id,
        (select created_by from expenses where id = new.expense_id)
      );

      update purchase_requests
      set status = 'atendido', updated_at = now()
      where inventory_item_id = v_inventory_item_id and status = 'pendente';
    end if;
  end if;
  return new;
end;
$$ language plpgsql security definer;

create or replace function submit_comanda(p_room_id uuid, p_items jsonb, p_guest_slot room_bill_guest_slot default 'unica')
returns uuid as $$
declare
  v_bill_id uuid;
  v_bill_status room_bill_status;
  v_comanda_id uuid;
  v_next_seq int;
  v_next_monthly int;
  v_item jsonb;
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;
  -- Centro de custo onde este consumo acontece (lido pelo gatilho que lança a contabilidade).
  perform set_config('app.consumption_center', 'Bar de piscina', true);

  select id, status into v_bill_id, v_bill_status
  from room_bills where room_id = p_room_id and guest_slot = p_guest_slot and status <> 'paga'
  for update;

  if v_bill_id is null then
    insert into room_bills (room_id, status, guest_slot) values (p_room_id, 'aberta', p_guest_slot)
    returning id, status into v_bill_id, v_bill_status;
  end if;

  if v_bill_status = 'fechada' then
    raise exception 'A conta deste quarto está fechada.';
  end if;

  select coalesce(max(sequence_number), 0) + 1 into v_next_seq
  from bar_comandas where bill_id = v_bill_id;

  select coalesce(max(monthly_number), 0) + 1 into v_next_monthly
  from bar_comandas
  where created_at >= date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';

  insert into bar_comandas (room_id, bill_id, sequence_number, monthly_number, status, created_by, last_action_by)
  values (p_room_id, v_bill_id, v_next_seq, v_next_monthly, 'original', auth.uid(), auth.uid())
  returning id into v_comanda_id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if (v_item->>'quantity')::int > 0 then
      insert into bar_comanda_items (comanda_id, poolbar_item_id, quantity, price_snapshot)
      select v_comanda_id, (v_item->>'item_id')::uuid, (v_item->>'quantity')::int, pi.price
      from poolbar_items pi where pi.id = (v_item->>'item_id')::uuid;
    end if;
  end loop;

  -- Baixa de estoque no momento do pedido (Módulo Contábil Leva 4) — via
  -- ficha técnica, mesma soma por ingrediente de sempre.
  insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_room_bill_id, notes)
  select r.inventory_item_id, 'baixa_consumo_hospede',
    -sum(bci.quantity * r.portions_count * r.amount_per_portion), v_bill_id,
    'Baixa automática ao registrar a comanda'
  from bar_comanda_items bci
  join inventory_item_recipes r on r.poolbar_item_id = bci.poolbar_item_id
  where bci.comanda_id = v_comanda_id and bci.quantity > 0
  group by r.inventory_item_id;

  return v_comanda_id;
end;
$$ language plpgsql security definer;

create or replace function edit_comanda(p_comanda_id uuid, p_room_id uuid, p_items jsonb, p_guest_slot room_bill_guest_slot default 'unica')
returns void as $$
declare
  v_old_bill_id uuid;
  v_old_bill_status room_bill_status;
  v_old_comanda_status comanda_status;
  v_old_seq int;
  v_new_bill_id uuid;
  v_new_bill_status room_bill_status;
  v_next_seq int;
  v_item jsonb;
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;
  -- Centro de custo onde este consumo acontece (lido pelo gatilho que lança a contabilidade).
  perform set_config('app.consumption_center', 'Bar de piscina', true);

  select c.bill_id, c.status, c.sequence_number, b.status
    into v_old_bill_id, v_old_comanda_status, v_old_seq, v_old_bill_status
  from bar_comandas c
  join room_bills b on b.id = c.bill_id
  where c.id = p_comanda_id
  for update of c;

  if v_old_bill_id is null then
    raise exception 'Comanda não encontrada.';
  end if;
  if v_old_comanda_status = 'cancelada' then
    raise exception 'Comanda cancelada não pode ser editada.';
  end if;
  if v_old_bill_status not in ('aberta', 'reaberta') then
    raise exception 'A conta deste quarto está fechada ou já foi paga.';
  end if;

  select id, status into v_new_bill_id, v_new_bill_status
  from room_bills where room_id = p_room_id and guest_slot = p_guest_slot and status <> 'paga'
  for update;

  if v_new_bill_id is null then
    insert into room_bills (room_id, status, guest_slot) values (p_room_id, 'aberta', p_guest_slot)
    returning id, status into v_new_bill_id, v_new_bill_status;
  end if;

  if v_new_bill_status = 'fechada' then
    raise exception 'A conta deste quarto está fechada.';
  end if;

  if v_new_bill_id <> v_old_bill_id then
    select coalesce(max(sequence_number), 0) + 1 into v_next_seq
    from bar_comandas where bill_id = v_new_bill_id;
  else
    v_next_seq := v_old_seq;
  end if;

  update bar_comandas
  set room_id = p_room_id,
      bill_id = v_new_bill_id,
      sequence_number = v_next_seq,
      status = 'editada',
      last_action_by = auth.uid(),
      last_action_at = now()
  where id = p_comanda_id;

  -- Estorna o estoque dos itens ANTIGOS (já baixado quando a comanda foi
  -- lançada/editada da última vez) antes de substituí-los.
  insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_room_bill_id, notes)
  select r.inventory_item_id, 'baixa_consumo_hospede',
    sum(bci.quantity * r.portions_count * r.amount_per_portion), v_old_bill_id,
    'Estorno de estoque — comanda editada'
  from bar_comanda_items bci
  join inventory_item_recipes r on r.poolbar_item_id = bci.poolbar_item_id
  where bci.comanda_id = p_comanda_id and bci.quantity > 0
  group by r.inventory_item_id;

  delete from bar_comanda_items where comanda_id = p_comanda_id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if (v_item->>'quantity')::int > 0 then
      insert into bar_comanda_items (comanda_id, poolbar_item_id, quantity, price_snapshot)
      select p_comanda_id, (v_item->>'item_id')::uuid, (v_item->>'quantity')::int, pi.price
      from poolbar_items pi where pi.id = (v_item->>'item_id')::uuid;
    end if;
  end loop;

  -- Baixa o estoque dos itens NOVOS.
  insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_room_bill_id, notes)
  select r.inventory_item_id, 'baixa_consumo_hospede',
    -sum(bci.quantity * r.portions_count * r.amount_per_portion), v_new_bill_id,
    'Baixa automática ao editar a comanda'
  from bar_comanda_items bci
  join inventory_item_recipes r on r.poolbar_item_id = bci.poolbar_item_id
  where bci.comanda_id = p_comanda_id and bci.quantity > 0
  group by r.inventory_item_id;
end;
$$ language plpgsql security definer;

create or replace function cancel_comanda(p_comanda_id uuid, p_ingredients_recovered boolean)
returns void as $$
declare
  v_bill_id uuid;
  v_bill_status room_bill_status;
  v_old_status comanda_status;
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;
  -- Centro de custo onde este consumo acontece (lido pelo gatilho que lança a contabilidade).
  perform set_config('app.consumption_center', 'Bar de piscina', true);

  select c.bill_id, c.status, b.status into v_bill_id, v_old_status, v_bill_status
  from bar_comandas c
  join room_bills b on b.id = c.bill_id
  where c.id = p_comanda_id
  for update of c;

  if v_bill_id is null then
    raise exception 'Comanda não encontrada.';
  end if;
  if v_bill_status not in ('aberta', 'reaberta') then
    raise exception 'A conta deste quarto está fechada ou já foi paga.';
  end if;

  update bar_comandas
  set status = 'cancelada', last_action_by = auth.uid(), last_action_at = now()
  where id = p_comanda_id and status <> 'cancelada';

  if v_old_status <> 'cancelada' and p_ingredients_recovered then
    insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_room_bill_id, notes)
    select r.inventory_item_id, 'baixa_consumo_hospede',
      sum(bci.quantity * r.portions_count * r.amount_per_portion), v_bill_id,
      'Estorno de estoque — comanda cancelada (ingredientes recuperados)'
    from bar_comanda_items bci
    join inventory_item_recipes r on r.poolbar_item_id = bci.poolbar_item_id
    where bci.comanda_id = p_comanda_id and bci.quantity > 0
    group by r.inventory_item_id;
  end if;
end;
$$ language plpgsql security definer;

create or replace function set_minibar_consumption(p_bill_id uuid, p_minibar_item_id uuid, p_quantity int)
returns void as $$
declare
  v_bill_status room_bill_status;
  v_price numeric;
  v_old_quantity int;
  v_new_quantity int;
  v_delta int;
begin
  if not (is_camareira() or is_admin()) then
    raise exception 'not authorized';
  end if;
  -- Centro de custo onde este consumo acontece (lido pelo gatilho que lança a contabilidade).
  perform set_config('app.consumption_center', 'Frigobar', true);

  select status into v_bill_status from room_bills where id = p_bill_id for update;
  if v_bill_status is null then
    raise exception 'Conta não encontrada.';
  end if;
  if v_bill_status = 'fechada' then
    raise exception 'A conta desta suíte está fechada. Não é possível registrar consumo.';
  end if;

  select price into v_price from minibar_items where id = p_minibar_item_id;
  if v_price is null then
    raise exception 'Item de frigobar não encontrado.';
  end if;

  select quantity into v_old_quantity
  from room_bill_minibar_items
  where bill_id = p_bill_id and minibar_item_id = p_minibar_item_id
  for update;
  v_old_quantity := coalesce(v_old_quantity, 0);
  v_new_quantity := greatest(0, p_quantity);

  insert into room_bill_minibar_items (bill_id, minibar_item_id, quantity, price_snapshot, updated_at)
  values (p_bill_id, p_minibar_item_id, v_new_quantity, v_price, now())
  on conflict (bill_id, minibar_item_id)
  do update set quantity = excluded.quantity, price_snapshot = excluded.price_snapshot, updated_at = excluded.updated_at;

  v_delta := v_new_quantity - v_old_quantity;
  if v_delta <> 0 then
    insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_room_bill_id, notes)
    select r.inventory_item_id, 'baixa_consumo_hospede', -(v_delta * r.portions_count * r.amount_per_portion), p_bill_id,
      case when v_delta > 0
        then 'Baixa automática ao lançar consumo de frigobar'
        else 'Estorno de estoque — frigobar reduzido'
      end
    from inventory_item_recipes r
    where r.minibar_item_id = p_minibar_item_id;
  end if;
end;
$$ language plpgsql security definer;

begin;
-- 079: reclassifica o antigo "Cadastro de despesas" (que na prática tinha produtos
-- e ferramentas) e liga TODO produto/despesa a uma conta do plano de contas.

-- Categorias novas
insert into product_categories (name, position)
select v.name, (select coalesce(max(position), 0) from product_categories) + v.ord
from (values ('Utensílios e descartáveis', 1), ('Jardinagem', 2)) as v(name, ord)
where not exists (select 1 from product_categories pc where pc.name = v.name);

-- Categoria de ativo permanente para ferramentas
insert into asset_categories (name)
select 'Ferramentas e utensílios duráveis'
where not exists (select 1 from asset_categories where name = 'Ferramentas e utensílios duráveis');

-- 1) Conta do plano de contas dos produtos que já existiam, pela categoria
update cost_items ci set ledger_account_code = case pc.name
    when 'Alimentos' then 'estoque-alimentos'
    when 'Bebidas' then 'estoque-bebidas'
    when 'Enxoval de cama e banho' then 'estoque-limpeza'
    when 'Materiais das suítes' then 'estoque-limpeza'
    when 'Materiais de limpeza' then 'estoque-limpeza'
    else 'estoque-outros' end
from product_categories pc
where ci.category_id = pc.id and ci.is_product and ci.ledger_account_code is null;
update cost_items set ledger_account_code = 'estoque-alimentos'
where is_product and ledger_account_code is null and name ilike 'ovo %';
update cost_items set ledger_account_code = 'estoque-outros' where is_product and ledger_account_code is null;

-- 2) Despesas de verdade: só ligam à conta
update cost_items ci set ledger_account_code = m.code
from (values ('água', 'agua-esgoto'), ('luz', 'energia-eletrica'), ('gás', 'gas'), ('internet', 'internet-telefonia'), ('dedetização', 'limpeza-areas-comuns'), ('limpeza coqueiros', 'jardinagem'), ('encargos', 'mao-de-obra-operacional'), ('plano de saúde', 'mao-de-obra-operacional'), ('cesta básica', 'mao-de-obra-operacional'), ('salário das camareiras', 'mao-de-obra-operacional'), ('salário dos funcionários de manutenção', 'mao-de-obra-operacional'), ('transporte', 'outras-despesas'), ('impostos e taxas', 'outras-despesas'), ('Contabilidade (Simone Perla)', 'contabilidade-servicos'), ('Financeiro (Márcia)', 'pessoal-administrativo'), ('Invictos (Comercial e Atendimento)', 'contabilidade-servicos'), ('Stays (CMS)', 'contabilidade-servicos'), ('outras honorários administrativos', 'contabilidade-servicos'), ('pró-labore', 'pessoal-administrativo')) as m(name, code)
where ci.name = m.name and not ci.is_product;

-- 3) Materiais, alimentos e descartáveis -> viram produtos (estoque centralizado)
do $$
declare
  r record;
  v_inv uuid;
  v_cat uuid;
begin
  for r in
    select * from (values ('bolos', 'Alimentos', 'ingrediente_receita', 'estoque-alimentos'), ('brioches', 'Alimentos', 'ingrediente_receita', 'estoque-alimentos'), ('frutas', 'Alimentos', 'ingrediente_receita', 'estoque-alimentos'), ('legumes', 'Alimentos', 'ingrediente_receita', 'estoque-alimentos'), ('verduras', 'Alimentos', 'ingrediente_receita', 'estoque-alimentos'), ('ovos', 'Alimentos', 'ingrediente_receita', 'estoque-alimentos'), ('pimenta', 'Alimentos', 'ingrediente_receita', 'estoque-alimentos'), ('salgadinhos', 'Alimentos', 'ingrediente_receita', 'estoque-alimentos'), ('temperos', 'Alimentos', 'ingrediente_receita', 'estoque-alimentos'), ('canudos', 'Utensílios e descartáveis', 'material_consumo', 'estoque-outros'), ('mexedores de drink', 'Utensílios e descartáveis', 'material_consumo', 'estoque-outros'), ('palitos', 'Utensílios e descartáveis', 'material_consumo', 'estoque-outros'), ('guardanapos', 'Utensílios e descartáveis', 'material_consumo', 'estoque-outros'), ('papéis toalha', 'Utensílios e descartáveis', 'material_consumo', 'estoque-outros'), ('copos', 'Utensílios e descartáveis', 'material_consumo', 'estoque-outros'), ('pratos', 'Utensílios e descartáveis', 'material_consumo', 'estoque-outros'), ('pires', 'Utensílios e descartáveis', 'material_consumo', 'estoque-outros'), ('talheres', 'Utensílios e descartáveis', 'material_consumo', 'estoque-outros'), ('taças', 'Utensílios e descartáveis', 'material_consumo', 'estoque-outros'), ('xícaras', 'Utensílios e descartáveis', 'material_consumo', 'estoque-outros'), ('jogos americanos', 'Utensílios e descartáveis', 'material_consumo', 'estoque-outros'), ('panos de prato', 'Utensílios e descartáveis', 'material_consumo', 'estoque-outros'), ('utensílios de cozinha', 'Utensílios e descartáveis', 'material_consumo', 'estoque-outros'), ('borrifadores', 'Materiais de limpeza', 'material_limpeza', 'estoque-limpeza'), ('buchas', 'Materiais de limpeza', 'material_limpeza', 'estoque-limpeza'), ('estopas', 'Materiais de limpeza', 'material_limpeza', 'estoque-limpeza'), ('panos de limpeza', 'Materiais de limpeza', 'material_limpeza', 'estoque-limpeza'), ('outros materiais de limpeza', 'Materiais de limpeza', 'material_limpeza', 'estoque-limpeza'), ('perfume de ambiente', 'Materiais de limpeza', 'material_limpeza', 'estoque-limpeza'), ('escovão', 'Materiais de limpeza', 'material_limpeza', 'estoque-limpeza'), ('areia', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('argamassa', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('cabos', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('caibros', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('canos', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('cimento', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('colas em geral', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('conduites', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('conectores de mangueiras', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('conectores em geral', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('conexões hidráulicas', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('eletrodutos', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('fio elétrico', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('impermeabilizantes', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('linhas de madeira', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('lixas', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('parafusos', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('porcas', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('prendedores de toldo', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('rejunte', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('ripas', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('tábuas', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('telhas', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('toras de eucalipto', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('outros materiais de manutenção', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('mangueiras', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('aspersores', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('filtros', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('torneiras de jardim', 'Materiais de Manutenção', 'material_consumo', 'estoque-outros'), ('adubo', 'Jardinagem', 'material_consumo', 'estoque-outros'), ('plantas', 'Jardinagem', 'material_consumo', 'estoque-outros'), ('remédios de plantas', 'Jardinagem', 'material_consumo', 'estoque-outros'), ('outros materiais de jardinagem', 'Jardinagem', 'material_consumo', 'estoque-outros'), ('outros materiais de irrigação', 'Jardinagem', 'material_consumo', 'estoque-outros')) as m(name, category, ptype, account)
  loop
    if exists (select 1 from cost_items where name = r.name and not is_product) then
      select id into v_cat from product_categories where name = r.category;
      -- categorias antigas ('Materiais de Manutenção') já existem; as demais acabaram de ser criadas acima
      insert into inventory_items (name, unit) values (r.name, 'un') returning id into v_inv;
      update cost_items
      set is_product = true, is_inventory = true, inventory_item_id = v_inv,
          category_id = v_cat, product_type = r.ptype::product_type, ledger_account_code = r.account
      where name = r.name and not is_product;
    end if;
  end loop;
end $$;

-- 4) Ferramentas e equipamentos -> catálogo do ativo permanente
do $$
declare
  r record;
  v_cat uuid;
  v_id uuid;
begin
  select id into v_cat from asset_categories where name = 'Ferramentas e utensílios duráveis';
  for r in select unnest(array['alicates', 'chaves allen', 'chaves de cano', 'chaves de fenda', 'chaves estrela', 'chaves inglesas', 'martelos', 'trenas', 'serrinha', 'escada', 'medidores em geral', 'outras ferramentas de manutenção']) as name loop
    select id into v_id from cost_items where name = r.name and not is_product;
    if v_id is not null then
      insert into fixed_asset_catalog_items (name, category_id)
      select r.name, v_cat
      where not exists (select 1 from fixed_asset_catalog_items where name = r.name and category_id = v_cat);
      if exists (select 1 from expense_items where cost_item_id = v_id) then
        update cost_items set active = false where id = v_id;
      else
        delete from cost_items where id = v_id;
      end if;
    end if;
  end loop;
end $$;

commit;

-- Migration 080 (fonte única de rateio)
-- 080: UMA fonte de rateio só. O rateio por lançamento (expense_items.center_split)
-- sai; o rateio do item de custo (cost_item_centers) é o único, editável no
-- cadastro e no Demonstrativo de Custos. Perdas e ajustes de inventário passam
-- a seguir esse rateio (antes usavam só o centro principal).
alter table expense_items drop column if exists center_split;

create or replace function post_inventory_movement_ledger() returns trigger as $$
declare
  v_cost_item_id uuid;
  v_ledger_code text;
  v_stock_account text;
  v_counter text;
  v_center uuid;
  v_center_name text;
  v_value numeric;
  v_item_name text;
  v_origin text;
  v_desc text;
  v_date date;
  v_lines jsonb;
  v_counter_lines jsonb;
  v_rec record;
  v_part numeric;
  v_acc numeric;
  v_i int;
begin
  if new.movement_type = 'compra' then
    return new;
  end if;
  v_value := round(abs(new.total_value), 2);
  if v_value <= 0 then
    return new;
  end if;

  select ci.id, ci.ledger_account_code into v_cost_item_id, v_ledger_code
  from cost_items ci where ci.inventory_item_id = new.inventory_item_id limit 1;
  v_stock_account := coalesce(v_ledger_code, 'estoque-outros');
  select name into v_item_name from inventory_items where id = new.inventory_item_id;
  v_date := (new.created_at at time zone 'America/Sao_Paulo')::date;
  v_center := new.consumption_center_id;
  select name into v_center_name from cost_centers where id = v_center;

  if new.movement_type = 'baixa_consumo_hospede' then
    v_origin := 'consumo';
    v_desc := case when new.total_value < 0 then 'Consumo de ' else 'Estorno de consumo de ' end
      || coalesce(lower(v_center_name), 'bar/frigobar') || ' — ' || coalesce(v_item_name, 'item');
    if v_center_name = 'Frigobar' then
      v_counter := 'cmv-bebidas-frigobar';
    else
      v_counter := case v_stock_account
        when 'estoque-bebidas' then 'cmv-bebidas-bar'
        when 'estoque-alimentos' then 'custo-petiscos-bar'
        else 'custo-drinks-bar' end;
    end if;
  elsif new.movement_type = 'baixa_manual' then
    v_origin := 'baixa-manual';
    if new.is_loss then
      v_desc := 'Perda/quebra de estoque — ' || coalesce(v_item_name, 'item');
      v_counter := 'perdas-estoque';
    else
      v_desc := 'Baixa manual de estoque — ' || coalesce(v_item_name, 'item') || coalesce(' (' || v_center_name || ')', '');
      v_counter := case v_center_name
        when 'Café da manhã' then 'custo-cafe-manha'
        when 'Frigobar' then 'cmv-bebidas-frigobar'
        when 'Hospedagem' then 'materiais-limpeza-hospedagem'
        when 'Administração e áreas comuns' then 'material-administrativo'
        when 'Bar de piscina' then (case v_stock_account
          when 'estoque-bebidas' then 'cmv-bebidas-bar'
          when 'estoque-alimentos' then 'custo-petiscos-bar'
          else 'custo-drinks-bar' end)
        else 'perdas-estoque' end;
    end if;
  elsif new.movement_type = 'ajuste_contagem' then
    v_origin := 'inventario';
    v_desc := case when new.total_value < 0 then 'Ajuste de inventário (falta) — ' else 'Ajuste de inventário (sobra) — ' end || coalesce(v_item_name, 'item');
    v_counter := 'perdas-estoque';
  else
    return new;
  end if;

  -- Contrapartida (custo/perda): se o destino foi escolhido na baixa, vai inteira
  -- pra esse centro; senão (perda, ajuste de inventário) segue o RATEIO do item
  -- de custo — a ÚNICA fonte de rateio do sistema (cost_item_centers).
  v_counter_lines := '[]'::jsonb;
  if v_center is not null or v_cost_item_id is null then
    v_counter_lines := jsonb_build_array(jsonb_build_object('center', v_center, 'amount', v_value));
  else
    v_acc := 0;
    for v_rec in select center_id, alloc_pct from cost_item_centers where cost_item_id = v_cost_item_id order by alloc_pct desc, center_id loop
      v_part := round(v_value * v_rec.alloc_pct / 100, 2);
      v_acc := v_acc + v_part;
      v_counter_lines := v_counter_lines || jsonb_build_array(jsonb_build_object('center', v_rec.center_id, 'amount', v_part));
    end loop;
    if jsonb_array_length(v_counter_lines) = 0 then
      v_counter_lines := jsonb_build_array(jsonb_build_object('center', null, 'amount', v_value));
    elsif v_acc <> v_value then
      -- sobra de arredondamento vai na primeira linha (a de maior percentual)
      v_counter_lines := jsonb_set(v_counter_lines, '{0,amount}', to_jsonb(((v_counter_lines->0->>'amount')::numeric) + (v_value - v_acc)));
    end if;
  end if;

  v_lines := '[]'::jsonb;
  for v_i in 0 .. jsonb_array_length(v_counter_lines) - 1 loop
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'account_code', v_counter,
      'cost_center_id', v_counter_lines->v_i->>'center',
      'cost_item_id', v_cost_item_id,
      'direction', case when new.total_value < 0 then 'debito' else 'credito' end,
      'amount', (v_counter_lines->v_i->>'amount')::numeric));
  end loop;
  v_lines := v_lines || jsonb_build_array(jsonb_build_object(
    'account_code', v_stock_account,
    'cost_center_id', null,
    'cost_item_id', v_cost_item_id,
    'direction', case when new.total_value < 0 then 'credito' else 'debito' end,
    'amount', v_value));

  perform post_ledger_entry_core(v_date, v_date, null, v_desc, v_origin, 'inventory_movements', new.id, v_lines, new.created_by);
  return new;
end;
$$ language plpgsql security definer;

-- Migration 082 (gerente operacional — o valor do enum já está em user_role acima)
-- 082: o que o gerente operacional pode ler/gravar no banco. Ele NÃO vira
-- admin: só recebe as permissões das telas que usa (planejamento diário,
-- chegadas e saídas, mesas do café, consumo de bar/frigobar — só leitura —,
-- comissões, lançar compra, lista de compras, validade e baixa de estoque).

create or replace function is_gerente() returns boolean as $$
  select exists (
    select 1 from profiles where id = auth.uid() and role = 'gerente_operacional' and active = true
  );
$$ language sql security definer stable;

create or replace function is_admin_or_gerente() returns boolean as $$
  select is_admin() or is_gerente();
$$ language sql security definer stable;

-- 1) Políticas que já existem e passam a valer também pro gerente.
do $$
declare
  r record;
  v_using text;
  v_check text;
begin
  for r in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (tablename, policyname) in (values
        -- planejamento diário
        ('daily_room_tasks', 'drt_admin_all'),
        ('daily_room_task_checks', 'drtc_admin_all'),
        ('daily_room_task_occurrences', 'drto_admin_all'),
        ('daily_room_task_exclusions', 'drte_admin_insert'),
        ('daily_room_task_exclusions', 'drte_admin_delete'),
        -- chegadas e saídas
        ('daily_arrivals', 'da_admin_write'),
        ('daily_arrivals', 'da_admin_update'),
        ('daily_arrivals', 'da_admin_delete'),
        ('daily_departures', 'dd_admin_write'),
        ('daily_departures', 'dd_admin_update'),
        ('daily_departures', 'dd_admin_delete'),
        -- mesas do café
        ('daily_breakfast', 'db_admin_write'),
        ('daily_breakfast', 'db_admin_update'),
        ('daily_breakfast', 'db_admin_delete'),
        ('daily_breakfast_settings', 'dbs_admin_write'),
        ('daily_breakfast_settings', 'dbs_admin_update'),
        ('daily_breakfast_settings', 'dbs_admin_delete'),
        ('daily_breakfast_room_assignments', 'dbra_admin_write'),
        ('daily_breakfast_room_assignments', 'dbra_admin_update'),
        ('daily_breakfast_room_assignments', 'dbra_admin_delete'),
        ('daily_breakfast_room_exclusions', 'dbre_admin_insert'),
        ('daily_breakfast_room_exclusions', 'dbre_admin_delete'),
        ('breakfast_tables', 'bt_admin_update'),
        -- comissões
        ('commission_settings', 'cs_admin_update'),
        ('commission_statements', 'cst_admin_all'),
        ('profiles', 'profiles_select_own_or_admin'),
        -- lançar compra / lista de compras / baixa de estoque / validade
        ('expenses', 'expenses_select_admin_manutencao'),
        ('expenses', 'expenses_insert_admin_manutencao'),
        ('expense_items', 'exp_items_select_admin_manutencao'),
        ('expense_items', 'exp_items_insert_admin_manutencao'),
        ('suppliers', 'suppliers_insert_admin_manutencao'),
        ('fixed_assets', 'fixed_assets_admin_all'),
        ('inventory_movements', 'inv_mov_insert_baixa_manual'),
        ('inventory_suggestion_dismissals', 'inv_suggestion_dismissals_admin_all'),
        ('purchase_requests', 'purchase_req_select_own_or_admin')
      )
  loop
    v_using := case when r.qual is not null then 'using (' || replace(r.qual, 'is_admin()', 'is_admin_or_gerente()') || ')' else '' end;
    v_check := case when r.with_check is not null then 'with check (' || replace(r.with_check, 'is_admin()', 'is_admin_or_gerente()') || ')' else '' end;
    execute format('alter policy %I on %I.%I %s %s', r.policyname, r.schemaname, r.tablename, v_using, v_check);
  end loop;
end $$;

-- 2) Telas só de leitura pro gerente (consumo de bar e frigobar, detalhe de
-- serviço, comissões): políticas novas apenas de SELECT.
do $$
declare
  t text;
begin
  foreach t in array array[
    'bar_comandas', 'bar_comanda_items', 'room_bills', 'room_bill_minibar_items',
    'daily_room_task_occurrence_photos'
  ] loop
    execute format('drop policy if exists %I on %I', t || '_gerente_select', t);
    execute format('create policy %I on %I for select using (is_gerente())', t || '_gerente_select', t);
  end loop;
end $$;

-- 3) Nota de qualidade de uma camareira (comissões): o gerente não pode editar
-- o perfil inteiro (senão poderia mudar o próprio papel), só esta nota.
create or replace function set_service_quality_score(p_id uuid, p_score int) returns void as $$
begin
  if not is_admin_or_gerente() then
    raise exception 'not authorized';
  end if;
  if p_score < 0 or p_score > 10 then
    raise exception 'Nota inválida.';
  end if;
  update profiles set service_quality_score = p_score where id = p_id and role = 'camareira';
end;
$$ language plpgsql security definer;

-- ===== 084_revisao_servico (camareira revisora) =====
-- 084: camareira revisora (PRD_camareira_revisora.md)
-- Fluxo: executora libera -> aguardando_revisao -> (revisora escolhe) em_revisao ->
--   tudo completo => concluido; algum incompleto => aguardando_correcao ->
--   (executora inicia) em_correcao -> (finaliza) concluido.
-- Admin/gerente podem dispensar a revisão (aguardando_revisao -> concluido).

-- ---------- Colunas ----------
alter table daily_room_tasks
  add column if not exists reviewed_by uuid references profiles(id) on delete set null,
  add column if not exists review_claimed_at timestamptz,
  add column if not exists review_finished_at timestamptz,
  add column if not exists review_notes text,
  add column if not exists review_minibar_result text check (review_minibar_result in ('completo', 'incompleto')),
  add column if not exists review_waived_by uuid references profiles(id) on delete set null,
  add column if not exists review_waived_at timestamptz,
  add column if not exists correction_started_at timestamptz,
  add column if not exists correction_finished_at timestamptz,
  add column if not exists correction_minibar_done boolean not null default false,
  -- Quando o ciclo inteiro (execução + revisão + correção) terminou.
  add column if not exists completed_at timestamptz;

-- Serviços já concluídos antes desta migration continuam concluídos, sem revisão.
update daily_room_tasks set completed_at = coalesce(finished_at, created_at) where status = 'concluido' and completed_at is null;

alter table daily_room_task_checks
  add column if not exists review_result text check (review_result in ('completo', 'incompleto')),
  add column if not exists corrected boolean not null default false;

-- ---------- Segurança (RLS) ----------
-- A camareira só altera direto o serviço enquanto ele está sendo executado; depois
-- de liberado, todas as transições passam pelas funções abaixo.
alter policy drt_camareira_update_own on daily_room_tasks
  using (assigned_to = auth.uid() and status in ('pendente', 'em_andamento'))
  with check (assigned_to = auth.uid() and status in ('pendente', 'em_andamento'));

drop policy if exists drt_camareira_select_reviewer on daily_room_tasks;
create policy drt_camareira_select_reviewer on daily_room_tasks for select using (reviewed_by = auth.uid());
-- Serviços aguardando revisão ficam visíveis a toda camareira (é de onde ela escolhe).
drop policy if exists drt_camareira_select_review_pool on daily_room_tasks;
create policy drt_camareira_select_review_pool on daily_room_tasks for select
  using (status = 'aguardando_revisao' and is_camareira());

drop policy if exists drtc_reviewer_select on daily_room_task_checks;
create policy drtc_reviewer_select on daily_room_task_checks for select
  using (exists (select 1 from daily_room_tasks t where t.id = daily_room_task_checks.daily_room_task_id and t.reviewed_by = auth.uid()));

drop policy if exists drto_reviewer_select on daily_room_task_occurrences;
create policy drto_reviewer_select on daily_room_task_occurrences for select
  using (exists (select 1 from daily_room_tasks t where t.id = daily_room_task_occurrences.daily_room_task_id and t.reviewed_by = auth.uid()));
drop policy if exists drto_reviewer_insert on daily_room_task_occurrences;
create policy drto_reviewer_insert on daily_room_task_occurrences for insert
  with check (exists (select 1 from daily_room_tasks t where t.id = daily_room_task_occurrences.daily_room_task_id and t.reviewed_by = auth.uid() and t.status = 'em_revisao'));
drop policy if exists drto_reviewer_delete on daily_room_task_occurrences;
create policy drto_reviewer_delete on daily_room_task_occurrences for delete
  using (exists (select 1 from daily_room_tasks t where t.id = daily_room_task_occurrences.daily_room_task_id and t.reviewed_by = auth.uid() and t.status = 'em_revisao'));

drop policy if exists drtop_reviewer_select on daily_room_task_occurrence_photos;
create policy drtop_reviewer_select on daily_room_task_occurrence_photos for select
  using (exists (
    select 1 from daily_room_task_occurrences o join daily_room_tasks t on t.id = o.daily_room_task_id
    where o.id = daily_room_task_occurrence_photos.occurrence_id and t.reviewed_by = auth.uid()));
drop policy if exists drtop_reviewer_insert on daily_room_task_occurrence_photos;
create policy drtop_reviewer_insert on daily_room_task_occurrence_photos for insert
  with check (exists (
    select 1 from daily_room_task_occurrences o join daily_room_tasks t on t.id = o.daily_room_task_id
    where o.id = daily_room_task_occurrence_photos.occurrence_id and t.reviewed_by = auth.uid() and t.status = 'em_revisao'));
drop policy if exists drtop_reviewer_delete on daily_room_task_occurrence_photos;
create policy drtop_reviewer_delete on daily_room_task_occurrence_photos for delete
  using (exists (
    select 1 from daily_room_task_occurrences o join daily_room_tasks t on t.id = o.daily_room_task_id
    where o.id = daily_room_task_occurrence_photos.occurrence_id and t.reviewed_by = auth.uid() and t.status = 'em_revisao'));

-- ---------- Funções (todas security definer, com checagem de papel/dono) ----------

-- Executora libera a suíte: vai pra revisão (não fica mais "concluído").
create or replace function release_daily_room_task(p_task_id uuid, p_notes text) returns void as $$
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;
  if not exists (
    select 1 from daily_room_tasks
    where id = p_task_id and assigned_to = auth.uid() and status in ('pendente', 'em_andamento')
  ) then
    raise exception 'Este serviço não está disponível para liberar.';
  end if;
  if exists (select 1 from daily_room_task_checks where daily_room_task_id = p_task_id and not checked) then
    raise exception 'Marque todos os itens do checklist antes de liberar a suíte.';
  end if;
  update daily_room_tasks
  set status = 'aguardando_revisao', finished_at = now(), released_at = now(), notes = nullif(p_notes, '')
  where id = p_task_id;
end;
$$ language plpgsql security definer;

-- Revisora escolhe um serviço aguardando revisão (nunca o que ela mesma executou).
create or replace function claim_review(p_task_id uuid) returns void as $$
declare
  v_status task_status;
  v_assigned uuid;
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;
  select status, assigned_to into v_status, v_assigned from daily_room_tasks where id = p_task_id for update;
  if v_status is null then
    raise exception 'Serviço não encontrado.';
  end if;
  if v_status <> 'aguardando_revisao' then
    raise exception 'Este serviço não está mais aguardando revisão.';
  end if;
  if v_assigned = auth.uid() then
    raise exception 'A revisão precisa ser feita por uma camareira diferente da que executou o serviço.';
  end if;
  update daily_room_tasks
  set status = 'em_revisao', reviewed_by = auth.uid(), review_claimed_at = now()
  where id = p_task_id;
end;
$$ language plpgsql security definer;

-- Revisora desiste antes de encerrar: o serviço volta a aguardar revisão, limpo.
create or replace function release_review(p_task_id uuid) returns void as $$
begin
  if not exists (select 1 from daily_room_tasks where id = p_task_id and reviewed_by = auth.uid() and status = 'em_revisao') then
    raise exception 'not authorized';
  end if;
  update daily_room_task_checks set review_result = null where daily_room_task_id = p_task_id;
  update daily_room_tasks
  set status = 'aguardando_revisao', reviewed_by = null, review_claimed_at = null,
      review_minibar_result = null, review_notes = null
  where id = p_task_id;
end;
$$ language plpgsql security definer;

create or replace function set_review_check_result(p_check_id uuid, p_result text) returns void as $$
declare
  v_task uuid;
begin
  if p_result is not null and p_result not in ('completo', 'incompleto') then
    raise exception 'Resultado inválido.';
  end if;
  select daily_room_task_id into v_task from daily_room_task_checks where id = p_check_id;
  if v_task is null or not exists (select 1 from daily_room_tasks where id = v_task and reviewed_by = auth.uid() and status = 'em_revisao') then
    raise exception 'not authorized';
  end if;
  update daily_room_task_checks set review_result = p_result where id = p_check_id;
end;
$$ language plpgsql security definer;

create or replace function set_review_minibar_result(p_task_id uuid, p_result text) returns void as $$
begin
  if p_result is not null and p_result not in ('completo', 'incompleto') then
    raise exception 'Resultado inválido.';
  end if;
  if not exists (select 1 from daily_room_tasks where id = p_task_id and reviewed_by = auth.uid() and status = 'em_revisao') then
    raise exception 'not authorized';
  end if;
  update daily_room_tasks set review_minibar_result = p_result where id = p_task_id;
end;
$$ language plpgsql security definer;

-- Encerra a revisão: todos os itens (e o frigobar) precisam ter resultado.
-- Algum incompleto -> correção; tudo completo -> serviço concluído.
create or replace function finish_review(p_task_id uuid, p_notes text) returns text as $$
declare
  v_minibar text;
  v_has_incomplete boolean;
begin
  select review_minibar_result into v_minibar
  from daily_room_tasks where id = p_task_id and reviewed_by = auth.uid() and status = 'em_revisao' for update;
  if not found then
    raise exception 'not authorized';
  end if;
  if v_minibar is null or exists (select 1 from daily_room_task_checks where daily_room_task_id = p_task_id and review_result is null) then
    raise exception 'Marque completo ou incompleto em todos os itens (inclusive o consumo de frigobar) antes de encerrar a revisão.';
  end if;
  v_has_incomplete := v_minibar = 'incompleto'
    or exists (select 1 from daily_room_task_checks where daily_room_task_id = p_task_id and review_result = 'incompleto');
  if v_has_incomplete then
    update daily_room_tasks set status = 'aguardando_correcao', review_finished_at = now(), review_notes = nullif(p_notes, '') where id = p_task_id;
    return 'aguardando_correcao';
  end if;
  update daily_room_tasks
  set status = 'concluido', review_finished_at = now(), completed_at = now(), review_notes = nullif(p_notes, '')
  where id = p_task_id;
  return 'concluido';
end;
$$ language plpgsql security definer;

create or replace function start_correction(p_task_id uuid) returns void as $$
begin
  if not exists (select 1 from daily_room_tasks where id = p_task_id and assigned_to = auth.uid() and status = 'aguardando_correcao') then
    raise exception 'not authorized';
  end if;
  update daily_room_tasks set status = 'em_correcao', correction_started_at = now() where id = p_task_id;
end;
$$ language plpgsql security definer;

create or replace function set_correction_check(p_check_id uuid, p_corrected boolean) returns void as $$
declare
  v_task uuid;
begin
  select daily_room_task_id into v_task from daily_room_task_checks where id = p_check_id and review_result = 'incompleto';
  if v_task is null or not exists (select 1 from daily_room_tasks where id = v_task and assigned_to = auth.uid() and status = 'em_correcao') then
    raise exception 'not authorized';
  end if;
  update daily_room_task_checks set corrected = p_corrected where id = p_check_id;
end;
$$ language plpgsql security definer;

create or replace function set_correction_minibar_done(p_task_id uuid, p_done boolean) returns void as $$
begin
  if not exists (select 1 from daily_room_tasks where id = p_task_id and assigned_to = auth.uid() and status = 'em_correcao' and review_minibar_result = 'incompleto') then
    raise exception 'not authorized';
  end if;
  update daily_room_tasks set correction_minibar_done = p_done where id = p_task_id;
end;
$$ language plpgsql security definer;

create or replace function finish_correction(p_task_id uuid) returns void as $$
declare
  v_minibar text;
  v_done boolean;
begin
  select review_minibar_result, correction_minibar_done into v_minibar, v_done
  from daily_room_tasks where id = p_task_id and assigned_to = auth.uid() and status = 'em_correcao' for update;
  if not found then
    raise exception 'not authorized';
  end if;
  if exists (select 1 from daily_room_task_checks where daily_room_task_id = p_task_id and review_result = 'incompleto' and not corrected)
     or (v_minibar = 'incompleto' and not v_done) then
    raise exception 'Marque todos os itens corrigidos antes de finalizar a correção.';
  end if;
  update daily_room_tasks set status = 'concluido', correction_finished_at = now(), completed_at = now() where id = p_task_id;
end;
$$ language plpgsql security definer;

-- Admin/gerente dispensam a revisão (ex.: não há outra camareira disponível).
create or replace function waive_review(p_task_id uuid) returns void as $$
begin
  if not is_admin_or_gerente() then
    raise exception 'not authorized';
  end if;
  update daily_room_tasks
  set status = 'concluido', review_waived_by = auth.uid(), review_waived_at = now(), completed_at = now()
  where id = p_task_id and status = 'aguardando_revisao';
  if not found then
    raise exception 'Este serviço não está aguardando revisão.';
  end if;
end;
$$ language plpgsql security definer;

-- ===== 085_channel_ticket_stats (ticket médio de canais de venda) =====
-- 085: Ticket médio de canais de venda (Stays)
-- - channel_price_settings: percentual de "correção de preço" de cada canal (o mesmo
--   número que fica em Dashboard de Channel Managers > Configurações > Financeiro na
--   Stays; a API da Stays não o expõe, então o admin o digita aqui).
-- - channel_ticket_stats: resultado da sincronização por grupo de suítes, canal e mês
--   (diárias reservadas, valor cobrado nessas diárias e preço base médio cadastrado).

create table if not exists channel_price_settings (
  channel text primary key check (channel in ('booking', 'airbnb', 'expedia', 'decolar', 'direta')),
  correction_pct numeric,
  updated_at timestamptz not null default now()
);

insert into channel_price_settings (channel, correction_pct) values
  ('booking', null), ('airbnb', 38), ('expedia', null), ('decolar', null), ('direta', 0)
on conflict (channel) do nothing;

alter table channel_price_settings enable row level security;
drop policy if exists cps_admin_all on channel_price_settings;
create policy cps_admin_all on channel_price_settings for all using (is_admin()) with check (is_admin());

create table if not exists channel_ticket_stats (
  group_key text not null check (group_key in ('g1', 'g2', 'g3', 'g4')),
  channel text not null check (channel in ('booking', 'airbnb', 'expedia', 'decolar', 'direta')),
  month date not null,
  nights integer not null default 0,
  charged_total numeric not null default 0,
  base_avg numeric,
  base_days integer not null default 0,
  synced_at timestamptz not null default now(),
  primary key (group_key, channel, month)
);

-- Só o admin lê; a gravação é feita pela sincronização (service role, que ignora RLS).
alter table channel_ticket_stats enable row level security;
drop policy if exists cts_admin_select on channel_ticket_stats;
create policy cts_admin_select on channel_ticket_stats for select using (is_admin());

-- ===== 086_channel_stats_per_suite =====
-- 086: Ticket médio de canais de venda — cada suíte passa a ser o seu próprio grupo
-- (s1 a s11) em vez de 4 grupos de suítes (g1 a g4), porque os preços cadastrados na Stays
-- diferem entre as suítes do mesmo grupo. As linhas antigas são descartadas; a próxima
-- sincronização com a Stays regrava tudo.
alter table channel_ticket_stats drop constraint if exists channel_ticket_stats_group_key_check;
delete from channel_ticket_stats where group_key like 'g%';
alter table channel_ticket_stats
  add constraint channel_ticket_stats_group_key_check check (group_key ~ '^s([1-9]|1[01])$');

-- ===== 087_channel_ticket_registered =====
-- 087: Ticket médio de canais — novas colunas para o "ticket médio cadastrado": o preço
-- cadastrado (preço base da Stays) das MESMAS diárias reservadas usadas no ticket cobrado,
-- para comparar o cobrado com o cadastrado numa base de dias idêntica.
--  registered_total = soma do preço base de cada diária reservada que tem preço cadastrado
--  matched_nights   = quantas diárias reservadas têm preço cadastrado (ex.: dias já passados do
--                     mês corrente não têm preço na Stays)
--  matched_charged  = valor cobrado exatamente nessas mesmas diárias
alter table channel_ticket_stats
  add column if not exists registered_total numeric not null default 0,
  add column if not exists matched_nights integer not null default 0,
  add column if not exists matched_charged numeric not null default 0;

-- ===== 088_gerente_listas_operacionais =====
-- 088: o gerente operacional também gerencia as "Listas operacionais" (itens dos checklists,
-- ocorrências de manutenção, manutenção preventiva, suítes, cardápios de frigobar e bar da
-- piscina, layout das mesas). Mesmo método da 082: as políticas que hoje valem só pro admin
-- passam a valer também pro gerente. Exceção deliberada: APAGAR uma suíte continua só do admin
-- (apaga em cascata o histórico daquela suíte).
do $$
declare
  r record;
  v_using text;
  v_check text;
begin
  for r in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and tablename in (
        'checklist_items', 'room_checklist_items', 'occurrence_categories',
        'maintenance_categories', 'maintenance_items', 'rooms',
        'minibar_items', 'poolbar_items', 'breakfast_tables'
      )
      and policyname <> 'rooms_admin_delete'
      and (coalesce(qual, '') || coalesce(with_check, '')) like '%is_admin()%'
  loop
    v_using := case when r.qual is not null then 'using (' || replace(r.qual, 'is_admin()', 'is_admin_or_gerente()') || ')' else '' end;
    v_check := case when r.with_check is not null then 'with check (' || replace(r.with_check, 'is_admin()', 'is_admin_or_gerente()') || ')' else '' end;
    execute format('alter policy %I on %I.%I %s %s', r.policyname, r.schemaname, r.tablename, v_using, v_check);
  end loop;
end $$;

-- Funções de reordenação e de recálculo de datas da manutenção preventiva: trocam a checagem
-- "é admin" por "é admin ou gerente".
do $$
declare
  f record;
begin
  for f in
    select p.oid, pg_get_functiondef(p.oid) as def
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('reorder_checklist_items', 'reorder_maintenance_items', 'recompute_category_schedule', 'recompute_item_schedule')
      and p.prosrc like '%is_admin()%'
  loop
    execute replace(f.def, 'is_admin()', 'is_admin_or_gerente()');
  end loop;
end $$;

-- ===== 089_payment_method_debito_credito =====
-- 089: formas de pagamento da compra: cartão de débito e cartão de crédito.
--  banco_pix / cartao_debito -> pagos pelo banco; dinheiro -> caixa;
--  cartao_credito / a_prazo -> ficam pendentes (contas a pagar).
-- "cartao_corporativo" continua existindo só para as compras antigas.
-- (valores de enum precisam ficar numa execução separada de qualquer uso deles)
alter type supplier_payment_method add value if not exists 'cartao_debito';
alter type supplier_payment_method add value if not exists 'cartao_credito';

-- ===== 090/091: Limpeza adicional =====
-- Limpeza adicional (PRD_limpeza_adicional.md): novo tipo de checklist para os itens extras.
-- Rodar SOZINHA (valor novo de enum nao pode ser usado na mesma transacao).
alter type checklist_type add value if not exists 'limpeza_adicional';
-- Limpeza adicional: marca na tarefa, segunda camareira, itens extras e funcoes.
-- Pre-requisito: 090 ja rodada.

alter table daily_room_tasks
  add column if not exists extra_cleaning boolean not null default false,
  add column if not exists second_assigned_to uuid references profiles(id) on delete set null,
  add column if not exists second_claimed_at timestamptz;

-- A camareira enxerga a tarefa de limpeza adicional que aguarda a segunda camareira, e a que ela
-- mesma escolheu como segunda.
drop policy if exists drt_camareira_select_second on daily_room_tasks;
create policy drt_camareira_select_second on daily_room_tasks for select
  using (is_camareira() and (
    second_assigned_to = auth.uid()
    or (extra_cleaning and assigned_to is not null and second_assigned_to is null and status in ('pendente', 'em_andamento'))
  ));

-- 4 itens extras (so se ainda nao existir nenhum) e associacao a todas as suites.
insert into checklist_items (type, label, description, position)
select 'limpeza_adicional', v.label, v.descr, v.pos
from (values
  ('Limpeza do filtro do ar condicionado', 'Usar escada, retirar o filtro, lavar o filtro na lavanderia e enxugar, colocar de volta o filtro e passar pano com produto de limpeza no ar condicionado.', 1),
  ('Limpeza do topo do armário de roupas', 'Passar pano úmido com produto de limpeza no topo do armário.', 2),
  ('Limpeza da base da cama', 'Retirar o colchão e aspirar em cima e embaixo da base da cama, passar pano com produto de limpeza na lateral da base e limpar os pés da base.', 3),
  ('Limpeza do espelho da cama', 'Aspirar, passar pano com produto de limpeza e passar lustra-móveis.', 4)
) as v(label, descr, pos)
where not exists (select 1 from checklist_items where type = 'limpeza_adicional');

insert into room_checklist_items (room_id, checklist_item_id, position)
select r.id, ci.id, ci.position
from rooms r cross join checklist_items ci
where ci.type = 'limpeza_adicional'
on conflict do nothing;

-- Segunda camareira escolhe a limpeza adicional: so entao o servico pode comecar.
create or replace function claim_extra_cleaning_second(p_task_id uuid) returns void as $$
declare
  v_extra boolean;
  v_first uuid;
  v_second uuid;
  v_status task_status;
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;
  select extra_cleaning, assigned_to, second_assigned_to, status
    into v_extra, v_first, v_second, v_status
  from daily_room_tasks where id = p_task_id for update;
  if v_extra is null or not v_extra then
    raise exception 'Este serviço não é uma limpeza adicional.';
  end if;
  if v_first is null then
    raise exception 'A primeira camareira ainda não escolheu este serviço.';
  end if;
  if v_second is not null then
    raise exception 'Este serviço já tem as duas camareiras.';
  end if;
  if v_first = auth.uid() then
    raise exception 'A segunda camareira precisa ser diferente da primeira.';
  end if;
  if v_status not in ('pendente', 'em_andamento') then
    raise exception 'Este serviço não está disponível.';
  end if;
  update daily_room_tasks
  set second_assigned_to = auth.uid(), second_claimed_at = now(), claimed_at = now()
  where id = p_task_id;
end;
$$ language plpgsql security definer;

-- Cancelar a propria escolha: a primeira devolve o servico ao pool (limpando a segunda);
-- a segunda so libera a vaga dela.
create or replace function cancel_own_claimed_task(p_task_id uuid) returns void as $$
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;

  if exists (
    select 1 from daily_room_tasks
    where id = p_task_id and second_assigned_to = auth.uid() and status in ('pendente', 'em_andamento')
  ) then
    update daily_room_tasks
    set second_assigned_to = null, second_claimed_at = null, claimed_at = null
    where id = p_task_id;
    return;
  end if;

  if not exists (
    select 1 from daily_room_tasks
    where id = p_task_id and assigned_to = auth.uid() and status in ('pendente', 'em_andamento')
  ) then
    raise exception 'not authorized';
  end if;

  delete from daily_room_task_occurrences where daily_room_task_id = p_task_id;

  update daily_room_task_checks
  set checked = false, checked_at = null
  where daily_room_task_id = p_task_id;

  update daily_room_tasks
  set assigned_to = null, claimed_at = null, started_at = null, status = 'pendente', notes = null,
      second_assigned_to = null, second_claimed_at = null
  where id = p_task_id;
end;
$$ language plpgsql security definer;

-- Nao comeca nem libera sem a segunda camareira.
create or replace function toggle_daily_room_task_check(p_check_id uuid, p_checked boolean)
returns void as $$
declare
  v_task_id uuid;
begin
  select daily_room_task_id into v_task_id
  from daily_room_task_checks
  where id = p_check_id;

  if v_task_id is null then
    raise exception 'check not found';
  end if;

  if not exists (
    select 1 from daily_room_tasks
    where id = v_task_id and assigned_to = auth.uid()
  ) then
    raise exception 'not authorized';
  end if;

  if exists (
    select 1 from daily_room_tasks
    where id = v_task_id and extra_cleaning and second_assigned_to is null and status in ('pendente', 'em_andamento')
  ) then
    raise exception 'A limpeza adicional só começa depois que a segunda camareira escolher o serviço.';
  end if;

  update daily_room_task_checks
  set checked = p_checked, checked_at = case when p_checked then now() else null end
  where id = p_check_id;

  update daily_room_tasks
  set status = 'em_andamento'
  where id = v_task_id and status = 'pendente';

  update daily_room_tasks
  set started_at = now()
  where id = v_task_id and started_at is null;
end;
$$ language plpgsql security definer;

create or replace function release_daily_room_task(p_task_id uuid, p_notes text) returns void as $$
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;
  if not exists (
    select 1 from daily_room_tasks
    where id = p_task_id and assigned_to = auth.uid() and status in ('pendente', 'em_andamento')
  ) then
    raise exception 'Este serviço não está disponível para liberar.';
  end if;
  if exists (select 1 from daily_room_tasks where id = p_task_id and extra_cleaning and second_assigned_to is null) then
    raise exception 'A limpeza adicional precisa da segunda camareira antes de ser liberada.';
  end if;
  if exists (select 1 from daily_room_task_checks where daily_room_task_id = p_task_id and not checked) then
    raise exception 'Marque todos os itens do checklist antes de liberar a suíte.';
  end if;
  update daily_room_tasks
  set status = 'aguardando_revisao', finished_at = now(), released_at = now(), notes = nullif(p_notes, '')
  where id = p_task_id;
end;
$$ language plpgsql security definer;

-- Revisora nunca e nenhuma das duas executoras.
create or replace function claim_review(p_task_id uuid) returns void as $$
declare
  v_status task_status;
  v_assigned uuid;
  v_second uuid;
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;
  select status, assigned_to, second_assigned_to into v_status, v_assigned, v_second
  from daily_room_tasks where id = p_task_id for update;
  if v_status is null then
    raise exception 'Serviço não encontrado.';
  end if;
  if v_status <> 'aguardando_revisao' then
    raise exception 'Este serviço não está mais aguardando revisão.';
  end if;
  if v_assigned = auth.uid() or v_second = auth.uid() then
    raise exception 'A revisão precisa ser feita por uma camareira diferente das que executaram o serviço.';
  end if;
  update daily_room_tasks
  set status = 'em_revisao', reviewed_by = auth.uid(), review_claimed_at = now()
  where id = p_task_id;
end;
$$ language plpgsql security definer;

-- ===== 092: unidade padrao por categoria =====
-- Unidade padrao por categoria de produto: produto novo cadastrado automaticamente (ex.: compra na
-- feira) nasce com a unidade da categoria em que a IA o alocou. Padrao 'un'; Alimentos em kg.
alter table product_categories add column if not exists default_unit text not null default 'un';
update product_categories set default_unit = 'kg' where lower(name) = 'alimentos' and default_unit = 'un';

-- ===== 093: gerente corrige compras =====
-- Relatorio de compras: o gerente operacional tambem corrige compras (editar/excluir linhas).
drop policy if exists "expenses_admin_update" on expenses;
create policy "expenses_admin_update" on expenses for update using (is_admin_or_gerente());
drop policy if exists "expenses_admin_delete" on expenses;
create policy "expenses_admin_delete" on expenses for delete using (is_admin_or_gerente());
drop policy if exists "exp_items_admin_delete" on expense_items;
create policy "exp_items_admin_delete" on expense_items for delete using (is_admin_or_gerente());

-- ===== 094: avaliacoes de hospedes =====
-- Avaliacoes de hospedes (Stays): copia guardada no app (atualizada a cada sincronizacao), resposta
-- registrada pelo admin/gerente e temas citados nos comentarios (lidos pela IA).
create table if not exists guest_reviews (
  id text primary key,                       -- _id da avaliacao na Stays
  day date not null,
  channel text not null,                     -- bookingcom, airbnb, expedia, internal...
  suite_number text,
  guest_name text,
  reservation_code text,
  stays_status text,
  rating numeric(4,2),                       -- nota geral, 0 a 5
  items jsonb not null default '[]',         -- [{key,label,value}] notas por item (0 a 5)
  comments jsonb not null default '[]',      -- [{label,text}]
  first_seen_at timestamptz not null default now(),
  synced_at timestamptz not null default now(),
  reply_text text,
  replied_by uuid references profiles(id) on delete set null,
  replied_at timestamptz,
  topics_read_at timestamptz                 -- quando a IA leu os comentarios (null = pendente)
);
create index if not exists guest_reviews_day_idx on guest_reviews (day desc);
create index if not exists guest_reviews_first_seen_idx on guest_reviews (first_seen_at desc);

create table if not exists guest_review_topics (
  id bigserial primary key,
  review_id text not null references guest_reviews(id) on delete cascade,
  label text not null,
  polarity text not null check (polarity in ('positivo', 'negativo'))
);
create index if not exists guest_review_topics_review_idx on guest_review_topics (review_id);

alter table guest_reviews enable row level security;
alter table guest_review_topics enable row level security;

-- Leitura para admin e gerente; toda escrita passa por Server Actions (client de servico).
drop policy if exists guest_reviews_select on guest_reviews;
create policy guest_reviews_select on guest_reviews for select using (is_admin_or_gerente());
drop policy if exists guest_review_topics_select on guest_review_topics;
create policy guest_review_topics_select on guest_review_topics for select using (is_admin_or_gerente());

-- ===== 095: indicadores =====
-- Indicadores (ADR, RevPAR, NetRevPAR, ocupacao): base mensal vinda da Stays + comissao por canal.
create table if not exists indicator_months (
  month date primary key,                    -- primeiro dia do mes
  rooms int not null,                        -- suites no mes
  blocked_nights int not null default 0,
  maintenance_nights int not null default 0,
  synced_at timestamptz not null default now()
);

create table if not exists indicator_month_channels (
  month date not null references indicator_months(month) on delete cascade,
  channel text not null,                     -- booking, airbnb, expedia, decolar, direta, outros
  paid_nights int not null default 0,
  free_nights int not null default 0,
  revenue numeric(14,2) not null default 0,  -- receita bruta de hospedagem, sem impostos/taxas
  primary key (month, channel)
);

-- Percentual de comissao por canal (informado pelo admin); aplicado na hora de exibir.
create table if not exists channel_commissions (
  channel text primary key,
  percent numeric(5,2) not null default 0 check (percent >= 0 and percent <= 100),
  updated_at timestamptz not null default now()
);
insert into channel_commissions (channel) values ('booking'), ('airbnb'), ('expedia'), ('decolar'), ('direta'), ('outros')
on conflict do nothing;

alter table indicator_months enable row level security;
alter table indicator_month_channels enable row level security;
alter table channel_commissions enable row level security;
drop policy if exists indicator_months_select on indicator_months;
create policy indicator_months_select on indicator_months for select using (is_admin());
drop policy if exists indicator_month_channels_select on indicator_month_channels;
create policy indicator_month_channels_select on indicator_month_channels for select using (is_admin());
drop policy if exists channel_commissions_select on channel_commissions;
create policy channel_commissions_select on channel_commissions for select using (is_admin());
drop policy if exists channel_commissions_update on channel_commissions;
create policy channel_commissions_update on channel_commissions for update using (is_admin()) with check (is_admin());

-- ===== 096: indicadores - comissao real =====
-- Indicadores: comissao real informada pela Stays em cada reserva (R$), repartida entre as diarias.
-- Depois de rodar, use "Atualizar historico completo" na tela Indicadores para preencher os meses antigos.
alter table indicator_month_channels
  add column if not exists commission_actual numeric(14,2) not null default 0,
  add column if not exists revenue_with_commission numeric(14,2) not null default 0;

-- ===== 097: comanda - assinatura do hospede =====
alter table bar_comandas
  add column if not exists signature_png text,
  add column if not exists signed_at timestamptz;

-- Lanca a comanda (mesma regra de submit_comanda) e grava a assinatura na MESMA transacao:
-- ou ficam as duas coisas, ou nenhuma. A hora da assinatura e a do servidor (now()).
create or replace function submit_comanda_signed(
  p_room_id uuid,
  p_items jsonb,
  p_guest_slot room_bill_guest_slot,
  p_signature text
) returns uuid as $$
declare
  v_id uuid;
begin
  if not (is_camareira() or is_admin()) then
    raise exception 'Sem permissão.';
  end if;
  if p_signature is null or p_signature not like 'data:image/png;base64,%' then
    raise exception 'Assinatura inválida.';
  end if;
  if length(p_signature) > 400000 then
    raise exception 'Assinatura grande demais.';
  end if;

  v_id := submit_comanda(p_room_id, p_items, p_guest_slot);

  update bar_comandas set signature_png = p_signature, signed_at = now() where id = v_id;
  return v_id;
end;
$$ language plpgsql security definer set search_path = public;

-- ===== 098: hospede nao quis o servico / troca antecipada =====
alter table daily_room_tasks
  add column if not exists guest_declined boolean not null default false,
  add column if not exists bedlinen_changed boolean not null default false;

-- A camareira dona do servico informa que o hospede nao quis (so arrumacao ou troca). Vira "cancelado".
create or replace function decline_service_by_guest(p_task_id uuid) returns void as $$
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;
  if not exists (
    select 1 from daily_room_tasks
    where id = p_task_id and assigned_to = auth.uid()
      and status in ('pendente', 'em_andamento')
      and task_type in ('arrumacao', 'troca')
  ) then
    raise exception 'not authorized';
  end if;

  update daily_room_tasks
  set status = 'cancelado', guest_declined = true, cancelled_by = auth.uid(), cancelled_at = now()
  where id = p_task_id;
end;
$$ language plpgsql security definer set search_path = public;

-- Na arrumacao: marca/desmarca "houve troca de roupa de cama e banho a pedido do hospede".
create or replace function set_task_bedlinen_changed(p_task_id uuid, p_value boolean) returns void as $$
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;
  if not exists (
    select 1 from daily_room_tasks
    where id = p_task_id and assigned_to = auth.uid()
      and status in ('pendente', 'em_andamento')
      and task_type = 'arrumacao'
  ) then
    raise exception 'not authorized';
  end if;

  update daily_room_tasks set bedlinen_changed = p_value where id = p_task_id;
end;
$$ language plpgsql security definer set search_path = public;

-- ===== 099: nota padrao 10 =====
alter table profiles alter column service_quality_score set default 10;
-- Camareiras que ainda estao na nota 5 (o antigo padrao) passam para 10.
update profiles set service_quality_score = 10 where role = 'camareira' and service_quality_score = 5;

-- ===== 100: nota do mes anterior =====
-- A nota fica em commission_statements.score (uma linha por periodo e camareira); sem linha, vale 10.
create or replace function set_commission_period_score(
  p_period_end date, p_camareira_id uuid, p_camareira_name text, p_score int
) returns void as $$
begin
  if not is_admin_or_gerente() then
    raise exception 'not authorized';
  end if;
  if p_score < 0 or p_score > 10 then
    raise exception 'Nota inválida.';
  end if;
  insert into commission_statements (period_end, camareira_id, camareira_name, score)
  values (p_period_end, p_camareira_id, p_camareira_name, p_score)
  on conflict (period_end, camareira_id) do update set score = excluded.score, generated_at = now();
end;
$$ language plpgsql security definer set search_path = public;

-- ===== 101: comissao pelo mes calendario =====
update commission_statements
set period_end = (date_trunc('month', period_end) + interval '1 month' - interval '1 day')::date
where extract(day from period_end) = 25;

-- ===== 102: registro mensal das comissoes =====
alter table commission_statements
  add column if not exists bar_amount numeric(10,2) not null default 0,
  add column if not exists frozen_at timestamptz;

-- Gerente operacional tambem le as notas e o registro mensal.
drop policy if exists cst_gerente_select on commission_statements;
create policy cst_gerente_select on commission_statements for select using (is_admin_or_gerente());

-- ===== 103: revisao opcional e limpeza adicional pelo admin =====
alter table daily_room_tasks
  add column if not exists review_required boolean not null default false,
  add column if not exists extra_cleaning_locked boolean not null default false;

-- Liberar a suite: vai para revisao so se o admin/gerente habilitou; senao conclui direto.
create or replace function release_daily_room_task(p_task_id uuid, p_notes text) returns void as $$
declare
  v_review boolean;
begin
  if not is_camareira() then
    raise exception 'not authorized';
  end if;
  if not exists (
    select 1 from daily_room_tasks
    where id = p_task_id and assigned_to = auth.uid() and status in ('pendente', 'em_andamento')
  ) then
    raise exception 'Este serviço não está disponível para liberar.';
  end if;
  if exists (select 1 from daily_room_tasks where id = p_task_id and extra_cleaning and second_assigned_to is null) then
    raise exception 'A limpeza adicional precisa da segunda camareira antes de ser liberada.';
  end if;
  if exists (select 1 from daily_room_task_checks where daily_room_task_id = p_task_id and not checked) then
    raise exception 'Marque todos os itens do checklist antes de liberar a suíte.';
  end if;
  select review_required into v_review from daily_room_tasks where id = p_task_id;
  if v_review then
    update daily_room_tasks
    set status = 'aguardando_revisao', finished_at = now(), released_at = now(), notes = nullif(p_notes, '')
    where id = p_task_id;
  else
    update daily_room_tasks
    set status = 'concluido', finished_at = now(), released_at = now(), completed_at = now(), notes = nullif(p_notes, '')
    where id = p_task_id;
  end if;
end;
$$ language plpgsql security definer;

-- Admin/gerente habilita ou dispensa a revisao de um servico (antes de a suite ser liberada).
create or replace function set_task_review_required(p_task_id uuid, p_value boolean) returns void as $$
begin
  if not is_admin_or_gerente() then
    raise exception 'not authorized';
  end if;
  update daily_room_tasks set review_required = p_value
  where id = p_task_id and status in ('pendente', 'em_andamento');
  if not found then
    raise exception 'A revisão só pode ser alterada antes de a suíte ser liberada.';
  end if;
end;
$$ language plpgsql security definer;

-- Admin/gerente inclui ou exclui a limpeza adicional de um servico ainda nao escolhido por camareira.
-- A edicao fica travada (extra_cleaning_locked) e a sincronizacao parcial a respeita.
create or replace function set_task_extra_cleaning(p_task_id uuid, p_value boolean) returns void as $$
declare
  v_room uuid;
begin
  if not is_admin_or_gerente() then
    raise exception 'not authorized';
  end if;
  select room_id into v_room from daily_room_tasks
  where id = p_task_id and status = 'pendente' and assigned_to is null
    and task_type in ('troca', 'preparacao', 'somente_saida');
  if v_room is null then
    raise exception 'A limpeza adicional só pode ser alterada em troca, saída com chegada ou somente saída ainda não escolhida por uma camareira.';
  end if;

  update daily_room_tasks
  set extra_cleaning = p_value, extra_cleaning_locked = true, second_assigned_to = null, second_claimed_at = null
  where id = p_task_id;

  if p_value then
    insert into daily_room_task_checks (daily_room_task_id, checklist_item_id)
    select p_task_id, rci.checklist_item_id
    from room_checklist_items rci
    join checklist_items ci on ci.id = rci.checklist_item_id
    where rci.room_id = v_room and ci.type = 'limpeza_adicional' and ci.active
      and not exists (
        select 1 from daily_room_task_checks c
        where c.daily_room_task_id = p_task_id and c.checklist_item_id = rci.checklist_item_id
      );
  else
    delete from daily_room_task_checks
    where daily_room_task_id = p_task_id
      and checklist_item_id in (select id from checklist_items where type = 'limpeza_adicional');
  end if;
end;
$$ language plpgsql security definer;

-- ---------- MODELO SIMPLIFICADO: cadastro (migration 104) ----------
-- Modelo contabil simplificado (PRD_modelo_simplificado.md), etapa 1:
-- cadastro novo, SO tabelas novas (nada do modelo velho e alterado).

-- Centros de resultado (4 fixos)
create table if not exists result_centers (
  code text primary key check (code in ('hospedagem','bar','cafe','frigobar')),
  name text not null,
  position int not null default 0
);
insert into result_centers (code, name, position) values
  ('hospedagem','Hospedagem',1),('bar','Bar',2),('cafe','Café da manhã',3),('frigobar','Frigobar',4)
on conflict (code) do nothing;

-- Categorias de despesa. rule: como o rateio entre centros e feito.
--  fixo         = percentuais em expense_category_centers
--  alimentos    = ingrediente segue o rateio dele; demais itens 100% cafe
--  bebidas      = bar x frigobar calculado no mes pelas quantidades vendidas
--  nao_alocavel = impostos (fora dos centros)
create table if not exists expense_categories (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  consumption_days int not null default 1 check (consumption_days >= 1),
  rule text not null default 'fixo' check (rule in ('fixo','alimentos','bebidas','nao_alocavel')),
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists expense_categories_name_uq on expense_categories (lower(name));

create table if not exists expense_category_centers (
  category_id uuid not null references expense_categories(id) on delete cascade,
  center_code text not null references result_centers(code),
  pct numeric(6,2) not null check (pct > 0 and pct <= 100),
  primary key (category_id, center_code)
);

-- Ingredientes de produtos de bar (alimentos): rateio bar x cafe.
create table if not exists ingredients (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  bar_pct numeric(6,2) not null default 50 check (bar_pct >= 0 and bar_pct <= 100),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists ingredients_name_uq on ingredients (lower(name));

-- Configuracoes (linha unica)
create table if not exists expense_settings (
  id boolean primary key default true check (id),
  asset_threshold numeric(12,2) not null default 1200,
  asset_min_life_months int not null default 12,
  late_window_days int not null default 30,
  start_date date not null default date '2026-11-01'
);
insert into expense_settings (id) values (true) on conflict (id) do nothing;

-- Compras/despesas (modelo novo). Data da compra = data do pagamento.
create table if not exists purchases (
  id uuid primary key default uuid_generate_v4(),
  date date not null,
  supplier_id uuid references suppliers(id) on delete set null,
  supplier_name text,
  document_number text,
  total_amount numeric(12,2) not null default 0 check (total_amount >= 0),
  payment_method text,
  receipt_storage_path text,
  notes text,
  source text not null default 'manual' check (source in ('manual','whatsapp','recorrente')),
  status text not null default 'registrada' check (status in ('registrada','pendente_aprovacao','cancelada')),
  posted_after_close boolean not null default false,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists purchases_date_idx on purchases (date);

create table if not exists purchase_lines (
  id uuid primary key default uuid_generate_v4(),
  purchase_id uuid not null references purchases(id) on delete cascade,
  category_id uuid references expense_categories(id),
  ingredient_id uuid references ingredients(id) on delete set null,
  fixed_asset_id uuid references fixed_assets(id) on delete set null,
  description text not null,
  quantity numeric(12,3) not null default 1 check (quantity > 0),
  amount numeric(12,2) not null default 0 check (amount >= 0),
  -- true = ativo permanente (nao vai ao resultado)
  is_asset boolean not null default false,
  useful_life_months int check (useful_life_months is null or useful_life_months > 0),
  created_at timestamptz not null default now()
);
create index if not exists purchase_lines_purchase_idx on purchase_lines (purchase_id);

-- Estado da compra conforme o fechamento do mes: ate 30 dias depois do
-- fim do mes entra sozinha (com marca); depois fica pendente de aprovacao.
create or replace function purchases_set_status() returns trigger as $$
declare
  month_end date;
  win int;
begin
  if tg_op = 'INSERT' and new.status = 'registrada' then
    month_end := (date_trunc('month', new.date) + interval '1 month - 1 day')::date;
    select late_window_days into win from expense_settings where id;
    if current_date > month_end then
      new.posted_after_close := true;
      if current_date > month_end + coalesce(win, 30) then
        new.status := 'pendente_aprovacao';
      end if;
    end if;
  end if;
  return new;
end;
$$ language plpgsql;
drop trigger if exists purchases_status_trg on purchases;
create trigger purchases_status_trg before insert on purchases
  for each row execute function purchases_set_status();

-- Itens recorrentes (salarios, honorarios etc.)
create table if not exists recurring_expenses (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  category_id uuid not null references expense_categories(id),
  amount numeric(12,2) not null check (amount >= 0),
  day_of_month int not null default 5 check (day_of_month between 1 and 28),
  active boolean not null default true,
  last_generated_month date,
  created_at timestamptz not null default now()
);

-- RLS: admin e gerente operacional
alter table result_centers enable row level security;
alter table expense_categories enable row level security;
alter table expense_category_centers enable row level security;
alter table ingredients enable row level security;
alter table expense_settings enable row level security;
alter table purchases enable row level security;
alter table purchase_lines enable row level security;
alter table recurring_expenses enable row level security;

do $$
declare t text;
begin
  foreach t in array array['result_centers','expense_categories','expense_category_centers','ingredients',
    'expense_settings','purchases','purchase_lines','recurring_expenses'] loop
    execute format('drop policy if exists %I on %I', t || '_rw', t);
    execute format('create policy %I on %I for all using (is_admin_or_gerente()) with check (is_admin_or_gerente())', t || '_rw', t);
  end loop;
end $$;

-- Categorias iniciais
insert into expense_categories (name, consumption_days, rule, position) values
  ('Alimentos',1,'alimentos',1),
  ('Bebidas quentes',1,'fixo',2),
  ('Demais bebidas',1,'bebidas',3),
  ('Materiais de limpeza',30,'fixo',4),
  ('Amenities',30,'fixo',5),
  ('Materiais de piscina',30,'fixo',6),
  ('Materiais de lavanderia',30,'fixo',7),
  ('Materiais de jardinagem',30,'fixo',8),
  ('Despesas de consumo',1,'fixo',9),
  ('Despesas de pessoal administrativo',1,'fixo',10),
  ('Despesas de marketing',1,'fixo',11),
  ('Materiais de escritório',30,'fixo',12),
  ('Despesas de pessoal operacional',1,'fixo',13),
  ('Despesas de reforma e manutenção',1,'fixo',14),
  ('Impostos',1,'nao_alocavel',15)
on conflict do nothing;

insert into expense_category_centers (category_id, center_code, pct)
select c.id, v.center, v.pct from expense_categories c
join (values
  ('Bebidas quentes','bar',100),
  ('Despesas de consumo','hospedagem',40),
  ('Despesas de consumo','cafe',30),
  ('Despesas de consumo','bar',30)
) as v(name, center, pct) on lower(c.name) = lower(v.name)
on conflict do nothing;

-- Demais categorias de regra fixa: 100% hospedagem
insert into expense_category_centers (category_id, center_code, pct)
select c.id, 'hospedagem', 100 from expense_categories c
where c.rule = 'fixo'
  and not exists (select 1 from expense_category_centers x where x.category_id = c.id)
on conflict do nothing;

-- ---------- MODELO SIMPLIFICADO: resultado mensal (migration 105) ----------
-- Resultado mensal (PRD_modelo_simplificado.md): receitas datadas.

-- 1) Frigobar: cada lançamento (mudança de quantidade) fica datado.
--    O gatilho vale para qualquer caminho que grave o consumo.
create table if not exists minibar_launches (
  id uuid primary key default uuid_generate_v4(),
  bill_id uuid not null references room_bills(id) on delete cascade,
  minibar_item_id uuid not null references minibar_items(id) on delete cascade,
  delta int not null check (delta <> 0),
  unit_price numeric(10,2) not null,
  launched_on date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  created_at timestamptz not null default now()
);
create index if not exists minibar_launches_date_idx on minibar_launches (launched_on);
create index if not exists minibar_launches_bill_idx on minibar_launches (bill_id);

create or replace function log_minibar_launch() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  d int;
begin
  if tg_op = 'INSERT' then
    d := new.quantity;
  else
    d := new.quantity - old.quantity;
  end if;
  if d <> 0 then
    insert into minibar_launches (bill_id, minibar_item_id, delta, unit_price)
    values (new.bill_id, new.minibar_item_id, d, new.price_snapshot);
  end if;
  return new;
end;
$$;

drop trigger if exists room_bill_minibar_items_launch on room_bill_minibar_items;
create trigger room_bill_minibar_items_launch
  after insert or update of quantity on room_bill_minibar_items
  for each row execute function log_minibar_launch();

-- Saldos já existentes entram com a data de hoje (não há data anterior).
insert into minibar_launches (bill_id, minibar_item_id, delta, unit_price)
select bill_id, minibar_item_id, quantity, price_snapshot
from room_bill_minibar_items
where quantity > 0
  and not exists (select 1 from minibar_launches l where l.bill_id = room_bill_minibar_items.bill_id);

-- 2) Receita de bar/frigobar que chegou depois da janela de 30 dias: o admin decide.
create table if not exists revenue_approvals (
  bill_id uuid not null references room_bills(id) on delete cascade,
  month date not null,
  decision text not null check (decision in ('aprovada','cancelada')),
  decided_by uuid references profiles(id) on delete set null,
  decided_at timestamptz not null default now(),
  primary key (bill_id, month)
);

-- 3) Hospedagem (Stays): valores congelados 30 dias após o fim do mês.
create table if not exists lodging_month_freeze (
  month date primary key,
  gross numeric(14,2) not null,
  commission numeric(14,2) not null,
  frozen_at timestamptz not null default now(),
  approved_by uuid references profiles(id) on delete set null
);

alter table minibar_launches enable row level security;
alter table revenue_approvals enable row level security;
alter table lodging_month_freeze enable row level security;

drop policy if exists minibar_launches_select on minibar_launches;
create policy minibar_launches_select on minibar_launches for select using (is_admin_or_gerente());
drop policy if exists revenue_approvals_rw on revenue_approvals;
create policy revenue_approvals_rw on revenue_approvals for all using (is_admin()) with check (is_admin());
drop policy if exists revenue_approvals_select on revenue_approvals;
create policy revenue_approvals_select on revenue_approvals for select using (is_admin_or_gerente());
drop policy if exists lodging_month_freeze_select on lodging_month_freeze;
create policy lodging_month_freeze_select on lodging_month_freeze for select using (is_admin_or_gerente());
drop policy if exists lodging_month_freeze_admin on lodging_month_freeze;
create policy lodging_month_freeze_admin on lodging_month_freeze for all using (is_admin()) with check (is_admin());

-- ---------- MODELO SIMPLIFICADO: caixa de conferencia (migration 106) ----------
-- Caixa de conferencia de compras (PRD_modelo_simplificado.md): notas que
-- chegam do WhatsApp (exportacao da conversa ou, depois, numero oficial)
-- esperam aqui a conferencia do financeiro antes de virar compra.
create table if not exists purchase_inbox (
  id uuid primary key default uuid_generate_v4(),
  source text not null default 'whatsapp_export' check (source in ('whatsapp_export','whatsapp_oficial')),
  -- Impede importar duas vezes a mesma mensagem (exportacoes se sobrepoem).
  dedupe_key text not null unique,
  sender text,
  message_date date not null,
  message_time text,
  note_text text,
  image_storage_path text,
  ai_status text not null default 'pendente' check (ai_status in ('pendente','lida','erro')),
  ai_error text,
  ai_data jsonb,
  status text not null default 'aguardando' check (status in ('aguardando','lancada','descartada')),
  purchase_id uuid references purchases(id) on delete set null,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists purchase_inbox_status_idx on purchase_inbox (status, message_date);

alter table purchase_inbox enable row level security;
drop policy if exists purchase_inbox_rw on purchase_inbox;
create policy purchase_inbox_rw on purchase_inbox for all using (is_admin_or_gerente()) with check (is_admin_or_gerente());

-- ---------- MODELO SIMPLIFICADO: corte do custo no consumo (migration 107) ----------
-- Corte do modelo antigo (PRD_modelo_simplificado.md): o consumo de bar e
-- frigobar deixa de lancar custo, e a conta da suite deixa de lancar receita
-- no livro de partidas dobradas. O resultado mensal agora e calculado direto
-- das compras, comandas, frigobar (datado) e Stays; o livro antigo fica so
-- como historico. Os dois gatilhos continuam existindo, mas nao fazem mais nada.

create or replace function post_inventory_movement_ledger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Modelo simplificado: sem custo no consumo.
  return new;
end;
$$;

create or replace function post_room_bill_ledger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Modelo simplificado: a receita vem das comandas e do frigobar datados.
  return new;
end;
$$;

-- ---------- MODELO SIMPLIFICADO: ficha tecnica do bar (migration 108) ----------
-- Ficha tecnica do bar (modelo simplificado): ingredientes de cada petisco/drink.
-- quantity = quanto do ingrediente entra em UMA unidade vendida (qualquer
-- medida, desde que a mesma para aquele ingrediente em todos os produtos);
-- serve para dividir o custo mensal do ingrediente entre os produtos.
create table if not exists bar_product_ingredients (
  poolbar_item_id uuid not null references poolbar_items(id) on delete cascade,
  ingredient_id uuid not null references ingredients(id) on delete cascade,
  quantity numeric(12,3) not null default 1 check (quantity > 0),
  primary key (poolbar_item_id, ingredient_id)
);

alter table bar_product_ingredients enable row level security;
drop policy if exists bar_product_ingredients_rw on bar_product_ingredients;
create policy bar_product_ingredients_rw on bar_product_ingredients for all
  using (is_admin_or_gerente()) with check (is_admin_or_gerente());
-- Revisao de seguranca do modelo simplificado: o gerente operacional pode LER os
-- cadastros e LANCAR compras, mas so o admin altera cadastros, parametros,
-- aprova/cancela compras pendentes e edita compras ja lancadas.

-- Cadastros e parametros: leitura admin/gerente, escrita so admin.
do $$
declare t text;
begin
  foreach t in array array['result_centers','expense_categories','expense_category_centers','ingredients',
    'expense_settings','recurring_expenses','bar_product_ingredients'] loop
    execute format('drop policy if exists %I on %I', t || '_rw', t);
    execute format('drop policy if exists %I on %I', t || '_select', t);
    execute format('drop policy if exists %I on %I', t || '_admin', t);
    execute format('create policy %I on %I for select using (is_admin_or_gerente())', t || '_select', t);
    execute format('create policy %I on %I for all using (is_admin()) with check (is_admin())', t || '_admin', t);
  end loop;
end $$;

-- Compras: gerente le e INSERE (sempre como "registrada"; o gatilho marca os atrasos),
-- e so apaga a propria compra recem criada (limpeza de uma falha no lancamento).
-- Alterar (inclusive aprovar pendente ou cancelar) e so do admin.
drop policy if exists purchases_rw on purchases;
drop policy if exists purchases_select on purchases;
drop policy if exists purchases_insert on purchases;
drop policy if exists purchases_admin on purchases;
drop policy if exists purchases_gerente_delete_own on purchases;
create policy purchases_select on purchases for select using (is_admin_or_gerente());
create policy purchases_insert on purchases for insert
  with check (is_admin() or (is_admin_or_gerente() and status = 'registrada'));
create policy purchases_admin on purchases for all using (is_admin()) with check (is_admin());
create policy purchases_gerente_delete_own on purchases for delete
  using (is_admin_or_gerente() and created_by = auth.uid() and created_at > now() - interval '10 minutes');

drop policy if exists purchase_lines_rw on purchase_lines;
drop policy if exists purchase_lines_select on purchase_lines;
drop policy if exists purchase_lines_insert on purchase_lines;
drop policy if exists purchase_lines_admin on purchase_lines;
create policy purchase_lines_select on purchase_lines for select using (is_admin_or_gerente());
create policy purchase_lines_insert on purchase_lines for insert with check (is_admin_or_gerente());
create policy purchase_lines_admin on purchase_lines for all using (is_admin()) with check (is_admin());

-- (revisao de seguranca: versao final da migration 109)
-- Revisao de seguranca do modelo simplificado: o gerente operacional pode LER os
-- cadastros e LANCAR compras, mas so o admin altera cadastros, parametros,
-- aprova/cancela compras pendentes e edita compras ja lancadas.

-- Cadastros e parametros: leitura admin/gerente, escrita so admin.
do $$
declare t text;
begin
  foreach t in array array['result_centers','expense_categories','expense_category_centers','ingredients',
    'expense_settings','recurring_expenses','bar_product_ingredients'] loop
    execute format('drop policy if exists %I on %I', t || '_rw', t);
    execute format('drop policy if exists %I on %I', t || '_select', t);
    execute format('drop policy if exists %I on %I', t || '_admin', t);
    execute format('create policy %I on %I for select using (is_admin_or_gerente())', t || '_select', t);
    execute format('create policy %I on %I for all using (is_admin()) with check (is_admin())', t || '_admin', t);
  end loop;
end $$;

-- Compras: gerente le e INSERE (sempre como "registrada"; o gatilho marca os atrasos),
-- e so apaga a propria compra recem criada (limpeza de uma falha no lancamento).
-- Alterar (inclusive aprovar pendente ou cancelar) e so do admin.
drop policy if exists purchases_rw on purchases;
drop policy if exists purchases_select on purchases;
drop policy if exists purchases_insert on purchases;
drop policy if exists purchases_admin on purchases;
drop policy if exists purchases_gerente_delete_own on purchases;
create policy purchases_select on purchases for select using (is_admin_or_gerente());
create policy purchases_insert on purchases for insert
  with check (is_admin() or (is_admin_or_gerente() and status = 'registrada'
    and created_by = auth.uid() and created_at <= now()));
create policy purchases_admin on purchases for all using (is_admin()) with check (is_admin());
create policy purchases_gerente_delete_own on purchases for delete
  using (is_admin_or_gerente() and created_by = auth.uid()
    and created_at > now() - interval '10 minutes' and created_at <= now());

drop policy if exists purchase_lines_rw on purchase_lines;
drop policy if exists purchase_lines_select on purchase_lines;
drop policy if exists purchase_lines_insert on purchase_lines;
drop policy if exists purchase_lines_admin on purchase_lines;
create policy purchase_lines_select on purchase_lines for select using (is_admin_or_gerente());
create policy purchase_lines_insert on purchase_lines for insert with check (
  is_admin() or (
    is_admin_or_gerente() and exists (
      select 1 from purchases p
      where p.id = purchase_lines.purchase_id
        and p.created_by = auth.uid()
        and p.status = 'registrada'
        and p.created_at > now() - interval '10 minutes'
    )
  )
);
create policy purchase_lines_admin on purchase_lines for all using (is_admin()) with check (is_admin());

-- (migration 110: bebidas quentes e divisao do ingrediente)
-- Categorias que aceitam "ingrediente de produto do bar": alimentos, demais bebidas e
-- bebidas quentes (destilados e vinhos, 100% bar, tambem usados em drinks).
alter table expense_categories add column if not exists allows_ingredient boolean not null default false;
update expense_categories set allows_ingredient = true
where rule in ('alimentos','bebidas') or lower(name) = 'bebidas quentes';

-- Como o gasto de um ingrediente de alimento se divide:
--  bar_cafe      = percentual do bar, resto cafe da manha (padrao)
--  bar_frigobar  = bar x frigobar pelas vendas do mes (ex.: cafe expresso)
alter table ingredients add column if not exists split_mode text not null default 'bar_cafe'
  check (split_mode in ('bar_cafe','bar_frigobar'));

-- Parte 90 — Escala dos funcionários de manutenção (5x2, folga de domingo 1 vez por mês).
-- Posições "Funcionário de manutenção N": 2 folgas fixas na semana (segunda a sábado), qual delas fica na semana do
-- domingo de folga e qual domingo do mês é o de folga (1º a 4º). Cada usuário de manutenção ocupa uma posição
-- (escolhida na tela Usuários). Toda gravação é feita pelo servidor (chave de serviço); aqui só a leitura.

create table if not exists maint_positions (
  id uuid primary key default gen_random_uuid(),
  number smallint not null unique check (number between 1 and 99),
  off_a smallint not null check (off_a between 0 and 5),       -- 0 = segunda ... 5 = sábado
  off_b smallint not null check (off_b between 0 and 5),
  off_kept smallint not null,                                   -- folga que continua na semana do domingo de folga
  sunday_ordinal smallint not null unique check (sunday_ordinal between 1 and 4),
  profile_id uuid unique references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (off_a <> off_b),
  check (off_kept = off_a or off_kept = off_b)
);

create table if not exists maint_days (
  position_id uuid not null references maint_positions(id) on delete cascade,
  date date not null,
  kind text not null check (kind in ('trabalho', 'folga', 'folga_domingo')),
  arrival_time time,
  departure_time time,
  locked boolean not null default false,                        -- editado à mão (a atualização parcial preserva)
  updated_at timestamptz not null default now(),
  primary key (position_id, date)
);
create index if not exists maint_days_date_idx on maint_days (date);

-- O que os funcionários de manutenção veem (só muda no botão "Atualizar escala para os funcionários de manutenção").
create table if not exists maint_schedule_publication (
  id smallint primary key check (id = 1),
  weeks jsonb not null,
  published_at timestamptz not null default now(),
  published_by uuid references profiles(id) on delete set null
);

alter table maint_positions enable row level security;
alter table maint_days enable row level security;
alter table maint_schedule_publication enable row level security;

drop policy if exists maint_positions_read on maint_positions;
create policy maint_positions_read on maint_positions for select to authenticated
  using (is_admin_or_gerente() or is_manutencao());
drop policy if exists maint_days_read on maint_days;
create policy maint_days_read on maint_days for select to authenticated
  using (is_admin_or_gerente() or is_manutencao());
drop policy if exists maint_schedule_publication_read on maint_schedule_publication;
create policy maint_schedule_publication_read on maint_schedule_publication for select to authenticated
  using (is_admin_or_gerente() or is_manutencao());

-- Posições iniciais: funcionário 1 folga terça e quarta (na semana do domingo: quarta e domingo; domingo = 3º do mês);
-- funcionário 2 folga quinta e sexta (na semana do domingo: quinta e domingo; domingo = 2º do mês).
insert into maint_positions (number, off_a, off_b, off_kept, sunday_ordinal) values
  (1, 1, 2, 2, 3),
  (2, 3, 4, 3, 2)
on conflict (number) do nothing;

-- ===== 139_contas_recorrentes_competencia.sql =====
-- Parte 92: Contas recorrentes a pagar + regime de competência no resultado.
--
-- 1) Cada linha de despesa ganha o mês de competência (quando vazio, vale a data da compra, como antes),
--    em quantos meses ela se divide (IPTU = 12) e o tratamento no resultado:
--    despesa | distribuicao (abaixo do lucro) | provisao_13 / provisao_ferias (pago contra a provisão,
--    não entra de novo no resultado).
-- 2) "Contas recorrentes a pagar": moldes (payable_templates), contas do mês (payable_bills) e contas
--    de onde sai o dinheiro (payment_accounts). Controle de CAIXA (pagar em dia); o pagamento gera a
--    despesa, que vai ao resultado pela competência.
-- 3) Salários usados na provisão de 13º e férias (payroll_provision_staff).

-- ---------- Moldes e contas a pagar ----------
create table if not exists payment_accounts (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  kind text not null default 'banco' check (kind in ('banco','caixa','cartao')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists payable_templates (
  id uuid primary key default uuid_generate_v4(),
  code text unique,
  name text not null,
  group_code text not null check (group_code in ('consumo','pessoal','administrativas','impostos','distribuicao')),
  category_id uuid references expense_categories(id),
  expected_amount numeric(12,2) not null default 0 check (expected_amount >= 0),
  due_day int not null default 10 check (due_day between 1 and 31),
  -- Conta anual (ex.: IPTU em cota única): só vence neste mês. Vazio = todo mês.
  due_month int check (due_month is null or due_month between 1 and 12),
  competence_rule text not null default 'mes_anterior' check (competence_rule in ('mes_anterior','mesmo_mes','rateio_12')),
  result_kind text not null default 'despesa' check (result_kind in ('despesa','distribuicao','provisao_13','provisao_ferias')),
  -- Primeiro mês de competência em que a previsão aparece no resultado enquanto a conta não for paga.
  forecast_from date not null default '2026-12-01',
  beneficiary_document text,
  pix_key text,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (result_kind = 'distribuicao' or category_id is not null)
);

create table if not exists payable_bills (
  id uuid primary key default uuid_generate_v4(),
  template_id uuid not null references payable_templates(id) on delete cascade,
  competence_month date not null,
  due_date date not null,
  expected_amount numeric(12,2) not null default 0 check (expected_amount >= 0),
  status text not null default 'aberta' check (status in ('aberta','paga','cancelada')),
  paid_on date,
  paid_amount numeric(12,2) check (paid_amount is null or paid_amount >= 0),
  payment_method text check (payment_method is null or payment_method in ('pix','boleto','debito_automatico','transferencia','cartao_credito','dinheiro')),
  payment_account_id uuid references payment_accounts(id) on delete set null,
  receipt_storage_path text,
  barcode text,
  pix_copy_paste text,
  notes text,
  purchase_id uuid references purchases(id) on delete set null,
  paid_by uuid references profiles(id) on delete set null,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique (template_id, competence_month)
);
create index if not exists payable_bills_due_idx on payable_bills (due_date);

create table if not exists payroll_provision_staff (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  salary numeric(12,2) not null default 0 check (salary >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- Competência nas linhas de despesa ----------
alter table purchase_lines add column if not exists competence_date date;
alter table purchase_lines add column if not exists competence_months int not null default 1;
alter table purchase_lines add column if not exists result_kind text not null default 'despesa';
alter table purchase_lines add column if not exists payable_template_id uuid references payable_templates(id) on delete set null;
do $$ begin
  alter table purchase_lines add constraint purchase_lines_competence_months_chk check (competence_months between 1 and 24);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table purchase_lines add constraint purchase_lines_result_kind_chk
    check (result_kind in ('despesa','distribuicao','provisao_13','provisao_ferias'));
exception when duplicate_object then null; end $$;

alter table purchases drop constraint if exists purchases_source_check;
alter table purchases add constraint purchases_source_check check (source in ('manual','whatsapp','recorrente','conta_recorrente'));

-- ---------- RLS: admin e gerente leem; só o admin grava ----------
alter table payment_accounts enable row level security;
alter table payable_templates enable row level security;
alter table payable_bills enable row level security;
alter table payroll_provision_staff enable row level security;

do $$
declare t text;
begin
  foreach t in array array['payment_accounts','payable_templates','payable_bills','payroll_provision_staff'] loop
    execute format('drop policy if exists %I on %I', t || '_select', t);
    execute format('drop policy if exists %I on %I', t || '_admin_write', t);
    execute format('create policy %I on %I for select using (is_admin_or_gerente())', t || '_select', t);
    execute format('create policy %I on %I for all using (is_admin()) with check (is_admin())', t || '_admin_write', t);
  end loop;
end $$;

-- ---------- Cadastro inicial ----------
insert into payment_accounts (name, kind)
select v.name, v.kind from (values ('Banco do Brasil','banco'), ('Caixa da pousada (dinheiro)','caixa')) v(name, kind)
where not exists (select 1 from payment_accounts);

insert into payroll_provision_staff (name, salary)
select v.name, v.salary from (values
  ('Ana Karolina Silva Lima', 1522.80),
  ('Josivete Ribeiro Fernandes', 1516.72),
  ('Viviane Silva do Nascimento', 1516.72),
  ('Neiva Machado Santos', 2500.00),
  ('Raquel', 1441.42),
  ('Geovana', 1441.42),
  ('Paulo José Batista da Silva', 3500.00),
  ('Valdir Ricardo de Lima Silva', 1441.42)
) v(name, salary)
where not exists (select 1 from payroll_provision_staff);

-- Moldes iniciais (a partir dos itens recorrentes e das contas que chegaram pelo WhatsApp).
insert into payable_templates (code, name, group_code, category_id, expected_amount, due_day, competence_rule, result_kind, forecast_from)
select v.code, v.name, v.grp, c.id, v.amount, v.day, v.rule, v.kind, v.ff::date
from (values
  ('luz',          'Neoenergia Cosern – conta de luz',          'consumo',        'Despesas de consumo',               1311.58, 10, 'mes_anterior', 'despesa', '2026-12-01'),
  ('agua',         'Caern – água e esgoto',                     'consumo',        'Despesas de consumo',                 59.11, 16, 'mes_anterior', 'despesa', '2026-12-01'),
  ('alares',       'Alares – internet',                         'consumo',        'Despesas de consumo',                109.99, 10, 'mes_anterior', 'despesa', '2026-12-01'),
  ('starlink',     'Starlink – internet',                       'consumo',        'Despesas de consumo',                  0.00, 10, 'mes_anterior', 'despesa', '2026-12-01'),
  ('sal_ana',      'Ana Karolina Silva Lima – salário',         'pessoal',        'Despesas de pessoal operacional',   1522.80,  1, 'mes_anterior', 'despesa', '2026-12-01'),
  ('sal_josivete', 'Josivete Ribeiro Fernandes – salário',      'pessoal',        'Despesas de pessoal operacional',   1516.72,  1, 'mes_anterior', 'despesa', '2026-12-01'),
  ('sal_viviane',  'Viviane Silva do Nascimento – salário',     'pessoal',        'Despesas de pessoal operacional',   1516.72,  1, 'mes_anterior', 'despesa', '2026-12-01'),
  ('sal_neiva',    'Neiva Machado Santos – salário',            'pessoal',        'Despesas de pessoal operacional',   2500.00,  1, 'mes_anterior', 'despesa', '2026-12-01'),
  ('sal_raquel',   'Raquel – salário',                          'pessoal',        'Despesas de pessoal operacional',   1441.42,  1, 'mes_anterior', 'despesa', '2026-12-01'),
  ('sal_geovana',  'Geovana – salário',                         'pessoal',        'Despesas de pessoal operacional',   1441.42,  1, 'mes_anterior', 'despesa', '2026-12-01'),
  ('sal_valdir',   'Valdir Ricardo de Lima Silva – salário',    'pessoal',        'Despesas de pessoal operacional',   1441.42,  1, 'mes_anterior', 'despesa', '2026-12-01'),
  ('sal_paulo_1',  'Paulo José Batista da Silva – 1ª quinzena', 'pessoal',        'Despesas de pessoal operacional',   1750.00, 15, 'mesmo_mes',    'despesa', '2026-12-01'),
  ('sal_paulo_2',  'Paulo José Batista da Silva – 2ª quinzena', 'pessoal',        'Despesas de pessoal operacional',   1750.00,  1, 'mes_anterior', 'despesa', '2026-12-01'),
  ('prolabore',    'Erika Maria Buna de Campos Mendes – pró-labore', 'pessoal',   'Despesas de pessoal operacional',   1442.69,  1, 'mes_anterior', 'despesa', '2026-12-01'),
  ('fgts',         'FGTS Digital',                              'pessoal',        'Impostos',                           586.13,  1, 'mes_anterior', 'despesa', '2026-12-01'),
  ('inss',         'INSS – DARF',                               'pessoal',        'Impostos',                           856.72,  1, 'mes_anterior', 'despesa', '2026-12-01'),
  ('transp_paulo', 'Transporte – Paulo J B Silva',              'pessoal',        'Despesas de pessoal operacional',    260.00, 10, 'mes_anterior', 'despesa', '2026-12-01'),
  ('coopipa',      'Coopipa – transporte de funcionários',      'pessoal',        'Despesas de pessoal operacional',   1596.00,  7, 'mes_anterior', 'despesa', '2026-12-01'),
  ('cesta',        'Cesta básica dos funcionários',             'pessoal',        'Despesas de pessoal operacional',    560.00, 10, 'mes_anterior', 'despesa', '2026-12-01'),
  ('equacao',      'Equação Finanças – honorários financeiros', 'administrativas','Despesas de pessoal administrativo', 800.00,  1, 'mes_anterior', 'despesa', '2026-12-01'),
  ('perla',        'S Perla Contabilidade – honorários contábeis','administrativas','Despesas de pessoal administrativo',545.00, 1, 'mes_anterior', 'despesa', '2026-12-01'),
  ('stays',        'Stays – gestão de canais de venda',         'administrativas','Despesas de pessoal administrativo',1055.85, 10, 'mes_anterior', 'despesa', '2026-12-01'),
  ('invictos',     'Invictos (K F M dos Santos) – gestão comercial e atendimento','administrativas','Despesas de pessoal administrativo',1500.00, 7, 'mes_anterior', 'despesa', '2026-12-01'),
  ('instagram',    'Instagram (Larissa Albuquerque)',           'administrativas','Despesas de marketing',             1500.00,  2, 'mes_anterior', 'despesa', '2026-12-01'),
  ('simples',      'Simples Nacional – DAS',                    'impostos',       'Impostos',                         17324.07, 20, 'mes_anterior', 'despesa', '2026-11-01'),
  ('iptu',         'IPTU',                                      'impostos',       'Impostos',                             0.00, 10, 'rateio_12',    'despesa', '2026-12-01')
) v(code, name, grp, cat, amount, day, rule, kind, ff)
join expense_categories c on c.name = v.cat
on conflict (code) do nothing;

insert into payable_templates (code, name, group_code, category_id, expected_amount, due_day, competence_rule, result_kind, forecast_from)
values
  ('dist_erika', 'Distribuição de lucros – Erika M B C Mendes', 'distribuicao', null, 18500.00, 10, 'mes_anterior', 'distribuicao', '2026-12-01'),
  ('dist_joao',  'Distribuição de lucros – João Maluf Jr.',      'distribuicao', null,  5000.00, 10, 'mes_anterior', 'distribuicao', '2026-12-01')
on conflict (code) do nothing;

-- IPTU: falta informar o valor e o mês de vencimento (fica desligado até lá).
update payable_templates set active = false, notes = 'Informe o valor e o mês de vencimento e ative.' where code = 'iptu' and expected_amount = 0;

-- Os itens recorrentes antigos deixam de gerar lançamentos automáticos.
update recurring_expenses set active = false where active;

-- ===== 141_compras_insert_so_admin.sql =====
-- Parte 92 (revisão de segurança): criar compras e itens de compra passa a ser só do admin também no banco.
-- Desde 13/11/2026 todo lançamento de compra/despesa já exige admin no servidor; as regras abaixo fecham o
-- caminho direto pelo banco que ainda deixava o gerente inserir (e, com as colunas novas, marcar mês de
-- competência, tratamento ou ligar a uma conta recorrente). Leitura continua admin + gerente.

drop policy if exists purchases_insert on purchases;
drop policy if exists purchases_gerente_delete_own on purchases;
drop policy if exists purchase_lines_insert on purchase_lines;
-- purchases_admin e purchase_lines_admin (for all, só admin) continuam valendo para inserir/alterar/apagar.

-- Contas recorrentes a pagar: ler as tabelas direto pelo banco também passa a ser só do admin (CPF/CNPJ, chave
-- PIX, código de barras, salários). O gerente continua vendo a tela, que lê pelo servidor depois de conferir o
-- papel e sem esses dados.
do $$
declare t text;
begin
  foreach t in array array['payment_accounts', 'payable_templates', 'payable_bills', 'payroll_provision_staff'] loop
    execute format('drop policy if exists %I on %I', t || '_select', t);
    execute format('create policy %I on %I for select using (is_admin())', t || '_select', t);
  end loop;
end $$;

-- Pagamentos de contas recorrentes (salários, distribuição de lucros, 13º, contas fixas) só o admin vê, linha a
-- linha. Fica escondida do gerente a compra que veio da tela de contas recorrentes ou que tem algum item ligado a
-- uma conta recorrente, com tratamento diferente de "despesa" ou com mês de competência marcado. O gerente continua
-- vendo os totais no Resultado mensal (lido pelo servidor).
create or replace function purchase_restricted(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from purchases p where p.id = p_id and p.source = 'conta_recorrente')
      or exists (
        select 1 from purchase_lines l
        where l.purchase_id = p_id
          and (l.payable_template_id is not null or l.result_kind <> 'despesa' or l.competence_date is not null)
      );
$$;
revoke all on function purchase_restricted(uuid) from public, anon;
grant execute on function purchase_restricted(uuid) to authenticated;

drop policy if exists purchases_select on purchases;
create policy purchases_select on purchases for select
  using (is_admin() or (is_admin_or_gerente() and not purchase_restricted(id)));
drop policy if exists purchase_lines_select on purchase_lines;
create policy purchase_lines_select on purchase_lines for select
  using (is_admin() or (is_admin_or_gerente() and not purchase_restricted(purchase_id)));

-- Revisão: também os lançamentos automáticos antigos ("Itens recorrentes", source = 'recorrente', quase todos
-- salários e contas fixas) ficam escondidos do gerente; e a Caixa de conferência (que liga cada nota à compra
-- lançada) passa a ser só do admin também no banco — o gerente já não usa essa tela desde 13/11/2026.
create or replace function purchase_restricted(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from purchases p where p.id = p_id and p.source in ('conta_recorrente', 'recorrente'))
      or exists (
        select 1 from purchase_lines l
        where l.purchase_id = p_id
          and (l.payable_template_id is not null or l.result_kind <> 'despesa' or l.competence_date is not null)
      );
$$;

drop policy if exists purchase_inbox_rw on purchase_inbox;
create policy purchase_inbox_rw on purchase_inbox for all using (is_admin()) with check (is_admin());

-- A lista antiga "Itens recorrentes" (desativada, tem salários) também só o admin lê.
drop policy if exists recurring_expenses_select on recurring_expenses;
create policy recurring_expenses_select on recurring_expenses for select using (is_admin());
