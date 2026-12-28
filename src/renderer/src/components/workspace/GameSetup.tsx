import { useEffect, useRef, useState } from 'react'
import { Bot, ChevronLeft, Play, UsersRound } from 'lucide-react'
import { CheckersPieceArt } from '@/components/checkers/CheckersPieceArt'
import { CheckersPile } from '@/components/checkers/CheckersPile'
import { ChessPiece } from '@/components/chess/ChessBoard'
import { useBoardAppearance } from '@/components/chess/piece-theme'
import { Button } from '@/components/ui/button'
import { Choice } from '@/components/ui/choice'
import { DialogFooter } from '@/components/ui/dialog'
import { NumberField } from '@/components/ui/number-field'
import { SegmentedThumb } from '@/components/ui/segmented'
import { Switch } from '@/components/ui/switch'
import type { PlyhouseController, PlaySettings } from '@/lib/controller-types'
import { segmentedProps } from '@/lib/segmented'
import {
  GAMES,
  chosenEngine,
  engineIdFor,
  enginePlays,
  hasLevels,
  type GameKind
} from '../../../../shared/games'
import type { Clock, NewGame, Side } from '../../../../shared/types'
import { MAX_INCREMENT, MAX_MINUTES } from '../../../../shared/validation'

/** The stronger the level, the more a piece is worth. In checkers, the pile grows. */
const LEVELS = [
  { elo: 600, piece: 'p' },
  { elo: 1000, piece: 'n' },
  { elo: 1500, piece: 'b' },
  { elo: 2000, piece: 'r' },
  { elo: 2600, piece: 'q' },
  { elo: null, piece: 'k' }
] as const

/** Minutes for each side and extra seconds per move. */
const TIMES = [
  [1, 0],
  [3, 2],
  [5, 0],
  [10, 0],
  [15, 10],
  [30, 0],
  [0, 0]
] as const

const timeName = (minutes: number, increment: number): string =>
  !minutes ? 'No clock' : increment ? `${minutes} + ${increment}` : `${minutes} min`

function LevelPiece({ kind, level }: { kind: GameKind; level: number }): React.JSX.Element {
  if (kind === 'chess') return <ChessPiece color="w" type={LEVELS[level].piece} />
  return <CheckersPile count={Math.min(level + 1, 5)} king={level === 5} />
}

/** The king, or the man in checkers, of each color you would play. */
function SidePiece({ kind, sides }: { kind: GameKind; sides: Side[] }): React.JSX.Element {
  const { boardStyle } = useBoardAppearance()
  return (
    <span className="ph-side-piece" data-split={sides.length > 1}>
      {sides.map((side) => (
        <span
          key={side}
          style={{ background: side === 'w' ? boardStyle.dark : boardStyle.light }}
          data-side={side}
        >
          {kind === 'chess' ? (
            <ChessPiece color={side} type="k" />
          ) : (
            <CheckersPieceArt piece={{ color: side === 'w' ? 'white' : 'black', king: false }} />
          )}
        </span>
      ))}
    </span>
  )
}

/** One player's own clock: minutes, and extra seconds for each move. */
function PlayerClock({
  name,
  clock,
  onChange
}: {
  name: string
  clock: Clock
  onChange: (clock: Clock) => void
}): React.JSX.Element {
  return (
    <div className="ph-player-clock">
      <b>{name}</b>
      <label title="0 for no clock">
        <NumberField
          label={`Minutes for ${name.toLowerCase()}`}
          value={clock.minutes}
          min={0}
          max={MAX_MINUTES}
          zero="∞"
          onChange={(minutes) => onChange({ ...clock, minutes })}
        />
        min
      </label>
      <label title="Extra seconds for each move">
        +
        <NumberField
          label={`Extra seconds for ${name.toLowerCase()}`}
          value={clock.increment}
          min={0}
          max={MAX_INCREMENT}
          onChange={(increment) => onChange({ ...clock, increment })}
        />
        sec
      </label>
    </div>
  )
}

