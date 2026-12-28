import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChartLine,
  Flag,
  Handshake,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Square,
  SquarePen,
  Swords,
  Undo2
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { PlyhouseController } from '@/lib/controller-types'
import { DEFAULT_MATCH_SETUP, matchLabel, matchPlayer, secondsText } from '@/lib/match'
import type { Clock, EngineProfile, MatchPlayer, MatchSetup, Side } from '../../../../shared/types'
import { Choice } from '@/components/ui/choice'
import { SegmentedThumb } from '@/components/ui/segmented'
import { segmentedProps } from '@/lib/segmented'
import { enginePlays, engineIdFor, gameKind, hasLevels, rulesFor } from '../../../../shared/games'
import {
  MAX_MATCH_GAMES,
  MAX_MATCH_MOVE_MS,
  MIN_MATCH_MOVE_MS
} from '../../../../shared/validation'

const STRENGTHS = [600, 800, 1000, 1200, 1500, 1800, 2200, 2600, 3000]
const MOVE_TIMES = [100, 500, 1000, 2000, 5000]
const GAME_COUNTS = [1, 2, 4, 10, 20]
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
const clockName = ({ minutes, increment }: Clock): string =>
  minutes ? `${minutes} min${increment ? ` + ${increment}s` : ''}` : 'no clock'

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
  const { w, b } = settings.clocks
  const [mine, theirs] = settings.humanSide === 'w' ? [w, b] : [b, w]
  const timeControl =
    clockName(w) === clockName(b)
      ? w.minutes
        ? clockName(w)
        : 'Unlimited time'
      : vsEngine
        ? `${clockName(mine)}, computer ${clockName(theirs)}`
        : `White ${clockName(w)}, Black ${clockName(b)}`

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

/** A few numbers to pick from as one segmented control. Its last part takes any other number. */
function NumberChoice({
  label,
  value,
  options,
  min,
  max,
  unit = '',
  decimals = false,
  onChange
}: {
  label: string
  value: number
  options: number[]
  min: number
  max: number
  unit?: string
  decimals?: boolean
  onChange: (value: number) => void
}): React.JSX.Element {
  // What is being typed. It may be empty or out of range until the field is left.
  const [draft, setDraft] = useState<string | null>(null)
  const custom = !!draft || !options.includes(value)
  const parse = (text: string): number => {
    const number = Number(text.replace(',', '.')) || 0
    return decimals ? Math.round(number * 100) / 100 : Math.round(number)
  }
  const leave = (): void => {
    if (draft) onChange(Math.max(min, Math.min(max, parse(draft))))
    setDraft(null)
  }
  return (
    <div
      className="ph-segmented w-full"
      role="group"
      aria-label={label}
      {...segmentedProps(
        options.length + 1,
        custom ? options.length : options.indexOf(value),
        'sm'
      )}
    >
      <SegmentedThumb />
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={!custom && option === value}
          onClick={() => {
            setDraft(null)
            onChange(option)
          }}
        >
          {option}
          {unit}
        </button>
      ))}
      <input
        type="text"
        inputMode={decimals ? 'decimal' : 'numeric'}
        aria-label={`Custom ${label.toLowerCase()}`}
        title={`From ${min}${unit} to ${max}${unit}`}
        placeholder="Custom"
        autoComplete="off"
        data-chosen={custom}
        value={draft ?? (custom ? `${value}${unit}` : '')}
        onMouseDown={(event) => {
          // The first click selects the old number, so that typing replaces it.
          if (document.activeElement === event.currentTarget) return
          event.preventDefault()
          event.currentTarget.focus()
        }}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          const text = event.target.value.replace(decimals ? /[^\d.,]/g : /\D/g, '')
          setDraft(text)
          const number = parse(text)
          if (text && number >= min && number <= max) onChange(number)
        }}
        onBlur={leave}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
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

