import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import readline from 'node:readline';
import {
  parseBestMove,
  parseUsiInfo,
  type ServerEnginePhase,
  type UsiBestMove,
  type UsiInfo,
} from '@kifu-analyzer/shared';

export interface NativeUsiInitOptions {
  engineBin: string;
  evalDir: string;
  threads: number;
  hashMb: number;
  fvScale: number;
  multiPv: number;
  onPhase?: (phase: ServerEnginePhase) => void;
  onExit?: (err: Error) => void;
}

export interface NativeSearchOptions {
  position: string;
  multiPv?: number;
  depth?: number;
  movetime?: number;
  nodes?: number;
  infinite?: boolean;
  maxInfiniteSearchMs?: number;
  onInfo?: (info: UsiInfo) => void;
}

interface LineWaiter {
  predicate: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (err: Error) => void;
}

export class NativeUsiProcess {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private stderrLines: string[] = [];
  private waiters: LineWaiter[] = [];
  private activeInfoHandler: ((info: UsiInfo) => void) | null = null;
  private activeSearchPromise: Promise<UsiBestMove> | null = null;
  private infiniteSafetyTimer: ReturnType<typeof setTimeout> | null = null;
  private currentMultiPv = 1;
  private closed = false;
  private onExit?: (err: Error) => void;

  public engineName = '';
  public engineAuthor = '';
  public ready = false;

  async init(
    options: NativeUsiInitOptions,
  ): Promise<{ name: string; author: string }> {
    this.closed = false;
    this.onExit = options.onExit;
    this.currentMultiPv = options.multiPv;

    options.onPhase?.('spawning');

    const proc = spawn(options.engineBin, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env },
    });
    this.proc = proc;

    // Prevent unhandled EPIPE error events if the child exits while writing to stdin
    proc.stdin.on('error', () => {
      // Handled via child process exit/error listeners
    });

    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        this.stderrLines.push(trimmed);
        if (this.stderrLines.length > 20) {
          this.stderrLines.shift();
        }
      }
    });

    const rl = readline.createInterface({
      input: proc.stdout,
      crlfDelay: Number.POSITIVE_INFINITY,
    });
    this.rl = rl;
    rl.on('line', (line) => {
      this.handleLine(line);
    });

    const handleProcError = (err: Error) => {
      if (this.closed) return;
      this.closed = true;
      this.ready = false;
      this.clearTimers();
      this.rejectAllWaiters(err);
      this.onExit?.(err);
    };

    proc.once('error', (err) => {
      handleProcError(new Error(`エンジンの起動に失敗しました: ${err.message}`));
    });

    proc.once('exit', (code, signal) => {
      if (this.closed) return;
      const stderrSummary =
        this.stderrLines.length > 0
          ? ` (${this.stderrLines.slice(-3).join(' / ')})`
          : '';
      handleProcError(
        new Error(
          `エンジンプロセスが予期せず終了しました (code=${code ?? 'null'}, signal=${signal ?? 'null'})${stderrSummary}`,
        ),
      );
    });

    try {
      options.onPhase?.('usi-handshake');
      const usiOkPromise = this.waitForLine((line) => line === 'usiok', 30_000);
      this.send('usi');
      await usiOkPromise;

      options.onPhase?.('loading-eval');
      this.send(`setoption name EvalDir value ${options.evalDir}`);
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
      options.onPhase?.('ready');
      return { name: this.engineName, author: this.engineAuthor };
    } catch (err) {
      this.terminate();
      throw err;
    }
  }

  async search(options: NativeSearchOptions): Promise<UsiBestMove> {
    if (!this.ready || !this.proc || this.closed) {
      throw new Error('エンジンが初期化されていません');
    }

    if (this.activeSearchPromise) {
      await this.stop();
    }

    if (!this.ready || !this.proc || this.closed) {
      throw new Error('エンジンが終了しました');
    }

    if (
      options.multiPv !== undefined &&
      options.multiPv !== this.currentMultiPv
    ) {
      this.currentMultiPv = options.multiPv;
      this.send(`setoption name MultiPV value ${options.multiPv}`);
    }

    this.activeInfoHandler = options.onInfo ?? null;
    this.send(`position ${options.position}`);

    const goParts = ['go'];
    if (options.infinite) {
      goParts.push('infinite');
    } else if (options.depth !== undefined) {
      goParts.push('depth', String(options.depth));
    } else if (options.movetime !== undefined) {
      goParts.push('movetime', String(options.movetime));
    } else if (options.nodes !== undefined) {
      goParts.push('nodes', String(options.nodes));
    } else {
      goParts.push('depth', '10');
    }

    const bestMoveTimeout = options.infinite
      ? 0
      : Math.max(120_000, (options.movetime ?? 0) + 30_000);

    const bestMovePromise = this.waitForLine(
      (line) => line.startsWith('bestmove '),
      bestMoveTimeout,
    ).then((line) => {
      const parsed = parseBestMove(line);
      if (!parsed) {
        throw new Error(`Invalid bestmove line: ${line}`);
      }
      return parsed;
    });

    if (options.infinite && options.maxInfiniteSearchMs) {
      this.infiniteSafetyTimer = setTimeout(() => {
        if (this.activeSearchPromise) {
          this.send('stop');
        }
      }, options.maxInfiniteSearchMs);
    }

    this.activeSearchPromise = bestMovePromise.finally(() => {
      this.clearTimers();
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

  terminate(): void {
    if (this.closed && !this.proc) return;
    this.closed = true;
    this.ready = false;
    this.clearTimers();
    this.activeInfoHandler = null;
    this.activeSearchPromise = null;
    this.rejectAllWaiters(new Error('Engine terminated'));

    const rl = this.rl;
    this.rl = null;
    rl?.close();

    const proc = this.proc;
    this.proc = null;
    if (!proc) return;

    try {
      if (proc.stdin.writable) {
        proc.stdin.write('stop\nquit\n');
        proc.stdin.end();
      }
    } catch {
      // Ignore write failures on already closed stdin
    }

    const termTimer = setTimeout(() => {
      if (proc.exitCode === null && proc.signalCode === null) {
        proc.kill('SIGTERM');
      }
    }, 500);
    termTimer.unref();

    const killTimer = setTimeout(() => {
      if (proc.exitCode === null && proc.signalCode === null) {
        proc.kill('SIGKILL');
      }
    }, 1500);
    killTimer.unref();

    proc.once('exit', () => {
      clearTimeout(termTimer);
      clearTimeout(killTimer);
    });
  }

  private send(command: string): void {
    if (!this.proc || this.closed || !this.proc.stdin.writable) return;
    this.proc.stdin.write(`${command}\n`);
  }

  private handleLine(rawLine: string): void {
    const line = rawLine.trim();
    if (!line) return;

    if (line.startsWith('id name ')) {
      this.engineName = line.slice('id name '.length).trim();
    } else if (line.startsWith('id author ')) {
      this.engineAuthor = line.slice('id author '.length).trim();
    } else if (line.startsWith('info ') && this.activeInfoHandler) {
      const info = parseUsiInfo(line);
      if (info && (info.score || (info.pv && info.pv.length > 0))) {
        this.activeInfoHandler(info);
      }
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

  private clearTimers(): void {
    if (this.infiniteSafetyTimer) {
      clearTimeout(this.infiniteSafetyTimer);
      this.infiniteSafetyTimer = null;
    }
  }

  private rejectAllWaiters(err: Error): void {
    for (const waiter of this.waiters.splice(0)) {
      waiter.reject(err);
    }
  }
}
