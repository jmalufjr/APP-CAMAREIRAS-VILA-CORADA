-- Teste SQL da area Gestao: cadastro de clientes (07-gestao-clientes.sql).
-- ESCRITO A MAO. Todos os dados sao sinteticos (CPFs inventados) e tudo e desfeito pelo rollback final. Rode SO em
-- banco de ensaio local, com psql -v ON_ERROR_STOP=1, depois de aplicar 01+02, 04 e 07 (ver ../README.md).
begin;
do $guarda$
begin
  if exists (select 1 from gestao.properties) then
    raise exception 'GESTAO_TESTE_BANCO_COM_DADOS: gestao.properties tem linhas; estes testes so rodam em banco de ensaio sem dados';
  end if;
end
$guarda$;

insert into gestao.properties(id, name) values ('90000000-0000-4000-8000-000000000001', 'Pousada Sintetica');
-- uma nota de hospedagem emitida (sintetica, conteudo cifrado de mentira) da reserva res-sint-1
insert into gestao.reservation_invoices(id, property_id, reservation_external_id, dps_number, status, amount_cents,
    snapshot_hash, sealed_payload, number, actor)
  values ('90000000-0000-4000-8000-0000000000a1', '90000000-0000-4000-8000-000000000001', 'res-sint-1', 1, 'issued', 10000,
    'hash-sintetico', 'conteudo-sintetico', '1', 'qa');
set local role service_role;

do $teste$
declare
  prop constant uuid := '90000000-0000-4000-8000-000000000001';
  r jsonb; a uuid; b uuid; n integer; erro text;
  reserva jsonb := '{"external_id": "res-sint-1", "reference": "QA01", "check_in": "2026-12-01", "check_out": "2026-12-04"}';
