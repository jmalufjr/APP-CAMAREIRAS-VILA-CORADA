import { Card, FiscalPage, Section, Skeleton } from "../_ui";

/** Carregamento de "Notas recebidas": já com o título certo e o mesmo desenho da página (resumo e lista). */
export default function LoadingReceivedNotes() {
  return <FiscalPage title="Notas recebidas" lead="Buscando as notas guardadas…" busy>
    <Section title="Resumo do mês" surface="plain">
      <Skeleton variant="cards" count={4} label="Carregando o resumo do mês…" />
    </Section>
    <Section title="Lista de notas" surface="plain">
      <Card padded={false}><Skeleton variant="rows" count={6} label="Carregando a lista de notas…" /></Card>
    </Section>
  </FiscalPage>;
}
