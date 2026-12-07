import { test } from "node:test";
import assert from "node:assert/strict";
import { discoverProviderModels } from "../src/providers/custom-models.js";

test("external services and company gateways receive their own endpoint and API key", async () => {
  for (const [endpoint, expected] of [["https://openrouter.ai", "https://openrouter.ai/api/v1/models"],
    ["https://llm.company.internal/gateway/v1", "https://llm.company.internal/gateway/v1/models"]]) {
    let requests = 0;
    const models = await discoverProviderModels(endpoint!, "company-test-key", (async (url, init) => {
      requests++;
      assert.equal(String(url), expected);
      assert.equal(init?.redirect, "error");
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer company-test-key");
      return Response.json({ data: [{ id: "vendor/chat-model" }, { id: "private-model" }, { id: "private-model" }, { id: "bad id" }, null] });
    }) as typeof fetch);
    assert.equal(requests, 1);
    assert.deepEqual(models, ["vendor/chat-model", "private-model"]);
  }
});

test("missing discovery or authentication errors allow manual model entry without leaking response content", async () => {
  for (const status of [401, 403, 404, 500]) {
    assert.deepEqual(await discoverProviderModels("https://company.internal/v1", "secret", (async () => new Response("private response body", { status })) as typeof fetch), []);
  }
  assert.deepEqual(await discoverProviderModels("https://company.internal/v1", "", (async () => Response.json({ notModels: [] })) as typeof fetch), []);
  assert.deepEqual(await discoverProviderModels("https://company.internal/v1", "", (async () => { throw new Error("private credentials"); }) as typeof fetch), []);
});
