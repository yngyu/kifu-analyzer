import {
  parseBestMove,
  parseUsiInfo,
  type UsiBestMove,
  type UsiInfo,
} from '@kifu-analyzer/shared';
import type {
  EngineInitOptions,
  EngineInitResult,
  EvalDownloadProgress,
  IEngineClient,
  SearchParams,
} from './types';

export type { EngineInitOptions, EvalDownloadProgress, SearchParams };

type WorkerOutMessage =
  | { type: 'ready' }
  | { type: 'status'; phase: string }
  | {
      type: 'progress';
      file: string;
      url: string;
      loaded: number;
      total: number;
      cached: boolean;
    }
  | { type: 'usi'; line: string }
  | { type: 'error'; message: string };

interface LineWaiter {
  predicate: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (err: Error) => void;
}

export class UsiEngineClient implements IEngineClient {
  readonly mode = 'wasm' as const;
  private worker: Worker | null = null;
  private waiters: LineWaiter[] = [];
  private activeInfoHandler: ((info: UsiInfo) => void) | null = null;
  private activeSearchPromise: Promise<UsiBestMove> | null = null;
  private cancelPendingInit: ((err: Error) => void) | null = null;
  private onRawLog?: (direction: 'in' | 'out', line: string) => void;
  private onError?: (err: Error) => void;
  private currentMultiPv = 1;

  public engineName = '';
  public engineAuthor = '';
  public ready = false;

  async init(options: EngineInitOptions): Promise<EngineInitResult> {
    if (
      typeof SharedArrayBuffer === 'undefined' ||
      !globalThis.crossOriginIsolated
    ) {
      throw new Error(
        'SharedArrayBuffer が利用できません。COOP/COEP ヘッダ (crossOriginIsolated) が有効か確認してください。',
      );
    }

    this.terminate();
    this.onRawLog = options.onRawLog;
    this.onError = options.onError;
    this.currentMultiPv = options.multiPv;

    const worker = new Worker('/engine/usi-worker.js');
    this.worker = worker;

    try {
      await new Promise<void>((resolve, reject) => {
        const handleMessage = (event: MessageEvent<WorkerOutMessage>) => {
          const msg = event.data;
          if (msg.type === 'progress') {
            options.onProgress?.({
              file: msg.file,
              url: msg.url,
              loaded: msg.loaded,
              total: msg.total,
              cached: msg.cached,
            });
          } else if (msg.type === 'status') {
            options.onStatus?.(msg.phase);
          } else if (msg.type === 'ready') {
            cleanup();
            resolve();
          } else if (msg.type === 'error') {
            cleanup();
            reject(new Error(msg.message));
          }
        };

        const handleError = (ev: ErrorEvent) => {
          cleanup();
          reject(new Error(ev.message || 'Web Worker initialization failed'));
        };

        const cleanup = () => {
          this.cancelPendingInit = null;
          worker.removeEventListener('message', handleMessage);
          worker.removeEventListener('error', handleError);
        };

        this.cancelPendingInit = (err: Error) => {
          cleanup();
          reject(err);
        };

        worker.addEventListener('message', handleMessage);
        worker.addEventListener('error', handleError);

        const evalDirUrl = (options.evalDirUrl ?? '/eval/mini').replace(
          /\/$/,
          '',
        );
        worker.postMessage({
          type: 'init',
          engineUrl: options.engineUrl ?? '/engine/yaneuraou.js',
          cacheName: options.cacheName ?? 'tuyoura11mini-eval-v1',
          evalFiles: [
            { url: `${evalDirUrl}/nn.bin`, fsPath: '/eval/nn.bin' },
            { url: `${evalDirUrl}/progress.bin`, fsPath: '/eval/progress.bin' },
          ],
        });
      });

      worker.addEventListener(
        'message',
        (event: MessageEvent<WorkerOutMessage>) => {
          const msg = event.data;
          if (msg.type === 'usi') {
            this.handleUsiLine(msg.line);
          } else if (msg.type === 'error') {
            this.handleRuntimeError(new Error(msg.message));
          }
        },
      );

      worker.addEventListener('error', (ev: ErrorEvent) => {
        this.handleRuntimeError(
          new Error(ev.message || 'Web Worker runtime error'),
        );
      });

      options.onStatus?.('usi-handshake');
      const usiOkPromise = this.waitForLine((line) => line === 'usiok', 30_000);
      this.send('usi');
      await usiOkPromise;

      options.onStatus?.('loading-eval');
      this.send('setoption name EvalDir value /eval');
      this.send(`setoption name FV_SCALE value ${options.fvScale}`);
      this.send(`setoption name Threads value ${options.threads}`);
      this.send(`setoption name USI_Hash value ${options.hashMb}`);
      this.send(`setoption name MultiPV value ${options.multiPv}`);

      const readyOkPromise = this.waitForLine(
        (line) => line === 'readyok',
        60_000,
      );
      this.send('isready');
      await readyOkPromise;

      this.ready = true;
      options.onStatus?.('ready');
      return { name: this.engineName, author: this.engineAuthor };
    } catch (err) {
      this.terminate();
      throw err;
    }
  }

