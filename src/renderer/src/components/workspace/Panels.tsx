import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChartLine,
  ChevronDown,
  Library,
  Pencil,
  Play,
  Settings,
  Volume2,
  VolumeX,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  FolderOpen,
  Info,
  Palette,
  Settings2,
  SquarePen,
  Swords,
  Trash2
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SegmentedThumb } from '@/components/ui/segmented'
import { KEY_MOVES, couldBeBetter, provisionalText } from '@/lib/quality'
import { segmentedProps } from '@/lib/segmented'
import { capitalize } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { pieceImage, useBoardAppearance } from '@/components/chess/piece-theme'
import type { PlyhouseController } from '@/lib/controller-types'
import { mainline, pathTo } from '../../../../shared/game'
import {
  GAMES,
  enginePlays,
  engineIdFor,
  gameKind,
  moveNumberOf,
  numberedLine,
  numberedMove,
  rulesFor,
  variationLabels
} from '../../../../shared/games'
import { parseFen } from '../../../../shared/games/checkers'
import type { EngineLine, GameKind, GameNode, Side } from '../../../../shared/types'
import { MAX_COMMENT_LENGTH } from '../../../../shared/validation'
import type { DialogKey } from './Dialogs'
import { QualityMark } from './MoveQuality'
import { PlyhouseMark } from './PlyhouseMark'

