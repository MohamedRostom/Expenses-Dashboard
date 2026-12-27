import { readFileSync } from 'node:fs';
import { PRECOMPILED } from '../../src/adapters/precompiled-wasm.js';

const file = (name: string) =>
  readFileSync(new URL(`../../src/adapters/wasm/${name}.wasm`, import.meta.url));

describe('precompiled hash-wasm modules', () => {
  it('are the ones the installed hash-wasm embeds, each known by its size', async () => {
    const asked: Buffer[] = [];
    const compile = WebAssembly.compile;
    const spy = vi.spyOn(WebAssembly, 'compile').mockImplementation((bytes) => {
      asked.push(Buffer.from(bytes as Uint8Array));
      return compile(bytes);
    });
    vi.resetModules(); // hash-wasm keeps what it compiled
    const { passwordHasher } = await import('../../src/adapters/password.js');
    await passwordHasher.hash('x');
    spy.mockRestore();

    const files = [file('argon2'), file('blake2b')];
    // On a failure: node apps/api/scripts/extract-wasm.mjs, then update the sizes.
    expect(asked).toHaveLength(2);
    for (const bytes of asked) expect(files.some((f) => f.equals(bytes))).toBe(true);
    expect([...PRECOMPILED.keys()].sort()).toEqual(files.map((f) => f.byteLength).sort());
  });
});
