import {createHash} from 'node:crypto';
export const nativeContentDigest=(content: unknown):string=>createHash('sha256').update(JSON.stringify(content)).digest('hex');
