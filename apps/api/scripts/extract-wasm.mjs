// Writes the WebAssembly modules hash-wasm embeds as base64 to src/adapters/wasm/, where the Worker
// imports them. Run it after a hash-wasm upgrade: node apps/api/scripts/extract-wasm.mjs
import { writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import { argon2id, blake2b } from 'hash-wasm';

const { WebAssembly } = globalThis;
const compile = WebAssembly.compile;
const save = async (name, run) => {
  WebAssembly.compile = (bytes) => {
    writeFileSync(new URL(`../src/adapters/wasm/${name}.wasm`, import.meta.url), bytes);
    return compile(bytes);
  };
  await run();
};
await save('blake2b', () => blake2b('x'));
const params = { parallelism: 1, iterations: 1, memorySize: 8, hashLength: 32 };
await save('argon2', () => argon2id({ password: 'x', salt: new Uint8Array(16), ...params }));