const MODES = ['play', 'analyze', 'match'] as const
function IconButton({
  label,
  children,
  onClick,
  disabled = false
}: {
  label: string
  children: React.ReactNode
  onClick: () => void
  disabled?: boolean
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
function formatEvaluation(line?: EngineLine, kind: GameKind = 'chess'): string {
  if (!line) return '…'
  // A checkers endgame-database win: proven, but the distance is not moves to the end.
  if (line.proof === 'database') return line.cp >= 0 ? '+Win' : '−Win'
  if (line.mate !== null)
    return line.mate === 0
      ? GAMES[kind].result(line.cp >= 0 ? 'w' : 'b')
      : `${line.cp >= 0 ? '+' : '−'}M${Math.abs(line.mate)}`
  return `${line.cp >= 0 ? '+' : ''}${(line.cp / 100).toFixed(2)}`
}
/** Unsigned score for the eval bar; which end it sits at shows the side. */
function compactEvaluation(line: EngineLine, cp = line.cp): string {
  if (line.proof === 'database') return 'Win'
  if (line.mate !== null)
    return line.mate === 0 ? (line.cp >= 0 ? '1-0' : '0-1') : `M${Math.abs(line.mate)}`
  const pawns = Math.abs(cp) / 100
  return pawns >= 10 ? pawns.toFixed(0) : pawns.toFixed(1)
}
/** The largest score the eval bar's number counts through; a mate's is far beyond it. */
const MAX_GLIDE_CP = 2000
/** How long the eval bar and its score take to move to a new evaluation. */
const EVAL_GLIDE_MS = 700
/**
 * `target`, eased towards over EVAL_GLIDE_MS (ease-out) from wherever the value stands, so a
 * change mid-glide carries on smoothly. Instant when the system asks for reduced motion.
 */
function useGlide(target: number): number {
  const [value, setValue] = useState(target)
  const shownRef = useRef(target)
  useEffect(() => {
    const from = shownRef.current
    if (from === target) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const start = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const t = reduced ? 1 : Math.min(1, (now - start) / EVAL_GLIDE_MS)
      shownRef.current = from + (target - from) * (1 - (1 - t) ** 3)
      setValue(shownRef.current)
      if (t < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [target])
  return value
}
function percent(line?: EngineLine): number {
  if (!line) return 50
  if (line.mate !== null) return line.cp >= 0 ? 100 : 0
  if (line.wdl) return (line.wdl[0] + line.wdl[1] / 2) / 10
  return 100 / (1 + Math.exp(-line.cp / 350))
}
export function EvaluationBar({
  line,
  orientation,
  finished
}: {
  line?: EngineLine
  orientation: Side
  /** The game is over here: the bar shows the result rather than an evaluation. */
  finished?: { result: string; whiteScore: number }
}): React.JSX.Element {
  // White's share grows from White's edge of the board.
  const whiteEdge = orientation === 'w' ? 'bottom' : 'top'
  const blackEdge = orientation === 'w' ? 'top' : 'bottom'
  // The bar and the score glide to a new evaluation rather than jump. A mate's score has no
  // number to count through, so the glide stops at the edge of the plain scores.
  const height = useGlide(finished ? finished.whiteScore * 100 : percent(line))
  const cp = useGlide(
    line && !finished ? Math.max(-MAX_GLIDE_CP, Math.min(MAX_GLIDE_CP, line.cp)) : 0
  )
  const counting = line && !finished && line.mate === null && line.proof !== 'database'
  const leader: Side = finished
    ? finished.whiteScore >= 0.5
      ? 'w'
      : 'b'
    : !line || (counting ? cp : line.cp) >= 0
      ? 'w'
      : 'b'
  const text = finished ? finished.result : formatEvaluation(line)
  const label = finished
    ? finished.whiteScore === 0.5
      ? '½'
      : finished.result
    : line
      ? compactEvaluation(line, cp)
      : null
  return (
    <div
      className="ph-eval"
      aria-label={`Position evaluation ${text}`}
      title={finished ? `Result: ${text}` : `White evaluation: ${text}`}
    >
      <div
        className="ph-eval-fill"
        style={{
          [whiteEdge]: 0,
          height: `${height}%`
        }}
      />
      {label ? (
        <span
          className="ph-eval-label"
          data-side={leader}
          style={{ [leader === 'w' ? whiteEdge : blackEdge]: 0 }}
          aria-hidden="true"
        >
          {label}
        </span>
      ) : null}
    </div>
  )
}
export function SoundButton({ c }: { c: PlyhouseController }): React.JSX.Element {
  const enabled = c.preferences.gameSounds
  const label = enabled ? 'Mute game sounds' : 'Enable game sounds'
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      onClick={() => c.setPreferences({ gameSounds: !enabled })}
    >
      {enabled ? <Volume2 /> : <VolumeX />}
    </Button>
  )
}

export function AppearanceSelect({ c }: { c: PlyhouseController }): React.JSX.Element {
  return (
    <Select
      value={c.preferences.theme}
      onValueChange={(value) => c.setPreferences({ theme: value as 'dark' | 'light' | 'system' })}
    >
      <SelectTrigger size="sm" className="w-24" aria-label="Appearance">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="center">
        <SelectItem value="dark">Dark</SelectItem>
        <SelectItem value="light">Light</SelectItem>
        <SelectItem value="system">System</SelectItem>
      </SelectContent>
    </Select>
  )
}
export type WorkspaceAction =
  'play' | 'match' | 'analyze' | 'home' | 'new' | 'library' | 'position' | 'import'

export function WorkspaceHeader({
  c,
  onDialogChange,
  onAbout,
  onAction
}: {
  c: PlyhouseController
  onDialogChange: (key: DialogKey) => void
  onAbout: () => void
  onAction: (action: WorkspaceAction) => void
}): React.JSX.Element {
  const hasEngine = c.engines.some(
    (engine) => enginePlays(engine, gameKind(c.game)) && !engine.unavailable
  )
  const [menu, setMenu] = useState<'study' | 'settings' | null>(null)
  const rules = rulesFor(c.game)
  const saved = useMemo(
    () => c.library.some((entry) => entry.id === c.game.id),
    [c.library, c.game.id]
  )
  const studyAction = (action: WorkspaceAction): void => {
    setMenu(null)
    onAction(action)
  }
  const showSettings = (key: DialogKey): void => {
    setMenu(null)
    onDialogChange(key)
  }
  return (
    <header className="ph-modebar">
      <div className="ph-brand">
        <Button
          variant="ghost"
          className="gap-1.5"
          aria-label="Plyhouse home"
          onClick={() => onAction('home')}
        >
          <ChevronLeft />
          <PlyhouseMark className="size-5 text-primary-ink" /> Home
        </Button>
        <span className="h-6 border-l" />
        <button
          type="button"
          className="min-w-0 rounded-md px-2 py-1 text-left hover:bg-muted"
          title={c.game.title}
          aria-label={`Rename study: ${c.game.title}`}
          onClick={() => onDialogChange('rename')}
        >
          <span className="flex items-center gap-1.5 text-sm font-medium">
            <span className="truncate">{c.game.title}</span>
            <Pencil className="size-3 shrink-0 text-muted-foreground" />
          </span>
          <span className="block truncate text-xs font-normal text-muted-foreground">
            {rules.name}
            {c.desktop &&
              (c.saveStatus === 'saving'
                ? ' · Saving…'
                : c.saveStatus === 'error'
                  ? ' · Save failed'
                  : saved
                    ? ' · Saved'
                    : '')}
          </span>
        </button>
      </div>
      <div
        className="ph-segmented"
        role="group"
        aria-label="Workspace mode"
        {...segmentedProps(MODES.length, MODES.indexOf(c.mode))}
      >
        <SegmentedThumb />
        {MODES.map((mode) => (
          <button
            type="button"
            key={mode}
            aria-pressed={mode === c.mode}
            disabled={mode === 'match' && !hasEngine}
            title={
              mode === 'match'
                ? hasEngine
                  ? 'Engine match'
                  : 'No engine is available for this game'
                : undefined
            }
            onClick={() => {
              if (
                mode !== c.mode ||
                (mode === 'play' && (c.play.status === 'idle' || c.play.status === 'ended'))
              )
                onAction(mode)
            }}
          >
            {mode === 'match' ? (
              <Swords size={15} />
            ) : mode === 'play' ? (
              <Play size={15} />
            ) : (
              <ChartLine size={15} />
            )}
            {capitalize(mode)}
          </button>
        ))}
      </div>
      <div className="ph-tool-row">
        <Button variant="ghost" onClick={() => onAction('library')}>
          <Library />
          Library
        </Button>
        <Popover open={menu === 'study'} onOpenChange={(open) => setMenu(open ? 'study' : null)}>
          <PopoverTrigger asChild>
            <Button variant="ghost">
              <FolderOpen />
              File
              <ChevronDown />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="ph-menu" aria-label="Study files">
            <Button variant="ghost" onClick={() => studyAction('new')}>
              <FilePlus2 />
              New study
            </Button>
            <Button variant="ghost" onClick={() => studyAction('position')}>
              <SquarePen />
              Set up position
            </Button>
            <Button variant="ghost" onClick={() => studyAction('import')}>
              <ArrowUpFromLine />
              Import {rules.fileFormat} or FEN
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setMenu(null)
                void c.exportFile()
              }}
            >
              <ArrowDownToLine />
              Export {rules.fileFormat}
            </Button>
          </PopoverContent>
        </Popover>
        <SoundButton c={c} />
        <Popover
          open={menu === 'settings'}
          onOpenChange={(open) => setMenu(open ? 'settings' : null)}
        >
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Settings" title="Settings">
              <Settings />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="ph-menu" aria-label="Settings">
            <div className="flex items-center justify-between gap-3 px-2 py-1.5 text-sm">
              Theme <AppearanceSelect c={c} />
            </div>
            <Button variant="ghost" onClick={() => showSettings('appearance')}>
              <Palette />
              Customize
            </Button>
            <Button variant="ghost" onClick={() => showSettings('engines')}>
              <Settings2 />
              Engine settings
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setMenu(null)
                onAbout()
              }}
            >
              <Info />
              About Plyhouse
            </Button>
          </PopoverContent>
        </Popover>
      </div>
    </header>
  )
}
function clockText(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}
const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9 } as const
const START_COUNTS = { p: 8, n: 2, b: 2, r: 2, q: 1 } as const
type Capturable = keyof typeof PIECE_VALUES

