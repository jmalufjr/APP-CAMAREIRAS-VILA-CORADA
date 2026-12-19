-- Cancelar conta (parte 2 de 2; rodar DEPOIS da parte 1, que cria o status 'cancelada').
-- Só o administrador (a senha é conferida no servidor antes de chamar), e só para contas NÃO pagas de hóspedes
-- que já saíram da pousada (check-out antes de hoje; conta avulsa: depois do dia dela).
-- O cancelamento desfaz todos os lançamentos da conta: todas as comandas ficam canceladas e o frigobar é zerado.
-- Motivos: 'nao_consumiu' (erro, hóspede não consumiu: os produtos voltam ao estoque) e 'cortesia' (não voltam).
-- A conta fica com status 'cancelada' (não é paga: sem data nem forma de pagamento); o que havia nela fica
-- guardado em cancellation_snapshot para consulta. Conta cancelada não aceita mais nenhuma mudança.
-- Pode ser rodado mesmo que a versão anterior deste cancelamento já tenha sido rodada.

alter table room_bills add column if not exists cancelled_at timestamptz;
alter table room_bills add column if not exists cancelled_by uuid references profiles(id) on delete set null;
alter table room_bills add column if not exists cancellation_reason text
  check (cancellation_reason in ('nao_consumiu', 'cortesia'));
alter table room_bills add column if not exists cancellation_snapshot jsonb;

create index if not exists room_bills_cancelled_at_idx on room_bills(cancelled_at) where cancelled_at is not null;

create or replace function cancel_room_bill(p_bill_id uuid, p_reason text)
returns void as $$
declare
  b room_bills%rowtype;
  v_recover boolean;
  v_minibar jsonb;
  v_comandas jsonb;
  v_minibar_total numeric;
  v_bar_subtotal numeric;
  v_service numeric;
  c record;
  v_before jsonb;
  m record;