export function GameSetup({
  c,
  kind,
  opponent,
  close
}: {
  c: PlyhouseController
  kind: GameKind
  opponent: PlaySettings['opponent']
  close: () => void
}): React.JSX.Element {
  const rules = GAMES[kind]
  const engines = c.engines.filter((engine) => enginePlays(engine, kind) && !engine.unavailable)
  const preferred = engineIdFor(kind, c.preferences)
  const [engineId, setEngineId] = useState(
    () => (engines.find((engine) => engine.id === preferred) ?? engines[0])?.id
  )
  const [vsEngine, setVsEngine] = useState(!!engineId && opponent === 'engine')
  const [side, setSide] = useState<Side | 'random'>(rules.firstSide)
  // The level and the time of your last game.
  const [choice, setChoice] = useState<NewGame>(
    () => c.preferences.newGame ?? { elo: 1500, minutes: 10, increment: 0 }
  )
  const { minutes, increment } = choice
  const own: Clock = { minutes, increment }
  const other = choice.opponent ?? own
  const preset = choice.opponent
    ? undefined
    : TIMES.find(([each, extra]) => each === minutes && extra === increment)
  /** Changes one clock. The other one is only kept apart when it is different. */
  const setClocks = (first: Clock, second: Clock): void => {
    const same = first.minutes === second.minutes && first.increment === second.increment
    setChoice({ ...choice, ...first, opponent: same ? undefined : second })
  }
  const engine = engines.find((engine) => engine.id === engineId)
  const levels = !engine || hasLevels(engine)
  const elo = levels ? choice.elo : null
  const [custom, setCustom] = useState(!preset)
  // Whoever goes to the custom time and back goes on right there with the keyboard.
  const timesRef = useRef<HTMLDivElement>(null)
  const switchedRef = useRef(false)
  const showCustom = (show: boolean): void => {
    switchedRef.current = true
    setCustom(show)
  }
  useEffect(() => {
    if (switchedRef.current)
      timesRef.current
        ?.querySelector<HTMLElement>(custom ? 'input' : '[aria-pressed="true"]')
        ?.focus()
  }, [custom])
  const names = vsEngine ? ['You', 'Computer'] : ['White', 'Black']
  const [fromCurrent, setFromCurrent] = useState(false)
  const current = c.game.nodes[c.game.currentId].fen
  const allowCurrent = c.page === 'workspace' && current !== rules.startFen

  const start = (): void => {
    c.setPreferences({
      newGame: choice,
      ...(vsEngine && engineId ? chosenEngine(kind, engineId) : {})
    })
    const humanSide = side === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : side
    const yours = vsEngine ? humanSide : 'w'
    const settings: PlaySettings = {
      elo,
      opponent: vsEngine ? 'engine' : 'human',
      humanSide,
      clocks: yours === 'w' ? { w: own, b: other } : { w: other, b: own },
      fromCurrent
    }
    void c.startPlay(settings, kind).then(close)
  }

  return (
    <div className="ph-game-setup">
      {engineId && (
        <div
          className="ph-segmented"
          role="group"
          aria-label="Opponent"
          {...segmentedProps(2, vsEngine ? 0 : 1)}
        >
          <SegmentedThumb />
          <button type="button" aria-pressed={vsEngine} onClick={() => setVsEngine(true)}>
            <Bot size={17} />
            Computer
          </button>
          <button type="button" aria-pressed={!vsEngine} onClick={() => setVsEngine(false)}>
            <UsersRound size={17} />A friend
          </button>
        </div>
      )}
      {vsEngine && (
        <>
          <section className="ph-choice" aria-label="Level">
            <h3>Level</h3>
            <div
              className="ph-tiles"
              style={{ '--columns': 6 } as React.CSSProperties}
              title={levels ? undefined : 'This engine always plays at full strength'}
            >
              {LEVELS.map((level, i) => (
                <button
                  key={level.piece}
                  type="button"
                  className="ph-level"
                  aria-pressed={level.elo === elo}
                  aria-label={level.elo ? `Level ${level.elo}` : 'Full strength'}
                  disabled={!levels && level.elo !== null}
                  onClick={() => setChoice({ ...choice, elo: level.elo })}
                >
                  <LevelPiece kind={kind} level={i} />
                  {level.elo ?? 'Full'}
                </button>
              ))}
            </div>
          </section>
          <section className="ph-choice" aria-label="Your color">
            <h3>You play</h3>
            <div className="ph-tiles" style={{ '--columns': 3 } as React.CSSProperties}>
              {(
                [
                  ['w', 'White'],
                  ['random', 'Random'],
                  ['b', 'Black']
                ] as const
              ).map(([value, name]) => (
                <button
                  key={value}
                  type="button"
                  className="ph-color"
                  aria-pressed={side === value}
                  onClick={() => setSide(value)}
                >
                  <SidePiece kind={kind} sides={value === 'random' ? ['w', 'b'] : [value]} />
                  {name}
                </button>
              ))}
            </div>
          </section>
        </>
      )}
      <section className="ph-choice" aria-label="Time">
        <h3>
          Time
          {custom && (
            <button type="button" onClick={() => showCustom(false)}>
              <ChevronLeft /> Presets
            </button>
          )}
        </h3>
        {/* Both ways to pick a time share one place, so nothing moves when they change over. */}
        <div ref={timesRef} className="ph-times">
          <div
            className="ph-tiles"
            style={{ '--columns': 4 } as React.CSSProperties}
            inert={custom}
          >
            {TIMES.map((time) => {
              const [each, extra] = time
              return (
                <button
                  key={`${each} ${extra}`}
                  type="button"
                  aria-pressed={time === preset}
                  title={
                    extra ? `${each} minutes each, ${extra} extra seconds per move` : undefined
                  }
                  onClick={() =>
                    setClocks(
                      { minutes: each, increment: extra },
                      { minutes: each, increment: extra }
                    )
                  }
                >
                  {timeName(each, extra)}
                </button>
              )
            })}
            <button
              type="button"
              aria-pressed={!preset}
              onClick={() => {
                showCustom(true)
                if (preset && !minutes) setChoice({ ...choice, minutes: 10 })
              }}
            >
              Custom
            </button>
          </div>
          <div className="ph-clocks" inert={!custom}>
            <PlayerClock
              name={names[0]}
              clock={own}
              onChange={(clock) => setClocks(clock, other)}
            />
            <PlayerClock
              name={names[1]}
              clock={other}
              onChange={(clock) => setClocks(own, clock)}
            />
          </div>
        </div>
      </section>
      {allowCurrent && (
        <label className="flex items-center justify-between gap-4">
          <span>Start from the position on the board</span>
          <Switch checked={fromCurrent} onCheckedChange={setFromCurrent} />
        </label>
      )}
      <DialogFooter className="ph-quiet-footer">
        {!vsEngine ? (
          <span />
        ) : engines.length > 1 ? (
          <Choice
            className="ph-quiet-choice"
            label="Engine"
            value={engineId}
            onChange={setEngineId}
            items={engines.map((engine) => ({ value: engine.id, label: engine.name }))}
          />
        ) : (
          <p>{engines[0]?.name}</p>
        )}
        <Button disabled={c.transitioning} onClick={start}>
          <Play /> Start game
        </Button>
      </DialogFooter>
    </div>
  )
}
