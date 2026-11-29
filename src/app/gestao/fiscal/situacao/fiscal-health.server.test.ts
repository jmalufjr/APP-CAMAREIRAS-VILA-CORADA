import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/gestao/lib/integrations/fiscal/notes-read.server", () => ({ getDfeSourceStatuses: vi.fn(async () => []) }));

import { OTHER_SYNTHETIC_CNPJ, SYNTHETIC_CNPJ, syntheticCertificate } from "@/gestao/lib/integrations/fiscal/certificate.test-fixture";
import type { DfeSourceStatus } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { fiscalConfigurationHealth, readCertificate } from "./fiscal-health.server";
import { collectionLines, collectionOutcome, consumptionProbeLine, describeSource, latestCollection, lodgingProbeLine, probeOutcome } from "./health-view";

const KEY = Buffer.alloc(32, 7).toString("base64");
let certificate: { base64: string; passphrase: string };
// O certificado sintético vale de ontem até amanhã; "agora" é fixado logo depois de ele ser gerado.
let now = new Date();
const env = (extra: Record<string, string | undefined> = {}) => ({
  FISCAL_CNPJ: SYNTHETIC_CNPJ, FISCAL_NFSE_PFX_BASE64: certificate.base64, FISCAL_NFSE_PFX_PASSPHRASE: certificate.passphrase,
  FISCAL_ISSUANCE_KEY_BASE64: KEY, FISCAL_ARCHIVE_KEY_BASE64: KEY, CRON_SECRET: "segredo-sintetico", ...extra,
});

beforeAll(() => {
  certificate = syntheticCertificate(SYNTHETIC_CNPJ);
  now = new Date(Date.now() + 1000);
});

describe("certificado digital na Situação", () => {
  it("mostra validade, dias restantes e o titular com o CNPJ mascarado", () => {
    const summary = readCertificate(env(), now);
    expect(summary.state).toBe("expiring");
    expect(summary.holderMatches).toBe(true);
    expect(summary.daysLeft).toBe(0);
    expect(Date.parse(summary.validTo!)).toBeGreaterThan(now.getTime());
    expect(summary.holder).toBe("EMPRESA SINTETICA · CNPJ 11.•••.•••/0001-81");
    expect(JSON.stringify(summary)).not.toContain(SYNTHETIC_CNPJ);
    expect(JSON.stringify(summary)).not.toContain(certificate.passphrase);
  });

  it("vencido, ausente, ilegível e de outra empresa", () => {
    expect(readCertificate(env(), new Date(now.getTime() + 3 * 86_400_000)).state).toBe("expired");
    expect(readCertificate(env({ FISCAL_NFSE_PFX_BASE64: undefined }), now)).toMatchObject({ state: "missing", holder: null, daysLeft: null });
    expect(readCertificate(env({ FISCAL_NFSE_PFX_PASSPHRASE: "senha-errada" }), now).state).toBe("invalid");
    expect(readCertificate(env({ FISCAL_NFSE_PFX_BASE64: "não é base64" }), now).state).toBe("invalid");
    expect(readCertificate(env({ FISCAL_CNPJ: OTHER_SYNTHETIC_CNPJ }), now).holderMatches).toBe(false);
    expect(readCertificate(env({ FISCAL_CNPJ: undefined }), now).holderMatches).toBeNull();
  });
});

