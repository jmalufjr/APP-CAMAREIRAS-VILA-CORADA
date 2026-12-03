-- Teste SQL da area Gestao: gestao.save_manual_consumption com produtos do cardapio (06-gestao-consumo-produtos.sql).
-- ESCRITO A MAO. Todos os dados sao sinteticos e tudo e desfeito pelo rollback final. Rode SO em banco de ensaio local,
-- com psql -v ON_ERROR_STOP=1, depois de aplicar 01+02, 04 e 06 (ver ../README.md, secao "Testes").
begin;
do $guarda$
begin
  if exists (select 1 from gestao.properties) then
    raise exception 'GESTAO_TESTE_BANCO_COM_DADOS: gestao.properties tem linhas; estes testes so rodam em banco de ensaio sem dados';
  end if;
end
$guarda$;

set local role service_role;
insert into gestao.properties(id, name) values ('90000000-0000-4000-8000-000000000001', 'Pousada Sintetica');

do $teste$
declare
  prop constant uuid := '90000000-0000-4000-8000-000000000001';
  agua constant text := 'minibar:0f0e0d0c-0b0a-4908-8706-050403020100';
  cerveja constant text := 'pool_bar:1f0e0d0c-0b0a-4908-8706-050403020100';
  base jsonb := jsonb_build_object('reservation_external_id', 'res-sintetica', 'reservation_reference', 'QA01',
    'listing_name', 'Suite sintetica', 'description', '2x Agua, 1x Cerveja', 'amount_cents', 2700, 'competence_date', '2026-12-03');
  itens jsonb := jsonb_build_array(
    jsonb_build_object('id', agua, 'category', 'minibar', 'description', 'Agua', 'quantity', 2, 'totalCents', 1200),
    jsonb_build_object('id', cerveja, 'category', 'pool_bar', 'description', 'Cerveja', 'quantity', 1, 'totalCents', 1500));
  pedido uuid := gen_random_uuid();
  cobranca uuid; outra uuid; linha gestao.stay_charges; ruim jsonb; erro text;
begin
  -- 1. lancamento com produtos grava local_items e o total
  cobranca := gestao.save_manual_consumption(prop, null, null, pedido, base || jsonb_build_object('items', itens), 'qa', false);
  select * into linha from gestao.stay_charges where id = cobranca;
  if linha.local_items <> itens or linha.amount_cents <> 2700 or linha.source <> 'manual' then raise exception 'T1 falhou'; end if;
  -- 2. repetir o mesmo pedido devolve a mesma cobranca; com outros produtos, conflito
  if gestao.save_manual_consumption(prop, null, null, pedido, base || jsonb_build_object('items', itens), 'qa', false) <> cobranca then raise exception 'T2a falhou'; end if;
  begin
    perform gestao.save_manual_consumption(prop, null, null, pedido, base || jsonb_build_object('items', jsonb_build_array(
      itens->0, (itens->1) || '{"description": "Outra cerveja"}')), 'qa', false);
    raise exception 'T2b falhou: sem conflito';
  exception when others then if sqlerrm <> 'IDEMPOTENCY_CONFLICT' then raise exception 'T2b falhou: %', sqlerrm; end if; end;
  -- 3. sem items: como antes (codigo antigo continua funcionando), sem produtos
  outra := gestao.save_manual_consumption(prop, null, null, gen_random_uuid(), base, 'qa', false);
  if (select local_items from gestao.stay_charges where id = outra) is not null then raise exception 'T3 falhou'; end if;
  -- 4. itens tortos: recusa com CONSUMPTION_ITEMS_INVALID (nunca erro de conversao)
  foreach ruim in array array[
    jsonb_build_array(itens->0),                                                    -- soma diferente do valor
    jsonb_build_array(itens->0, itens->0),                                          -- id repetido
    jsonb_build_array(itens->0, (itens->1) || '{"category": "minibar"}'),           -- categoria diferente do prefixo
    jsonb_build_array(itens->0, (itens->1) || '{"id": "local:1"}'),                 -- id que nao e produto
    jsonb_build_array(itens->0, (itens->1) || '{"quantity": "abc"}'),               -- quantidade torta
    jsonb_build_array(itens->0, (itens->1) || '{"quantity": 0}'),                   -- quantidade zero
    jsonb_build_array(itens->0, (itens->1) || '{"quantity": 2, "totalCents": 1501}'), -- nao divide pela quantidade
    jsonb_build_array(itens->0, (itens->1) || '{"serviceChargeCents": 150}'),       -- com taxa de servico
    jsonb_build_array(itens->0, (itens->1) || '{"description": " "}'),              -- sem nome
    '[]'::jsonb, '{}'::jsonb]
  loop
    begin
      perform gestao.save_manual_consumption(prop, null, null, gen_random_uuid(), base || jsonb_build_object('items', ruim), 'qa', false);
      raise exception 'T4 falhou: aceitou %', ruim;
    exception when others then if sqlerrm <> 'CONSUMPTION_ITEMS_INVALID' then raise exception 'T4 falhou (%): %', ruim, sqlerrm; end if; end;
  end loop;
  -- 5. edicao troca os produtos; revisao sobe; historico gravado
  perform gestao.save_manual_consumption(prop, cobranca, 0, gen_random_uuid(),
    base || jsonb_build_object('amount_cents', 1500, 'description', '1x Cerveja', 'items', jsonb_build_array(itens->1)), 'qa', false);
  select * into linha from gestao.stay_charges where id = cobranca;
  if linha.revision <> 1 or linha.amount_cents <> 1500 or jsonb_array_length(linha.local_items) <> 1 then raise exception 'T5 falhou'; end if;
  if (select count(*) from gestao.stay_charge_history where charge_id = cobranca) <> 2 then raise exception 'T5 historico falhou'; end if;
  -- 6. exclusao mantem os produtos gravados
  perform gestao.save_manual_consumption(prop, cobranca, 1, gen_random_uuid(),
    base || jsonb_build_object('amount_cents', 1500, 'description', '1x Cerveja'), 'qa', true);
  select * into linha from gestao.stay_charges where id = cobranca;
  if linha.status <> 'cancelled' or jsonb_array_length(linha.local_items) <> 1 then raise exception 'T6 falhou'; end if;
  raise notice 'consumo-produtos: todos os testes passaram';
end
$teste$;

-- 7. anon e authenticated nao executam a funcao
reset role;
do $teste$
begin
  if has_function_privilege('anon', 'gestao.save_manual_consumption(uuid,uuid,integer,uuid,jsonb,text,boolean)', 'EXECUTE')
    or has_function_privilege('authenticated', 'gestao.save_manual_consumption(uuid,uuid,integer,uuid,jsonb,text,boolean)', 'EXECUTE')
    then raise exception 'T7 falhou'; end if;
end
$teste$;
rollback;
