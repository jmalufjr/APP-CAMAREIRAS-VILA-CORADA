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
