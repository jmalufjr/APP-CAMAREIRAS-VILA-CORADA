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