/** Pieces `side` has captured, by type, and its material lead, read from the board in the FEN. */
function captures(fen: string, side: Side): { pieces: Capturable[][]; lead: number } {
  const board = fen.split(' ')[0]
  const count = (ch: string): number => board.split(ch).length - 1
  const theirs = (t: Capturable): string => (side === 'w' ? t : t.toUpperCase())
  const ours = (t: Capturable): string => (side === 'w' ? t.toUpperCase() : t)
  const pieces: Capturable[][] = []
  let lead = 0
  for (const type of Object.keys(PIECE_VALUES) as Capturable[]) {
    const missing = Math.max(0, START_COUNTS[type] - count(theirs(type)))
    if (missing) pieces.push(Array<Capturable>(missing).fill(type))
    lead += PIECE_VALUES[type] * (count(ours(type)) - count(theirs(type)))
  }
  return { pieces, lead }
}

/** Pieces and kings `side` has on a checkers board, and its lead in pieces. */
function pieceCounts(fen: string, side: Side): { pieces: number; kings: number; lead: number } {
  const color = side === 'w' ? 'white' : 'black'
  let pieces = 0,
    kings = 0,
    theirs = 0
  for (const piece of parseFen(fen).squares) {
    if (!piece) continue
    if (piece.color !== color) theirs++
    else {
      pieces++
      if (piece.king) kings++
    }
  }
  return { pieces, kings, lead: pieces - theirs }
}

