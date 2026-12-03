/**
 * Núcleo da NFC-e (modelo 65, RN, autorizador SVRS, NF-e 4.00, envio síncrono): SOMENTE tipos e assinaturas.
 * As implementações ficam em ./index.ts, que exporta um objeto por função com exatamente estes tipos
 * (o tipo NfceCore abaixo lista todas). Nada aqui lê variável de ambiente, banco ou rede.
 *
 * Convenções: valores em centavos inteiros; quantidade em número (até 4 casas); datas como Date na entrada e
 * texto ISO com fuso na saída; XML sempre em texto, numa linha, sem declaração <?xml ?>.
 */
import type { ConsumptionCategory, NfceEnvironment, NfceServiceFeeMode } from "../notes-contract";

// ---------------------------------------------------------------------------------------------------------------
// Configuração e entradas
// ---------------------------------------------------------------------------------------------------------------

/** tpAmb: 1 = produção, 2 = homologação. */
export type NfceTpAmb = "1" | "2";
/** Certificado A1 em memória (o mesmo e-CNPJ da NFS-e). Quem recebe não guarda nem registra em log. */
export type NfceCertificate = { pfx: Buffer; passphrase: string; cnpj: string };

/** Dados do emitente, vindos de FISCAL_NFCE_EMITTER_JSON + FISCAL_CNPJ. */
export type NfceEmitter = {
  cnpj: string;
  xNome: string;
  xFant: string;
  xLgr: string;
  nro: string;
  xBairro: string;
  /** Código IBGE do município, 7 dígitos. */
  cMun: string;
  xMun: string;
  UF: string;
  /** 8 dígitos. */
  CEP: string;
  IE: string;
  /** Código de Regime Tributário: "1" Simples Nacional. */
  CRT: string;
  fone?: string;
};

/** QR Code: v2 usa CSC (segredo); v3 dispensa CSC. */
export type NfceQrConfig =
  | { version: "2"; urlQr: string; cscId: string; csc: string }
  | { version: "3"; urlQr: string };

/** Configuração completa e já validada para emitir. Montada por quem lê o ambiente, nunca pelo núcleo. */
export type NfceConfiguration = {
  environment: NfceEnvironment;
  series: number;
  emitter: NfceEmitter;
  qr: NfceQrConfig;
  /** Endereço de consulta por chave impresso no DANFE (sem http://). */
  urlChave: string;
  serviceFeeMode: NfceServiceFeeMode;
};

export type NfceItemInput = {
  /** cProd: código estável do produto (derivado da categoria e do id do produto). */
  code: string;
  /** xProd. */
  description: string;
  ncm: string;
  cest: string | null;
  cfop: string;
  /** uCom / uTrib. */
  unit: string;
  quantity: number;
  unitPriceCents: number;
  /** vProd = quantity x unitPriceCents, já arredondado em centavos. */
  totalCents: number;
  icmsOrigin: string;
  csosn: string;
  pisCst: string;
  cofinsCst: string;
  /** Parcela de vOutro deste item (taxa de serviço rateada), quando o modo é "voutro". */
  otherCents?: number;
};
export type NfcePaymentInput = {
  /** tPag: "01" dinheiro, "03" crédito, "04" débito, "17" PIX etc. */
  tPag: string;
  amountCents: number;
  /** Cartão e PIX: "2" = pagamento não integrado ao sistema de automação. */
  tpIntegra?: "1" | "2";
};
export type NfceBuildInput = {
  environment: NfceEnvironment;
  emitter: NfceEmitter;
  series: number;
  number: number;
  /** Instante da emissão; o XML sai em -03:00. */
  issuedAt: Date;
  /** Código numérico de 8 dígitos; sorteado quando ausente. */
  cNF?: string;
  items: NfceItemInput[];
  payments: NfcePaymentInput[];
  /** CPF do consumidor (11 dígitos), quando ele pediu CPF na nota. Continua aceito; o campo novo é consumerDocument. */
  consumerCpf?: string | null;
  /**
   * CPF (11 números) ou CNPJ (14 números) do cliente, quando ele pediu o documento na nota. Vira <dest> com <CPF> ou
   * <CNPJ>. Se vier junto com consumerCpf, os dois têm de ser o mesmo documento.
   */
  consumerDocument?: string | null;
  /**
   * Nome do cliente (xNome, de 2 a 60 caracteres). Só vale junto com o documento. Em homologação o XML leva o texto
   * oficial do ambiente de teste no lugar do nome.
   */
  consumerName?: string | null;
  /** E-mail do cliente (último campo de <dest>). Só vale junto com o documento. */
  consumerEmail?: string | null;
  qr: NfceQrConfig;
  urlChave: string;
  /** verProc. */
  softwareVersion?: string;
  /**
   * infAdic/infCpl: texto livre impresso no DANFE (ex.: referência da reserva). NUNCA dado pessoal: o núcleo
   * recusa texto com e-mail ou sequência de 11 ou mais dígitos.
   */
  additionalInfo?: string | null;
};
export type NfceAccessKeyInput = {
  /** Código IBGE da UF: "24" para o RN. */
  cUF: string;
  issuedAt: Date;
  cnpj: string;
  model: "65";
  series: number;
  number: number;
  tpEmis: "1";
  /** 8 dígitos. */
  cNF: string;
};