describe("chaves e pendências de configuração", () => {
  it("tudo desligado por padrão: nada é dado como ligado sem a chave exata", () => {
    const health = fiscalConfigurationHealth(env({ FISCAL_NFCE_ISSUANCE_ENABLED: "TRUE", FISCAL_NFCE_ENVIRONMENT: "producao" }), now);
    expect(health.switches).toEqual({ nfseIssuance: false, nfceIssuance: false, nfceEnvironment: null, nfseCollection: false, dfeCollection: false, nfeAcknowledgement: false });
    expect(health.configured).toMatchObject({ companyCnpj: true, issuanceKey: true, archiveKey: true, cronSecret: true, nfceEmitter: false, nfceCsc: true });
  });

  it("lista em frases simples o que falta para o que está ligado, sem expor valores", () => {
    const health = fiscalConfigurationHealth({
      FISCAL_CNPJ: "123", FISCAL_NFSE_ISSUANCE_ENABLED: "true", FISCAL_NFCE_ISSUANCE_ENABLED: "true", FISCAL_DFE_SYNC_ENABLED: "true",
      FISCAL_NFCE_QR_VERSION: "2",
    }, now);
    expect(health.certificate.state).toBe("missing");
    expect(health.problems).toHaveLength(8);
    expect(health.problems[0]).toContain("certificado digital");
    expect(health.problems.join(" ")).toMatch(/CNPJ da empresa não está cadastrado/);
    expect(health.problems.join(" ")).toMatch(/teste ou em produção/);
    expect(health.problems.join(" ")).toMatch(/código de segurança/);
    expect(health.problems.join(" ")).not.toMatch(/FISCAL_|CSC|NSU|mTLS|cStat/);
  });

  it("nota de consumo de verdade: sem a data de início ou sem a decisão da taxa de serviço, a Situação avisa", () => {
    const production = { FISCAL_NFCE_ISSUANCE_ENABLED: "true", FISCAL_NFCE_ENVIRONMENT: "production" };
    const missing = fiscalConfigurationHealth(env(production), now).problems;
    expect(missing.some(problem => problem.startsWith("Falta a data de início da nota de consumo."))).toBe(true);
    expect(missing.some(problem => problem.startsWith("Falta decidir com a contabilidade como a taxa de serviço sai na nota de consumo"))).toBe(true);
    const decided = fiscalConfigurationHealth(env({ ...production, FISCAL_NFCE_START_DATE: "2026-12-01", FISCAL_NFCE_SERVICE_FEE_MODE: "excluded" }), now).problems;
    expect(decided.some(problem => /data de início|taxa de serviço/.test(problem))).toBe(false);
    // em teste, ou com a nota de consumo desligada, nada disso é cobrado
    for (const other of [{ ...production, FISCAL_NFCE_ENVIRONMENT: "homologation" }, { ...production, FISCAL_NFCE_ISSUANCE_ENABLED: "false" }])
      expect(fiscalConfigurationHealth(env(other), now).problems.some(problem => /data de início|taxa de serviço/.test(problem))).toBe(false);
  });

  it("nota de consumo completa em teste: emitente, ambiente e código de segurança por ambiente", () => {
    const emitter = JSON.stringify({ xNome: "Empresa Sintetica", xFant: "Sintetica", xLgr: "Rua Um", nro: "10", xBairro: "Centro", cMun: "2408102",
      xMun: "Natal", UF: "RN", CEP: "59000000", IE: "000000000", CRT: "1" });
    const base = { FISCAL_NFCE_ISSUANCE_ENABLED: "true", FISCAL_NFCE_ENVIRONMENT: "homologation", FISCAL_NFCE_EMITTER_JSON: emitter, FISCAL_NFCE_QR_VERSION: "2" };
    expect(fiscalConfigurationHealth(env(base), now).configured).toMatchObject({ nfceEmitter: true, nfceCsc: false });
    expect(fiscalConfigurationHealth(env({ ...base, NFCE_HOMOLOGATION_CSC: "x", NFCE_HOMOLOGATION_CSC_ID: "1" }), now).configured.nfceCsc).toBe(true);
    expect(fiscalConfigurationHealth(env({ ...base, FISCAL_NFCE_CSC_HOMOLOGATION: "x", FISCAL_NFCE_CSC_ID_HOMOLOGATION: "1" }), now).configured.nfceCsc).toBe(true);
    // O código de teste não serve para produção.
    expect(fiscalConfigurationHealth(env({ ...base, FISCAL_NFCE_ENVIRONMENT: "production", NFCE_HOMOLOGATION_CSC: "x", NFCE_HOMOLOGATION_CSC_ID: "1" }), now).configured.nfceCsc).toBe(false);
    expect(fiscalConfigurationHealth(env({ ...base, FISCAL_NFCE_EMITTER_JSON: "{\"xNome\":\"\"}" }), now).configured.nfceEmitter).toBe(false);
    const ready = fiscalConfigurationHealth(env({ ...base, FISCAL_NFCE_QR_VERSION: undefined }), now);
    expect(ready.switches).toMatchObject({ nfceIssuance: true, nfceEnvironment: "homologation" });
    // Só sobra o aviso do certificado sintético, que vence amanhã.
    expect(ready.problems).toHaveLength(1);
  });
});

const source = (overrides: Partial<DfeSourceStatus>): DfeSourceStatus => ({
  source: "nfe", label: "Notas de compra (NF-e)", available: true, lastCheckedAt: null, lastStatus: null, lastStatusCode: null, lastMessage: null,
  blockedUntil: null, nextAllowedAt: null, running: false, runningSince: null, ultNsu: null, maxNsu: null, pendingGaps: 0, due: true, ...overrides,
});

