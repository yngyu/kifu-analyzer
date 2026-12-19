import { Activity } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ImmutableNode } from 'tsshogi';
import {
  assessMove,
  type PlyAnalysis,
  scoreToClampedCp,
  summarizeAnalysis,
} from '../shogi/analysis';

interface EvaluationGraphProps {
  moves: ImmutableNode[];
  currentPly: number;
  analysisMap: Map<ImmutableNode, PlyAnalysis>;
  blackName?: string;
  whiteName?: string;
  onSelectPly: (ply: number) => void;
}

type GraphMode = 'winrate' | 'cp';

const WIDTH = 820;
const HEIGHT = 176;
const PAD_LEFT = 42;
const PAD_RIGHT = 14;
const PAD_TOP = 14;
const PAD_BOTTOM = 22;
const PLOT_W = WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_H = HEIGHT - PAD_TOP - PAD_BOTTOM;
const CP_LIMIT = 2000;

export function EvaluationGraph({
  moves,
  currentPly,
  analysisMap,
  blackName = '先手',
  whiteName = '後手',
  onSelectPly,
}: EvaluationGraphProps) {
  const [mode, setMode] = useState<GraphMode>('winrate');
  const [hoverPly, setHoverPly] = useState<number | null>(null);

  const maxPly = Math.max(0, moves.length - 1);
  const scaleMaxPly = Math.max(1, maxPly);
  const summary = useMemo(
    () => summarizeAnalysis(moves, analysisMap),
    [analysisMap, moves],
  );

  const points = useMemo(() => {
    return moves.map((node, idx) => {
      const analysis = analysisMap.get(node);
      const prevAnalysis =
        idx > 0 ? analysisMap.get(moves[idx - 1]) : undefined;
      const assessment = assessMove(prevAnalysis, analysis, node);
      const x = PAD_LEFT + (idx / scaleMaxPly) * PLOT_W;

      let y: number | null = null;
      if (analysis) {
        if (mode === 'winrate') {
          y = PAD_TOP + ((100 - analysis.senteWinRate) / 100) * PLOT_H;
        } else {
          const cp = scoreToClampedCp(analysis.senteScore, CP_LIMIT);
          y = PAD_TOP + ((CP_LIMIT - cp) / (CP_LIMIT * 2)) * PLOT_H;
        }
      }

      return {
        node,
        ply: node.ply,
        x,
        y,
        analysis,
        prevAnalysis,
        assessment,
      };
    });
  }, [analysisMap, mode, moves, scaleMaxPly]);

  // Build contiguous polyline segments for analyzed plies
  const segments = useMemo(() => {
    const result: Array<Array<{ x: number; y: number }>> = [];
    let current: Array<{ x: number; y: number }> = [];
    for (const pt of points) {
      if (pt.y !== null) {
        current.push({ x: pt.x, y: pt.y });
      } else if (current.length > 0) {
        result.push(current);
        current = [];
      }
    }
    if (current.length > 0) result.push(current);
    return result;
  }, [points]);

  const midY = PAD_TOP + PLOT_H / 2;
  const activePoint = points.find((p) => p.ply === currentPly);
  const hoveredPoint =
    hoverPly !== null ? points.find((p) => p.ply === hoverPly) : undefined;

  const yLabels =
    mode === 'winrate'
      ? [
          { y: PAD_TOP, text: '100%' },
          { y: midY, text: '50%' },
          { y: PAD_TOP + PLOT_H, text: '0%' },
        ]
      : [
          { y: PAD_TOP, text: '+2000' },
          { y: midY, text: '0' },
          { y: PAD_TOP + PLOT_H, text: '-2000' },
        ];

  const handlePointerToPly = (clientX: number, el: HTMLElement): number => {
    if (maxPly === 0) return moves[0]?.ply ?? 0;
    const rect = el.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * WIDTH;
    const ratio = Math.max(0, Math.min(1, (relX - PAD_LEFT) / PLOT_W));
    const idx = Math.round(ratio * maxPly);
    return moves[idx]?.ply ?? 0;
  };

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Activity className="h-4 w-4 text-emerald-400" />
            形勢グラフ
          </div>

          {summary.analyzedPlies > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
              <span className="rounded bg-slate-800 px-2 py-0.5">
                解析済 {summary.analyzedPlies}/{summary.totalPlies}
              </span>
              {summary.black.analyzedCount > 0 && (
                <span className="rounded bg-emerald-950/70 px-2 py-0.5 text-emerald-200 ring-1 ring-emerald-800/60">
                  ☗ {blackName} 一致 {summary.black.bestMatchRate}% · 悪手{' '}
                  {summary.black.blunders} · 疑問 {summary.black.mistakes}
                </span>
              )}
              {summary.white.analyzedCount > 0 && (
                <span className="rounded bg-rose-950/70 px-2 py-0.5 text-rose-200 ring-1 ring-rose-800/60">
                  ☖ {whiteName} 一致 {summary.white.bestMatchRate}% · 悪手{' '}
                  {summary.white.blunders} · 疑問 {summary.white.mistakes}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-950 p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setMode('winrate')}
            className={`rounded-md px-2.5 py-1 transition ${
              mode === 'winrate'
                ? 'bg-slate-800 font-semibold text-amber-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            先手勝率 (%)
          </button>
          <button
            type="button"
            onClick={() => setMode('cp')}
            className={`rounded-md px-2.5 py-1 transition ${
              mode === 'cp'
                ? 'bg-slate-800 font-semibold text-amber-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            評価値 (±2000)
          </button>
        </div>
      </div>

      {/* Hover / Active tooltip ribbon */}
      <div className="mb-1.5 flex min-h-5 flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        {(() => {
          const target = hoveredPoint ?? activePoint;
          if (!target)
            return <span>棋譜を一括解析すると形勢の推移が表示されます</span>;
          const label =
            target.ply === 0
              ? '開始局面'
              : `${target.ply}手目 ${target.node.displayText}`;
          if (!target.analysis) {
            return <span>{label} — 未解析</span>;
          }
          return (
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-semibold text-slate-200">{label}</span>
              <span className="font-mono text-amber-300">
                {target.analysis.senteScoreLabel} (☗ {blackName}{' '}
                {Math.round(target.analysis.senteWinRate)}%)
              </span>
              {target.assessment &&
                (target.assessment.quality === 'blunder' ||
                  target.assessment.quality === 'mistake') && (
                  <span
                    className={`rounded px-1.5 py-0.5 font-semibold ${
                      target.assessment.quality === 'blunder'
                        ? 'bg-rose-600/80 text-white'
                        : 'bg-amber-600/80 text-slate-950'
                    }`}
                  >
                    {target.assessment.label} (-
                    {target.assessment.winRateDrop.toFixed(1)}%)
                  </span>
                )}
              {target.assessment &&
                (target.assessment.quality === 'blunder' ||
                  target.assessment.quality === 'mistake') &&
                target.prevAnalysis?.bestMoveText && (
                  <span className="text-slate-400">
                    代案候補:{' '}
                    <strong className="text-sky-300">
                      {target.prevAnalysis.bestMoveText}
                    </strong>
                  </span>
                )}
              {target.analysis.bestMoveText && (
                <span className="text-slate-400">
                  最善応手:{' '}
                  <strong className="text-slate-200">
                    {target.analysis.bestMoveText}
                  </strong>
                </span>
              )}
            </div>
          );
        })()}
        <span className="hidden text-[10px] text-slate-500 sm:inline">
          グラフをクリックして手数移動
        </span>
      </div>

      <div
        role="slider"
        tabIndex={0}
        aria-label="形勢推移グラフ"
        aria-valuemin={0}
        aria-valuemax={maxPly}
        aria-valuenow={currentPly}
        className="w-full cursor-crosshair rounded-lg bg-slate-950/80 ring-1 ring-slate-800/80 outline-none focus:ring-amber-500/60"
        onMouseMove={(e) => {
          setHoverPly(handlePointerToPly(e.clientX, e.currentTarget));
        }}
        onMouseLeave={() => setHoverPly(null)}
        onClick={(e) => {
          const ply = handlePointerToPly(e.clientX, e.currentTarget);
          onSelectPly(ply);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            e.stopPropagation();
            if (currentPly > 0) onSelectPly(currentPly - 1);
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            e.stopPropagation();
            if (currentPly < maxPly) onSelectPly(currentPly + 1);
          }
        }}
      >
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="block h-40 w-full"
          aria-hidden="true"
        >
          <defs>
            <clipPath id="clip-sente-half">
              <rect
                x={PAD_LEFT}
                y={PAD_TOP}
                width={PLOT_W}
                height={PLOT_H / 2}
              />
            </clipPath>
            <clipPath id="clip-gote-half">
              <rect x={PAD_LEFT} y={midY} width={PLOT_W} height={PLOT_H / 2} />
            </clipPath>
          </defs>

          {/* Horizontal grid lines */}
          {yLabels.map((item) => (
            <g key={item.text}>
              <line
                x1={PAD_LEFT}
                y1={item.y}
                x2={PAD_LEFT + PLOT_W}
                y2={item.y}
                stroke={item.y === midY ? '#475569' : '#1e293b'}
                strokeDasharray={item.y === midY ? '4 4' : undefined}
                strokeWidth={1}
              />
              <text
                x={PAD_LEFT - 6}
                y={item.y + 3.5}
                textAnchor="end"
                fontSize="10"
                fill="#64748b"
                fontFamily="monospace"
              >
                {item.text}
              </text>
            </g>
          ))}

          {/* X-axis ply ticks */}
          {(() => {
            const ticks: number[] = [];
            if (maxPly === 0) {
              ticks.push(0);
            } else {
              const step = Math.max(1, Math.ceil(maxPly / 10));
              for (let p = 0; p <= maxPly; p += step) ticks.push(p);
              if (ticks[ticks.length - 1] !== maxPly) ticks.push(maxPly);
            }
            return ticks.map((p) => {
              const x = PAD_LEFT + (p / scaleMaxPly) * PLOT_W;
              return (
                <text
                  key={`tick-${p}`}
                  x={x}
                  y={HEIGHT - 5}
                  textAnchor="middle"
                  fontSize="10"
                  fill="#64748b"
                  fontFamily="monospace"
                >
                  {p}
                </text>
              );
            });
          })()}

          {/* Area fills & line segments */}
          {segments.map((seg) => {
            const polylineStr = seg
              .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
              .join(' ');
            const first = seg[0];
            const last = seg[seg.length - 1];
            const areaPath = `M ${first.x.toFixed(1)},${midY} ${seg
              .map((p) => `L ${p.x.toFixed(1)},${p.y.toFixed(1)}`)
              .join(' ')} L ${last.x.toFixed(1)},${midY} Z`;

            return (
              <g key={`seg-${first.x.toFixed(1)}-${last.x.toFixed(1)}`}>
                <path
                  d={areaPath}
                  fill="rgba(16, 185, 129, 0.25)"
                  clipPath="url(#clip-sente-half)"
                />
                <path
                  d={areaPath}
                  fill="rgba(244, 63, 94, 0.25)"
                  clipPath="url(#clip-gote-half)"
                />
                <polyline
                  points={polylineStr}
                  fill="none"
                  stroke="#f8fafc"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </g>
            );
          })}

          {/* Blunder & Mistake dots */}
          {points.map((pt) => {
            if (pt.y === null || !pt.assessment) return null;
            if (pt.assessment.quality === 'blunder') {
              return (
                <circle
                  key={`dot-${pt.ply}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={4.2}
                  fill="#ef4444"
                  stroke="#0f172a"
                  strokeWidth={1.2}
                />
              );
            }
            if (pt.assessment.quality === 'mistake') {
              return (
                <circle
                  key={`dot-${pt.ply}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={3.5}
                  fill="#f59e0b"
                  stroke="#0f172a"
                  strokeWidth={1.2}
                />
              );
            }
            return null;
          })}

          {/* Hover vertical hairline */}
          {hoveredPoint && (
            <line
              x1={hoveredPoint.x}
              y1={PAD_TOP}
              x2={hoveredPoint.x}
              y2={PAD_TOP + PLOT_H}
              stroke="rgba(148, 163, 184, 0.45)"
              strokeWidth={1}
            />
          )}

          {/* Active current ply cursor */}
          {activePoint && (
            <g>
              <line
                x1={activePoint.x}
                y1={PAD_TOP}
                x2={activePoint.x}
                y2={PAD_TOP + PLOT_H}
                stroke="#fbbf24"
                strokeWidth={1.6}
              />
              {activePoint.y !== null && (
                <circle
                  cx={activePoint.x}
                  cy={activePoint.y}
                  r={5}
                  fill="#fbbf24"
                  stroke="#0f172a"
                  strokeWidth={1.5}
                />
              )}
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}
