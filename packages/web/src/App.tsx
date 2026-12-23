import {
  ArrowUpDown,
  ClipboardPaste,
  Eye,
  EyeOff,
  FilePlus2,
  FileUp,
  X,
} from 'lucide-react';
import {
  type ChangeEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import {
  Color,
  getBlackPlayerName,
  getWhitePlayerName,
  type ImmutableNode,
  type ImmutablePosition,
  Move,
  RecordMetadataKey,
  Record as ShogiRecord,
} from 'tsshogi';
import { BatchAnalysisBar } from './components/BatchAnalysisBar';
import { EvaluationGraph } from './components/EvaluationGraph';
import { ExplorationPanel } from './components/ExplorationPanel';
import { MoveListPanel } from './components/MoveListPanel';
import { ShogiBoard } from './components/ShogiBoard';
import { ENGINE_MODEL } from './engine/models';
import {
  type EngineSettings,
  type LivePvCandidate,
  useShogiEngine,
} from './hooks/useShogiEngine';
import { buildAnnotatedKifText, encodeKifDownload } from './shogi/analysis';
import {
  decodeKifuBytes,
  getLastMoveFromNode,
  getUsiPositionCommandBody,
  parseKifuText,
} from './shogi/kifu';

interface RecordSnapshot {
  position: ImmutablePosition;
  currentNode: ImmutableNode;
  moves: ImmutableNode[];
  positionUsi: string;
  blackName: string;
  whiteName: string;
  tournament: string | undefined;
}

function createInitialRecord(): ShogiRecord {
  return new ShogiRecord();
}

function snapshotRecord(record: ShogiRecord): RecordSnapshot {
  return {
    position: record.position.clone(),
    currentNode: record.current,
    moves: [...record.moves],
    positionUsi: getUsiPositionCommandBody(record),
    blackName: getBlackPlayerName(record.metadata)?.trim() || '先手',
    whiteName: getWhitePlayerName(record.metadata)?.trim() || '後手',
    tournament: record.metadata.getStandardMetadata(
      RecordMetadataKey.TOURNAMENT,
    ),
  };
}

async function readKifuFile(
  file: File,
): Promise<
  | { ok: true; text: string; label: string; baseName: string }
  | { ok: false; error: string }
> {
  try {
    const buffer = await file.arrayBuffer();
    const { text, encoding } = decodeKifuBytes(new Uint8Array(buffer));
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'shogi-analysis';
    return {
      ok: true,
      text,
      label: `${file.name} (${encoding.toUpperCase()})`,
      baseName,
    };
  } catch (err) {
    return {
      ok: false,
      error: `ファイルの読み込みに失敗しました: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }
}

function createRecordStore() {
  let current = createInitialRecord();
  return {
    get: () => current,
    snapshot: () => snapshotRecord(current),
    replace: (next: ShogiRecord) => {
      current = next;
      return snapshotRecord(current);
    },
    mutate: (fn: (record: ShogiRecord) => void) => {
      fn(current);
      return snapshotRecord(current);
    },
    tryMutate: (fn: (record: ShogiRecord) => boolean) => {
      if (!fn(current)) return null;
      return snapshotRecord(current);
    },
  };
}

function getDefaultEngineSettings(): EngineSettings {
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  const hwConcurrency =
    typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
  return {
    threads: isMobile ? 1 : Math.min(Math.max(1, hwConcurrency - 1), 4),
    hashMb: isMobile ? 32 : 64,
    multiPv: 3,
    fvScale: ENGINE_MODEL.fvScale,
    exploreSeconds: 10,
  };
}

export function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [recordStore] = useState(createRecordStore);
  const [snapshot, setSnapshot] = useState<RecordSnapshot>(() =>
    recordStore.snapshot(),
  );
  const [recordId, setRecordId] = useState(0);

  const [sourceLabel, setSourceLabel] = useState<string>('新規平手局面');
  const [sourceBaseName, setSourceBaseName] =
    useState<string>('shogi-analysis');
  const [kifuError, setKifuError] = useState<string | null>(null);
  const [flipped, setFlipped] = useState<boolean>(false);
  const [showArrows, setShowArrows] = useState<boolean>(true);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [pasteModalOpen, setPasteModalOpen] = useState<boolean>(false);
  const [pasteText, setPasteText] = useState<string>('');
  const [engineSettings, setEngineSettings] = useState<EngineSettings>(
    getDefaultEngineSettings,
  );

  const mutateRecord = (fn: (record: ShogiRecord) => void) => {
    setSnapshot(recordStore.mutate(fn));
  };

  const tryMutateRecord = (fn: (record: ShogiRecord) => boolean) => {
    const next = recordStore.tryMutate(fn);
    if (next) setSnapshot(next);
  };

  const {
    position,
    currentNode,
    moves,
    positionUsi,
    blackName,
    whiteName,
    tournament,
  } = snapshot;
  const lastMove = getLastMoveFromNode(currentNode);

  const engine = useShogiEngine({
    position,
    positionUsi,
    currentNode,
    lastMove,
    settings: engineSettings,
  });

  const loadRecordText = (
    text: string,
    label: string,
    baseName = 'shogi-analysis',
  ) => {
    const parsed = parseKifuText(text);
    if (parsed instanceof Error) {
      setKifuError(`棋譜の読み込みに失敗しました: ${parsed.message}`);
      return false;
    }
    void engine.stopExploration();
    void engine.stopBatchAnalysis();
    engine.clearAnalysis();
    setSnapshot(recordStore.replace(parsed));
    setRecordId((v) => v + 1);
    setSourceLabel(label);
    setSourceBaseName(baseName);
    setKifuError(null);
    return true;
  };

  const loadKifuFile = async (file: File) => {
    const result = await readKifuFile(file);
    if (!result.ok) {
      setKifuError(result.error);
      return;
    }
    loadRecordText(result.text, result.label, result.baseName);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void loadKifuFile(file);
      e.target.value = '';
    }
  };

  const onDropFile = useEffectEvent((file: File) => {
    void loadKifuFile(file);
  });

  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      setIsDragging(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) {
        setIsDragging(false);
      }
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        onDropFile(file);
      }
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  const followBatchNode = useEffectEvent((batchNode: ImmutableNode) => {
    tryMutateRecord((rec) => {
      if (rec.current === batchNode) return false;
      rec.gotoNode(batchNode);
      return true;
    });
  });

  // Follow the exact analyzed node as batch analysis progresses (when followBoard is enabled)
  useEffect(() => {
    const {
      running,
      currentNode: batchNode,
      followBoard,
    } = engine.batchProgress;
    if (running && followBoard && batchNode !== null) {
      followBatchNode(batchNode);
    }
  }, [engine.batchProgress]);

  const handleGotoPly = (ply: number) => {
    mutateRecord((rec) => {
      rec.goto(ply);
    });
  };

  const handleGoFirst = () => {
    mutateRecord((rec) => {
      rec.goto(0);
    });
  };

  const handleGoBack = () => {
    tryMutateRecord((rec) => rec.goBack());
  };

  const handleGoForward = () => {
    tryMutateRecord((rec) => rec.goForward());
  };

  const handleGoLast = () => {
    mutateRecord((rec) => {
      rec.goto(Number.MAX_SAFE_INTEGER);
    });
  };

  const handleSwitchBranch = (branchIndex: number) => {
    tryMutateRecord((rec) => rec.switchBranchByIndex(branchIndex));
  };

  const handleRemoveCurrentMove = () => {
    if (engine.batchProgress.running) return;
    tryMutateRecord((rec) => {
      if (!rec.removeCurrentMove()) return false;
      engine.pruneAnalysis(rec);
      return true;
    });
  };

  const handleBoardMove = (move: Move) => {
    if (engine.batchProgress.running) return;
    tryMutateRecord((rec) => {
      const cur = rec.current;
      // Do not allow appending moves after terminal special moves (e.g. resign/timeout)
      if (cur.ply > 0 && !(cur.move instanceof Move)) return false;
      return rec.append(move);
    });
  };

  const handleAddPvBranch = (candidate: LivePvCandidate) => {
    if (engine.batchProgress.running) return;
    const pvMoves = candidate.moves.map((m) => m.move);
    if (pvMoves.length === 0) return;
    const rec = recordStore.get();
    const addedNodes: ImmutableNode[] = [];
    for (const m of pvMoves.slice(0, 8)) {
      if (!rec.append(m)) break;
      addedNodes.push(rec.current);
    }
    if (addedNodes.length === 0) return;

    const firstNode = addedNodes[0];
    const lastNode = addedNodes[addedNodes.length - 1];
    rec.gotoNode(firstNode);

    // Seed the first branch move with the candidate's evaluation immediately
    engine.setNodeAnalysis(firstNode, {
      ply: firstNode.ply,
      sfen: rec.position.sfen,
      senteScore: candidate.senteScore,
      senteScoreLabel: candidate.senteScoreLabel,
      senteWinRate: candidate.senteWinRate,
      depth: candidate.depth,
      seldepth: candidate.seldepth,
      nodes: candidate.nodes,
      nps: candidate.nps,
      bestMoveUsi: candidate.moves[1]?.usi ?? candidate.rawPv[1],
      bestMoveText: candidate.moves[1]?.text,
      pvText: candidate.moves
        .slice(1)
        .map((m) => m.text)
        .join(' '),
      pvUsi: candidate.rawPv.slice(1),
    });
    setSnapshot(recordStore.snapshot());

    // Auto-analyze the subsequent moves in the added branch in the background
    if (addedNodes.length >= 2) {
      void engine.startBatchAnalysis(rec, {
        mode: 'movetime',
        movetimeMs: 600,
        depth: 10,
        startPly: addedNodes[1].ply,
        endPly: lastNode.ply,
        followBoard: false,
      });
    }
  };

  const handleToggleExploration = () => {
    // When starting fresh exploration on a non-initial ply without existing candidates,
    // step back 1 ply to explore alternative moves to the currently selected move.
    if (!engine.isExploring && engine.candidates.length === 0) {
      tryMutateRecord((rec) => {
        if (rec.current.ply <= 0) return false;
        rec.goBack();
        return true;
      });
    }
    void engine.toggleExploration();
  };

  const handleNewGame = () => {
    void engine.stopExploration();
    void engine.stopBatchAnalysis();
    engine.clearAnalysis();
    setSnapshot(recordStore.replace(createInitialRecord()));
    setRecordId((v) => v + 1);
    setSourceLabel('新規平手局面');
    setSourceBaseName('shogi-analysis');
    setKifuError(null);
  };

  const handleDownloadKif = (options: {
    encoding: 'utf-8' | 'shift_jis';
    includeComments: boolean;
  }) => {
    const kifText = buildAnnotatedKifText(
      recordStore.get(),
      engine.analysisMap,
      options.includeComments,
    );
    const { bytes, mimeType, extension } = encodeKifDownload(
      kifText,
      options.encoding,
    );
    const arrayBuffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(arrayBuffer).set(bytes);
    const blob = new Blob([arrayBuffer], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sourceBaseName}-analyzed.${extension}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const onWindowKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (pasteModalOpen) {
      if (e.key === 'Escape') {
        setPasteModalOpen(false);
      }
      return;
    }
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT')
    ) {
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      handleGoBack();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      handleGoForward();
    } else if (e.key === 'Home') {
      e.preventDefault();
      handleGoFirst();
    } else if (e.key === 'End') {
      e.preventDefault();
      handleGoLast();
    } else if (e.key === 'f' || e.key === 'F') {
      setFlipped((v) => !v);
    }
  });

  // Keyboard shortcuts
  useEffect(() => {
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, []);

  const isIsolated =
    typeof globalThis !== 'undefined' &&
    Boolean(globalThis.crossOriginIsolated);
  const topCandidate = engine.candidates[0];
  const currentPlyAnalysis = engine.analysisMap.get(currentNode);
  const prevPlyAnalysis = currentNode.prev
    ? engine.analysisMap.get(currentNode.prev)
    : undefined;
  const effectiveAnalysis = currentPlyAnalysis ?? prevPlyAnalysis;
  const boardWinRate =
    topCandidate?.senteWinRate ?? effectiveAnalysis?.senteWinRate ?? 50;
  const boardScoreLabel =
    topCandidate?.senteScoreLabel ?? effectiveAnalysis?.senteScoreLabel;

  const isEngineBusyInit =
    engine.status === 'initializing' ||
    engine.status === 'connecting' ||
    engine.status === 'spawning' ||
    engine.status === 'loading-wasm' ||
    engine.status === 'usi-handshake' ||
    engine.status === 'loading-eval';

  return (
    <div
      className={`flex min-h-screen flex-col bg-slate-950 text-slate-100 ${
        isDragging ? 'ring-4 ring-inset ring-amber-400/70' : ''
      }`}
    >
      {/* Top toolbar */}
      <header className="border-b border-slate-800 bg-slate-900/80 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-bold tracking-tight text-amber-300">
              将棋棋譜解析
            </h1>
            <span
              className={`hidden rounded-full px-2.5 py-0.5 text-xs sm:inline ${
                engine.engineMode === 'remote'
                  ? 'bg-sky-950/80 text-sky-300 ring-1 ring-sky-700/60'
                  : 'bg-slate-800 text-slate-300'
              }`}
            >
              {engine.engineMode === 'remote'
                ? `${engine.remoteConfig?.evalName ?? ENGINE_MODEL.name} · サーバー解析`
                : `${ENGINE_MODEL.name} · WASM 完全ローカル実行`}
            </span>
            {engine.engineMode === 'wasm' && !isIsolated && (
              <span className="rounded-full bg-rose-950 px-2.5 py-0.5 text-xs text-rose-300 ring-1 ring-rose-700">
                COOP/COEP 未有効
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".kif,.kifu,.ki2,.csa,.jkf,.sfen,.txt"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-400"
            >
              <FileUp className="h-3.5 w-3.5" />
              KIF 読み込み
            </button>
            <button
              type="button"
              onClick={() => {
                setPasteText('');
                setPasteModalOpen(true);
              }}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 transition hover:bg-slate-700"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              棋譜貼付
            </button>
            <button
              type="button"
              onClick={handleNewGame}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 transition hover:bg-slate-700"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              平手初期
            </button>
            <button
              type="button"
              onClick={() => setFlipped((v) => !v)}
              title="盤面反転 (F)"
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 transition hover:bg-slate-700"
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              反転
            </button>
            <button
              type="button"
              onClick={() => setShowArrows((v) => !v)}
              title="候補手矢印の表示切替"
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 transition hover:bg-slate-700"
            >
              {showArrows ? (
                <Eye className="h-3.5 w-3.5 text-sky-400" />
              ) : (
                <EyeOff className="h-3.5 w-3.5 text-slate-500" />
              )}
              矢印
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-3 p-4">
        {/* Game metadata & status ribbon */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-900/50 px-3.5 py-2 text-xs text-slate-300">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-slate-100">
              ☗ {blackName} vs ☖ {whiteName}
            </span>
            {tournament && <span className="text-slate-400">{tournament}</span>}
            <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-400">
              {sourceLabel}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-slate-400">
              手番:{' '}
              <strong className="text-amber-300">
                {position.color === Color.BLACK
                  ? `☗ ${blackName}`
                  : `☖ ${whiteName}`}
              </strong>
            </span>
            {position.checked && (
              <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
                王手
              </span>
            )}
            <span className="hidden text-[11px] text-slate-500 md:inline">
              (←/→ キーで局面移動 · 盤面クリックで分岐検討)
            </span>
          </div>
        </div>

        {kifuError && (
          <div className="flex items-center justify-between rounded-lg border border-rose-700 bg-rose-950/60 px-3.5 py-2 text-xs text-rose-200">
            <span>{kifuError}</span>
            <button
              type="button"
              onClick={() => setKifuError(null)}
              className="text-rose-300 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Batch analysis & KIF download bar */}
        <BatchAnalysisBar
          recordId={recordId}
          maxPly={Math.max(0, moves.length - 1)}
          analyzedCount={engine.analysisMap.size}
          batchProgress={engine.batchProgress}
          engineBusyInit={isEngineBusyInit}
          onStartBatch={(opts) =>
            void engine.startBatchAnalysis(recordStore.get(), opts)
          }
          onStopBatch={() => void engine.stopBatchAnalysis()}
          onClearAnalysis={engine.clearAnalysis}
          onDownloadKif={handleDownloadKif}
        />

        {/* Main 3-column workspace */}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(360px,560px)_280px_minmax(320px,1fr)]">
          {/* Board */}
          <div className="flex justify-center">
            <div className="w-full max-w-[560px]">
              <ShogiBoard
                position={position}
                lastMove={lastMove}
                flipped={flipped}
                blackName={blackName}
                whiteName={whiteName}
                arrows={showArrows ? engine.arrows : []}
                senteWinRate={boardWinRate}
                senteScoreLabel={boardScoreLabel}
                onMove={handleBoardMove}
              />
            </div>
          </div>

          {/* Move list & branches */}
          <MoveListPanel
            moves={moves}
            currentNode={currentNode}
            analysisMap={engine.analysisMap}
            blackName={blackName}
            isBatchRunning={engine.batchProgress.running}
            onGotoPly={handleGotoPly}
            onGoFirst={handleGoFirst}
            onGoBack={handleGoBack}
            onGoForward={handleGoForward}
            onGoLast={handleGoLast}
            onSwitchBranch={handleSwitchBranch}
            onRemoveCurrentMove={handleRemoveCurrentMove}
          />

          {/* Live Exploration */}
          <ExplorationPanel
            engineMode={engine.engineMode}
            remoteConfig={engine.remoteConfig}
            status={engine.status}
            error={engine.error}
            engineInfo={engine.engineInfo}
            progressMap={engine.progressMap}
            isExploring={engine.isExploring}
            isBatchRunning={engine.batchProgress.running}
            candidates={engine.candidates}
            logs={engine.logs}
            settings={engineSettings}
            onChangeSettings={setEngineSettings}
            onInitEngine={(override) => void engine.initEngine(override)}
            onToggleExploration={handleToggleExploration}
            onResetCache={() => void engine.resetEvalCache()}
            onPlayMove={handleBoardMove}
            onAddPvBranch={handleAddPvBranch}
          />
        </div>

        {/* Evaluation Graph */}
        <EvaluationGraph
          moves={moves}
          currentPly={currentNode.ply}
          analysisMap={engine.analysisMap}
          blackName={blackName}
          whiteName={whiteName}
          onSelectPly={handleGotoPly}
        />
      </main>

      {/* License & credits footer */}
      <footer className="border-t border-slate-800/80 bg-slate-900/40 px-4 py-3 text-center text-[11px] text-slate-500">
        <p>
          {engine.engineMode === 'remote'
            ? '棋譜解析は接続先サーバー上のネイティブ探索エンジンで実行されます。'
            : 'すべての棋譜解析はご利用端末のブラウザ内（WebAssembly）で実行され、棋譜データは外部サーバーへ送信されません。'}
        </p>
        <p className="mt-1">
          探索エンジン:{' '}
          <a
            href="https://github.com/yaneurao/YaneuraOu"
            target="_blank"
            rel="noreferrer"
            className="text-slate-400 underline hover:text-slate-200"
          >
            やねうら王 (GPLv3)
          </a>{' '}
          / 評価関数:{' '}
          <a
            href="https://yaneurao.fanbox.cc/posts/12761272"
            target="_blank"
            rel="noreferrer"
            className="text-slate-400 underline hover:text-slate-200"
          >
            つようら王11mini (MIT License)
          </a>{' '}
          / 棋譜処理:{' '}
          <a
            href="https://github.com/sunfish-shogi/tsshogi"
            target="_blank"
            rel="noreferrer"
            className="text-slate-400 underline hover:text-slate-200"
          >
            tsshogi (MIT License)
          </a>{' '}
          / 本アプリ: GPL-3.0-only
        </p>
      </footer>

      {/* Paste KIF / SFEN modal */}
      {pasteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-xl rounded-xl border border-slate-700 bg-slate-900 p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">
                棋譜テキスト貼り付け (KIF / KIFU / KI2 / CSA / SFEN / USI)
              </h2>
              <button
                type="button"
                onClick={() => setPasteModalOpen(false)}
                className="text-slate-400 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              rows={10}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="ここに KIF / KIFU / CSA / SFEN などを貼り付けてください..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPasteModalOpen(false)}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={() => {
                  if (
                    loadRecordText(pasteText, '貼り付け棋譜', 'pasted-kifu')
                  ) {
                    setPasteModalOpen(false);
                  }
                }}
                className="rounded-lg bg-amber-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                読み込む
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
