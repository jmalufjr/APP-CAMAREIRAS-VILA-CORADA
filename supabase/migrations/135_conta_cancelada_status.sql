-- Cancelar conta (parte 1 de 2): novo status 'cancelada' para room_bills.
-- Rodar SOZINHO, antes da parte 2 (o Postgres não deixa usar um valor novo de enum na mesma execução).
alter type room_bill_status add value if not exists 'cancelada';
