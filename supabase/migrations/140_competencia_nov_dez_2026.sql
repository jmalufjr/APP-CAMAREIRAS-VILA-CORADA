-- Parte 92: correção de novembro e dezembro/2026 para o regime de competência (aprovada pelo proprietário
-- em 22/12/2026). Só altera lançamentos de produção identificados pelo começo do id; num banco sem esses
-- lançamentos (ex.: local) não faz nada. Rodar DEPOIS da 139.

begin;

-- 1) Lançamentos automáticos em duplicidade com a conta real que veio pelo WhatsApp (dezembro).
update purchases
set status = 'cancelada',
    notes = trim(coalesce(notes, '') || ' Cancelado em 22/12/2026: duplicava a conta real lançada pelo WhatsApp.')
where left(id::text, 8) = any (array['8480dd86', '286663d0', '7ce9c3d5', '890faf56'])
  and source = 'recorrente';

-- 2) Contas pagas no início de novembro que se referem a OUTUBRO: competência antes do início do modelo,
--    saem do resultado.
update purchase_lines
set competence_date = '2026-10-01'
where purchase_id in (
  select id from purchases where left(id::text, 8) = any (array[
    '0a24d83b', '868b1cda', '78355d25', 'adbca89f', 'eefe2382', '5ca53768',
    '403289cc', '781da0c5', '1c5e1227', 'c45d6289', 'd4bd2e3e'
  ])
);

-- Distribuições de lucro de outubro (pagas em novembro): competência outubro, abaixo do lucro.
update purchase_lines
set competence_date = '2026-10-01', result_kind = 'distribuicao'
where purchase_id in (select id from purchases where left(id::text, 8) = any (array['b3c35c00', '7abc97db']));

-- 3) Contas pagas em dezembro que se referem a NOVEMBRO (e a quinzena do Paulo, que é do próprio mês),
--    ligadas ao molde correspondente de "Contas recorrentes a pagar".
update purchase_lines pl
set competence_date = v.comp::date,
    payable_template_id = t.id,
    result_kind = case when t.result_kind = 'distribuicao' then 'distribuicao' else pl.result_kind end
from (values
  ('645ae482', 'sal_ana',      '2026-11-01'),
  ('06e8f603', 'sal_neiva',    '2026-11-01'),
  ('03d1d72a', 'sal_viviane',  '2026-11-01'),
  ('857ba605', 'sal_valdir',   '2026-11-01'),
  ('46812049', 'inss',         '2026-11-01'),
  ('b614dc89', 'fgts',         '2026-11-01'),
  ('a71ea9e6', 'equacao',      '2026-11-01'),
  ('ba5c527d', 'perla',        '2026-11-01'),
  ('a435b538', 'prolabore',    '2026-11-01'),
  ('7443efdf', 'instagram',    '2026-11-01'),
  ('c0840c64', 'invictos',     '2026-11-01'),
  ('10a4a555', 'coopipa',      '2026-11-01'),
  ('0cbe6c55', 'luz',          '2026-11-01'),
  ('fc1d7c6d', 'alares',       '2026-11-01'),
  ('30fda833', 'stays',        '2026-11-01'),
  ('aafc80a2', 'agua',         '2026-11-01'),
  ('58e5cc31', 'transp_paulo', '2026-11-01'),
  ('4ba711c6', 'dist_joao',    '2026-11-01'),
  ('93ca1c96', 'dist_erika',   '2026-11-01'),
  ('debcc981', 'sal_paulo_1',  '2026-11-01'),
  ('6be237fe', 'sal_paulo_1',  '2026-12-01')
) v(pid, code, comp)
join payable_templates t on t.code = v.code
join purchases p on left(p.id::text, 8) = v.pid
where pl.purchase_id = p.id;

-- 3b) Salários de NOVEMBRO da Josivete e do Paulo (lançamento automático de 01/12, cancelado por engano pela
--     regra antiga de "nota real substitui o lançamento automático"): reativados, competência novembro.
update purchases
set status = 'registrada',
    notes = trim(coalesce(notes, '') || ' Reativado em 22/12/2026: salário de novembro que tinha sido cancelado por engano.')
where left(id::text, 8) = any (array['004b19a6', '758ffa89'])
  and source = 'recorrente'
  and status = 'cancelada';

update purchase_lines pl
set competence_date = '2026-11-01',
    payable_template_id = t.id
from (values
  ('004b19a6', 'sal_josivete'),
  ('758ffa89', 'sal_paulo_2')
) v(pid, code)
join payable_templates t on t.code = v.code
join purchases p on left(p.id::text, 8) = v.pid
where pl.purchase_id = p.id;

-- 4) Adiantamentos do 13º salário (30/11): pagos contra a provisão, não entram de novo no resultado.
update purchase_lines
set result_kind = 'provisao_13'
where purchase_id in (
  select id from purchases where left(id::text, 8) = any (array['0bbedb17', '4ce16703', '833c5a6d', 'a5108219', '4dc8c8d3'])
);

commit;

-- Conferência (deve listar as linhas alteradas):
select p.date, p.supplier_name, pl.description, pl.amount, pl.competence_date, pl.result_kind, t.code, p.status
from purchase_lines pl
join purchases p on p.id = pl.purchase_id
left join payable_templates t on t.id = pl.payable_template_id
where pl.competence_date is not null or pl.result_kind <> 'despesa' or p.notes like '%Cancelado em 22/12/2026%' or p.notes like '%Reativado em 22/12/2026%'
order by p.date;