// ---------------------------------------------------------------------------------------------------------------
// Resultados das chamadas à SEFAZ
// ---------------------------------------------------------------------------------------------------------------

/** Motivo de uma resposta que não permite concluir nada: nunca reenviar sem consultar pela chave antes. */
export type NfceUncertainReason = "timeout" | "network" | "http" | "invalid_response" | "service_unavailable" | "duplicate";

export type NfceAuthorizationResult =
  | {
      outcome: "authorized";
      accessKey: string;
      /** nProt, 15 dígitos. */
      protocol: string;
      /** dhRecbto, ISO com fuso. */
      receivedAt: string;
      statusCode: string;
      message: string;
      /** <protNFe> da resposta. */
      protNFeXml: string;
      /** <nfeProc> = NFe assinada + protNFe: o documento de guarda. */
      nfeProcXml: string;
      responseXml: string;
    }
  | {
      /** Rejeição definitiva dita pela SEFAZ para esta nota. */
      outcome: "rejected";
      statusCode: string;
      message: string;
      responseXml: string;
      /**
       * true quando a SEFAZ diz que o NÚMERO já pertence a outra chave (539): a nota não existe, mas o número
       * está ocupado e NUNCA pode ser liberado para reuso, mesmo que a consulta desta chave devolva 217.
       */
      numberInUse?: boolean;
    }
  | {
      /** Sem resposta conclusiva: a nota pode ou não ter sido autorizada. */
      outcome: "unknown";
      reason: NfceUncertainReason;
      statusCode: string | null;
      message: string | null;
      responseXml: string | null;
      /**
       * true SÓ quando há certeza de que nenhum byte da nota saiu deste servidor (a conexão nem chegou a abrir).
       * Ausente = pode ter chegado: nunca reenviar.
       */
      notSent?: boolean;
    };

export type NfceProtocolQueryResult =
  | { outcome: "authorized"; accessKey: string; protocol: string; receivedAt: string; statusCode: string; message: string; protNFeXml: string; responseXml: string }
  | {
      outcome: "cancelled";
      accessKey: string;
      /** Protocolo da autorização, quando a resposta traz. */
      protocol: string | null;
      receivedAt: string | null;
      statusCode: string;
      message: string;
      protNFeXml: string | null;
      cancellation: { protocol: string | null; registeredAt: string | null; procEventoXml: string | null };
      responseXml: string;
    }
  | {
      /** cStat 217: a nota NÃO consta na SEFAZ. Só isto permite liberar o número. */
      outcome: "absent";
      statusCode: "217";
      message: string;
      responseXml: string;
    }
  | { outcome: "denied"; statusCode: string; message: string; responseXml: string }
  | { outcome: "unknown"; reason: NfceUncertainReason; statusCode: string | null; message: string | null; responseXml: string | null };

export type NfceServiceState = "online" | "paused" | "offline" | "unreachable" | "unconfigured";
export type NfceServiceStatusResult = {
  environment: NfceEnvironment;
  state: NfceServiceState;
  /** cStat: 107 em operação, 108 paralisado momentaneamente, 109 paralisado sem previsão. */
  statusCode: string | null;
  message: string | null;
  checkedAt: string;
};

export type NfceCancelEventInput = {
  environment: NfceEnvironment;
  cnpj: string;
  accessKey: string;
  /** nProt da autorização. */
  protocol: string;
  /** Justificativa de 15 a 255 caracteres. */
  reason: string;
  occurredAt: Date;
  /** nSeqEvento; 1 quando ausente. */
  sequence?: number;
};
export type NfceCancelResult =
  | {
      /** cStat 135 ou 155 (registrado) ou 573 (já estava registrado). */
      outcome: "cancelled";
      statusCode: string;
      message: string;
      protocol: string | null;
      registeredAt: string | null;
      /** <procEventoNFe> = evento assinado + retEvento. */
      procEventoXml: string | null;
      responseXml: string;
    }
  | { outcome: "rejected"; statusCode: string; message: string; responseXml: string }
  | { outcome: "unknown"; reason: NfceUncertainReason; statusCode: string | null; message: string | null; responseXml: string | null };

