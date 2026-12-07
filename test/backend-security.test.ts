import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBackend } from "../src/backend/server.js";
import { buildBackendConfig } from "../src/backend/config.js";

test("local backend denies remote bind and defaults to no automatic tools or browser origins", () => {
  const config = buildBackendConfig({});
  assert.equal(config.autoApprove, false);
  assert.deepEqual(config.corsOrigins, []);
  assert.throws(() => buildBackendConfig({ TALOS_BACKEND_HOST: "0.0.0.0" }), /loopback/);
  assert.throws(() => buildBackendConfig({ TALOS_BACKEND_REGISTRATION_TOKEN: "short" }), /32/);
});

test("a website cannot register a local agent account; owner registration requires its secret", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-boundary-"));
  const secret = "owner-registration-test-only-token-32";
  const backend = createBackend({ TALOS_BACKEND_DATA_DIR: dir, TALOS_BACKEND_REGISTRATION_TOKEN: secret });
  await new Promise<void>(resolve => backend.server.listen(0, "127.0.0.1", resolve));
  const address = backend.server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/auth/register`;
  const body = JSON.stringify({ email: "alice@example.com", password: "local-test-password" });
  try {
    for (const headers of [{}, { Origin: "https://evil.example" },
      { Origin: "https://evil.example", "x-talos-registration-token": secret }]) {
      const response = await fetch(url, { method: "POST", body, headers });
      assert.equal(response.status, 403);
    }
    const response = await fetch(url, { method: "POST", body, headers: { "x-talos-registration-token": secret } });
    assert.equal(response.status, 201);
    assert.ok((await response.json()).token);
  } finally {
    await backend.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
