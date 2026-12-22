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
