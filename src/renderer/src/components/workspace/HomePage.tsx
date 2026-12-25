import * as React from 'react'
import { ChessBoard } from '@/components/chess/ChessBoard'
import { CheckersBoard } from '@/components/checkers/CheckersBoard'
import { Button } from '@/components/ui/button'
import { SegmentedThumb } from '@/components/ui/segmented'
import { segmentedProps } from '@/lib/segmented'
import { BoardThumbnail } from './BoardThumbnail'
import { PlyhouseMark } from './PlyhouseMark'
import { importPgn, mainline } from '../../../../shared/game'
import { GAMES, gameKind, numberedMove } from '../../../../shared/games'
import type { GameDocument, GameKind, LibraryEntry } from '../../../../shared/types'
import {
  ArrowRight,
  ChessKnight,
  FolderOpen,
  Grid2x2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Swords
} from 'lucide-react'

export interface HomePageProps {
  /** Each game's engine for new games and matches, or null when none can run. */
  engineNames: Record<GameKind, string | null>
  library: LibraryEntry[]
  /** The open study; replayed when it belongs to the selected game. */
  featured: GameDocument
  onPlay: (kind: GameKind) => void
  /** Opens the analyze dialog for a game: your saved games of that kind, or paste a file. */
  onImport: (kind: GameKind) => void
  onSetup: (kind: GameKind) => void
  onMatch: (kind: GameKind) => void
  onNewBoard: (kind: GameKind) => void
  onLibrary: () => void
  onResume: (id: string) => void
  onOpenFeatured: () => void
  /** Opens pasted or bundled game text (PGN, PDN or FEN). */
  onAnalyzeText: (text: string) => void
  themeControl?: React.ReactNode
  onHome: () => void
}

const surface = 'bg-card border-border dark:bg-[#0a0a0a] dark:border-[#262626]'
const STEP_MS = 1400
const END_PAUSE_MS = 4000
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

