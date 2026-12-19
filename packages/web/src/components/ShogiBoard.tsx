import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Color,
  type ImmutablePosition,
  type Move,
  PieceType,
  Square,
} from 'tsshogi';

export interface BoardArrow {
  rank: number;
  move: Move;
  label?: string;
}

interface ShogiBoardProps {
  position: ImmutablePosition;
  lastMove?: Move;
  flipped?: boolean;
  blackName?: string;
  whiteName?: string;
  arrows?: BoardArrow[];
  senteWinRate?: number;
  senteScoreLabel?: string;
  onMove: (move: Move) => void;
}

interface BoardCellProps {
  sq: Square;
  x: number;
  y: number;
  pieceType: PieceType | null;
  pieceColor: Color | null;
  rotated: boolean;
  isSelected: boolean;
  isLegalDest: boolean;
  isLastTo: boolean;
  isLastFrom: boolean;
  onSelect: (square: Square) => void;
}

const BoardCell = memo(function BoardCell({
  sq,
  x,
  y,
  pieceType,
  pieceColor,
  rotated,
  isSelected,
  isLegalDest,
  isLastTo,
  isLastFrom,
  onSelect,
}: BoardCellProps) {
  let fill = 'transparent';
  if (isSelected) {
    fill = 'rgba(245, 158, 11, 0.45)';
  } else if (isLastTo) {
    fill = 'rgba(234, 179, 8, 0.38)';
  } else if (isLastFrom) {
    fill = 'rgba(234, 179, 8, 0.18)';
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: SVG board cell cannot be a native HTML button
    <g
      role="button"
      tabIndex={0}
      aria-label={`${sq.file}筋${sq.rank}段`}
      onClick={() => onSelect(sq)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(sq);
        }
      }}
      className="cursor-pointer outline-none"
    >
      <rect
        x={x}
        y={y}
        width={CELL}
        height={CELL}
        fill={fill}
        stroke="#5c3a12"
        strokeWidth={0.9}
      />

      {isLegalDest && (
        <circle
          cx={x + CELL / 2}
          cy={y + CELL / 2}
          r={pieceType !== null ? CELL * 0.44 : 8}
          fill={pieceType !== null ? 'none' : 'rgba(14, 165, 233, 0.45)'}
          stroke={pieceType !== null ? 'rgba(14, 165, 233, 0.85)' : 'none'}
          strokeWidth={pieceType !== null ? 3 : 0}
        />
      )}

      {pieceType !== null && pieceColor !== null && (
        <g
          transform={`translate(${x + CELL / 2}, ${y + CELL / 2}) ${
            rotated ? 'rotate(180)' : ''
          }`}
        >
          <polygon
            points="0,-23 17,-15 20,22 -20,22 -17,-15"
            fill="#f7e3b5"
            stroke="#784a18"
            strokeWidth="1.2"
          />
          <text
            x={0}
            y={8}
            textAnchor="middle"
            fontSize="24"
            fontWeight="700"
            fill={isPromotedPiece(pieceType) ? '#b91c1c' : '#1c1917'}
            style={{
              fontFamily:
                '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", serif',
            }}
          >
            {pieceKanji(pieceType, pieceColor)}
          </text>
        </g>
      )}
    </g>
  );
});

const HAND_ORDER: PieceType[] = [
  PieceType.ROOK,
  PieceType.BISHOP,
  PieceType.GOLD,
  PieceType.SILVER,
  PieceType.KNIGHT,
  PieceType.LANCE,
  PieceType.PAWN,
];

const RANK_KANJI = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const FILE_LABELS = ['９', '８', '７', '６', '５', '４', '３', '２', '１'];

function pieceKanji(type: PieceType, color: Color): string {
  switch (type) {
    case PieceType.KING:
      return color === Color.BLACK ? '玉' : '王';
    case PieceType.ROOK:
      return '飛';
    case PieceType.BISHOP:
      return '角';
    case PieceType.GOLD:
      return '金';
    case PieceType.SILVER:
      return '銀';
    case PieceType.KNIGHT:
      return '桂';
    case PieceType.LANCE:
      return '香';
    case PieceType.PAWN:
      return '歩';
    case PieceType.DRAGON:
      return '龍';
    case PieceType.HORSE:
      return '馬';
    case PieceType.PROM_SILVER:
      return '全';
    case PieceType.PROM_KNIGHT:
      return '圭';
    case PieceType.PROM_LANCE:
      return '杏';
    case PieceType.PROM_PAWN:
      return 'と';
  }
}

