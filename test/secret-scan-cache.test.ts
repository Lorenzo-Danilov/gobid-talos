import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {projectSecretValues} from '../src/core/secrets.js';

const KEY_A='Prova1Segreto_AAAAAAAA', KEY_B='Prova1Segreto_BBBBBBBB', KEY_C='Prova1Segreto_CCCCCCCC';

test('cached .env scan still covers rotated, new, nested and removed secrets immediately', () => {
 const root = mkdtempSync(join(tmpdir(), 'talos-secrets-'));
 writeFileSync(join(root, '.env'), `API_KEY=${KEY_A}\n`);
 assert.deepEqual(projectSecretValues([root]), [KEY_A]);
 assert.deepEqual(projectSecretValues([root]), [KEY_A], 'nessun cambiamento: stesso risultato dalla cache');

 writeFileSync(join(root, '.env'), `API_KEY=${KEY_B}\n`);
 assert.deepEqual(projectSecretValues([root]), [KEY_B]);

 writeFileSync(join(root, '.env.tmp'), `API_KEY=${KEY_C}\n`); renameSync(join(root, '.env.tmp'), join(root, '.env'));
 assert.deepEqual(projectSecretValues([root]), [KEY_C]);

 mkdirSync(join(root, 'apps', 'web'), {recursive: true});
 writeFileSync(join(root, 'apps', 'web', '.env.local'), `TOKEN=${KEY_A}\n`);
 assert.deepEqual(new Set(projectSecretValues([root])), new Set([KEY_C, KEY_A]));

 writeFileSync(join(root, 'apps', 'web', '.env.local'), `TOKEN=${KEY_B}\n`);
 assert.deepEqual(new Set(projectSecretValues([root])), new Set([KEY_C, KEY_B]));

 rmSync(join(root, 'apps', 'web', '.env.local'));
 assert.deepEqual(projectSecretValues([root]), [KEY_C]);
});

test('a project folder that does not exist yet is scanned once it appears', () => {
 const parent = mkdtempSync(join(tmpdir(), 'talos-secrets-missing-')), root = join(parent, 'progetto');
 assert.deepEqual(projectSecretValues([root]), []);
 mkdirSync(root); writeFileSync(join(root, '.env'), `SECRET=${KEY_A}\n`);
 assert.deepEqual(projectSecretValues([root]), [KEY_A]);
});

test('skipped folders stay skipped and template files are not secrets', () => {
 const root = mkdtempSync(join(tmpdir(), 'talos-secrets-skip-'));
 mkdirSync(join(root, 'node_modules', 'pkg'), {recursive: true});
 writeFileSync(join(root, 'node_modules', 'pkg', '.env'), `KEY=${KEY_A}\n`);
 writeFileSync(join(root, '.env.example'), `KEY=${KEY_B}\n`);
 assert.deepEqual(projectSecretValues([root]), []);
});
