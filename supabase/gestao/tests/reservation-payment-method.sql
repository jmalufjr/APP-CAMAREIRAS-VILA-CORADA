-- Teste SQL da area Gestao. GERADO: nao edite a mao (ver ../README.md, secao "Testes").
-- Origem: supabase/tests/reservation-payment-method.sql do sistema de origem (vila-corada@00ec988), reescrito para o schema gestao.
-- Classe (ii): troca do schema e retirada da linha \ir (o schema ja esta no estado final).
-- Todos os dados sao sinteticos e tudo e desfeito pelo rollback final. As sequences NAO voltam com o rollback:
-- por isso a guarda abaixo recusa banco com dados.
-- Isolated local database only. Migration, synthetic rows and DDL all roll back.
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

-- LIKE copies constraints but not foreign keys or audit triggers.
-- No business records are inserted or changed in gestao tables.
create temporary table payment_method_probe
  (like gestao.reservation_receivables including all);
insert into payment_method_probe (
  property_id, reservation_external_id, reservation_reference,
  listing_external_id, listing_name, channel, nature, gross_cents,
  commission_cents, net_expected_cents, competence_date, source,
  source_key, commission_source
) values (
  '90000000-0000-4000-8000-000000000001', 'synthetic-reservation', 'QA-ONLY',
  'synthetic-listing', 'Synthetic', 'direct', 'direct_charge', 10000,
  0, 10000, '2026-09-23', 'manual', 'payment-method-test', 'not_applicable'
);
do $$
declare method text;
begin
  if exists(select 1 from payment_method_probe where payment_method is not null) then
    raise exception 'UNKNOWN_METHOD_INVENTED';
  end if;
  foreach method in array array['pix','cash','bank_transfer','credit_card','debit_card','payment_link','ota','other'] loop
    update payment_method_probe set payment_method=method;
    if not exists(select 1 from payment_method_probe where payment_method=method) then
      raise exception 'METHOD_NOT_PERSISTED';
    end if;
  end loop;
  begin
    update payment_method_probe set payment_method='invalid';
    raise exception 'INVALID_METHOD_ACCEPTED';
  exception when check_violation then null;
  end;
  if not (select relrowsecurity from pg_class where oid='gestao.reservation_receivables'::regclass) then
    raise exception 'RLS_DISABLED';
  end if;
end;
$$;
rollback;
