import { Card, FiscalPage, Skeleton } from "./_ui";

/** Estado de carregamento comum às seções fiscais. */
export default function LoadingFiscal() {
  return <FiscalPage title="Carregando…" lead="Buscando as informações mais recentes." busy>
    <Skeleton variant="cards" count={4} label="Carregando a área fiscal…" />
    <Card padded={false}><Skeleton variant="rows" count={5} label="Carregando a lista…" /></Card>
  </FiscalPage>;
}
