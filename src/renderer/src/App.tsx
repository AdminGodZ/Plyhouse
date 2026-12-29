import { useState, useLayoutEffect, useEffect, useMemo, useCallback } from 'react'
import { useGameSounds } from '@/hooks/use-game-sounds'
import { usePlyhouse } from '@/hooks/use-plyhouse'
import { useUpdateNotice } from '@/hooks/use-update-notice'
import { ChessBoard } from '@/components/chess/ChessBoard'
import { CheckersBoard } from '@/components/checkers/CheckersBoard'
import { EngineArrows } from '@/components/board/EngineArrows'
import { gameKind, rulesFor, type GameKind } from '../../shared/games'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from '@/components/ui/resizable'
import { BoardAppearanceContext, checkersColors } from '@/components/chess/piece-theme'
import HomePage from '@/components/workspace/HomePage'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import type { PlaySettings } from '@/lib/controller-types'
import type { AboutInfo } from '../../shared/types'
import { EvaluationBar } from '@/components/workspace/EvaluationBar'
import { MatchPanel, PlayPanel } from '@/components/workspace/GamePanels'
import {
  MoveHistory,
  ClockStrip,
  Navigation,
  WorkspaceHeader,
  type WorkspaceAction
} from '@/components/workspace/Panels'
import { AboutDialog } from '@/components/workspace/AboutDialog'
import { AnalysisPanel } from '@/components/workspace/AnalysisPanel'
import { WorkspaceDialogs, type DialogKey } from '@/components/workspace/Dialogs'
import { shortcutFor } from '@/lib/shortcuts'
import { Message } from '@/components/workspace/Message'
import { ScreenshotCard } from '@/components/workspace/ScreenshotCard'
import { useScreenshot, type Correction } from '@/hooks/use-screenshot'

/** Home usually follows within a few hundredths of a second, too soon for a message. */
function Loading(): React.JSX.Element | null {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 250)
    return () => clearTimeout(timer)
  }, [])
  return slow ? (
    <div className="flex h-dvh w-full items-center justify-center text-sm text-muted-foreground">
      Loading Plyhouse…
    </div>
  ) : null
}

