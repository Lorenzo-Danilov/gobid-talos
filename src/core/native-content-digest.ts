import {createHash} from 'node:crypto';
import type {ContentPart} from './types.js';
export const nativeContentDigest=(content:readonly ContentPart[]):string=>createHash('sha256').update(JSON.stringify(content)).digest('hex');
