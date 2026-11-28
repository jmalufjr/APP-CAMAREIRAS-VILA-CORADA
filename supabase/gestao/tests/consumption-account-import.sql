-- Teste SQL da area Gestao. GERADO: nao edite a mao (ver ../README.md, secao "Testes").
-- Origem: supabase/tests/consumption-account-import.sql do sistema de origem (vila-corada@00ec988), reescrito para o schema gestao.
-- Classe (ii): troca do schema e retirada das 4 linhas \ir (o schema ja esta no estado final).
-- Todos os dados sao sinteticos e tudo e desfeito pelo rollback final. As sequences NAO voltam com o rollback:
-- por isso a guarda abaixo recusa banco com dados.
-- Local synthetic transaction only; nothing survives the rollback.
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

create function pg_temp.expect_error(command text, expected text) returns void language plpgsql as $$
begin
  begin execute command;
  exception when others then
    if position(expected in sqlerrm) > 0 then return; end if;
    raise;
  end;
  raise exception 'EXPECTED_FAILURE_NOT_RAISED: %', expected;
end $$;

insert into gestao.properties(id,name) values ('96000000-0000-4000-8000-000000000001','Synthetic consumption property');

do $$
declare p uuid := '96000000-0000-4000-8000-000000000001';
  input jsonb := '{"account_id":"synthetic-account","reservation_external_id":"synthetic-reservation","reservation_reference":"SYNTHETIC","listing_name":"Synthetic suite","source_version":1,"source_observed_at":"2026-09-24T12:00:00Z","amount_cents":1000,"competence_date":"2026-09-24","review_reason":"Conta conferida","source_reservation_external_id":"synthetic-reservation","items":[{"id":"item-1","category":"minibar","description":"Produto sintético","quantity":1,"totalCents":1000,"serviceChargeCents":0}]}'::jsonb;
  imported_id uuid;
