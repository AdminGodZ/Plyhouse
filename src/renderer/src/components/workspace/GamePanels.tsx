import { useEffect, useState } from 'react'
import {
  ChartLine,
  Flag,
  Handshake,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Square,
  Swords,
  Undo2
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { PlyhouseController, MatchPlayer, MatchSettings } from '@/lib/controller-types'
import { matchPlayer, playerLabel } from '@/lib/match'
import type { EngineProfile, Side } from '../../../../shared/types'
import { Choice } from '@/components/ui/choice'
import { SegmentedThumb } from '@/components/ui/segmented'
import { segmentedProps } from '@/lib/segmented'
import { enginePlays, engineIdFor, gameKind, hasLevels, rulesFor } from '../../../../shared/games'

const STRENGTHS = [600, 800, 1000, 1200, 1500, 1800, 2200, 2600, 3000]
const MOVE_TIMES = [100, 250, 500, 1000, 2000, 5000]
const GAME_COUNTS = [1, 2, 4, 6, 10, 20]
const CONFIRM_MS = 3000

const sideName = (side: Side): string => (side === 'w' ? 'White' : 'Black')
const points = (n: number): string => (n === 0.5 ? '½' : `${Math.floor(n)}${n % 1 ? '½' : ''}`)
const resultText = (result: string): string => (result === '1/2-1/2' ? '½-½' : result)
/** The side that won a finished game, or null for a draw, in the game's own result notation. */
const winnerOf = (c: PlyhouseController, result: string): Side | null => {
  const score = rulesFor(c.game).whiteScore(result)
  return score === 1 ? 'w' : score === 0 ? 'b' : null
}
const sideToMove = (c: PlyhouseController): Side =>
  rulesFor(c.game).turn(c.game.nodes[c.game.currentId].fen)
const secondsText = (ms: number): string => `${ms / 1000}s`

function StatusLine({
  busy,
  children
}: {
  busy: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className={busy ? 'ph-status ph-shimmer' : 'ph-status'} role="status">
      {children}
    </div>
  )
}

/** Sidebar for a game in progress against the engine or a person on this device. */
export function PlayPanel({
  c,
  onNewGame,
  onReview
}: {
  c: PlyhouseController
  onNewGame: () => void
  onReview: () => void
}): React.JSX.Element {
  const { status, settings, result, reason } = c.play
  const [confirmResign, setConfirmResign] = useState(false)
  const [drawOffered, setDrawOffered] = useState(false)
  const [drawNote, setDrawNote] = useState('')
  useEffect(() => {
    if (!confirmResign) return
    const timer = setTimeout(() => setConfirmResign(false), CONFIRM_MS)
    return () => clearTimeout(timer)
  }, [confirmResign])
  useEffect(() => {
    if (!drawNote) return
    const timer = setTimeout(() => setDrawNote(''), CONFIRM_MS)
    return () => clearTimeout(timer)
  }, [drawNote])

  if (status === 'idle') {
    return (
      <section className="ph-section gap-3">
        <h2 className="text-sm font-medium">Play a game</h2>
        <p className="text-sm text-muted-foreground">
          Play the engine at any strength, or a friend on this device.
        </p>
        <Button className="self-start" onClick={onNewGame}>
          <Plus aria-hidden="true" /> New game
        </Button>
      </section>
    )
  }

  const vsEngine = settings.opponent === 'engine'
  const engineSide: Side = settings.humanSide === 'w' ? 'b' : 'w'
  const opponentName = vsEngine
    ? c.game.headers[sideName(engineSide)] || 'Engine'
    : 'Person on this device'
  const timeControl = settings.minutes
    ? `${settings.minutes} min${settings.increment ? ` + ${settings.increment}s` : ''}`
    : 'Unlimited time'

  if (status === 'ended') {
    const canReview =
      c.game.nodes[c.game.rootId].children.length > 0 &&
      c.engines.some((engine) => enginePlays(engine, gameKind(c.game)) && !engine.unavailable)
    const winner = winnerOf(c, result)
    const headline =
      winner === null
        ? 'Draw'
        : vsEngine
          ? winner === settings.humanSide
            ? 'You won'
            : 'You lost'
          : `${sideName(winner)} wins`
    return (
      <section className="ph-section gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-2xl font-semibold tracking-tight">{headline}</p>
          <p className="text-sm text-muted-foreground">
            {reason} · {resultText(result)}
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Button onClick={canReview ? onReview : c.stopPlay}>
            <ChartLine aria-hidden="true" /> {canReview ? 'Review game' : 'Analyze game'}
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={() => void c.rematch()}>
              <RotateCcw aria-hidden="true" /> Rematch
            </Button>
            <Button variant="outline" onClick={onNewGame}>
              <Plus aria-hidden="true" /> New game
            </Button>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          {vsEngine ? 'Rematch swaps colors. ' : ''}
          {canReview ? 'Review shows accuracy and key moves.' : 'Analyze to explore the position.'}
        </p>
      </section>
    )
  }

  const turn = sideToMove(c)
  const paused = status === 'paused'
  const thinking = vsEngine && turn === engineSide
  return (
    <section className="ph-section gap-4">
      <div className="flex flex-col gap-1.5">
        <StatusLine busy={thinking && !paused}>
          {paused
            ? 'Paused'
            : thinking
              ? 'Computer is thinking…'
              : vsEngine
                ? 'Your move'
                : `${sideName(turn)} to move`}
        </StatusLine>
        <p className="text-sm text-muted-foreground">
          {vsEngine ? `You play ${sideName(settings.humanSide)}` : 'Two players'} · {timeControl}
        </p>
      </div>
      <div className="ph-play-tools grid grid-cols-2 gap-2">
        <Button variant="outline" size="sm" disabled={!c.canTakeBack} onClick={c.takeBack}>
          <Undo2 aria-hidden="true" /> Take back
        </Button>
        <Button variant={paused ? 'default' : 'outline'} size="sm" onClick={c.togglePause}>
          {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
          {paused ? 'Resume' : 'Pause'}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setConfirmResign(false)
            if (!vsEngine) setDrawOffered(true)
            else if (!c.offerDraw()) setDrawNote(`${opponentName} declined the draw.`)
          }}
        >
          <Handshake aria-hidden="true" /> Offer draw
        </Button>
        <Button
          variant={confirmResign ? 'destructive' : 'outline'}
          size="sm"
          onClick={() => {
            setDrawOffered(false)
            if (confirmResign) c.resign()
            else setConfirmResign(true)
          }}
        >
          <Flag aria-hidden="true" /> {confirmResign ? 'Confirm resign' : 'Resign'}
        </Button>
      </div>
      {drawOffered ? (
        <div className="flex flex-col gap-2 rounded-lg bg-muted p-3">
          <p role="status">
            {sideName(turn)} offers a draw. Does {sideName(turn === 'w' ? 'b' : 'w')} agree?
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => {
                setDrawOffered(false)
                c.offerDraw()
              }}
            >
              Accept draw
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDrawOffered(false)}>
              Decline
            </Button>
          </div>
        </div>
      ) : null}
      {drawNote ? (
        <p className="text-xs text-muted-foreground" role="status">
          {drawNote}
        </p>
      ) : null}
    </section>
  )
}

