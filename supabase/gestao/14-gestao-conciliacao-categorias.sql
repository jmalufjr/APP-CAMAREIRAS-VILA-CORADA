-- 14-gestao-conciliacao-categorias.sql
-- Area Gestao: CONCILIACAO BANCARIA COM CATEGORIAS, VARIOS CREDITOS PARA UM RECEBIMENTO E DIFERENCA ACEITA.
-- Ate aqui um movimento do extrato so tinha dois estados: casado com entradas do sistema (soma igual ao centavo, um
-- credito para uma ou mais entradas) ou em aberto. Faltava: dizer o que e um movimento que nao e recebimento (resgate de
-- aplicacao, Pix devolvido, tarifa, imposto...), casar varios Pix que pagaram uma unica entrada (sinal + saldo) e aceitar
-- um pagamento que veio com alguns reais de diferenca do valor lancado.
-- ARQUIVO ESCRITO A MAO. Migration ADITIVA e IDEMPOTENTE. Nao altera nem apaga nenhuma linha que ja existe.
--
-- O que faz, sempre e so dentro do schema gestao:
--   * cria gestao.bank_entry_categories (lista de categorias, com o sentido: credit = entrada, debit = saida);
--   * acrescenta em gestao.bank_statement_entries: category_code, category_note, reservation_reference, categorized_by,
--     categorized_at e difference_cents (diferenca aceita na conciliacao; 0 = bateu ao centavo);
--   * troca o indice unico "uma entrada so pode estar em um credito" por um indice comum: a regra passa a ser garantida
--     pelas funcoes (uma entrada so entra em UM grupo de conciliacao, que pode ter varios creditos);
--   * cria gestao.categorize_bank_statement_entry (define ou limpa a categoria de um movimento nao casado) e
--     gestao.match_bank_statement_group (casa N creditos com 1 entrada, ou 1 credito com N entradas, com diferenca
--     aceita opcional);
--   * recria gestao.unmatch_bank_statement_entry para desfazer o grupo inteiro (todos os creditos ligados as mesmas
--     entradas), devolvendo cada entrada ao estado anterior uma unica vez.
-- gestao.match_bank_statement_entry (a antiga) continua igual e valida.
--
-- COMO APLICAR: o arquivo ja abre e fecha a propria transacao. O codigo novo da area precisa deste arquivo.
-- Desfazer (so se nenhuma conciliacao em grupo existir): recriar o indice unico bank_statement_active_receipt_idx,
--   recriar unmatch_bank_statement_entry do arquivo 01, drop das duas funcoes novas, das colunas e da tabela.
begin;
set local client_encoding = 'UTF8';
set local search_path = '';
set local lock_timeout = '10s';
set local gestao.transacao_do_14 = 'aberta';

do $guarda$
begin
  if to_regclass('public.ota_settlement_batches') is not null or to_regclass('public.profiles') is null then
    raise exception 'GESTAO_BANCO_ERRADO (14): este nao e um banco do sistema hospedeiro; nada foi feito';
  end if;
  if coalesce(current_setting('gestao.transacao_do_14', true), '') <> 'aberta' then
    raise exception 'GESTAO_14_FORA_DE_TRANSACAO: aplicar o arquivo inteiro, com o begin e o commit dele; nada foi criado';
  end if;
  if to_regclass('gestao.bank_statement_entries') is null or to_regclass('gestao.bank_statement_matches') is null then
    raise exception 'GESTAO_14_SEM_SCHEMA: o extrato bancario nao esta aplicado neste banco; nada foi feito';
  end if;
  if current_user <> 'postgres' then
    raise exception 'GESTAO_14_PAPEL_ERRADO: a sessao esta como %, e o dono do schema tem de ser postgres; nada foi criado', current_user;
  end if;
end
$guarda$;

