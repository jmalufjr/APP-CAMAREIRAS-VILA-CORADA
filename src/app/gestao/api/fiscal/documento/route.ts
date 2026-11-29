import type { NextRequest } from "next/server";
import { fiscalAdmin, fiscalBody, fiscalFailure, fiscalOk } from "@/gestao/lib/integrations/fiscal/nfce-route.server";
import { lookupTaxId, parseTaxIdLookupInput } from "@/gestao/lib/integrations/fiscal/tax-id-lookup.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const INVALID = "Informe o CPF (11 números) ou o CNPJ (14 números).";
const FALLBACK = "Não foi possível conferir o documento agora. Preencha o nome e siga.";

async function answer(value: unknown, reference: unknown) {
  const input = parseTaxIdLookupInput(value, reference);
  if (!input) return fiscalFailure("INVALID_INPUT", INVALID, 400);
  try {
    return fiscalOk(await lookupTaxId(input.digits, input.reference));
  } catch {
    // Nunca texto cru de erro, e nunca o documento na resposta de falha.
    return fiscalFailure("LOOKUP_UNAVAILABLE", FALLBACK, 503);
  }
}

/**
 * Confere um CPF ou CNPJ e já traz o que dá para preencher, para as duas notas (hospedagem e consumo).
 *
 *   GET /gestao/api/fiscal/documento?valor=<11 ou 14 números>&reserva=<código da reserva, opcional>
 *
 * Só administrador logado com acesso à área fiscal (as mesmas camadas das outras rotas fiscais); sem cache.
 * 200 { ok:true, kind:"cpf"|"cnpj", valid, formatted, name, tradeName, registrationStatus, registrationOk, address,
 *       city, state, source:"receita"|"reserva"|null, message }
 * 400 { ok:false, code:"INVALID_INPUT", message } quando o valor não tem 11 nem 14 números.
 *
 * CPF: os dígitos são conferidos aqui mesmo e o CPF NUNCA é enviado a serviço externo; o nome sugerido é o do
 * hóspede da reserva informada (source "reserva"). CNPJ: dígitos conferidos aqui e dados públicos da empresa buscados
 * na Receita (source "receita"); se a busca falhar ou demorar, a resposta vem válida e sem os dados, com a frase
 * "Não foi possível buscar os dados agora. Preencha o nome e siga." Nenhuma emissão depende desta rota.
 */
export async function GET(request: NextRequest) {
  const access = await fiscalAdmin(request, { write: false });
  if ("denied" in access) return access.denied;
  const query = request.nextUrl.searchParams;
  return answer(query.get("valor"), query.get("reserva"));
}

/**
 * A mesma consulta com o documento no CORPO do pedido ({ valor, reserva? }) em vez de no endereço: assim o CPF não
 * fica no histórico de endereços do servidor. Exige que o pedido venha da própria área (mesma origem).
 */
export async function POST(request: NextRequest) {
  const access = await fiscalAdmin(request, { write: true });
  if ("denied" in access) return access.denied;
  const body = await fiscalBody(request, 400);
  if (!body) return fiscalFailure("INVALID_INPUT", INVALID, 400);
  return answer(body.valor, body.reserva);
}
