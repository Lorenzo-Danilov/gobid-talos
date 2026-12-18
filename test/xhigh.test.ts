import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildConfig } from '../src/core/config.js';
import { routeEffort } from '../src/core/effort.js';
import { responsesReasoningEffort, geminiReasoningEffort, anthropicEffort } from '../src/providers/effort.js';
test('xhigh persists from env through fixed routing and Responses', () => {
 const config = buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: '1', TALOS_EFFORT: 'xhigh' } });
 assert.equal(config.effort, 'xhigh');
 assert.equal(routeEffort(config.effort, 4, true, false), 'xhigh');
 assert.equal(routeEffort(config.effort, 4, true, true), 'low');
 assert.equal(responsesReasoningEffort('gpt-6-astra', config.effort, {}), 'xhigh');
 assert.equal(geminiReasoningEffort('xhigh'), 'high');
 assert.deepEqual(anthropicEffort('xhigh'), { output_config: { effort: 'high' }, thinking: { type: 'adaptive', display: 'summarized' } });
});
