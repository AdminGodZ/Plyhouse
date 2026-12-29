import { useState } from 'react'
import { Check, Play, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { ProblemNote } from './Message'
import { AppearanceSelect } from './Panels'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Slider } from '@/components/ui/slider'
import { useBoardAudio } from '@/hooks/use-game-sounds'
import { problemOf, type Problem } from '@/lib/problems'
import { segmentedProps } from '@/lib/segmented'
import { SegmentedThumb, SegmentedTabsList } from '@/components/ui/segmented'
import { ChessBoard } from '@/components/chess/ChessBoard'
import { CheckersBoard } from '@/components/checkers/CheckersBoard'
import { CheckersPieceArt } from '@/components/checkers/CheckersPieceArt'
import { boardImage, pieceImage } from '@/components/chess/piece-theme'
import type { PlyhouseController } from '@/lib/controller-types'
import {
  APP_COLORS,
  DEFAULT_APP_COLOR,
  BOARD_STYLES,
  CHECKERS_STYLES,
  PIECE_STYLES,
  DEFAULT_BOARD_STYLE,
  DEFAULT_CHECKERS_STYLE,
  DEFAULT_PIECE_STYLE
} from '../../../../shared/appearance'
import { defaultPreferences } from '../../../../shared/validation'
import { GAMES, type GameKind } from '../../../../shared/games'
import type { OwnPieces } from '../../../../shared/own-pieces'

const PREVIEW_FEN = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3'
/** A checkers study previews a checkers board: 1. 11-15 23-19 2. 8-11 22-17. */
const CHECKERS_PREVIEW_GAME = ['11-15', '23-19', '8-11', '22-17'].reduce(
  (game, move) => GAMES.checkers.play(game, move),
  GAMES.checkers.createGame()
)
const CHECKERS_PREVIEW = CHECKERS_PREVIEW_GAME.nodes[CHECKERS_PREVIEW_GAME.currentId].fen
const noop = (): void => {}
const PIECE_TABS = [
  { kind: 'chess', label: 'Chess' },
  { kind: 'checkers', label: 'Checkers' }
] as const
const TABS = [
  { value: 'colors', label: 'Colors' },
  { value: 'boards', label: 'Boards' },
  { value: 'pieces', label: 'Pieces' },
  { value: 'sounds', label: 'Sounds' }
]
const contentClass =
  'm-0 data-[state=active]:animate-in data-[state=active]:fade-in-0 data-[state=active]:duration-200'
const tileClass = (selected: boolean): string =>
  `relative flex min-w-0 flex-col items-center gap-1.5 rounded-lg border-2 px-1 py-2 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-primary ${selected ? 'border-black bg-(--glass-active) dark:border-white' : 'border-transparent hover:bg-(--glass-hover)'}`

/** One board or set of pieces to choose. */
function StyleTile({
  name,
  label,
  selected,
  onSelect,
  children
}: {
  name: string
  label: string
  selected: boolean
  onSelect: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={selected}
      onClick={onSelect}
      className={tileClass(selected)}
    >
      {children}
      <span className="w-full truncate text-center">{name}</span>
      {selected ? (
        <span className="absolute right-1 top-1 rounded-sm bg-black p-0.5 text-white dark:bg-white dark:text-black">
          <Check size={12} aria-hidden="true" />
        </span>
      ) : null}
    </button>
  )
}

