import { Fragment, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Flag, GitBranch, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { SegmentedThumb } from '@/components/ui/segmented'
import type { PlyhouseController } from '@/lib/controller-types'
import {
  KEY_MOVES,
  REVIEW_LABELS,
  VERDICTS,
  changeText,
  couldBeBetter,
  givenAwayText,
  provisionalText
} from '@/lib/quality'
import { segmentedProps } from '@/lib/segmented'
import { capitalize } from '@/lib/utils'
import { mainline, pathTo } from '../../../../shared/game'
import { engineIdFor, gameKind, numberedMove, rulesFor } from '../../../../shared/games'
import type { Classification, EngineProfile, MoveReview, Side } from '../../../../shared/types'
import { IconSpot, QualityMark } from './MoveQuality'
import { EngineSection, MoveCard, MoveHistory } from './Panels'

const TABS = [
  ['review', 'Review'],
  ['moves', 'Moves and engine']
] as const
type Tab = (typeof TABS)[number][0]

/** Reviews need an engine whose grades are calibrated: your own only when it is a Stockfish. */
function reviewEngine(c: PlyhouseController): EngineProfile | undefined {
  const kind = gameKind(c.game)
  const chosen = c.engines.find((engine) => engine.id === engineIdFor(kind, c.preferences))
  const bundled = ({ id }: EngineProfile): boolean => ['stockfish', 'stockfish-lite'].includes(id)
  return kind === 'checkers' ||
    (chosen && (bundled(chosen) || chosen.reviewBackend === 'native-stockfish'))
    ? chosen
    : c.engines.find((engine) => bundled(engine) && !engine.unavailable)
}

/** The button that starts a review, as long as there is none. */
function StartReview({
  c,
  onStart
}: {
  c: PlyhouseController
  onStart: () => void
}): React.JSX.Element {
  const engine = reviewEngine(c)
  const hasMoves = c.game.nodes[c.game.rootId].children.length > 0
  return (
    <section className="ph-review-start" aria-label="Game review">
      <Button
        className="ph-wide"
        disabled={!c.desktop || !hasMoves || !engine || !!engine.unavailable}
        onClick={() => {
          onStart()
          void c.runReview()
        }}
      >
        Review game
      </Button>
      <p>
        {engine?.unavailable
          ? `A review needs ${engine.name}.`
          : hasMoves
            ? `${engine?.name} grades every move and estimates how well both sides played.`
            : 'Play or import a game to review it.'}
      </p>
    </section>
  )
}

/** Where White stands after a move: 0 is the top of the graph, a won game for White. */
const height = (move: MoveReview): number => 50 - 42 * Math.tanh(move.after.cp / 400)

/** Stretches of moves next to each other. Several engines share a review, each with its own part. */
function stretches(moves: (MoveReview | undefined)[]): { start: number; moves: MoveReview[] }[] {
  const found: { start: number; moves: MoveReview[] }[] = []
  moves.forEach((move, i) => {
    if (!move) return
    if (i && moves[i - 1]) found.at(-1)!.moves.push(move)
    else found.push({ start: i, moves: [move] })
  })
  return found
}

/** White's share of the game after every move, with a dot on each key move. */
function Graph({
  c,
  moves,
  index
}: {
  c: PlyhouseController
  /** Every move of the game. The ones without a grade yet are undefined. */
  moves: (MoveReview | undefined)[]
  /** The move on the board, or -1 before the first one. */
  index: number
}): React.JSX.Element {
  const last = moves.length - 1
  const x = (i: number): number => (last < 1 ? 50 : (i / last) * 100)
  const areas = useMemo(
    () =>
      stretches(moves).map(({ start, moves: part }) => {
        const end = start + part.length - 1
        const at = (i: number): number => (last < 1 ? 50 : (i / last) * 100)
        // The first and the last move carry on to the edges.
        const from = start === 0 ? -9 : at(start)
        const to = end === last ? 109 : at(end)
        const points = [
          `${from},100 ${from},${height(part[0])}`,
          ...part.map((move, i) => `${at(start + i)},${height(move)}`),
          `${to},${height(part.at(-1)!)} ${to},100`
        ].join(' ')
        return { from, to, points }
      }),
    [moves, last]
  )
  const go = (i: number): void => {
    const move = moves[Math.max(0, Math.min(last, i))]
    if (move) c.navigate(move.nodeId)
  }
  return (
    <div
      className="ph-graph"
      role="button"
      tabIndex={0}
      aria-label="Evaluation over the game, select a move"
      onClick={(event) => {
        const plot = event.currentTarget.firstElementChild!.getBoundingClientRect()
        go(Math.round(((event.clientX - plot.left) / plot.width) * last))
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
        event.preventDefault()
        go(index + (event.key === 'ArrowRight' ? 1 : -1))
      }}
    >
      <div>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {areas.map(({ from, to, points }) => (
            <Fragment key={from}>
              <rect x={from} width={to - from} height="100" />
              <polygon points={points} />
            </Fragment>
          ))}
          {/* Level: neither side is ahead. */}
          <line x1="-9" x2="109" y1="50" y2="50" />
        </svg>
        {index >= 0 && <u style={{ left: `${x(index)}%` }} />}
        {moves.map((move, i) =>
          move && (KEY_MOVES.has(move.classification) || i === index) ? (
            <i
              key={move.nodeId}
              data-c={move.classification}
              data-current={i === index}
              style={{ left: `${x(i)}%`, '--y': `${height(move)}%` } as React.CSSProperties}
            />
          ) : null
        )}
      </div>
    </div>
  )
}

/** How often each side got each grade. Grades nobody got are left out. */
function Counts({ c, sides }: { c: PlyhouseController; sides: Side[] }): React.JSX.Element {
  const rules = rulesFor(c.game)
  const { review, nodes } = c.game
  const counts = useMemo(() => {
    const found = { w: new Map<Classification, number>(), b: new Map<Classification, number>() }
    for (const move of review?.moves ?? []) {
      const parent = nodes[nodes[move.nodeId]?.parentId ?? '']
      if (!parent) continue
      const grades = found[rules.turn(parent.fen)]
      grades.set(move.classification, (grades.get(move.classification) ?? 0) + 1)
    }
    return found
  }, [review, nodes, rules])
  const most = Math.max(...counts.w.values(), ...counts.b.values())
  const cells = (side: Side, quality: Classification, mirrored: boolean): React.JSX.Element[] => {
    const count = counts[side].get(quality) ?? 0
    const cells = [
      <b key={side} data-none={!count}>
        {count}
      </b>,
      <span key={`${side} bar`} className="ph-count-bar" data-mirrored={mirrored}>
        <i style={{ width: `${(count / most) * 100}%` }} />
      </span>
    ]
    return mirrored ? cells : cells.reverse()
  }
  return (
    <ul className="ph-counts" aria-label="Move counts">
      {REVIEW_LABELS[rules.kind]
        .filter((quality) => counts.w.has(quality) || counts.b.has(quality))
        .map((quality) => (
          <li key={quality} data-c={quality}>
            {cells(sides[0], quality, true)}
            <span>
              <QualityMark quality={quality} badge />
              {capitalize(quality)}
            </span>
            {cells(sides[1], quality, false)}
          </li>
        ))}
    </ul>
  )
}

/** The move on the board, in words, and the way to the next one worth a look. */
function ReviewedMove({
  c,
  moves,
  index
}: {
  c: PlyhouseController
  moves: MoveReview[]
  index: number
}): React.JSX.Element {
  const { game } = c
  const node = game.nodes[game.currentId]
  const move = moves[index]?.nodeId === node.id ? moves[index] : undefined
  const parent = node.parentId ? game.nodes[node.parentId] : undefined
  const provisional = move && provisionalText(game, move)
  const previous = moves.findLast((move, i) => i < index && KEY_MOVES.has(move.classification))
  const next = moves.find((move, i) => i > index && KEY_MOVES.has(move.classification))
  return (
    <section className="ph-reviewed-move" aria-label="Selected move" data-c={move?.classification}>
      <div className="flex gap-3">
        {move ? (
          <QualityMark quality={move.classification} badge />
        ) : (
          <IconSpot shape={parent ? GitBranch : Flag} />
        )}
        <div className="min-w-0 flex-1">
          <h3>
            {parent ? numberedMove(game, node.id) : 'Start of the game'}{' '}
            {move && VERDICTS[move.classification]}
          </h3>
          <p>
            {!move ? (
              parent ? (
                'This move is not part of the reviewed game.'
              ) : next ? (
                'Step through the moves that decided it.'
              ) : (
                'No move stands out in this game.'
              )
            ) : (
              <>
                {givenAwayText(game, move)}{' '}
                {parent && couldBeBetter(game, move) && (
                  <>
                    <button
                      type="button"
                      title="Play this move"
                      onClick={() => {
                        c.navigate(parent.id)
                        c.playMoveById(move.bestMove)
                      }}
                    >
                      {rulesFor(game).lineLabels(parent.fen, [move.bestMove])[0]}
                    </button>{' '}
                    was better.{' '}
                  </>
                )}
                {/* The opening book knows better than this short search. */}
                {move.classification !== 'book' &&
                  changeText(move.before, move.after, rulesFor(game).kind)}
                {provisional && <span title={provisional}> This grade may still change.</span>}
              </>
            )}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          aria-label="Previous key move"
          disabled={!previous}
          onClick={() => previous && c.navigate(previous.nodeId)}
        >
          <ChevronLeft /> Previous
        </Button>
        <Button disabled={!next} onClick={() => next && c.navigate(next.nodeId)}>
          Next key move <ChevronRight />
        </Button>
      </div>
    </section>
  )
}

function Review({ c }: { c: PlyhouseController }): React.JSX.Element {
  const { game, reviewMoves, reviewRunning } = c
  /** How often Review again was pressed. Its arrow turns, also when nothing else changes. */
  const [turns, setTurns] = useState(0)
  const report = reviewRunning ? undefined : game.review
  const rules = rulesFor(game)
  // The side that moves first comes first: White in chess, Black in checkers.
  const sides: Side[] = rules.firstSide === 'w' ? ['w', 'b'] : ['b', 'w']
  const { nodes, rootId } = game
  const graded = useMemo(() => {
    if (!reviewRunning) return reviewMoves
    const found = new Map(reviewMoves.map((move) => [move.nodeId, move]))
    return mainline({ nodes, rootId }).map((node) => found.get(node.id))
  }, [reviewRunning, reviewMoves, nodes, rootId])
  // In a variation, the graph stays at the move it leaves the game from.
  const path = pathTo(game)
  const index = graded.findLastIndex((move) => path.some((node) => node.id === move?.nodeId))
  return (
    <section className="ph-review" aria-label="Game review">
      <div className="ph-accuracy" role="group" aria-label="Accuracy">
        {sides.map((side) => {
          const accuracy = side === 'w' ? report?.whiteAccuracy : report?.blackAccuracy
          const player = c.game.headers[side === 'w' ? 'White' : 'Black']
          return (
            <div key={side}>
              <span title={player}>
                <span className="ph-disc" data-side={side} />
                <span className="truncate">{player || (side === 'w' ? 'White' : 'Black')}</span>
              </span>
              <b title={accuracy == null ? undefined : `${accuracy.toFixed(1)}%`}>
                {accuracy == null ? '–' : Math.round(accuracy)}
              </b>
            </div>
          )
        })}
        <p>accuracy</p>
      </div>
      <Graph c={c} moves={graded} index={index} />
      {report ? (
        <>
          <Counts c={c} sides={sides} />
          <div className="ph-review-note">
            <span
              title={`Grades and accuracy are Plyhouse estimates${rules.kind === 'chess' ? ", not Chess.com's scores" : ''}.`}
            >
              {report.engineName}, depth {report.depth}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={!c.desktop}
              onClick={() => {
                setTurns(turns + 1)
                void c.runReview()
              }}
            >
              <RotateCw style={{ rotate: `${turns}turn` }} /> Review again
            </Button>
          </div>
          <ReviewedMove c={c} moves={report.moves} index={index} />
        </>
      ) : (
        <div className="ph-reviewed-move ph-review-progress">
          <p className="ph-shimmer">
            {c.reviewCompleted
              ? `Reviewing move ${Math.ceil(c.reviewCompleted / 2)} of ${Math.ceil(c.reviewTotal / 2)}`
              : 'Starting the review…'}
          </p>
          <Progress value={c.reviewTotal ? (c.reviewCompleted / c.reviewTotal) * 100 : 0} />
          <Button variant="outline" onClick={c.cancelReview}>
            Cancel
          </Button>
        </div>
      )}
    </section>
  )
}

/** The side panel while analyzing: how the game went, or the moves with the engine's lines. */
export function AnalysisPanel({
  c,
  onManageEngines,
  screenshot
}: {
  c: PlyhouseController
  onManageEngines: () => void
  /** Stands where the moves will be, as long as a position from a screenshot has none. */
  screenshot: React.ReactNode
}): React.JSX.Element {
  const [chosen, setChosen] = useState<Tab | null>(null)
  const reviewed = c.reviewRunning || !!c.game.review?.moves.length
  const tab = chosen ?? (reviewed ? 'review' : 'moves')
  const start = <StartReview c={c} onStart={() => setChosen('review')} />
  return (
    <>
      <div className="ph-side-tabs">
        <div
          className="ph-segmented"
          role="group"
          aria-label="Side panel"
          {...segmentedProps(2, tab === 'review' ? 0 : 1)}
        >
          <SegmentedThumb />
          {TABS.map(([value, name]) => (
            <button
              key={value}
              type="button"
              aria-pressed={tab === value}
              onClick={() => setChosen(value)}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      {tab === 'review' ? (
        reviewed ? (
          <Review c={c} />
        ) : (
          start
        )
      ) : (
        <>
          <EngineSection c={c} onManageEngines={onManageEngines} />
          <section className="ph-history" aria-label="Move history">
            <h2>{screenshot ? 'From your screenshot' : 'Moves'}</h2>
            {screenshot || <MoveHistory c={c} />}
          </section>
          <MoveCard key={c.game.currentId} c={c} />
          {!reviewed && start}
        </>
      )}
    </>
  )
}
