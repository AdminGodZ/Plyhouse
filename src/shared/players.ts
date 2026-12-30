import { countryLetters, countryOf } from './countries'
import type { GameKind } from './games'
import type { GameDocument, Side } from './types'

type Headers = Record<string, string>

const color = (side: Side): 'White' | 'Black' => (side === 'w' ? 'White' : 'Black')
/** Chess files call it Elo, checkers files Rating. Either is read. */
const ratingTags = (side: Side, kind: GameKind): string[] => {
  const tags = [`${color(side)}Elo`, `${color(side)}Rating`]
  return kind === 'checkers' ? tags.reverse() : tags
}
const countryTags = (side: Side): string[] => [`${color(side)}Country`, `${color(side)}Fed`]

export const playerName = (game: GameDocument, side: Side): string =>
  game.headers[color(side)] || color(side)

export const MIN_REVIEW_RATING = 400
export const MAX_REVIEW_RATING = 2800

/** The rating of a player. Files write "?", "-" or 0 when there is none. */
export function ratingOf(
  headers: Headers,
  side: Side,
  kind: GameKind = 'chess'
): number | undefined {
  for (const tag of ratingTags(side, kind)) {
    const rating = Number(/^\s*(\d{1,4})(?!\d)/.exec(headers[tag] ?? '')?.[1])
    if (rating) return rating
  }
  return undefined
}

/** What the review grades with: the game's rating or `otherwise`, in the range its model knows. */
export function reviewRating(game: GameDocument, side: Side, otherwise: number): number {
  const rating = ratingOf(game.headers, side, game.kind) ?? otherwise
  return Math.max(MIN_REVIEW_RATING, Math.min(MAX_REVIEW_RATING, rating))
}

export function playerCountry(headers: Headers, side: Side): string | undefined {
  for (const tag of countryTags(side)) {
    const country = countryOf(headers[tag])
    if (country) return country
  }
  return undefined
}

/** Writes `value` to the first of `tags`, and drops the others: they would say something else. */
function withTag(game: GameDocument, tags: string[], value: string | undefined): GameDocument {
  const headers = { ...game.headers }
  for (const tag of value ? tags.slice(1) : tags) delete headers[tag]
  if (value) headers[tags[0]] = value
  return { ...game, headers }
}

export const withRating = (
  game: GameDocument,
  side: Side,
  rating: number | undefined
): GameDocument =>
  withTag(game, ratingTags(side, game.kind ?? 'chess'), rating ? String(rating) : undefined)

export const withCountry = (
  game: GameDocument,
  side: Side,
  country: string | undefined
): GameDocument => withTag(game, countryTags(side), country && countryLetters(country))

/** The countries picked for players, by their names in small letters. The newest is the last. */
export type KnownCountries = Record<string, string>
export const MAX_KNOWN_COUNTRIES = 500
export const MAX_KNOWN_NAME = 100

/** What a name is remembered by. "White" and "Black" could be anybody. */
export function knownName(name: string | undefined): string | undefined {
  const known = name?.trim().toLowerCase()
  return known && known.length <= MAX_KNOWN_NAME && !['white', 'black', '?'].includes(known)
    ? known
    : undefined
}

/** `known`, once a player's country was picked, or taken away. */
export function rememberCountry(
  known: KnownCountries | undefined,
  name: string | undefined,
  country: string | undefined
): KnownCountries {
  const key = knownName(name)
  const rest = Object.entries(known ?? {}).filter(([other]) => other !== key)
  if (key && country) rest.push([key, country])
  return Object.fromEntries(rest.slice(-MAX_KNOWN_COUNTRIES))
}

/** Fills in the countries of players the user has picked one for before. */
export function withKnownCountries(
  game: GameDocument,
  known: KnownCountries | undefined
): GameDocument {
  for (const side of ['w', 'b'] as const) {
    const name = knownName(game.headers[color(side)])
    if (known && name && Object.hasOwn(known, name) && !playerCountry(game.headers, side))
      game = withCountry(game, side, known[name])
  }
  return game
}
