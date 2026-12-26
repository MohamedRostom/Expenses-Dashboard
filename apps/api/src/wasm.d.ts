// Wrangler turns a .wasm import into a compiled module.
declare module '*.wasm' {
  const module: WebAssembly.Module;
  export default module;
}

// @types/node declares this namespace for types only; both runtimes have the function.
declare namespace WebAssembly {
  function compile(bytes: Uint8Array): Promise<Module>;
}
