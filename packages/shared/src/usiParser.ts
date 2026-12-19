export type UsiScore =
  | {
      type: 'cp';
      value: number;
      bound?: 'lowerbound' | 'upperbound';
    }
  | {
      type: 'mate';
      value: number | '+' | '-';
      bound?: 'lowerbound' | 'upperbound';
    };

export interface UsiInfo {
  depth?: number;
  seldepth?: number;
  time?: number;
  nodes?: number;
  nps?: number;
  hashfull?: number;
  multipv?: number;
  score?: UsiScore;
  pv?: string[];
  string?: string;
  raw: string;
}

export interface UsiBestMove {
  move: string;
  ponder?: string;
  raw: string;
}

function parseFiniteNumber(token: string | undefined): number | undefined {
  if (token === undefined) return undefined;
  const n = Number(token);
  return Number.isFinite(n) ? n : undefined;
}

export function parseUsiInfo(line: string): UsiInfo | null {
  if (!line.startsWith('info ')) return null;
  const info: UsiInfo = { raw: line };

  const stringIdx = line.indexOf(' string ');
  if (stringIdx !== -1) {
    info.string = line.slice(stringIdx + ' string '.length);
    return info;
  }

  const tokens = line.trim().split(/\s+/);
  let i = 1;
  while (i < tokens.length) {
    const token = tokens[i];
    switch (token) {
      case 'depth': {
        const val = parseFiniteNumber(tokens[++i]);
        if (val !== undefined) info.depth = val;
        break;
      }
      case 'seldepth': {
        const val = parseFiniteNumber(tokens[++i]);
        if (val !== undefined) info.seldepth = val;
        break;
      }
      case 'time': {
        const val = parseFiniteNumber(tokens[++i]);
        if (val !== undefined) info.time = val;
        break;
      }
      case 'nodes': {
        const val = parseFiniteNumber(tokens[++i]);
        if (val !== undefined) info.nodes = val;
        break;
      }
      case 'nps': {
        const val = parseFiniteNumber(tokens[++i]);
        if (val !== undefined) info.nps = val;
        break;
      }
      case 'hashfull': {
        const val = parseFiniteNumber(tokens[++i]);
        if (val !== undefined) info.hashfull = val;
        break;
      }
      case 'multipv': {
        const val = parseFiniteNumber(tokens[++i]);
        if (val !== undefined) info.multipv = val;
        break;
      }
      case 'score': {
        const kind = tokens[++i];
        const rawVal = tokens[++i];
        let bound: 'lowerbound' | 'upperbound' | undefined;
        if (tokens[i + 1] === 'lowerbound' || tokens[i + 1] === 'upperbound') {
          bound = tokens[++i] as 'lowerbound' | 'upperbound';
        }
        if (kind === 'cp') {
          const val = parseFiniteNumber(rawVal);
          if (val !== undefined) {
            info.score = { type: 'cp', value: val, bound };
          }
        } else if (kind === 'mate') {
          if (rawVal === '+' || rawVal === '-') {
            info.score = { type: 'mate', value: rawVal, bound };
          } else if (rawVal === '0' || rawVal === '-0') {
            // In USI, mate 0 / mate -0 means the side to move is already checkmated
            info.score = { type: 'mate', value: '-', bound };
          } else {
            const val = parseFiniteNumber(rawVal);
            if (val !== undefined) {
              info.score = { type: 'mate', value: val, bound };
            }
          }
        }
        break;
      }
      case 'pv':
        info.pv = tokens.slice(i + 1);
        i = tokens.length;
        break;
      default:
        break;
    }
    i++;
  }

  return info;
}

export function parseBestMove(line: string): UsiBestMove | null {
  if (!line.startsWith('bestmove ')) return null;
  const tokens = line.trim().split(/\s+/);
  const move = tokens[1] ?? 'resign';
  const ponder = tokens[2] === 'ponder' ? tokens[3] : undefined;
  return { move, ponder, raw: line };
}
