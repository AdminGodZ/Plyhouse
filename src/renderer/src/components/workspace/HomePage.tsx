import * as React from 'react'
import { ChessBoard } from '@/components/chess/ChessBoard'
import { CheckersBoard } from '@/components/checkers/CheckersBoard'
import { Button } from '@/components/ui/button'
import { SegmentedThumb } from '@/components/ui/segmented'
import { segmentedProps } from '@/lib/segmented'
import { BoardThumbnail } from './BoardThumbnail'
import { PlyhouseMark } from './PlyhouseMark'
import { mainline, pathTo } from '../../../../shared/game'
import {
  GAMES,
  engineIdFor,
  enginePlays,
  gameKind,
  hasLevels,
  numberedMove
} from '../../../../shared/games'
import type { GameDocument, GameKind, LibraryEntry, UpdateNotice } from '../../../../shared/types'
import type { PlaySettings, PlyhouseController } from '@/lib/controller-types'
import { movesText, resultText } from '@/lib/study-text'
import { formatDate } from '@/lib/utils'
import type { DialogKey } from './Dialogs'
import { AppearanceSelect, SoundButton } from './Panels'
import { UpdateMessage } from './UpdateMessage'
import {
  ArrowUpRight,
  Bot,
  ChessKnight,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Grid2x2,
  Info,
  Library,
  Palette,
  Pause,
  Play,
  Plus,
  ScanSearch,
  Swords,
  UsersRound
} from 'lucide-react'

interface HomePageProps {
  c: PlyhouseController
  kind: GameKind
  onKindChange: (kind: GameKind) => void
  onPlay: (opponent: PlaySettings['opponent']) => void
  onDialogChange: (key: DialogKey) => void
  onAbout: () => void
  update: UpdateNotice | null
  onUpdateClose: () => void
  /** Shown below the header, such as a screenshot being read. */
  message: React.ReactNode
}

const STEP_MS = 1400
/** How many recent studies fit here. The library has the others. */
const RECENT = 3
const noop = (): void => {}

function CheckersIcon({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className={className}
      aria-hidden="true"
    >
      <ellipse cx="12" cy="9" rx="8" ry="3.5" />
      <path d="M4 9v4c0 1.9 3.6 3.5 8 3.5s8-1.6 8-3.5V9" />
    </svg>
  )
}

function StaticBoard({ game, nodeId }: { game: GameDocument; nodeId?: string }): React.JSX.Element {
  const node = nodeId ? game.nodes[nodeId] : game.nodes[game.rootId]
  const parent = node.parentId ? game.nodes[node.parentId] : undefined
  return gameKind(game) === 'checkers' ? (
    <CheckersBoard
      fen={node.fen}
      previousFen={parent?.fen}
      lastMove={node.uci || undefined}
      orientation="w"
      disabled
      showNumbers={false}
      onMove={noop}
    />
  ) : (
    <ChessBoard
      fen={node.fen}
      orientation="w"
      lastMove={node.uci}
      arrows={[]}
      disabled
      onMove={noop}
      onArrowsChange={noop}
    />
  )
}

const newestOf = (library: LibraryEntry[], kind: GameKind): LibraryEntry | undefined =>
  library.find((entry) => (entry.kind ?? 'chess') === kind)

/**
 * The study each game shows here. The one that is open is at hand, and the other game's is read
 * ahead, so that switching between the games shows both with all their parts.
 */
function useLatestStudies(
  c: PlyhouseController
): Record<GameKind, { entry?: LibraryEntry; game?: GameDocument; reading: boolean }> {
  const { game: open, library, readStudy } = c
  const [read, setRead] = React.useState<Record<string, GameDocument | null>>({})
  const latest = (kind: GameKind): LibraryEntry | undefined =>
    (gameKind(open) === kind && library.find((entry) => entry.id === open.id)) ||
    newestOf(library, kind)
  const entries = { chess: latest('chess'), checkers: latest('checkers') }
  const closed = Object.values(entries).find(
    (entry) => entry && entry.id !== open.id && read[entry.id] === undefined
  )?.id
  React.useEffect(() => {
    if (!closed) return
    let stale = false
    const keep = (game: GameDocument | null): void => {
      if (!stale) setRead((known) => ({ ...known, [closed]: game }))
    }
    readStudy(closed).then(keep, () => keep(null))
    return () => {
      stale = true
    }
  }, [closed, readStudy])
  const study = (
    entry?: LibraryEntry
  ): { entry?: LibraryEntry; game?: GameDocument; reading: boolean } => {
    const game = entry && (entry.id === open.id ? open : read[entry.id])
    return { entry, game: game ?? undefined, reading: !!entry && game === undefined }
  }
  return { chess: study(entries.chess), checkers: study(entries.checkers) }
}