  async search(params: SearchParams): Promise<UsiBestMove> {
    if (!this.ready || !this.worker) {
      throw new Error('エンジンが初期化されていません');
    }

    if (this.activeSearchPromise) {
      await this.stop();
    }

    if (!this.ready || !this.worker) {
      throw new Error('Engine terminated');
    }

    if (
      params.multiPv !== undefined &&
      params.multiPv !== this.currentMultiPv
    ) {
      this.currentMultiPv = params.multiPv;
      this.send(`setoption name MultiPV value ${params.multiPv}`);
    }

    this.activeInfoHandler = params.onInfo ?? null;
    const posBody = params.position.trim().replace(/^position\s+/, '');
    this.send(`position ${posBody}`);

    const goParts = ['go'];
    if (params.infinite) {
      goParts.push('infinite');
    } else if (params.depth !== undefined) {
      goParts.push('depth', String(params.depth));
    } else if (params.movetime !== undefined) {
      goParts.push('movetime', String(params.movetime));
    } else if (params.nodes !== undefined) {
      goParts.push('nodes', String(params.nodes));
    } else {
      goParts.push('depth', '10');
    }

    const bestMovePromise = this.waitForLine(
      (line) => line.startsWith('bestmove '),
      params.infinite ? 0 : Math.max(120_000, (params.movetime ?? 0) + 30_000),
    ).then((line) => {
      const parsed = parseBestMove(line);
      if (!parsed) {
        throw new Error(`Invalid bestmove line: ${line}`);
      }
      return parsed;
    });

    this.activeSearchPromise = bestMovePromise.finally(() => {
      this.activeInfoHandler = null;
      this.activeSearchPromise = null;
    });

    this.send(goParts.join(' '));
    return this.activeSearchPromise;
  }

  async stop(): Promise<UsiBestMove | null> {
    if (!this.activeSearchPromise) return null;
    this.send('stop');
    try {
      return await this.activeSearchPromise;
    } catch {
      return null;
    }
  }

  send(command: string): void {
    if (!this.worker) return;
    this.onRawLog?.('out', command);
    this.worker.postMessage({ type: 'send', command });
  }

  terminate(): void {
    this.ready = false;
    this.activeInfoHandler = null;
    this.activeSearchPromise = null;
    const cancelInit = this.cancelPendingInit;
    this.cancelPendingInit = null;
    cancelInit?.(new Error('Engine terminated'));
    for (const waiter of this.waiters.splice(0)) {
      waiter.reject(new Error('Engine terminated'));
    }
    const worker = this.worker;
    this.worker = null;
    if (worker) {
      try {
        worker.postMessage({ type: 'terminate' });
      } catch {
        worker.terminate();
        return;
      }
      // Allow the worker a brief moment to run engine.terminate() (releasing pthreads) before force-killing
      setTimeout(() => {
        worker.terminate();
      }, 150);
    }
  }

  private handleRuntimeError(err: Error): void {
    this.ready = false;
    this.activeInfoHandler = null;
    this.activeSearchPromise = null;
    for (const waiter of this.waiters.splice(0)) {
      waiter.reject(err);
    }
    this.onError?.(err);
  }

  private handleUsiLine(line: string): void {
    this.onRawLog?.('in', line);

    if (line.startsWith('id name ')) {
      this.engineName = line.slice('id name '.length).trim();
    } else if (line.startsWith('id author ')) {
      this.engineAuthor = line.slice('id author '.length).trim();
    } else if (line.startsWith('info ') && this.activeInfoHandler) {
      const info = parseUsiInfo(line);
      if (info) this.activeInfoHandler(info);
    }

    for (let i = 0; i < this.waiters.length; i++) {
      const waiter = this.waiters[i];
      if (waiter.predicate(line)) {
        this.waiters.splice(i, 1);
        waiter.resolve(line);
        break;
      }
    }
  }

  private waitForLine(
    predicate: (line: string) => boolean,
    timeoutMs: number,
  ): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waiter: LineWaiter = {
        predicate,
        resolve: (line) => {
          if (timer) clearTimeout(timer);
          resolve(line);
        },
        reject: (err) => {
          if (timer) clearTimeout(timer);
          reject(err);
        },
      };

      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          const idx = this.waiters.indexOf(waiter);
          if (idx !== -1) this.waiters.splice(idx, 1);
          reject(new Error(`USI response timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }

      this.waiters.push(waiter);
    });
  }
}