-- =====================================================================================================================
-- 1. Categorias
-- =====================================================================================================================
create table if not exists gestao.bank_entry_categories (
  code text not null,
  label text not null,
  direction text not null,
  position integer not null default 0,
  active boolean not null default true,
  constraint bank_entry_categories_pkey primary key (code),
  constraint bank_entry_categories_code_check check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  constraint bank_entry_categories_label_check check (length(label) between 1 and 80),
  constraint bank_entry_categories_direction_check check (direction in ('credit', 'debit'))
);

insert into gestao.bank_entry_categories(code, label, direction, position) values
  ('consumo_hospede',        'Consumo de hóspede (bar, frigobar, extras) sem lançamento', 'credit', 10),
  ('hospedagem_sem_lancamento', 'Hospedagem paga sem entrada lançada',                  'credit', 20),
  ('repasse_ota_anterior',   'Repasse de OTA de período fora do sistema',               'credit', 30),
  ('repasse_ota_pendente',   'Repasse de OTA aguardando o lote',                        'credit', 35),
  ('resgate_aplicacao',      'Resgate de aplicação',                                    'credit', 40),
  ('pix_devolvido',          'Devolução de Pix enviado ou rejeitado',                   'credit', 50),
  ('estorno',                'Estorno de débito ou de compra',                          'credit', 60),
  ('aporte_socios',          'Aporte ou transferência dos sócios',                      'credit', 70),
  ('outra_entrada',          'Outra entrada',                                           'credit', 80),
  ('entrada_a_identificar',  'Entrada a identificar',                                   'credit', 90),
  ('aplicacao',              'Aplicação financeira',                                    'debit', 110),
  ('tarifa_bancaria',        'Tarifa bancária e IOF',                                   'debit', 120),
  ('impostos',               'Impostos e taxas',                                        'debit', 130),
  ('energia',                'Energia',                                                 'debit', 140),
  ('agua',                   'Água',                                                    'debit', 150),
  ('internet_telefone',      'Internet e telefone',                                     'debit', 160),
  ('folha_pagamento',        'Pessoal (salários, diárias, comissões)',                  'debit', 170),
  ('alimentos_bebidas',      'Alimentos e bebidas',                                     'debit', 180),
  ('insumos_limpeza',        'Insumos, limpeza e lavanderia',                           'debit', 190),
  ('manutencao',             'Manutenção e obras',                                      'debit', 200),
  ('combustivel_transporte', 'Combustível e transporte',                                'debit', 210),
  ('marketing_software',     'Marketing, sistemas e assinaturas',                       'debit', 220),
  ('servicos_terceiros',     'Serviços de terceiros (contabilidade, jurídico...)',      'debit', 230),
  ('devolucao_hospede',      'Devolução a hóspede',                                     'debit', 240),
  ('retirada_socios',        'Retirada ou transferência dos sócios',                    'debit', 250),
  ('saque',                  'Saque em dinheiro',                                       'debit', 260),
  ('fornecedor',             'Fornecedor (outros)',                                     'debit', 270),
  ('outra_saida',            'Outra saída',                                             'debit', 280),
  ('saida_a_identificar',    'Saída a identificar',                                     'debit', 290)
on conflict (code) do nothing;

alter table gestao.bank_entry_categories enable row level security;

-- =====================================================================================================================
-- 2. Colunas novas no extrato
-- =====================================================================================================================
alter table gestao.bank_statement_entries
  add column if not exists category_code text,
  add column if not exists category_note text,
  add column if not exists reservation_reference text,
  add column if not exists categorized_by text,
  add column if not exists categorized_at timestamptz,
  add column if not exists difference_cents bigint not null default 0;

