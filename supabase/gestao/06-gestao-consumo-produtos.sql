-- 06-gestao-consumo-produtos.sql
-- Area Gestao: consumo lancado a mao na reserva passa a gravar OS PRODUTOS escolhidos do cardapio (frigobar e bar da
-- piscina), para que a cobranca possa sair na nota de consumo (NFC-e). ARQUIVO ESCRITO A MAO (nao sai do gerador).
--
-- O que faz, sempre e so dentro do schema gestao:
--   1. troca o corpo de gestao.save_manual_consumption (mesma assinatura, dono, security definer e search_path):
--      - snapshot->'items' (opcional): lista de produtos {id "minibar:<uuid>" | "pool_bar:<uuid>", category,
--        description, quantity, totalCents}; quando vem, e conferida (ids unicos, categoria igual ao prefixo do id,
--        quantidade inteira >= 1, total >= 1 que divide certo pela quantidade, soma igual a amount_cents) e gravada em
--        stay_charges.local_items; sem 'items', a cobranca fica sem produtos, exatamente como antes (o codigo antigo
--        continua funcionando com o banco novo);
--      - a conferencia de repeticao do mesmo pedido (idempotencia) passa a comparar tambem os produtos;
--      - editar ou excluir uma cobranca com nota de consumo viva (enviando, sem resposta ou emitida) para com
--        CONSUMPTION_NOTE_LIVE: a nota ja saiu com os itens de antes;
--   2. repete o revoke/grant da funcao (so service_role executa);
--   3. confere o resultado e desfaz tudo se algo nao bater.
-- Depois do 06, a linha 11 do 04-gestao-notas-fiscais-verificacao.sql (md5 dos corpos das funcoes) deixa de bater DE
--   PROPOSITO: o corpo desta funcao mudou. A conferencia do 06 e o 06-gestao-consumo-produtos-verificacao.sql.
-- Aplicar o conteudo do git (fim de linha LF), como os outros arquivos desta pasta.
-- O que NAO faz: nao cria nem altera tabela, coluna, constraint, indice ou gatilho; nao altera nem apaga linha
--   nenhuma; nao toca em public, auth nem storage.
-- Desfazer: 06-gestao-consumo-produtos-rollback.sql (volta o corpo anterior da funcao).
-- Conferir depois: 06-gestao-consumo-produtos-verificacao.sql (somente leitura).
begin;

do $guarda$
begin
  if current_user <> 'postgres' then raise exception 'GESTAO_06_PAPEL: rode como postgres (dono do schema gestao)'; end if;
  if to_regprocedure('gestao.save_manual_consumption(uuid,uuid,integer,uuid,jsonb,text,boolean)') is null then
    raise exception 'GESTAO_06_SEM_FUNCAO: gestao.save_manual_consumption nao existe com a assinatura esperada';
  end if;
  if to_regclass('gestao.nfce_documents') is null then
    raise exception 'GESTAO_06_SEM_04: aplique antes o 04-gestao-notas-fiscais.sql';
  end if;
end
$guarda$;

CREATE OR REPLACE FUNCTION "gestao"."save_manual_consumption"("target_property" "uuid", "target_charge" "uuid", "expected_revision" integer, "request_key" "uuid", "snapshot" "jsonb", "actor_name" "text", "cancel_charge" boolean DEFAULT false) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'gestao'
    AS $$
