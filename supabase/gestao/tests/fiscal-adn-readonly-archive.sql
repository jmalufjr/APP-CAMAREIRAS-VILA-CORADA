-- Teste SQL da area Gestao. GERADO: nao edite a mao (ver ../README.md, secao "Testes").
-- Origem: supabase/tests/fiscal-adn-readonly-archive.sql do sistema de origem (vila-corada@00ec988), reescrito para o schema gestao.
-- Classe (ii): troca do schema e retirada da linha \ir (o schema ja esta no estado final).
-- Todos os dados sao sinteticos e tudo e desfeito pelo rollback final. As sequences NAO voltam com o rollback:
-- por isso a guarda abaixo recusa banco com dados.
-- Synthetic migration test. Execute only in local Docker; all changes roll back.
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

insert into gestao.properties(id, name)
values ('98000000-0000-4000-8000-000000000001', 'Synthetic fiscal property');

do $$
declare
  property_key uuid := '98000000-0000-4000-8000-000000000001';
  test_payload jsonb := jsonb_build_array(
    jsonb_build_object('nsu','1','access_key','synthetic-note','document_type','NFSE',
      'company_roles',jsonb_build_array('issuer'),
      'generated_at','2026-09-27T12:00:00Z','payload_sha256',repeat('a',64),
      'payload_ciphertext',repeat('b',40),'payload_iv',repeat('c',16),'payload_tag',repeat('d',24)),
    jsonb_build_object('nsu','2','access_key','synthetic-note','document_type','EVENTO',
      'company_roles',jsonb_build_array(),
      'event_type','CANCELAMENTO','generated_at','2026-09-27T12:01:00Z',
      'payload_sha256',repeat('e',64),'payload_ciphertext',repeat('f',40),
      'payload_iv',repeat('g',16),'payload_tag',repeat('h',24)));
begin
  if has_table_privilege('anon', 'gestao.fiscal_adn_entries', 'select')
    or has_table_privilege('authenticated', 'gestao.fiscal_adn_entries', 'select')
    or has_table_privilege('authenticated', 'gestao.fiscal_adn_cursors', 'insert')
    then raise exception 'FISCAL_GRANTS_TOO_BROAD'; end if;
  if not (select relrowsecurity from pg_class where oid='gestao.fiscal_adn_entries'::regclass)
    then raise exception 'FISCAL_RLS_MISSING'; end if;

  perform set_config('request.jwt.claim.role','service_role',true);
  if gestao.ingest_fiscal_adn_batch(property_key,'production',0,test_payload) <> 2
    then raise exception 'FISCAL_CURSOR_NOT_ADVANCED'; end if;
  if (select count(*) from gestao.fiscal_adn_entries where property_id=property_key) <> 2
    or (select count(*) from gestao.fiscal_adn_entries where property_id=property_key and document_type='EVENTO') <> 1
    then raise exception 'FISCAL_ENTRY_MISSING'; end if;
  begin
    perform gestao.ingest_fiscal_adn_batch(property_key,'production',0,test_payload);
    raise exception 'FISCAL_EXPECTED_CONFLICT_MISSING';
  exception when others then
    if sqlerrm not like '%FISCAL_CURSOR_CONFLICT%' then raise; end if;
  end;
  begin
    perform gestao.ingest_fiscal_adn_batch(property_key,'production',2,
      jsonb_build_array(test_payload->1, test_payload->0));
    raise exception 'FISCAL_EXPECTED_ORDER_MISSING';
  exception when others then
    if sqlerrm not like '%FISCAL_NSU_ORDER%' then raise; end if;
  end;
  if gestao.ingest_fiscal_adn_batch(property_key,'production',2,'[]'::jsonb) <> 2
    then raise exception 'FISCAL_EMPTY_POLL_CHANGED_CURSOR'; end if;
end $$;

rollback;
