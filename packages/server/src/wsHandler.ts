import {
  parseClientWsMessage,
  type SearchClientMessage,
  type ServerWsMessage,
} from '@kifu-analyzer/shared';
import { type RawData, WebSocket } from 'ws';
import type { ServerConfig } from './config.js';
import { NativeUsiProcess } from './nativeUsiProcess.js';

interface ActiveSession {
  ws: WebSocket;
  engine: NativeUsiProcess;
  idleTimer: ReturnType<typeof setTimeout> | null;
  pendingSearch: SearchClientMessage | null;
  runningSearch: boolean;
  closed: boolean;
}

function decodeWsRawData(data: RawData): string {
  if (typeof data === 'string') return data;
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

export class UsiSessionManager {
  private readonly sessions = new Set<ActiveSession>();
  private readonly config: ServerConfig;

  constructor(config: ServerConfig) {
    this.config = config;
  }

  get activeSessionCount(): number {
    return this.sessions.size;
  }

  handleConnection(ws: WebSocket): void {
    if (this.sessions.size >= this.config.maxSessions) {
      this.sendJson(ws, {
        type: 'error',
        message: `同時解析セッション上限 (${this.config.maxSessions}) に達しています。少し待ってから再試行してください。`,
      });
      ws.close(1013, 'Server busy');
      return;
    }

    const engine = new NativeUsiProcess();
    const session: ActiveSession = {
      ws,
      engine,
      idleTimer: null,
      pendingSearch: null,
      runningSearch: false,
      closed: false,
    };
    this.sessions.add(session);

    const cleanup = () => {
      if (session.closed) return;
      session.closed = true;
      session.pendingSearch = null;
      if (session.idleTimer) {
        clearTimeout(session.idleTimer);
        session.idleTimer = null;
      }
      engine.terminate();
      this.sessions.delete(session);
    };

    const clearIdleTimer = () => {
      if (session.idleTimer) {
        clearTimeout(session.idleTimer);
        session.idleTimer = null;
      }
    };

    const resetIdleTimer = () => {
      clearIdleTimer();
      session.idleTimer = setTimeout(() => {
        if (session.closed || session.runningSearch) return;
        this.sendJson(ws, {
          type: 'error',
          message: '一定時間操作がなかったためエンジン接続を終了しました。',
        });
        ws.close(1000, 'Idle timeout');
        cleanup();
      }, this.config.idleTimeoutMs);
    };

    const runSearchLoop = async () => {
      if (session.runningSearch || session.closed) return;
      session.runningSearch = true;
      clearIdleTimer();
      try {
        while (!session.closed && session.pendingSearch) {
          const req = session.pendingSearch;
          session.pendingSearch = null;
          const clampedMultiPv =
            req.multiPv !== undefined
              ? Math.max(1, Math.min(this.config.maxMultiPv, req.multiPv))
              : undefined;

          try {
            const bestmove = await engine.search({
              position: req.position,
              multiPv: clampedMultiPv,
              depth: req.depth,
              movetime: req.movetime,
              nodes: req.nodes,
              infinite: req.infinite,
              maxInfiniteSearchMs: this.config.maxInfiniteSearchMs,
              onInfo: (info) => {
                if (!session.closed) {
                  this.sendJson(ws, { type: 'info', id: req.id, info });
                }
              },
            });
            if (!session.closed) {
              this.sendJson(ws, { type: 'bestmove', id: req.id, bestmove });
            }
          } catch (err) {
            if (!session.closed) {
              this.sendJson(ws, {
                type: 'error',
                id: req.id,
                message: err instanceof Error ? err.message : String(err),
              });
            }
          }
        }
      } finally {
        session.runningSearch = false;
        if (!session.closed) {
          resetIdleTimer();
        }
      }
    };

    resetIdleTimer();

    ws.on('message', (data: RawData) => {
      if (session.closed) return;

      const text = decodeWsRawData(data);
      const msg = parseClientWsMessage(text);
      if (!msg) {
        this.sendJson(ws, {
          type: 'error',
          message: '不正なリクエスト形式です。',
        });
        return;
      }

      if (msg.type === 'ping') {
        this.sendJson(ws, { type: 'pong' });
        return;
      }

      if (!session.runningSearch) {
        resetIdleTimer();
      }

      if (!engine.ready) {
        this.sendJson(ws, {
          type: 'error',
          id: msg.type === 'search' ? msg.id : undefined,
          message: 'エンジンの初期化が完了していません。',
        });
        return;
      }

      if (msg.type === 'stop') {
        const cancelled = session.pendingSearch;
        session.pendingSearch = null;
        if (cancelled) {
          this.sendJson(ws, {
            type: 'error',
            id: cancelled.id,
            message: 'Search cancelled',
          });
        }
        void engine.stop();
        return;
      }

      if (msg.type === 'search') {
        const superseded = session.pendingSearch;
        session.pendingSearch = msg;
        if (superseded) {
          this.sendJson(ws, {
            type: 'error',
            id: superseded.id,
            message: 'Search superseded',
          });
        }
        if (session.runningSearch) {
          void engine.stop();
        } else {
          void runSearchLoop();
        }
      }
    });

    ws.on('close', cleanup);
    ws.on('error', cleanup);

    void engine
      .init({
        engineBin: this.config.engineBin,
        evalDir: this.config.evalDir,
        threads: this.config.threads,
        hashMb: this.config.hashMb,
        fvScale: this.config.fvScale,
        multiPv: Math.min(3, this.config.maxMultiPv),
        onPhase: (phase) => {
          if (!session.closed) {
            this.sendJson(ws, { type: 'status', phase });
          }
        },
        onExit: (err) => {
          if (session.closed) return;
          this.sendJson(ws, { type: 'error', message: err.message });
          ws.close(1011, 'Engine exited');
          cleanup();
        },
      })
      .then((info) => {
        if (session.closed) return;
        if (!session.runningSearch) {
          resetIdleTimer();
        }
        this.sendJson(ws, {
          type: 'ready',
          name: info.name || 'YaneuraOu',
          author: info.author || '',
          config: {
            threads: this.config.threads,
            hashMb: this.config.hashMb,
            fvScale: this.config.fvScale,
            maxMultiPv: this.config.maxMultiPv,
            evalName: this.config.evalName,
          },
        });
      })
      .catch((err) => {
        if (session.closed) return;
        this.sendJson(ws, {
          type: 'error',
          message: err instanceof Error ? err.message : String(err),
        });
        ws.close(1011, 'Engine init failed');
        cleanup();
      });
  }

  shutdownAll(): void {
    for (const session of [...this.sessions]) {
      session.closed = true;
      session.pendingSearch = null;
      if (session.idleTimer) {
        clearTimeout(session.idleTimer);
        session.idleTimer = null;
      }
      session.engine.terminate();
      try {
        session.ws.close(1001, 'Server shutting down');
      } catch {
        // Ignore close errors
      }
      this.sessions.delete(session);
    }
  }

  private sendJson(ws: WebSocket, msg: ServerWsMessage): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(msg));
  }
}
