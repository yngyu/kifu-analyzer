import Encoding from 'encoding-japanese';
import {
  Color,
  exportKIF,
  type ImmutableNode,
  Move,
  type Node as ShogiNode,
  type Record as ShogiRecord,
} from 'tsshogi';
import type { UsiScore } from '@kifu-analyzer/shared';
import { isSenteWinningMate } from './kifu';

export type MoveQuality =
  'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

export interface PlyAnalysis {
  ply: number;
  sfen: string;
  senteScore?: UsiScore;
  senteScoreLabel: string;
  senteWinRate: number;
  depth?: number;
  seldepth?: number;
  nodes?: number;
  nps?: number;
  bestMoveUsi?: string;
  bestMoveText?: string;
  pvText?: string;
  pvUsi?: string[];
}

export interface MoveAssessment {
  quality: MoveQuality;
  winRateDrop: number;
  label: string;
}

export interface SideStats {
  analyzedCount: number;
  bestMatches: number;
  bestMatchRate: number;
  avgWinRateDrop: number;
  blunders: number;
  mistakes: number;
  inaccuracies: number;
}

export interface GameAnalysisSummary {
  analyzedPlies: number;
  totalPlies: number;
  black: SideStats;
  white: SideStats;
}

export function getMoverWinRate(
  senteWinRate: number,
  moverColor: Color,
): number {
  return moverColor === Color.BLACK ? senteWinRate : 100 - senteWinRate;
}

export function assessMove(
  prevAnalysis: PlyAnalysis | undefined,
  currAnalysis: PlyAnalysis | undefined,
  node: ImmutableNode,
): MoveAssessment | null {
  if (!prevAnalysis || !currAnalysis || !(node.move instanceof Move)) {
    return null;
  }

  const moverColor = node.move.color;
  const prevWr = getMoverWinRate(prevAnalysis.senteWinRate, moverColor);
  const currWr = getMoverWinRate(currAnalysis.senteWinRate, moverColor);
  const drop = Math.max(0, prevWr - currWr);
  const isBest =
    prevAnalysis.bestMoveUsi !== undefined &&
    prevAnalysis.bestMoveUsi === node.move.usi;

  if (isBest) {
    return { quality: 'best', winRateDrop: 0, label: '最善' };
  }
  if (drop >= 15) {
    return { quality: 'blunder', winRateDrop: drop, label: '悪手' };
  }
  if (drop >= 8) {
    return { quality: 'mistake', winRateDrop: drop, label: '疑問手' };
  }
  if (drop >= 4) {
    return { quality: 'inaccuracy', winRateDrop: drop, label: '緩手' };
  }
  return { quality: 'good', winRateDrop: drop, label: '好手' };
}

function emptySideStats(): SideStats {
  return {
    analyzedCount: 0,
    bestMatches: 0,
    bestMatchRate: 0,
    avgWinRateDrop: 0,
    blunders: 0,
    mistakes: 0,
    inaccuracies: 0,
  };
}

export function summarizeAnalysis(
  moves: ImmutableNode[],
  analysisMap: Map<ImmutableNode, PlyAnalysis>,
): GameAnalysisSummary {
  const black = emptySideStats();
  const white = emptySideStats();
  let blackDropSum = 0;
  let whiteDropSum = 0;
  let analyzedPlies = 0;
  let totalPlies = 0;

  for (let i = 0; i < moves.length; i++) {
    const node = moves[i];
    const isAnalyzable = i === 0 || node.move instanceof Move;
    if (!isAnalyzable) continue;
    totalPlies += 1;

    const curr = analysisMap.get(node);
    if (curr) analyzedPlies += 1;
    if (i === 0 || !(node.move instanceof Move)) continue;

    const prev = analysisMap.get(moves[i - 1]);
    const assessment = assessMove(prev, curr, node);
    if (!assessment) continue;

    const stats = node.move.color === Color.BLACK ? black : white;
    stats.analyzedCount += 1;
    if (assessment.quality === 'best') stats.bestMatches += 1;
    if (assessment.quality === 'blunder') stats.blunders += 1;
    if (assessment.quality === 'mistake') stats.mistakes += 1;
    if (assessment.quality === 'inaccuracy') stats.inaccuracies += 1;
    if (node.move.color === Color.BLACK) {
      blackDropSum += assessment.winRateDrop;
    } else {
      whiteDropSum += assessment.winRateDrop;
    }
  }

  if (black.analyzedCount > 0) {
    black.bestMatchRate = Math.round(
      (black.bestMatches / black.analyzedCount) * 100,
    );
    black.avgWinRateDrop = Number(
      (blackDropSum / black.analyzedCount).toFixed(1),
    );
  }
  if (white.analyzedCount > 0) {
    white.bestMatchRate = Math.round(
      (white.bestMatches / white.analyzedCount) * 100,
    );
    white.avgWinRateDrop = Number(
      (whiteDropSum / white.analyzedCount).toFixed(1),
    );
  }

  return {
    analyzedPlies,
    totalPlies,
    black,
    white,
  };
}

