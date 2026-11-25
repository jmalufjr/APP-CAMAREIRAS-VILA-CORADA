import Image from "next/image";
import type { FinancialAccount } from "@/gestao/lib/finance/financial-accounts";
import { gestaoPath } from "@/gestao/lib/base-path";

export function isBancoDoBrasil(account: Pick<FinancialAccount, "kind" | "bankCode">) {
  return account.kind === "bank" && account.bankCode === "001";
}

export function BancoDoBrasilBrand({ variant = "symbol" }: { variant?: "symbol" | "logo" }) {
  return variant === "logo"
    ? <Image src={gestaoPath("/banks/banco-do-brasil-logo.svg")} alt="Banco do Brasil" width={172} height={24} unoptimized />
    : <Image src={gestaoPath("/banks/banco-do-brasil-symbol.svg")} alt="" aria-hidden="true" width={28} height={28} unoptimized />;
}
