import { conferenceIsEmpty, type ConferenceItem, type ConsumptionConferenceRead } from "@/gestao/lib/integrations/fiscal/consumption-conference";
import { gestaoPath } from "@/gestao/lib/base-path";
import { DataCell, DataRow, DataTable, EmptyState, Footnote, InlineNotice, Section, Stack, TextLink } from "../_ui";
import { calendarDay, count, money } from "../fiscal-format";

const COLUMNS = [{ label: "Reserva" }, { label: "Suíte" }, { label: "Hóspede" }, { label: "Valor", numeric: true }, { label: "Data" },
  { label: "O que não fecha" }, { label: "O que fazer" }] as const;

function ConferenceTable({ caption, items, dateLabel }: { caption: string; items: readonly ConferenceItem[]; dateLabel: string }) {
  return <DataTable caption={caption} columns={COLUMNS.map(column => column.label === "Data" ? { ...column, label: dateLabel } : column)}>
    {items.map(item => <DataRow key={`${item.group}:${item.accountId}`}>
      <DataCell label="Reserva" primary>{item.reservationReference && item.path
        ? <TextLink href={gestaoPath(item.path)}>{item.reservationReference}</TextLink> : item.reservationReference ?? "Sem reserva"}
        {item.noteNumber ? <> · nota nº {item.noteNumber}</> : null}</DataCell>
      <DataCell label="Suíte">{item.suiteLabel ?? "—"}</DataCell>
      <DataCell label="Hóspede">{item.guestName ?? "—"}</DataCell>
      <DataCell label="Valor" numeric>{money(item.amountCents)}</DataCell>
      <DataCell label={dateLabel}>{calendarDay(item.day)}</DataCell>
      <DataCell label="O que não fecha">{item.problem}</DataCell>
      <DataCell label="O que fazer">{item.action}</DataCell>
    </DataRow>)}
  </DataTable>;
}

function Group({ title, items, dateLabel }: { title: string; items: readonly ConferenceItem[]; dateLabel: string }) {
  if (!items.length) return null;
  return <Stack>
    <InlineNotice tone="warn" title={`${title} (${count(items.length)})`} />
    <ConferenceTable caption={title} items={items} dateLabel={dateLabel} />
  </Stack>;
}

/**
 * "Conferência do consumo": somente leitura. Mostra o que não fecha entre a conta paga no aplicativo, o recebimento
 * lançado na reserva e a nota de consumo (a regra é a da emissão: nota só de valor recebido na reserva).
 */
export function ConsumptionConferenceSection({ read }: { read: ConsumptionConferenceRead }) {
  const description = `Contas pagas nos últimos ${read.days} dias e todas as notas de consumo de produção. Somente leitura.`;
  if (!read.available) return <Section title="Conferência do consumo" description={description}>
    <EmptyState tone="bad" title="Não foi possível fazer a conferência agora">Tente de novo em alguns minutos.</EmptyState>
  </Section>;
  const { conference } = read;
  return <Section title="Conferência do consumo" description={description}>
    <Stack>
      {read.incomplete ? <InlineNotice tone="warn" title="Conferência parcial">
        Há mais contas ou notas do que a conferência lê de uma vez: o que aparece abaixo pode não ser tudo.
      </InlineNotice> : null}
      {conferenceIsEmpty(conference) ? <EmptyState title="Nada a conferir" icon="check">
        Toda conta paga tem o recebimento na reserva e toda nota de consumo tem o valor recebido.
      </EmptyState> : null}
      <Group title="Conta paga no aplicativo sem o recebimento na reserva" items={conference.billWithoutReceipt} dateLabel="Pagamento" />
      <Group title="Nota de consumo emitida sem o recebimento na reserva" items={conference.noteWithoutReceipt} dateLabel="Autorização" />
      {conference.receiptWithoutNote ? <Group title="Recebido na reserva, ainda sem nota de consumo" items={conference.receiptWithoutNote} dateLabel="Pagamento" /> : null}
      {conference.receiptWithoutNoteSkipped ? <Footnote>{conference.receiptWithoutNoteSkipped}</Footnote> : null}
    </Stack>
  </Section>;
}
