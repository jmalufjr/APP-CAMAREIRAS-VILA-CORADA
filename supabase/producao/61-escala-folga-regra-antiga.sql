-- Escala de Trabalho: folga fixa semanal da regra antiga (6x1, até 15/12/2026). Na semana em que o grupo dela folga no
-- domingo, a camareira folga também no domingo. A Geovana entra na escala como efetiva em 30/11/2026.
alter table work_staff add column if not exists legacy_off smallint check (legacy_off between 0 and 6);

update work_staff set legacy_off = 0 where name = 'Josivete';
update work_staff set legacy_off = 1 where name = 'Viviane';
update work_staff set legacy_off = 2 where name = 'Regiane';
update work_staff set legacy_off = 3 where name = 'Neiva';
update work_staff set legacy_off = 4 where name = 'Karolina';
update work_staff set legacy_off = 5, start_date = '2026-11-30' where name = 'Geovana';