begin
  if not is_admin() then
    raise exception 'not authorized';
  end if;
  if p_reason not in ('nao_consumiu', 'cortesia') then
    raise exception 'Motivo de cancelamento inválido.';
  end if;
  v_recover := (p_reason = 'nao_consumiu');

  select * into b from room_bills where id = p_bill_id for update;
  if not found then
    raise exception 'Conta não encontrada.';
  end if;
  if b.status = 'paga' then
    raise exception 'Conta já paga não pode ser cancelada.';
  end if;
  if b.status = 'cancelada' then
    raise exception 'Esta conta já foi cancelada.';
  end if;
  if b.stay_check_out is not null and b.stay_check_out >= (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'Só é possível cancelar a conta de um hóspede que já saiu da pousada.';
  end if;

  -- Retrato do que havia na conta, para consulta depois.
  select coalesce(jsonb_agg(jsonb_build_object('item', mi.name, 'quantity', x.quantity, 'price', x.price_snapshot) order by mi.name), '[]'::jsonb),
         coalesce(sum(x.quantity * x.price_snapshot), 0)
    into v_minibar, v_minibar_total
  from room_bill_minibar_items x join minibar_items mi on mi.id = x.minibar_item_id
  where x.bill_id = p_bill_id and x.quantity > 0;

  select coalesce(jsonb_agg(q.obj order by q.num), '[]'::jsonb), coalesce(sum(q.total), 0)
    into v_comandas, v_bar_subtotal
  from (
    select coalesce(bc.monthly_number, bc.sequence_number) as num,
           sum(i.quantity * i.price_snapshot) as total,
           jsonb_build_object(
             'number', coalesce(bc.monthly_number, bc.sequence_number),
             'created_at', bc.created_at,
             'items', jsonb_agg(jsonb_build_object('item', pi.name, 'quantity', i.quantity, 'price', i.price_snapshot) order by pi.name),
             'total', sum(i.quantity * i.price_snapshot)
           ) as obj
    from bar_comandas bc
    join bar_comanda_items i on i.comanda_id = bc.id and i.quantity > 0
    join poolbar_items pi on pi.id = i.poolbar_item_id
    where bc.bill_id = p_bill_id and bc.status <> 'cancelada'
    group by bc.id
  ) q;

  v_service := case when b.service_charge_waived then 0 else round(v_bar_subtotal * 0.10, 2) end;

  -- 1) Comandas: todas canceladas (com histórico); estoque devolvido só se o hóspede não consumiu.
  perform set_config('app.consumption_center', 'Bar de piscina', true);
  for c in select id from bar_comandas where bill_id = p_bill_id and status <> 'cancelada' for update
  loop
    select coalesce(jsonb_agg(jsonb_build_object('item', pi.name, 'quantity', i.quantity, 'preco', i.price_snapshot) order by pi.name), '[]'::jsonb)
      into v_before
    from bar_comanda_items i join poolbar_items pi on pi.id = i.poolbar_item_id
    where i.comanda_id = c.id;

    insert into bar_comanda_history (comanda_id, bill_id, action, actor_id, items_before, items_after)
    values (c.id, p_bill_id, 'cancelada', auth.uid(), v_before, '[]'::jsonb);

    update bar_comandas set status = 'cancelada', last_action_by = auth.uid(), last_action_at = now()
    where id = c.id;

    if v_recover then
      insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_room_bill_id, notes)
      select r.inventory_item_id, 'baixa_consumo_hospede',
        sum(bci.quantity * r.portions_count * r.amount_per_portion), p_bill_id,
        'Estorno de estoque — conta cancelada (hóspede não consumiu)'
      from bar_comanda_items bci
      join inventory_item_recipes r on r.poolbar_item_id = bci.poolbar_item_id
      where bci.comanda_id = c.id and bci.quantity > 0
      group by r.inventory_item_id;
    end if;
  end loop;

  -- 2) Frigobar: zerado. Os lançamentos negativos ficam marcados como 'cancelamento' (resultado mensal e
  --    gráficos sabem separar). Estoque devolvido só se o hóspede não consumiu.
  perform set_config('app.consumption_center', 'Frigobar', true);
  perform set_config('app.minibar_source', 'cancelamento', true);
  for m in select minibar_item_id, quantity from room_bill_minibar_items where bill_id = p_bill_id and quantity > 0 for update
  loop
    if v_recover then
      insert into inventory_movements (inventory_item_id, movement_type, quantity, reference_room_bill_id, notes)
      select r.inventory_item_id, 'baixa_consumo_hospede', m.quantity * r.portions_count * r.amount_per_portion, p_bill_id,
        'Estorno de estoque — conta cancelada (hóspede não consumiu)'
      from inventory_item_recipes r
      where r.minibar_item_id = m.minibar_item_id;
    end if;
    update room_bill_minibar_items set quantity = 0, updated_at = now()
    where bill_id = p_bill_id and minibar_item_id = m.minibar_item_id;
  end loop;
  perform set_config('app.minibar_source', '', true);

  -- 3) Conta encerrada como cancelada.
  update room_bills
  set status = 'cancelada',
      payment_method = null,
      cancelled_at = now(),
      cancelled_by = auth.uid(),
      cancellation_reason = p_reason,
      cancellation_snapshot = jsonb_build_object(
        'previous_status', b.status,
        'minibar', v_minibar,
        'comandas', v_comandas,
        'minibar_total', v_minibar_total,
        'bar_subtotal', v_bar_subtotal,
        'service_charge', v_service,
        'grand_total', v_minibar_total + v_bar_subtotal + v_service
      )
  where id = p_bill_id;
end;
$$ language plpgsql security definer set search_path = public;

-- Uma conta cancelada não pode ser "reaberta como paga por engano".
create or replace function resurrect_room_bill(p_bill_id uuid)
returns void as $$
declare
  b room_bills%rowtype;
  v_paid_name text;
  v_actor text;
begin
  if not is_admin() then
    raise exception 'not authorized';
  end if;

  select * into b from room_bills where id = p_bill_id for update;
  if not found then
    raise exception 'Conta não encontrada.';
  end if;
  if b.cancelled_at is not null then
    raise exception 'Conta cancelada não pode ser reaberta.';
  end if;
  if b.status <> 'paga' then
    raise exception 'Só uma conta paga pode ser reaberta desta forma.';
  end if;
  if b.paid_at < timestamptz '2026-11-18 00:00:00-03' then
    raise exception 'Só contas pagas a partir de 18/11/2026 podem ser reabertas desta forma.';
  end if;

  select name into v_paid_name from profiles where id = b.paid_by;
  select name into v_actor from profiles where id = auth.uid();

  begin
    update room_bills
    set status = 'aberta',
        closed_at = null, closed_by = null,
        reopened_at = null, reopened_by = null,
        paid_at = null, paid_by = null, payment_method = null,
        reactivation_log = reactivation_log || jsonb_build_array(jsonb_build_object(
          'paid_at', b.paid_at,
          'paid_by_name', v_paid_name,
          'payment_method', b.payment_method,
          'reopened_at', now(),
          'reopened_by_name', v_actor
        ))
    where id = p_bill_id;
  exception when unique_violation then
    raise exception 'Já existe outra conta não paga para este hóspede nesta suíte; não é possível reabrir esta.';
  end;
