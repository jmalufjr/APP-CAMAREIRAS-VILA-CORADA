-- Teste SQL da area Gestao. GERADO: nao edite a mao (ver ../README.md, secao "Testes").
-- Origem: supabase/tests/reservation-invoices.sql do sistema de origem (vila-corada@00ec988), reescrito para o schema gestao.
-- Classe (ii): troca do schema e begin/rollback em volta (a origem nao abria transacao; o comentario que pedia isso saiu) e a propriedade sintetica que o teste procura pelo nome.
-- Todos os dados sao sinteticos e tudo e desfeito pelo rollback final. As sequences NAO voltam com o rollback:
-- por isso a guarda abaixo recusa banco com dados.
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
insert into gestao.properties(name) values ('Vila Corada');
do $$
declare p uuid; record_id uuid; affected integer; old_dps bigint;
begin
  select id into p from gestao.properties where name='Vila Corada';
  if p is null then raise exception 'TEST_PROPERTY_MISSING'; end if;
  if has_table_privilege('authenticated','gestao.reservation_invoices','SELECT')
    or has_table_privilege('anon','gestao.reservation_invoices','INSERT')
    or has_table_privilege('authenticated','gestao.reservation_invoice_events','SELECT')
    or not (select relrowsecurity from pg_class where oid='gestao.reservation_invoices'::regclass)
    or not (select relrowsecurity from pg_class where oid='gestao.reservation_invoice_events'::regclass) then
    raise exception 'FISCAL_RLS_FAILED'; end if;
  insert into gestao.reservation_invoices(property_id,reservation_external_id,status,amount_cents,snapshot_hash,sealed_payload,actor)
    values(p,'synthetic-invoice-test','draft',12345,'synthetic-hash','synthetic-encrypted','synthetic-actor') returning id into record_id;
  begin
    insert into gestao.reservation_invoices(property_id,reservation_external_id,status,amount_cents,snapshot_hash,sealed_payload,actor)
      values(p,'synthetic-invoice-test','draft',12345,'synthetic-hash','synthetic-encrypted','synthetic-actor');
    raise exception 'DUPLICATE_ACCEPTED';
  exception when unique_violation then null; end;
  update gestao.reservation_invoices set status='submitting',revision=2 where id=record_id and property_id=p and revision=1;
  update gestao.reservation_invoices set status='submitting',revision=2 where id=record_id and property_id=p and revision=1;
  get diagnostics affected = row_count;
  if affected<>0 then raise exception 'DOUBLE_CLAIM_ACCEPTED'; end if;
  begin
    update gestao.reservation_invoices set status='draft',revision=3 where id=record_id;
    raise exception 'REPOST_ACCEPTED';
  exception when others then if sqlerrm<>'INVOICE_TRANSITION_INVALID' then raise; end if; end;
  begin
    update gestao.reservation_invoices set status='unknown',revision=3,amount_cents=99999 where id=record_id;
    raise exception 'SUBMITTED_AMOUNT_CHANGED';
  exception when others then if sqlerrm<>'INVOICE_SUBMITTED_IMMUTABLE' then raise; end if; end;
  update gestao.reservation_invoices set status='unknown',revision=3 where id=record_id;
  update gestao.reservation_invoices set status='issued',revision=4,number='123' where id=record_id;
  begin
    update gestao.reservation_invoices set status='draft',revision=5,number=null where id=record_id;
    raise exception 'ISSUED_MUTATION_ACCEPTED';
  exception when others then if sqlerrm<>'INVOICE_IMMUTABLE' then raise; end if; end;
  if (select count(*) from gestao.reservation_invoice_events where invoice_id=record_id)<>4 then raise exception 'AUDIT_INCOMPLETE'; end if;
  select dps_number into old_dps from gestao.reservation_invoices where id=record_id;
  update gestao.reservation_invoices set status='cancelled',revision=5 where id=record_id;
  update gestao.reservation_invoices set status='draft',revision=6,number=null where id=record_id;
  if (select dps_number from gestao.reservation_invoices where id=record_id)=old_dps then raise exception 'CANCELLED_DPS_REUSED'; end if;
  if (select count(*) from gestao.reservation_invoice_events where invoice_id=record_id and number='123')<>2 then raise exception 'CANCELLATION_HISTORY_LOST'; end if;
end $$;
rollback;
