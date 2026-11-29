import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { archivedInvoiceParticipants, sealFiscalPayload } from "./invoice.server";

const scope = { property_id: "synthetic-property", reservation_external_id: "synthetic-reservation" };
const xml = `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${"1".repeat(50)}"><emit><xNome>Prestador Sintético</xNome></emit><DPS><infDPS><toma><xNome>Tomador Sintético</xNome></toma></infDPS></DPS></infNFSe></NFSe>`;

afterEach(() => vi.unstubAllEnvs());

describe("historical issued note names", () => {
  it("reads participants from the sealed original and rejects the wrong property", () => {
    vi.stubEnv("FISCAL_ISSUANCE_KEY_BASE64", randomBytes(32).toString("base64"));
    const sealed_payload = sealFiscalPayload({ recipient: { document: "", name: "", email: "" },
      description: "Synthetic", competence: "2026-10-01", note: { xml, number: "1", key: "1".repeat(50) } },
    `${scope.property_id}:${scope.reservation_external_id}`);
    expect(archivedInvoiceParticipants({ ...scope, sealed_payload })).toEqual({
      providerName: "Prestador Sintético", recipientName: "Tomador Sintético",
      recipientDocumentMasked: null, guestName: null, reservationReference: null,
    });
    expect(archivedInvoiceParticipants({ ...scope, property_id: "other-property", sealed_payload })).toBeNull();
  });
});
