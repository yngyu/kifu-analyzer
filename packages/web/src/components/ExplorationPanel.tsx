import type { EngineMode, RemoteEngineConfig } from '@kifu-analyzer/shared';
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  GitBranchPlus,
  Play,
  PlayCircle,
  RefreshCw,
  Server,
  Settings2,
  Square as StopIcon,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import type { Move } from 'tsshogi';
import { ENGINE_MODEL } from '../engine/models';
import type { EvalDownloadProgress } from '../engine/types';
import type { EngineSettings, LivePvCandidate } from '../hooks/useShogiEngine';
import { isSenteWinningMate } from '../shogi/kifu';

interface ExplorationPanelProps {
  engineMode: EngineMode;
  remoteConfig: RemoteEngineConfig | null;
  status: string;
  error: string | null;
  engineInfo: { name: string; author: string } | null;
  progressMap: Record<string, EvalDownloadProgress>;
  isExploring: boolean;
  isBatchRunning: boolean;
  candidates: LivePvCandidate[];
  logs: string[];
  settings: EngineSettings;
  onChangeSettings: (next: EngineSettings) => void;
  onInitEngine: (override?: EngineSettings) => void;
  onToggleExploration: () => void;
  onResetCache: () => void;
  onPlayMove: (move: Move) => void;
  onAddPvBranch: (candidate: LivePvCandidate) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function scoreColorClass(candidate: LivePvCandidate): string {
  const s = candidate.senteScore;
  if (!s) return 'text-slate-300';
  if (s.type === 'mate') {
    return isSenteWinningMate(s) ? 'text-emerald-300' : 'text-rose-300';
  }
  if (s.value >= 150) return 'text-emerald-300';
  if (s.value <= -150) return 'text-rose-300';
  return 'text-amber-300';
}

export function ExplorationPanel({
  engineMode,
  remoteConfig,
  status,
  error,
  engineInfo,
  progressMap,
  isExploring,
  isBatchRunning,
  candidates,
  logs,
  settings,
  onChangeSettings,
  onInitEngine,
  onToggleExploration,
  onResetCache,
  onPlayMove,
  onAddPvBranch,
}: ExplorationPanelProps) {
  const [showSettings, setShowSettings] = useState(false);
  const [showLogs, setShowLogs] = useState(false);

  const isRemote = engineMode === 'remote';
  const maxMultiPv = isRemote ? (remoteConfig?.maxMultiPv ?? 5) : 5;
  const evalLabel = isRemote
    ? (remoteConfig?.evalName ?? ENGINE_MODEL.name)
    : ENGINE_MODEL.name;

  const isBusyInit =
    status === 'initializing' ||
    status === 'connecting' ||
    status === 'spawning' ||
    status === 'loading-wasm' ||
    status === 'usi-handshake' ||
    status === 'loading-eval';

  return (
    <div className="flex flex-col gap-3">
      {/* Control card */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {isRemote ? (
              <Server className="h-4 w-4 text-sky-400" />
            ) : (
              <Cpu className="h-4 w-4 text-amber-400" />
            )}
            <div>
              <div className="text-xs font-semibold text-slate-100">
                リアルタイム検討 ({evalLabel})
              </div>
              <div className="text-[11px] text-slate-400">
                状態: <span className="font-mono text-amber-300">{status}</span>
                {engineInfo
                  ? ` · ${engineInfo.name}`
                  : isRemote
                    ? ' · サーバー解析'
                    : ` · ${ENGINE_MODEL.sizeLabel}`}
                {isRemote && remoteConfig
                  ? ` (${remoteConfig.threads}T / ${remoteConfig.hashMb}MB)`
                  : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              title="エンジン設定"
              aria-label="エンジン設定"
              className="rounded-lg border border-slate-700 bg-slate-800 p-2 text-slate-300 transition hover:bg-slate-700"
            >
              <Settings2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onToggleExploration}
              disabled={isBusyInit}
              title={
                isExploring
                  ? '検討を停止'
                  : 'この手に代わる候補手（1手前の局面）を検討'
              }
              className={`flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                isExploring
                  ? 'bg-rose-600 text-white hover:bg-rose-500'
                  : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
              }`}
            >
              {isExploring ? (
                <>
                  <StopIcon className="h-3.5 w-3.5 fill-current" />
                  検討停止
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  {status === 'ready' ? '検討開始' : '起動して検討'}
                </>
              )}
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-rose-700 bg-rose-950/60 p-2.5 text-xs text-rose-200">
            {error}
          </div>
        )}

        {/* Download / Cache progress */}
        {Object.values(progressMap).length > 0 && isBusyInit && (
          <div className="mt-3 space-y-1.5">
            {Object.values(progressMap).map((p) => {
              const hasTotal = p.total > 0;
              const pct = hasTotal
                ? Math.min(100, Math.round((p.loaded / p.total) * 100))
                : 0;
              return (
                <div key={p.file} className="space-y-0.5 text-[11px]">
                  <div className="flex justify-between text-slate-400">
                    <span>
                      {p.file} {p.cached ? '(Cache)' : ''}
                    </span>
                    <span>
                      {formatBytes(p.loaded)}
                      {hasTotal ? ` / ${formatBytes(p.total)} (${pct}%)` : ''}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full bg-amber-400 transition-all ${
                        hasTotal ? '' : 'w-full animate-pulse opacity-60'
                      }`}
                      style={hasTotal ? { width: `${pct}%` } : undefined}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Collapsible engine settings */}
        {showSettings && (
          <div className="mt-3 space-y-3 border-t border-slate-800 pt-3">
            {isRemote && remoteConfig && (
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2 text-[11px] text-slate-400">
                サーバー設定: Threads {remoteConfig.threads} / USI_Hash{' '}
                {remoteConfig.hashMb}MB / FV_SCALE {remoteConfig.fvScale}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2.5">
              {!isRemote && (
                <>
                  <label className="flex flex-col gap-1 text-[11px] text-slate-400">
                    Threads (再起動で反映)
                    <input
                      type="number"
                      min={1}
                      max={8}
                      value={settings.threads}
                      onChange={(e) =>
                        onChangeSettings({
                          ...settings,
                          threads: Math.max(
                            1,
                            Math.min(8, Number(e.target.value) || 1),
                          ),
                        })
                      }
                      className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] text-slate-400">
                    USI_Hash MB (再起動で反映)
                    <input
                      type="number"
                      min={16}
                      max={512}
                      step={16}
                      value={settings.hashMb}
                      onChange={(e) =>
                        onChangeSettings({
                          ...settings,
                          hashMb: Math.max(
                            16,
                            Math.min(512, Number(e.target.value) || 64),
                          ),
                        })
                      }
                      className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                    />
                  </label>
                </>
              )}
              <label className="flex flex-col gap-1 text-[11px] text-slate-400">
                MultiPV 候補数 (即時反映)
                <input
                  type="number"
                  min={1}
                  max={maxMultiPv}
                  value={Math.min(settings.multiPv, maxMultiPv)}
                  onChange={(e) =>
                    onChangeSettings({
                      ...settings,
                      multiPv: Math.max(
                        1,
                        Math.min(maxMultiPv, Number(e.target.value) || 3),
                      ),
                    })
                  }
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                />
              </label>
              {!isRemote && (
                <label className="flex flex-col gap-1 text-[11px] text-slate-400">
                  FV_SCALE (再起動で反映)
                  <input
                    type="number"
                    min={1}
                    max={128}
                    value={settings.fvScale}
                    onChange={(e) =>
                      onChangeSettings({
                        ...settings,
                        fvScale: Math.max(
                          1,
                          Math.min(128, Number(e.target.value) || 24),
                        ),
                      })
                    }
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                  />
                </label>
              )}
              <label
                className={`${isRemote ? '' : 'col-span-2'} flex flex-col gap-1 text-[11px] text-slate-400`}
              >
                検討の自動打ち切り時間 (即時反映)
                <select
                  value={settings.exploreSeconds}
                  onChange={(e) =>
                    onChangeSettings({
                      ...settings,
                      exploreSeconds: Number(e.target.value),
                    })
                  }
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                >
                  <option value={5}>5秒 (サクッと確認)</option>
                  <option value={10}>10秒 (標準)</option>
                  <option value={20}>20秒 (じっくり)</option>
                  <option value={30}>30秒 (深掘り)</option>
                  <option value={0}>無制限 (手動停止)</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              {!isRemote ? (
                <button
                  type="button"
                  onClick={onResetCache}
                  className="flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
                >
                  <Trash2 className="h-3 w-3" />
                  評価関数キャッシュ削除
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => onInitEngine()}
                disabled={isBusyInit}
                className="flex items-center gap-1 rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                <RefreshCw className="h-3 w-3" />
                {isRemote ? 'サーバーへ再接続' : '再起動して反映'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* MultiPV candidates list */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-200">
            候補手 (MultiPV · 先手視点)
          </h2>
          {candidates[0]?.nps !== undefined && (
            <span className="font-mono text-[11px] text-slate-400">
              {candidates[0].nps.toLocaleString()} NPS
            </span>
          )}
        </div>

        {candidates.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500">
            {isBatchRunning
              ? '棋譜全体の一括解析を実行中です...'
              : isExploring
                ? '探索中...'
                : '「起動して検討」を押すと現在局面の最善手と読み筋をリアルタイム表示します'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {candidates.map((c) => {
              const firstMove = c.moves[0]?.move;
              return (
                <div
                  key={c.rank}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-mono text-xs">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${
                          c.rank === 1
                            ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        #{c.rank}
                      </span>
                      <span
                        className={`text-sm font-bold ${scoreColorClass(c)}`}
                      >
                        {c.senteScoreLabel}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        深さ {c.depth ?? '-'}
                        {c.seldepth ? `/${c.seldepth}` : ''}
                      </span>
                      {c.nodes !== undefined && (
                        <span className="text-[11px] text-slate-500">
                          {(c.nodes / 1000).toFixed(1)}k nodes
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      {firstMove && (
                        <button
                          type="button"
                          onClick={() => onPlayMove(firstMove)}
                          disabled={isBatchRunning}
                          title="この初手を盤面に指す"
                          className="flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-200 transition hover:bg-slate-700 disabled:opacity-45"
                        >
                          <PlayCircle className="h-3 w-3 text-sky-400" />
                          1手指す
                        </button>
                      )}
                      {c.moves.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onAddPvBranch(c)}
                          disabled={isBatchRunning}
                          title="読み筋を分岐手順として棋譜に追加し各手を解析"
                          className="flex items-center gap-1 rounded bg-indigo-950/80 px-2 py-1 text-[11px] text-indigo-200 ring-1 ring-indigo-700/60 transition hover:bg-indigo-900 disabled:opacity-45"
                        >
                          <GitBranchPlus className="h-3 w-3" />
                          分岐追加
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="mt-1.5 font-mono text-xs leading-relaxed text-slate-200">
                    {c.moves.length > 0
                      ? c.moves.map((m) => m.text).join(' ')
                      : c.rawPv.slice(0, 10).join(' ')}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Collapsible USI logs */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70">
        <button
          type="button"
          onClick={() => setShowLogs((v) => !v)}
          className="flex w-full items-center justify-between px-3.5 py-2 text-xs font-semibold text-slate-300 hover:text-slate-100"
        >
          <span>USI ログ ({logs.length})</span>
          {showLogs ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </button>
        {showLogs && (
          <pre className="max-h-48 overflow-y-auto border-t border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-slate-400">
            {logs.length === 0 ? '(ログなし)' : logs.join('\n')}
          </pre>
        )}
      </div>
    </div>
  );
}
