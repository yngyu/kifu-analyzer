import type { UsiBestMove, UsiInfo } from './usiParser.js';

export type EngineMode = 'wasm' | 'remote';

export type ServerEnginePhase =
  | 'spawning'
  | 'usi-handshake'
  | 'loading-eval'
  | 'ready';

export interface RemoteEngineConfig {
  threads: number;
  hashMb: number;
  fvScale: number;
  maxMultiPv: number;
  evalName: string;
}

export interface SearchClientMessage {
  type: 'search';
  id: number;
  position: string;
  multiPv?: number;
  depth?: number;
  movetime?: number;
  nodes?: number;
  infinite?: boolean;
}

export interface StopClientMessage {
  type: 'stop';
}

export interface PingClientMessage {
  type: 'ping';
}

export type ClientWsMessage =
  | SearchClientMessage
  | StopClientMessage
  | PingClientMessage;

export type ServerWsMessage =
  | { type: 'status'; phase: ServerEnginePhase }
  | {
      type: 'ready';
      name: string;
      author: string;
      config: RemoteEngineConfig;
    }
  | { type: 'info'; id: number; info: UsiInfo }
  | { type: 'bestmove'; id: number; bestmove: UsiBestMove }
  | { type: 'error'; message: string; id?: number }
  | { type: 'pong' };

const MAX_POSITION_LENGTH = 65_536;
const USI_MOVE_TOKEN_RE = /^[1-9][a-i][1-9][a-i]\+?$|^[PLNSGBR]\*[1-9][a-i]$/;
const SFEN_BOARD_RE = /^[1-9plnsgbrkPLNSGBRK+/]+$/;
const SFEN_HANDS_RE = /^(-|(\d{1,2}[plnsgbrPLNSGBR]|[plnsgbrPLNSGBR])+)$/;

/**
 * Validate and normalize a USI `position` body (`startpos ...` or `sfen ...`)
 * to prevent command injection over newline or malformed tokens.
 */
export function sanitizeUsiPosition(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.length === 0 || raw.length > MAX_POSITION_LENGTH) return null;
  if (/[\r\n\0]/.test(raw)) return null;

  const trimmed = raw.trim().replace(/^position\s+/, '');
  const tokens = trimmed.split(/\s+/);
  if (tokens.length === 0) return null;

  let moveIdx = -1;
  if (tokens[0] === 'startpos') {
    if (tokens.length === 1) return 'startpos';
    if (tokens[1] !== 'moves') return null;
    moveIdx = 2;
  } else if (tokens[0] === 'sfen') {
    if (tokens.length < 5) return null;
    const [, board, turn, hands, ply] = tokens;
    if (!SFEN_BOARD_RE.test(board)) return null;
    if (turn !== 'b' && turn !== 'w') return null;
    if (!SFEN_HANDS_RE.test(hands)) return null;
    if (!/^\d+$/.test(ply)) return null;
    if (tokens.length === 5) {
      return `sfen ${board} ${turn} ${hands} ${ply}`;
    }
    if (tokens[5] !== 'moves') return null;
    moveIdx = 6;
  } else {
    return null;
  }

  if (moveIdx >= tokens.length) {
    return null;
  }

  for (let i = moveIdx; i < tokens.length; i++) {
    if (!USI_MOVE_TOKEN_RE.test(tokens[i])) {
      return null;
    }
  }

  return tokens.join(' ');
}

function parseOptionalPositiveInt(
  value: unknown,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const n = Math.floor(value);
  return Math.max(min, Math.min(max, n));
}

export function parseClientWsMessage(raw: string): ClientWsMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;

  if (obj.type === 'ping') {
    return { type: 'ping' };
  }
  if (obj.type === 'stop') {
    return { type: 'stop' };
  }
  if (obj.type === 'search') {
    if (
      typeof obj.id !== 'number' ||
      !Number.isSafeInteger(obj.id) ||
      obj.id < 0
    ) {
      return null;
    }
    if (typeof obj.position !== 'string') return null;
    const position = sanitizeUsiPosition(obj.position);
    if (!position) return null;

    return {
      type: 'search',
      id: obj.id,
      position,
      multiPv: parseOptionalPositiveInt(obj.multiPv, 1, 10),
      depth: parseOptionalPositiveInt(obj.depth, 1, 60),
      movetime: parseOptionalPositiveInt(obj.movetime, 1, 300_000),
      nodes: parseOptionalPositiveInt(obj.nodes, 1, 100_000_000),
      infinite: obj.infinite === true ? true : undefined,
    };
  }

  return null;
}
