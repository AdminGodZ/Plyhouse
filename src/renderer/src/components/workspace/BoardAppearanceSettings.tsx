import { useState } from 'react'
import { Check, RotateCcw, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { AppearanceSelect } from './Panels'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Slider } from '@/components/ui/slider'
import { useBoardAudio } from '@/hooks/use-game-sounds'
import { segmentedProps } from '@/lib/segmented'
import { SegmentedThumb, SegmentedTabsList } from '@/components/ui/segmented'
import { ChessBoard } from '@/components/chess/ChessBoard'
import { CheckersBoard } from '@/components/checkers/CheckersBoard'
import { boardImage, pieceImage } from '@/components/chess/piece-theme'
import type { PlyhouseController } from '@/lib/controller-types'
import {
  APP_COLORS,
  DEFAULT_APP_COLOR,
  BOARD_STYLES,
  PIECE_STYLES,
  DEFAULT_BOARD_STYLE,
  DEFAULT_PIECE_STYLE
} from '../../../../shared/appearance'
import { defaultPreferences } from '../../../../shared/validation'
import { GAMES, type GameKind } from '../../../../shared/games'

const PREVIEW_FEN = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3'
/** A checkers study previews a checkers board: 1. 11-15 23-19 2. 8-11 22-17. */
const CHECKERS_PREVIEW_GAME = ['11-15', '23-19', '8-11', '22-17'].reduce(
  (game, move) => GAMES.checkers.play(game, move),
  GAMES.checkers.createGame()
)
const CHECKERS_PREVIEW = CHECKERS_PREVIEW_GAME.nodes[CHECKERS_PREVIEW_GAME.currentId].fen
const noop = (): void => {}
const TABS = [
  { value: 'colors', label: 'Colors' },
  { value: 'boards', label: 'Boards' },
  { value: 'pieces', label: 'Pieces' },
  { value: 'sounds', label: 'Sounds' }
]
const contentClass =
  'm-0 data-[state=active]:animate-in data-[state=active]:fade-in-0 data-[state=active]:duration-200'
const tile = (selected: boolean): string =>
  `relative flex min-w-0 flex-col items-center gap-1.5 rounded-lg border-2 px-1 py-2 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-primary ${selected ? 'border-black bg-(--glass-active) dark:border-white' : 'border-transparent hover:bg-(--glass-hover)'}`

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
            ? 'Wood for chess, lighter discs for checkers.'
            : soundStyle === 'wood'
              ? 'A warm wooden knock for both games.'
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
  const { boardStyle, pieceStyle, appColor } = c.preferences
  const board = BOARD_STYLES.find((style) => style.id === boardStyle)!
  const pieces = PIECE_STYLES.find((style) => style.id === pieceStyle)!
  // Piece sets are chess pieces: a checkers study previews the board with checkers on it.
  const checkers = kind === 'checkers'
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
            <SoundSettings c={c} kind={kind} />
          </TabsContent>
          <TabsContent value="boards" className={contentClass}>
            <div className="grid grid-cols-5 gap-2.5 sm:grid-cols-6" aria-label="Board styles">
              {BOARD_STYLES.map((style) => {
                const selected = boardStyle === style.id
                return (
                  <button
                    key={style.id}
                    type="button"
                    aria-label={
                      style.id === DEFAULT_BOARD_STYLE ? 'Match app color' : `${style.name} board`
                    }
                    aria-pressed={selected}
                    onClick={() => c.setPreferences({ boardStyle: style.id })}
                    className={tile(selected)}
                  >
                    <img
                      src={boardImage(style.id, appColor)}
                      alt=""
                      draggable={false}
                      className="size-12 rounded-sm object-cover"
                    />
                    <span className="w-full truncate text-center">
                      {style.id === DEFAULT_BOARD_STYLE ? 'Match app' : style.name}
                    </span>
                    {selected ? (
                      <span className="absolute right-1 top-1 rounded-sm bg-black p-0.5 text-white dark:bg-white dark:text-black">
                        <Check size={12} aria-hidden="true" />
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </TabsContent>
          <TabsContent value="pieces" className={contentClass}>
            <div className="grid grid-cols-5 gap-2.5 sm:grid-cols-6" aria-label="Piece styles">
              {PIECE_STYLES.map((style) => {
                const selected = pieceStyle === style.id
                return (
                  <button
                    key={style.id}
                    type="button"
                    aria-label={`${style.name} pieces`}
                    aria-pressed={selected}
                    onClick={() => c.setPreferences({ pieceStyle: style.id })}
                    className={tile(selected)}
                  >
                    {style.id === 'blindfold' ? (
                      <span className="flex size-12 items-center justify-center rounded-sm border border-dashed border-muted-foreground/40 text-[9px] text-muted-foreground">
                        Invisible
                      </span>
                    ) : (
                      <img
                        src={pieceImage(style.id, 'w', 'n')}
                        alt=""
                        draggable={false}
                        className="size-12 object-contain"
                      />
                    )}
                    <span className="w-full truncate text-center">{style.name}</span>
                    {selected ? (
                      <span className="absolute right-1 top-1 rounded-sm bg-black p-0.5 text-white dark:bg-white dark:text-black">
                        <Check size={12} aria-hidden="true" />
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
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
            <p className="text-xs text-muted-foreground">
              {pieces.name} pieces{checkers ? ' in chess' : ''}
            </p>
            {pieces.credit ? (
              <p className="text-xs text-muted-foreground">{pieces.credit}</p>
            ) : null}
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
              <ChessBoard
                fen={PREVIEW_FEN}
                orientation="w"
                arrows={[]}
                disabled
                onMove={noop}
                onArrowsChange={noop}
              />
            )}
          </div>
          {pieceStyle === 'blindfold' ? (
            <p className="text-xs text-muted-foreground">
              Blindfold hides the pieces on every board.
            </p>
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