// ---------------------------------------------------------------------------------------------------------------
// DANFE NFC-e
// ---------------------------------------------------------------------------------------------------------------

export type DanfeNfceItem = { lineNumber: number; code: string; description: string; quantity: number; unit: string; unitPriceCents: number; totalCents: number };
export type DanfeNfcePayment = { tPag: string; label: string; amountCents: number };
export type DanfeNfceData = {
  environment: NfceEnvironment;
  emitter: NfceEmitter;
  series: number;
  number: number;
  accessKey: string;
  issuedAt: string;
  items: DanfeNfceItem[];
  productsCents: number;
  otherCents: number;
  discountCents: number;
  totalCents: number;
  payments: DanfeNfcePayment[];
  changeCents: number;
  consumerCpf: string | null;
  /** CNPJ do cliente (14 números), quando a nota foi emitida para empresa. Nunca vem junto com consumerCpf. */
  consumerCnpj?: string | null;
  /** Nome do cliente impresso na nota (xNome). Em nota de teste o XML traz o texto oficial, que não é nome: fica null. */
  consumerName?: string | null;
  protocol: string | null;
  authorizedAt: string | null;
  /** Texto do QR Code (conteúdo de <qrCode>). */
  qrCodeUrl: string;
  urlChave: string;
  cancelled: boolean;
  /** infCpl da nota (ex.: referência da reserva), quando houver. */
  additionalInfo?: string | null;
};

// ---------------------------------------------------------------------------------------------------------------
// Assinaturas (o ./index.ts implementa cada uma com exatamente este tipo)
// ---------------------------------------------------------------------------------------------------------------

/** Chave de acesso de 44 dígitos, com o dígito verificador. */
export type BuildAccessKey = (input: NfceAccessKeyInput) => string;
/** Monta a <NFe> ainda sem assinatura; a chave devolvida é a do atributo Id de infNFe. */
export type BuildNfceXml = (input: NfceBuildInput) => { xml: string; accessKey: string };
/** Assina infNFe (xmldsig, rsa-sha1, C14N 1.0) e devolve a <NFe> com <Signature> como último filho. */
export type SignNfceXml = (xml: string, certificate: NfceCertificate) => string;
/** Texto do QR Code. digestValue (DigestValue da assinatura) só é usado nas versões que o exigem. */
export type BuildQrCodeUrl = (input: { accessKey: string; environment: NfceEnvironment; qr: NfceQrConfig; digestValue?: string }) => string;
/** Insere <infNFeSupl> (qrCode e urlChave) entre infNFe e Signature, sem invalidar a assinatura. */
export type AppendSupplement = (signedXml: string, supplement: { qrCode: string; urlChave: string }) => string;
/** NFeAutorizacao4 síncrono (indSinc=1), um documento por lote. Nunca lança por resposta da SEFAZ: devolve o resultado tipado. */
export type AuthorizeNfce = (signedXml: string, certificate: NfceCertificate, environment: NfceEnvironment,
  options?: { lotId?: string; timeoutMs?: number }) => Promise<NfceAuthorizationResult>;
/** NFeConsultaProtocolo4 pela chave. É a única saída de uma resposta incerta. */
export type QueryNfceProtocol = (accessKey: string, certificate: NfceCertificate, environment: NfceEnvironment,
  options?: { timeoutMs?: number }) => Promise<NfceProtocolQueryResult>;
/** NFeStatusServico4. Sem certificate, a implementação usa o certificado configurado (e devolve "unconfigured" se faltar). */
export type NfceServiceStatus = (environment: NfceEnvironment, certificate?: NfceCertificate) => Promise<NfceServiceStatusResult>;
/** Monta o <evento> 110111 (cancelamento) ainda sem assinatura. */
export type BuildCancelEvent = (input: NfceCancelEventInput) => { xml: string; eventId: string };
/** Assina o evento e envia por NFeRecepcaoEvento4. */
export type SendCancelEvent = (eventXml: string, certificate: NfceCertificate, environment: NfceEnvironment,
  options?: { timeoutMs?: number }) => Promise<NfceCancelResult>;