do $regras$
begin
  if not exists (select 1 from pg_constraint where conname = 'bank_statement_entries_category_code_fkey') then
    alter table gestao.bank_statement_entries add constraint bank_statement_entries_category_code_fkey
      foreign key (category_code) references gestao.bank_entry_categories(code) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'bank_statement_entries_category_note_check') then
    alter table gestao.bank_statement_entries add constraint bank_statement_entries_category_note_check
      check (category_note is null or length(category_note) between 1 and 300);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'bank_statement_entries_reservation_reference_check') then
    alter table gestao.bank_statement_entries add constraint bank_statement_entries_reservation_reference_check
      check (reservation_reference is null or reservation_reference ~ '^[A-Za-z0-9/ ,.-]{1,80}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'bank_statement_entries_category_state_check') then
    -- Categoria e conciliacao nao convivem; quem categoriza fica registrado.
    alter table gestao.bank_statement_entries add constraint bank_statement_entries_category_state_check
      check ((category_code is null and categorized_by is null and categorized_at is null and category_note is null
              and reservation_reference is null)
          or (category_code is not null and matched_at is null and categorized_by is not null and categorized_at is not null));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'bank_statement_entries_difference_check') then
    alter table gestao.bank_statement_entries add constraint bank_statement_entries_difference_check
      check (difference_cents = 0 or matched_at is not null);
  end if;
end
$regras$;

create index if not exists bank_statement_entries_category_idx
  on gestao.bank_statement_entries (property_id, account_id, category_code) where category_code is not null;

-- Uma entrada pode estar ligada a varios creditos do MESMO grupo. A unicidade por par continua.
drop index if exists gestao.bank_statement_active_receipt_idx;
create index if not exists bank_statement_active_receipt_idx
  on gestao.bank_statement_matches (property_id, receipt_id) where revoked_at is null;

-- =====================================================================================================================
-- 3. Funcoes
-- =====================================================================================================================
create or replace function gestao.categorize_bank_statement_entry(
  target_property uuid, target_account uuid, target_entry uuid, target_category text,
  note_text text, reservation_ref text, actor_name text) returns void
  language plpgsql security definer set search_path to 'gestao' as $$
declare bank_row gestao.bank_statement_entries%rowtype; category_row gestao.bank_entry_categories%rowtype;
  clean_note text := nullif(btrim(coalesce(note_text, '')), ''); clean_ref text := nullif(btrim(coalesce(reservation_ref, '')), '');
begin
  if auth.role() <> 'service_role' then raise exception 'BANK_MATCH_FORBIDDEN'; end if;
  if length(btrim(coalesce(actor_name, ''))) not between 1 and 100 or length(coalesce(clean_note, 'x')) > 300
    or length(coalesce(clean_ref, 'x')) > 80 then raise exception 'BANK_CATEGORY_INVALID'; end if;
  select * into bank_row from gestao.bank_statement_entries where id = target_entry and property_id = target_property
    and account_id = target_account for update;
  if not found or bank_row.matched_at is not null then raise exception 'BANK_ENTRY_UNAVAILABLE'; end if;
  if target_category is null then
    update gestao.bank_statement_entries set category_code = null, category_note = null, reservation_reference = null,
      categorized_by = null, categorized_at = null where id = target_entry;
    return;
  end if;
  select * into category_row from gestao.bank_entry_categories where code = target_category and active;
  if not found or (category_row.direction = 'credit') <> (bank_row.amount_cents > 0) then raise exception 'BANK_CATEGORY_INVALID'; end if;
  update gestao.bank_statement_entries set category_code = target_category, category_note = clean_note,
    reservation_reference = clean_ref, categorized_by = btrim(actor_name), categorized_at = now() where id = target_entry;
end;
$$;

-- N creditos com 1 entrada, ou 1 credito com N entradas. allow_difference = aceita soma diferente (pagou a mais ou a
-- menos), ate 20% do total do banco ou R$ 100,00, o que for maior. Devolve a diferenca (banco - sistema), em centavos.
create or replace function gestao.match_bank_statement_group(
  target_property uuid, target_account uuid, target_entries uuid[], target_receipts uuid[],
  allow_difference boolean, actor_name text) returns bigint
  language plpgsql security definer set search_path to 'gestao' as $$
