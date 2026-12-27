import { useState } from 'react'
import { Bot, Play, UsersRound } from 'lucide-react'
import { CheckersPieceArt } from '@/components/checkers/CheckersPieceArt'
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
import type { Side } from '../../../../shared/types'
import { MAX_INCREMENT, MAX_MINUTES } from '../../../../shared/validation'

/** The stronger the level, the more a piece is worth. In checkers, the pile grows. */
const LEVELS = [
  { elo: 600, piece: 'p', text: 'Good for your first games' },
  { elo: 1000, piece: 'n', text: 'Plays like a beginner' },
  { elo: 1500, piece: 'b', text: 'Plays like a good club player' },
  { elo: 2000, piece: 'r', text: 'Plays like an expert' },
  { elo: 2600, piece: 'q', text: 'Plays like a grandmaster' },
  { elo: null, piece: 'k', text: 'As strong as it gets' }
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

const count = (number: number, unit: string): string =>
  `${number} ${unit}${number === 1 ? '' : 's'}`
const timeName = (minutes: number, increment: number): string =>
  !minutes ? 'No clock' : increment ? `${minutes} + ${increment}` : `${minutes} min`
const timeText = (minutes: number, increment: number): string =>
  !minutes
    ? 'Take as long as you like'
    : `${count(minutes, 'minute')} each${increment ? `, ${count(increment, 'extra second')} per move` : ''}`

function LevelPiece({ kind, level }: { kind: GameKind; level: number }): React.JSX.Element {
  if (kind === 'chess') return <ChessPiece color="w" type={LEVELS[level].piece} />
  return (
    <span className="ph-pile">
      {Array.from({ length: Math.min(level + 1, 5) }, (_, i) => (
        <CheckersPieceArt key={i} piece={{ color: 'white', king: level === 5 && i === 4 }} />
      ))}
    </span>
  )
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
  const [choice, setChoice] = useState(
    () => c.preferences.newGame ?? { elo: 1500, minutes: 10, increment: 0 }
  )
  const { minutes, increment } = choice
  const engine = engines.find((engine) => engine.id === engineId)
  const levels = !engine || hasLevels(engine)
  const elo = levels ? choice.elo : null
  const [custom, setCustom] = useState(
    () => !TIMES.some(([each, extra]) => each === minutes && extra === increment)
  )
  const [fromCurrent, setFromCurrent] = useState(false)
  const current = c.game.nodes[c.game.currentId].fen
  const allowCurrent = c.page === 'workspace' && current !== rules.startFen
  const level = LEVELS.find((level) => level.elo === elo)

  const start = (): void => {
    c.setPreferences({
      newGame: choice,
      ...(vsEngine && engineId ? chosenEngine(kind, engineId) : {})
    })
    const settings: PlaySettings = {
      ...choice,
      elo,
      opponent: vsEngine ? 'engine' : 'human',
      humanSide: side === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : side,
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
            <h3>
              Level <span>{levels ? level?.text : 'This engine always gives its best'}</span>
            </h3>
            <div className="ph-tiles" style={{ '--columns': 6 } as React.CSSProperties}>
              {LEVELS.map((level, i) => (
                <button
                  key={level.piece}
                  type="button"
                  className="ph-level"
                  aria-pressed={level.elo === elo}
                  aria-label={level.elo ? `Level ${level.elo}` : 'Full strength'}
                  title={level.text}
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
          Time <span>{timeText(minutes, increment)}</span>
        </h3>
        <div className="ph-tiles" style={{ '--columns': 4 } as React.CSSProperties}>
          {TIMES.map(([each, extra]) => (
            <button
              key={`${each} ${extra}`}
              type="button"
              aria-pressed={!custom && each === minutes && extra === increment}
              title={timeText(each, extra)}
              onClick={() => {
                setCustom(false)
                setChoice({ ...choice, minutes: each, increment: extra })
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
            <span aria-hidden="true">Minutes</span>
            <Stepper
              label="Minutes for each side"
              value={minutes}
              min={1}
              max={MAX_MINUTES}
              onChange={(minutes) => setChoice({ ...choice, minutes })}
            />
            <span aria-hidden="true">Extra seconds</span>
            <Stepper
              label="Extra seconds per move"
              value={increment}
              min={0}
              max={MAX_INCREMENT}
              onChange={(increment) => setChoice({ ...choice, increment })}
            />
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
          <p>You take turns on this device.</p>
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
