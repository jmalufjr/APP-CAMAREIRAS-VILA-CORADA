import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { openOperationalSnapshot, operationalSnapshotConfigured, sealOperationalSnapshot } from "./operational-snapshot.server";

describe("encrypted operational snapshots", () => {
  it("requires a dedicated server key, never a browser/public setting", () => {
    expect(operationalSnapshotConfigured({ SUPABASE_URL: "https://example.invalid",
      SUPABASE_SERVICE_ROLE_KEY: "synthetic", NEXT_PUBLIC_SNAPSHOT_KEY: randomBytes(32).toString("base64") })).toBe(false);
    expect(operationalSnapshotConfigured({ SUPABASE_URL: "https://example.invalid",
      SUPABASE_SERVICE_ROLE_KEY: "synthetic", OPERATIONAL_SNAPSHOT_KEY_BASE64: randomBytes(32).toString("base64") })).toBe(true);
  });

  it("round-trips a complete payload and rejects another property or tampering", () => {
    const key = randomBytes(32), payload = { complete: true, reservations: [{ primaryGuestName: "Pessoa Sintética" }] };
    const sealed = sealOperationalSnapshot(payload, key, "property-a:stays:scope:1");
    expect(sealed.payloadCiphertext).not.toContain("Pessoa Sintética");
    const row = { payload_hash: sealed.payloadHash, payload_ciphertext: sealed.payloadCiphertext };
    expect(openOperationalSnapshot(row, key, "property-a:stays:scope:1")).toEqual(payload);
    expect(() => openOperationalSnapshot(row, key, "property-b:stays:scope:1")).toThrow("SNAPSHOT_DECRYPTION_FAILED");
    expect(() => openOperationalSnapshot({ ...row, payload_hash: "0".repeat(64) }, key,
      "property-a:stays:scope:1")).toThrow("SNAPSHOT_DECRYPTION_FAILED");
  });
});
