import { useState } from 'react'
import { Check, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { SegmentedTabsList } from '@/components/ui/segmented'
import { ChessBoard } from '@/components/chess/ChessBoard'
import { CheckersBoard } from '@/components/checkers/CheckersBoard'
import { boardImage, pieceImage } from '@/components/chess/piece-theme'
import type { PlyhouseController } from '@/lib/controller-types'
import {
  BOARD_STYLES,
  PIECE_STYLES,
  DEFAULT_BOARD_STYLE,
  DEFAULT_PIECE_STYLE
} from '../../../../shared/appearance'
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
  { value: 'boards', label: 'Boards' },
  { value: 'pieces', label: 'Pieces' }
]
const contentClass =
  'm-0 data-[state=active]:animate-in data-[state=active]:fade-in-0 data-[state=active]:duration-200'
const tile = (selected: boolean): string =>
  `relative flex min-w-0 flex-col items-center gap-1.5 rounded-lg border-2 px-1 py-2 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-primary ${selected ? 'border-black bg-(--glass-active) dark:border-white' : 'border-transparent hover:bg-(--glass-hover)'}`

export function BoardAppearanceSettings({
  c,
  kind,
  onClose
}: {
  c: PlyhouseController
  kind: GameKind
  onClose: () => void
}): React.JSX.Element {
  const [tab, setTab] = useState('boards')
  const { boardStyle, pieceStyle } = c.preferences
  const board = BOARD_STYLES.find((style) => style.id === boardStyle)!
  const pieces = PIECE_STYLES.find((style) => style.id === pieceStyle)!
  // Piece sets are chess pieces: a checkers study previews the board with checkers on it.
  const checkers = kind === 'checkers'
  const isDefault = boardStyle === DEFAULT_BOARD_STYLE && pieceStyle === DEFAULT_PIECE_STYLE

  return (
    <>
      <div className="grid items-start gap-8 sm:grid-cols-[minmax(0,1fr)_250px]">
        <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-5">
          <SegmentedTabsList
            aria-label="Board appearance"
            className="w-56"
            tabs={TABS}
            value={tab}
          />
          <TabsContent value="boards" className={contentClass}>
            <div className="grid grid-cols-5 gap-2.5 sm:grid-cols-6" aria-label="Board styles">
              {BOARD_STYLES.map((style) => {
                const selected = boardStyle === style.id
                return (
                  <button
                    key={style.id}
                    type="button"
                    aria-label={`${style.name} board`}
                    aria-pressed={selected}
                    onClick={() => c.setPreferences({ boardStyle: style.id })}
                    className={tile(selected)}
                  >
                    <img
                      src={boardImage(style.id)}
                      alt=""
                      draggable={false}
                      className="size-12 rounded-sm object-cover"
                    />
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
            <p className="text-sm font-medium">{board.name}</p>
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
          onClick={() =>
            c.setPreferences({ boardStyle: DEFAULT_BOARD_STYLE, pieceStyle: DEFAULT_PIECE_STYLE })
          }
        >
          <RotateCcw aria-hidden="true" />
          Reset defaults
        </Button>
        <Button onClick={onClose}>Done</Button>
      </div>
    </>
  )
}
