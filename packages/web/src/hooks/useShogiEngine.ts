import type {
  EngineMode,
  RemoteEngineConfig,
  UsiInfo,
  UsiScore,
} from '@kifu-analyzer/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type ImmutableNode,
  type ImmutablePosition,
  Move,
  type Record as ShogiRecord,
} from 'tsshogi';
import type { BoardArrow } from '../components/ShogiBoard';
import { createEngineClient } from '../engine/createEngineClient';
import { clearEvalCaches, ENGINE_MODEL } from '../engine/models';
import {
  type EvalDownloadProgress,
  getEngineMode,
  type IEngineClient,
} from '../engine/types';
import type { PlyAnalysis } from '../shogi/analysis';
import {
  type FormattedPvMove,
  formatSenteScore,
  formatUsiPv,
  getLastMoveFromNode,
  getUsiPositionCommandBody,
  scoreToSenteWinRate,
  toSenteScore,
} from '../shogi/kifu';

export interface LivePvCandidate {
  rank: number;
  senteScore?: UsiScore;
  senteScoreLabel: string;
  senteWinRate: number;
  depth?: number;
  seldepth?: number;
  nodes?: number;
  nps?: number;
  moves: FormattedPvMove[];
  rawPv: string[];
}

export interface EngineSettings {
  threads: number;
  hashMb: number;
  multiPv: number;
  fvScale: number;
  exploreSeconds: number;
}

export interface BatchAnalysisOptions {
  mode: 'movetime' | 'depth';
  movetimeMs: number;
  depth: number;
  startPly: number;
  endPly: number;
  followBoard?: boolean;
}

export interface BatchProgress {
  running: boolean;
  completed: number;
  total: number;
  currentPly: number | null;
  currentNode: ImmutableNode | null;
  followBoard: boolean;
}

interface BatchSnapshotItem {
  node: ImmutableNode;
  ply: number;
  position: ImmutablePosition;
  positionUsi: string;
  lastMove?: Move;
}

interface PvState {
  positionUsi: string;
  map: Record<number, UsiInfo>;
}

const SPECIAL_BESTMOVES = new Set(['resign', 'win']);

function buildSnapshotItems(
  record: ShogiRecord,
  startPly: number,
  endPly: number,
): BatchSnapshotItem[] {
  const savedNode = record.current;
  const items: BatchSnapshotItem[] = [];
  const activeMoves = record.moves;
  const clampedStart = Math.max(0, Math.min(startPly, activeMoves.length - 1));
  const clampedEnd = Math.max(
    clampedStart,
    Math.min(endPly, activeMoves.length - 1),
  );

  for (let i = clampedStart; i <= clampedEnd; i++) {
    const node = activeMoves[i];
    // Skip terminal special moves (e.g. resign/timeout) where board didn't change
    if (i > 0 && !(node.move instanceof Move)) continue;
    record.goto(node.ply);
    items.push({
      node,
      ply: node.ply,
      position: record.position.clone(),
      positionUsi: getUsiPositionCommandBody(record),
      lastMove: getLastMoveFromNode(node),
    });
  }

  record.gotoNode(savedNode);
  return items;
}

function shouldReplacePvInfo(
  existing: UsiInfo | undefined,
  incoming: UsiInfo,
): boolean {
  if (!existing) return true;
  const existingBounded = Boolean(existing.score?.bound);
  const incomingBounded = Boolean(incoming.score?.bound);
  const existingDepth = existing.depth ?? 0;
  const incomingDepth = incoming.depth ?? 0;

  // Avoid letting aspiration-window fail-high/low 1-move PVs clobber a fuller exact PV
  if (!existingBounded && incomingBounded) {
    const existingLen = existing.pv?.length ?? 0;
    const incomingLen = incoming.pv?.length ?? 0;
    if (incomingDepth <= existingDepth && incomingLen <= existingLen) {
      return false;
    }
    if (incomingLen <= 1 && existingLen > 1) {
      return false;
    }
  }
  return true;
}