/** Lê a resposta de autorização já recebida (texto do corpo SOAP). signedXml entra para montar o nfeProc. */
export type ParseAuthorizationResponse = (responseXml: string, expectedAccessKey: string, signedXml: string) => NfceAuthorizationResult;
export type ParseProtocolQueryResponse = (responseXml: string, expectedAccessKey: string) => NfceProtocolQueryResult;
export type ParseServiceStatusResponse = (responseXml: string, environment: NfceEnvironment) => NfceServiceStatusResult;
export type ParseCancelResponse = (responseXml: string, expectedAccessKey: string, signedEventXml: string) => NfceCancelResult;
/** <nfeProc versao="4.00"> = NFe assinada + protNFe. */
export type BuildNfeProc = (signedXml: string, protNFeXml: string) => string;
/** Extrai do nfeProc (ou da NFe assinada) os dados do DANFE. */
export type ParseDanfeNfce = (nfeProcXml: string, options?: { cancelled?: boolean }) => DanfeNfceData;
/** DANFE NFC-e em PDF (bobina de 80 mm). Aceita o nfeProc em texto ou os dados já extraídos. */
export type RenderDanfeNfcePdf = (source: string | DanfeNfceData, options?: { cancelled?: boolean }) => Promise<Uint8Array>;

export type NfceCore = {
  buildAccessKey: BuildAccessKey;
  buildNfceXml: BuildNfceXml;
  signNfceXml: SignNfceXml;
  buildQrCodeUrl: BuildQrCodeUrl;
  appendSupplement: AppendSupplement;
  authorizeNfce: AuthorizeNfce;
  queryNfceProtocol: QueryNfceProtocol;
  nfceServiceStatus: NfceServiceStatus;
  buildCancelEvent: BuildCancelEvent;
  sendCancelEvent: SendCancelEvent;
  parseAuthorizationResponse: ParseAuthorizationResponse;
  parseProtocolQueryResponse: ParseProtocolQueryResponse;
  parseServiceStatusResponse: ParseServiceStatusResponse;
  parseCancelResponse: ParseCancelResponse;
  buildNfeProc: BuildNfeProc;
  parseDanfeNfce: ParseDanfeNfce;
  renderDanfeNfcePdf: RenderDanfeNfcePdf;
};

// ---------------------------------------------------------------------------------------------------------------
// Conteúdo cifrado de gestao.nfce_documents.sealed_payload (ver ./sealed-payload.server.ts)
// ---------------------------------------------------------------------------------------------------------------

export type NfceSealedItem = {
  lineNumber: number;
  category: ConsumptionCategory;
  productId: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  catalogVersion: string;
  catalogSourceRow: number;
  unit: string;
  ncm: string;
  cest: string | null;
  cfop: string;
  icmsOrigin: string;
  csosn: string;
  pisCst: string;
  cofinsCst: string;
  otherCents?: number;
};
/**
 * Tudo o que é sensível ou grande fica aqui, cifrado. Cada transição grava o objeto inteiro de novo e o
 * histórico (gestao.nfce_document_events) guarda uma cópia de cada versão.
 */
export type NfceSealedPayload = {
  version: 1;
  /**
   * Documento do cliente, só dígitos: cpf (11) OU cnpj (14), nunca os dois; cpf null e sem cnpj = não identificado.
   * name é o nome que a pessoa informou para a nota. As notas gravadas antes do CNPJ só têm { cpf }.
   */
  consumer: { cpf: string | null; cnpj?: string | null; name?: string | null; email?: string | null; phone?: string | null };
  /** Retrato da conta no instante da emissão. */
  account: { id: string; version: number; paidAt: string | null; paymentMethod: string | null; paidCents: number; suiteLabel?: string | null };
  items: NfceSealedItem[];
  payments: NfcePaymentInput[];
  /** Instante usado em dhEmi (ISO com fuso). */
  issuedAt?: string;
  /** <NFe> assinada, com infNFeSupl: gravada ANTES do envio. */
  signedXml?: string;
  /** Última resposta da autorização (corpo SOAP), quando houve. */
  authorizationResponseXml?: string | null;
  /** Última resposta da consulta de protocolo, quando houve. */
  queryResponseXml?: string | null;
  /** <nfeProc>: existe a partir de "issued". */
  nfeProcXml?: string;
  cancellation?: {
    reason: string | null;
    /** <evento> assinado, gravado antes do envio. */
    eventXml?: string | null;
    procEventoXml?: string | null;
    protocol?: string | null;
    registeredAt?: string | null;
    responseXml?: string | null;
  };
};
