-- Nota emitida fora do sistema para uma reserva cuja nota do sistema foi cancelada por duplicidade.
--
-- Caso real (19/12/2026): a RN06J já tinha a NFS-e 277, emitida no portal nacional em 01/12; o sistema não sabia e
-- emitiu a 316, cancelada depois. A nota que vale é a 277, e ela precisa aparecer na reserva.
-- 1) external_lodging_note_link passa a aceitar também a linha de nota CANCELADA (além da marcação EMITIDA-EXTERNA);
-- 2) linha com nota de fora ligada não volta a rascunho: a reserva já tem nota, nada novo é emitido por ela.
-- Repetível. Rodar ANTES de publicar o código.

begin;
set local search_path = '';

do $guarda$
begin
  if to_regclass('gestao.reservation_invoice_external_links') is null then
    raise exception 'GESTAO_22_SEM_13: a migration 13 (notas externas) nao esta aplicada neste banco; nada foi feito';
  end if;
end
$guarda$;

create or replace function gestao.external_lodging_note_link(p_property uuid, p_links jsonb, p_actor text)
  returns integer
  language plpgsql security definer
  set search_path to 'gestao'
  as $$
declare
  v_line jsonb;
  v_invoice gestao.reservation_invoices;
  v_count integer := 0;
begin
  if p_property is null or jsonb_typeof(p_links) is distinct from 'array' or jsonb_array_length(p_links) not between 1 and 1000
    or p_actor is null or length(p_actor) not between 1 and 120 then
    raise exception 'EXTERNAL_NOTE_LINK_INVALID';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_property::text || ':external-note-links', 0));
  for v_line in select value from jsonb_array_elements(p_links) loop
    if jsonb_typeof(v_line) is distinct from 'object'
      or coalesce(v_line->>'invoice_id', '') !~ '^[0-9a-f-]{36}$'
      or coalesce(v_line->>'nsu', '') !~ '^[1-9][0-9]{0,18}$'
      or coalesce(v_line->>'access_key', '') !~ '^[0-9]{50}$'
      or coalesce(v_line->>'note_number', '') !~ '^[0-9]{1,20}$'
      or coalesce(v_line->>'amount_cents', '') !~ '^[0-9]{1,15}$'
      or coalesce(v_line->>'rule', '') not in ('reference', 'amount', 'manual') then
      raise exception 'EXTERNAL_NOTE_LINK_INVALID';
    end if;
    select * into v_invoice from gestao.reservation_invoices
      where property_id = p_property and id = (v_line->>'invoice_id')::uuid for share;
    -- Marcação "emitida fora" ou nota do sistema cancelada (a de fora é a que vale). Nota cancelada só por ligação manual.
    if not found or not ((v_invoice.status = 'issued' and v_invoice.number = 'EMITIDA-EXTERNA')
      or (v_invoice.status = 'cancelled' and v_line->>'rule' = 'manual')) then
      raise exception 'EXTERNAL_NOTE_LINK_NOT_EXTERNAL';
    end if;
    if not exists (select 1 from gestao.fiscal_adn_entries a where a.property_id = p_property and a.environment = 'production'
      and a.document_type = 'NFSE' and 'issuer' = any(a.company_roles)
      and a.nsu = (v_line->>'nsu')::bigint and a.access_key = v_line->>'access_key') then
      raise exception 'EXTERNAL_NOTE_LINK_NOTE_NOT_FOUND';
    end if;
    if exists (select 1 from gestao.reservation_invoice_external_links l where l.property_id = p_property and l.removed_at is null
      and (l.invoice_id = v_invoice.id or l.access_key = v_line->>'access_key')) then
      raise exception 'EXTERNAL_NOTE_LINK_EXISTS';
    end if;
    insert into gestao.reservation_invoice_external_links(property_id, invoice_id, reservation_external_id, nsu, access_key,
      note_number, issued_at, amount_cents, rule, created_by)
    values (p_property, v_invoice.id, v_invoice.reservation_external_id, (v_line->>'nsu')::bigint, v_line->>'access_key',
      v_line->>'note_number', nullif(v_line->>'issued_at', '')::timestamptz, (v_line->>'amount_cents')::bigint, v_line->>'rule', p_actor);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

create or replace function gestao.guard_reservation_invoice_external_note() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
begin
  if old.status = 'cancelled' and new.status <> 'cancelled' and exists (select 1 from gestao.reservation_invoice_external_links l
    where l.property_id = old.property_id and l.invoice_id = old.id and l.removed_at is null) then
    raise exception 'INVOICE_EXTERNAL_NOTE_LINKED';
  end if;
  return new;
end $$;

drop trigger if exists reservation_invoice_external_note_guard on gestao.reservation_invoices;
create trigger reservation_invoice_external_note_guard before update on gestao.reservation_invoices
  for each row execute function gestao.guard_reservation_invoice_external_note();

revoke all on function gestao.guard_reservation_invoice_external_note() from public, anon, authenticated, service_role;
revoke all on function gestao.external_lodging_note_link(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function gestao.external_lodging_note_link(uuid, jsonb, text) to service_role;

commit;
