-- 08-gestao-clientes-limpeza.sql
-- Area Gestao: apaga os "clientes" que entraram pela importacao da Stays com nome de marcador (adult1, Adulto 2,
-- Child 1, Crianca, Hospede 3, Guest, N/A, nome sem letra...). Nao sao pessoas: a Stays manda esses nomes quando
-- ninguem informou o hospede. O codigo ja nao cria mais esses cadastros e ja os esconde de todas as telas; este
-- arquivo so tira as linhas do banco. OPCIONAL: sem ele nada quebra.
--
-- So apaga quem, ao mesmo tempo:
--   * tem nome de marcador (a mesma expressao de PLACEHOLDER_NAME_SQL em src/gestao/lib/clients/clients.ts);
--   * veio da Stays (source = 'stays');
--   * nao tem CPF, CNPJ, passaporte, telefone nem e-mail;
--   * nao tem nenhuma nota fiscal ligada (client_notes).
-- Leva junto as ligacoes com as reservas (client_reservations) e o historico (client_history) dessas linhas.
--
-- Os gatilhos clients_no_delete e client_history_immutable impedem apagar de proposito; aqui eles sao desligados
-- SO dentro desta transacao e religados antes do commit. Precisa rodar como o dono das tabelas (postgres).
-- COMO APLICAR: primeiro a homologacao, depois a producao. O arquivo abre e fecha a propria transacao.
-- Antes de apagar, mostra quantos cadastros entram na limpeza (sem nome nem dado pessoal).

begin;
set local lock_timeout = '5s';

create temporary table limpeza_clientes on commit drop as
  select c.id, c.property_id
  from gestao.clients c
  where c.source = 'stays'
    and c.cpf is null and c.cnpj is null and c.passport is null and c.phone is null and c.email is null
    and c.name ~* '^[[:space:]]*((adult[oae]?s?|child(ren)?|crian[cç]as?|infants?|beb[eêe]s?|baby|kids?|guests?|h[oó]spedes?|pax|pessoa|cliente|acompanhante|titular|teen|menor|nome)[[:space:]]*(n[ºo°.]?[[:space:]]*)?[-#_.]?[[:space:]]*[0-9]*|n/?a|sem nome|n[aã]o informado|desconhecido|unknown|none|null|undefined|teste?|x{3,}|[^[:alpha:]]*)[[:space:]]*$'
    and not exists (select 1 from gestao.client_notes n where n.client_id = c.id and n.property_id = c.property_id);

select count(*) as cadastros_de_marcador_apagados from limpeza_clientes;

alter table gestao.clients disable trigger clients_no_delete;
alter table gestao.client_history disable trigger client_history_immutable;

delete from gestao.client_reservations r using limpeza_clientes l where r.client_id = l.id and r.property_id = l.property_id;
delete from gestao.client_history h using limpeza_clientes l where h.client_id = l.id and h.property_id = l.property_id;
delete from gestao.clients c using limpeza_clientes l where c.id = l.id and c.property_id = l.property_id;

alter table gestao.client_history enable trigger client_history_immutable;
alter table gestao.clients enable trigger clients_no_delete;

commit;