begin
  imported_id := gestao.import_consumption_account_charge(p,input,'qa');
  if gestao.import_consumption_account_charge(p,input,'qa') <> imported_id then raise exception 'DUPLICATE_CHARGE'; end if;
  if (select count(*) from gestao.stay_charges where property_id=p) <> 1
    or (select count(*) from gestao.stay_charge_history where property_id=p) <> 1 then raise exception 'NON_IDEMPOTENT_IMPORT'; end if;
  perform pg_temp.expect_error(format('select gestao.import_consumption_account_charge(%L,%L,%L)',p,input || '{"amount_cents":1100,"items":[{"id":"item-1","category":"minibar","description":"Produto sintético","quantity":1,"totalCents":1100,"serviceChargeCents":0}]}'::jsonb,'qa'),'CONSUMPTION_VERSION_CONFLICT');
  if gestao.import_consumption_account_charge(p,input || '{"reservation_external_id":"other","reservation_reference":"OTHER","source_version":2}'::jsonb,'qa') <> imported_id then raise exception 'NEW_CHARGE_ON_MOVE'; end if;
  if (select reservation_external_id from gestao.stay_charges where id=imported_id) <> 'other'
    or (select count(*) from gestao.stay_charge_history where charge_id=imported_id) <> 2 then raise exception 'MOVE_NOT_AUDITED'; end if;
  if gestao.import_consumption_account_charge(p,input || '{"source_version":3,"amount_cents":1200,"items":[{"id":"item-1","category":"minibar","description":"Produto sintético","quantity":1,"totalCents":1200,"serviceChargeCents":0}]}'::jsonb,'qa') <> imported_id then raise exception 'NEW_CHARGE_ON_UPDATE'; end if;
  if (select amount_cents from gestao.stay_charges where id=imported_id) <> 1200
    or (select count(*) from gestao.stay_charge_history h where h.charge_id=imported_id) <> 3 then raise exception 'UPDATE_NOT_AUDITED'; end if;
  perform pg_temp.expect_error(format('select gestao.import_consumption_account_charge(%L,%L,%L)',p,input,'qa'),'CONSUMPTION_STALE_VERSION');
  update gestao.stay_charges set distributed_cents=1100 where id=imported_id;
  perform pg_temp.expect_error(format('select gestao.import_consumption_account_charge(%L,%L,%L)',p,input || '{"reservation_external_id":"other","reservation_reference":"OTHER","source_version":4}'::jsonb,'qa'),'CONSUMPTION_MOVE_DISTRIBUTED');
  perform pg_temp.expect_error(format('select gestao.import_consumption_account_charge(%L,%L,%L)',p,input || '{"source_version":4,"amount_cents":1000}'::jsonb,'qa'),'CHARGE_BELOW_DISTRIBUTED');
  if (select amount_cents from gestao.stay_charges where id=imported_id) <> 1200 then raise exception 'FAILED_UPDATE_CHANGED_AMOUNT'; end if;
  if gestao.save_imported_consumption_adjustment(p,imported_id,2,'96000000-0000-4000-8000-000000000009','SYNTHETIC',
    '{"items":[{"id":"item-1","category":"minibar","description":"Produto corrigido","quantity":2,"totalCents":1300}],"competence_date":"2026-09-25","reason":"Ajuste sintético conferido"}'::jsonb,'qa') <> imported_id then raise exception 'ADJUSTMENT_CHANGED_ID'; end if;
  if (select amount_cents from gestao.stay_charges where id=imported_id) <> 1300
    or (select source_amount_cents from gestao.stay_charges where id=imported_id) <> 1200
    or (select count(*) from gestao.stay_charge_history where charge_id=imported_id) <> 4 then raise exception 'ADJUSTMENT_NOT_AUDITED'; end if;
  if gestao.save_imported_consumption_adjustment(p,imported_id,2,'96000000-0000-4000-8000-000000000009','SYNTHETIC',
    '{"items":[{"id":"item-1","category":"minibar","description":"Produto corrigido","quantity":2,"totalCents":1300}],"competence_date":"2026-09-25","reason":"Ajuste sintético conferido"}'::jsonb,'qa') <> imported_id
    or (select count(*) from gestao.stay_charge_history where charge_id=imported_id) <> 4 then raise exception 'ADJUSTMENT_NOT_IDEMPOTENT'; end if;
  if gestao.import_consumption_account_charge(p,input || '{"source_version":4,"amount_cents":1400,"items":[{"id":"item-1","category":"minibar","description":"Produto sintético","quantity":1,"totalCents":1400,"serviceChargeCents":0}]}'::jsonb,'qa') <> imported_id then raise exception 'REIMPORT_CHANGED_ID'; end if;
  if (select amount_cents from gestao.stay_charges where id=imported_id) <> 1300
    or (select source_amount_cents from gestao.stay_charges where id=imported_id) <> 1400
    or (select count(*) from gestao.stay_charge_history where charge_id=imported_id) <> 5 then raise exception 'REIMPORT_LOST_LOCAL_ADJUSTMENT'; end if;
  perform pg_temp.expect_error(format('select gestao.save_imported_consumption_adjustment(%L,%L,%s,%L,%L,%L,%L)',p,imported_id,2,
    '96000000-0000-4000-8000-000000000011','SYNTHETIC',
    '{"items":[{"id":"item-1","category":"minibar","description":"Desatualizado","quantity":1,"totalCents":1500}],"competence_date":"2026-09-25","reason":"Ajuste sintético desatualizado"}'::jsonb,'qa'),
    'CONSUMPTION_ADJUSTMENT_CONFLICT');
  perform pg_temp.expect_error(format('select gestao.save_imported_consumption_adjustment(%L,%L,%s,%L,%L,%L,%L)',p,imported_id,4,
    '96000000-0000-4000-8000-000000000010','SYNTHETIC',
    '{"items":[{"id":"item-1","category":"minibar","description":"Reduzido","quantity":1,"totalCents":1000}],"competence_date":"2026-09-25","reason":"Ajuste sintético insuficiente"}'::jsonb,'qa'),
    'CHARGE_BELOW_DISTRIBUTED');
end $$;

rollback;
