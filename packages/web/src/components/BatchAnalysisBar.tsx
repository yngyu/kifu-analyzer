import { Download, Play, Square as StopIcon, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  BatchAnalysisOptions,
  BatchProgress,
} from '../hooks/useShogiEngine';

interface BatchAnalysisBarProps {
  recordId: number;
  maxPly: number;
  analyzedCount: number;
  batchProgress: BatchProgress;
  engineBusyInit: boolean;
  onStartBatch: (options: BatchAnalysisOptions) => void;
  onStopBatch: () => void;
  onClearAnalysis: () => void;
  onDownloadKif: (options: {
    encoding: 'utf-8' | 'shift_jis';
    includeComments: boolean;
  }) => void;
}

export function BatchAnalysisBar({
  recordId,
  maxPly,
  analyzedCount,
  batchProgress,
  engineBusyInit,
  onStartBatch,
  onStopBatch,
  onClearAnalysis,
  onDownloadKif,
}: BatchAnalysisBarProps) {
  const [mode, setMode] = useState<'movetime' | 'depth'>('movetime');
  const [movetimeMs, setMovetimeMs] = useState<number>(600);
  const [depth, setDepth] = useState<number>(10);
  const [startPly, setStartPly] = useState<number>(0);
  const [endPly, setEndPly] = useState<number>(maxPly);
  const [exportEncoding, setExportEncoding] = useState<'utf-8' | 'shift_jis'>(
    'utf-8',
  );
  const [includeComments, setIncludeComments] = useState<boolean>(true);
  const prevRecordIdRef = useRef(recordId);
  const prevMaxPlyRef = useRef(maxPly);

  useEffect(() => {
    if (prevRecordIdRef.current !== recordId) {
      prevRecordIdRef.current = recordId;
      prevMaxPlyRef.current = maxPly;
      setStartPly(0);
      setEndPly(maxPly);
      return;
    }
    const prevMax = prevMaxPlyRef.current;
    prevMaxPlyRef.current = maxPly;
    setStartPly((prev) => Math.min(prev, maxPly));
    setEndPly((prev) => (prev === prevMax ? maxPly : Math.min(prev, maxPly)));
  }, [maxPly, recordId]);

  const pct =
    batchProgress.total > 0
      ? Math.min(
          100,
          Math.round((batchProgress.completed / batchProgress.total) * 100),
        )
      : 0;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Batch analysis settings */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-slate-200">一括解析</span>

          <select
            aria-label="解析条件モード"
            value={mode}
            onChange={(e) => setMode(e.target.value as 'movetime' | 'depth')}
            disabled={batchProgress.running}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          >
            <option value="movetime">時間指定</option>
            <option value="depth">深さ指定</option>
          </select>

          {mode === 'movetime' ? (
            <select
              aria-label="1手あたりの解析時間"
              value={movetimeMs}
              onChange={(e) => setMovetimeMs(Number(e.target.value))}
              disabled={batchProgress.running}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
            >
              <option value={250}>0.25秒/手 (高速)</option>
              <option value={600}>0.6秒/手 (標準)</option>
              <option value={1000}>1.0秒/手</option>
              <option value={2000}>2.0秒/手 (精密)</option>
              <option value={5000}>5.0秒/手 (深掘り)</option>
            </select>
          ) : (
            <select
              aria-label="1手あたりの探索深さ"
              value={depth}
              onChange={(e) => setDepth(Number(e.target.value))}
              disabled={batchProgress.running}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
            >
              <option value={8}>深さ 8 (超高速)</option>
              <option value={10}>深さ 10 (標準)</option>
              <option value={12}>深さ 12 (精密)</option>
              <option value={14}>深さ 14 (深掘り)</option>
            </select>
          )}

          <div className="flex items-center gap-1 text-slate-400">
            <input
              type="number"
              aria-label="開始手数"
              min={0}
              max={maxPly}
              value={startPly}
              onChange={(e) => {
                const next = Math.max(
                  0,
                  Math.min(maxPly, Number(e.target.value) || 0),
                );
                setStartPly(next);
                setEndPly((prev) => Math.max(prev, next));
              }}
              disabled={batchProgress.running}
              className="w-14 rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-center font-mono text-xs text-slate-100"
            />
            <span>〜</span>
            <input
              type="number"
              aria-label="終了手数"
              min={0}
              max={maxPly}
              value={endPly}
              onChange={(e) => {
                const next = Math.max(
                  0,
                  Math.min(maxPly, Number(e.target.value) || 0),
                );
                setEndPly(next);
                setStartPly((prev) => Math.min(prev, next));
              }}
              disabled={batchProgress.running}
              className="w-14 rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-center font-mono text-xs text-slate-100"
            />
            <span>手</span>
          </div>

          {batchProgress.running ? (
            <button
              type="button"
              onClick={onStopBatch}
              className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500"
            >
              <StopIcon className="h-3.5 w-3.5 fill-current" />
              解析停止
            </button>
          ) : (
            <button
              type="button"
              onClick={() =>
                onStartBatch({ mode, movetimeMs, depth, startPly, endPly })
              }
              disabled={engineBusyInit}
              className="flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              棋譜全体解析
            </button>
          )}

          {analyzedCount > 0 && !batchProgress.running && (
            <button
              type="button"
              onClick={onClearAnalysis}
              title="解析結果をクリア"
              className="flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-[11px] text-slate-300 hover:bg-slate-700"
            >
              <Trash2 className="h-3 w-3" />
              クリア
            </button>
          )}
        </div>

        {/* Annotated KIF download controls */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-2 text-xs lg:border-t-0 lg:pt-0">
          <label className="flex items-center gap-1.5 text-slate-300">
            <input
              type="checkbox"
              checked={includeComments}
              onChange={(e) => setIncludeComments(e.target.checked)}
              className="rounded border-slate-600 bg-slate-950 accent-amber-400"
            />
            解析コメント付与
          </label>
          <select
            aria-label="出力文字コード"
            value={exportEncoding}
            onChange={(e) =>
              setExportEncoding(e.target.value as 'utf-8' | 'shift_jis')
            }
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          >
            <option value="utf-8">.kifu (UTF-8)</option>
            <option value="shift_jis">.kif (Shift_JIS)</option>
          </select>
          <button
            type="button"
            onClick={() =>
              onDownloadKif({
                encoding: exportEncoding,
                includeComments,
              })
            }
            className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-400"
          >
            <Download className="h-3.5 w-3.5" />
            KIF ダウンロード
          </button>
        </div>
      </div>

      {/* Progress bar while batch analysis is running */}
      {batchProgress.running && (
        <div className="space-y-1 text-xs">
          <div className="flex justify-between text-slate-300">
            <span>
              解析中: {batchProgress.currentPly ?? 0}手目 (
              {batchProgress.completed} / {batchProgress.total} 局面)
            </span>
            <span className="font-mono text-sky-300">{pct}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full bg-sky-400 transition-all duration-200"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