declare bank_row gestao.bank_statement_entries%rowtype; receipt_row gestao.financial_receipts%rowtype;
  bank_total bigint := 0; receipt_total bigint := 0; n_entries integer; n_receipts integer; found_entries integer := 0;
  found_receipts integer := 0; difference bigint; first_entry uuid; entry_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'BANK_MATCH_FORBIDDEN'; end if;
  n_entries := coalesce(array_length(target_entries, 1), 0); n_receipts := coalesce(array_length(target_receipts, 1), 0);
  if n_entries not between 1 and 20 or n_receipts not between 1 and 50 or (n_entries > 1 and n_receipts > 1)
    or (select count(distinct v) from unnest(target_entries) v) <> n_entries
    or (select count(distinct v) from unnest(target_receipts) v) <> n_receipts
    or length(btrim(coalesce(actor_name, ''))) not between 1 and 100 then raise exception 'BANK_MATCH_INVALID'; end if;
  perform 1 from gestao.financial_accounts where id = target_account and property_id = target_property and kind = 'bank';
  if not found then raise exception 'BANK_ACCOUNT_UNAVAILABLE'; end if;
  for bank_row in select * from gestao.bank_statement_entries where id = any(target_entries)
    and property_id = target_property and account_id = target_account order by id for update loop
    if bank_row.amount_cents <= 0 or bank_row.matched_at is not null then raise exception 'BANK_ENTRY_UNAVAILABLE'; end if;
    bank_total := bank_total + bank_row.amount_cents; found_entries := found_entries + 1;
    if first_entry is null then first_entry := bank_row.id; end if;
  end loop;
  if found_entries <> n_entries then raise exception 'BANK_ENTRY_UNAVAILABLE'; end if;
  perform set_config('app.bank_match_action', 'on', true);
  for receipt_row in select * from gestao.financial_receipts where id = any(target_receipts)
    and property_id = target_property and account_id = target_account order by id for update loop
    if receipt_row.status = 'cancelled' or exists(select 1 from gestao.bank_statement_matches
       where property_id = target_property and receipt_id = receipt_row.id and revoked_at is null) then
      raise exception 'BANK_RECEIPT_UNAVAILABLE'; end if;
    receipt_total := receipt_total + receipt_row.amount_cents; found_receipts := found_receipts + 1;
    foreach entry_id in array target_entries loop
      insert into gestao.bank_statement_matches(property_id, account_id, entry_id, receipt_id, previous_status,
        previous_reconciled_at, previous_reconciliation_note, matched_by)
        values(target_property, target_account, entry_id, receipt_row.id, receipt_row.status,
          receipt_row.reconciled_at, receipt_row.reconciliation_note, btrim(actor_name));
    end loop;
    update gestao.financial_receipts set status = 'reconciled', reconciled_at = coalesce(reconciled_at, now()),
      reconciliation_note = 'Conciliado com extrato bancário', last_modified_by = btrim(actor_name),
      last_modified_reason = 'Conciliação com extrato bancário', updated_at = now() where id = receipt_row.id;
  end loop;
  if found_receipts <> n_receipts then raise exception 'BANK_RECEIPT_UNAVAILABLE'; end if;
  difference := bank_total - receipt_total;
  if difference <> 0 and (not coalesce(allow_difference, false)
    or abs(difference) > greatest(10000, (bank_total * 20) / 100)) then raise exception 'BANK_MATCH_AMOUNT_MISMATCH'; end if;
  update gestao.bank_statement_entries set matched_at = now(), matched_by = btrim(actor_name), category_code = null,
    category_note = null, reservation_reference = null, categorized_by = null, categorized_at = null,
    difference_cents = case when id = first_entry then difference else 0 end
    where id = any(target_entries);
  perform set_config('app.bank_match_action', 'off', true);
  return difference;
end;
$$;

-- Desfaz o grupo inteiro: todos os creditos ligados as mesmas entradas do credito informado.
create or replace function gestao.unmatch_bank_statement_entry(
  target_property uuid, target_account uuid, target_entry uuid, actor_name text) returns void
  language plpgsql security definer set search_path to 'gestao' as $$
