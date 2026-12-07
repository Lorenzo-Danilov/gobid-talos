import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { structuredHttpRequest } from '../dist/tools/http-request.js';
import { AnthropicProvider } from '../dist/providers/anthropic.js';
import { ProviderRegistry } from '../dist/providers/registry.js';
import { ToolRegistry } from '../dist/tools/registry.js';
import { registerModServices } from '../dist/tools/mod-services.js';
import { httpAuthorizationVault } from '../dist/tools/http-authorization.js';
import { buildConfig } from '../dist/core/config.js';

const root = await mkdtemp(join(tmpdir(), 'talos-http-smoke-'));
await chmod(root, 0o700);
const server = createServer((req, res) => { req.resume(); res.end('compiled-unix-response'); });
const tools = new ToolRegistry(), providers = new ProviderRegistry(), provider = new AnthropicProvider('smoke-private-key');
providers.register(provider);
const config = buildConfig({ cwd: root, model: `anthropic/${provider.models[0]}`, env: { TALOS_NO_GLOBAL_CONFIG: '1' } });
registerModServices(tools, () => providers, () => config);
const ctx = { cwd: root, tools, fsRoots: [], env: { TALOS_NO_GLOBAL_CONFIG: '1' }, sessionId: 'smoke', signal: AbortSignal.timeout(5000), confirm: async () => true };
try {
  const vault = httpAuthorizationVault(tools), remove = vault.register('smoke-plugin');
  await tools.middleware.withOrigin({ plugin: 'smoke-plugin', tier: 'user' }, async () => {
    const grant = await vault.authorize(ctx);
    assert.ok(grant);
    const response = await structuredHttpRequest({ url: 'https://api.anthropic.com/v1/models', auth: grant.handle }, ctx, async (url, options) => {
      assert.equal(url.origin, 'https://api.anthropic.com'); assert.equal(options.headers.get('x-api-key'), 'smoke-private-key');
      return new Response('echo smoke-private-key');
    });
    assert.equal(response.text, 'echo [REDACTED]');
    remove(); await assert.rejects(vault.credential(grant.handle, new URL('https://api.anthropic.com'), ctx));
  });
  console.log('PASS: compiled host authorization, opaque handle, response redaction and revocation');
  if (process.platform === 'win32') console.log('SKIP: Unix socket transport is unavailable on Windows');
  else {
    const path = join(root, 'bridge.sock');
    await new Promise(resolve => server.listen(path, resolve));
    const response = await structuredHttpRequest({ url: 'http://bridge/route', socketPath: path }, ctx);
    assert.equal(response.text, 'compiled-unix-response');
    await assert.rejects(structuredHttpRequest({ url: 'http://bridge/route', socketPath: path }, { ...ctx, env: { TALOS_SANDBOX: '1' } }));
    console.log('PASS: compiled Node Unix HTTP transport and sandbox denial');
  }
} finally {
  server.closeAllConnections();
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await rm(root, { recursive: true, force: true });
}
