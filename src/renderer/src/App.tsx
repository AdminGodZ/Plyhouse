import { useState, useEffect, useMemo } from 'react'
import { usePlyhouse } from '@/hooks/use-plyhouse'
import { ChessBoard } from '@/components/chess/ChessBoard'
import { CheckersBoard } from '@/components/checkers/CheckersBoard'
import { engineIdFor, gameKind, rulesFor, type GameKind } from '../../shared/games'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from '@/components/ui/resizable'
import { Palette, X } from 'lucide-react'
import { BoardAppearanceContext } from '@/components/chess/piece-theme'
import HomePage, { TitleBar } from '@/components/workspace/HomePage'
import { AppearanceSelect } from '@/components/workspace/Panels'
import { MatchPanel, PlayPanel } from '@/components/workspace/GamePanels'
import {
  EngineSection,
  MoveCard,
  ReviewSection,
  MoveHistory,
  ClockStrip,
  EvaluationBar,
  Navigation,
  WorkspaceHeader
} from '@/components/workspace/Panels'
import { WorkspaceDialogs, type DialogKey } from '@/components/workspace/Dialogs'
import { shortcutFor } from '@/lib/shortcuts'
import { inspectedEngine, rememberInspected } from '@/lib/inspected-engines'

export default function App(): React.JSX.Element {
  const c = usePlyhouse()
  const [dialog, setDialog] = useState<DialogKey>(null)
  // Which game the play and position dialogs start; Home can ask for either.
  const [setupKind, setSetupKind] = useState<GameKind | null>(null)
  const { navigate, flip, newStudy } = c
  const mac = window.api?.platform === 'darwin'
  const theme = c.preferences.theme
  const boardAppearance = useMemo(
    () => ({ pieceStyle: c.preferences.pieceStyle, boardStyle: c.preferences.boardStyle }),
    [c.preferences.pieceStyle, c.preferences.boardStyle]
  )

  // Read each engine's options once in the background, so the settings dialog opens complete.
  const { ready, desktop, engines, inspectEngine } = c
  useEffect(() => {
    if (!ready || !desktop) return
    let cancelled = false
    const timer = setTimeout(async () => {
      for (const engine of engines) {
        if (cancelled) return
        if (engine.unavailable || inspectedEngine(engine.id)) continue
        await inspectEngine(engine.id).then(rememberInspected, () => {})
      }
    }, 1500)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [ready, desktop, engines, inspectEngine])

  useEffect(() => {
    const root = document.documentElement
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = (): void => {
      root.classList.toggle('dark', theme === 'dark' || (theme === 'system' && mq.matches))
    }
    apply()
    if (theme !== 'system') return
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (document.querySelector('[role=dialog], [data-slot=select-content], [role=menu]')) return
      const action = shortcutFor(
        {
          key: e.key,
          metaKey: e.metaKey,
          ctrlKey: e.ctrlKey,
          altKey: e.altKey,
          shiftKey: e.shiftKey,
          defaultPrevented: e.defaultPrevented,
          target: e.target as HTMLElement | null
        },
        c.page
      )
      if (!action) return
      e.preventDefault()
      if (action === 'import') setDialog('import')
      else if (action === 'new') void newStudy()
      else if (action === 'flip') flip()
      else navigate(action)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, flip, newStudy, c.page])

  if (!c.ready) {
    return (
      <div className="flex h-dvh w-full items-center justify-center text-sm text-muted-foreground">
        Loading Plyhouse…
      </div>
    )
  }

  const engineName = (kind: GameKind): string | null => {
    const engine = c.engines.find((e) => e.id === engineIdFor(kind, c.preferences))
    return engine && !engine.unavailable ? engine.name : null
  }
  const engineNames = { chess: engineName('chess'), checkers: engineName('checkers') }
  const node = c.game.nodes[c.game.currentId]
  const orientation = c.preferences.orientation
  const review = c.reviewMoves.find((m) => m.nodeId === node.id || m.nodeId === c.game.currentId)
  const analyzing = c.mode === 'analyze'
  const live = c.liveLines[0]
  // No engine help while playing; in a match the bar follows the analysis engine.
  // One engine at a time drives the bar: the live engine while it runs (holding the last
  // position's evaluation until this one's search is deep enough), else the game review.
  const evalLine = analyzing
    ? c.liveEnabled
      ? c.liveEval?.line
      : review?.after
    : c.mode === 'match'
      ? c.matchEval
      : undefined
  // No engine help while playing, so the bar only shows how a game ended in analysis and matches.
  const outcome = c.mode === 'play' ? null : rulesFor(c.game).outcome(c.game)
  const finished = outcome
    ? { result: outcome.result, whiteScore: rulesFor(c.game).whiteScore(outcome.result) ?? 0.5 }
    : undefined
  const bestMove = analyzing && c.preferences.showArrows ? live?.pv?.[0] : undefined
  const turn = rulesFor(c.game).turn(node.fen)
  const isPlay = c.mode === 'play'
  const botTurn =
    isPlay &&
    c.play.status !== 'idle' &&
    c.play.settings.opponent === 'engine' &&
    turn !== c.play.settings.humanSide
  const disabled =
    c.transitioning ||
    (isPlay && (c.play.status === 'paused' || c.play.status === 'ended' || botTurn)) ||
    (c.mode === 'match' && c.match.status !== 'idle')
  const opponent = orientation === 'w' ? 'b' : 'w'

  return (
    <BoardAppearanceContext value={boardAppearance}>
      <TooltipProvider>
        <>
          <div className="ph-window" data-macos={mac}>
            <TitleBar mac={mac} />
            <div className="min-h-0 flex-1">
              {c.page === 'home' ? (
                <HomePage
                  engineNames={engineNames}
                  library={c.library}
                  featured={c.game}
                  onHome={() => void c.goHome()}
                  onPlay={(kind) => {
                    setSetupKind(kind)
                    setDialog('play')
                  }}
                  onImport={(kind) => {
                    setSetupKind(kind)
                    setDialog('import')
                  }}
                  onSetup={(kind) => {
                    setSetupKind(kind)
                    setDialog('position')
                  }}
                  onMatch={(kind) => void c.openWorkspace('match', kind)}
                  onNewBoard={(kind) => void c.newStudy(undefined, kind)}
                  onLibrary={() => setDialog('library')}
                  onResume={(id) => void c.loadStudy(id)}
                  onOpenFeatured={() => void c.loadStudy(c.game.id)}
                  onAnalyzeText={(text) => void c.importText(text)}
                  themeControl={
                    <div className="flex items-center gap-2">
                      <AppearanceSelect c={c} />
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Board & pieces"
                        title="Board & pieces"
                        onClick={() => setDialog('appearance')}
                      >
                        <Palette size={16} />
                      </Button>
                    </div>
                  }
                />
              ) : (
                <div className="ph-app">
                  <WorkspaceHeader c={c} onDialogChange={setDialog} />
                  <main className="relative min-h-0">
                    <ResizablePanelGroup orientation="horizontal" className="h-full">
                      <ResizablePanel defaultSize="64%" minSize="520px">
                        <div className="ph-stage">
                          <div
                            style={{
                              width: '100%',
                              // Without the eval bar (play mode) the board takes its 32px, so the strips match it.
                              maxWidth: isPlay
                                ? 'calc(100dvh - var(--ph-chrome-space) - 32px)'
                                : 'calc(100dvh - var(--ph-chrome-space))'
                            }}
                            className="flex flex-col gap-2"
                          >
                            <ClockStrip c={c} side={opponent} />
                            <div
                              className="ph-board-row"
                              style={{ width: '100%', display: 'flex', gap: 8 }}
                            >
                              {isPlay ? null : (
                                <div style={{ width: 24, flexShrink: 0 }}>
                                  <EvaluationBar
                                    line={evalLine}
                                    orientation={orientation}
                                    finished={finished}
                                  />
                                </div>
                              )}
                              <div
                                className="ph-board-size"
                                style={{
                                  flex: 1,
                                  width: 'min(100%, calc(100dvh - var(--ph-chrome-space)))',
                                  minWidth: 0
                                }}
                              >
                                {gameKind(c.game) === 'checkers' ? (
                                  <CheckersBoard
                                    fen={node.fen}
                                    previousFen={
                                      node.parentId ? c.game.nodes[node.parentId].fen : undefined
                                    }
                                    lastMove={node.uci}
                                    bestMove={bestMove}
                                    orientation={orientation}
                                    disabled={disabled}
                                    onMove={c.playMoveById}
                                  />
                                ) : (
                                  <ChessBoard
                                    fen={node.fen}
                                    orientation={orientation}
                                    lastMove={node.uci}
                                    arrows={node.arrows}
                                    bestMove={bestMove}
                                    classification={analyzing ? review?.classification : undefined}
                                    disabled={disabled}
                                    onMove={c.makeMove}
                                    onArrowsChange={c.updateArrows}
                                  />
                                )}
                              </div>
                            </div>
                            <ClockStrip c={c} side={orientation} />
                            <Navigation c={c} />
                          </div>
                        </div>
                      </ResizablePanel>
                      <ResizableHandle />
                      <ResizablePanel defaultSize="36%" minSize="320px">
                        <aside className="ph-side flex h-full min-h-0 flex-col">
                          {isPlay ? (
                            <div
                              className="min-h-0 shrink-0 overflow-auto"
                              style={{ maxHeight: '70%' }}
                            >
                              <PlayPanel
                                c={c}
                                onNewGame={() => setDialog('play')}
                                onReview={() => {
                                  c.stopPlay()
                                  void c.runReview()
                                }}
                              />
                            </div>
                          ) : c.mode === 'match' ? (
                            <div
                              className="min-h-0 shrink-0 overflow-auto"
                              style={{ maxHeight: '70%' }}
                            >
                              <MatchPanel c={c} />
                            </div>
                          ) : null}
                          {analyzing ? (
                            <EngineSection c={c} onManageEngines={() => setDialog('engines')} />
                          ) : null}
                          <div className="min-h-0 flex-1 overflow-auto">
                            <MoveHistory c={c} />
                          </div>
                          {analyzing ? (
                            <>
                              <MoveCard c={c} />
                              <ReviewSection c={c} />
                            </>
                          ) : null}
                        </aside>
                      </ResizablePanel>
                    </ResizablePanelGroup>
                    {!c.desktop && (
                      <p className="pointer-events-none absolute bottom-1 left-3 text-[10px] text-muted-foreground">
                        Browser preview — desktop features unavailable
                      </p>
                    )}
                  </main>
                </div>
              )}
            </div>
            {c.error && (
              <div
                className="ph-error flex items-center justify-between gap-2"
                role="alert"
                style={{ position: 'absolute', bottom: 12, left: 12, right: 12 }}
              >
                <span className="text-sm">{c.error}</span>
                <Button size="icon" variant="ghost" aria-label="Dismiss" onClick={c.clearError}>
                  <X className="size-4" />
                </Button>
              </div>
            )}
          </div>
          <WorkspaceDialogs
            key={dialog || 'closed'}
            c={c}
            dialog={dialog}
            kind={c.page === 'home' && setupKind ? setupKind : gameKind(c.game)}
            onDialogChange={setDialog}
          />
        </>
      </TooltipProvider>
    </BoardAppearanceContext>
  )
}
