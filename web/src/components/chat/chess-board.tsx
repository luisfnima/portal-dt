import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Chess, type Square } from "chess.js";
import { toast } from "sonner";
import { Flag } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader } from "@/components/ui/overlay";
import { useConfirm } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";
import { CHAT_KEYS, useChat } from "./chat-provider";
import type { ChessGame } from "./types";

// "︎" pide la versión de texto del símbolo (sin él, algunos sistemas dibujan el peón como emoji)
const GLYPH: Record<string, string> = { k: "♚︎", q: "♛︎", r: "♜︎", b: "♝︎", n: "♞︎", p: "♟︎" };
const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];
const PROMOTIONS = ["q", "r", "b", "n"] as const;

/** Reconstruye la partida con las jugadas guardadas, para saber la última jugada */
function replay(game: ChessGame) {
  const board = new Chess();
  let last: { from: string; to: string } | null = null;
  try {
    for (const san of game.moves) {
      const mv = board.move(san);
      last = { from: mv.from, to: mv.to };
    }
  } catch {
    /* si algo no cuadra, se usa la posición guardada */
  }
  return { board: board.fen() === game.fen ? board : new Chess(game.fen), last };
}

function statusText(game: ChessGame, board: Chess, myColor: "w" | "b" | null) {
  const winner = game.winnerId ? (game.white.id === game.winnerId ? game.white.name : game.black.name) : null;
  switch (game.status) {
    case "INVITED":
      return "Esperando a que acepten la invitación";
    case "CHECKMATE":
      return `Jaque mate · ganó ${winner}`;
    case "RESIGNED":
      return `Rendición · ganó ${winner}`;
    case "STALEMATE":
      return "Tablas por ahogado";
    case "DRAW":
      return "Tablas";
    case "DECLINED":
      return "Invitación rechazada";
    default: {
      const turnName = board.turn() === "w" ? game.white.name : game.black.name;
      const mine = myColor === board.turn();
      return `${mine ? "Tu turno" : `Turno de ${turnName}`}${board.inCheck() ? " · ¡Jaque!" : ""}`;
    }
  }
}