function MatchForm({
  c,
  onSetUpBoard
}: {
  c: PlyhouseController
  onSetUpBoard: () => void
}): React.JSX.Element {
  const kind = gameKind(c.game)
  const rules = rulesFor(c.game)
  const { fen } = c.game.nodes[c.game.currentId]
  const saved = c.preferences.matches?.[kind] ?? DEFAULT_MATCH_SETUP
  const playable = c.engines.filter((e) => enginePlays(e, kind) && !e.unavailable)
  const fallback =
    playable.find((e) => e.id === engineIdFor(kind, c.preferences))?.id ?? playable[0]?.id ?? ''
  const ready = (player: MatchPlayer): MatchPlayer =>
    atLevel(playable, {
      ...player,
      engineId: playable.some((e) => e.id === player.engineId) ? player.engineId : fallback
    })
  const setup: MatchSetup = { ...saved, a: ready(saved.a), b: ready(saved.b) }
  const change = (next: Partial<MatchSetup>): void =>
    c.setPreferences({ matches: { ...c.preferences.matches, [kind]: { ...setup, ...next } } })

  /** Changes one engine's time per move, or both. */
  const setTime = (moveTime: number, key?: 'a' | 'b'): void =>
    change(
      key
        ? { [key]: { ...setup[key], moveTime } }
        : { a: { ...setup.a, moveTime }, b: { ...setup.b, moveTime } }
    )

  const atStart = fen === rules.startFen
  // Whoever changes the board wants to start from it.
  const [chosen, setChosen] = useState({ fen, board: !atStart && c.match.settings.fromCurrent })
  if (chosen.fen !== fen) setChosen({ fen, board: !atStart })
  const fromBoard = chosen.board && !atStart
  const over = useMemo(() => !!rules.outcome(rules.createGame(fen)), [rules, fen])

  const [each, setEach] = useState(setup.a.moveTime !== setup.b.moveTime)
  // Player A takes White in the first game; list the side that moves first on top.
  const rows = [
    { side: 'w' as Side, key: 'a' as const },
    { side: 'b' as Side, key: 'b' as const }
  ]
  if (rules.firstSide === 'b') rows.reverse()
  return (
    <section className="ph-match-setup" aria-label="Engine match">
      <h2 className="text-sm font-medium">Engine match</h2>
      <div className="ph-match-players">
        {rows.map(({ side, key }) => (
          <PlayerRow
            key={key}
            c={c}
            side={side}
            player={setup[key]}
            onChange={(player) => change({ [key]: player })}
          />
        ))}
        <div className="flex items-center justify-between gap-3 pt-1">
          <Label htmlFor="match-swap" className="text-xs font-normal text-muted-foreground">
            Swap colors after each game
          </Label>
          <Switch
            id="match-swap"
            checked={setup.swapColors}
            onCheckedChange={(swapColors) => change({ swapColors })}
          />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="ph-match-start">
          <span className="text-xs text-muted-foreground">Time per move</span>
          <label>
            Same for both
            <Switch
              checked={!each}
              onCheckedChange={(same) => {
                setEach(!same)
                if (same) setTime(setup[rows[0].key].moveTime)
              }}
            />
          </label>
        </div>
        <div className="ph-match-time" data-each={each}>
          {(each ? rows : rows.slice(0, 1)).map(({ side, key }) => (
            <Fragment key={key}>
              {each ? (
                <span className="ph-match-side" data-side={side}>
                  {sideName(side)}
                </span>
              ) : null}
              <NumberChoice
                label={each ? `${sideName(side)} time per move` : 'Time per move'}
                value={setup[key].moveTime / 1000}
                options={MOVE_TIMES.map((ms) => ms / 1000)}
                min={MIN_MATCH_MOVE_MS / 1000}
                max={MAX_MATCH_MOVE_MS / 1000}
                unit="s"
                decimals
                onChange={(seconds) => setTime(Math.round(seconds * 1000), each ? key : undefined)}
              />
            </Fragment>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted-foreground">Games</span>
        <NumberChoice
          label="Number of games"
          value={setup.games}
          options={GAME_COUNTS}
          min={1}
          max={MAX_MATCH_GAMES}
          onChange={(games) => change({ games })}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="ph-match-start">
          <span className="text-xs text-muted-foreground">Start from</span>
          <button type="button" onClick={onSetUpBoard}>
            <SquarePen aria-hidden="true" /> Set up board
          </button>
        </div>
        <div
          className="ph-segmented w-full"
          role="group"
          aria-label="Start from"
          {...segmentedProps(2, fromBoard ? 1 : 0, 'sm')}
        >
          <SegmentedThumb />
          <button
            type="button"
            aria-pressed={!fromBoard}
            onClick={() => setChosen({ fen, board: false })}
          >
            Starting position
          </button>
          <button
            type="button"
            aria-pressed={fromBoard}
            // The starting position is on the board, so there is nothing to pick yet.
            onClick={() => (atStart ? onSetUpBoard() : setChosen({ fen, board: true }))}
          >
            Position on the board
          </button>
        </div>
      </div>
      <Button
        disabled={!c.desktop || !setup.a.engineId || !setup.b.engineId || (fromBoard && over)}
        onClick={() => void c.startMatch({ ...setup, fromCurrent: fromBoard })}
      >
        <Play aria-hidden="true" /> Start match
      </Button>
      {fromBoard && over ? (
        <p className="text-xs text-muted-foreground">
          This game is over. Go back some moves or set up the board.
        </p>
      ) : null}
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

/** Who won each game so far. */
function MatchResults({ c }: { c: PlyhouseController }): React.JSX.Element {
  const m = c.match
  const listRef = useRef<HTMLOListElement>(null)
  // The newest result stays in view in a long match.
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [m.results.length])
  const label = (player: MatchPlayer): string => matchLabel(c.engines, m.settings, player)
  const same = label(m.settings.a) === label(m.settings.b)
  return (
    <ol ref={listRef} className="ph-match-results" aria-label="Results by game">
      {m.results.map((r, i) => {
        // Name the winner: a bare 2-0 or 0-1 is easy to misread next to the match score.
        const score = rulesFor(m.kind ?? 'chess').whiteScore(r)
        const side = score === 1 ? 'w' : score === 0 ? 'b' : null
        const winner = side && (same ? sideName(side) : label(matchPlayer({ ...m, game: i }, side)))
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
  )
}

/** Sidebar for engine-vs-engine matches: setup, then a live scoreboard. */
export function MatchPanel({
  c,
  onSetUpBoard
}: {
  c: PlyhouseController
  onSetUpBoard: () => void
}): React.JSX.Element {
  const m = c.match
  if (m.status === 'idle') return <MatchForm c={c} onSetUpBoard={onSetUpBoard} />

  const nameA = matchLabel(c.engines, m.settings, m.settings.a)
  const nameB = matchLabel(c.engines, m.settings, m.settings.b)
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
          Game {Math.min(m.game + 1, m.settings.games)} of {m.settings.games}
          {m.settings.a.moveTime === m.settings.b.moveTime
            ? ` · ${secondsText(m.settings.a.moveTime)}/move`
            : ''}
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
      {m.results.length ? <MatchResults c={c} /> : null}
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
