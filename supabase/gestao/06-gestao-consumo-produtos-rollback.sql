-- 06-gestao-consumo-produtos-rollback.sql
-- Area Gestao: DESFAZ o 06-gestao-consumo-produtos.sql. Volta o corpo de gestao.save_manual_consumption ao do
-- 01-gestao-estrutura.sql (sem produtos). Nao apaga dado: cobrancas que ja gravaram produtos (local_items) ficam com
-- eles; so as gravacoes novas deixam de gravar. ARQUIVO ESCRITO A MAO.
begin;
do $guarda$
begin
  if current_user <> 'postgres' then raise exception 'GESTAO_06_PAPEL: rode como postgres (dono do schema gestao)'; end if;
end
$guarda$;

CREATE OR REPLACE FUNCTION "gestao"."save_manual_consumption"("target_property" "uuid", "target_charge" "uuid", "expected_revision" integer, "request_key" "uuid", "snapshot" "jsonb", "actor_name" "text", "cancel_charge" boolean DEFAULT false) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare item gestao.stay_charges; prior jsonb; target_id uuid;
begin
  if actor_name is null or length(actor_name) not between 1 and 160 or request_key is null then raise exception 'INVALID_CHARGE'; end if;
  if target_charge is null then
    if cancel_charge then raise exception 'INVALID_CHARGE'; end if;
    perform pg_advisory_xact_lock(hashtextextended(target_property::text || ':manual:' || request_key::text, 0));
    select * into item from gestao.stay_charges where property_id = target_property and source = 'manual' and source_key = request_key::text;
    if found then
      if item.reservation_external_id <> snapshot->>'reservation_external_id' or item.amount_cents <> (snapshot->>'amount_cents')::bigint
        or item.description <> snapshot->>'description' or item.competence_date <> (snapshot->>'competence_date')::date then
        raise exception 'IDEMPOTENCY_CONFLICT';
      end if;
      return item.id;
    end if;
    insert into gestao.stay_charges(property_id, reservation_external_id, reservation_reference, listing_name,
      kind, source, source_key, source_observed_at, description, collection_mode, amount_cents, competence_date)
    values (target_property, snapshot->>'reservation_external_id', snapshot->>'reservation_reference', snapshot->>'listing_name',
      'consumption', 'manual', request_key::text, now(), snapshot->>'description', 'direct',
      (snapshot->>'amount_cents')::bigint, (snapshot->>'competence_date')::date) returning id into target_id;
  else
    select * into item from gestao.stay_charges where property_id = target_property and id = target_charge
      and source = 'manual' and kind = 'consumption' and reservation_external_id = snapshot->>'reservation_external_id' for update;
    if not found or item.status <> 'active' then raise exception 'CHARGE_NOT_FOUND'; end if;
    if expected_revision is null or item.revision <> expected_revision then raise exception 'DISTRIBUTION_CONFLICT'; end if;
    if (cancel_charge and item.distributed_cents > 0) or item.distributed_cents > (snapshot->>'amount_cents')::bigint then
      raise exception 'CHARGE_BELOW_DISTRIBUTED';
    end if;
    prior := to_jsonb(item); target_id := item.id;
    update gestao.stay_charges set description = snapshot->>'description', amount_cents = (snapshot->>'amount_cents')::bigint,
      competence_date = (snapshot->>'competence_date')::date, status = case when cancel_charge then 'cancelled' else 'active' end,
      revision = revision + 1, updated_at = now() where id = target_id;
  end if;
  insert into gestao.stay_charge_history(property_id, charge_id, before_state, after_state, actor)
    select target_property, target_id, prior, to_jsonb(c), actor_name from gestao.stay_charges c where id = target_id;
  return target_id;
end $$;

REVOKE ALL ON FUNCTION "gestao"."save_manual_consumption"("target_property" "uuid", "target_charge" "uuid", "expected_revision" integer, "request_key" "uuid", "snapshot" "jsonb", "actor_name" "text", "cancel_charge" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "gestao"."save_manual_consumption"("target_property" "uuid", "target_charge" "uuid", "expected_revision" integer, "request_key" "uuid", "snapshot" "jsonb", "actor_name" "text", "cancel_charge" boolean) TO "service_role";
commit;