describe("fontes de coleta em palavras simples", () => {
  const at = new Date("2026-11-29T15:00:00Z");
  it("última busca, resultado e próxima busca permitida", () => {
    const view = describeSource(source({ lastCheckedAt: "2026-11-29T14:20:00Z", lastStatus: "empty", nextAllowedAt: "2026-11-29T15:25:00Z" }), true, at);
    expect(view.lastChecked).toMatch(/^29\/11\/2026,? 11:20 \(há 40 minutos\)$/);
    expect(view.result).toBe("Atualizado, sem notas novas");
    expect(view.next).toContain("em 25 minutos");
    expect(view.status).toEqual({ label: "Atualizado, sem notas novas", tone: "ok" });
    expect(JSON.stringify(view)).not.toMatch(/NSU|cStat|656|137/);
  });

  it("nunca buscou, desligada, em andamento, bloqueada e indisponível", () => {
    expect(describeSource(source({}), true, at)).toMatchObject({ lastChecked: "Nunca", next: "Liberada agora", status: { label: "Ainda não buscou", tone: "warn" } });
    expect(describeSource(source({}), false, at)).toMatchObject({ next: "Busca desligada", status: { label: "Desligada", tone: "neutral" } });
    expect(describeSource(source({ running: true, lastCheckedAt: "2026-11-29T10:00:00Z" }), true, at)).toMatchObject({ next: "Em andamento agora", status: { tone: "warn" } });
    expect(describeSource(source({ lastCheckedAt: "2026-11-29T14:50:00Z", lastStatus: "blocked", nextAllowedAt: "2026-11-29T15:55:00Z" }), true, at).status)
      .toEqual({ label: "Aguardando o intervalo da SEFAZ", tone: "warn" });
    expect(describeSource(source({ lastCheckedAt: "2026-11-29T14:50:00Z", lastStatus: "failed" }), true, at).status.tone).toBe("bad");
    expect(describeSource(source({ available: false }), true, at)).toMatchObject({ lastChecked: "Não foi possível consultar", status: { label: "Consulta indisponível" } });
  });

  it("última atualização entre as fontes", () => {
    expect(latestCollection([source({ lastCheckedAt: "2026-11-29T10:00:00Z" }), source({ lastCheckedAt: "2026-11-29T14:00:00Z" }), source({})])).toBe("2026-11-29T14:00:00Z");
    expect(latestCollection([source({})])).toBeNull();
  });
});