declare item gestao.stay_charges; prior jsonb; target_id uuid; desired jsonb;
begin
  if actor_name is null or length(actor_name) not between 1 and 160 or request_key is null then raise exception 'INVALID_CHARGE'; end if;
  desired := snapshot->'items';
  if desired is not null and jsonb_typeof(desired) = 'null' then desired := null; end if;
  if desired is not null then
    if jsonb_typeof(desired) <> 'array' or jsonb_array_length(desired) not between 1 and 200 then raise exception 'CONSUMPTION_ITEMS_INVALID'; end if;
    if exists(select 1 from jsonb_array_elements(desired) p where jsonb_typeof(p) <> 'object'
      or coalesce(p->>'id', '') !~ '^(minibar|pool_bar):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or split_part(p->>'id', ':', 1) <> coalesce(p->>'category', '')
      or length(btrim(coalesce(p->>'description', ''))) not between 1 and 200
      or coalesce(p->>'quantity', '') !~ '^[0-9]{1,6}$' or coalesce(p->>'quantity', '') ~ '^0+$'
      or coalesce(p->>'totalCents', '') !~ '^[0-9]{1,15}$' or coalesce(p->>'totalCents', '') ~ '^0+$'
      -- so converte depois de conferir o formato (o Postgres nao garante a ordem de um "or")
      or case when coalesce(p->>'quantity', '') ~ '^[0-9]{1,6}$' and coalesce(p->>'quantity', '') !~ '^0+$'
                and coalesce(p->>'totalCents', '') ~ '^[0-9]{1,15}$'
              then (p->>'totalCents')::bigint % (p->>'quantity')::integer <> 0 else true end
      or p ? 'serviceChargeCents') then raise exception 'CONSUMPTION_ITEMS_INVALID'; end if;
    if (select count(*) from jsonb_array_elements(desired)) <> (select count(distinct p->>'id') from jsonb_array_elements(desired) p)
      or (select sum((p->>'totalCents')::numeric) from jsonb_array_elements(desired) p) <> (snapshot->>'amount_cents')::numeric then
      raise exception 'CONSUMPTION_ITEMS_INVALID'; end if;
  end if;
  if target_charge is null then
    if cancel_charge then raise exception 'INVALID_CHARGE'; end if;
    perform pg_advisory_xact_lock(hashtextextended(target_property::text || ':manual:' || request_key::text, 0));
    select * into item from gestao.stay_charges where property_id = target_property and source = 'manual' and source_key = request_key::text;
    if found then
      if item.reservation_external_id <> snapshot->>'reservation_external_id' or item.amount_cents <> (snapshot->>'amount_cents')::bigint
        or item.description <> snapshot->>'description' or item.competence_date <> (snapshot->>'competence_date')::date
        or item.local_items is distinct from desired then
        raise exception 'IDEMPOTENCY_CONFLICT';
      end if;
      return item.id;
    end if;
    insert into gestao.stay_charges(property_id, reservation_external_id, reservation_reference, listing_name,
      kind, source, source_key, source_observed_at, description, collection_mode, amount_cents, competence_date, local_items)
    values (target_property, snapshot->>'reservation_external_id', snapshot->>'reservation_reference', snapshot->>'listing_name',
      'consumption', 'manual', request_key::text, now(), snapshot->>'description', 'direct',
      (snapshot->>'amount_cents')::bigint, (snapshot->>'competence_date')::date, desired) returning id into target_id;
  else
    select * into item from gestao.stay_charges where property_id = target_property and id = target_charge
      and source = 'manual' and kind = 'consumption' and reservation_external_id = snapshot->>'reservation_external_id' for update;
    if not found or item.status <> 'active' then raise exception 'CHARGE_NOT_FOUND'; end if;
    if expected_revision is null or item.revision <> expected_revision then raise exception 'DISTRIBUTION_CONFLICT'; end if;
    if (cancel_charge and item.distributed_cents > 0) or item.distributed_cents > (snapshot->>'amount_cents')::bigint then
      raise exception 'CHARGE_BELOW_DISTRIBUTED';
    end if;
    if exists(select 1 from gestao.nfce_documents d where d.property_id = target_property and d.account_id = item.id
      and d.status in ('submitting', 'unknown', 'issued')) then raise exception 'CONSUMPTION_NOTE_LIVE'; end if;
    prior := to_jsonb(item); target_id := item.id;
    update gestao.stay_charges set description = snapshot->>'description', amount_cents = (snapshot->>'amount_cents')::bigint,
      competence_date = (snapshot->>'competence_date')::date, status = case when cancel_charge then 'cancelled' else 'active' end,
      local_items = case when cancel_charge then item.local_items else desired end,
      revision = revision + 1, updated_at = now() where id = target_id;
  end if;
  insert into gestao.stay_charge_history(property_id, charge_id, before_state, after_state, actor)
    select target_property, target_id, prior, to_jsonb(c), actor_name from gestao.stay_charges c where id = target_id;
  return target_id;
end $$;

REVOKE ALL ON FUNCTION "gestao"."save_manual_consumption"("target_property" "uuid", "target_charge" "uuid", "expected_revision" integer, "request_key" "uuid", "snapshot" "jsonb", "actor_name" "text", "cancel_charge" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "gestao"."save_manual_consumption"("target_property" "uuid", "target_charge" "uuid", "expected_revision" integer, "request_key" "uuid", "snapshot" "jsonb", "actor_name" "text", "cancel_charge" boolean) TO "service_role";

do $confere$
declare p oid := to_regprocedure('gestao.save_manual_consumption(uuid,uuid,integer,uuid,jsonb,text,boolean)');
  quem text;
begin
  if p is null or not (select prosecdef from pg_proc where oid = p)
    or (select pg_get_userbyid(proowner) from pg_proc where oid = p) <> 'postgres'
    or (select proconfig from pg_proc where oid = p) <> array['search_path=gestao']
    or position('CONSUMPTION_NOTE_LIVE' in (select prosrc from pg_proc where oid = p)) = 0 then
    raise exception 'GESTAO_06_CONFERE: funcao nao ficou como esperado';
  end if;
  select string_agg(r, ',' order by r collate "C") into quem from (
    select case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee)::text end as r
    from pg_proc, aclexplode(proacl) x where pg_proc.oid = p and x.privilege_type = 'EXECUTE') q;
  if quem is distinct from 'postgres,service_role' then
    raise exception 'GESTAO_06_CONFERE: EXECUTE inesperado (%)', quem;
  end if;
end
$confere$;

commit;
