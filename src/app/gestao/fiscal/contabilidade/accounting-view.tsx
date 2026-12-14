import type { AccountingPreview } from "@/gestao/lib/integrations/fiscal/accounting/accounting-export.server";
import type { NfseBasis } from "@/gestao/lib/integrations/fiscal/accounting/accounting-report";
import type { ConsumptionConferenceRead } from "@/gestao/lib/integrations/fiscal/consumption-conference";
import { gestaoPath } from "@/gestao/lib/base-path";
import { ActionBar, ButtonLink, Field, FilterBar, FiscalPage, Footnote, InlineNotice, Section, StatCard, StatGrid } from "../_ui";
import { count, monthLabel, money, recentMonths } from "../fiscal-format";
import { ConsumptionConferenceSection } from "./consumption-conference-view";

const API = "/api/fiscal/contabilidade";
const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

function fileHref(kind: "consumo" | "hospedagem", month: string, format: "xlsx" | "zip", basis: NfseBasis) {
  const query = new URLSearchParams({ tipo: kind, mes: month, formato: format });
  if (kind === "hospedagem" && basis === "competencia") query.set("base", "competencia");
  return gestaoPath(`${API}?${query}`);
}

/**
 * Tela "Contabilidade": escolhe o mês e baixa, para cada tipo de nota, a planilha do mês e o pacote com todos os XML.
 * Os números da tela são uma prévia rápida; o arquivo confere cada nota pelo XML guardado.
 */
export function AccountingView({ month, basis, preview, conference }: { month: string; basis: NfseBasis; preview: AccountingPreview;
  /** Conferência do consumo (diária, não depende do mês escolhido); ausente = não mostrada. */ conference?: ConsumptionConferenceRead }) {
  const label = capitalize(monthLabel(month));
  const months = recentMonths(24);
  const options = months.includes(month) ? months : [month, ...months];
  const nfce = preview.nfce;
  const nfse = preview.nfse;
  return <FiscalPage title="Contabilidade"
    lead="Relatório e XML das notas emitidas no mês, para a contabilidade conferir e importar no sistema dela. Escolha o mês e baixe a planilha ou o pacote completo.">
    <FilterBar action={gestaoPath("/fiscal/contabilidade")} label="Escolher o mês do relatório" submitLabel="Mostrar">
      <Field label="Mês"><select name="mes" defaultValue={month}>
        {options.map(value => <option key={value} value={value}>{capitalize(monthLabel(value))}</option>)}
      </select></Field>
      <Field label="Notas de hospedagem pelo mês de"><select name="base" defaultValue={basis}>
        <option value="emissao">Emissão</option>
        <option value="competencia">Competência</option>
      </select></Field>
    </FilterBar>

    {!preview.available ? <InlineNotice tone="warn" title="Não foi possível ler as notas agora">
      A prévia não carregou. Os botões de download continuam funcionando; se falharem, tente de novo em alguns minutos.
    </InlineNotice> : null}

    <Section title="Notas de consumo (NFC-e)" description={`Bar e frigobar · notas autorizadas em ${label}`}
      actions={<ActionBar label="Baixar notas de consumo">
        <ButtonLink variant="secondary" icon="download" href={fileHref("consumo", month, "xlsx", basis)} download>Planilha (Excel)</ButtonLink>
        <ButtonLink variant="primary" icon="download" href={fileHref("consumo", month, "zip", basis)} download>XML + planilha (ZIP)</ButtonLink>
      </ActionBar>}>
      {nfce?.environment === "homologation" ? <InlineNotice tone="warn" title="Ambiente de teste">
        As notas de consumo estão sendo emitidas em homologação: o relatório sai marcado como teste, sem valor fiscal.
      </InlineNotice> : null}
      <StatGrid>
        <StatCard value={nfce ? count(nfce.authorized) : "—"} label="Autorizadas" />
        <StatCard value={nfce ? count(nfce.cancelled) : "—"} label="Canceladas" />
        <StatCard value={nfce ? money(nfce.totalCents) : "—"} label="Valor total" hint="Só autorizadas" />
        <StatCard value={nfce ? money(nfce.serviceFeeCents) : "—"} label="Taxa de serviço 10% (bar)" hint="Já dentro do valor total" />
      </StatGrid>
    </Section>

    <Section title="Notas de hospedagem (NFS-e)"
      description={basis === "competencia" ? `Notas com competência em ${label}` : `Notas emitidas em ${label}`}
      actions={<ActionBar label="Baixar notas de hospedagem">
        <ButtonLink variant="secondary" icon="download" href={fileHref("hospedagem", month, "xlsx", basis)} download>Planilha (Excel)</ButtonLink>
        <ButtonLink variant="primary" icon="download" href={fileHref("hospedagem", month, "zip", basis)} download>XML + planilha (ZIP)</ButtonLink>
      </ActionBar>}>
      <StatGrid>
        <StatCard value={nfse ? count(nfse.authorized) : "—"} label="Autorizadas" hint="Prévia pela data de emissão" />
        <StatCard value={nfse ? count(nfse.cancelled) : "—"} label="Canceladas no mês" />
        <StatCard value={nfse ? money(nfse.totalCents) : "—"} label="Valor dos serviços" hint="Só autorizadas" />
      </StatGrid>
    </Section>

    {conference ? <ConsumptionConferenceSection read={conference} /> : null}

    <Footnote>
      A planilha tem um resumo do mês e uma linha por nota, com número, chave de acesso, data, situação e valores.
      Na nota de consumo, a taxa de serviço de 10% do bar vem numa coluna própria, separada do valor dos produtos, e
      também por item e por CFOP; os números que ficaram sem nota na sequência aparecem numa aba própria. Na nota de
      hospedagem vêm a competência, o tomador, a base de cálculo e o ISS, e uma aba confere as notas baixadas do
      portal nacional. O pacote ZIP traz a mesma planilha e o XML de cada nota (e do cancelamento, quando houver).
      Notas canceladas aparecem na lista, mas ficam fora dos totais.
    </Footnote>
  </FiscalPage>;
}
