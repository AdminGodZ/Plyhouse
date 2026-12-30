import { Chess, type Color, type Square } from 'chess.js'

const value = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 }
/** Giving away less than this is an even exchange, such as a bishop for a knight. */
export const SACRIFICE = 50
function materialBalance(chess: Chess, side: Color): number {
  return chess
    .board()
    .flat()
    .reduce(
      (total, piece) => total + (piece ? value[piece.type] * (piece.color === side ? 1 : -1) : 0),
      0
    )
}
export interface StaticExchangeLimits {
  maxNodes?: number
  maxDepth?: number
}
// Legal-capture minimax, including pinned attackers, king safety, x-rays and
// promotions. Both players may decline the exchange. Only the target square
// participates; this is evidence of material offered, not a positional score.
// An unfinished required branch returns null and cannot establish a witness.
export function staticExchange(
  fen: string,
  square: Square,
  limits: StaticExchangeLimits = {}
): number | null {
  const chess = new Chess(fen)
  let budget = limits.maxNodes ?? 1500
  const maxDepth = limits.maxDepth ?? 16
  if (
    !Number.isSafeInteger(budget) ||
    budget < 0 ||
    !Number.isSafeInteger(maxDepth) ||
    maxDepth < 0
  )
    throw new Error('SEE limits must be non-negative safe integers.')
  const visit = (depth: number): number | null => {
    if (budget-- <= 0) return null
    const captures = chess
      .moves({ verbose: true })
      .filter((move) => move.to === square && move.captured)
    // Zero is an established leaf, not a substitute for unsearched replies.
    if (!captures.length) return 0
    if (depth >= maxDepth) return null
    let best = 0
    for (const move of captures) {
      const gain = value[move.captured!] + (move.promotion ? value[move.promotion] - value.p : 0)
      chess.move(move.san)
      const reply = visit(depth + 1)
      chess.undo()
      if (reply === null) return null
      best = Math.max(best, gain - reply)
    }
    return best
  }
  return visit(0)
}
export function sacrificeEvidence(
  beforeFen: string,
  afterFen: string,
  uci: string
): { square: string; netLoss: number } | null {
  const before = new Chess(beforeFen)
  const after = new Chess(afterFen)
  const side = before.turn()
  const move = before
    .moves({ verbose: true })
    .find((candidate) => candidate.from + candidate.to + (candidate.promotion || '') === uci)
  if (!move) return null
  // Include en passant and promotion gains, which are absent from a simple
  // lookup of the destination square before the move.
  const gain =
    (move.captured ? value[move.captured] : 0) +
    (move.promotion ? value[move.promotion] - value.p : 0)
  let best: { square: string; netLoss: number } | null = null
  for (const piece of after.board().flat()) {
    if (
      !piece ||
      piece.color !== side ||
      piece.type === 'p' ||
      piece.type === 'k' ||
      (move.promotion && piece.square === move.to) ||
      !after.isAttacked(piece.square, after.turn())
    )
      continue
    const exchange = staticExchange(afterFen, piece.square)
    if (exchange === null) continue
    const netLoss = exchange - gain
    if (netLoss >= SACRIFICE && (!best || netLoss > best.netLoss))
      best = { square: piece.square, netLoss }
  }
  return best
}
function lineMaterialChanges(fen: string, pv: string[], side: Color, quietOnly = false): number[] {
  const chess = new Chess(fen)
  const initial = materialBalance(chess, side)
  const changes = [0]
  // Material snapshots after the subject's response avoid treating an ordinary
  // capture/recapture as a lost piece. This short witness is deliberately
  // conservative; longer positional lines do not establish an immediate loss.
  for (const uci of pv.slice(0, 16)) {
    const mover = chess.turn()
    try {
      chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
    } catch {
      break
    }
    if ((mover === side && (!quietOnly || !chess.isCheck())) || chess.isGameOver())
      changes.push(materialBalance(chess, side) - initial)
  }
  return changes
}
export function lineMaterialChange(fen: string, pv: string[], side: Color): number {
  const chess = new Chess(fen)
  const initial = materialBalance(chess, side)
  const captureSquares = new Set<Square>()
  // Read the whole supplied line: cropping it after a fixed ply count can
  // discard a delayed recapture. This is material evidence from one engine
  // continuation, not a proof that its material outcome is forced.
  for (const uci of pv) {
    try {
      const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
      if (move.captured || move.promotion) captureSquares.add(move.to)
    } catch {
      // A partial, invalid continuation cannot establish a material witness.
      return 0
    }
  }
  const change = materialBalance(chess, side) - initial
  // An unfinished check/zwischenzug is not a settled material outcome.
  if (chess.isCheck()) return 0
  if (!change || chess.isGameOver()) return change
  const canEraseChange = change > 0 ? chess.turn() !== side : chess.turn() === side
  if (!canEraseChange) return change
  let recapture = 0
  for (const square of captureSquares) {
    const exchange = staticExchange(chess.fen(), square)
    if (exchange === null) return 0
    recapture = Math.max(recapture, exchange)
  }
  // SEE can discount an unresolved capture, including one before a checking
  // intermezzo. It cannot add an unsearched material gain: a legal recapture
  // can still lose to an off-square tactic or mate.
  return change > 0 ? Math.max(0, change - recapture) : Math.min(0, change + recapture)
}

