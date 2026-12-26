import * as React from 'react'
import { ChessBoard } from '@/components/chess/ChessBoard'
import { CheckersBoard } from '@/components/checkers/CheckersBoard'
import { Button } from '@/components/ui/button'
import { SegmentedThumb } from '@/components/ui/segmented'
import { segmentedProps } from '@/lib/segmented'
import { BoardThumbnail } from './BoardThumbnail'
import { PlyhouseMark } from './PlyhouseMark'
import { importPgn, mainline, pathTo } from '../../../../shared/game'
import { GAMES, engineIdFor, enginePlays, gameKind, numberedMove } from '../../../../shared/games'
import type { GameDocument, GameKind, LibraryEntry, UpdateNotice } from '../../../../shared/types'
import type { PlaySettings, PlyhouseController } from '@/lib/controller-types'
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
const CLASSIC_PGN = `[Event "Paris Opera"]
[Date "1858.??.??"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7
8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7
14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`
let classic: GameDocument | undefined
const classicGame = (): GameDocument =>
  (classic ??= { ...importPgn(CLASSIC_PGN), title: 'The Opera Game' })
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

/** The preview is one target, not another 64 tab stops. Open the displayed position. */
function GamePreview({
  kind,
  featured,
  latest,
  c
}: {
  kind: GameKind
  featured?: GameDocument
  latest?: LibraryEntry
  c: PlyhouseController
}): React.JSX.Element {
  const classic = !latest && kind === 'chess'
  const game = classic ? classicGame() : featured
  const moves = React.useMemo(() => {
    if (!game) return []
    const line = mainline(game)
    return game.currentId === game.rootId || line.some((move) => move.id === game.currentId)
      ? line
      : pathTo(game)
  }, [game])
  // Open the Opera Game on Morphy's knight sacrifice. Saved studies keep their own cursor.
  const [ply, setPly] = React.useState(() =>
    classic ? 19 : moves.findIndex((move) => move.id === game?.currentId) + 1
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
    if (classic) void c.importText(CLASSIC_PGN, ply)
    else if (featured) {
      void c.loadStudy(featured.id)
      c.navigate(node?.id ?? featured.rootId)
    } else if (latest) void c.loadStudy(latest.id)
    else void c.newStudy(undefined, kind)
  }
  const title = game?.title ?? latest?.title ?? 'Checkers'
  const action = classic ? 'Analyze game' : latest ? 'Open study' : 'New board'
  return (
    <section className="ph-preview" aria-label="Board preview">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-xl font-semibold tracking-tight" title={title}>
            {title}
          </h2>
          <p className="truncate text-muted-foreground">
            {classic
              ? 'Paul Morphy vs Duke Karl & Count Isouard, 1858'
              : latest
                ? 'Last opened'
                : 'Starting position · Black moves first'}
          </p>
        </div>
        <Button variant="outline" onClick={open}>
          {action} <ArrowUpRight />
        </Button>
      </div>
      <div className="ph-preview-board">
        <div inert aria-hidden="true">
          {game ? (
            <StaticBoard game={game} nodeId={node?.id} />
          ) : (
            <BoardThumbnail kind={kind} fen={latest?.fen ?? GAMES[kind].startFen} size={512} />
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
        <div className="flex items-center gap-1" role="group" aria-label="Replay moves">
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
  const featured =
    gameKind(c.game) === kind ? studies.find((entry) => entry.id === c.game.id) : undefined
  const latest = featured ?? studies[0]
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
            key={latest?.id ?? kind}
            kind={kind}
            c={c}
            latest={latest}
            featured={featured ? c.game : undefined}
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
                    Play the computer<small>{engine.name} · Choose your level</small>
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
            <section aria-labelledby="recent-heading">
              <div className="flex items-center justify-between gap-2">
                <h2 id="recent-heading">Recent studies</h2>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-primary-ink"
                  onClick={() => onDialogChange('library')}
                >
                  {studies.length} {rules.name.toLowerCase()}{' '}
                  {studies.length === 1 ? 'study' : 'studies'} <ChevronRight />
                </Button>
              </div>
              {!studies.length ? (
                <p className="flex items-center gap-3 text-muted-foreground">
                  <FolderOpen className="size-5 shrink-0" />
                  Your games and studies are saved here automatically.
                </p>
              ) : (
                <ul className="ph-recents">
                  {studies.slice(0, 3).map((entry) => (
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
                            {Math.ceil(entry.moves / 2)}{' '}
                            {entry.moves > 0 && entry.moves <= 2 ? 'move' : 'moves'}
                            {entry.result !== '*' && ' · ' + entry.result}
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