export default function App(): React.JSX.Element {
  const c = usePlyhouse()
  useGameSounds(c)
  const [dialog, setDialog] = useState<DialogKey>(null)
  const [homeKind, setHomeKind] = useState<GameKind | null>(null)
  const [opponentType, setOpponentType] = useState<PlaySettings['opponent']>('engine')
  const kind = c.page === 'home' && homeKind ? homeKind : gameKind(c.game)
  const update = useUpdateNotice()
  // 0 is closed. Every other number opens it afresh, so that it looks for updates again.
  const [about, setAbout] = useState(window.location.hash === '#about' ? 1 : 0)
  const showAbout = useCallback(() => setAbout((opened) => opened + 1), [])
  useEffect(() => window.api?.onShowAbout?.(showAbout), [showAbout])
  const [aboutInfo, setAboutInfo] = useState<AboutInfo | null>(null)
  useEffect(() => {
    void window.api?.about?.().then(setAboutInfo)
  }, [])
  /** What to do after a live game is left, and how to go on playing instead. */
  const [pending, setPending] = useState<{
    run: () => void
    resume: (() => void) | undefined
  } | null>(null)
  const [correction, setCorrection] = useState<Correction | null>(null)
  const showDialog = useCallback((key: DialogKey) => {
    setCorrection(null)
    setDialog(key)
  }, [])
  const { navigate, flip, newStudy, goHome, setMode, page, dismissProblem } = c
  // Whoever opens a dialog has read it, so it doesn't come back afterwards.
  useEffect(() => {
    if (dialog) dismissProblem((problem) => !!problem.passing)
  }, [dialog, dismissProblem])
  const playing = c.play.status === 'running' || c.play.status === 'paused'
  const matching =
    c.match.status === 'running' || c.match.status === 'paused' || c.match.status === 'between'
  const active = playing || matching
  const pause =
    c.play.status === 'running'
      ? c.togglePause
      : c.match.status === 'running'
        ? c.toggleMatchPause
        : undefined
  const stay = (): void => {
    pending?.resume?.()
    setPending(null)
  }
  const act = useCallback(
    (action: WorkspaceAction) => {
      if (action === 'home') {
        setHomeKind(null)
        void goHome()
      } else if (action === 'new') void newStudy(undefined, kind)
      else if (action === 'analyze' || action === 'match') setMode(action)
      else {
        if (action === 'play') setOpponentType('engine')
        setDialog(action)
      }
    },
    [goHome, kind, newStudy, setMode]
  )
  const guard = useCallback(
    (run: () => void) => {
      if (!active) return run()
      pause?.()
      setPending({ run, resume: pause })
    },
    [active, pause]
  )
  const requestAction = useCallback(
    (action: WorkspaceAction) => guard(() => act(action)),
    [guard, act]
  )
  const leaveForScreenshot = useCallback(
    (run: () => void) => {
      setDialog(null)
      guard(run)
    },
    [guard]
  )
  const correct = useCallback((next: Correction) => {
    setCorrection(next)
    setDialog('position')
  }, [])
  const screenshots = useScreenshot(c, leaveForScreenshot, correct)
  const mac = window.api?.platform === 'darwin'
  const { theme, appColor } = c.preferences
  const boardAppearance = useMemo(
    () => ({
      pieceStyle: c.preferences.pieceStyle,
      checkersStyle: c.preferences.checkersStyle,
      boardStyle: c.preferences.boardStyle,
      appColor
    }),
    [c.preferences.pieceStyle, c.preferences.checkersStyle, c.preferences.boardStyle, appColor]
  )

  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--app-color', appColor)
  }, [appColor])

  useLayoutEffect(() => {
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
        page
      )
      if (!action) return
      e.preventDefault()
      if (action === 'import' || action === 'new') requestAction(action)
      else if (action === 'flip') flip()
      else navigate(action)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, flip, requestAction, page])

  if (!c.ready) return <Loading />

  const node = c.game.nodes[c.game.currentId]
  const orientation = c.preferences.orientation
  const review = c.reviewMoves.find((m) => m.nodeId === node.id)
  const analyzing = c.mode === 'analyze'
  // No engine help while playing; in a match the bar follows the analysis engine.
  // One engine at a time drives the bar: the live engine while it runs, else the game review.
  const evalLine = analyzing
    ? c.liveEnabled
      ? c.liveEval
      : review?.after
    : c.mode === 'match'
      ? c.matchEval
      : undefined
  // No engine help while playing, so the bar only shows how a game ended in analysis and matches.
  const outcome = c.page === 'home' || c.mode === 'play' ? null : rulesFor(c.game).outcome(c.game)
  const finished = outcome
    ? { result: outcome.result, whiteScore: rulesFor(c.game).whiteScore(outcome.result) ?? 0.5 }
    : undefined
  const engineMoves =
    analyzing && c.liveEnabled && c.preferences.showArrows
      ? c.liveLines.flatMap((line) => line.pv[0] ?? []).join(' ')
      : ''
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
  // Drawing is no move: it also works while someone else thinks.
  const onArrowsChange = c.transitioning ? undefined : c.updateArrows
  const opponent = orientation === 'w' ? 'b' : 'w'
  // A dialog says itself what goes wrong in it.
  const message = (
    <Message
      problem={dialog ? null : c.problem}
      reading={screenshots.reading && !dialog}
      onClose={c.dismissProblem}
    />
  )

  return (
    <BoardAppearanceContext value={boardAppearance}>
      <TooltipProvider>
        <div className="ph-window" data-macos={mac}>
          <div className="min-h-0 flex-1">
            {c.page === 'home' ? (
              <HomePage
                c={c}
                kind={kind}
                onKindChange={setHomeKind}
                onDialogChange={showDialog}
                onAbout={showAbout}
                update={update}
                message={message}
                onPlay={(opponent) => {
                  setOpponentType(opponent)
                  setDialog('play')
                }}
              />
            ) : (
              <div
                className="ph-app"
                style={
                  kind === 'checkers' ? checkersColors(c.preferences.checkersStyle) : undefined
                }
              >
                <WorkspaceHeader
                  c={c}
                  onDialogChange={showDialog}
                  onAbout={showAbout}
                  onAction={requestAction}
                />
                <main className="relative flex min-h-0 flex-col">
                  <ResizablePanelGroup orientation="horizontal" className="h-full">
                    <ResizablePanel defaultSize="62%" minSize="520px">
                      <div className="ph-stage">
                        {message}
                        <div className="ph-board-stack" data-play={isPlay}>
                          <ClockStrip c={c} side={opponent} />
                          <div className="ph-board-row">
                            {isPlay ? null : (
                              <EvaluationBar
                                line={evalLine}
                                kind={gameKind(c.game)}
                                orientation={orientation}
                                finished={finished}
                              />
                            )}
                            <div className="ph-board-size" key={c.game.id}>
                              <EngineArrows
                                moves={engineMoves}
                                kind={gameKind(c.game)}
                                orientation={orientation}
                              />
                              {gameKind(c.game) === 'checkers' ? (
                                <CheckersBoard
                                  fen={node.fen}
                                  previousFen={
                                    node.parentId ? c.game.nodes[node.parentId].fen : undefined
                                  }
                                  lastMove={node.uci}
                                  arrows={node.arrows}
                                  classification={analyzing ? review?.classification : undefined}
                                  orientation={orientation}
                                  disabled={disabled}
                                  onMove={c.playMoveById}
                                  onArrowsChange={onArrowsChange}
                                />
                              ) : (
                                <ChessBoard
                                  fen={node.fen}
                                  orientation={orientation}
                                  lastMove={node.uci}
                                  arrows={node.arrows}
                                  classification={analyzing ? review?.classification : undefined}
                                  disabled={disabled}
                                  onMove={c.makeMove}
                                  onArrowsChange={onArrowsChange}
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
                    <ResizablePanel defaultSize="38%" minSize="352px">
                      <aside className="ph-side flex h-full min-h-0 flex-col">
                        {isPlay ? (
                          <PlayPanel
                            key={c.game.currentId}
                            c={c}
                            onNewGame={() => {
                              setOpponentType(c.play.settings.opponent)
                              setDialog('play')
                            }}
                            onReview={() => {
                              c.stopPlay()
                              void c.runReview()
                            }}
                          />
                        ) : c.mode === 'match' ? (
                          <MatchPanel c={c} onSetUpBoard={() => showDialog('position')} />
                        ) : null}
                        {analyzing ? (
                          <AnalysisPanel
                            key={c.game.id}
                            c={c}
                            onManageEngines={() => showDialog('engines')}
                            screenshot={
                              screenshots.opened && <ScreenshotCard {...screenshots.opened} />
                            }
                          />
                        ) : (
                          <section className="ph-history" aria-label="Move history">
                            <h2>Moves</h2>
                            <MoveHistory c={c} />
                          </section>
                        )}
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
        </div>
        <Dialog
          open={!!pending}
          onOpenChange={(open) => {
            if (!open) stay()
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Leave this {matching ? 'match' : 'game'}?</DialogTitle>
              <DialogDescription>
                Your moves will stay in the library.{' '}
                {matching
                  ? 'The engine match will stop.'
                  : 'You can study the position later, but the live game will end.'}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={stay}>
                Stay
              </Button>
              <Button
                onClick={() => {
                  setPending(null)
                  setMode('analyze')
                  pending?.run()
                }}
              >
                Leave {matching ? 'match' : 'game'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <WorkspaceDialogs
          c={c}
          dialog={dialog}
          kind={kind}
          opponent={opponentType}
          onDialogChange={showDialog}
          onPicture={(picture) => void screenshots.open(picture)}
          reading={screenshots.reading}
          correction={correction}
        />
        <AboutDialog opened={about} info={aboutInfo} update={update} onClose={() => setAbout(0)} />
      </TooltipProvider>
    </BoardAppearanceContext>
  )
}
