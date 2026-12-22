import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_USER_GUIDE, DIVE_CHAT_GUIDANCE, withDiveChat } from "../src/core/user-guide.js";
import { parseRpcProfile } from "../src/rpc/server.js";

test("il profilo Dive della chat aggiunge la guida al PC senza la cornice vocale", () => {
  const config = withDiveChat({ turnSystem: "base", userGuide: { ...DEFAULT_USER_GUIDE, enabled: true } });
  assert.equal(config.turnSystem, `base\n\n${DIVE_CHAT_GUIDANCE}`);
  assert.equal(config.userGuide?.enabled, false);
  assert.match(DIVE_CHAT_GUIDANCE, /Computer Use is already allowed/);
  assert.equal(withDiveChat({}).turnSystem, DIVE_CHAT_GUIDANCE);
});

test("profile del configure RPC: talos o dive", () => {
  assert.equal(parseRpcProfile("dive"), "dive");
  assert.equal(parseRpcProfile("talos"), "talos");
  assert.equal(parseRpcProfile("boh"), null);
  assert.equal(parseRpcProfile(undefined), null);
});
