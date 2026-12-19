import type {
  EngineMode,
  RemoteEngineConfig,
  UsiBestMove,
  UsiInfo,
} from '@kifu-analyzer/shared';

export interface EvalDownloadProgress {
  file: string;
  url: string;
  loaded: number;
  total: number;
  cached: boolean;
}

export interface EngineInitOptions {
  threads: number;
  hashMb: number;
  multiPv: number;
  fvScale: number;
  engineUrl?: string;
  evalDirUrl?: string;
  cacheName?: string;
  wsUrl?: string;
  onProgress?: (progress: EvalDownloadProgress) => void;
  onStatus?: (phase: string) => void;
  onRawLog?: (direction: 'in' | 'out', line: string) => void;
  onError?: (err: Error) => void;
}

export interface SearchParams {
  position: string;
  multiPv?: number;
  depth?: number;
  movetime?: number;
  nodes?: number;
  infinite?: boolean;
  onInfo?: (info: UsiInfo) => void;
}

export interface EngineInitResult {
  name: string;
  author: string;
  remoteConfig?: RemoteEngineConfig;
}

export interface IEngineClient {
  readonly mode: EngineMode;
  engineName: string;
  engineAuthor: string;
  ready: boolean;
  init(options: EngineInitOptions): Promise<EngineInitResult>;
  search(params: SearchParams): Promise<UsiBestMove>;
  stop(): Promise<UsiBestMove | null>;
  terminate(): void;
}

export function getEngineMode(): EngineMode {
  return import.meta.env.VITE_ENGINE_MODE === 'remote' ? 'remote' : 'wasm';
}

export function getRemoteWsUrl(): string {
  const configured = import.meta.env.VITE_ENGINE_WS_URL?.trim();
  if (configured) return configured;
  if (typeof window === 'undefined') return 'ws://127.0.0.1:3000/api/usi';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api/usi`;
}