function isPromotedPiece(type: PieceType): boolean {
  return (
    type === PieceType.DRAGON ||
    type === PieceType.HORSE ||
    type === PieceType.PROM_SILVER ||
    type === PieceType.PROM_KNIGHT ||
    type === PieceType.PROM_LANCE ||
    type === PieceType.PROM_PAWN
  );
}

type Selection =
  | { kind: 'square'; square: Square }
  | { kind: 'hand'; pieceType: PieceType; color: Color };

interface PendingPromotion {
  unpromoted: Move;
  promoted: Move;
  displayCol: number;
  displayRow: number;
}

const CELL = 56;
const MARGIN_LEFT = 14;
const MARGIN_TOP = 24;
const MARGIN_RIGHT = 26;
const MARGIN_BOTTOM = 14;
const BOARD_SIZE = CELL * 9;
const SVG_WIDTH = MARGIN_LEFT + BOARD_SIZE + MARGIN_RIGHT;
const SVG_HEIGHT = MARGIN_TOP + BOARD_SIZE + MARGIN_BOTTOM;

function toDisplayCoords(
  square: Square,
  flipped: boolean,
): { col: number; row: number } {
  const col = flipped ? 8 - square.x : square.x;
  const row = flipped ? 8 - square.y : square.y;
  return { col, row };
}

function squareCenter(
  square: Square,
  flipped: boolean,
): { x: number; y: number } {
  const { col, row } = toDisplayCoords(square, flipped);
  return {
    x: MARGIN_LEFT + col * CELL + CELL / 2,
    y: MARGIN_TOP + row * CELL + CELL / 2,
  };
}

function HandBar({
  color,
  position,
  isTurn,
  selectedPiece,
  onSelectPiece,
  label,
}: {
  color: Color;
  position: ImmutablePosition;
  isTurn: boolean;
  selectedPiece: PieceType | null;
  onSelectPiece: (pieceType: PieceType) => void;
  label: string;
}) {
  const hand = position.hand(color);
  return (
    <div
      className={`flex min-h-11 flex-wrap items-center gap-1.5 rounded-lg border px-3 py-1.5 transition ${
        isTurn
          ? 'border-amber-500/60 bg-slate-900/90'
          : 'border-slate-800 bg-slate-900/50'
      }`}
    >
      <span
        className={`mr-1 text-xs font-semibold ${
          isTurn ? 'text-amber-300' : 'text-slate-400'
        }`}
      >
        {label}
      </span>
      {HAND_ORDER.map((pieceType) => {
        const count = hand.count(pieceType);
        if (count === 0) return null;
        const selected = selectedPiece === pieceType;
        return (
          <button
            key={pieceType}
            type="button"
            disabled={!isTurn}
            onClick={() => onSelectPiece(pieceType)}
            className={`relative flex items-center gap-0.5 rounded border px-2 py-0.5 text-sm font-bold transition ${
              selected
                ? 'border-amber-400 bg-amber-400/25 text-amber-200 ring-1 ring-amber-400'
                : isTurn
                  ? 'border-amber-800/70 bg-[#e7c587] text-slate-950 hover:brightness-105'
                  : 'border-slate-700 bg-slate-800 text-slate-300'
            }`}
          >
            <span>{pieceKanji(pieceType, color)}</span>
            {count > 1 && (
              <span className="text-[11px] font-semibold opacity-80">
                {count}
              </span>
            )}
          </button>
        );
      })}
      {HAND_ORDER.every((pt) => hand.count(pt) === 0) && (
        <span className="text-xs text-slate-500">持ち駒なし</span>
      )}
    </div>
  );
}

