import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  COUNTRIES,
  FLAG_COLUMNS,
  FLAG_ROWS,
  countryLetters,
  countryName,
  countryOf,
  findCountries
} from '../src/shared/countries'
import { rulesFor } from '../src/shared/games'
import { importGame } from '../src/shared/import-game'
import {
  MAX_KNOWN_COUNTRIES,
  playerCountry,
  ratingOf,
  rememberCountry,
  reviewRating,
  withCountry,
  withKnownCountries,
  withRating
} from '../src/shared/players'
import { defaultPreferences, validatePreferences } from '../src/shared/validation'

const game = importGame(
  '[White "Carlsen"]\n[Black "somebody"]\n[WhiteElo "2830"]\n[BlackElo "?"]\n[WhiteCountry "NOR"]\n\n1. e4 e5 *'
)

test('every country has a flag, a name and letters of its own', () => {
  assert.equal(new Set(COUNTRIES).size, COUNTRIES.length)
  const letters = COUNTRIES.map(countryLetters)
  assert.equal(new Set(letters).size, letters.length)
  for (const country of COUNTRIES) {
    assert.match(countryLetters(country), /^[A-Z]{3}$/)
    assert.equal(countryOf(countryLetters(country)), country)
    assert.notEqual(countryName(country).toLowerCase(), country)
  }
  // The size of the picture stands in its "ispe" box. A flag takes 42 x 30 pixels.
  const picture = readFileSync('src/renderer/src/assets/flags.avif')
  const size = picture.indexOf('ispe') + 8
  assert.equal(picture.readUInt32BE(size), FLAG_COLUMNS * 42)
  assert.equal(picture.readUInt32BE(size + 4), FLAG_ROWS * 30)
})

test('files may name a country in several ways', () => {
  for (const letters of ['SUI', 'CHE', 'ch', ' sui '])
    assert.equal(countryOf(letters), 'ch', letters)
  // FIDE's letters win: BRN is Brunei for ISO, and Bahrain in chess.
  assert.equal(countryOf('BRN'), 'bh')
  assert.equal(countryOf('ENG'), 'gb-eng')
  for (const letters of [undefined, '', '?', 'Norway', 'toString'])
    assert.equal(countryOf(letters), undefined)
})

test('a search finds countries by the names people know', () => {
  const found = (search: string): string[] => findCountries(search).map(countryName)
  assert.deepEqual(found('swi'), ['Switzerland'])
  assert.equal(found('united')[0], 'United Arab Emirates')
  assert.equal(found(' in')[0], 'India')
  assert.deepEqual(found("cote d'ivoire"), ['Côte d’Ivoire'])
  assert.deepEqual(found('turkey'), ['Türkiye'])
  assert.deepEqual(found('NED'), ['Netherlands'])
  assert.deepEqual(found('xyz'), [])
  assert.equal(findCountries('').length, COUNTRIES.length)
})

test('ratings and countries come from the file', () => {
  assert.equal(ratingOf(game.headers, 'w'), 2830)
  assert.equal(ratingOf(game.headers, 'b'), undefined)
  assert.equal(playerCountry(game.headers, 'w'), 'no')
  assert.equal(playerCountry(game.headers, 'b'), undefined)
  for (const [text, rating] of [
    ['1500?', 1500],
    ['0', undefined],
    ['-', undefined],
    ['15000', undefined]
  ] as const)
    assert.equal(ratingOf({ WhiteElo: text }, 'w'), rating, text)
})

test('set ratings and countries stay in the exported file', () => {
  const changed = withCountry(withRating(game, 'b', 1388), 'b', 'gb-sct')
  const again = importGame(rulesFor(changed).exportText(changed))
  assert.equal(again.headers.BlackElo, '1388')
  assert.equal(again.headers.BlackCountry, 'SCO')
  assert.equal(playerCountry(again.headers, 'b'), 'gb-sct')
  const empty = withCountry(withRating(changed, 'b', undefined), 'b', undefined)
  assert.ok(!('BlackElo' in empty.headers) && !('BlackCountry' in empty.headers))
  assert.equal(game.headers.BlackElo, '?')
  // Another tag for the same thing would come back once the first is gone.
  const fed = importGame('[White "A"]\n[Black "B"]\n[WhiteFed "IND"]\n\n1. e4 *')
  assert.equal(playerCountry(fed.headers, 'w'), 'in')
  assert.equal(playerCountry(withCountry(fed, 'w', undefined).headers, 'w'), undefined)
})

test('checkers files call it a rating', () => {
  const checkers = importGame('[White "A"]\n[Black "B"]\n[BlackRating "1900"]\n\n1. 11-15 23-19 *')
  assert.equal(ratingOf(checkers.headers, 'b', 'checkers'), 1900)
  const changed = withRating(checkers, 'w', 1750)
  assert.equal(changed.headers.WhiteRating, '1750')
  assert.match(rulesFor(changed).exportText(changed), /\[WhiteRating "1750"\]/)
})

test('the review grades with the rating of the game, in its own range', () => {
  assert.equal(reviewRating(game, 'w', 1500), 2800)
  assert.equal(reviewRating(game, 'b', 1500), 1500)
  // A beginner isn't an average player.
  assert.equal(reviewRating(withRating(game, 'b', 250), 'b', 1500), 400)
})

test('a country is remembered for the name, until it is taken away', () => {
  let known = rememberCountry(undefined, 'Somebody', 'ch')
  known = rememberCountry(known, 'Black', 'fr')
  assert.deepEqual(known, { somebody: 'ch' })
  const filled = withKnownCountries(game, { ...known, carlsen: 'dk' })
  assert.equal(playerCountry(filled.headers, 'b'), 'ch')
  // The file knows better.
  assert.equal(playerCountry(filled.headers, 'w'), 'no')
  assert.deepEqual(rememberCountry(known, 'SOMEBODY ', undefined), {})
  for (let i = 0; i <= MAX_KNOWN_COUNTRIES; i++) known = rememberCountry(known, `p${i}`, 'ch')
  assert.equal(Object.keys(known).length, MAX_KNOWN_COUNTRIES)
  assert.ok(!('somebody' in known))
})

test('only real countries come back from the settings', () => {
  const countries = { mia: 'no', anna: 'url(x)', White: 'ch', ['__proto__']: 'fr' }
  assert.deepEqual(
    Object.entries(validatePreferences({ ...defaultPreferences, countries }).countries!),
    [
      ['mia', 'no'],
      ['__proto__', 'fr']
    ]
  )
  assert.equal(validatePreferences(defaultPreferences).countries, undefined)
})
