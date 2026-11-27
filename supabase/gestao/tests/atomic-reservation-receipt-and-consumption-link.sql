-- Teste SQL da area Gestao. GERADO: nao edite a mao (ver ../README.md, secao "Testes").
-- Origem: supabase/tests/atomic-reservation-receipt-and-consumption-link.sql do sistema de origem (vila-corada@00ec988), reescrito para o schema gestao.
-- Classe (i): so a troca do schema.
-- Todos os dados sao sinteticos e tudo e desfeito pelo rollback final. As sequences NAO voltam com o rollback:
-- por isso a guarda abaixo recusa banco com dados.
-- Run against an isolated, fully migrated test database. All records are synthetic.
begin;
-- Guarda: recusa rodar se gestao.properties tiver linhas (banco com dados). Ela NAO distingue banco de ensaio de
-- producao ou homologacao com o schema gestao recem-criado e vazio: rode SO em banco de ensaio local, com
-- psql -v ON_ERROR_STOP=1 (ver ../README.md, secao "Testes").
do $guarda$
begin
  if exists (select 1 from gestao.properties) then
    raise exception 'GESTAO_TESTE_BANCO_COM_DADOS: gestao.properties tem linhas; estes testes so rodam em banco de ensaio sem dados';
  end if;
end
$guarda$;
insert into gestao.properties(id, name) values ('98000000-0000-4000-8000-000000000001', 'Synthetic receipt and link');
do $$
declare
  p uuid := '98000000-0000-4000-8000-000000000001';
  snapshot jsonb := '{"reservation_external_id":"synthetic-link","reservation_reference":"QA-LINK","listing_name":"Synthetic room","kind":"lodging","source":"stays","source_key":"reservation:synthetic-link","source_observed_at":"2026-10-04T12:00:00Z","source_version":"synthetic-v1","price_source_key":"synthetic-price","description":"Synthetic stay","collection_mode":"direct","amount_cents":10000,"lodging_cents":8000,"extras_cents":2000,"competence_date":"2026-10-04"}';
  original_items jsonb := '[{"id":"synthetic-lodging","kind":"lodging","source":"stays","description":"Synthetic stay","amountCents":8000,"competenceDate":"2026-10-04"},{"id":"synthetic-extra","kind":"extra","source":"stays","description":"Synthetic extra","amountCents":2000,"competenceDate":"2026-10-04"}]';
  manual jsonb := '{"reservation_external_id":"synthetic-link","reservation_reference":"QA-LINK","listing_name":"Synthetic room","description":"Synthetic consumption","amount_cents":2000,"competence_date":"2026-10-04"}';
  imported_id uuid; receipt_id uuid; request_key uuid := gen_random_uuid();
begin
  perform gestao.save_financial_account(p,null,0,gen_random_uuid(),
    '{"name":"Synthetic bank","kind":"bank","bank_code":"001","bank_name":"Synthetic bank","agency":"0001","account_number":"123","account_digit":"0","account_type":"checking","holder_name":"Synthetic holder","holder_document":"12345678901","pix_key":null,"opening_date":"2026-10-01","opening_balance_cents":0,"active":true}',
    'qa','Synthetic account');
  perform gestao.save_reservation_price_book(p,snapshot,0,gen_random_uuid(),original_items,'qa','Synthetic source composition','{}');
  insert into gestao.stay_charges(property_id,reservation_external_id,reservation_reference,listing_name,kind,source,source_key,
    source_version,source_observed_at,description,collection_mode,amount_cents,competence_date,source_amount_cents,source_items)
    values(p,'synthetic-link','QA-LINK','Synthetic room','consumption','consumption_api','account:synthetic-link',
      'synthetic-v1','2026-10-04T12:00:00Z','Synthetic imported account','direct',2000,'2026-10-04',2000,
      '[{"id":"synthetic-item","category":"minibar","description":"Synthetic item","quantity":1,"totalCents":2000}]') returning id into imported_id;
  begin
    perform gestao.reclassify_reservation_line_v2(p,snapshot,1,gen_random_uuid(),original_items-1,null,null,
      null,null,'synthetic-extra',manual,'extra_to_consumption','qa','Synthetic classification','{}');
    raise exception 'DUPLICATE_GUARD_MISSING';
  exception when others then
    if sqlerrm <> 'CONSUMPTION_DUPLICATE_REVIEW' then raise; end if;
  end;
  if gestao.reclassify_reservation_line_v2(p,snapshot,1,request_key,original_items-1,null,null,
    imported_id,0,'synthetic-extra',manual,'extra_to_consumption','qa','Synthetic classification','{}') <> 2
    then raise exception 'LINK_REVISION_WRONG'; end if;
  if gestao.reclassify_reservation_line_v2(p,snapshot,1,request_key,original_items-1,null,null,
    imported_id,0,'synthetic-extra',manual,'extra_to_consumption','qa','Synthetic classification','{}') <> 2
    then raise exception 'LINK_RETRY_FAILED'; end if;
  if (select count(*) from gestao.reservation_extra_consumption_links where property_id=p and imported_charge_id=imported_id) <> 1
    or (select count(*) from gestao.stay_charges where property_id=p and source='manual') <> 0
    or (select total_cents from gestao.reservation_price_books where property_id=p and reservation_external_id='synthetic-link') <> 8000
    then raise exception 'LINK_CREATED_DUPLICATE'; end if;

  request_key := gen_random_uuid();
  receipt_id := gestao.create_reservation_financial_receipt(p,'synthetic-link',request_key,
    '{"effective_date":"2026-10-04","amount_cents":2000,"method":"pix","financial_account":"Synthetic bank","description":"Synthetic receipt"}',
    jsonb_build_array(jsonb_build_object('charge_id',imported_id,'amount_cents',2000,'revision',0)),'qa');
  if gestao.create_reservation_financial_receipt(p,'synthetic-link',request_key,
    '{"effective_date":"2026-10-04","amount_cents":2000,"method":"pix","financial_account":"Synthetic bank","description":"Synthetic receipt"}',
    jsonb_build_array(jsonb_build_object('charge_id',imported_id,'amount_cents',2000,'revision',0)),'qa') <> receipt_id
    then raise exception 'RECEIPT_RETRY_FAILED'; end if;
  if (select status from gestao.financial_receipts where id=receipt_id) <> 'unmatched'
    or (select distributed_cents from gestao.financial_receipts where id=receipt_id) <> 2000
    or (select distributed_cents from gestao.stay_charges where id=imported_id) <> 2000
    or (select balance_cents from gestao.financial_account_balances(p) where account_id=(select id from gestao.financial_accounts where property_id=p)) <> 2000
    then raise exception 'RECEIPT_NOT_ATOMIC'; end if;
  begin
    perform gestao.create_reservation_financial_receipt(p,'synthetic-link',gen_random_uuid(),
      '{"effective_date":"2026-10-04","amount_cents":2000,"method":"pix","financial_account":"Synthetic bank","description":"Synthetic receipt"}',
      jsonb_build_array(jsonb_build_object('charge_id',imported_id,'amount_cents',2000,'revision',0)),'qa');
    raise exception 'OVERPAY_GUARD_MISSING';
  exception when others then
    if sqlerrm <> 'RESERVATION_DIRECT_BALANCE_INSUFFICIENT' then raise; end if;
  end;
  if (select count(*) from gestao.financial_receipts where property_id=p) <> 1 then raise exception 'ORPHAN_RECEIPT'; end if;
end $$;
rollback;
