// Workers refuse to compile WebAssembly at run time, which is how hash-wasm loads its embedded
// modules. Wrangler compiles the same modules at build time instead (./wasm, extracted by
// scripts/extract-wasm.mjs), and this hands them over when hash-wasm asks for a compile.
// test/adapters/precompiled-wasm.test.ts fails if a hash-wasm upgrade changes the modules.
import argon2 from './wasm/argon2.wasm';
import blake2b from './wasm/blake2b.wasm';

/** Keyed by size in bytes: all there is to tell the two apart by once they are compiled. */
export const PRECOMPILED: ReadonlyMap<number, WebAssembly.Module> = new Map([
  [6660, argon2],
  [7442, blake2b],
]);

/** Worker-only: call once, before the first password is hashed. */
export function usePrecompiledWasm(): void {
  const compile = WebAssembly.compile;
  WebAssembly.compile = async (bytes) => PRECOMPILED.get(bytes.byteLength) ?? compile(bytes);
}