begin
  -- 1. cadastro manual cria; o mesmo CPF devolve o cadastro que ja existe
  r := gestao.save_client(prop, null, null, '  Fulana   Sintetica ', '00000000191', null, null, '11999990000', 'F@Ex.com', 'qa');
  if not (r->>'created')::boolean then raise exception 'T1a falhou'; end if;
  a := (r->>'id')::uuid;
  if (select name || '|' || email from gestao.clients where id = a) <> 'Fulana Sintetica|f@ex.com' then raise exception 'T1b falhou'; end if;
  r := gestao.save_client(prop, null, null, 'Outro nome', '00000000191', null, null, null, null, 'qa');
  if (r->>'created')::boolean or (r->>'id')::uuid <> a then raise exception 'T1c falhou'; end if;
  -- 2. edicao com revisao velha: CLIENT_CHANGED; com a certa sobe a revisao e grava historico
  begin
    perform gestao.save_client(prop, a, 99, 'Fulana', '00000000191', null, null, null, null, 'qa');
    raise exception 'T2a falhou: aceitou';
  exception when others then if sqlerrm <> 'CLIENT_CHANGED' then raise exception 'T2a falhou: %', sqlerrm; end if; end;
  r := gestao.save_client(prop, a, 1, 'Fulana Editada', '00000000191', null, null, null, null, 'qa');
  if (r->>'revision')::int <> 2 or (select count(*) from gestao.client_history where client_id = a) <> 2 then raise exception 'T2b falhou'; end if;
  -- 3. CPF e CNPJ juntos: recusa; CPF de outro cliente na edicao: CLIENT_DUPLICATE
  begin
    perform gestao.save_client(prop, null, null, 'Ambos', '00000000272', '00000000000191', null, null, null, 'qa');
    raise exception 'T3a falhou: aceitou';
  exception when others then if sqlerrm like 'T3a%' then raise; end if; end;
  b := (gestao.save_client(prop, null, null, 'Beltrano Sintetico', '00000000272', null, null, null, null, 'qa')->>'id')::uuid;
  begin
    perform gestao.save_client(prop, b, 1, 'Beltrano', '00000000191', null, null, null, null, 'qa');
    raise exception 'T3b falhou: aceitou';
  exception when others then if sqlerrm <> 'CLIENT_DUPLICATE' then raise exception 'T3b falhou: %', sqlerrm; end if; end;
  -- 4. Stays: titular com CPF ja cadastrado reaproveita o cadastro e so preenche o vazio (o telefone, apagado no passo 2), nunca troca o nome; acompanhante novo e criado;
  --    pessoa sem nome e ignorada; telefone torto fica de fora sem impedir o cadastro
  n := gestao.sync_stays_clients(prop, reserva, jsonb_build_array(
    jsonb_build_object('role', 'titular', 'name', 'Nome Diferente', 'cpf', '00000000191', 'phone', '11888880000'),
    jsonb_build_object('role', 'acompanhante', 'name', 'Ciclana Sintetica', 'passport', 'ab12345', 'phone', '12', 'stays_key', 'k-ciclana'),
    jsonb_build_object('role', 'acompanhante', 'name', ' ')), 'stays');
  if n <> 2 then raise exception 'T4a falhou: %', n; end if;
  if (select name || '|' || phone from gestao.clients where id = a) <> 'Fulana Editada|11888880000' then raise exception 'T4b falhou'; end if;
  if (select count(*) from gestao.clients where passport = 'AB12345' and phone is null and source = 'stays') <> 1 then raise exception 'T4c falhou'; end if;
  if (select role from gestao.client_reservations where client_id = a and reservation_external_id = 'res-sint-1') <> 'titular' then raise exception 'T4d falhou'; end if;
  -- 5. sincronizar de novo nao duplica; acompanhante que vira titular fica titular, titular nunca rebaixa
  perform gestao.sync_stays_clients(prop, reserva, jsonb_build_array(
    jsonb_build_object('role', 'acompanhante', 'name', 'Fulana', 'cpf', '00000000191'),
    jsonb_build_object('role', 'titular', 'name', 'Ciclana', 'stays_key', 'k-ciclana')), 'stays');
  if (select count(*) from gestao.clients) <> 3 or (select count(*) from gestao.client_reservations) <> 2 then raise exception 'T5a falhou'; end if;
  if exists (select 1 from gestao.client_reservations where role <> 'titular') then raise exception 'T5b falhou'; end if;
  -- 6. nota que nao existe / nao emitida: NOTE_NOT_ISSUED; cliente de outra pousada: CLIENT_NOT_FOUND
  begin
    perform gestao.link_client_note(prop, a, 'lodging', gen_random_uuid(), 'QA01', '00000000191', 'qa');
    raise exception 'T6a falhou: aceitou';
  exception when others then if sqlerrm <> 'NOTE_NOT_ISSUED' then raise exception 'T6a falhou: %', sqlerrm; end if; end;
  begin
    perform gestao.link_client_note(prop, gen_random_uuid(), 'consumption', gen_random_uuid(), 'QA01', '00000000191', 'qa');
    raise exception 'T6b falhou: aceitou';
  exception when others then if sqlerrm <> 'CLIENT_NOT_FOUND' then raise exception 'T6b falhou: %', sqlerrm; end if; end;
  -- 6c. o CPF da nota nao e o do cliente escolhido: recusa (o vinculo nunca vai para o cliente errado)
  begin
    perform gestao.link_client_note(prop, b, 'lodging', '90000000-0000-4000-8000-0000000000a1', 'QA01', '00000000191', 'qa');
    raise exception 'T6c falhou: aceitou';
  exception when others then if sqlerrm <> 'CLIENT_DOCUMENT_MISMATCH' then raise exception 'T6c falhou: %', sqlerrm; end if; end;
  -- 6d. referencia que nao e da reserva da nota: recusa
  begin
    perform gestao.link_client_note(prop, a, 'lodging', '90000000-0000-4000-8000-0000000000a1', 'OUTRA', '00000000191', 'qa');
    raise exception 'T6d falhou: aceitou';
  exception when others then if sqlerrm <> 'NOTE_REFERENCE_UNKNOWN' then raise exception 'T6d falhou: %', sqlerrm; end if; end;
  -- 6e. nota certa, cliente certo, reserva conhecida (pela Stays, passo 4): vincula; repetir com outro cliente
  --     nao troca o dono; o cliente vira 'tomador' so se nao estava na reserva
  if gestao.link_client_note(prop, a, 'lodging', '90000000-0000-4000-8000-0000000000a1', 'QA01', '00000000191', 'qa') <> a then raise exception 'T6e falhou'; end if;
  if gestao.link_client_note(prop, b, 'lodging', '90000000-0000-4000-8000-0000000000a1', 'QA01', '00000000272', 'qa') <> a then raise exception 'T6f falhou'; end if;
  if (select count(*) from gestao.client_notes) <> 1 or (select role from gestao.client_reservations where client_id = a) <> 'titular' then raise exception 'T6g falhou'; end if;
  -- 6h. edicao sem revisao: CLIENT_CHANGED (nunca grava por cima sem conferir)
  begin
    perform gestao.save_client(prop, a, null, 'Fulana', '00000000191', null, null, null, null, 'qa');
    raise exception 'T6h falhou: aceitou';
  exception when others then if sqlerrm <> 'CLIENT_CHANGED' then raise exception 'T6h falhou: %', sqlerrm; end if; end;
  -- 7. service_role nao escreve direto nas tabelas
  begin
    update gestao.clients set name = 'Direto' where id = a;
    raise exception 'T7 falhou: escreveu';
  exception when insufficient_privilege then null; end;
  raise notice 'clientes: todos os testes passaram';
end
$teste$;

-- 8. anon e authenticated nao executam as funcoes nem leem as tabelas
reset role;
do $teste$
begin
  if has_function_privilege('anon', 'gestao.save_client(uuid,uuid,integer,text,text,text,text,text,text,text)', 'EXECUTE')
    or has_function_privilege('authenticated', 'gestao.sync_stays_clients(uuid,jsonb,jsonb,text)', 'EXECUTE')
    or has_function_privilege('authenticated', 'gestao.link_client_note(uuid,uuid,text,uuid,text,text,text)', 'EXECUTE')
    or has_table_privilege('authenticated', 'gestao.clients', 'SELECT')
    or has_table_privilege('anon', 'gestao.client_notes', 'SELECT')
    then raise exception 'T8 falhou'; end if;
end
$teste$;
rollback;
