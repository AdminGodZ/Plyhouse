import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Storage } from '../src/main/storage'
import { ANALYSIS_MODEL_VERSION } from '../src/shared/analysis'
import { CHECKERS_REVIEW_MODEL_VERSION } from '../src/shared/checkers-review'
import { mainline, promoteVariation, removeNode } from '../src/shared/game'
import { GAMES } from '../src/shared/games'
import { sameReviewContext } from '../src/shared/mate-evidence'
import type {
  Classification,
  EngineLine,
  GameDocument,
  GameKind,
  ReviewReport
} from '../src/shared/types'

const line: EngineLine = { multipv: 1, depth: 14, cp: 20, mate: null, pv: [], nodes: 1, nps: 1 }
const grades: Classification[] = ['book', 'mistake', 'great', 'best']

/** A main line, a side line after its first move and another way on after the side line's second. */
const LINES: Record<GameKind, { main: string[]; side: string[]; nested: string; next: string }> = {
  chess: {
    main: ['e2e4', 'e7e5', 'g1f3', 'b8c6'],
    side: ['c7c5', 'g1f3', 'd7d6'],
    nested: 'b8c6',
    next: 'f1b5'
  },
  checkers: {
    main: ['11-15', '23-19', '8-11', '22-17'],
    side: ['22-18', '15x22', '25x18'],
    nested: '26x17',
    next: '4-8'
  }
}

/** A reviewed study whose current move is the last one of its side line. */
function reviewed(kind: GameKind): {
  study: GameDocument
  report: ReviewReport
  main: string[]
  side: string[]
  play: (game: GameDocument, from: string, ...moves: string[]) => GameDocument
} {
  const { main, side, nested } = LINES[kind]
  const play = (game: GameDocument, from: string, ...moves: string[]): GameDocument =>
    moves.reduce((last, move) => GAMES[kind].play(last, move), { ...game, currentId: from })
  const start = GAMES[kind].createGame()
  const game = play(start, start.rootId, ...main)
  const nodes = mainline(game)
  const report: ReviewReport = {
    ...(kind === 'checkers' && { game: kind }),
    version: kind === 'checkers' ? CHECKERS_REVIEW_MODEL_VERSION : ANALYSIS_MODEL_VERSION,
    engineId: 'engine',
    engineName: 'Engine',
    depth: 14,
    rating: 1500,
    completedAt: '2026-12-30T00:00:00.000Z',
    moves: nodes.map(({ id, uci }, index) => ({
      nodeId: id,
      classification: grades[index],
      before: line,
      after: line,
      bestMove: uci,
      expectedPointsLoss: 0,
      accuracy: 90 + index
    })),
    whiteAccuracy: 91,
    blackAccuracy: 92
  }
  let study = play({ ...game, review: report }, nodes[0].id, ...side)
  const last = study.currentId
  const [first, second] = [study.nodes[study.nodes[last].parentId!].parentId!, study.nodes[last]]
  study = { ...play(study, second.parentId!, nested), currentId: last }
  return {
    study,
    report,
    main: nodes.map(({ id }) => id),
    side: [first, second.parentId!, last],
    play
  }
}
const gradeAt = ({ review, currentId }: GameDocument): Classification | undefined =>
  review?.moves.find(({ nodeId }) => nodeId === currentId)?.classification

for (const kind of ['chess', 'checkers'] as const) {
  test(`${kind}: deleting a side line keeps the review, also when it is added again`, () => {
    const { study, report, main, side, play } = reviewed(kind)
    const cut = removeNode(study, side[0])
    assert.deepEqual(Object.keys(cut.nodes).sort(), [study.rootId, ...main].sort())
    assert.deepEqual(cut.review, report)
    // The current move was in the side line. The one before it is on the main line, with its grade.
    assert.equal(cut.currentId, main[0])
    assert.equal(gradeAt(study), undefined)
    assert.equal(gradeAt(cut), 'book')
    // A review that still runs goes on.
    assert.ok(sameReviewContext(study, cut))

    const again = play(cut, main[0], ...LINES[kind].side)
    assert.deepEqual(again.review, report)
    assert.ok(sameReviewContext(study, again))
    assert.deepEqual(removeNode(again, again.nodes[main[0]].children[1]).review, report)

    // From anywhere else in the study, and only the end of a side line or one of its own side lines.
    assert.deepEqual(removeNode({ ...study, currentId: main[2] }, side[0]).review, report)
    for (const id of study.nodes[side[1]].children) {
      const shorter = removeNode(study, id)
      assert.deepEqual(shorter.review, report)
      assert.deepEqual(
        mainline(shorter).map(({ id }) => id),
        main
      )
    }
  })

  test(`${kind}: a review ends with the main line that it grades`, () => {
    const { study, report, main, side, play } = reviewed(kind)
    for (const id of main) {
      const cut = removeNode(study, id)
      assert.equal(cut.review, undefined)
      assert.ok(!sameReviewContext(study, cut))
    }
    // The side line takes the place of the main line.
    assert.deepEqual(
      mainline(removeNode(study, main[1])).map(({ id }) => id),
      [main[0], ...side]
    )
    for (const id of side) assert.equal(promoteVariation(study, id).review, undefined)
    assert.equal(promoteVariation(study, main[3]), study)
    assert.equal(play(study, main[3], LINES[kind].next).review, undefined)
    // Moves that are there already and new side lines leave it.
    assert.deepEqual(play(study, main[2], LINES[kind].main[3]).review, report)
    assert.deepEqual(play(study, study.rootId, kind === 'chess' ? 'd2d4' : '9-14').review, report)
  })

  test(`${kind}: the review is still there after a side line is deleted and Plyhouse restarted`, async () => {
    const { study, report, main, side, play } = reviewed(kind)
    const directory = await mkdtemp(join(tmpdir(), 'plyhouse-kept-review-'))
    const reopen = async (game: GameDocument): Promise<GameDocument> => {
      const storage = new Storage(directory)
      await storage.initialize()
      await storage.saveGame(game)
      const restarted = new Storage(directory)
      await restarted.initialize()
      return (await restarted.bootstrap()).current!
    }
    try {
      const cut = await reopen(removeNode(await reopen(study), side[0]))
      assert.deepEqual(cut.review, report)
      assert.equal(cut.currentId, main[0])
      const again = await reopen(play(cut, main[0], ...LINES[kind].side))
      assert.deepEqual(again.review, report)
      assert.equal('review' in (await reopen(removeNode(again, main[3]))), false)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
}