/** The preview is one target, not another 64 tab stops. Open the displayed position. */
function GamePreview({
  kind,
  game,
  latest,
  reading,
  replayRoom,
  c
}: {
  kind: GameKind
  game?: GameDocument
  latest?: LibraryEntry
  /** The study is on its way, so its pieces are not shown yet. */
  reading: boolean
  /** Keeps the place of the replay for a game without moves, so that nothing moves between games. */
  replayRoom: boolean
  c: PlyhouseController
}): React.JSX.Element {
  const rules = GAMES[kind]
  const moves = React.useMemo(() => {
    if (!game) return []
    const line = mainline(game)
    return game.currentId === game.rootId || line.some((move) => move.id === game.currentId)
      ? line
      : pathTo(game)
  }, [game])
  const [ply, setPly] = React.useState(
    () => moves.findIndex((move) => move.id === game?.currentId) + 1
  )
  const [playing, setPlaying] = React.useState(false)
  const node = moves[ply - 1]
  const seek = (value: number): void => {
    setPlaying(false)
    setPly(value)
  }
  React.useEffect(() => {
    if (!playing || ply >= moves.length) return
    const timer = setTimeout(() => {
      setPly(ply + 1)
      if (ply + 1 === moves.length) setPlaying(false)
    }, STEP_MS)
    return () => clearTimeout(timer)
  }, [playing, ply, moves.length])

  const open = (): void => {
    if (game)
      void c.loadStudy(game.id).then(() => {
        c.navigate(node?.id ?? game.rootId)
      })
    else if (latest) void c.loadStudy(latest.id)
    else void c.newStudy(undefined, kind)
  }
  const start = React.useMemo(() => rules.createGame(), [rules])
  const shown = game ?? (latest ? undefined : start)
  const title = game?.title ?? latest?.title ?? rules.name
  const action = latest ? 'Open study' : 'New board'
  return (
    <section className="ph-preview" aria-label="Board preview">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-xl font-semibold tracking-tight" title={title}>
            {title}
          </h2>
          <p className="truncate text-muted-foreground">
            {latest
              ? 'Last opened'
              : `Starting position · ${rules.firstSide === 'w' ? 'White' : 'Black'} moves first`}
          </p>
        </div>
        {latest && (
          <Button variant="outline" onClick={open}>
            {action} <ArrowUpRight />
          </Button>
        )}
      </div>
      <div className="ph-preview-board">
        <div inert aria-hidden="true">
          {shown ? (
            <StaticBoard game={shown} nodeId={node?.id} />
          ) : (
            <BoardThumbnail kind={kind} fen={reading ? undefined : latest?.fen} />
          )}
        </div>
        <button
          type="button"
          className="absolute inset-0 rounded-sm"
          aria-label={action + ' at this position'}
          onClick={open}
        />
      </div>
      {game && moves.length > 0 ? (
        <div className="ph-replay" role="group" aria-label="Replay moves">
          <Button
            size="icon"
            variant="ghost"
            disabled={ply === 0}
            aria-label="Previous move"
            onClick={() => seek(ply - 1)}
          >
            <ChevronLeft />
          </Button>
          <Button
            size="icon"
            variant="secondary"
            aria-label={playing ? 'Pause replay' : 'Play replay'}
            onClick={() => {
              if (ply >= moves.length) setPly(0)
              setPlaying(!playing)
            }}
          >
            {playing ? <Pause /> : <Play fill="currentColor" />}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            disabled={ply === moves.length}
            aria-label="Next move"
            onClick={() => seek(ply + 1)}
          >
            <ChevronRight />
          </Button>
          <input
            className="mx-3 min-w-0 flex-1 cursor-pointer accent-primary"
            type="range"
            min={0}
            max={moves.length}
            value={ply}
            aria-label="Replay position"
            aria-valuetext={node ? numberedMove(game, node.id) : 'Start'}
            onChange={(e) => seek(Number(e.target.value))}
          />
          <span className="w-24 truncate text-right font-mono text-sm">
            {node ? numberedMove(game, node.id) : 'Start'}
          </span>
        </div>
      ) : replayRoom ? (
        <div className="ph-replay" />
      ) : null}
    </section>
  )
}

