import type { Metadata } from "next";
import { FinancialAccountsManager } from "@/gestao/components/finance/financial-accounts-manager";
import { listFinancialAccounts, listFinancialAccountMovements } from "@/gestao/lib/finance/financial-accounts.server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Contas · Vila Corada" };
export default async function FinancialAccountsPage({ searchParams }: { searchParams: Promise<{ account?: string }> }) {
  const loaded = await listFinancialAccounts();
  // Banco primeiro: é a conta que a tela abre por padrão. As demais seguem em ordem alfabética.
  const store = { ...loaded, accounts: [...loaded.accounts].sort((a, b) => Number(b.kind === "bank") - Number(a.kind === "bank")) };
  const accountId = (await searchParams).account;
  const selected = store.accounts.find(account => account.id === accountId) ?? store.accounts[0] ?? null;
  const movements = selected ? await listFinancialAccountMovements(selected.id) : { state: "connected" as const, movements: [] };
  return <FinancialAccountsManager accounts={store.accounts} available={store.state === "connected"}
    selectedId={selected?.id ?? null} movements={movements.movements} movementsAvailable={movements.state === "connected"}/>;
}