describe("resultado dos botões da Situação", () => {
  it("resumo por fonte em lista ou em objeto, sem mostrar nada cru", () => {
    expect(collectionLines({ ok: true, sources: [
      { source: "nfse", status: "empty" }, { source: "nfe", status: "ok", documents: 12 }, { source: "cte", status: "blocked" },
      { source: "outra", status: "ok" },
    ] })).toEqual([
      { label: "Notas de serviço (NFS-e)", tone: "ok", text: "Sem notas novas" },
      { label: "Notas de compra (NF-e)", tone: "ok", text: "Atualizado · 12 documentos novos" },
      { label: "Fretes (CT-e)", tone: "warn", text: "Aguardando o intervalo da SEFAZ" },
    ]);
    expect(collectionLines({ ok: true, results: { nfe: { status: "failed", message: "A SEFAZ não respondeu a tempo." }, cte: { state: "disabled" } } })).toEqual([
      { label: "Notas de compra (NF-e)", tone: "bad", text: "A SEFAZ não respondeu a tempo." },
      { label: "Fretes (CT-e)", tone: "ok", text: "Busca desligada" },
    ]);
    expect(collectionLines({ ok: true })).toEqual([]);
    expect(collectionLines(null)).toEqual([]);
  });

  it("teste de conexão da nota de hospedagem e da nota de consumo", () => {
    expect(lodgingProbeLine({ transport: "transport_verified" })).toMatchObject({ tone: "ok" });
    expect(lodgingProbeLine({ transport: "credentials_missing" })).toMatchObject({ tone: "bad" });
    expect(lodgingProbeLine({ transport: "transport_unavailable" })).toMatchObject({ tone: "warn" });
    expect(lodgingProbeLine({})).toMatchObject({ tone: "warn" });
    expect(consumptionProbeLine({ ok: true, environment: "homologation", state: "online" })).toEqual({ label: "Nota de consumo (SEFAZ) · ambiente de teste", tone: "ok", text: "Serviço da SEFAZ no ar." });
    expect(consumptionProbeLine({ ok: true, status: { environment: "production", state: "offline" } })).toMatchObject({ label: "Nota de consumo (SEFAZ)", tone: "bad" });
    expect(consumptionProbeLine({ ok: true, state: "unconfigured" })).toMatchObject({ tone: "warn" });
    expect(consumptionProbeLine({ ok: true, state: "paused" })).toMatchObject({ tone: "warn" });
    expect(consumptionProbeLine(undefined)).toMatchObject({ tone: "warn" });
    // O motivo informado pela sonda aparece: sem ele não dá para saber o que corrigir no servidor.
    expect(consumptionProbeLine({ ok: true, status: { environment: "production", state: "unreachable", message: "Este servidor não reconheceu o certificado de segurança da SEFAZ." } }).text)
      .toBe("A SEFAZ não respondeu agora. Tente de novo em alguns minutos. Motivo: Este servidor não reconheceu o certificado de segurança da SEFAZ.");
    expect(consumptionProbeLine({ ok: true, status: { state: "unconfigured", message: "O certificado digital da empresa está fora da validade." } }).text).toContain("Motivo: O certificado digital");
  });

  it("o teste da nota de hospedagem diz que conferiu o ambiente de testes do portal, não o da emissão de verdade", () => {
    // É o que a rota responde hoje: ela testa o endereço de testes do portal nacional.
    const restricted = lodgingProbeLine({ environment: "restricted", transport: "transport_verified", issuanceEnabled: false });
    expect(restricted.label).toBe("Nota de hospedagem (portal nacional · ambiente de testes)");
    expect(restricted.text).toContain("ambiente de testes do portal");
    expect(restricted.text).toContain("não alcança o endereço usado na emissão de verdade");
    expect(restricted.text).not.toBe("Conexão funcionando com o certificado instalado.");
    // Sem a informação do ambiente vale o caso mais cauteloso.
    expect(lodgingProbeLine({ transport: "transport_verified" }).label).toContain("ambiente de testes");
    expect(lodgingProbeLine({ environment: "restricted", transport: "transport_rejected" }).text).toBe("O ambiente de testes do portal respondeu, mas recusou o certificado.");
    // Só quando a rota disser que testou produção a frase afirma que a conexão funciona.
    expect(lodgingProbeLine({ environment: "production", transport: "transport_verified" }))
      .toEqual({ label: "Nota de hospedagem (portal nacional)", tone: "ok", text: "Conexão funcionando com o certificado instalado." });

    const outcome = probeOutcome({ ok: true, data: { environment: "restricted", transport: "transport_verified" } }, { ok: true, data: { state: "online", environment: "production" } });
    expect(outcome.title).toBe("Os serviços testados responderam");
    expect(outcome.title).not.toBe("Conexão funcionando");
    expect(outcome.note).toContain("ambiente de testes do portal nacional, não o endereço da emissão de verdade");
    expect(probeOutcome({ ok: true, data: { environment: "production", transport: "transport_verified" } }, { ok: true, data: { state: "online" } }).title).toBe("Conexão funcionando");
    const failed = probeOutcome({ ok: false, message: "Seu acesso não permite esta ação. Ela exige um administrador." }, { ok: true, data: { state: "offline" } });
    expect(failed).toMatchObject({ title: "Teste concluído com avisos", tone: "bad" });
    expect(failed.lines[0]).toEqual({ label: "Nota de hospedagem (portal nacional)", tone: "bad", text: "Seu acesso não permite esta ação. Ela exige um administrador." });
  });

  it("Atualizar agora: o mesmo resultado na Situação e na Visão geral", () => {
    expect(collectionOutcome({ ok: true, data: { ok: true, sources: [{ source: "nfe", status: "ok", documents: 2 }, { source: "cte", status: "empty" }] } }))
      .toMatchObject({ title: "Atualização concluída", tone: "ok", lines: [{ text: "Atualizado · 2 documentos novos" }, { text: "Sem notas novas" }] });
    expect(collectionOutcome({ ok: true, data: { ok: true, sources: [{ source: "nfe", status: "blocked" }] } })).toMatchObject({ title: "Atualização concluída com avisos", tone: "warn" });
    expect(collectionOutcome({ ok: true, data: { ok: true } })).toMatchObject({ tone: "ok", lines: [], note: "A busca foi feita. Os horários desta página já mostram o resultado." });
    expect(collectionOutcome({ ok: false, message: "A busca já estava em andamento." })).toEqual({ title: "A atualização não foi feita", tone: "bad", lines: [], note: "A busca já estava em andamento." });
  });
});
