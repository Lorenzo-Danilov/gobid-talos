'use strict';

const crypto = require('node:crypto');

const EXTENSION_ID = 'io.gobidgroup.mcp.reactive-control/0.1';
const MAGIC = Buffer.from('RAC1');
const VERSION = 1;
const HEADER_BYTES = 52;

const MESSAGE_TYPES = Object.freeze({
  OBS_KEYFRAME: 1,
  OBS_DELTA: 2,
  ACTION_START: 3,
  ACTION_CHUNK: 4,
  ACTION_REVOKE: 5,
  ACK: 6,
  SAFETY_STOP: 7,
});
const MESSAGE_NAMES = Object.freeze(Object.fromEntries(
  Object.entries(MESSAGE_TYPES).map(([name, value]) => [value, name]),
));

const SERVER_CAPABILITIES = Object.freeze({
  extension: EXTENSION_ID,
  version: VERSION,
  transport: ['node-ipc'],
  framing: ['rac-binary-v1'],
  observation: ['keyframe', 'delta', 'checkpoint', 'revoke'],
  actionRateHz: 30,
  observationRateHz: 5,
  maxActionHorizonMs: 200,
  maxLeaseMs: 250,
  strictObservationMaxAgeMs: 450,
  cumulativeAck: true,
  checksum: 'crc32',
  duplexObservations: false,
});

let crcTable = null;
function tableCrc32() {
  if (crcTable) return crcTable;
  crcTable = Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    }
    return value >>> 0;
  });
  return crcTable;
}

function crc32(value) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value || '');
  const table = tableCrc32();
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ table[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

function sessionDigest(sessionId) {
  return crypto.createHash('sha256').update(String(sessionId || '')).digest().subarray(0, 16);
}

function safeBigInt(value, name) {
  try {
    const parsed = BigInt(value || 0);
    if (parsed < 0n || parsed > 0xffffffffffffffffn) throw new RangeError(name);
    return parsed;
  } catch (_) {
    throw new TypeError(`${name || 'value'} non valido`);
  }
}

function encodeFrame(input = {}) {
  const type = typeof input.type === 'string' ? MESSAGE_TYPES[input.type] : Number(input.type);
  if (!MESSAGE_NAMES[type]) throw new TypeError('RAC_MESSAGE_TYPE_INVALID');
  const payload = Buffer.isBuffer(input.payload) ? input.payload : Buffer.from(String(input.payload || ''), 'utf8');
  if (payload.length > 16 * 1024 * 1024) throw new RangeError('RAC_PAYLOAD_TOO_LARGE');
  const header = Buffer.alloc(HEADER_BYTES);
  MAGIC.copy(header, 0);
  header.writeUInt8(VERSION, 4);
  header.writeUInt8(type, 5);
  header.writeUInt16BE(Number(input.flags || 0) & 0xffff, 6);
  header.writeUInt32BE(Number(input.sequence || 0) >>> 0, 8);
  header.writeBigUInt64BE(safeBigInt(input.monotonicUs, 'monotonicUs'), 12);
  header.writeBigUInt64BE(safeBigInt(input.observationId, 'observationId'), 20);
  header.writeUInt32BE(payload.length >>> 0, 28);
  header.writeUInt32BE(crc32(payload), 32);
  sessionDigest(input.sessionId).copy(header, 36);
  return Buffer.concat([header, payload]);
}

function decodeFrame(value, expected = {}) {
  const frame = Buffer.isBuffer(value) ? value : Buffer.from(value || '');
  if (frame.length < HEADER_BYTES) return { ok: false, code: 'RAC_FRAME_TRUNCATED' };
  if (!frame.subarray(0, 4).equals(MAGIC)) return { ok: false, code: 'RAC_FRAME_MAGIC' };
  if (frame.readUInt8(4) !== VERSION) return { ok: false, code: 'RAC_FRAME_VERSION' };
  const type = frame.readUInt8(5);
  if (!MESSAGE_NAMES[type]) return { ok: false, code: 'RAC_FRAME_TYPE' };
  const payloadLength = frame.readUInt32BE(28);
  if (frame.length !== HEADER_BYTES + payloadLength) return { ok: false, code: 'RAC_FRAME_LENGTH' };
  const payload = frame.subarray(HEADER_BYTES);
  if (crc32(payload) !== frame.readUInt32BE(32)) return { ok: false, code: 'RAC_FRAME_CHECKSUM' };
  if (expected.sessionId && !frame.subarray(36, 52).equals(sessionDigest(expected.sessionId))) {
    return { ok: false, code: 'RAC_FRAME_SESSION' };
  }
  const observationId = frame.readBigUInt64BE(20).toString();
  if (expected.observationId && String(expected.observationId) !== observationId) {
    return { ok: false, code: 'STALE_OBSERVATION' };
  }
  return {
    ok: true,
    type: MESSAGE_NAMES[type],
    typeId: type,
    flags: frame.readUInt16BE(6),
    sequence: frame.readUInt32BE(8),
    monotonicUs: frame.readBigUInt64BE(12),
    observationId,
    payload,
    checksum: frame.readUInt32BE(32),
  };
}

function negotiateCapabilities(client = {}) {
  const extension = String(client.extension || EXTENSION_ID);
  if (extension !== EXTENSION_ID) return { ok: false, code: 'RAC_EXTENSION_UNSUPPORTED' };
  const requestedTransports = Array.isArray(client.transport) ? client.transport : ['node-ipc'];
  const transport = SERVER_CAPABILITIES.transport.find((item) => requestedTransports.includes(item));
  if (!transport) return { ok: false, code: 'RAC_TRANSPORT_UNSUPPORTED' };
  return { ok: true, ...SERVER_CAPABILITIES, transport };
}

module.exports = {
  EXTENSION_ID, VERSION, HEADER_BYTES, MESSAGE_TYPES, SERVER_CAPABILITIES,
  crc32, encodeFrame, decodeFrame, negotiateCapabilities,
};