export function ClockStrip({ c, side }: { c: PlyhouseController; side: Side }): React.JSX.Element {
  const { pieceStyle } = useBoardAppearance()
  const fen = c.game.nodes[c.game.currentId].fen
  const turn = rulesFor(c.game).turn(fen)
  const checkers = gameKind(c.game) === 'checkers' ? pieceCounts(fen, side) : null
  const inPlay = c.mode === 'play' && c.play.status !== 'idle'
  const inMatch =
    c.mode === 'match' && (c.match.status === 'running' || c.match.status === 'paused')
  const thinking = inMatch && c.match.status === 'running'
  const running = thinking || (inPlay && c.play.status === 'running')
  const taken = checkers ? { pieces: [], lead: 0 } : captures(fen, side)
  // Nobody is to move once the game has ended here (a mate, or no pieces left to move).
  const over = !inPlay && !inMatch && rulesFor(c.game).outcome(c.game) !== null
  const opponent: Side = side === 'w' ? 'b' : 'w'
  return (
    <div className={`ph-clock ${running && turn === side ? 'ph-clock-active' : ''}`}>
      <span className="flex min-w-0 items-center gap-2">
        <span className="ph-disc" data-side={side} aria-label={side === 'w' ? 'White' : 'Black'} />
        <span className="truncate">
          {c.game.headers[side === 'w' ? 'White' : 'Black'] ||
            capitalize(side === 'w' ? 'white' : 'black')}
        </span>
        {taken.pieces.length ? (
          <span
            className="ph-captured"
            data-side={opponent}
            aria-label={`Captured: ${taken.pieces.flat().join(' ')}`}
          >
            {taken.pieces.map((same) => (
              <span key={same[0]}>
                {same.map((type, i) => (
                  <img
                    key={i}
                    src={pieceImage(pieceStyle, opponent, type)}
                    alt=""
                    draggable={false}
                  />
                ))}
              </span>
            ))}
          </span>
        ) : null}
        {taken.lead > 0 ? (
          <span className="text-xs tabular-nums text-muted-foreground">+{taken.lead}</span>
        ) : null}
        {checkers ? (
          <span className="text-xs tabular-nums text-muted-foreground">
            {checkers.pieces} {checkers.pieces === 1 ? 'piece' : 'pieces'}
            {checkers.kings ? `, ${checkers.kings} ${checkers.kings === 1 ? 'king' : 'kings'}` : ''}
            {checkers.lead > 0 ? ` (+${checkers.lead})` : ''}
          </span>
        ) : null}
      </span>
      <span className={inPlay ? 'ph-time' : thinking ? 'ph-turn ph-shimmer' : 'ph-turn'}>
        {inPlay
          ? c.play.settings.minutes
            ? clockText(side === 'w' ? c.play.whiteMs : c.play.blackMs)
            : '∞'
          : turn !== side || over
            ? ''
            : inMatch
              ? thinking
                ? 'Thinking…'
                : 'Paused'
              : side === 'w'
                ? 'White to move'
                : 'Black to move'}
      </span>
    </div>
  )
}
export function Navigation({ c }: { c: PlyhouseController }): React.JSX.Element {
  const node = c.game.nodes[c.game.currentId]
  const active =
    c.play.status === 'running' ||
    c.play.status === 'paused' ||
    (c.mode === 'match' && c.match.status !== 'idle' && c.match.status !== 'ended')
  return (
    <div className="ph-nav">
      {!active && (
        <>
          <IconButton
            label="First move"
            disabled={!node.parentId}
            onClick={() => c.navigate('first')}
          >
            <ChevronFirst size={18} />
          </IconButton>
          <IconButton
            label="Previous move"
            disabled={!node.parentId}
            onClick={() => c.navigate('previous')}
          >
            <ChevronLeft size={18} />
          </IconButton>
          <IconButton
            label="Next move"
            disabled={!node.children.length}
            onClick={() => c.navigate('next')}
          >
            <ChevronRight size={18} />
          </IconButton>
          <IconButton
            label="Last move"
            disabled={!node.children.length}
            onClick={() => c.navigate('last')}
          >
            <ChevronLast size={18} />
          </IconButton>
          <span className="mx-1 h-4 border-l border-border" />
        </>
      )}
      <Button variant="ghost" size="sm" onClick={c.flip} title="Flip board (F)">
        <ArrowLeftRight size={15} /> Flip board
      </Button>
      {/* Arrows can only be drawn on the chess board. */}
      {gameKind(c.game) === 'chess' && node.arrows.length ? (
        <IconButton label="Clear arrows" onClick={() => c.updateArrows([])}>
          <Trash2 size={14} />
        </IconButton>
      ) : null}
    </div>
  )
}
/** The search-depth slider's last step, past depth 30: no depth limit. */
const UNLIMITED_STEP = 31
function SettingRow({
  label,
  htmlFor,
  value,
  children
}: {
  label: string
  htmlFor?: string
  value?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="ph-setting">
      <div className="flex items-center justify-between">
        <Label htmlFor={htmlFor} className="text-xs font-normal text-muted-foreground">
          {label}
        </Label>
        {value !== undefined ? <span className="text-xs tabular-nums">{value}</span> : null}
      </div>
      {children}
    </div>
  )
}

