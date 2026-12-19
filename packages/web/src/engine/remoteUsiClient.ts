import type {
  ClientWsMessage,
  RemoteEngineConfig,
  ServerWsMessage,
  UsiBestMove,
  UsiInfo,
} from '@kifu-analyzer/shared';
import {
  type EngineInitOptions,
  type EngineInitResult,
  getRemoteWsUrl,
  type IEngineClient,
  type SearchParams,
} from './types';

interface PendingSearch {
  id: number;
  onInfo?: (info: UsiInfo) => void;
  resolve: (bestmove: UsiBestMove) => void;
  reject: (err: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

const KEEPALIVE_INTERVAL_MS = 25_000;

export class RemoteUsiEngineClient implements IEngineClient {
  readonly mode = 'remote' as const;

  private ws: WebSocket | null = null;
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private nextSearchId = 1;
  private activeSearch: PendingSearch | null = null;
  private activeSearchPromise: Promise<UsiBestMove> | null = null;
  private onRawLog?: (direction: 'in' | 'out', line: string) => void;
  private onError?: (err: Error) => void;
  private closedByClient = false;

  public engineName = '';
  public engineAuthor = '';
  public ready = false;
  public remoteConfig: RemoteEngineConfig | null = null;

  async init(options: EngineInitOptions): Promise<EngineInitResult> {
    this.terminate();
    this.closedByClient = false;
    this.onRawLog = options.onRawLog;
    this.onError = options.onError;

    const wsUrl = options.wsUrl ?? getRemoteWsUrl();
    options.onStatus?.('connecting');
    this.onRawLog?.('out', `connect ${wsUrl}`);

    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    try {
      const initResult = await new Promise<EngineInitResult>(
        (resolve, reject) => {
          const timeout = setTimeout(() => {
            cleanup();
            reject(
              new Error('サーバーエンジンの初期化がタイムアウトしました。'),
            );
          }, 60_000);

          const cleanup = () => {
            clearTimeout(timeout);
            ws.removeEventListener('message', handleInitMessage);
            ws.removeEventListener('error', handleInitError);
            ws.removeEventListener('close', handleInitClose);
          };

          const handleInitMessage = (event: MessageEvent<string>) => {
            const msg = this.parseServerMessage(event.data);
            if (!msg) return;

            if (msg.type === 'status') {
              options.onStatus?.(msg.phase);
            } else if (msg.type === 'ready') {
              cleanup();
              this.engineName = msg.name;
              this.engineAuthor = msg.author;
              this.remoteConfig = msg.config;
              this.ready = true;
              this.onRawLog?.(
                'in',
                `ready ${msg.name} (Threads=${msg.config.threads}, Hash=${msg.config.hashMb}MB)`,
              );
              options.onStatus?.('ready');
              resolve({
                name: msg.name,
                author: msg.author,
                remoteConfig: msg.config,
              });
            } else if (msg.type === 'error') {
              cleanup();
              reject(new Error(msg.message));
            }
          };

          const handleInitError = () => {
            cleanup();
            reject(new Error('解析サーバーへの WebSocket 接続に失敗しました。'));
          };

          const handleInitClose = (ev: CloseEvent) => {
            cleanup();
            reject(
              new Error(
                ev.reason
                  ? `解析サーバー接続が閉じられました: ${ev.reason}`
                  : '解析サーバーとの接続が切断されました。',
              ),
            );
          };

          ws.addEventListener('message', handleInitMessage);
          ws.addEventListener('error', handleInitError);
          ws.addEventListener('close', handleInitClose);
        },
      );

      ws.addEventListener('message', (event: MessageEvent<string>) => {
        const msg = this.parseServerMessage(event.data);
        if (!msg) return;
        this.handleRuntimeMessage(msg);
      });

      ws.addEventListener('close', (ev: CloseEvent) => {
        if (this.closedByClient || this.ws !== ws) return;
        this.handleDisconnect(
          new Error(
            ev.reason
              ? `サーバー接続が終了しました: ${ev.reason}`
              : 'サーバーとの接続が切断されました。',
          ),
        );
      });

      ws.addEventListener('error', () => {
        if (this.closedByClient || this.ws !== ws) return;
        this.handleDisconnect(new Error('サーバー通信エラーが発生しました。'));
      });

      this.keepaliveTimer = setInterval(() => {
        if (this.ws === ws && ws.readyState === WebSocket.OPEN) {
          this.sendJson({ type: 'ping' });
        }
      }, KEEPALIVE_INTERVAL_MS);

      return initResult;
    } catch (err) {
      this.terminate();
      throw err;
    }
  }

  async search(params: SearchParams): Promise<UsiBestMove> {
    if (!this.ready || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('サーバーエンジンが接続されていません');
    }

    if (this.activeSearchPromise) {
      await this.stop();
    }

    if (!this.ready || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('サーバーエンジンが接続されていません');
    }

    const id = this.nextSearchId++;
    const position = params.position.trim().replace(/^position\s+/, '');

    const searchMsg: ClientWsMessage = {
      type: 'search',
      id,
      position,
      multiPv: params.multiPv,
      depth: params.depth,
      movetime: params.movetime,
      nodes: params.nodes,
      infinite: params.infinite,
    };

    const timeoutMs = params.infinite
      ? 0
      : Math.max(120_000, (params.movetime ?? 0) + 30_000);

    const promise = new Promise<UsiBestMove>((resolve, reject) => {
      const pending: PendingSearch = {
        id,
        onInfo: params.onInfo,
        resolve: (bestmove) => {
          if (pending.timer) clearTimeout(pending.timer);
          resolve(bestmove);
        },
        reject: (err) => {
          if (pending.timer) clearTimeout(pending.timer);
          reject(err);
        },
      };

      if (timeoutMs > 0) {
        pending.timer = setTimeout(() => {
          if (this.activeSearch === pending) {
            this.activeSearch = null;
          }
          pending.reject(
            new Error(`サーバー解析がタイムアウトしました (${timeoutMs}ms)`),
          );
        }, timeoutMs);
      }

      this.activeSearch = pending;
    });

    this.activeSearchPromise = promise.finally(() => {
      if (this.activeSearch?.id === id) {
        this.activeSearch = null;
      }
      this.activeSearchPromise = null;
    });

    this.onRawLog?.(
      'out',
      `search#${id} ${params.infinite ? 'infinite' : params.depth !== undefined ? `depth ${params.depth}` : `movetime ${params.movetime ?? ''}`} (${position.slice(0, 60)}${position.length > 60 ? '...' : ''})`,
    );
    this.sendJson(searchMsg);
    return this.activeSearchPromise;
  }

  async stop(): Promise<UsiBestMove | null> {
    if (!this.activeSearchPromise) return null;
    this.onRawLog?.('out', 'stop');
    this.sendJson({ type: 'stop' });
    try {
      return await this.activeSearchPromise;
    } catch {
      return null;
    }
  }

  terminate(): void {
    this.closedByClient = true;
    this.ready = false;
    this.clearKeepalive();

    const active = this.activeSearch;
    this.activeSearch = null;
    this.activeSearchPromise = null;
    active?.reject(new Error('Engine terminated'));

    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        if (
          ws.readyState === WebSocket.OPEN ||
          ws.readyState === WebSocket.CONNECTING
        ) {
          ws.close(1000, 'Client terminated');
        }
      } catch {
        // Ignore close errors
      }
    }
  }

