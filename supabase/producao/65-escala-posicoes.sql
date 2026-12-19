-- Escala de Trabalho por posições (19/12/2026).
-- Cada camareira ocupa uma posição ligada ao dia da folga fixa: "camareira da segunda" ... "camareira do sábado"
-- (slot_day 0..5) e, a partir da 7ª camareira, "segunda camareira da segunda" etc. (slot_rank 2), com as mesmas folgas
-- e o mesmo grupo de domingo da 1ª daquele dia. A posição é escolhida na tela Usuários (profile_id).
-- As folgas e o grupo de domingo passam a ser definidos pela posição:
--   segunda: seg + qua (grupo B)   terça: ter + qua (A)   quarta: qua + qui (A)
--   quinta: qui + ter (B)          sexta: sex + qui (B)   sábado: sáb + ter (A)
-- Também cria a "escala publicada": o que as camareiras veem só muda quando o admin/gerente aperta "Atualizar escala".

alter table work_staff add column if not exists profile_id uuid references profiles(id) on delete set null;
alter table work_staff add column if not exists slot_day smallint check (slot_day between 0 and 5);
alter table work_staff add column if not exists slot_rank smallint check (slot_rank in (1, 2));
create index if not exists work_staff_profile_idx on work_staff (profile_id);

-- Camareiras atuais: posição = dia da folga fixa; ligação ao usuário pelo nome.
update work_staff
   set slot_day = off_kept, slot_rank = 1
 where end_date is null and slot_day is null and off_kept between 0 and 5;

update work_staff ws
   set profile_id = p.id
  from profiles p
 where ws.profile_id is null
   and p.role = 'camareira'
   and lower(trim(p.name)) = lower(trim(ws.name));

-- Folgas e grupo de domingo pela posição (o passado já gravado na escala não muda).
update work_staff
   set off_kept = slot_day,
       off_other = (array[2, 2, 3, 1, 3, 1])[slot_day + 1],
       sunday_group = (array['B', 'A', 'A', 'B', 'B', 'A'])[slot_day + 1],
       position = slot_day * 2 + slot_rank
 where slot_day is not null;

-- Uma camareira por posição (entre as que não têm data de saída).
create unique index if not exists work_staff_open_slot_uidx on work_staff (slot_day, slot_rank) where end_date is null and slot_day is not null;

-- Escala publicada (linha única): semanas e tipos de serviço como as camareiras veem.
create table if not exists work_schedule_publication (
  id smallint primary key default 1 check (id = 1),
  weeks jsonb not null,
  services jsonb not null,
  published_at timestamptz not null default now(),
  published_by uuid references profiles(id) on delete set null
);
alter table work_schedule_publication enable row level security;
drop policy if exists work_schedule_publication_read on work_schedule_publication;
create policy work_schedule_publication_read on work_schedule_publication for select to authenticated using (true);

-- Conferência: cada posição deve aparecer com o nome do usuário (usuario não pode ficar vazio).
select ws.name as camareira_escala, ws.slot_day, ws.slot_rank, p.name as usuario
  from work_staff ws left join profiles p on p.id = ws.profile_id
 where ws.end_date is null
 order by ws.slot_day, ws.slot_rank;