export function ChessDialog() {
  const { chessGameId, openChess, userId } = useChat();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data: game } = useQuery({
    queryKey: CHAT_KEYS.chess(chessGameId ?? ""),
    queryFn: () => api.get<ChessGame>(`/chat/chess/${chessGameId}`),
    enabled: !!chessGameId,
  });
  const [selected, setSelected] = React.useState<Square | null>(null);
  const [promotion, setPromotion] = React.useState<{ from: Square; to: Square } | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setSelected(null);
    setPromotion(null);
  }, [game?.fen]);

  const { board, last } = React.useMemo(() => (game ? replay(game) : { board: new Chess(), last: null }), [game]);
  if (!chessGameId) return null;

  const myColor = game ? (game.white.id === userId ? "w" : game.black.id === userId ? "b" : null) : null;
  const flipped = myColor === "b";
  const playable = game?.status === "ACTIVE" && myColor === board.turn();
  const targets = selected ? new Set(board.moves({ square: selected, verbose: true }).map((m) => m.to)) : new Set<string>();
  const checkSquare = board.inCheck()
    ? board
        .board()
        .flat()
        .find((p) => p?.type === "k" && p.color === board.turn())?.square
    : undefined;

  const move = async (from: Square, to: Square, promo?: (typeof PROMOTIONS)[number]) => {
    if (!game) return;
    setBusy(true);
    try {
      const updated = await api.post<ChessGame>(`/chat/chess/${game.id}/move`, { from, to, promotion: promo });
      qc.setQueryData(CHAT_KEYS.chess(game.id), updated);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
      setSelected(null);
      setPromotion(null);
    }
  };

  const onSquare = (sq: Square) => {
    if (!playable || busy) return;
    const piece = board.get(sq);
    if (selected && targets.has(sq)) {
      const moving = board.get(selected);
      if (moving?.type === "p" && (sq[1] === "8" || sq[1] === "1")) return setPromotion({ from: selected, to: sq });
      return void move(selected, sq);
    }
    setSelected(piece && piece.color === myColor ? sq : null);
  };

  const resign = async () => {
    if (!game) return;
    if (!(await confirm({ title: "¿Rendirte?", description: "La partida termina y gana tu rival.", confirmText: "Rendirme", destructive: true }))) return;
    api.post(`/chat/chess/${game.id}/resign`).catch((e) => toast.error(e.message));
  };

  const ranks = flipped ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];
  const files = flipped ? [...FILES].reverse() : FILES;
  const top = flipped ? game?.white : game?.black;
  const bottom = flipped ? game?.black : game?.white;

  return (
    <Dialog open onOpenChange={(o) => !o && openChess(null)}>
      <DialogContent className="max-w-[min(560px,calc(100vw-16px))] gap-3 p-4 sm:p-5">
        <DialogHeader title="Ajedrez" description={game ? statusText(game, board, myColor) : "Cargando partida…"} />
        {game && (
          <>
            <PlayerRow name={top!.name} color={flipped ? "w" : "b"} active={game.status === "ACTIVE" && board.turn() === (flipped ? "w" : "b")} />
            <div className="relative mx-auto aspect-square w-full max-w-[480px] overflow-hidden rounded-md border select-none">
              <div className="grid size-full grid-cols-8 grid-rows-8">
                {ranks.map((rank) =>
                  files.map((file, fi) => {
                    const sq = `${file}${rank}` as Square;
                    const piece = board.get(sq);
                    const dark = (FILES.indexOf(file) + rank) % 2 === 1;
                    const isLast = last && (last.from === sq || last.to === sq);
                    return (
                      <button
                        key={sq}
                        type="button"
                        onClick={() => onSquare(sq)}
                        aria-label={`${sq}${piece ? ` ${piece.color === "w" ? "blanca" : "negra"} ${piece.type}` : ""}`}
                        className={cn(
                          "relative grid place-items-center",
                          dark ? "bg-neutral-400 dark:bg-neutral-600" : "bg-neutral-100 dark:bg-neutral-300",
                          isLast && "bg-brand/25! dark:bg-brand/40!",
                          selected === sq && "bg-brand/45!",
                          checkSquare === sq && "bg-brand/70!",
                          playable && "cursor-pointer",
                        )}
                      >
                        {piece && (
                          <span
                            className={cn("text-[min(9vw,44px)] leading-none", piece.color === "w" ? "text-white" : "text-neutral-900")}
                            style={{ textShadow: piece.color === "w" ? "0 0 1px #000, 0 0 1px #000, 0 1px 2px rgba(0,0,0,.5)" : "0 1px 1px rgba(255,255,255,.35)" }}
                          >
                            {GLYPH[piece.type]}
                          </span>
                        )}
                        {targets.has(sq) && <span className={cn("absolute rounded-full bg-brand/60", piece ? "inset-1 bg-transparent ring-4 ring-brand/60" : "size-1/4")} />}
                        {fi === 0 && <span className="absolute top-0.5 left-1 text-[9px] font-semibold text-neutral-700">{rank}</span>}
                        {rank === ranks[7] && <span className="absolute right-1 bottom-0 text-[9px] font-semibold text-neutral-700">{file}</span>}
                      </button>
                    );
                  }),
                )}
              </div>
              {promotion && (
                <div className="absolute inset-0 grid place-items-center bg-black/50">
                  <div className="grid gap-2 rounded-lg bg-background p-3 shadow-lg">
                    <p className="text-center text-13 font-medium">Coronar como</p>
                    <div className="flex gap-1.5">
                      {PROMOTIONS.map((p) => (
                        <button key={p} type="button" onClick={() => move(promotion.from, promotion.to, p)} className="grid size-12 place-items-center rounded-md border text-3xl hover:bg-accent">
                          {GLYPH[p]}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
            <PlayerRow name={bottom!.name} color={flipped ? "b" : "w"} active={game.status === "ACTIVE" && board.turn() === (flipped ? "b" : "w")} />
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate text-xs text-muted-foreground" title={game.moves.join(" ")}>
                {game.moves.length ? `Jugadas: ${game.moves.slice(-8).join(" ")}` : "Aún no hay jugadas"}
              </p>
              {game.status === "ACTIVE" && myColor && (
                <Button size="sm" variant="outline" onClick={resign}>
                  <Flag /> Rendirse
                </Button>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PlayerRow({ name, color, active }: { name: string; color: "w" | "b"; active: boolean }) {
  return (
    <div className="flex items-center gap-2 text-13">
      <span className={cn("size-3 rounded-full border", color === "w" ? "bg-white" : "bg-neutral-900")} />
      <span className={cn("font-medium", active && "text-brand")}>{name}</span>
      {active && <span className="size-1.5 animate-pulse rounded-full bg-brand" />}
    </div>
  );
}
