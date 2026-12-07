import { test } from "node:test";
import assert from "node:assert/strict";
import { environmentDeclarations } from "../src/plugins/mod-environment-source.js";

test("environment inventory accepts static names and ignores comments, strings, regexes and template text", () => {
  const source = [
    `// $.env.get('COMMENT')`, `/* $.env.set('BLOCK', 'x') */`,
    `const s="$.env.get('STRING')";`, "const t=`$.env.get('TEMPLATE') ${'text'}`;",
    `const r=/\\$.env.get('REGEX')/; if(true) /env.get('CONTROL_REGEX')/.test('x');`,
    `await $.env.get('HOME');await $.env /* comment */ .get("SERVICE_TOKEN");`,
    `await $.env.set('GIT_PAGER', 'cat');await $.env.set('GIT_PAGER',undefined);`,
  ].join("\n");
  assert.deepEqual(environmentDeclarations(source), { get: ["HOME", "SERVICE_TOKEN"], set: ["GIT_PAGER"] });
});

test("environment inventory rejects calculated, template and escaped variable names", () => {
  for (const source of [`$.env.get(name)`, `$.env.get('PREFIX_'+name)`, "$.env.get(`HOME`)", `$.env.get('HO\\u004de')`, `$.env.set(name,'x')`]) {
    assert.throws(() => environmentDeclarations(source), /nome letterale/);
  }
});

test("template interpolations inventory real calls and reject dynamic calls while literal text remains inert", () => {
  const source = "const result=`text $.env.get('FAKE') ${await $.env.get('REAL')} ${`nested ${await $.env.get('NESTED')}`}`;";
  assert.deepEqual(environmentDeclarations(source), { get: ["NESTED", "REAL"], set: [] });
  assert.throws(() => environmentDeclarations("const result=`${$.env.get(name)}`"), /nome letterale/);
  assert.deepEqual(environmentDeclarations("const result=`${/`/.test('x')} $.env.get('FAKE')`"), { get: [], set: [] });
});

test("static computed members, optional chains and trailing commas declare the actual environment names",()=>{
 const source=`$.env['get']('READ');$['env'].set('WRITE',1);$?.env?.get?.('OPTIONAL',);$?.['env']?.['set']?.('OPTIONAL_WRITE',undefined);`;
 assert.deepEqual(environmentDeclarations(source),{get:['OPTIONAL','READ'],set:['OPTIONAL_WRITE','WRITE']});
});

test("dynamic computed methods and variable names fail before plugin activation",()=>{
 for(const source of ["$.env[method]('HOME')","$.env['get'](name)","$['env'].get('HOME'+suffix)","$?.env?.get?.(name)"])
  assert.throws(()=>environmentDeclarations(source),/env.get\/set/);
 assert.deepEqual(environmentDeclarations(`const names=['env','get','HOME']; const x="$.env['get']('FAKE')";`),{get:[],set:[]});
});


test("const aliases and flat destructuring retain literal read/write declarations",()=>{
 const source=`const env=$.env;const alias=env;const read=alias.get;const {set:write}=env;read('READ');write('WRITE',undefined);const {env:other}=$;other.get('OTHER');`;
 assert.deepEqual(environmentDeclarations(source),{get:['OTHER','READ'],set:['WRITE']});
 assert.deepEqual(environmentDeclarations(`const {get,set}=$.env;get('READ');set('WRITE',1);`),{get:['READ'],set:['WRITE']});
});

test("alias calls still reject computed names, method extraction and ambiguous alias declarations",()=>{
 for(const source of [`const env=$.env;env.get(name);`,`const read=$.env.get;read('PREFIX_'+name);`,`const {get:read}=$.env;read(name);`,`let read=$.env.get;read('HOME');`,`const e=$.env;const e=$.env;e.get('HOME');`,`const e=$.env;{const e={};e.get('HOME');}`])
  assert.throws(()=>environmentDeclarations(source),/env.get\/set/);
});


test("environment aliases cannot be rebound, shadowed by parameters or passed outside the static inventory",()=>{
 for(const source of [
  `const environment=$.env;function f(environment){environment.get('OTHER');}`,
  `const environment=$.env;const f=(environment)=>environment.get('OTHER');`,
  `const environment=$.env;try{}catch(environment){environment.get('OTHER');}`,
  `const environment=$.env;let environment=other;environment.get('OTHER');`,
  `const environment=$.env;environment=other;environment.get('OTHER');`,
  `const environment=$.env;use(environment);`,
  `const read=$.env.get;const f=(read)=>read('OTHER');`,
  `const read=$.env.get;read=other;read('OTHER');`,
  `const read=$.env.get;use(read);`,
  `const read=$.env.get;read.call(null,'OTHER');`,
 ])assert.throws(()=>environmentDeclarations(source),/env.get\/set/);
 assert.deepEqual(environmentDeclarations(`const environment=$.env;environment.get('REAL');obj.environment('IGNORED');`),{get:['REAL'],set:[]});
});
