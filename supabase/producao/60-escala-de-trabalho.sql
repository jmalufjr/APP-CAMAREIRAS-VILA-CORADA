-- Escala de Trabalho das camareiras (PRD_EscaladeTrabalho.md).
-- Toda gravação passa pelo servidor (chave de serviço, depois de conferir o papel admin/gerente);
-- qualquer usuário logado pode ler (a camareira vê a escala).

-- Tipos de serviço, em ordem de preferência (position 1 = mais importante).
create table if not exists work_service_types (
  id uuid primary key default uuid_generate_v4(),
  position int not null,
  name text not null,
  description text,
  arrival_time time not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Camareiras da escala e as folgas fixas (0 = segunda ... 5 = sábado, 6 = domingo).
-- off_kept: folga que continua na semana em que ela folga no domingo; off_other: folga trocada pelo domingo nessa semana.
-- sunday_group: A ou B (folga quinzenal no domingo); nulo quando uma das folgas fixas já é o domingo.
create table if not exists work_staff (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  off_kept smallint not null check (off_kept between 0 and 6),
  off_other smallint not null check (off_other between 0 and 6),
  sunday_group text check (sunday_group in ('A', 'B')),
  start_date date not null default current_date,
  end_date date,
  position int not null default 0,
  created_at timestamptz not null default now(),
  check (off_kept <> off_other)
);

-- Semanas da escala (segunda a domingo; exceções: 07/12 a 15/12/2026 e 16/12 a 20/12/2026).
create table if not exists work_weeks (
  id uuid primary key default uuid_generate_v4(),
  start_date date not null unique,
  end_date date not null,
  regime text not null check (regime in ('antigo', '5x2')),
  created_at timestamptz not null default now()
);

-- Serviço de cada camareira na semana (o que conta para o rodízio). locked = escolhido à mão pelo admin/gerente.
create table if not exists work_week_assignments (
  id uuid primary key default uuid_generate_v4(),
  week_id uuid not null references work_weeks(id) on delete cascade,
  staff_id uuid not null references work_staff(id) on delete cascade,
  service_type_id uuid not null references work_service_types(id),
  arrival_time time,
  departure_time time,
  locked boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (week_id, staff_id)
);

-- Escala dia a dia (regime 5x2): trabalho (com o serviço do dia, que pode ser substituição) ou folga.
create table if not exists work_days (
  id uuid primary key default uuid_generate_v4(),
  date date not null,
  staff_id uuid not null references work_staff(id) on delete cascade,
  week_id uuid not null references work_weeks(id) on delete cascade,
  kind text not null check (kind in ('trabalho', 'folga_fixa', 'folga_domingo')),
  service_type_id uuid references work_service_types(id),
  substitute boolean not null default false,
  arrival_time time,
  departure_time time,
  locked boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (date, staff_id)
);
create index if not exists work_days_date_idx on work_days (date);

alter table work_service_types enable row level security;
alter table work_staff enable row level security;
alter table work_weeks enable row level security;
alter table work_week_assignments enable row level security;
alter table work_days enable row level security;

drop policy if exists work_service_types_read on work_service_types;
create policy work_service_types_read on work_service_types for select to authenticated using (true);
drop policy if exists work_staff_read on work_staff;
create policy work_staff_read on work_staff for select to authenticated using (true);
drop policy if exists work_weeks_read on work_weeks;
create policy work_weeks_read on work_weeks for select to authenticated using (true);
drop policy if exists work_week_assignments_read on work_week_assignments;
create policy work_week_assignments_read on work_week_assignments for select to authenticated using (true);
drop policy if exists work_days_read on work_days;
create policy work_days_read on work_days for select to authenticated using (true);

-- ---------------------------------------------------------------- dados iniciais (só se ainda não existirem)
do $$
declare
  s_suites uuid; s_cozinha uuid; s_ajuda uuid; s_lav uuid; s_geral uuid;
  st_jos uuid; st_viv uuid; st_reg uuid; st_nei uuid; st_kar uuid; st_geo uuid;
  w uuid;
begin
  if exists (select 1 from work_service_types) then
    return;
  end if;

  insert into work_service_types (position, name, description, arrival_time) values
    (1, 'Suítes', 'Serviços nas suítes.', '08:30') returning id into s_suites;
  insert into work_service_types (position, name, description, arrival_time) values
    (2, 'Cozinha', 'Cozinha, café da manhã e bar da piscina.', '06:30') returning id into s_cozinha;
  insert into work_service_types (position, name, description, arrival_time) values
    (3, 'Ajuda na cozinha', 'Ajuda na cozinha, no café da manhã e no bar da piscina todos os dias; na lavanderia aos domingos e segundas-feiras.', '06:30') returning id into s_ajuda;
  insert into work_service_types (position, name, description, arrival_time) values
    (4, 'Lavanderia', 'Lavanderia.', '07:30') returning id into s_lav;
  insert into work_service_types (position, name, description, arrival_time) values
    (5, 'Ajuda geral', 'Ajuda geral; o gerente decide no dia para onde ela vai.', '07:30') returning id into s_geral;

  -- Folgas da Opção B (aprovada em 29/11/2026): 5 camareiras na segunda, sexta e sábado; 4 na terça, quarta e quinta;
  -- 3 no domingo. Grupo A folga nos domingos 15/11, 29/11, 13/12...; grupo B em 22/11, 06/12, 20/12...
  insert into work_staff (name, off_kept, off_other, sunday_group, start_date, position) values
    ('Josivete', 0, 1, 'B', '2026-11-01', 1) returning id into st_jos;
  insert into work_staff (name, off_kept, off_other, sunday_group, start_date, position) values
    ('Viviane', 1, 2, 'A', '2026-11-01', 2) returning id into st_viv;
  insert into work_staff (name, off_kept, off_other, sunday_group, start_date, position) values
    ('Regiane', 2, 3, 'A', '2026-11-01', 3) returning id into st_reg;
  insert into work_staff (name, off_kept, off_other, sunday_group, start_date, position) values
    ('Neiva', 3, 2, 'B', '2026-11-01', 4) returning id into st_nei;
  insert into work_staff (name, off_kept, off_other, sunday_group, start_date, position) values
    ('Karolina', 4, 3, 'B', '2026-11-01', 5) returning id into st_kar;
  insert into work_staff (name, off_kept, off_other, sunday_group, start_date, position) values
    ('Geovana', 5, 1, 'A', '2026-11-01', 6) returning id into st_geo;

  -- Escala pela regra antiga (6x1), até 15/12/2026.
  insert into work_weeks (start_date, end_date, regime) values ('2026-11-09', '2026-11-15', 'antigo') returning id into w;
  insert into work_week_assignments (week_id, staff_id, service_type_id, locked) values
    (w, st_nei, s_suites, true), (w, st_reg, s_cozinha, true), (w, st_viv, s_ajuda, true),
    (w, st_jos, s_lav, true), (w, st_kar, s_geral, true);

  insert into work_weeks (start_date, end_date, regime) values ('2026-11-16', '2026-11-22', 'antigo') returning id into w;
  insert into work_week_assignments (week_id, staff_id, service_type_id, locked) values
    (w, st_reg, s_suites, true), (w, st_viv, s_cozinha, true), (w, st_nei, s_ajuda, true),
    (w, st_kar, s_lav, true), (w, st_jos, s_geral, true);

  insert into work_weeks (start_date, end_date, regime) values ('2026-11-23', '2026-11-29', 'antigo') returning id into w;
  insert into work_week_assignments (week_id, staff_id, service_type_id, locked) values
    (w, st_kar, s_suites, true), (w, st_nei, s_cozinha, true), (w, st_jos, s_ajuda, true),
    (w, st_viv, s_lav, true), (w, st_reg, s_geral, true);

  insert into work_weeks (start_date, end_date, regime) values ('2026-11-30', '2026-12-06', 'antigo') returning id into w;
  insert into work_week_assignments (week_id, staff_id, service_type_id, arrival_time, departure_time, locked) values
    (w, st_jos, s_suites, '09:00', '17:20', true), (w, st_kar, s_cozinha, '07:00', '15:20', true),
    (w, st_reg, s_ajuda, '07:00', '15:20', true), (w, st_nei, s_lav, '08:00', '16:20', true),
    (w, st_viv, s_geral, '08:00', '16:20', true), (w, st_geo, s_geral, '08:00', '16:20', true);

  insert into work_weeks (start_date, end_date, regime) values ('2026-12-07', '2026-12-15', 'antigo') returning id into w;
  insert into work_week_assignments (week_id, staff_id, service_type_id, arrival_time, departure_time, locked) values
    (w, st_viv, s_suites, '09:00', '17:20', true), (w, st_jos, s_cozinha, '07:00', '15:20', true),
    (w, st_kar, s_ajuda, '07:00', '15:20', true), (w, st_reg, s_lav, '08:00', '16:20', true),
    (w, st_nei, s_geral, '08:00', '16:20', true), (w, st_geo, s_geral, '08:00', '16:20', true);
end $$;