  private handleRuntimeMessage(msg: ServerWsMessage): void {
    if (msg.type === 'pong') return;

    if (msg.type === 'info') {
      if (this.activeSearch && this.activeSearch.id === msg.id) {
        this.activeSearch.onInfo?.(msg.info);
      }
      return;
    }

    if (msg.type === 'bestmove') {
      this.onRawLog?.('in', msg.bestmove.raw);
      if (this.activeSearch && this.activeSearch.id === msg.id) {
        const pending = this.activeSearch;
        this.activeSearch = null;
        pending.resolve(msg.bestmove);
      }
      return;
    }

    if (msg.type === 'error') {
      this.onRawLog?.('in', `error: ${msg.message}`);
      if (msg.id !== undefined) {
        if (this.activeSearch && this.activeSearch.id === msg.id) {
          const pending = this.activeSearch;
          this.activeSearch = null;
          pending.reject(new Error(msg.message));
        }
      } else {
        this.handleDisconnect(new Error(msg.message));
      }
    }
  }

  private handleDisconnect(err: Error): void {
    this.ready = false;
    this.clearKeepalive();
    const active = this.activeSearch;
    this.activeSearch = null;
    this.activeSearchPromise = null;
    active?.reject(err);

    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.close();
      } catch {
        // Ignore
      }
    }
    this.onError?.(err);
  }

  private clearKeepalive(): void {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
  }

  private sendJson(msg: ClientWsMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }

  private parseServerMessage(raw: string): ServerWsMessage | null {
    try {
      return JSON.parse(raw) as ServerWsMessage;
    } catch {
      return null;
    }
  }
}
