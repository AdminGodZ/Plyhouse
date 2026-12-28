import { useState } from 'react'
import { Bot, Play, UsersRound } from 'lucide-react'
import { CheckersPieceArt } from '@/components/checkers/CheckersPieceArt'
import { CheckersPile } from '@/components/checkers/CheckersPile'
import { ChessPiece } from '@/components/chess/ChessBoard'
import { useBoardAppearance } from '@/components/chess/piece-theme'
import { Button } from '@/components/ui/button'
import { Choice } from '@/components/ui/choice'
import { DialogFooter } from '@/components/ui/dialog'
import { SegmentedThumb } from '@/components/ui/segmented'
import { Stepper } from '@/components/ui/stepper'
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

/** One player's own time. */
function ClockRow({
  name,
  clock,
  open,
  onChange
}: {
  name: string
  clock: Clock
  /** Whether this side may play without a clock. */
  open: boolean
  onChange: (clock: Partial<Clock>) => void
}): React.JSX.Element {
  return (
    <>
      <b>{name}</b>
      <Stepper
        label={`Minutes for ${name.toLowerCase()}`}
        value={clock.minutes}
        min={open ? 0 : 1}
        max={MAX_MINUTES}
        zero="∞"
        onChange={(minutes) => onChange({ minutes })}
      />
      <Stepper
        label={`Extra seconds for ${name.toLowerCase()}`}
        value={clock.increment}
        min={0}
        max={MAX_INCREMENT}
        onChange={(increment) => onChange({ increment })}
      />
    </>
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
  const other = choice.opponent
  const engine = engines.find((engine) => engine.id === engineId)
  const levels = !engine || hasLevels(engine)
  const elo = levels ? choice.elo : null
  const [custom, setCustom] = useState(
    () => !!other || !TIMES.some(([each, extra]) => each === minutes && extra === increment)
  )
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
    const clock = { minutes, increment }
    const yours = vsEngine ? humanSide : 'w'
    const settings: PlaySettings = {
      elo,
      opponent: vsEngine ? 'engine' : 'human',
      humanSide,
      clocks: yours === 'w' ? { w: clock, b: other ?? clock } : { w: other ?? clock, b: clock },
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
        <h3>Time</h3>
        <div className="ph-tiles" style={{ '--columns': 4 } as React.CSSProperties}>
          {TIMES.map(([each, extra]) => (
            <button
              key={`${each} ${extra}`}
              type="button"
              aria-pressed={!custom && each === minutes && extra === increment}
              title={extra ? `${each} minutes each, ${extra} extra seconds per move` : undefined}
              onClick={() => {
                setCustom(false)
                setChoice({ ...choice, minutes: each, increment: extra, opponent: undefined })
              }}
            >
              {timeName(each, extra)}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={custom}
            aria-expanded={custom}
            onClick={() => {
              setCustom(true)
              if (!minutes) setChoice({ ...choice, minutes: 10 })
            }}
          >
            Custom
          </button>
        </div>
        {custom && (
          <div className="ph-custom-time">
            <label>
              <Switch
                checked={!other}
                onCheckedChange={(same) =>
                  setChoice({
                    ...choice,
                    minutes: minutes || other?.minutes || 10,
                    opponent: same ? undefined : { minutes, increment }
                  })
                }
              />
              Same for both
            </label>
            <span aria-hidden="true">Minutes</span>
            <span aria-hidden="true">Extra seconds</span>
            <ClockRow
              name={other ? names[0] : 'Each side'}
              clock={choice}
              open={!!other}
              onChange={(clock) => setChoice({ ...choice, ...clock })}
            />
            {other && (
              <ClockRow
                name={names[1]}
                clock={other}
                open
                onChange={(clock) => setChoice({ ...choice, opponent: { ...other, ...clock } })}
              />
            )}
          </div>
        )}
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
