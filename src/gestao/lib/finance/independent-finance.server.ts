import "server-only";

// So a chamada usada aqui: aceita o cliente de qualquer schema (a area usa db: { schema: "gestao" }).
type IndependentFinanceClient = { rpc(fn: "independent_finance_ready"): PromiseLike<{ data: unknown; error: unknown }> };

// Old database triggers must be disabled before the independent ledgers can
// accept edits. Fail closed until the versioned migration has been applied.
export async function requireIndependentFinance(client: IndependentFinanceClient) {
  const { data, error } = await client.rpc("independent_finance_ready");
  if (error || data !== true) throw new Error("INDEPENDENT_FINANCE_MIGRATION_REQUIRED");
}
