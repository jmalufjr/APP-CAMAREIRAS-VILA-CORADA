-- Índice de carga de trabalho das camareiras (Resumo executivo): contagens de cada dia calculadas a partir das
-- reservas da Stays (serviços nas suítes pela mesma regra do Planejamento Diário e hóspedes no café). O índice em si
-- (pesos) é calculado na tela, a partir destas contagens. Gravado pela sincronização (servidor).
create table if not exists workload_index_daily (
  date date primary key,
  preparacao int not null default 0,        -- saída com chegada
  somente_saida int not null default 0,
  somente_chegada int not null default 0,
  troca int not null default 0,
  arrumacao int not null default 0,
  breakfast_guests int not null default 0,  -- hóspedes que dormiram a noite anterior (tomam café)
  updated_at timestamptz not null default now()
);

alter table workload_index_daily enable row level security;
drop policy if exists workload_index_daily_read on workload_index_daily;
create policy workload_index_daily_read on workload_index_daily for select to authenticated using (is_admin_or_gerente());