end;
$$ language plpgsql security definer;

-- Contas canceladas pela versão anterior (gravadas como 'paga' sem pagamento) passam a 'cancelada'.
update room_bills
set status = 'cancelada', paid_at = null, paid_by = null
where cancelled_at is not null and status = 'paga';

-- Conta cancelada não conta como conta "em uso" de uma reserva.
drop index if exists room_bills_one_open_per_reservation;
create unique index room_bills_one_open_per_reservation
  on room_bills(room_id, stays_reservation_id)
  where status not in ('paga', 'cancelada') and stays_reservation_id is not null;
drop index if exists room_bills_room_open_idx;
create index room_bills_room_open_idx on room_bills(room_id) where status not in ('paga', 'cancelada');

-- Conta paga ou cancelada nunca é recriada para a mesma reserva.
create or replace function ensure_room_bill_for_reservation(
  p_room_id uuid, p_reservation_id text, p_guest_name text, p_check_in date, p_check_out date
) returns room_bills as $$
declare
  v_bill room_bills;
begin
  if not (is_camareira() or is_admin_or_gerente()) then
    raise exception 'not authorized';
  end if;
  if p_reservation_id is null or p_reservation_id = '' then
    raise exception 'Reserva nao informada.';
  end if;

  select * into v_bill from room_bills
  where room_id = p_room_id and stays_reservation_id = p_reservation_id and status not in ('paga', 'cancelada')
  limit 1;
  if v_bill.id is not null then
    return v_bill;
  end if;

  if exists (select 1 from room_bills where room_id = p_room_id and stays_reservation_id = p_reservation_id and status = 'paga') then
    raise exception 'A conta deste hóspede já foi paga; não é possível lançar novo consumo nela.';
  end if;
  if exists (select 1 from room_bills where room_id = p_room_id and stays_reservation_id = p_reservation_id and status = 'cancelada') then
    raise exception 'A conta deste hóspede foi cancelada; não é possível lançar novo consumo nela.';
  end if;

  begin
    insert into room_bills (room_id, status, guest_slot, stays_reservation_id, guest_name_hint, stay_check_in, stay_check_out)
    values (p_room_id, 'aberta', 'unica', p_reservation_id, p_guest_name, p_check_in, p_check_out)
    returning * into v_bill;
  exception when unique_violation then
    select * into v_bill from room_bills
    where room_id = p_room_id and stays_reservation_id = p_reservation_id and status not in ('paga', 'cancelada')
    limit 1;
  end;
  return v_bill;
end;
$$ language plpgsql security definer set search_path = public;

-- Trava: conta cancelada não aceita mais nenhuma mudança (nem nela, nem nas comandas, nem no frigobar),
-- seja qual for a tela ou função que tente mexer.
create or replace function guard_cancelled_room_bill() returns trigger as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'cancelada' then
      raise exception 'Conta cancelada não pode ser apagada.';
    end if;
    return old;
  end if;
  if old.status = 'cancelada' then
    raise exception 'Esta conta foi cancelada e não aceita mais alterações.';
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists room_bills_guard_cancelled on room_bills;
create trigger room_bills_guard_cancelled
  before update or delete on room_bills
  for each row execute function guard_cancelled_room_bill();

create or replace function guard_cancelled_bill_children() returns trigger as $$
declare
  v_bill uuid;
begin
  v_bill := case when tg_op = 'DELETE' then old.bill_id else new.bill_id end;
  if exists (select 1 from room_bills where id = v_bill and status = 'cancelada') then
    raise exception 'Esta conta foi cancelada e não aceita mais lançamentos.';
  end if;
  if tg_op = 'UPDATE' and old.bill_id is distinct from new.bill_id
     and exists (select 1 from room_bills where id = old.bill_id and status = 'cancelada') then
    raise exception 'Esta conta foi cancelada e não aceita mais lançamentos.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$ language plpgsql;

drop trigger if exists bar_comandas_guard_cancelled on bar_comandas;
create trigger bar_comandas_guard_cancelled
  before insert or update or delete on bar_comandas
  for each row execute function guard_cancelled_bill_children();

drop trigger if exists room_bill_minibar_items_guard_cancelled on room_bill_minibar_items;
create trigger room_bill_minibar_items_guard_cancelled
  before insert or update or delete on room_bill_minibar_items
  for each row execute function guard_cancelled_bill_children();
