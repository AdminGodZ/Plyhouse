import { useEffect, useState } from 'react'
import { Chess, DEFAULT_POSITION, type PieceSymbol } from 'chess.js'
import { Bot, Play, UsersRound, Download, Eraser, Plus, Search, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { SegmentedThumb } from '@/components/ui/segmented'
import { segmentedProps } from '@/lib/segmented'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { ChessPiece } from '@/components/chess/ChessBoard'
import { boardImage, useBoardAppearance } from '@/components/chess/piece-theme'
import { BoardAppearanceSettings } from './BoardAppearanceSettings'
import type { PlyhouseController, PlaySettings } from '@/lib/controller-types'
import type { EngineProfile, Side } from '../../../../shared/types'
import { setupPosition } from '../../../../shared/game'
import { GAMES, enginePlays, engineIdFor, rulesFor, type GameKind } from '../../../../shared/games'
import { CheckersPositionEditor } from '@/components/checkers/CheckersPositionEditor'
import { BoardThumbnail } from './BoardThumbnail'
import { forgetInspected, inspectedEngine, rememberInspected } from '@/lib/inspected-engines'
export type DialogKey =
  'import' | 'position' | 'play' | 'engines' | 'library' | 'rename' | 'appearance' | null
const names: Record<Exclude<DialogKey, null>, [string, string]> = {
  import: ['Analyze a game', 'Choose a saved game, open a file or paste moves below.'],
  position: ['Set up a position', 'Place pieces on the board or edit the FEN.'],
  play: ['Start a game', 'Choose your opponent and time control.'],
  engines: ['Engine settings', 'Configure the bundled engine or add a local UCI engine.'],
  library: ['Study library', 'Your saved games, variations, and analyses.'],
  rename: ['Rename study', 'Give this game or position a name.'],
  appearance: ['Board & pieces', 'Choose a board and a piece set. Changes are saved automatically.']
}
const PIECE_NAMES: Record<PieceSymbol, string> = {
  k: 'king',
  q: 'queen',
  r: 'rook',
  b: 'bishop',
  n: 'knight',
  p: 'pawn'
}
/** Matches .ph-library-row in main.css. */
const LIBRARY_ROW_HEIGHT = 54
const checkersExample =
  '[Event "Example"]\n[White "White"]\n[Black "Black"]\n[GameType "21"]\n[Result "*"]\n\n1. 11-15 23-19 2. 8-11 22-17 3. 9-14 25-22 4. 6-9 17-13 *'
const example =
  '[Event "Fool\'s mate example"]\n[White "White"]\n[Black "Black"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1'
export function Choice({
  value,
  onChange,
  label,
  items
}: {
  value: string
  onChange: (value: string) => void
  label: string
  items: { value: string; label: string }[]
}): React.JSX.Element {
  return (
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem value={item.value} key={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
function PositionEditor({
  initial,
  onApply
}: {
  initial: string
  onApply: (fen: string) => void
}): React.JSX.Element {
  const { boardStyle } = useBoardAppearance()
  type Placed = { type: PieceSymbol; color: Side }
  const read = (fen: string): Record<string, Placed> => {
    const chess = new Chess(fen),
      map: Record<string, Placed> = {}
    for (const piece of chess.board().flat())
      if (piece) map[piece.square] = { type: piece.type, color: piece.color }
    return map
  }
  const [board, setBoard] = useState<Record<string, Placed>>(() => read(initial))
  const [side, setSide] = useState<Side>((initial.split(' ')[1] || 'w') as Side)
  const [rights, setRights] = useState(initial.split(' ')[2] || '-')
  const [fen, setFen] = useState(initial)
  const [selected, setSelected] = useState<Placed | null>({ type: 'p', color: 'w' })
  const [error, setError] = useState('')
  const compose = (pieces: Record<string, Placed>, turn: Side, castles: string): void => {
    const rows: string[] = []
    for (let rank = 8; rank >= 1; rank--) {
      let row = '',
        empty = 0
      for (const file of 'abcdefgh') {
        const piece = pieces[file + rank]
        if (piece) {
          if (empty) row += empty
          empty = 0
          row += piece.color === 'w' ? piece.type.toUpperCase() : piece.type
        } else empty++
      }
      if (empty) row += empty
      rows.push(row)
    }
    setFen(`${rows.join('/')} ${turn} ${castles || '-'} - 0 1`)
  }
  const place = (square: string): void => {
    setError('')
    const next = { ...board }
    if (selected) {
      if (selected.type === 'k')
        for (const [sq, piece] of Object.entries(next))
          if (piece.type === 'k' && piece.color === selected.color) delete next[sq]
      next[square] = selected
    } else delete next[square]
    setBoard(next)
    compose(next, side, rights)
  }
  const reset = (value: string): void => {
    setBoard(read(value))
    setFen(value)
    setSide(value.split(' ')[1] as Side)
    setRights(value.split(' ')[2] ?? '-')
    setError('')
  }
  return (
    <div className="ph-position-editor">
      <div className="ph-palette ph-chess-palette">
        {(['w', 'b'] as Side[]).flatMap((color) =>
          (['k', 'q', 'r', 'b', 'n', 'p'] as PieceSymbol[]).map((type) => (
            <Button
              key={color + type}
              variant={selected?.color === color && selected.type === type ? 'secondary' : 'ghost'}
              size="icon"
              aria-label={`Place ${color === 'w' ? 'white' : 'black'} ${PIECE_NAMES[type]}`}
              aria-pressed={selected?.color === color && selected.type === type}
              onClick={() => setSelected({ type, color })}
            >
              <span className={color === 'b' ? 'ph-black-piece' : undefined}>
                <ChessPiece type={type} color={color} size="30px" />
              </span>
            </Button>
          ))
        )}
        <Button
          variant={selected === null ? 'secondary' : 'ghost'}
          size="icon"
          aria-label="Erase piece"
          aria-pressed={selected === null}
          onClick={() => setSelected(null)}
        >
          <Eraser size={17} />
        </Button>
      </div>
      <div
        className="ph-position-board grid grid-cols-8 overflow-hidden rounded-sm"
        aria-label="Position editor board"
        data-board-style={boardStyle.id}
        style={{
          backgroundImage: `url("${boardImage(boardStyle.id)}")`,
          backgroundSize: '100% 100%'
        }}
      >
        {Array.from({ length: 64 }, (_, i) => {
          const file = i % 8,
            rank = 8 - Math.floor(i / 8),
            square = 'abcdefgh'[file] + rank,
            piece = board[square]
          return (
            <button
              type="button"
              key={square}
              className="flex aspect-square items-center justify-center"
              style={{ background: 'transparent' }}
              aria-label={`Edit ${square}`}
              onClick={() => place(square)}
            >
              {piece ? <ChessPiece type={piece.type} color={piece.color} /> : null}
            </button>
          )
        })}
      </div>
      <div className="ph-dialog-grid">
        <Label>Side to move</Label>
        <Choice
          label="Side to move"
          value={side}
          onChange={(value) => {
            setSide(value as Side)
            compose(board, value as Side, rights)
          }}
          items={[
            { value: 'w', label: 'White' },
            { value: 'b', label: 'Black' }
          ]}
        />
        <Label htmlFor="castling-rights">Castling rights</Label>
        <Input
          id="castling-rights"
          value={rights}
          onChange={(event) => {
            setRights(event.target.value)
            compose(board, side, event.target.value)
          }}
          placeholder="KQkq or -"
        />
      </div>
      <Label htmlFor="setup-fen">FEN</Label>
      <Textarea
        id="setup-fen"
        className="font-mono text-xs break-all"
        value={fen}
        onChange={(event) => {
          const value = event.target.value
          setFen(value)
          try {
            const chess = new Chess(value)
            setBoard(read(value))
            setError('')
            setSide(chess.turn())
            setRights(value.split(' ')[2] ?? '-')
          } catch {
            /* Allow an incomplete position while editing. */
          }
        }}
        rows={3}
      />
      {error ? (
        <p className="ph-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="ph-tool-row justify-between">
        <Button variant="outline" size="sm" onClick={() => reset(DEFAULT_POSITION)}>
          Starting position
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setBoard({})
            compose({}, side, '-')
            setRights('-')
          }}
        >
          Clear board
        </Button>
      </div>
      <DialogFooter>
        <Button
          onClick={() => {
            try {
              onApply(setupPosition(fen))
            } catch (error) {
              setError(error instanceof Error ? error.message : String(error))
            }
          }}
        >
          Open position
        </Button>
      </DialogFooter>
    </div>
  )
}
function GameSetup({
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
  const engines = c.engines.filter((e) => enginePlays(e, kind) && !e.unavailable)
  const preferred = engineIdFor(kind, c.preferences)
  const [computer, setComputer] = useState(
    () => engines.find((e) => e.id === preferred)?.id ?? engines[0]?.id
  )
  const [settings, setSettings] = useState<PlaySettings>({
    opponent: computer ? opponent : 'human',
    humanSide: rules.firstSide,
    minutes: 10,
    increment: 0,
    elo: 1500,
    fromCurrent: false
  })
  const vsEngine = settings.opponent === 'engine'
  const current = c.game.nodes[c.game.currentId].fen
  const allowCurrent = c.page === 'workspace' && current !== rules.startFen
  const first = settings.fromCurrent ? rules.turn(current) : rules.firstSide
  const start = (): void => {
    if (vsEngine && computer && computer !== preferred)
      c.setPreferences(
        kind === 'checkers' ? { checkersEngineId: computer } : { engineId: computer }
      )
    void c.startPlay(settings, kind).then(close)
  }
  return (
    <div className="flex flex-col gap-5">
      {computer ? (
        <div
          className="ph-segmented"
          role="group"
          aria-label="Opponent"
          {...segmentedProps(2, vsEngine ? 0 : 1)}
        >
          <SegmentedThumb />
          <button
            type="button"
            aria-pressed={vsEngine}
            onClick={() => setSettings({ ...settings, opponent: 'engine' })}
          >
            <Bot size={17} />
            Computer
          </button>
          <button
            type="button"
            aria-pressed={!vsEngine}
            onClick={() => setSettings({ ...settings, opponent: 'human' })}
          >
            <UsersRound size={17} />A friend
          </button>
        </div>
      ) : null}
      {vsEngine ? (
        <div className="ph-dialog-grid">
          <Label>Engine</Label>
          <Choice
            label="Engine"
            value={computer}
            onChange={setComputer}
            items={engines.map((e) => ({ value: e.id, label: e.name }))}
          />
          <Label>Strength</Label>
          <Choice
            label="Target playing strength"
            value={settings.elo === null ? 'native' : String(settings.elo)}
            onChange={(value) =>
              setSettings({ ...settings, elo: value === 'native' ? null : Number(value) })
            }
            items={[
              { value: 'native', label: 'Full strength' },
              ...[600, 800, 1000, 1200, 1500, 1800, 2200, 2600, 3000].map((value) => ({
                value: String(value),
                label: `≈ ${value} Elo`
              }))
            ]}
          />
          <Label>Your color</Label>
          <div
            className="ph-segmented"
            role="group"
            aria-label="Your color"
            {...segmentedProps(2, settings.humanSide === 'w' ? 0 : 1)}
          >
            <SegmentedThumb />
            {(['w', 'b'] as const).map((side) => (
              <button
                type="button"
                key={side}
                aria-pressed={settings.humanSide === side}
                onClick={() => setSettings({ ...settings, humanSide: side })}
              >
                <span className="ph-disc" data-side={side} />
                {side === 'w' ? 'White' : 'Black'}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="ph-dialog-grid">
        <Label>Time per side</Label>
        <Choice
          label="Time per side"
          value={String(settings.minutes)}
          onChange={(value) => setSettings({ ...settings, minutes: Number(value) })}
          items={[
            { value: '0', label: 'Unlimited' },
            ...[1, 3, 5, 10, 15, 30].map((value) => ({
              value: String(value),
              label: `${value} ${value === 1 ? 'minute' : 'minutes'}`
            }))
          ]}
        />
        {settings.minutes > 0 && (
          <>
            <Label htmlFor="increment">Extra time</Label>
            <div className="flex items-center gap-2">
              <Input
                id="increment"
                className="w-20"
                type="number"
                min={0}
                max={60}
                value={settings.increment}
                onChange={(event) =>
                  setSettings({
                    ...settings,
                    increment: Math.max(0, Math.min(60, Math.floor(Number(event.target.value))))
                  })
                }
              />
              <span className="text-xs text-muted-foreground">seconds per move</span>
            </div>
          </>
        )}
        {allowCurrent && (
          <>
            <Label htmlFor="play-current">Start here</Label>
            <div className="flex items-center gap-2">
              <Switch
                id="play-current"
                checked={settings.fromCurrent}
                onCheckedChange={(fromCurrent) => setSettings({ ...settings, fromCurrent })}
              />
              <span className="text-muted-foreground">
                {settings.fromCurrent ? 'Current position' : 'Starting position'}
              </span>
            </div>
          </>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        {first === 'w' ? 'White' : 'Black'} moves first.{' '}
        {vsEngine
          ? first === settings.humanSide
            ? 'You start.'
            : 'The computer starts.'
          : 'Take turns on this device.'}
      </p>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button disabled={c.transitioning || (vsEngine && !computer)} onClick={start}>
          <Play /> Start game
        </Button>
      </DialogFooter>
    </div>
  )
}
export function WorkspaceDialogs({
  c,
  dialog,
  kind = 'chess',
  opponent,
  onDialogChange
}: {
  c: PlyhouseController
  dialog: DialogKey
  /** Which game the play dialog and position editor start. */
  kind?: GameKind
  opponent: PlaySettings['opponent']
  onDialogChange: (key: DialogKey) => void
}): React.JSX.Element {
  const [text, setText] = useState(''),
    [error, setError] = useState(''),
    [title, setTitle] = useState(c.game.title),
    [query, setQuery] = useState('')
  const [engineId, setEngineId] = useState(() => engineIdFor(kind, c.preferences)),
    [profile, setProfile] = useState<EngineProfile | null>(
      () => inspectedEngine(engineIdFor(kind, c.preferences)) ?? null
    )
  const inspecting = dialog === 'engines' && !!engineId && profile?.id !== engineId && !error
  const inspect = c.inspectEngine
  useEffect(() => {
    if (dialog !== 'engines' || !engineId) return
    let stale = false
    // Avoid launching a new engine on every visit or overwriting an edit with a late response.
    if (inspectedEngine(engineId)) return
    inspect(engineId)
      .then((profile) => {
        rememberInspected(profile)
        if (!stale) setProfile(profile)
      })
      .catch((error) => {
        if (!stale) setError(String(error))
      })

    return () => {
      stale = true
    }
  }, [dialog, engineId, inspect])
  const close = (): void => onDialogChange(null)
  const finishImport = (success: boolean): void => {
    if (success) close()
  }
  // Saved games of the dialog's game with moves in them, newest first, to analyze directly.
  const libraryMatches =
    dialog !== 'library'
      ? []
      : c.library.filter((entry) =>
          (entry.title + ' ' + entry.white + ' ' + entry.black)
            .toLowerCase()
            .includes(query.trim().toLowerCase())
        )
  const yourGames =
    dialog !== 'import'
      ? []
      : c.library.filter((entry) => (entry.kind ?? 'chess') === kind && entry.moves > 0)
  // A failed inspection must not stick to the next engine: `inspecting` and the
  // error notice both read this shared error.
  const selectEngine = (id: string): void => {
    setError('')
    setEngineId(id)
    setProfile(inspectedEngine(id) ?? null)
  }
  const updateOption = (name: string, value: string | number | boolean): void =>
    setProfile((previous) =>
      previous ? { ...previous, options: { ...previous.options, [name]: value } } : previous
    )
  return (
    <Dialog
      open={dialog !== null}
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        className="max-h-[92dvh] overflow-y-auto"
        data-panel={dialog}
        style={
          dialog === 'appearance'
            ? {
                width: 'min(940px, calc(100vw - 32px))',
                maxWidth: 'min(940px, calc(100vw - 32px))'
              }
            : undefined
        }
      >
        <DialogHeader>
          <DialogTitle>
            {dialog === 'play'
              ? `Play ${GAMES[kind].name.toLowerCase()}`
              : dialog
                ? names[dialog][0]
                : ''}
          </DialogTitle>
          <DialogDescription>{dialog ? names[dialog][1] : ''}</DialogDescription>
        </DialogHeader>
        {dialog === 'appearance' ? (
          <BoardAppearanceSettings c={c} kind={kind} onClose={close} />
        ) : null}
        {dialog === 'import' ? (
          <div className="flex flex-col gap-4">
            {yourGames.length ? (
              <section aria-label="Your games" className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">
                  Your {GAMES[kind].name.toLowerCase()} games
                </span>
                <ul className="flex max-h-28 flex-col overflow-y-auto">
                  {yourGames.slice(0, 6).map((entry) => (
                    <li key={entry.id}>
                      <button
                        type="button"
                        className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-muted"
                        onClick={() => {
                          void c.loadStudy(entry.id).then(() => {
                            c.setMode('analyze')
                            close()
                          })
                        }}
                      >
                        <BoardThumbnail kind={kind} fen={entry.fen} size={36} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{entry.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {entry.white} vs {entry.black}, {Math.ceil(entry.moves / 2)} moves
                          </span>
                        </span>
                        <span className="font-mono text-xs text-muted-foreground">
                          {entry.result === '*' ? '' : entry.result}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                {yourGames.length > 6 ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="self-start text-muted-foreground"
                    onClick={() => onDialogChange('library')}
                  >
                    Show all {yourGames.length} in the library
                  </Button>
                ) : null}
              </section>
            ) : null}
            <Label htmlFor="import-game">Paste {GAMES[kind].fileFormat} or FEN</Label>
            <Textarea
              id="import-game"
              aria-label="PGN, PDN or FEN to import"
              value={text}
              onChange={(event) => {
                setError('')
                setText(event.target.value)
              }}
              className="ph-fen"
              placeholder={
                kind === 'checkers' ? '1. 11-15 23-19 2. 8-11 22-17…' : '1. e4 e5 2. Nf3 Nc6…'
              }
              rows={yourGames.length ? 4 : 8}
            />
            <div className="ph-tool-row">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void c.importFile(setError).then(finishImport)}
              >
                <Download size={14} />
                Open file
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setError('')
                  setText(kind === 'checkers' ? checkersExample : example)
                }}
              >
                Load example
              </Button>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button
                disabled={!text.trim() || c.transitioning}
                onClick={() => void c.importText(text, 0, setError).then(finishImport)}
              >
                Import
              </Button>
            </DialogFooter>
          </div>
        ) : null}
        {dialog === 'position' && kind === 'checkers' ? (
          <CheckersPositionEditor
            initial={
              c.page === 'workspace' && rulesFor(c.game).kind === 'checkers'
                ? c.game.nodes[c.game.currentId].fen
                : GAMES.checkers.startFen
            }
            onApply={(fen) => void c.newStudy(fen, 'checkers').then(close)}
          />
        ) : dialog === 'position' ? (
          <PositionEditor
            key={c.game.currentId}
            initial={
              c.page === 'workspace' && rulesFor(c.game).kind === 'chess'
                ? c.game.nodes[c.game.currentId].fen
                : GAMES.chess.startFen
            }
            onApply={(fen) => void c.newStudy(fen, 'chess').then(close)}
          />
        ) : null}
        {dialog === 'rename' ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              c.renameStudy(title)
              close()
            }}
            className="flex flex-col gap-4"
          >
            <Label htmlFor="study-title">Study name</Label>
            <Input
              id="study-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={200}
              autoFocus
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" disabled={!title.trim()}>
                Save name
              </Button>
            </DialogFooter>
          </form>
        ) : null}
        {dialog === 'library' ? (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search
                  size={14}
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  aria-label="Search studies"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search studies…"
                  className="pl-8"
                />
              </div>
              <Button size="sm" onClick={() => void c.newStudy(undefined, kind).then(close)}>
                <Plus size={14} />
                New {GAMES[kind].name.toLowerCase()} board
              </Button>
            </div>
            <div
              className="max-h-96 overflow-y-auto"
              // As tall as the whole library, so the dialog keeps its place while a search narrows it.
              style={{ minHeight: Math.min(c.library.length * LIBRARY_ROW_HEIGHT, 384) }}
            >
              {libraryMatches.map((entry) => (
                <div
                  key={entry.id}
                  className="ph-library-row flex items-center gap-2 rounded-md px-2"
                >
                  <Button
                    variant="ghost"
                    className="h-auto min-w-0 flex-1 justify-start py-1 text-left"
                    aria-label={`Open ${entry.title}`}
                    onClick={() => void c.loadStudy(entry.id).then(close)}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm">{entry.title}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {GAMES[entry.kind ?? 'chess'].name} · {Math.ceil(entry.moves / 2)}{' '}
                        {entry.moves > 0 && entry.moves <= 2 ? 'move' : 'moves'} ·{' '}
                        {entry.result === '*' ? '' : `${entry.result} · `}
                        {new Date(entry.updatedAt).toLocaleDateString()}
                      </span>
                    </span>
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Delete ${entry.title}`}
                    onClick={() => {
                      if (window.confirm(`Delete "${entry.title}"?`)) void c.deleteStudy(entry.id)
                    }}
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              ))}
              {!c.library.length ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  Your saved studies will appear here.
                </p>
              ) : !libraryMatches.length ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  No studies match “{query.trim()}”.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
        {dialog === 'play' ? (
          <GameSetup c={c} kind={kind} opponent={opponent} close={close} />
        ) : null}
        {dialog === 'engines' ? (
          <div className="flex flex-col gap-4">
            <div className="ph-tool-row">
              <div className="min-w-0 flex-1">
                <Choice
                  label="Engine to configure"
                  value={engineId}
                  onChange={selectEngine}
                  items={c.engines.map((engine) => ({
                    value: engine.id,
                    label: enginePlays(engine, 'checkers')
                      ? `${engine.name} (checkers)`
                      : engine.name
                  }))}
                />
              </div>
              <Button size="sm" variant="outline" onClick={() => void c.addEngine()}>
                <Plus size={14} />
                Add engine
              </Button>
            </div>
            {inspecting ? (
              // Holds roughly the options' height so nothing jumps when they arrive.
              <div className="flex min-h-[440px] flex-col gap-3" aria-busy="true">
                <p className="text-xs text-muted-foreground">Reading engine options…</p>
                {Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className="flex items-center justify-between gap-6">
                    <span className="h-3 w-24 animate-pulse rounded bg-muted" />
                    <span className="h-9 w-56 animate-pulse rounded-lg bg-muted" />
                  </div>
                ))}
              </div>
            ) : null}
            {profile && profile.id === engineId ? (
              <>
                <p className="text-xs text-muted-foreground">
                  {profile.bundled ? 'Included with Plyhouse' : profile.path}
                </p>
                {/* As tall as the placeholder, so switching engines does not resize the dialog. */}
                <div className="ph-dialog-grid min-h-[360px] content-start">
                  {profile.availableOptions
                    ?.filter(
                      (option) =>
                        option.type !== 'button' &&
                        !['MultiPV', 'UCI_LimitStrength', 'UCI_Elo', 'Skill Level'].includes(
                          option.name
                        )
                    )
                    .map((option) => {
                      const value = profile.options[option.name] ?? option.default ?? ''
                      const id = `option-${option.name.replace(/\W/g, '-')}`
                      return (
                        <FragmentOption key={option.name} label={option.name} id={id}>
                          {option.type === 'check' ? (
                            <Switch
                              id={id}
                              checked={value === true || value === 'true'}
                              onCheckedChange={(value) => updateOption(option.name, value)}
                            />
                          ) : option.type === 'combo' ? (
                            <Choice
                              value={String(value)}
                              label={option.name}
                              onChange={(value) => updateOption(option.name, value)}
                              items={(option.values || []).map((value) => ({
                                value,
                                label: value
                              }))}
                            />
                          ) : option.type === 'string' &&
                            /database|folder|directory/i.test(option.name) ? (
                            <div className="flex min-w-0 items-center gap-2">
                              <Input
                                id={id}
                                value={String(value)}
                                placeholder="None"
                                onChange={(event) => updateOption(option.name, event.target.value)}
                              />
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  void c
                                    .chooseFolder(
                                      `Choose ${profile.name}'s ${option.name.toLowerCase()}`
                                    )
                                    .then((folder) => {
                                      if (folder) updateOption(option.name, folder)
                                    })
                                }
                              >
                                Choose…
                              </Button>
                              {String(value) ? (
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`Clear ${option.name.toLowerCase()}`}
                                  onClick={() => updateOption(option.name, '')}
                                >
                                  <X size={14} />
                                </Button>
                              ) : null}
                            </div>
                          ) : (
                            <Input
                              id={id}
                              type={option.type === 'spin' ? 'number' : 'text'}
                              min={option.min}
                              max={option.max}
                              value={String(value)}
                              onChange={(event) =>
                                updateOption(
                                  option.name,
                                  option.type === 'spin'
                                    ? Number(event.target.value)
                                    : event.target.value
                                )
                              }
                            />
                          )}
                        </FragmentOption>
                      )
                    })}
                </div>
                <DialogFooter>
                  {!profile.bundled ? (
                    <Button
                      variant="destructive"
                      onClick={() => {
                        if (window.confirm(`Remove ${profile.name}?`))
                          void c.removeEngine(profile.id).then(() => {
                            forgetInspected(profile.id)
                            setProfile(null)
                            selectEngine(c.engines.find((engine) => engine.bundled)?.id || '')
                          })
                      }}
                    >
                      Remove engine
                    </Button>
                  ) : null}
                  <Button variant="outline" onClick={close}>
                    Cancel
                  </Button>
                  <Button
                    onClick={() =>
                      void c.saveEngine(profile).then(() => {
                        rememberInspected(profile)
                        close()
                      })
                    }
                  >
                    Apply options
                  </Button>
                </DialogFooter>
              </>
            ) : null}
          </div>
        ) : null}
        {error ? (
          <p className="ph-error" role="alert">
            {error}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
function FragmentOption({
  label,
  id,
  children
}: {
  label: string
  id: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <>
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      {children}
    </>
  )
}