export function tacticalMaterialChange(fen: string, pv: string[], side: Color): number {
  const chess = new Chess(fen)
  let started = false
  let quietPlies = 0
  let end = 0
  // Plyhouse's bounded evidence policy, not a disclosed Chess.com rule:
  // allow a quiet setup, but require tactical activity within four plies.
  // Continue through captures, promotions, checks and check evasions; two
  // quiet plies end that sequence. Later positional attrition is not a tactic.
  for (const [index, uci] of pv.entries()) {
    if (!started && index >= 4) break
    const inCheck = chess.isCheck()
    try {
      const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
      const forcing = !!move.captured || !!move.promotion || inCheck || chess.isCheck()
      if (forcing) {
        started = true
        quietPlies = 0
        end = index + 1
      } else if (started && ++quietPlies >= 2) break
    } catch {
      return 0
    }
  }
  if (!end) return 0
  const local = lineMaterialChange(fen, pv.slice(0, end), side)
  const replay = new Chess(fen)
  const initial = materialBalance(replay, side)
  const unresolved = new Set<Square>()
  let resolved = 0
  for (const [index, uci] of pv.entries()) {
    const before = materialBalance(replay, side)
    try {
      const move = replay.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
      const capturedSquare = move.flags.includes('e')
        ? ((move.to[0] + move.from[1]) as Square)
        : move.to
      const recapturesParticipant = !!move.captured && unresolved.has(capturedSquare)
      const movesParticipant = unresolved.delete(move.from)
      if (move.captured) unresolved.delete(capturedSquare)
      if (index < end) {
        if (movesParticipant || move.captured || move.promotion) unresolved.add(move.to)
        resolved = materialBalance(replay, side) - initial
        if (index === end - 1) {
          // Only pieces still exposed at the episode boundary have a pending
          // exchange. A safe pawn taken much later is positional attrition.
          for (const square of unresolved) {
            const piece = replay.get(square)
            if (!piece || !replay.isAttacked(square, piece.color === 'w' ? 'b' : 'w'))
              unresolved.delete(square)
          }
        }
      } else if (recapturesParticipant) {
        resolved += materialBalance(replay, side) - before
        unresolved.add(move.to)
      }
      // After the quiet boundary, moving away ends that piece's connection
      // to the initial exchange; its later captures/trades are unrelated.
    } catch {
      return 0
    }
  }
  // Only actual resolution of the initial exchange may discount its witness.
  // Unrelated later gains/losses must not turn equal captures into a Miss.
  return local > 0 ? Math.max(0, Math.min(local, resolved)) : Math.min(0, Math.max(local, resolved))
}

// A sacrifice must leave the player down material after a reply, even if the
// material returns later. Opponent captures alone are insufficient evidence:
// the player's immediate recapture may complete an ordinary equal exchange.
export function lineMaterialDeficit(
  fen: string,
  pv: string[],
  side: Color,
  quietOnly = false
): number {
  return Math.max(0, -Math.min(...lineMaterialChanges(fen, pv, side, quietOnly)))
}
// How much material the player gives in a line that accepts a sacrifice on
// `square`. A quiet move while behind proves it. Behind after a check, the
// player may only be taking the piece back one move later, which is an
// exchange. Winning the material back anywhere else is a sacrifice.
export function sacrificedMaterial(fen: string, pv: string[], side: Color, square: string): number {
  const chess = new Chess(fen)
  const initial = materialBalance(chess, side)
  let given = 0
  let behind = 0
  let checks = 0
  for (const uci of pv.slice(0, 16)) {
    const own = chess.turn() === side
    let takesBack: boolean
    try {
      const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
      takesBack = !!move.captured && move.to === square
    } catch {
      break
    }
    const deficit = initial - materialBalance(chess, side)
    if (chess.isGameOver() || (own && !chess.isCheck())) given = Math.max(given, deficit)
    if (!own) continue
    if (deficit >= SACRIFICE) {
      behind = Math.max(behind, deficit)
      checks++
    } else {
      if (!takesBack) given = Math.max(given, behind)
      behind = checks = 0
    }
  }
  // The line may end between a check and taking back.
  return checks > 1 ? Math.max(given, behind) : given
}
