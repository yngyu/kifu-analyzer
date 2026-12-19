import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  GitBranch,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { ImmutableNode } from 'tsshogi';
import { assessMove, type PlyAnalysis } from '../shogi/analysis';
import { getSiblingBranches, isMainLineNode } from '../shogi/kifu';

interface MoveListPanelProps {
  moves: ImmutableNode[];
  currentNode: ImmutableNode;
  analysisMap: Map<ImmutableNode, PlyAnalysis>;
  blackName?: string;
  isBatchRunning?: boolean;
  onGotoPly: (ply: number) => void;
  onGoFirst: () => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onGoLast: () => void;
  onSwitchBranch: (branchIndex: number) => void;
  onRemoveCurrentMove: () => void;
}

export function MoveListPanel({
  moves,
  currentNode,
  analysisMap,
  blackName = '先手',
  isBatchRunning = false,
  onGotoPly,
  onGoFirst,
  onGoBack,
  onGoForward,
  onGoLast,
  onSwitchBranch,
  onRemoveCurrentMove,
}: MoveListPanelProps) {
  const activeRowRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (currentNode.ply >= 0) {
      activeRowRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [currentNode]);

  const siblingBranches =
    currentNode.ply > 0 ? getSiblingBranches(currentNode) : [];
  const currentAnalysis = analysisMap.get(currentNode);

  return (
    <div className="flex h-full flex-col rounded-xl border border-slate-800 bg-slate-900/70">
      <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2">
        <span className="text-xs font-semibold text-slate-200">
          棋譜 ({currentNode.ply} / {Math.max(0, moves.length - 1)} 手)
        </span>
        {currentNode.ply > 0 && !isMainLineNode(currentNode) && (
          <button
            type="button"
            onClick={onRemoveCurrentMove}
            disabled={isBatchRunning}
            title="この分岐手以降を削除"
            className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-rose-300 hover:bg-rose-950/70 disabled:opacity-45"
          >
            <Trash2 className="h-3 w-3" />
            分岐削除
          </button>
        )}
      </div>

      {/* Transport bar */}
      <div className="grid grid-cols-4 gap-1 border-b border-slate-800 p-2">
        <button
          type="button"
          onClick={onGoFirst}
          disabled={currentNode.ply === 0}
          aria-label="初手へ"
          className="flex items-center justify-center rounded bg-slate-800 py-1.5 text-slate-200 transition hover:bg-slate-700 disabled:opacity-35"
        >
          <ChevronsLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onGoBack}
          disabled={currentNode.ply === 0}
          aria-label="1手戻る"
          className="flex items-center justify-center rounded bg-slate-800 py-1.5 text-slate-200 transition hover:bg-slate-700 disabled:opacity-35"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onGoForward}
          disabled={!currentNode.next}
          aria-label="1手進む"
          className="flex items-center justify-center rounded bg-slate-800 py-1.5 text-slate-200 transition hover:bg-slate-700 disabled:opacity-35"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onGoLast}
          disabled={!currentNode.next}
          aria-label="最終手へ"
          className="flex items-center justify-center rounded bg-slate-800 py-1.5 text-slate-200 transition hover:bg-slate-700 disabled:opacity-35"
        >
          <ChevronsRight className="h-4 w-4" />
        </button>
      </div>

      {/* Sibling branch switcher when current ply has multiple branches */}
      {siblingBranches.length > 1 && (
        <div className="border-b border-slate-800 bg-indigo-950/35 px-3 py-2">
          <div className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold text-indigo-300">
            <GitBranch className="h-3.5 w-3.5" />
            {currentNode.ply}手目の分岐 ({siblingBranches.length})
          </div>
          <div className="flex flex-wrap gap-1">
            {siblingBranches.map((branchNode, idx) => {
              const isSelected = branchNode === currentNode;
              return (
                <button
                  key={`${branchNode.ply}-${branchNode.branchIndex}-${branchNode.displayText}`}
                  type="button"
                  onClick={() => onSwitchBranch(idx)}
                  className={`rounded px-2 py-0.5 text-xs transition ${
                    isSelected
                      ? 'bg-indigo-500 font-semibold text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {idx === 0 ? '本譜: ' : `変化${idx}: `}
                  {branchNode.displayText}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Move list */}
      <div className="max-h-[420px] flex-1 overflow-y-auto p-1.5 font-mono text-xs">
        {moves.map((node, idx) => {
          const isCurrent = node === currentNode;
          const hasAltBranch =
            node.ply > 0 && getSiblingBranches(node).length > 1;
          const analysis = analysisMap.get(node);
          const prevAnalysis =
            idx > 0 ? analysisMap.get(moves[idx - 1]) : undefined;
          const assessment = assessMove(prevAnalysis, analysis, node);

          return (
            <button
              key={`${node.ply}-${node.branchIndex}`}
              ref={isCurrent ? activeRowRef : null}
              type="button"
              onClick={() => onGotoPly(node.ply)}
              className={`flex w-full items-center justify-between gap-1 rounded px-2 py-1 text-left transition ${
                isCurrent
                  ? 'bg-amber-500/25 font-semibold text-amber-200 ring-1 ring-amber-500/50'
                  : 'text-slate-300 hover:bg-slate-800/80'
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="w-6 shrink-0 text-right text-slate-500">
                  {node.ply}
                </span>
                <span className="truncate">
                  {node.ply === 0 ? '開始局面' : node.displayText}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {assessment?.quality === 'blunder' && (
                  <span className="rounded bg-rose-600/85 px-1 text-[10px] font-bold text-white">
                    悪
                  </span>
                )}
                {assessment?.quality === 'mistake' && (
                  <span className="rounded bg-amber-500/85 px-1 text-[10px] font-bold text-slate-950">
                    疑
                  </span>
                )}
                {analysis && (
                  <span className="text-[10px] text-slate-400">
                    {analysis.senteScoreLabel}
                  </span>
                )}
                {hasAltBranch && (
                  <span
                    title="分岐あり"
                    className="rounded bg-indigo-500/25 px-1 text-[10px] text-indigo-300"
                  >
                    分
                  </span>
                )}
                {node.comment && (
                  <span
                    title={node.comment}
                    className="rounded bg-slate-700 px-1 text-[10px] text-slate-300"
                  >
                    注
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {/* Current ply analysis summary or comment */}
      {(currentAnalysis || currentNode.comment) && (
        <div className="space-y-1.5 border-t border-slate-800 bg-slate-950/60 p-2.5 text-xs text-slate-300">
          {currentAnalysis && (
            <div className="space-y-0.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-amber-300">
                  解析: {currentAnalysis.senteScoreLabel} (☗ {blackName}{' '}
                  {Math.round(currentAnalysis.senteWinRate)}%)
                </span>
                {currentAnalysis.depth && (
                  <span className="font-mono text-slate-500">
                    深さ {currentAnalysis.depth}
                  </span>
                )}
              </div>
              {currentAnalysis.pvText && (
                <p className="font-mono text-[11px] leading-snug text-slate-400">
                  {currentAnalysis.pvText}
                </p>
              )}
            </div>
          )}
          {currentNode.comment && (
            <div>
              <div className="mb-0.5 text-[11px] font-semibold text-slate-400">
                コメント
              </div>
              <p className="max-h-20 overflow-y-auto whitespace-pre-wrap text-[11px]">
                {currentNode.comment}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
