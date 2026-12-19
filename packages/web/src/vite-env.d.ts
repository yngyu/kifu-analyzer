/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ENGINE_MODE?: 'wasm' | 'remote';
  readonly VITE_ENGINE_WS_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