export function scoreToClampedCp(
  score: UsiScore | undefined,
  limit = 2000,
): number {
  if (!score) return 0;
  if (score.type === 'mate') {
    return isSenteWinningMate(score) ? limit : -limit;
  }
  return Math.max(-limit, Math.min(limit, score.value));
}

const ANALYSIS_BLOCK_START = '--- 解析結果 ---';
const ANALYSIS_BLOCK_END = '--- /解析結果 ---';

function stripPreviousAnalysisBlock(comment: string): string {
  const startIdx = comment.indexOf(ANALYSIS_BLOCK_START);
  const endIdx = comment.indexOf(ANALYSIS_BLOCK_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return comment;
  }
  const before = comment.slice(0, startIdx).trimEnd();
  const after = comment.slice(endIdx + ANALYSIS_BLOCK_END.length).trimStart();
  return [before, after].filter(Boolean).join('\n');
}

function formatNodeAnalysisComment(
  analysis: PlyAnalysis,
  assessment: MoveAssessment | null,
  prevAnalysis?: PlyAnalysis,
): string {
  const lines: string[] = [ANALYSIS_BLOCK_START];

  if (analysis.senteScore) {
    if (analysis.senteScore.type === 'cp') {
      const sign = analysis.senteScore.value > 0 ? '+' : '';
      lines.push(`#評価値=${sign}${analysis.senteScore.value}`);
    } else {
      const senteWins = isSenteWinningMate(analysis.senteScore);
      lines.push(`#評価値=${senteWins ? '+9999' : '-9999'}`);
    }
  }

  const qualityBadge =
    assessment &&
    (assessment.quality === 'blunder' ||
      assessment.quality === 'mistake' ||
      assessment.quality === 'best')
      ? ` [${assessment.label}]`
      : '';

  lines.push(
    `評価値: ${analysis.senteScoreLabel} (先手勝率 ${Math.round(analysis.senteWinRate)}%)${qualityBadge}${
      analysis.depth ? ` 深さ:${analysis.depth}` : ''
    }`,
  );

  if (
    assessment &&
    (assessment.quality === 'blunder' || assessment.quality === 'mistake') &&
    prevAnalysis?.bestMoveText
  ) {
    lines.push(`代替最善候補: ${prevAnalysis.bestMoveText}`);
  }
  if (analysis.bestMoveText) {
    lines.push(`次の最善手: ${analysis.bestMoveText}`);
  }
  if (analysis.pvText) {
    lines.push(`読み筋: ${analysis.pvText}`);
  }
  lines.push(ANALYSIS_BLOCK_END);
  return lines.join('\n');
}

export function buildAnnotatedKifText(
  record: ShogiRecord,
  analysisMap: Map<ImmutableNode, PlyAnalysis>,
  includeAnalysisComments: boolean,
): string {
  if (!includeAnalysisComments || analysisMap.size === 0) {
    return exportKIF(record, { returnCode: '\r\n' });
  }

  const originals = new Map<ShogiNode, string>();

  record.forEach((node) => {
    const analysis = analysisMap.get(node);
    if (!analysis) return;
    const prevAnalysis = node.prev ? analysisMap.get(node.prev) : undefined;
    const assessment = assessMove(prevAnalysis, analysis, node);
    const prevComment = node.comment;
    originals.set(node, prevComment);

    const cleaned = stripPreviousAnalysisBlock(prevComment);
    const block = formatNodeAnalysisComment(analysis, assessment, prevAnalysis);
    node.comment = cleaned ? `${cleaned}\n${block}` : block;
  });

  try {
    return exportKIF(record, { returnCode: '\r\n' });
  } finally {
    for (const [node, orig] of originals.entries()) {
      node.comment = orig;
    }
  }
}

function normalizeForShiftJis(text: string): string {
  return text.replace(/☗/g, '▲').replace(/☖/g, '△');
}

export function encodeKifDownload(
  kifText: string,
  encoding: 'utf-8' | 'shift_jis',
): { bytes: Uint8Array; mimeType: string; extension: string } {
  if (encoding === 'shift_jis') {
    const sjisSafeText = normalizeForShiftJis(kifText);
    const unicodeArray = Encoding.stringToCode(sjisSafeText);
    const sjisArray = Encoding.convert(unicodeArray, {
      to: 'SJIS',
      from: 'UNICODE',
    });
    return {
      bytes: new Uint8Array(sjisArray),
      mimeType: 'text/plain;charset=shift_jis',
      extension: 'kif',
    };
  }
  return {
    bytes: new TextEncoder().encode(kifText),
    mimeType: 'text/plain;charset=utf-8',
    extension: 'kifu',
  };
}