/** A compact single choice from a few options, as one segmented control. */
function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
}): React.JSX.Element {
  return (
    <div
      className="ph-segmented w-full"
      role="group"
      aria-label={label}
      {...segmentedProps(
        options.length,
        options.findIndex((option) => option.value === value),
        'sm'
      )}
    >
      <SegmentedThumb />
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** A player whose engine has only its full strength plays at that. */
function atLevel(engines: EngineProfile[], player: MatchPlayer): MatchPlayer {
  const engine = engines.find(({ id }) => id === player.engineId)
  return engine && !hasLevels(engine) ? { ...player, elo: null } : player
}

/** One player of a match: their colour in the first game, engine and strength. */
function PlayerRow({
  c,
  side,
  player,
  onChange
}: {
  c: PlyhouseController
  side: Side
  player: MatchPlayer
  onChange: (player: MatchPlayer) => void
}): React.JSX.Element {
  const engines = c.engines.filter(
    (engine) => enginePlays(engine, gameKind(c.game)) && !engine.unavailable
  )
  const engine = engines.find((engine) => engine.id === player.engineId)
  return (
    <div className="ph-match-player">
      <span className="ph-match-side" data-side={side}>
        {sideName(side)}
      </span>
      <Choice
        label={`${sideName(side)} engine`}
        value={player.engineId}
        onChange={(engineId) => onChange(atLevel(engines, { ...player, engineId }))}
        items={engines.map((engine) => ({ value: engine.id, label: engine.name }))}
      />
      <Choice
        label={`${sideName(side)} strength`}
        value={player.elo === null ? 'full' : String(player.elo)}
        disabled={engine && !hasLevels(engine)}
        onChange={(value) => onChange({ ...player, elo: value === 'full' ? null : Number(value) })}
        items={[
          { value: 'full', label: 'Full' },
          ...STRENGTHS.map((elo) => ({ value: String(elo), label: String(elo) }))
        ]}
      />
    </div>
  )
}

function MatchSetup({ c }: { c: PlyhouseController }): React.JSX.Element {
  const [settings, setSettings] = useState<MatchSettings>(() => {
    const saved = c.match.settings
    const kind = gameKind(c.game)
    const playable = c.engines.filter((e) => enginePlays(e, kind) && !e.unavailable)
    const fallback =
      playable.find((e) => e.id === engineIdFor(kind, c.preferences))?.id ?? playable[0]?.id ?? ''
    const known = (id: string): boolean => playable.some((e) => e.id === id)
    const ready = (player: MatchPlayer): MatchPlayer =>
      atLevel(playable, {
        ...player,
        engineId: known(player.engineId) ? player.engineId : fallback
      })
    return { ...saved, a: ready(saved.a), b: ready(saved.b) }
  })
  const same = settings.a.engineId === settings.b.engineId && settings.a.elo === settings.b.elo
  // Player A takes White in the first game; list the side that moves first on top.
  const rows = [
    { side: 'w' as Side, key: 'a' as const },
    { side: 'b' as Side, key: 'b' as const }
  ]
  if (rulesFor(c.game).firstSide === 'b') rows.reverse()
  return (
    <section className="ph-match-setup" aria-label="Engine match">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-medium">Engine match</h2>
        <p className="text-xs text-muted-foreground">
          Two engines play each other while you watch.
        </p>
      </div>
      <div className="ph-match-players">
        {rows.map(({ side, key }) => (
          <PlayerRow
            key={key}
            c={c}
            side={side}
            player={settings[key]}
            onChange={(player) => setSettings({ ...settings, [key]: player })}
          />
        ))}
        <div className="flex items-center justify-between gap-3 pt-1">
          <Label htmlFor="match-swap" className="text-xs font-normal text-muted-foreground">
            Swap colors after each game
          </Label>
          <Switch
            id="match-swap"
            checked={settings.swapColors}
            onCheckedChange={(swapColors) => setSettings({ ...settings, swapColors })}
          />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted-foreground">Time per move</span>
        <Segmented
          label="Time per move"
          value={settings.moveTime}
          options={MOVE_TIMES.map((ms) => ({ value: ms, label: secondsText(ms) }))}
          onChange={(moveTime) => setSettings({ ...settings, moveTime })}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted-foreground">Games</span>
        <Segmented
          label="Number of games"
          value={settings.games}
          options={GAME_COUNTS.map((n) => ({ value: n, label: String(n) }))}
          onChange={(games) => setSettings({ ...settings, games })}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted-foreground">Start from</span>
        <Segmented
          label="Start from"
          value={settings.fromCurrent ? 'current' : 'start'}
          options={[
            { value: 'start', label: 'Starting position' },
            { value: 'current', label: 'This position' }
          ]}
          onChange={(from) => setSettings({ ...settings, fromCurrent: from === 'current' })}
        />
      </div>
      {same ? (
        <p className="text-xs text-muted-foreground">
          Both sides are the same engine at the same strength.
        </p>
      ) : null}
      <Button
        disabled={!c.desktop || !settings.a.engineId || !settings.b.engineId}
        onClick={() => void c.startMatch(settings)}
      >
        <Play aria-hidden="true" /> Start match
      </Button>
    </section>
  )
}

function ScoreRow({
  name,
  score,
  side,
  leading
}: {
  name: string
  score: number
  side: Side
  leading: boolean
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex min-w-0 items-center gap-2">
        <span
          aria-label={`Playing ${sideName(side)}`}
          className={`size-3 shrink-0 rounded-sm border border-neutral-500 ${side === 'w' ? 'bg-[#ededed]' : 'bg-[#262626]'}`}
        />
        <span className={`truncate text-sm ${leading ? 'font-semibold' : ''}`}>{name}</span>
      </span>
      <span className="font-mono text-lg font-semibold tabular-nums">{points(score)}</span>
    </div>
  )
}

/** Sidebar for engine-vs-engine matches: setup, then a live scoreboard. */
export function MatchPanel({ c }: { c: PlyhouseController }): React.JSX.Element {
  const m = c.match
  if (m.status === 'idle') return <MatchSetup c={c} />

  const nameA = playerLabel(c.engines, m.settings.a)
  const nameB = playerLabel(c.engines, m.settings.b)
  const aSide: Side = matchPlayer(m, 'w') === m.settings.a ? 'w' : 'b'
  const turn = sideToMove(c)
  const finished = m.status === 'ended'
  const status = finished
    ? m.scoreA === m.scoreB
      ? `Match drawn ${points(m.scoreA)}–${points(m.scoreB)}`
      : `${m.scoreA > m.scoreB ? nameA : nameB} wins ${points(Math.max(m.scoreA, m.scoreB))}–${points(Math.min(m.scoreA, m.scoreB))}`
    : m.status === 'paused'
      ? 'Paused'
      : m.status === 'between'
        ? 'Next game starting…'
        : `${sideName(turn)} is thinking…`

  return (
    <section className="ph-section gap-4">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <Swords className="size-4" aria-hidden="true" /> Engine match
        </h2>
        <span className="text-xs text-muted-foreground">
          Game {Math.min(m.game + 1, m.settings.games)} of {m.settings.games} ·{' '}
          {secondsText(m.settings.moveTime)}/move
        </span>
      </div>
      <div className="flex flex-col gap-2">
        <ScoreRow name={nameA} score={m.scoreA} side={aSide} leading={m.scoreA > m.scoreB} />
        <ScoreRow
          name={nameB}
          score={m.scoreB}
          side={aSide === 'w' ? 'b' : 'w'}
          leading={m.scoreB > m.scoreA}
        />
      </div>
      <StatusLine busy={!finished && m.status !== 'paused'}>{status}</StatusLine>
      {m.results.length ? (
        <ol className="flex flex-wrap gap-1.5" aria-label="Results by game">
          {m.results.map((r, i) => {
            // Name the winner: a bare 2-0 or 0-1 is easy to misread next to the match score.
            const score = rulesFor(m.kind ?? 'chess').whiteScore(r)
            const side = score === 1 ? 'w' : score === 0 ? 'b' : null
            const winner =
              side &&
              (nameA === nameB
                ? sideName(side)
                : playerLabel(c.engines, matchPlayer({ ...m, game: i }, side)))
            return (
              <li
                key={i}
                title={`Game ${i + 1}: ${resultText(r)}`}
                className="max-w-full truncate rounded-md border border-border px-1.5 py-0.5 text-xs text-muted-foreground"
              >
                {i + 1}. {winner ? `${winner} won` : 'Draw'}
              </li>
            )
          })}
        </ol>
      ) : null}
      {finished ? (
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={c.stopMatch}>
            <Plus aria-hidden="true" /> New match
          </Button>
          <Button variant="outline" onClick={() => c.setMode('analyze')}>
            <ChartLine aria-hidden="true" /> Analyze game
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={m.status === 'between'}
            onClick={c.toggleMatchPause}
          >
            {m.status === 'paused' ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            {m.status === 'paused' ? 'Resume' : 'Pause'}
          </Button>
          <Button variant="outline" size="sm" onClick={c.stopMatch}>
            <Square aria-hidden="true" /> Stop match
          </Button>
        </div>
      )}
    </section>
  )
}
