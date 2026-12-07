import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { decodeModPng } from '../src/tui/mod-png.js';
import { renderModImage } from '../src/tui/mod-pane-raster.js';
import { ModGraphics } from '../src/plugins/mod-graphics.js';
import { withModClients } from '../src/plugins/mod-client-pane.js';
import { jsx, type ModUiElement } from '../src/plugins/mod-ui-tree.js';
import { withModApiEvents } from '../src/plugins/mod-api-events.js';
import type { ExtensionPane } from '../src/extensions/types.js';

function chunk(name: string, body = Buffer.alloc(0)): Buffer {
  const bytes = Buffer.concat([Buffer.from(name), body]);
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  length.writeUInt32BE(body.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, bytes, checksum]);
}
function png(width: number, height: number, kind: number, depth: number, raw: number[], extra: Buffer[] = [], interlace = 0): Buffer {
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4);
  header[8] = depth; header[9] = kind; header[12] = interlace;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), ...extra, chunk('IDAT', deflateSync(Buffer.from(raw))), chunk('IEND')]);
}
test('PNG handles RGBA, grayscale, palette transparency, 16 bit and Adam7 without dependencies', () => {
  const rgba = png(2, 1, 6, 8, [0, 255, 0, 0, 255, 0, 0, 255, 255]);
  assert.deepEqual([...decodeModPng(rgba).rgba], [255, 0, 0, 255, 0, 0, 255, 255]);
  const rendered = renderModImage({ columns: 2, rows: 1, alt: 'fallback', source: { png: rgba.toString('base64') } }, 2).join('');
  assert.throws(()=>renderModImage({columns:1,rows:1,alt:'bad',source:{png:rgba.toString('base64'),rgba:''}},1),/Sorgente Image/);
  assert.match(rendered, /48;2;255;0;0m/); assert.match(rendered, /48;2;0;0;255m/);
  assert.deepEqual([...decodeModPng(png(2, 1, 0, 1, [0, 0b01000000])).rgba], [0, 0, 0, 255, 255, 255, 255, 255]);
  const palette = [chunk('PLTE', Buffer.from([255, 0, 0, 0, 255, 0])), chunk('tRNS', Buffer.from([0, 255]))];
  assert.deepEqual([...decodeModPng(png(2, 1, 3, 1, [0, 0b01000000], palette)).rgba], [255, 0, 0, 0, 0, 255, 0, 255]);
  assert.deepEqual([...decodeModPng(png(1, 1, 0, 16, [0, 255, 255])).rgba], [255, 255, 255, 255]);
  assert.deepEqual([...decodeModPng(png(1, 1, 6, 8, [0, 4, 5, 6, 255], [], 1)).rgba], [4, 5, 6, 255]);
  assert.deepEqual([...decodeModPng(png(2, 2, 0, 8, [0, 10, 0, 20, 0, 30, 40], [], 1)).rgba].filter((_, i) => i % 4 === 0), [10, 20, 30, 40]);
});
test('PNG unfilters all five scanline filters and rejects corrupt, oversized and incomplete images', () => {
  for (let filter = 0; filter < 5; filter++) {
    const raw = [0, 10, 20, filter, 30, 30];
    const expected = [30, filter === 0 || filter === 2 ? 30 : 60];
    if (filter === 2) expected.splice(0, 2, 40, 50);
    if (filter === 3) expected.splice(0, 2, 35, 57);
    if (filter === 4) expected.splice(0, 2, 40, 70);
    const decoded = decodeModPng(png(2, 2, 0, 8, raw));
    assert.deepEqual([decoded.rgba[8], decoded.rgba[12]], expected);
  }
  const valid = png(1, 1, 6, 8, [0, 1, 2, 3, 255]);
  const corrupt = Buffer.from(valid); corrupt[corrupt.length - 1]! ^= 1;
  assert.throws(() => decodeModPng(corrupt), /PNG/);
  assert.throws(() => decodeModPng(valid.subarray(0, valid.length - 12)), /PNG/);
  assert.throws(() => decodeModPng(png(3000, 1, 0, 8, [0, 1])), /PNG/);
  assert.throws(() => decodeModPng(png(1, 1, 0, 8, new Array(10000).fill(0))));
});
function cells(character: string): string {
  const data = Buffer.alloc(12); data.writeUInt32LE(character.charCodeAt(0)); data.writeUInt32LE(0x1000000, 4); data.writeUInt32LE(0x1000000, 8); return data.toString('base64');
}
test('ui.blit updates only mounted owned graphics, coalesces frames and does not rerun ui.render', async () => {
  const life = new AbortController(), owner = new ModGraphics(life.signal), foreign = new ModGraphics(life.signal);
  let renders = 0, changes = 0, show = true;
  let invalidate = () => {};
  const base: ExtensionPane = {
    id: 'test:pane', title: 'Test', signal: life.signal,
    render: async () => { renders++; return show ? owner.own(jsx('Raster', { key: 'frame', columns: 1, rows: 1, cells: cells('A') })) : null; },
    invoke: async () => {}, subscribe: listener => { invalidate = listener; return () => {}; }, close: () => life.abort(),
  };
  const pane = withModClients(base, { component: 'Pane', requestId: 'pane' });
  pane.subscribe(() => changes++);
  assert.ok(owner.blit({ requestId: 'pane', key: 'frame', cells: cells('B') }).deny);
  await pane.render(20, 10);
  assert.ok(foreign.blit({ requestId: 'pane', key: 'frame', cells: cells('B') }).deny);
  assert.ok(owner.blit({ requestId: 'pane', key: 'frame', columns: 2, cells: cells('B') }).deny);
  assert.ok(owner.blit({ requestId: 'pane', key: 'frame', cells: cells('\x1b') }).deny);
  assert.deepEqual(owner.blit({ requestId: 'pane', key: 'frame', cells: cells('B') }), {});
  assert.deepEqual(owner.blit({ requestId: 'pane', key: 'frame', cells: cells('C') }), {});
  const frame = await pane.render(20, 10) as ModUiElement;
  assert.equal(frame.props.cells, cells('C')); assert.equal(renders, 1); assert.equal(changes, 2);
  show = false; invalidate(); await pane.render(20, 10);
  assert.ok(owner.blit({ requestId: 'pane', key: 'frame', cells: cells('D') }).deny);
  pane.close(); assert.throws(() => owner.blit({ requestId: 'pane', key: 'frame', cells: cells('D') }));
});
test('ui.blit middleware can rewrite pixels but cannot change destination or graphic kind', async () => {
  let calls = 0;
  const make = (change: Record<string, unknown>) => withModApiEvents({ ui: { blit: () => { calls++; return {}; } } }, async (_event, input, next) => next({ ...input, ...change })) as any;
  await assert.rejects(make({ key: 'foreign' }).ui.blit({ requestId: 'own', key: 'frame', cells: cells('A') }), /immutabili/);
  await assert.rejects(make({ source: {} }).ui.blit({ requestId: 'own', key: 'frame', cells: cells('A') }), /immutabili/);
  assert.deepEqual(await make({ cells: cells('B') }).ui.blit({ requestId: 'own', key: 'frame', cells: cells('A') }), {});
  assert.equal(calls, 1);
});
