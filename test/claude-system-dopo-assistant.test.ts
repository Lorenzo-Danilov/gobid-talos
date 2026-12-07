import test from 'node:test';
import assert from 'node:assert/strict';
import { claudePrompt } from '../src/providers/anthropic.js';

const base = { model: 'claude-opus-4-8', system: 'S', turnContext: 'Contesto del turno', tools: [] } as any;

test('inline turn context follows a final user message', () => {
  const out = claudePrompt({ ...base, messages: [{ role: 'user', content: [{ type: 'text', text: 'ciao' }] }] }) as any;
  assert.equal(out.messages.at(-1).role, 'system');
  assert.doesNotMatch(JSON.stringify(out.system), /Contesto del turno/);
});

test('after an interrupted assistant reply the request ends with a user continuation (no prefill)', () => {
  for (const model of ['claude-opus-4-8', 'claude-sonnet-5-5']) {
    const out = claudePrompt({ ...base, model, messages: [
      { role: 'user', content: [{ type: 'text', text: 'ciao' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'risposta parziale' }] },
    ] }) as any;
    const roles = out.messages.filter((m: any) => m.role !== 'system').map((m: any) => m.role);
    assert.deepEqual(roles, ['user', 'assistant', 'user']);
    assert.match(JSON.stringify(out.messages), /risposta precedente si e' interrotta/);
    assert.match(JSON.stringify(out), /Contesto del turno/);
    out.messages.forEach((m: any, i: number) => { if (m.role === 'system') assert.equal(out.messages[i - 1].role, 'user'); });
  }
});

test('an interrupted tool call keeps tool pairing and still ends with a user turn', () => {
  const out = claudePrompt({ ...base, model: 'claude-sonnet-5-5', messages: [
    { role: 'user', content: [{ type: 'text', text: 'ciao' }] },
    { role: 'assistant', content: [{ type: 'tool_call', id: 't1', name: 'bash', input: {} }] },
  ] }) as any;
  const last = out.messages.filter((m: any) => m.role !== 'system').at(-1);
  assert.equal(last.role, 'user');
  assert.ok(JSON.stringify(out.messages).includes('tool_result'));
});