declare bank_row gestao.bank_statement_entries%rowtype; linked record; group_receipts uuid[]; group_entries uuid[];
begin
  if auth.role() <> 'service_role' then raise exception 'BANK_MATCH_FORBIDDEN'; end if;
  if length(btrim(coalesce(actor_name, ''))) not between 1 and 100 then raise exception 'BANK_MATCH_INVALID'; end if;
  select * into bank_row from gestao.bank_statement_entries where id = target_entry and property_id = target_property
    and account_id = target_account for update;
  if not found or bank_row.matched_at is null then raise exception 'BANK_ENTRY_UNAVAILABLE'; end if;
  select array_agg(distinct receipt_id) into group_receipts from gestao.bank_statement_matches
    where property_id = target_property and account_id = target_account and entry_id = target_entry and revoked_at is null;
  select array_agg(distinct entry_id) into group_entries from gestao.bank_statement_matches
    where property_id = target_property and account_id = target_account and receipt_id = any(coalesce(group_receipts, '{}'))
      and revoked_at is null;
  group_entries := coalesce(group_entries, array[target_entry]);
  perform 1 from gestao.bank_statement_entries where id = any(group_entries) order by id for update;
  perform set_config('app.bank_match_action', 'on', true);
  for linked in select distinct on (m.receipt_id) m.receipt_id, m.previous_status, m.previous_reconciled_at,
      m.previous_reconciliation_note, r.status as current_status
    from gestao.bank_statement_matches m
    join gestao.financial_receipts r on r.id = m.receipt_id and r.property_id = m.property_id
    where m.property_id = target_property and m.account_id = target_account and m.entry_id = any(group_entries)
      and m.revoked_at is null
    order by m.receipt_id, m.matched_at, m.id loop
    perform 1 from gestao.financial_receipts where id = linked.receipt_id for update;
    if linked.current_status <> 'reconciled' then raise exception 'BANK_RECEIPT_CHANGED'; end if;
    update gestao.financial_receipts set status = linked.previous_status, reconciled_at = linked.previous_reconciled_at,
      reconciliation_note = linked.previous_reconciliation_note,
      reopened_at = case when linked.previous_status <> 'reconciled' then now() else reopened_at end,
      reopened_by = case when linked.previous_status <> 'reconciled' then btrim(actor_name) else reopened_by end,
      last_modified_by = btrim(actor_name), last_modified_reason = 'Conciliação bancária desfeita', updated_at = now()
      where id = linked.receipt_id;
  end loop;
  update gestao.bank_statement_matches set revoked_at = now(), revoked_by = btrim(actor_name)
    where property_id = target_property and account_id = target_account and entry_id = any(group_entries) and revoked_at is null;
  update gestao.bank_statement_entries set matched_at = null, matched_by = null, difference_cents = 0
    where id = any(group_entries);
  perform set_config('app.bank_match_action', 'off', true);
end;
$$;

-- =====================================================================================================================
-- 4. Permissoes
-- =====================================================================================================================
revoke all on table gestao.bank_entry_categories from public, anon, authenticated, service_role;
revoke all on function gestao.categorize_bank_statement_entry(uuid, uuid, uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function gestao.match_bank_statement_group(uuid, uuid, uuid[], uuid[], boolean, text) from public, anon, authenticated;
revoke all on function gestao.unmatch_bank_statement_entry(uuid, uuid, uuid, text) from public, anon, authenticated;
grant select on table gestao.bank_entry_categories to service_role;
grant execute on function gestao.categorize_bank_statement_entry(uuid, uuid, uuid, text, text, text, text) to service_role;
grant execute on function gestao.match_bank_statement_group(uuid, uuid, uuid[], uuid[], boolean, text) to service_role;
grant execute on function gestao.unmatch_bank_statement_entry(uuid, uuid, uuid, text) to service_role;

commit;
