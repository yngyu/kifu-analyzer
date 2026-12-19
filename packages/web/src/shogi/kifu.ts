import {
  Color,
  detectRecordFormat,
  formatMove,
  type ImmutableNode,
  type ImmutablePosition,
  importCSA,
  importJKFString,
  importKI2,
  importKIF,
  Move,
  Position,
  RecordFormatType,
  Record as ShogiRecord,
} from 'tsshogi';
import type { UsiScore } from '@kifu-analyzer/shared';

export function decodeKifuBytes(bytes: Uint8Array): {
  text: string;
  encoding: 'utf-8' | 'shift_jis';
} {
  // Check UTF-8 BOM
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    return {
      text: new TextDecoder('utf-8').decode(bytes),
      encoding: 'utf-8',
    };
  }
  // Try strict UTF-8 first; if invalid bytes exist, fall back to Shift_JIS (CP932)
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text, encoding: 'utf-8' };
  } catch {
    const text = new TextDecoder('shift_jis').decode(bytes);
    return { text, encoding: 'shift_jis' };
  }
}

export function parseKifuText(text: string): ShogiRecord | Error {
  const trimmed = text.trim();
  if (!trimmed) {
    return new Error('棋譜テキストが空です');
  }

  // Handle raw SFEN with or without "sfen " prefix
  const normalizedSfen = trimmed.startsWith('sfen ')
    ? trimmed.slice('sfen '.length).trim()
    : trimmed;
  if (Position.isValidSFEN(normalizedSfen)) {
    const pos = Position.newBySFEN(normalizedSfen);
    if (pos) {
      return new ShogiRecord(pos);
    }
  }

  const format = detectRecordFormat(trimmed);
  let result: ShogiRecord | Error;
  switch (format) {
    case RecordFormatType.KIF:
      result = importKIF(trimmed);
      break;
    case RecordFormatType.KI2:
      result = importKI2(trimmed);
      break;
    case RecordFormatType.CSA:
      result = importCSA(trimmed);
      break;
    case RecordFormatType.JKF:
      result = importJKFString(trimmed);
      break;
    case RecordFormatType.USI:
    case RecordFormatType.SFEN:
      result = ShogiRecord.newByUSI(trimmed);
      break;
    case RecordFormatType.USEN:
      result = ShogiRecord.newByUSEN(trimmed);
      break;
    default:
      result = importKIF(trimmed);
      break;
  }

  if (result instanceof Error) {
    // Fallback attempts when auto-detection guesses wrong
    const kifFallback = importKIF(trimmed);
    if (!(kifFallback instanceof Error)) return kifFallback;
    const usiFallback = ShogiRecord.newByUSI(trimmed);
    if (!(usiFallback instanceof Error)) return usiFallback;
  }

  return result;
}

export function getSiblingBranches(node: ImmutableNode): ImmutableNode[] {
  const branches: ImmutableNode[] = [];
  let cursor: ImmutableNode | null = node.prev ? node.prev.next : node;
  while (cursor) {
    branches.push(cursor);
    cursor = cursor.branch;
  }
  return branches;
}

export function isMainLineNode(node: ImmutableNode): boolean {
  let cursor: ImmutableNode | null = node;
  while (cursor && cursor.ply > 0) {
    if (!cursor.isFirstBranch) return false;
    cursor = cursor.prev;
  }
  return true;
}

export interface FormattedPvMove {
  usi: string;
  text: string;
  move: Move;
}

export function formatUsiPv(
  position: ImmutablePosition,
  usiMoves: string[],
  lastMove?: Move,
  maxMoves = 12,
): FormattedPvMove[] {
  const pos = position.clone();
  const formatted: FormattedPvMove[] = [];
  let prevMove: Move | undefined = lastMove;

  for (const usi of usiMoves.slice(0, maxMoves)) {
    const move = pos.createMoveByUSI(usi);
    if (!move || !pos.isValidMove(move)) break;
    const text = formatMove(pos, move, { lastMove: prevMove });
    formatted.push({ usi, text, move });
    if (!pos.doMove(move)) break;
    prevMove = move;
  }

  return formatted;
}

export function getLastMoveFromNode(node: ImmutableNode): Move | undefined {
  return node.move instanceof Move ? node.move : undefined;
}

export function isSenteWinningMate(score: UsiScore): boolean {
  if (score.type !== 'mate') return false;
  if (score.value === '+') return true;
  if (score.value === '-') return false;
  return score.value > 0;
}

function flipBound(
  bound: 'lowerbound' | 'upperbound' | undefined,
): 'lowerbound' | 'upperbound' | undefined {
  if (bound === 'lowerbound') return 'upperbound';
  if (bound === 'upperbound') return 'lowerbound';
  return undefined;
}

export function toSenteScore(
  score: UsiScore | undefined,
  turnColor: Color,
): UsiScore | undefined {
  if (!score) return undefined;
  // Normalize 0 / -0 mate (already checkmated side to move) to '-'
  const normalized: UsiScore =
    score.type === 'mate' && score.value === 0
      ? { ...score, value: '-' }
      : score;

  if (turnColor === Color.BLACK) return normalized;

  const flippedBound = flipBound(normalized.bound);
  if (normalized.type === 'cp') {
    return {
      ...normalized,
      value: -normalized.value,
      bound: flippedBound,
    };
  }
  if (normalized.value === '+') {
    return { ...normalized, value: '-', bound: flippedBound };
  }
  if (normalized.value === '-') {
    return { ...normalized, value: '+', bound: flippedBound };
  }
  return { ...normalized, value: -normalized.value, bound: flippedBound };
}

export function formatSenteScore(score: UsiScore | undefined): string {
  if (!score) return '-';
  if (score.type === 'cp') {
    if (score.value === 0) return '0';
    return score.value > 0 ? `+${score.value}` : `${score.value}`;
  }
  if (score.value === '+') return '先手詰み';
  if (score.value === '-' || score.value === 0) return '後手詰み';
  return score.value > 0
    ? `先手${score.value}手詰`
    : `後手${Math.abs(score.value)}手詰`;
}

export function scoreToSenteWinRate(score: UsiScore | undefined): number {
  if (!score) return 50;
  if (score.type === 'mate') {
    return isSenteWinningMate(score) ? 100 : 0;
  }
  const winRate = 100 / (1 + Math.exp(-score.value / 600));
  return Math.max(1, Math.min(99, winRate));
}

export function getUsiPositionCommandBody(record: ShogiRecord): string {
  const usi = record.getUSI({ startpos: true });
  return usi.startsWith('position ') ? usi.slice('position '.length) : usi;
}