export default function HomePage({
  c,
  kind,
  onKindChange,
  onDialogChange,
  onPlay,
  onAbout,
  update,
  onUpdateClose,
  message
}: HomePageProps): React.JSX.Element {
  const { importText, library } = c
  React.useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      if (document.querySelector('[role=dialog], [data-slot=select-content]')) return
      const target = event.target as HTMLElement | null
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA'].includes(target.tagName)))
        return
      const text = event.clipboardData?.getData('text/plain')?.trim()
      if (!text) return
      event.preventDefault()
      void importText(text)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [importText])
  const rules = GAMES[kind]
  const studies = React.useMemo(
    () => library.filter((entry) => (entry.kind ?? 'chess') === kind),
    [kind, library]
  )
  const latest = useLatestStudies(c)
  const { entry, game, reading } = latest[kind]
  // Both games get the room that the longer list needs, so that nothing moves between them.
  const rows = Math.min(RECENT, Math.max(studies.length, library.length - studies.length))
  const engines = c.engines.filter((engine) => enginePlays(engine, kind) && !engine.unavailable)
  const engine = engines.find((e) => e.id === engineIdFor(kind, c.preferences)) ?? engines[0]

  return (
    <div className="flex h-full flex-col">
      <header className="ph-modebar">
        <div className="ph-brand">
          <PlyhouseMark className="size-7 text-primary-ink" />
          Plyhouse
        </div>
        <div
          className="ph-segmented ph-game-picker"
          role="group"
          aria-label="Game"
          {...segmentedProps(2, kind === 'chess' ? 0 : 1)}
        >
          <SegmentedThumb />
          <button
            type="button"
            aria-pressed={kind === 'chess'}
            onClick={() => onKindChange('chess')}
          >
            <ChessKnight className="size-4" /> Chess
          </button>
          <button
            type="button"
            aria-pressed={kind === 'checkers'}
            onClick={() => onKindChange('checkers')}
          >
            <CheckersIcon className="size-5" /> Checkers
          </button>
        </div>
        <div className="ph-tool-row">
          <Button variant="ghost" onClick={() => onDialogChange('library')}>
            <Library /> Library
          </Button>
          <Button
            variant="ghost"
            aria-label="Customize"
            title="Customize"
            onClick={() => onDialogChange('appearance')}
          >
            <Palette /> <span className="max-[1120px]:hidden">Customize</span>
          </Button>
          <SoundButton c={c} />
          <AppearanceSelect c={c} />
          <Button
            variant="ghost"
            size="icon"
            aria-label="About Plyhouse"
            title="About Plyhouse"
            onClick={onAbout}
          >
            <Info />
          </Button>
        </div>
      </header>
      {update && <UpdateMessage key={update.version} notice={update} onClose={onUpdateClose} />}
      {message}
      <main className="ph-home" aria-label="Home">
        <div className="ph-home-layout">
          <GamePreview
            key={`${entry?.id ?? kind} ${!!game}`}
            kind={kind}
            c={c}
            latest={entry}
            game={game}
            reading={reading}
            replayRoom={Object.values(latest).some(({ entry }) => !!entry?.moves)}
          />
          <div className="ph-start">
            <section aria-labelledby="play-heading">
              <h1 id="play-heading">Play {rules.name.toLowerCase()}</h1>
              {engine && (
                <button
                  className="ph-opponent"
                  data-primary
                  type="button"
                  onClick={() => onPlay('engine')}
                >
                  <Bot />
                  <span>
                    Play the computer
                    <small>
                      {engine.name} · {hasLevels(engine) ? 'Choose your level' : 'Full strength'}
                    </small>
                  </span>
                  <ChevronRight />
                </button>
              )}
              <button
                className="ph-opponent"
                data-primary={!engine || undefined}
                type="button"
                onClick={() => onPlay('human')}
              >
                <UsersRound />
                <span>
                  Play a friend<small>Two players on this device</small>
                </span>
                <ChevronRight />
              </button>
              {!engine && (
                <p className="text-muted-foreground">
                  Computer play and engine matches are unavailable on this device.
                </p>
              )}
            </section>
            <section aria-labelledby="study-heading">
              <h2 id="study-heading">Study</h2>
              <div className="ph-study-actions">
                <button type="button" onClick={() => onDialogChange('import')}>
                  <ScanSearch />
                  Analyze a game
                  <span className="ml-auto text-xs font-normal text-muted-foreground">
                    {kind === 'chess'
                      ? 'Paste PGN, FEN or a screenshot'
                      : `Open or paste ${rules.fileFormat} or FEN`}
                  </span>
                  <ChevronRight />
                </button>
                <button type="button" onClick={() => void c.newStudy(undefined, kind)}>
                  <Plus />
                  New board
                  <ChevronRight />
                </button>
                <button type="button" onClick={() => onDialogChange('position')}>
                  <Grid2x2 />
                  Set up a position
                  <ChevronRight />
                </button>
                {engine && (
                  <button type="button" onClick={() => void c.openWorkspace('match', kind)}>
                    <Swords />
                    Engine match
                    <ChevronRight />
                  </button>
                )}
              </div>
            </section>
            <section
              className="ph-recent-section"
              aria-labelledby="recent-heading"
              style={{ '--rows': rows } as React.CSSProperties}
            >
              <div className="flex min-h-7 items-center justify-between gap-2">
                <h2 id="recent-heading">Recent studies</h2>
                {studies.length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-primary-ink"
                    onClick={() => onDialogChange('library')}
                  >
                    {studies.length} {rules.name.toLowerCase()}{' '}
                    {studies.length === 1 ? 'study' : 'studies'} <ChevronRight />
                  </Button>
                )}
              </div>
              {!studies.length ? (
                <p className="flex items-start gap-3 text-muted-foreground">
                  <FolderOpen className="size-5 shrink-0" />
                  Your games and studies are saved here automatically.
                </p>
              ) : (
                <ul className="ph-recents">
                  {studies.slice(0, RECENT).map((entry) => (
                    <li key={entry.id}>
                      <button
                        type="button"
                        onClick={() => void c.loadStudy(entry.id)}
                        className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-muted"
                      >
                        <BoardThumbnail kind={kind} fen={entry.fen} size={38} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium" title={entry.title}>
                            {entry.title}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {[movesText(entry.moves), resultText(kind, entry.result)]
                              .filter(Boolean)
                              .join(', ')}
                          </span>
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {formatDate(entry.updatedAt)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  )
}
