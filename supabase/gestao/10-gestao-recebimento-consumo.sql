-- Recebimento automático do consumo pago à camareira.
--
-- Quando a camareira marca a conta da suíte (bar e frigobar) como paga, a reserva ganha uma entrada no valor
-- da conta, distribuída na cobrança de consumo daquela conta. A entrada não é conciliada: conciliar continua
-- sendo só o casamento com o extrato do banco.
--
-- Chamada pelo sistema (service_role) depois que a cobrança da conta existe. Idempotente: a chave da entrada
-- é a conta + o momento do pagamento; cobrança já quitada (por esta ou por outra entrada) não recebe nada.

create or replace function gestao.record_consumption_bill_payment(
  target_property uuid, target_account uuid, paid_at timestamptz, bill_method text, actor_name text
) returns uuid
language plpgsql security definer
set search_path to 'gestao'
as $$
declare
  charge gestao.stay_charges;
  balance bigint;
  receipt_method text;
  method_label text;
  paid_by_name text;
begin
  if target_property is null or target_account is null or actor_name is null then
    raise exception 'CONSUMPTION_PAYMENT_INVALID';
  end if;
  select * into charge from gestao.stay_charges
    where property_id = target_property and source = 'consumption_api'
      and source_key = 'consumption-account:' || target_account::text and status = 'active';
  if not found then return null; end if;
  balance := charge.amount_cents - charge.distributed_cents;
  if balance <= 0 or charge.collection_mode <> 'direct' then return null; end if;

  -- Quem deu baixa (nome da camareira), para conferência.
  select p.name into paid_by_name from public.room_bills b left join public.profiles p on p.id = b.paid_by
    where b.id = target_account;

  -- A Conta Principal é conta de banco: dinheiro e cartão entram como "outro", com a forma na descrição
  -- (mesma regra da sincronização de pagamentos da Stays).
  receipt_method := case bill_method when 'pix' then 'pix' when 'transferencia_bancaria' then 'bank_transfer' else 'other' end;
  method_label := case bill_method
    when 'pix' then 'PIX' when 'transferencia_bancaria' then 'transferência'
    when 'cartao_credito' then 'cartão de crédito' when 'cartao_debito' then 'cartão de débito'
    when 'dinheiro' then 'dinheiro' else 'forma não registrada' end;

  return gestao.create_reservation_financial_receipt(
    target_property, charge.reservation_external_id,
    md5('consumo-pago-camareira:' || target_account::text || ':' || coalesce(paid_at::text, ''))::uuid,
    jsonb_build_object(
      'effective_date', coalesce((paid_at at time zone 'America/Sao_Paulo')::date, charge.competence_date)::text,
      'amount_cents', balance, 'method', receipt_method, 'financial_account', 'Conta Principal',
      'description', left('Consumo bar/frigobar pago à camareira ' || coalesce(paid_by_name, '(não registrada)')
        || coalesce(' em ' || to_char(paid_at at time zone 'America/Sao_Paulo', 'DD/MM/YYYY "às" HH24:MI'), '')
        || ' · ' || method_label || ' · conta ' || left(target_account::text, 8), 200)),
    jsonb_build_array(jsonb_build_object('charge_id', charge.id, 'amount_cents', balance, 'revision', charge.revision)),
    actor_name);
end $$;

revoke all on function gestao.record_consumption_bill_payment(uuid, uuid, timestamptz, text, text) from public, anon, authenticated;
grant execute on function gestao.record_consumption_bill_payment(uuid, uuid, timestamptz, text, text) to service_role;