function ColorSettings({
  c,
  chooseBoard
}: {
  c: PlyhouseController
  chooseBoard: () => void
}): React.JSX.Element {
  const { appColor, boardStyle } = c.preferences
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-4 gap-2" role="group" aria-label="App color">
        {APP_COLORS.map(({ name, value }) => (
          <button
            type="button"
            key={name}
            aria-pressed={appColor === value}
            className="flex items-center gap-2 rounded-lg border p-2.5 text-sm hover:bg-muted aria-pressed:border-primary aria-pressed:bg-accent"
            onClick={() => c.setPreferences({ appColor: value })}
          >
            <span className="size-5 shrink-0 rounded-full" style={{ backgroundColor: value }} />
            {name}
            {appColor === value && <Check size={14} className="ml-auto" aria-hidden />}
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3">
        <label className="flex cursor-pointer items-center gap-2 rounded-lg border py-1.5 pr-3 pl-2 hover:bg-muted">
          <input
            type="color"
            aria-label="Custom color"
            className="size-6 cursor-pointer"
            value={appColor}
            onChange={(e) => c.setPreferences({ appColor: e.target.value })}
          />
          Custom color
        </label>
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Theme</span>
          <AppearanceSelect c={c} />
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 border-t pt-3">
        <div>
          <p className="font-medium">Board colors</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {boardStyle === DEFAULT_BOARD_STYLE
              ? 'The board follows your app color.'
              : 'Your chosen board keeps its own colors.'}
          </p>
        </div>
        {boardStyle === DEFAULT_BOARD_STYLE ? (
          <Button variant="outline" onClick={chooseBoard}>
            Choose a board
          </Button>
        ) : (
          <Button
            variant="outline"
            onClick={() => c.setPreferences({ boardStyle: DEFAULT_BOARD_STYLE })}
          >
            Match app color
          </Button>
        )}
      </div>
    </div>
  )
}

function SoundSettings({ c, kind }: { c: PlyhouseController; kind: GameKind }): React.JSX.Element {
  const { gameSounds, soundVolume, soundStyle } = c.preferences
  const [draftVolume, setDraftVolume] = useState<number | null>(null)
  const volume = draftVolume ?? soundVolume
  const play = useBoardAudio(kind, { ...c.preferences, soundVolume: volume }, true)
  const styles = [
    { id: 'auto', label: 'By game' },
    { id: 'wood', label: 'Wood' },
    { id: 'disc', label: 'Discs' }
  ] as const
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <Label htmlFor="game-sounds">Game sounds</Label>
        <Switch
          id="game-sounds"
          checked={gameSounds}
          onCheckedChange={(value) => c.setPreferences({ gameSounds: value })}
        />
      </div>
      <div className="flex flex-col gap-2">
        <div
          role="group"
          aria-label="Sound style"
          className="ph-segmented"
          {...segmentedProps(
            styles.length,
            styles.findIndex((style) => style.id === soundStyle)
          )}
        >
          <SegmentedThumb />
          {styles.map((style) => (
            <button
              key={style.id}
              type="button"
              aria-pressed={style.id === soundStyle}
              onClick={() => c.setPreferences({ soundStyle: style.id })}
            >
              {style.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          {soundStyle === 'auto'
            ? 'Soft wood for chess, discs for checkers.'
            : soundStyle === 'wood'
              ? 'Soft wooden pieces for both games.'
              : 'A lighter, crisper tap for both games.'}
        </p>
      </div>
      <div className="flex items-center gap-5">
        <span>Volume</span>
        <Slider
          aria-label="Sound volume"
          aria-valuetext={`${volume}%`}
          min={1}
          max={100}
          step={1}
          value={[volume]}
          onValueChange={([value]) => setDraftVolume(value)}
          onValueCommit={([value]) => {
            setDraftVolume(null)
            c.setPreferences({ soundVolume: value })
          }}
        />
        <span className="w-12 text-right tabular-nums">{volume}%</span>
      </div>
      <div className="flex items-center gap-2 border-t pt-4">
        <span className="mr-1 text-muted-foreground">Preview</span>
        <Button variant="outline" disabled={!gameSounds} onClick={() => play(['move'])}>
          <Play />
          Move
        </Button>
        <Button variant="outline" disabled={!gameSounds} onClick={() => play(['capture'])}>
          <Play />
          Capture
        </Button>
        <Button
          variant="outline"
          disabled={!gameSounds}
          onClick={() =>
            play(kind === 'chess' ? ['castle'] : ['capture', 'jump', 'jump', 'promote'])
          }
        >
          <Play />
          {kind === 'chess' ? 'Castle' : 'Triple jump'}
        </Button>
        <Button variant="outline" disabled={!gameSounds} onClick={() => play(['end'])}>
          <Play />
          Game over
        </Button>
      </div>
    </div>
  )
}

export function BoardAppearanceSettings({
  c,
  kind,
  onClose
}: {
  c: PlyhouseController
  kind: GameKind
  onClose: () => void
}): React.JSX.Element {
  const [tab, setTab] = useState('colors')
  /** The game whose pieces and board show. */
  const [game, setGame] = useState(kind)
  const checkers = game === 'checkers'
  const { boardStyle, pieceStyle, checkersStyle, appColor } = c.preferences
  const board = BOARD_STYLES.find((style) => style.id === boardStyle)!
  const own = checkers ? undefined : c.ownPieces.find((style) => style.id === pieceStyle)
  const pieces = checkers
    ? CHECKERS_STYLES.find((style) => style.id === checkersStyle)!
    : (own ?? PIECE_STYLES.find((style) => style.id === pieceStyle)!)
  const credit = 'credit' in pieces ? pieces.credit : null
  const [problem, setProblem] = useState<Problem | null>(null)
  const [adding, setAdding] = useState(false)
  const add = (): void => {
    setProblem(null)
    setAdding(true)
    void c
      .addPieces()
      .catch((error: unknown) => setProblem(problemOf('No pieces added', error)))
      .finally(() => setAdding(false))
  }
  const remove = (set: OwnPieces): void => {
    if (!window.confirm(`Remove the ${set.name} pieces from Plyhouse?`)) return
    setProblem(null)
    void c
      .removePieces(set.id)
      .catch((error: unknown) => setProblem(problemOf('These pieces can’t be removed', error)))
  }
  const reset =
    tab === 'colors'
      ? { appColor: DEFAULT_APP_COLOR }
      : tab === 'boards'
        ? { boardStyle: DEFAULT_BOARD_STYLE }
        : tab === 'sounds'
          ? {
              soundStyle: defaultPreferences.soundStyle,
              soundVolume: defaultPreferences.soundVolume,
              gameSounds: defaultPreferences.gameSounds
            }
          : checkers
            ? { checkersStyle: DEFAULT_CHECKERS_STYLE }
            : { pieceStyle: DEFAULT_PIECE_STYLE }
  const isDefault = Object.entries(reset).every(
    ([key, value]) => c.preferences[key as keyof typeof c.preferences] === value
  )

  return (
    <>
      <div className="grid items-start gap-8 sm:grid-cols-[minmax(0,1fr)_250px]">
        <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-5">
          <SegmentedTabsList aria-label="Customize" className="w-full" tabs={TABS} value={tab} />
          <TabsContent value="colors" className={contentClass}>
            <ColorSettings c={c} chooseBoard={() => setTab('boards')} />
          </TabsContent>
          <TabsContent value="sounds" className={contentClass}>
            <SoundSettings c={c} kind={game} />
          </TabsContent>
          <TabsContent value="boards" className={contentClass}>
            <div className="grid grid-cols-4 gap-2.5" aria-label="Board styles">
              {BOARD_STYLES.map((style) => {
                const matching = style.id === DEFAULT_BOARD_STYLE
                return (
                  <StyleTile
                    key={style.id}
                    name={matching ? 'Match app' : style.name}
                    label={matching ? 'Match app color' : `${style.name} board`}
                    selected={boardStyle === style.id}
                    onSelect={() => c.setPreferences({ boardStyle: style.id })}
                  >
                    <img
                      src={boardImage(style.id, appColor)}
                      alt=""
                      draggable={false}
                      // Only the middle of the board, large enough to see what it is made of.
                      className="size-18 rounded-sm [object-view-box:inset(25%)]"
                    />
                  </StyleTile>
                )
              })}
            </div>
          </TabsContent>
          <TabsContent value="pieces" className={contentClass}>
            <div
              role="group"
              aria-label="Game"
              className="ph-segmented mb-4"
              {...segmentedProps(PIECE_TABS.length, checkers ? 1 : 0, 'sm')}
            >
              <SegmentedThumb />
              {PIECE_TABS.map(({ kind, label }) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={kind === game}
                  onClick={() => setGame(kind)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-4 gap-2.5" aria-label="Piece styles">
              {checkers
                ? CHECKERS_STYLES.map((style) => (
                    <StyleTile
                      key={style.id}
                      name={style.name}
                      label={`${style.name} pieces`}
                      selected={checkersStyle === style.id}
                      onSelect={() => c.setPreferences({ checkersStyle: style.id })}
                    >
                      <span className="relative size-18">
                        <CheckersPieceArt
                          set={style.id}
                          piece={{ color: 'black', king: false }}
                          className="absolute top-0.5 right-0.5 size-11"
                        />
                        <CheckersPieceArt
                          set={style.id}
                          piece={{ color: 'white', king: true }}
                          className="absolute bottom-0.5 left-0.5 size-11"
                        />
                      </span>
                    </StyleTile>
                  ))
                : [...PIECE_STYLES, ...c.ownPieces].map((style) => (
                    <StyleTile
                      key={style.id}
                      name={style.name}
                      label={`${style.name} pieces`}
                      selected={pieceStyle === style.id}
                      onSelect={() => {
                        setProblem(null)
                        c.setPreferences({ pieceStyle: style.id })
                      }}
                    >
                      {style.id === 'blindfold' ? (
                        <span className="flex size-18 items-center justify-center rounded-sm border border-dashed border-muted-foreground/40 text-xs text-muted-foreground">
                          Invisible
                        </span>
                      ) : (
                        <img
                          src={pieceImage(style.id, 'w', 'n')}
                          alt=""
                          draggable={false}
                          className="size-18 object-contain"
                        />
                      )}
                    </StyleTile>
                  ))}
              {c.desktop && !checkers && (
                <button
                  type="button"
                  aria-label="Add your own pieces"
                  aria-describedby="own-pieces-hint"
                  disabled={adding}
                  onClick={add}
                  className={tileClass(false)}
                >
                  <span className="flex size-18 items-center justify-center rounded-sm border border-dashed border-muted-foreground/40 text-muted-foreground">
                    <Plus size={20} aria-hidden="true" />
                  </span>
                  <span className="w-full truncate text-center">Add your own</span>
                </button>
              )}
            </div>
            {checkers ? null : problem ? (
              <div className="mt-4">
                <ProblemNote problem={problem} />
              </div>
            ) : c.desktop ? (
              <p id="own-pieces-hint" className="mt-4 text-xs text-muted-foreground">
                Your own set is a folder with twelve pictures, named like wk.png for the white king
                and bn.png for the black knight.
              </p>
            ) : null}
          </TabsContent>
        </Tabs>
        <aside className="flex flex-col gap-3 pt-1" aria-label="Style preview">
          <div>
            <p className="text-sm font-medium">
              {board.id === DEFAULT_BOARD_STYLE
                ? (APP_COLORS.find((color) => color.value === appColor)?.name ?? 'Custom color')
                : board.name}{' '}
              board
            </p>
            <p className="text-xs text-muted-foreground">{pieces.name} pieces</p>
          </div>
          <div className="pointer-events-none" aria-hidden="true" inert>
            {checkers ? (
              <CheckersBoard
                fen={CHECKERS_PREVIEW}
                orientation="w"
                disabled
                showNumbers={false}
                onMove={noop}
              />
            ) : (
              <ChessBoard fen={PREVIEW_FEN} orientation="w" disabled onMove={noop} />
            )}
          </div>
          {credit && tab === 'pieces' ? (
            <p className="text-xs text-muted-foreground">Pieces by {credit}</p>
          ) : null}
          {pieces.id === 'blindfold' ? (
            <p className="text-xs text-muted-foreground">
              Blindfold hides the pieces on every board.
            </p>
          ) : null}
          {own && tab === 'pieces' ? (
            <Button variant="outline" onClick={() => remove(own)}>
              <Trash2 aria-hidden="true" />
              Remove these pieces
            </Button>
          ) : null}
        </aside>
      </div>
      <div className="flex items-center justify-between border-t border-foreground/10 pt-5">
        <Button
          variant="ghost"
          className="-ml-2.5"
          disabled={isDefault}
          onClick={() => c.setPreferences(reset)}
        >
          <RotateCcw aria-hidden="true" />
          Reset {tab}
        </Button>
        <Button onClick={onClose}>Done</Button>
      </div>
    </>
  )
}