function AnalysisSettings({
  c,
  onManageEngines
}: {
  c: PlyhouseController
  onManageEngines: () => void
}): React.JSX.Element {
  const kind = gameKind(c.game)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Analysis settings"
          title="Analysis settings"
        >
          <Settings2 size={15} />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="flex flex-col gap-3">
        <SettingRow label="Engine">
          <div className="flex items-center gap-2">
            <Select
              value={engineIdFor(kind, c.preferences) || undefined}
              onValueChange={(engineId) =>
                c.setPreferences(
                  kind === 'checkers' ? { checkersEngineId: engineId } : { engineId }
                )
              }
            >
              <SelectTrigger size="sm" className="flex-1" aria-label="Analysis engine">
                <SelectValue placeholder="Select engine" />
              </SelectTrigger>
              <SelectContent>
                {c.engines
                  .filter((engine) => enginePlays(engine, kind))
                  .map((engine) => (
                    <SelectItem key={engine.id} value={engine.id}>
                      {engine.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" onClick={onManageEngines}>
              Manage
            </Button>
          </div>
        </SettingRow>
        {/* The last step is unlimited (stored as depth 0): analysis runs until you leave the position. */}
        <SettingRow
          label="Search depth"
          value={c.preferences.depth === 0 ? 'Unlimited' : c.preferences.depth}
        >
          <Slider
            aria-label="Search depth"
            aria-valuetext={c.preferences.depth === 0 ? 'Unlimited' : String(c.preferences.depth)}
            value={[c.preferences.depth === 0 ? UNLIMITED_STEP : c.preferences.depth]}
            min={1}
            max={UNLIMITED_STEP}
            step={1}
            onValueChange={(values) =>
              c.setPreferences({ depth: values[0] === UNLIMITED_STEP ? 0 : values[0] })
            }
          />
        </SettingRow>
        {/* Regicide reports one line per search. */}
        {kind === 'chess' ? (
          <SettingRow label="Engine lines" value={c.preferences.multiPV}>
            <Slider
              aria-label="Engine lines"
              value={[c.preferences.multiPV]}
              min={1}
              max={5}
              step={1}
              onValueChange={(values) => c.setPreferences({ multiPV: values[0] })}
            />
          </SettingRow>
        ) : null}
        <div className="flex items-center justify-between">
          <Label htmlFor="best-arrows" className="text-xs font-normal text-muted-foreground">
            Best-move arrow
          </Label>
          <Switch
            id="best-arrows"
            checked={c.preferences.showArrows}
            onCheckedChange={(showArrows) => c.setPreferences({ showArrows })}
          />
        </div>
        <div className="h-px bg-border" />
        <SettingRow label="Review depth" value={c.preferences.reviewDepth}>
          <Slider
            aria-label="Review depth"
            value={[c.preferences.reviewDepth]}
            min={1}
            max={30}
            step={1}
            disabled={c.reviewRunning}
            onValueChange={(values) => c.setPreferences({ reviewDepth: values[0] })}
          />
        </SettingRow>
        {/* Checkers grading does not depend on a rating (see shared/checkers-review.ts). */}
        {kind === 'chess' ? (
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="review-rating" className="text-xs font-normal text-muted-foreground">
              Rating for review, when the game has none
            </Label>
            <Input
              id="review-rating"
              className="h-7 w-20"
              type="number"
              min={400}
              max={2800}
              defaultValue={c.preferences.rating}
              onBlur={(event) => {
                const input = event.currentTarget
                const rating = input.valueAsNumber
                if (!Number.isInteger(rating) || rating < 400 || rating > 2800)
                  input.value = String(c.preferences.rating)
                else if (rating !== c.preferences.rating) c.setPreferences({ rating })
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
            />
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

// Each PV arrives separately. Convert only the line whose engine update changed.
const EngineVariation = memo(function EngineVariation({
  game,
  line,
  playMove
}: {
  game: PlyhouseController['game']
  line: EngineLine
  playMove: PlyhouseController['playMoveById']
}): React.JSX.Element {
  const fen = game.nodes[game.currentId].fen
  const sans = rulesFor(game).lineLabels(fen, line.pv.slice(0, 12))
  const labels = numberedLine(game, game.currentId, sans)
  return (
    <div className="ph-pv" title={labels.join(' ')}>
      <span data-side={line.cp >= 0 ? 'w' : 'b'}>{formatEvaluation(line, gameKind(game))}</span>
      <span className="ph-line-moves">
        {labels.map((label, index) => (
          <button
            type="button"
            key={index}
            aria-label={`Play line ${line.multipv} through ${sans[index]}`}
            onClick={() => {
              for (const move of line.pv.slice(0, index + 1)) playMove(move)
            }}
          >
            {label}
          </button>
        ))}
      </span>
    </div>
  )
})

export function EngineSection({
  c,
  onManageEngines
}: {
  c: PlyhouseController
  onManageEngines: () => void
}): React.JSX.Element {
  const engineId = engineIdFor(gameKind(c.game), c.preferences)
  const engine = c.engines.find((engine) => engine.id === engineId)
  const fen = c.game.nodes[c.game.currentId].fen
  const available = c.desktop && !!engine && !engine.unavailable
  const lines = c.liveEnabled && available ? c.liveLines : []
  const top = lines[0]
  // A finished game has nothing to analyse: say how it ended.
  const outcome = top ? null : rulesFor(c.game).outcome(c.game)
  // Lines a running search will report: the chosen number in chess (fewer when there are fewer
  // legal moves), one in checkers.
  const kind = gameKind(c.game)
  const pending = useMemo(
    () =>
      available && c.liveEnabled && c.liveLoading && !outcome
        ? Math.min(
            kind === 'chess' ? c.preferences.multiPV : 1,
            rulesFor(kind).legalMoves(fen).length
          )
        : 0,
    [available, c.liveEnabled, c.liveLoading, outcome, kind, c.preferences.multiPV, fen]
  )
  const status = !c.desktop
    ? 'Desktop app only'
    : engine?.unavailable
      ? 'Unavailable'
      : outcome
        ? outcome.reason
        : !c.liveEnabled
          ? 'Analysis off'
          : top
            ? `depth ${top.depth}`
            : c.liveLoading
              ? 'Analyzing…'
              : ''
  return (
    <section className="ph-engine" aria-label="Engine analysis">
      <div className="ph-engine-head">
        <span className="ph-engine-eval" aria-label="Evaluation">
          {top ? formatEvaluation(top, kind) : (outcome?.result ?? '–')}
        </span>
        <div className="ph-engine-meta">
          <span className="truncate font-medium text-foreground">
            {engine?.name ?? 'No engine selected'}
          </span>
          <span className={status === 'Analyzing…' ? 'ph-shimmer' : undefined}>{status}</span>
        </div>
        <Label htmlFor="live-analysis" className="text-xs">
          Live
        </Label>
        <Switch
          id="live-analysis"
          aria-label="Live analysis"
          checked={available && c.liveEnabled}
          onCheckedChange={c.setLiveEnabled}
          disabled={!available}
        />
        <AnalysisSettings c={c} onManageEngines={onManageEngines} />
      </div>
      {lines.length || pending ? (
        <div className="ph-engine-lines">
          {lines.map((line) => (
            <EngineVariation
              key={line.multipv}
              game={c.game}
              line={line}
              playMove={c.playMoveById}
            />
          ))}
          {/* Rows the search has not filled yet keep their place, so the panel and the moves
              below it do not jump on every move while the engine starts again. */}
          {Array.from({ length: Math.max(0, pending - lines.length) }, (_, i) => (
            <div className="ph-pv" key={`pending-${i}`} aria-hidden="true">
              <span>…</span>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  )
}

export function MoveCard({ c }: { c: PlyhouseController }): React.JSX.Element {
  const [confirmPromote, setConfirmPromote] = useState(false)
  useEffect(() => {
    if (!confirmPromote) return
    const timer = setTimeout(() => setConfirmPromote(false), 4000)
    return () => clearTimeout(timer)
  }, [confirmPromote])
  const node = c.game.nodes[c.game.currentId]
  const parent = node.parentId ? c.game.nodes[node.parentId] : undefined
  const review = c.reviewMoves.find((move) => move.nodeId === node.id)
  const isBranch = pathTo(c.game).some(
    (step) => c.game.nodes[step.parentId!].children[0] !== step.id
  )
  const provisional = review && provisionalText(c.game, review)
  const showBest = review && couldBeBetter(c.game, review)
  // The best move is named on its own; the line shows how it continues.
  const bestLine =
    showBest && parent
      ? numberedLine(
          c.game,
          parent.id,
          rulesFor(c.game).lineLabels(parent.fen, review.before.pv.slice(0, 6))
        ).slice(1)
      : []
  return (
    <section className="ph-card" aria-label="Selected move">
      <div className="ph-card-head">
        {review ? (
          <span className="ph-pill" data-c={review.classification}>
            <QualityMark quality={review.classification} />
            {capitalize(review.classification)}
          </span>
        ) : null}
        <span className="ph-card-move truncate">
          {parent ? numberedMove(c.game, node.id) : 'Start position'}
        </span>
        <span className="flex-1" />
        {review ? (
          <span className="ph-card-eval">
            {formatEvaluation(review.before, gameKind(c.game))} →{' '}
            {formatEvaluation(review.after, gameKind(c.game))}
          </span>
        ) : null}
      </div>
      {showBest && parent ? (
        <p className="ph-card-best">
          Best was{' '}
          <button
            type="button"
            className="font-medium text-foreground hover:underline"
            title="Play the best move"
            onClick={() => {
              c.navigate(parent.id)
              c.playMoveById(review.bestMove)
            }}
          >
            {rulesFor(c.game).lineLabels(parent.fen, [review.bestMove])[0]}
          </button>
          {bestLine.length ? <span className="truncate">{bestLine.join(' ')}</span> : null}
        </p>
      ) : null}
      {provisional ? (
        <p role="status" className="text-xs text-muted-foreground">
          {provisional}
        </p>
      ) : null}
      <Textarea
        aria-label="Note on this move"
        className="ph-note"
        value={node.comment}
        placeholder={parent ? 'Add a note to this move' : 'Add a note to the start position'}
        maxLength={MAX_COMMENT_LENGTH}
        onChange={(event) => c.updateComment(event.target.value)}
        rows={1}
      />
      {isBranch ? (
        <Button
          size="sm"
          variant={confirmPromote ? 'destructive' : 'outline'}
          className="self-start"
          onClick={() => {
            // The review grades the main line; promoting a variation replaces it.
            if (c.game.review && !confirmPromote) setConfirmPromote(true)
            else {
              setConfirmPromote(false)
              c.promoteBranch()
            }
          }}
        >
          {confirmPromote
            ? 'Promote and discard the game review'
            : 'Promote variation to main line'}
        </Button>
      ) : null}
    </section>
  )
}

type HistoryProps = Pick<PlyhouseController, 'game' | 'navigate'> & { disabled: boolean }

function Variation({
  game,
  navigate,
  disabled,
  id,
  depth = 0
}: HistoryProps & {
  id: string
  depth?: number
}): React.JSX.Element {
  const nodes: GameNode[] = []
  let node = game.nodes[id]
  while (node) {
    nodes.push(node)
    if (!node.children.length) break
    node = game.nodes[node.children[0]]
  }
  const nested = new Set(
    depth < 12 ? nodes.filter((node) => node.children.length > 1).map((node) => node.id) : []
  )
  const labels = variationLabels(
    game,
    nodes.map((node) => node.id),
    nested
  )
  return (
    <span>
      {nodes.map((node, i) => (
        <Fragment key={node.id}>
          <Button
            variant="ghost"
            size="sm"
            className={`h-6 px-1 font-mono text-xs ${game.currentId === node.id ? 'bg-accent' : ''}`}
            disabled={disabled}
            aria-current={game.currentId === node.id ? 'true' : undefined}
            onClick={() => navigate(node.id)}
          >
            {labels[i]}
          </Button>
          {depth < 12
            ? node.children.slice(1).map((child) => (
                <span key={child} className="ph-variation">
                  <Variation
                    game={game}
                    navigate={navigate}
                    disabled={disabled}
                    id={child}
                    depth={depth + 1}
                  />
                </span>
              ))
            : null}
        </Fragment>
      ))}
    </span>
  )
}
export function MoveHistory({ c }: { c: PlyhouseController }): React.JSX.Element {
  const disabled =
    c.transitioning ||
    c.play.status === 'running' ||
    c.play.status === 'paused' ||
    c.match.status === 'running' ||
    c.match.status === 'paused' ||
    c.match.status === 'between'
  return (
    <MoveList game={c.game} navigate={c.navigate} disabled={disabled} reviewMoves={c.reviewMoves} />
  )
}

// Clocks, live evaluations and engine progress update the controller many times per second.
// Pass only the values used here so those updates can skip the entire move tree.
const MoveList = memo(function MoveList({
  game,
  navigate,
  disabled,
  reviewMoves
}: HistoryProps & Pick<PlyhouseController, 'reviewMoves'>): React.JSX.Element {
  const line = useMemo(() => mainline(game), [game])
  const reviews = useMemo(
    () => new Map(reviewMoves.map((move) => [move.nodeId, move.classification])),
    [reviewMoves]
  )
  const first = rulesFor(game).firstSide
  // Columns follow the game: White then Black in chess, Black then White in checkers.
  const rows: { number: number; first?: GameNode; second?: GameNode; branches: string[] }[] = []
  for (const node of line) {
    const parent = game.nodes[node.parentId!]
    const { number, side } = moveNumberOf(game, node.id)
    let row = rows.at(-1)
    if (side === first || !row) {
      row = { number, branches: [] }
      rows.push(row)
    }
    if (side === first) row.first = node
    else row.second = node
    row.branches.push(...parent.children.slice(1))
  }
  const sideName = (side: Side): string => (side === 'w' ? 'White' : 'Black')
  const second: Side = first === 'w' ? 'b' : 'w'
  // Keep the current move in view as it changes: keys, the board, a game in progress, a study
  // opened at its last move.
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    listRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [game.currentId, game.id])
  return (
    <div className="ph-moves" aria-label="Moves" ref={listRef}>
      {rows.length ? (
        <>
          <span />
          <span className="ph-moves-side">{sideName(first)}</span>
          <span className="ph-moves-side">{sideName(second)}</span>
        </>
      ) : null}
      {rows.length ? (
        rows.map((row) => (
          <Fragment key={row.number}>
            <span data-num>{row.number}.</span>
            {[row.first, row.second].map((node, i) => {
              if (!node) return <span key={i} />
              const quality = reviews.get(node.id)
              return (
                <button
                  type="button"
                  disabled={disabled}
                  className={`ph-move ${node.id === game.currentId ? 'ph-move-current' : ''}`}
                  aria-label={`Go to ${row.number} ${sideName(i ? second : first).toLowerCase()} ${node.san}${quality ? `, ${quality}` : ''}`}
                  aria-current={node.id === game.currentId ? 'true' : undefined}
                  key={node.id}
                  onClick={() => navigate(node.id)}
                >
                  <span>{node.san}</span>
                  {quality && KEY_MOVES.has(quality) ? (
                    <span
                      role="img"
                      aria-label={capitalize(quality)}
                      title={capitalize(quality)}
                      className="ph-quality"
                      data-c={quality}
                    >
                      <QualityMark quality={quality} />
                    </span>
                  ) : null}
                </button>
              )
            })}
            {row.branches.map((id) => (
              <div key={id} className="ph-variation">
                <Variation game={game} navigate={navigate} disabled={disabled} id={id} />
              </div>
            ))}
          </Fragment>
        ))
      ) : (
        <p className="col-span-3 py-6 text-xs text-muted-foreground">Moves will appear here.</p>
      )}
    </div>
  )
})