export function useShogiEngine(params: {
  position: ImmutablePosition;
  positionUsi: string;
  currentNode: ImmutableNode;
  lastMove?: Move;
  settings: EngineSettings;
}) {
  const { position, positionUsi, currentNode, lastMove, settings } = params;

  const engineMode: EngineMode = getEngineMode();
  const clientRef = useRef<IEngineClient | null>(null);
  const searchGenRef = useRef(0);
  const batchGenRef = useRef(0);

  const positionRef = useRef(position);
  const lastMoveRef = useRef(lastMove);
  const currentNodeRef = useRef(currentNode);
  positionRef.current = position;
  lastMoveRef.current = lastMove;
  currentNodeRef.current = currentNode;

  const [status, setStatus] = useState<string>('idle');
  const [error, setError] = useState<string | null>(null);
  const [engineInfo, setEngineInfo] = useState<{
    name: string;
    author: string;
  } | null>(null);
  const [remoteConfig, setRemoteConfig] = useState<RemoteEngineConfig | null>(
    null,
  );
  const [progressMap, setProgressMap] = useState<
    Record<string, EvalDownloadProgress>
  >({});
  const [isExploring, setIsExploring] = useState<boolean>(false);
  const [pvState, setPvState] = useState<PvState>({
    positionUsi: '',
    map: {},
  });
  const [logs, setLogs] = useState<string[]>([]);

  const [analysisMap, setAnalysisMap] = useState<
    Map<ImmutableNode, PlyAnalysis>
  >(() => new Map());
  const [batchProgress, setBatchProgress] = useState<BatchProgress>({
    running: false,
    completed: 0,
    total: 0,
    currentPly: null,
    currentNode: null,
    followBoard: true,
  });

  const appendLog = useCallback((direction: 'in' | 'out', line: string) => {
    const prefix = direction === 'out' ? '>>> ' : '<<< ';
    setLogs((prev) => {
      const next = [...prev, `${prefix}${line}`];
      return next.length > 150 ? next.slice(-150) : next;
    });
  }, []);

  const stopBatchAnalysis = useCallback(async () => {
    batchGenRef.current += 1;
    await clientRef.current?.stop();
    setBatchProgress((prev) => ({
      ...prev,
      running: false,
      currentPly: null,
      currentNode: null,
    }));
  }, []);

  const stopExploration = useCallback(async () => {
    searchGenRef.current += 1;
    setIsExploring(false);
    await clientRef.current?.stop();
  }, []);

  const initEngine = useCallback(
    async (overrideSettings?: EngineSettings) => {
      const activeSettings = overrideSettings ?? settings;

      batchGenRef.current += 1;
      searchGenRef.current += 1;
      setError(null);
      setProgressMap({});
      setPvState({ positionUsi: '', map: {} });
      setIsExploring(false);
      setBatchProgress((prev) => ({
        ...prev,
        running: false,
        currentPly: null,
        currentNode: null,
      }));
      setStatus('initializing');

      const client = createEngineClient();
      clientRef.current?.terminate();
      clientRef.current = client;

      try {
        const info = await client.init({
          threads: activeSettings.threads,
          hashMb: activeSettings.hashMb,
          multiPv: activeSettings.multiPv,
          fvScale: activeSettings.fvScale,
          engineUrl: ENGINE_MODEL.engineUrl,
          evalDirUrl: ENGINE_MODEL.evalDirUrl,
          cacheName: ENGINE_MODEL.cacheName,
          onProgress: (p) => {
            setProgressMap((prev) => ({ ...prev, [p.file]: p }));
          },
          onStatus: (phase) => setStatus(phase),
          onRawLog: appendLog,
          onError: (err) => {
            if (clientRef.current !== client) return;
            batchGenRef.current += 1;
            searchGenRef.current += 1;
            setStatus('error');
            setError(err.message);
            setIsExploring(false);
            setBatchProgress((prev) => ({
              ...prev,
              running: false,
              currentPly: null,
              currentNode: null,
            }));
          },
        });
        if (clientRef.current !== client) return false;
        setEngineInfo({ name: info.name, author: info.author });
        if (info.remoteConfig) {
          setRemoteConfig(info.remoteConfig);
        }
        setStatus('ready');
        return true;
      } catch (err) {
        if (clientRef.current === client) {
          setStatus('error');
          setError(err instanceof Error ? err.message : String(err));
        }
        return false;
      }
    },
    [appendLog, settings],
  );

  const ensureEngineReady = useCallback(async () => {
    if (status === 'ready' && clientRef.current?.ready) {
      return true;
    }
    return initEngine(settings);
  }, [initEngine, settings, status]);

  const toggleExploration = useCallback(async () => {
    if (isExploring) {
      await stopExploration();
      return;
    }
    if (batchProgress.running) {
      await stopBatchAnalysis();
    }
    const ok = await ensureEngineReady();
    if (!ok) return;
    setIsExploring(true);
  }, [
    batchProgress.running,
    ensureEngineReady,
    isExploring,
    stopBatchAnalysis,
    stopExploration,
  ]);

  const startBatchAnalysis = useCallback(
    async (record: ShogiRecord, options: BatchAnalysisOptions) => {
      // Snapshot target nodes synchronously before any async waits so user navigation cannot corrupt it
      const items = buildSnapshotItems(
        record,
        options.startPly,
        options.endPly,
      );
      if (items.length === 0) return;

      const followBoard = options.followBoard ?? true;

      if (isExploring) {
        await stopExploration();
      }
      // Note: ensureEngineReady may call initEngine which increments batchGenRef once,
      // so compute the exact expected generation to detect any external cancellation.
      const needsInit = !(status === 'ready' && clientRef.current?.ready);
      const preInitGen = ++batchGenRef.current;
      const expectedGen = needsInit ? preInitGen + 1 : preInitGen;
      const ok = await ensureEngineReady();
      if (!ok || batchGenRef.current !== expectedGen) {
        return;
      }
      const client = clientRef.current;
      if (!client?.ready) return;

      const batchGen = ++batchGenRef.current;

      setError(null);
      setPvState({ positionUsi: '', map: {} });
      setBatchProgress({
        running: true,
        completed: 0,
        total: items.length,
        currentPly: items[0].ply,
        currentNode: items[0].node,
        followBoard,
      });

      try {
        for (let idx = 0; idx < items.length; idx++) {
          if (batchGenRef.current !== batchGen) break;
          const item = items[idx];
          setBatchProgress({
            running: true,
            completed: idx,
            total: items.length,
            currentPly: item.ply,
            currentNode: item.node,
            followBoard,
          });

          let exactInfo: UsiInfo | null = null;
          let fallbackInfo: UsiInfo | null = null;
          const bestMove = await client.search({
            position: item.positionUsi,
            multiPv: 1,
            movetime:
              options.mode === 'movetime' ? options.movetimeMs : undefined,
            depth: options.mode === 'depth' ? options.depth : undefined,
            onInfo: (info) => {
              if (
                info.score &&
                (info.multipv === undefined || info.multipv === 1)
              ) {
                if (!info.score.bound) {
                  exactInfo = info;
                } else {
                  fallbackInfo = info;
                }
              }
            },
          });

          if (batchGenRef.current !== batchGen) break;

          const infoSnapshot = (exactInfo ?? fallbackInfo) as UsiInfo | null;
          let rawScore: UsiScore | undefined = infoSnapshot?.score;
          if (!rawScore) {
            if (bestMove.move === 'resign') {
              // No legal moves / checkmated side to move
              rawScore = { type: 'mate', value: '-' };
            } else if (bestMove.move === 'win') {
              // Entering-king declaration win for side to move
              rawScore = { type: 'mate', value: '+' };
            }
          }
          const senteScore = toSenteScore(rawScore, item.position.color);
          const isNormalBestMove =
            Boolean(bestMove.move) && !SPECIAL_BESTMOVES.has(bestMove.move);
          const rawPv =
            infoSnapshot?.pv && infoSnapshot.pv.length > 0
              ? infoSnapshot.pv
              : isNormalBestMove
                ? [bestMove.move]
                : [];
          const formattedPv = formatUsiPv(
            item.position,
            rawPv,
            item.lastMove,
            10,
          );
          const bestMoveUsi = isNormalBestMove
            ? bestMove.move
            : formattedPv[0]?.usi;
          const bestMoveObj = bestMoveUsi
            ? item.position.createMoveByUSI(bestMoveUsi)
            : null;
          const bestMoveText =
            formattedPv[0]?.text ??
            (bestMoveObj
              ? formatUsiPv(
                  item.position,
                  [bestMoveObj.usi],
                  item.lastMove,
                  1,
                )[0]?.text
              : undefined);

          const plyResult: PlyAnalysis = {
            ply: item.ply,
            sfen: item.position.sfen,
            senteScore,
            senteScoreLabel: formatSenteScore(senteScore),
            senteWinRate: scoreToSenteWinRate(senteScore),
            depth: infoSnapshot?.depth,
            seldepth: infoSnapshot?.seldepth,
            nodes: infoSnapshot?.nodes,
            nps: infoSnapshot?.nps,
            bestMoveUsi,
            bestMoveText,
            pvText: formattedPv.map((m) => m.text).join(' '),
            pvUsi: rawPv,
          };

          setAnalysisMap((prev) => {
            const next = new Map(prev);
            next.set(item.node, plyResult);
            return next;
          });
        }
      } catch (err) {
        if (
          batchGenRef.current === batchGen &&
          err instanceof Error &&
          err.message !== 'Engine terminated'
        ) {
          setError(err.message);
        }
      } finally {
        if (batchGenRef.current === batchGen) {
          setBatchProgress((prev) => ({
            ...prev,
            running: false,
            completed: items.length,
            currentPly: null,
            currentNode: null,
          }));
        }
      }
    },
    [ensureEngineReady, isExploring, status, stopExploration],
  );

  const clearAnalysis = useCallback(() => {
    setAnalysisMap(new Map());
    setPvState({ positionUsi: '', map: {} });
  }, []);

  const setNodeAnalysis = useCallback(
    (node: ImmutableNode, analysis: PlyAnalysis) => {
      setAnalysisMap((prev) => {
        const next = new Map(prev);
        next.set(node, analysis);
        return next;
      });
    },
    [],
  );

  const pruneAnalysis = useCallback((record: ShogiRecord) => {
    const validNodes = new Set<ImmutableNode>();
    record.forEach((node) => {
      validNodes.add(node);
    });
    setAnalysisMap((prev) => {
      let changed = false;
      for (const node of prev.keys()) {
        if (!validNodes.has(node)) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      const next = new Map<ImmutableNode, PlyAnalysis>();
      for (const [node, val] of prev.entries()) {
        if (validNodes.has(node)) {
          next.set(node, val);
        }
      }
      return next;
    });
  }, []);

  const resetEvalCache = useCallback(async () => {
    const count = await clearEvalCaches();
    appendLog('in', `Cache API cleared (${count} cache bucket(s))`);
    return count;
  }, [appendLog]);

  // Restart live exploration whenever position or MultiPV changes while exploring
  useEffect(() => {
    if (!isExploring || status !== 'ready' || batchProgress.running) return;
    const client = clientRef.current;
    if (!client?.ready) return;

    const gen = ++searchGenRef.current;
    const targetNode = currentNodeRef.current;
    const targetPos = positionRef.current;
    const targetLastMove = lastMoveRef.current;
    const targetPositionUsi = positionUsi;
    setPvState({ positionUsi: targetPositionUsi, map: {} });

    const localPvMap: Record<number, UsiInfo> = {};
    let pendingAnalysis: PlyAnalysis | null = null;
    let pvDirty = false;
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    const flushUpdates = () => {
      flushTimer = null;
      if (searchGenRef.current !== gen) return;
      if (pvDirty) {
        pvDirty = false;
        setPvState({
          positionUsi: targetPositionUsi,
          map: { ...localPvMap },
        });
      }
      if (pendingAnalysis) {
        const toSave = pendingAnalysis;
        pendingAnalysis = null;
        setAnalysisMap((prev) => {
          const existing = prev.get(targetNode);
          if (existing && (existing.depth ?? 0) > (toSave.depth ?? 0)) {
            return prev;
          }
          const next = new Map(prev);
          next.set(targetNode, toSave);
          return next;
        });
      }
    };

    const scheduleFlush = () => {
      if (flushTimer !== null) return;
      flushTimer = setTimeout(flushUpdates, 80);
    };

    const startTimer = setTimeout(() => {
      if (searchGenRef.current !== gen) return;
      const isInfinite = settings.exploreSeconds <= 0;
      client
        .search({
          position: targetPositionUsi,
          multiPv: settings.multiPv,
          infinite: isInfinite,
          movetime: isInfinite ? undefined : settings.exploreSeconds * 1000,
          onInfo: (info) => {
            if (searchGenRef.current !== gen) return;
            if (info.pv && info.pv.length > 0) {
              const rank = info.multipv ?? 1;
              if (shouldReplacePvInfo(localPvMap[rank], info)) {
                localPvMap[rank] = info;
                pvDirty = true;
              }

              // Enrich analysisMap with exact (non-bounded) rank #1 evaluations
              if (
                rank === 1 &&
                info.score &&
                !info.score.bound &&
                (info.depth ?? 0) >= 6
              ) {
                const senteScore = toSenteScore(info.score, targetPos.color);
                const formatted = formatUsiPv(
                  targetPos,
                  info.pv,
                  targetLastMove,
                  10,
                );
                pendingAnalysis = {
                  ply: targetNode.ply,
                  sfen: targetPos.sfen,
                  senteScore,
                  senteScoreLabel: formatSenteScore(senteScore),
                  senteWinRate: scoreToSenteWinRate(senteScore),
                  depth: info.depth,
                  seldepth: info.seldepth,
                  nodes: info.nodes,
                  nps: info.nps,
                  bestMoveUsi: formatted[0]?.usi ?? info.pv[0],
                  bestMoveText: formatted[0]?.text,
                  pvText: formatted.map((m) => m.text).join(' '),
                  pvUsi: info.pv,
                };
              }
              scheduleFlush();
            }
          },
        })
        .then(() => {
          if (searchGenRef.current !== gen) return;
          if (flushTimer !== null) {
            clearTimeout(flushTimer);
            flushTimer = null;
          }
          flushUpdates();
          if (!isInfinite) {
            setIsExploring(false);
          }
        })
        .catch((err) => {
          if (searchGenRef.current !== gen) return;
          if (err instanceof Error && err.message === 'Engine terminated')
            return;
          setError(err instanceof Error ? err.message : String(err));
          setIsExploring(false);
        });
    }, 80);

    return () => {
      clearTimeout(startTimer);
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      searchGenRef.current += 1;
      void client.stop();
    };
  }, [
    batchProgress.running,
    isExploring,
    positionUsi,
    settings.exploreSeconds,
    settings.multiPv,
    status,
  ]);

  useEffect(() => {
    return () => {
      clientRef.current?.terminate();
    };
  }, []);

  const candidates = useMemo<LivePvCandidate[]>(() => {
    if (pvState.positionUsi !== positionUsi) return [];
    return Object.entries(pvState.map)
      .map(([k, info]) => {
        const rank = Number(k);
        const senteScore = toSenteScore(info.score, position.color);
        const rawPv = info.pv ?? [];
        const moves = formatUsiPv(position, rawPv, lastMove, 10);
        return {
          rank,
          senteScore,
          senteScoreLabel: formatSenteScore(senteScore),
          senteWinRate: scoreToSenteWinRate(senteScore),
          depth: info.depth,
          seldepth: info.seldepth,
          nodes: info.nodes,
          nps: info.nps,
          moves,
          rawPv,
        };
      })
      .filter((c) => c.rank <= settings.multiPv)
      .sort((a, b) => a.rank - b.rank);
  }, [lastMove, position, positionUsi, pvState, settings.multiPv]);

  const arrows = useMemo<BoardArrow[]>(() => {
    const result: BoardArrow[] = [];
    for (const c of candidates.slice(0, 3)) {
      const firstMove = c.moves[0]?.move;
      if (firstMove) {
        result.push({
          rank: c.rank,
          move: firstMove,
          label: c.senteScoreLabel,
        });
      }
    }
    return result;
  }, [candidates]);

  return {
    engineMode,
    remoteConfig,
    status,
    error,
    engineInfo,
    progressMap,
    isExploring,
    candidates,
    arrows,
    logs,
    analysisMap,
    batchProgress,
    initEngine,
    toggleExploration,
    stopExploration,
    startBatchAnalysis,
    stopBatchAnalysis,
    clearAnalysis,
    setNodeAnalysis,
    pruneAnalysis,
    resetEvalCache,
  };
}