const fmtDate = (s: string): string => {
  const d = new Date(s)
  return Number.isNaN(d.getTime())
    ? s
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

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

export function TitleBar({ mac }: { mac: boolean }): React.JSX.Element | null {
  if (!mac) return null
  return (
    <div
      className="relative flex h-9 shrink-0 select-none items-center bg-background pl-[96px] dark:bg-black"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <span className="absolute left-1/2 -translate-x-1/2 text-xs font-medium tracking-wide text-muted-foreground">
        Plyhouse
      </span>
    </div>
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

function GameReplay({
  game,
  label,
  actionLabel,
  onOpen,
  onNewBoard
}: {
  game: GameDocument
  label: string
  actionLabel: string
  onOpen: () => void
  onNewBoard: () => void
}): React.JSX.Element {
  const moves = React.useMemo(() => mainline(game), [game])
  const [ply, setPly] = React.useState(0)
  const [playing, setPlaying] = React.useState(
    () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )

  React.useEffect(() => {
    if (!playing || !moves.length) return
    const atEnd = ply >= moves.length
    const timer = setTimeout(() => setPly(atEnd ? 0 : ply + 1), atEnd ? END_PAUSE_MS : STEP_MS)
    return () => clearTimeout(timer)
  }, [playing, ply, moves.length])

  const node = ply > 0 ? moves[ply - 1] : undefined
  const white = game.headers.White || 'White'
  const black = game.headers.Black || 'Black'
  const result = game.headers.Result && game.headers.Result !== '*' ? game.headers.Result : null

  return (
    <section
      aria-labelledby="replay-heading"
      className={`flex flex-col gap-3 rounded-xl border p-4 ${surface}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-primary-ink">{label}</p>
          <h2 id="replay-heading" className="truncate text-sm font-medium">
            {game.title}
          </h2>
          <p className="truncate text-xs text-muted-foreground dark:text-[#a1a1a1]">
            {white} vs {black}
            {result ? `, ${result}` : ''}
          </p>
        </div>
        <Button size="sm" onClick={onOpen} className="shrink-0 gap-1">
          {actionLabel}
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Button>
      </div>

      <StaticBoard game={game} nodeId={node?.id} />

      <div className="flex items-center gap-2">
        {moves.length ? (
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setPlaying((v) => !v)}
              aria-label={playing ? 'Pause replay' : 'Play replay'}
            >
              {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setPly(0)}
              aria-label="Restart replay"
            >
              <RotateCcw className="size-4" />
            </Button>
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-500"
                style={{ width: `${(ply / moves.length) * 100}%` }}
              />
            </div>
            <span className="w-24 truncate text-right font-mono text-xs tabular-nums text-muted-foreground dark:text-[#a1a1a1]">
              {node ? numberedMove(game, node.id) : 'Start'}
            </span>
          </>
        ) : (
          <span className="flex-1 text-xs text-muted-foreground">No moves yet</span>
        )}
        <Button variant="ghost" size="sm" onClick={onNewBoard} className="gap-1">
          <Plus className="size-3.5" aria-hidden="true" />
          New board
        </Button>
      </div>
    </section>
  )
}

function EmptyBoardCard({
  kind,
  onNewBoard
}: {
  kind: GameKind
  onNewBoard: () => void
}): React.JSX.Element {
  const game = React.useMemo(() => GAMES[kind].createGame(), [kind])
  return (
    <section className={`flex flex-col gap-3 rounded-xl border p-4 ${surface}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-primary-ink">{GAMES[kind].name}</p>
          <h2 className="truncate text-sm font-medium">No studies yet</h2>
          <p className="text-xs text-muted-foreground dark:text-[#a1a1a1]">
            Start from the opening position or import a {GAMES[kind].fileFormat}.
          </p>
        </div>
        <Button size="sm" onClick={onNewBoard} className="shrink-0 gap-1">
          New board
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
      <StaticBoard game={game} />
    </section>
  )
}

export default function HomePage(p: HomePageProps): React.JSX.Element {
  const [kind, setKind] = React.useState<GameKind>(() => gameKind(p.featured))
  const { onAnalyzeText } = p

  // Paste a PGN, PDN or FEN anywhere on Home to open it.
  React.useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      const target = event.target as HTMLElement | null
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA'].includes(target.tagName)))
        return
      const text = event.clipboardData?.getData('text/plain')?.trim()
      if (!text) return
      event.preventDefault()
      onAnalyzeText(text)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [onAnalyzeText])

  const rules = GAMES[kind]
  const studies = p.library.filter((entry) => (entry.kind ?? 'chess') === kind)
  const featured =
    gameKind(p.featured) === kind && mainline(p.featured).length > 0 ? p.featured : undefined
  const latest = featured ? undefined : studies[0]
  const engineName = p.engineNames[kind]
  const playable = engineName !== null
  const actions = [
    {
      key: 'play',
      Icon: Play,
      title: 'Play',
      desc: playable
        ? `A game against ${engineName} or a friend at this computer.`
        : `No ${rules.name.toLowerCase()} engine is available. Build Regicide with npm run build:regicide.`,
      onClick: () => p.onPlay(kind),
      disabled: !playable,
      primary: true
    },
    {
      key: 'analyze',
      Icon: Search,
      title: 'Analyze a game',
      desc: `Open or paste a ${rules.fileFormat} and step through every move.`,
      onClick: () => p.onImport(kind)
    },
    {
      key: 'setup',
      Icon: Grid2x2,
      title: 'Set up a position',
      desc: 'Place the pieces yourself and study from there.',
      onClick: () => p.onSetup(kind)
    },
    {
      key: 'match',
      Icon: Swords,
      title: 'Engine match',
      desc: playable
        ? 'Two engines play each other while you watch.'
        : `Needs a ${rules.name.toLowerCase()} engine.`,
      onClick: () => p.onMatch(kind),
      disabled: !playable
    }
  ]
  const games: { kind: GameKind; label: string; Icon: typeof ChessKnight }[] = [
    { kind: 'chess', label: 'Chess', Icon: ChessKnight },
    { kind: 'checkers', label: 'Checkers', Icon: CheckersIcon as typeof ChessKnight }
  ]

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-background text-foreground dark:bg-black dark:text-[#ededed]">
      <header className="border-b border-border dark:border-[#262626]">
        <div className="mx-auto flex h-14 w-full max-w-[1320px] items-center justify-between px-10">
          <Button
            variant="ghost"
            onClick={p.onHome}
            className="-ml-2 gap-2 px-2 text-sm font-semibold"
            aria-label="Plyhouse home"
          >
            <PlyhouseMark className="size-5 text-primary-ink" />
            Plyhouse
          </Button>
          {p.themeControl && <div className="flex items-center">{p.themeControl}</div>}
        </div>
      </header>

      <main
        aria-label="Home"
        className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col gap-6 px-10 py-8"
      >
        <div className="flex flex-wrap items-center gap-3">
          <div
            className="ph-segmented"
            role="group"
            aria-label="Game"
            {...segmentedProps(
              games.length,
              games.findIndex((game) => game.kind === kind)
            )}
          >
            <SegmentedThumb />
            {games.map(({ kind: value, label, Icon }) => (
              <button
                key={value}
                type="button"
                aria-pressed={kind === value}
                onClick={() => setKind(value)}
              >
                <Icon className="size-4" />
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)_minmax(300px,400px)] items-start gap-6">
          <div className="flex min-w-0 flex-col gap-6">
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              {actions.map(({ key, Icon, title, desc, onClick, primary, disabled }) => (
                <button
                  key={key}
                  type="button"
                  onClick={onClick}
                  disabled={disabled}
                  className={`group flex min-h-36 flex-col gap-8 rounded-xl border p-4 text-left transition-colors disabled:cursor-default disabled:opacity-55 ${
                    primary && !disabled
                      ? 'border-transparent bg-silver text-primary-foreground hover:bg-silver-hover'
                      : `${surface} enabled:hover:bg-muted dark:enabled:hover:bg-[#171717]`
                  }`}
                >
                  <Icon
                    className={`size-5 ${primary && !disabled ? 'text-primary-foreground' : 'text-primary-ink'}`}
                    aria-hidden="true"
                  />
                  <span className="space-y-1">
                    <span className="block text-sm font-medium">{title}</span>
                    <span
                      className={`block text-xs leading-relaxed ${primary && !disabled ? 'text-primary-foreground/75' : 'text-muted-foreground dark:text-[#a1a1a1]'}`}
                    >
                      {desc}
                    </span>
                  </span>
                </button>
              ))}
            </div>

            <section aria-labelledby="library-heading" className={`rounded-xl border ${surface}`}>
              <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 dark:border-[#262626]">
                <h2 id="library-heading" className="flex items-baseline gap-2 text-sm font-medium">
                  Library
                  <span className="text-xs font-normal text-muted-foreground">
                    {studies.length} {rules.name.toLowerCase()}{' '}
                    {studies.length === 1 ? 'study' : 'studies'}
                  </span>
                </h2>
                <Button variant="ghost" size="sm" onClick={p.onLibrary} className="gap-1.5">
                  <FolderOpen className="size-4" aria-hidden="true" /> Open library
                </Button>
              </div>
              {studies.length === 0 ? (
                <div className="flex flex-col items-start gap-3 px-4 py-6">
                  <p className="text-sm text-muted-foreground dark:text-[#a1a1a1]">
                    No {rules.name.toLowerCase()} studies yet. Start a board, or paste a{' '}
                    {rules.fileFormat} anywhere on this page.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => p.onNewBoard(kind)}
                    className="gap-1.5"
                  >
                    <Plus className="size-4" aria-hidden="true" /> New {rules.name.toLowerCase()}{' '}
                    board
                  </Button>
                </div>
              ) : (
                <ul className="divide-y divide-border dark:divide-[#262626]">
                  {studies.slice(0, 7).map((g) => (
                    <li key={g.id}>
                      <button
                        type="button"
                        onClick={() => p.onResume(g.id)}
                        aria-label={`Open ${g.title}: ${g.white} vs ${g.black}, ${g.result}`}
                        className="group grid w-full grid-cols-[auto_minmax(0,1fr)_84px_64px_100px] items-center gap-4 px-4 py-2.5 text-left text-sm transition-colors hover:bg-muted dark:hover:bg-[#171717]"
                      >
                        <BoardThumbnail kind={g.kind ?? 'chess'} fen={g.fen} />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{g.title}</span>
                          <span className="block truncate text-xs text-muted-foreground dark:text-[#a1a1a1]">
                            {g.white} vs {g.black}
                          </span>
                        </span>
                        <span className="justify-self-start whitespace-nowrap rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground dark:border-[#262626] dark:bg-[#171717]">
                          {g.result === '*' ? 'No result' : g.result}
                        </span>
                        <span className="text-xs text-muted-foreground dark:text-[#a1a1a1]">
                          {Math.ceil(g.moves / 2)} {g.moves <= 2 && g.moves > 0 ? 'move' : 'moves'}
                        </span>
                        <span className="text-right text-xs text-muted-foreground dark:text-[#a1a1a1]">
                          {fmtDate(g.updatedAt)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <p className="-mt-3 text-xs text-muted-foreground">
              Paste a PGN, PDN or FEN anywhere on this page to open it.
            </p>
          </div>

          <aside>
            {featured ? (
              <GameReplay
                key={featured.id}
                game={featured}
                label="Last opened"
                actionLabel="Continue"
                onOpen={p.onOpenFeatured}
                onNewBoard={() => p.onNewBoard(kind)}
              />
            ) : latest ? (
              <section className={`flex flex-col gap-3 rounded-xl border p-4 ${surface}`}>
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-primary-ink">Last saved</p>
                    <h2 className="truncate text-sm font-medium">{latest.title}</h2>
                    <p className="truncate text-xs text-muted-foreground dark:text-[#a1a1a1]">
                      {latest.white} vs {latest.black}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => p.onResume(latest.id)}
                    className="shrink-0 gap-1"
                  >
                    Continue
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>
                <div className="flex justify-center">
                  <BoardThumbnail kind={kind} fen={latest.fen} size={336} />
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => p.onNewBoard(kind)}
                  className="gap-1 self-end"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  New board
                </Button>
              </section>
            ) : kind === 'chess' ? (
              <GameReplay
                game={classicGame()}
                label="Classic game"
                actionLabel="Analyze"
                onOpen={() => p.onAnalyzeText(CLASSIC_PGN)}
                onNewBoard={() => p.onNewBoard(kind)}
              />
            ) : (
              <EmptyBoardCard kind={kind} onNewBoard={() => p.onNewBoard(kind)} />
            )}
          </aside>
        </div>
      </main>
    </div>
  )
}