export function ShogiBoard({
  position,
  lastMove,
  flipped = false,
  blackName = '先手',
  whiteName = '後手',
  arrows = [],
  senteWinRate,
  senteScoreLabel,
  onMove,
}: ShogiBoardProps) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [pendingPromotion, setPendingPromotion] =
    useState<PendingPromotion | null>(null);

  // Reset transient selection whenever position changes
  const positionKey = position.sfen;
  const [prevPositionKey, setPrevPositionKey] = useState(positionKey);
  if (positionKey !== prevPositionKey) {
    setPrevPositionKey(positionKey);
    setSelection(null);
    setPendingPromotion(null);
  }

  const legalDestinations = useMemo(() => {
    const map = new Map<
      number,
      { unpromoted: Move | null; promoted: Move | null }
    >();
    if (!selection) return map;

    const from =
      selection.kind === 'square' ? selection.square : selection.pieceType;

    for (const sq of Square.all) {
      const baseMove = position.createMove(from, sq);
      if (!baseMove) continue;
      const canUnpromoted = position.isValidMove(baseMove);
      let promotedMove: Move | null = null;
      if (selection.kind === 'square') {
        const cand = baseMove.withPromote();
        if (position.isValidMove(cand)) {
          promotedMove = cand;
        }
      }
      if (canUnpromoted || promotedMove) {
        map.set(sq.index, {
          unpromoted: canUnpromoted ? baseMove : null,
          promoted: promotedMove,
        });
      }
    }
    return map;
  }, [position, selection]);

  const handleSquareClick = (square: Square) => {
    if (pendingPromotion) {
      setPendingPromotion(null);
      return;
    }

    // If a piece is already selected and clicked square is a legal destination
    if (selection) {
      const target = legalDestinations.get(square.index);
      if (target) {
        if (target.unpromoted && target.promoted) {
          const { col, row } = toDisplayCoords(square, flipped);
          setPendingPromotion({
            unpromoted: target.unpromoted,
            promoted: target.promoted,
            displayCol: col,
            displayRow: row,
          });
          return;
        }
        const chosen = target.promoted ?? target.unpromoted;
        if (chosen) {
          setSelection(null);
          onMove(chosen);
          return;
        }
      }
    }

    // Otherwise toggle / pick own piece on the clicked square
    const piece = position.board.at(square);
    if (piece && piece.color === position.color) {
      if (selection?.kind === 'square' && selection.square.equals(square)) {
        setSelection(null);
      } else {
        setSelection({ kind: 'square', square });
      }
    } else {
      setSelection(null);
    }
  };

  const handleSelectHand = (color: Color, pieceType: PieceType) => {
    setPendingPromotion(null);
    if (color !== position.color) return;
    if (
      selection?.kind === 'hand' &&
      selection.color === color &&
      selection.pieceType === pieceType
    ) {
      setSelection(null);
    } else {
      setSelection({ kind: 'hand', color, pieceType });
    }
  };

  const handleSquareClickRef = useRef(handleSquareClick);
  useLayoutEffect(() => {
    handleSquareClickRef.current = handleSquareClick;
  });
  const stableHandleSquareClick = useCallback((sq: Square) => {
    handleSquareClickRef.current(sq);
  }, []);

  const topColor = flipped ? Color.BLACK : Color.WHITE;
  const bottomColor = flipped ? Color.WHITE : Color.BLACK;
  const topLabel =
    topColor === Color.BLACK ? `☗ ${blackName}` : `☖ ${whiteName}`;
  const bottomLabel =
    bottomColor === Color.BLACK ? `☗ ${blackName}` : `☖ ${whiteName}`;

  const clampedSenteWinRate = Math.max(0, Math.min(100, senteWinRate ?? 50));
  const sentePctRounded = Math.round(clampedSenteWinRate);
  const gotePctRounded = 100 - sentePctRounded;

  return (
    <div className="flex flex-col gap-2 select-none">
      <HandBar
        color={topColor}
        position={position}
        isTurn={position.color === topColor}
        selectedPiece={
          selection?.kind === 'hand' && selection.color === topColor
            ? selection.pieceType
            : null
        }
        onSelectPiece={(pt) => handleSelectHand(topColor, pt)}
        label={topLabel}
      />

      <div className="relative w-full">
          <svg
            viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
            className="w-full h-auto rounded-lg shadow-xl ring-1 ring-amber-900/60"
            role="img"
            aria-label="将棋盤"
          >
            <defs>
              <linearGradient id="boardWood" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ebd09a" />
                <stop offset="50%" stopColor="#e2be7b" />
                <stop offset="100%" stopColor="#d7ae65" />
              </linearGradient>
              <marker
                id="arrow-primary"
                viewBox="0 0 10 10"
                refX="7"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#0284c7" />
              </marker>
              <marker
                id="arrow-secondary"
                viewBox="0 0 10 10"
                refX="7"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path
                  d="M 0 1 L 10 5 L 0 9 z"
                  fill="#6366f1"
                  fillOpacity="0.65"
                />
              </marker>
            </defs>

            {/* Outer wooden frame */}
            <rect
              x={0}
              y={0}
              width={SVG_WIDTH}
              height={SVG_HEIGHT}
              fill="url(#boardWood)"
            />

            {/* File labels (9..1 or 1..9 when flipped) */}
            {FILE_LABELS.map((label, idx) => {
              const displayIdx = flipped ? 8 - idx : idx;
              return (
                <text
                  key={label}
                  x={MARGIN_LEFT + displayIdx * CELL + CELL / 2}
                  y={16}
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="600"
                  fill="#451a03"
                >
                  {label}
                </text>
              );
            })}

            {/* Rank labels (一..九 or 九..一 when flipped) */}
            {RANK_KANJI.map((label, idx) => {
              const displayIdx = flipped ? 8 - idx : idx;
              return (
                <text
                  key={label}
                  x={MARGIN_LEFT + BOARD_SIZE + 13}
                  y={MARGIN_TOP + displayIdx * CELL + CELL / 2 + 4}
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="600"
                  fill="#451a03"
                >
                  {label}
                </text>
              );
            })}

            {/* Board cells + highlights + pieces */}
            {Square.all.map((sq) => {
              const { col, row } = toDisplayCoords(sq, flipped);
              const x = MARGIN_LEFT + col * CELL;
              const y = MARGIN_TOP + row * CELL;
              const piece = position.board.at(sq);

              const isSelected =
                selection?.kind === 'square' && selection.square.equals(sq);
              const isLegalDest = legalDestinations.has(sq.index);
              const isLastTo = lastMove?.to.equals(sq) ?? false;
              const isLastFrom =
                lastMove?.from instanceof Square && lastMove.from.equals(sq);

              const rotated =
                piece !== null &&
                ((!flipped && piece.color === Color.WHITE) ||
                  (flipped && piece.color === Color.BLACK));

              return (
                <BoardCell
                  key={sq.index}
                  sq={sq}
                  x={x}
                  y={y}
                  pieceType={piece?.type ?? null}
                  pieceColor={piece?.color ?? null}
                  rotated={rotated}
                  isSelected={isSelected}
                  isLegalDest={isLegalDest}
                  isLastTo={isLastTo}
                  isLastFrom={isLastFrom}
                  onSelect={stableHandleSquareClick}
                />
              );
            })}

            {/* Outer crisp border & star points */}
            <rect
              x={MARGIN_LEFT}
              y={MARGIN_TOP}
              width={BOARD_SIZE}
              height={BOARD_SIZE}
              fill="none"
              stroke="#451a03"
              strokeWidth={2}
              pointerEvents="none"
            />
            {[3, 6].flatMap((gx) =>
              [3, 6].map((gy) => (
                <circle
                  key={`${gx}-${gy}`}
                  cx={MARGIN_LEFT + gx * CELL}
                  cy={MARGIN_TOP + gy * CELL}
                  r={3}
                  fill="#451a03"
                  pointerEvents="none"
                />
              )),
            )}

            {/* MultiPV Best-move arrows & ghost drop pieces overlay */}
            {[...arrows]
              .sort((a, b) => b.rank - a.rank)
              .map((item) => {
                const isPrimary = item.rank === 1;
                const to = squareCenter(item.move.to, flipped);

                if (item.move.from instanceof Square) {
                  const from = squareCenter(item.move.from, flipped);
                  const dx = to.x - from.x;
                  const dy = to.y - from.y;
                  const len = Math.hypot(dx, dy) || 1;
                  const trimStart = 12;
                  const trimEnd = 14;
                  const x1 = from.x + (dx / len) * trimStart;
                  const y1 = from.y + (dy / len) * trimStart;
                  const x2 = to.x - (dx / len) * trimEnd;
                  const y2 = to.y - (dy / len) * trimEnd;

                  return (
                    <g
                      key={`arrow-${item.rank}-${item.move.usi}`}
                      pointerEvents="none"
                    >
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={isPrimary ? '#0284c7' : '#6366f1'}
                        strokeOpacity={isPrimary ? 0.82 : 0.45}
                        strokeWidth={isPrimary ? 6 : 4}
                        strokeLinecap="round"
                        markerEnd={
                          isPrimary
                            ? 'url(#arrow-primary)'
                            : 'url(#arrow-secondary)'
                        }
                      />
                    </g>
                  );
                }

                // Drop move indicator: semi-transparent ghost piece
                const dropRotated =
                  (!flipped && item.move.color === Color.WHITE) ||
                  (flipped && item.move.color === Color.BLACK);

                return (
                  <g
                    key={`drop-${item.rank}-${item.move.usi}`}
                    transform={`translate(${to.x}, ${to.y}) ${
                      dropRotated ? 'rotate(180)' : ''
                    }`}
                    opacity={isPrimary ? 0.58 : 0.34}
                    pointerEvents="none"
                  >
                    <polygon
                      points="0,-23 17,-15 20,22 -20,22 -17,-15"
                      fill="#f7e3b5"
                      stroke={isPrimary ? '#0284c7' : '#6366f1'}
                      strokeWidth={isPrimary ? 2.2 : 1.6}
                    />
                    <text
                      x={0}
                      y={8}
                      textAnchor="middle"
                      fontSize="24"
                      fontWeight="700"
                      fill="#1c1917"
                      style={{
                        fontFamily:
                          '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", serif',
                      }}
                    >
                      {pieceKanji(item.move.pieceType, item.move.color)}
                    </text>
                  </g>
                );
              })}
          </svg>

          {/* Promotion choice popover */}
          {pendingPromotion && (
            <div
              className="absolute z-20 flex gap-1.5 rounded-lg border border-amber-400 bg-slate-950/95 p-2 shadow-2xl"
              style={{
                left: `${Math.min(
                  72,
                  Math.max(
                    4,
                    ((pendingPromotion.displayCol + 0.5) / 9) * 100 - 12,
                  ),
                )}%`,
                top: `${Math.min(
                  78,
                  Math.max(
                    4,
                    ((pendingPromotion.displayRow + 0.5) / 9) * 100 - 8,
                  ),
                )}%`,
              }}
            >
              <button
                type="button"
                onClick={() => {
                  const chosen = pendingPromotion.promoted;
                  setPendingPromotion(null);
                  setSelection(null);
                  onMove(chosen);
                }}
                className="rounded bg-rose-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-rose-500"
              >
                成
              </button>
              <button
                type="button"
                onClick={() => {
                  const chosen = pendingPromotion.unpromoted;
                  setPendingPromotion(null);
                  setSelection(null);
                  onMove(chosen);
                }}
                className="rounded bg-slate-700 px-3 py-1.5 text-sm font-bold text-slate-100 hover:bg-slate-600"
              >
                不成
              </button>
            </div>
          )}
      </div>

      <HandBar
        color={bottomColor}
        position={position}
        isTurn={position.color === bottomColor}
        selectedPiece={
          selection?.kind === 'hand' && selection.color === bottomColor
            ? selection.pieceType
            : null
        }
        onSelectPiece={(pt) => handleSelectHand(bottomColor, pt)}
        label={bottomLabel}
      />

      {/* Persistent horizontal evaluation bar */}
      <div
        className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2"
        title={`☗ ${blackName}: ${sentePctRounded}% / ☖ ${whiteName}: ${gotePctRounded}% (${senteScoreLabel ?? '-'})`}
      >
        <div className="mb-1 flex items-center justify-between gap-2 font-mono text-[11px]">
          <span className="truncate text-emerald-300">
            ☗ {blackName} {sentePctRounded}%
          </span>
          <span className="shrink-0 text-slate-300">
            {senteScoreLabel ?? '±0'}
          </span>
          <span className="truncate text-right text-rose-300">
            {gotePctRounded}% {whiteName} ☖
          </span>
        </div>
        <div className="relative flex h-3 w-full overflow-hidden rounded-full border border-slate-700 bg-slate-800">
          <div
            className="h-full bg-emerald-400/90 transition-all duration-300"
            style={{ width: `${clampedSenteWinRate}%` }}
          />
          <div
            className="h-full bg-rose-500/85 transition-all duration-300"
            style={{ width: `${100 - clampedSenteWinRate}%` }}
          />
          <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-slate-950/80" />
        </div>
      </div>
    </div>
  );
}
