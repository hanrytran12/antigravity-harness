import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { redactString, redactValue } from "../src/shared/redactor.js";

describe("SecretRedactor", () => {
  it("redacts API keys, headers, JWTs, PEM blocks (full & truncated), JSON strings, escaped quotes, and URI creds", () => {
    const samples: Array<[string, string]> = [
      ["Authorization: CustomScheme supersecret999", "supersecret999"],
      ["Cookie: session_id=abc123secret; theme=dark", "abc123secret"],
      ["Set-Cookie: sid=xyz987secret; HttpOnly", "xyz987secret"],
      ["Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.sig1234567890_", "sig1234567890_"],
      ["jwt=eyIabc12345678.eyIdef12345678.sig12345678-", "sig12345678-"],
      ["Basic dXNlcjpzZWNyZXRwYXNz", "dXNlcjpzZWNyZXRwYXNz"],
      ["key=sk-1234567890abcdef123456", "1234567890abcdef"],
      ["stripe=sk_live_1234567890abcdef1234", "sk_live_"],
      ["gho=gho_1234567890abcdefghij1234567890", "gho_"],
      ["GITHUB_TOKEN=ghp_1234567890abcdefghij1234567890", "ghp_"],
      ["google=AIzaSyA1234567890abcdefghij123456789", "AIzaSyA"],
      ["aws=AKIAIOSFODNN7EXAMPLE", "AKIAIOSFODNN7EXAMPLE"],
      ["db=postgres://admin:SuperSecret99@db.example.com:5432/app", "SuperSecret99"],
      ['DB_PASSWORD="abc\\"defSecret99" trailing', "defSecret99"],
      ['{"password":"jsonSecret1","api_key":"jsonSecret2","token":"jsonSecret3"}', "jsonSecret1"],
      ['{"password":"jsonSecret1","api_key":"jsonSecret2","token":"jsonSecret3"}', "jsonSecret2"],
      ['{"password":"jsonSecret1","api_key":"jsonSecret2","token":"jsonSecret3"}', "jsonSecret3"],
      ["-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0\n-----END PRIVATE KEY-----", "MIIEvQIBADAN"],
      ["-----BEGIN RSA PRIVATE KEY-----\ntruncatedKeyBytes123456", "truncatedKeyBytes123456"]
    ];

    for (const [raw, forbidden] of samples) {
      const cleaned = redactString(raw);
      assert.equal(cleaned.includes(forbidden), false, `secret '${forbidden}' leaked in: ${cleaned}`);
      assert.equal(cleaned.includes("REDACTED"), true, `expected REDACTED in: ${cleaned}`);
    }
  });

  it("redacts sensitive keys, handles circular graphs, Invalid Date, Error, Buffer/Uint8Array, and preserves benign fields", () => {
    const shared = { verdictKey: "run-1:iter-1:rec.json", snapshotHash: "sha256:abcdef0123456789" };
    const cyclic: Record<string, unknown> = {
      runId: "run-20261202-abc12345",
      verdictKey: "run-1:iter-1:rec.json",
      apiKey: "plain-secret-key",
      rawBuf: Buffer.from("secret-binary-token"),
      rawU8: new Uint8Array([115, 101, 99, 114, 101, 116]),
      badDate: new Date("not-a-real-date"),
      goodDate: new Date("2026-12-02T00:00:00.000Z"),
      err: new Error("failed with DB_PASSWORD=topsecret"),
      nested: { password: "my-password", authToken: "secret-tok", first: shared, second: shared },
      items: [{ clientSecret: "xyz", message: "Bearer abcdef1234567890" }]
    };
    cyclic.self = cyclic;

    const out = redactValue(cyclic);
    assert.equal(out.runId, "run-20261202-abc12345");
    assert.equal(out.verdictKey, "run-1:iter-1:rec.json");
    assert.equal(out.apiKey, "[REDACTED]");
    assert.equal(out.rawBuf, "[REDACTED_BINARY]");
    assert.equal(out.rawU8, "[REDACTED_BINARY]");
    assert.equal(out.badDate, "[Invalid Date]");
    assert.equal(out.goodDate, "2026-12-02T00:00:00.000Z");
    assert.equal((out.err as { message: string }).message.includes("topsecret"), false);
    assert.equal(out.self, "[Circular]");
    const nested = out.nested as Record<string, unknown>;
    assert.equal(nested.password, "[REDACTED]");
    assert.equal(nested.authToken, "[REDACTED]");
    assert.deepEqual(nested.first, shared);
    assert.deepEqual(nested.second, shared);
  });
});
