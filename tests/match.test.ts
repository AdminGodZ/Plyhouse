import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchLabel, sharedTime } from '../src/renderer/src/lib/match'
import type { EngineProfile, MatchPlayer } from '../src/shared/types'

test('the players of a match are told apart by their time only when it differs', () => {
  const engines = [{ id: 'own', name: 'Own' } as EngineProfile]
  const player = (time: Partial<MatchPlayer>): MatchPlayer => ({
    engineId: 'own',
    elo: null,
    moveTime: 500,
    ...time
  })
  const quick = player({})
  const slow = player({ moveTime: 2000 })
  const onTime = player({ clock: { minutes: 3, increment: 2 } })
  const names = (a: MatchPlayer, b: MatchPlayer): (string | null)[] => [
    sharedTime({ a, b }),
    matchLabel(engines, { a, b }, a),
    matchLabel(engines, { a, b }, { ...b, elo: 2200 })
  ]
  assert.deepEqual(names(quick, quick), ['0.5s/move', 'Own', 'Own (2200)'])
  assert.deepEqual(names(quick, slow), [null, 'Own (0.5s)', 'Own (2200, 2s)'])
  assert.deepEqual(names(onTime, quick), [null, 'Own (3 + 2)', 'Own (2200, 0.5s)'])
  // The time per move does not count for players with a clock.
  assert.deepEqual(names(onTime, { ...onTime, moveTime: 100 }), ['3 + 2', 'Own', 'Own (2200)'])
})
