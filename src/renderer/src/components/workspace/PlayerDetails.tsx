import { useId, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { Flag } from '@/components/ui/flag'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { PlyhouseController } from '@/lib/controller-types'
import { countryName, findCountries } from '../../../../shared/countries'
import { gameKind } from '../../../../shared/games'
import { playerCountry, playerName, ratingOf, reviewRating } from '../../../../shared/players'
import type { GameDocument, Side } from '../../../../shared/types'

function RatingField({
  name,
  value,
  disabled,
  onChange
}: {
  name: string
  value: number | undefined
  disabled?: boolean
  onChange: (rating: number | undefined) => void
}): React.JSX.Element {
  return (
    <Input
      inputMode="numeric"
      autoComplete="off"
      placeholder="None"
      aria-label={`Rating of ${name}`}
      className="tabular-nums"
      disabled={disabled}
      value={value ?? ''}
      onChange={(event) =>
        onChange(Number(event.target.value.replace(/\D/g, '').slice(0, 4)) || undefined)
      }
    />
  )
}

/** The search and the list. They start afresh each time they open. */
function CountryList({
  name,
  value,
  onPick
}: {
  name: string
  value: string | undefined
  onPick: (country: string | undefined) => void
}): React.JSX.Element {
  const [search, setSearch] = useState('')
  const found = findCountries(search)
  const options = search.trim() ? found : [undefined, ...found]
  const [active, setActive] = useState(() => Math.max(0, options.indexOf(value)))
  const listRef = useRef<HTMLUListElement>(null)
  const id = useId()
  const move = (to: number): void => {
    const next = Math.max(0, Math.min(options.length - 1, to))
    setActive(next)
    listRef.current?.children[next]?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <>
      <Input
        role="combobox"
        aria-expanded="true"
        aria-controls={id}
        aria-activedescendant={options.length ? `${id}-${active}` : undefined}
        aria-label={`Search a country for ${name}`}
        autoComplete="off"
        spellCheck={false}
        placeholder="Search"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value)
          setActive(0)
          listRef.current?.scrollTo(0, 0)
        }}
        onKeyDown={(event) => {
          const steps: Record<string, number> = {
            ArrowDown: 1,
            ArrowUp: -1,
            PageDown: 7,
            PageUp: -7
          }
          if (event.key in steps) {
            event.preventDefault()
            move(active + steps[event.key])
          } else if (event.key === 'Enter') {
            event.preventDefault()
            if (options.length) onPick(options[active])
          }
        }}
      />
      <ul
        ref={(element) => {
          // Opens at the country that is chosen.
          if (element && !listRef.current)
            element.children[active]?.scrollIntoView({ block: 'center' })
          listRef.current = element
        }}
        id={id}
        role="listbox"
        aria-label={`Country of ${name}`}
        className="ph-countries"
      >
        {options.map((country, i) => (
          <li
            key={country ?? ''}
            id={`${id}-${i}`}
            role="option"
            aria-selected={country === value}
            data-active={i === active}
            onPointerMove={() => i !== active && setActive(i)}
            onClick={() => onPick(country)}
          >
            {country ? <Flag country={country} /> : null}
            <span className="truncate">{country ? countryName(country) : 'No country'}</span>
            {country === value ? <Check aria-hidden="true" /> : null}
          </li>
        ))}
      </ul>
      {options.length ? null : <p className="px-2 py-1 text-muted-foreground">No country found.</p>}
    </>
  )
}

function CountryField({
  name,
  value,
  onChange
}: {
  name: string
  value: string | undefined
  onChange: (country: string | undefined) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    // Modal, or the list wouldn't scroll with the wheel in a dialog.
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className="ph-country"
        aria-label={`Country of ${name}: ${value ? countryName(value) : 'none'}`}
      >
        {value ? <Flag country={value} /> : null}
        <span data-none={!value}>{value ? countryName(value) : 'None'}</span>
        <ChevronDown aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent className="w-64 p-2 text-sm">
        <CountryList
          name={name}
          value={value}
          onPick={(country) => {
            setOpen(false)
            if (country !== value) onChange(country)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

interface FieldsProps {
  game: GameDocument
  side: Side
  onRating: (side: Side, rating: number | undefined) => void
  onCountry: (side: Side, country: string | undefined) => void
}

/** Both players of a game that is about to open, with their ratings and countries. */
export function PlayerTable({ game, ...change }: Omit<FieldsProps, 'side'>): React.JSX.Element {
  const kind = gameKind(game)
  // The side that moves first comes first: White in chess, Black in checkers.
  const sides: Side[] = kind === 'chess' ? ['w', 'b'] : ['b', 'w']
  return (
    <div className="ph-players" role="group" aria-label="Players">
      <span aria-hidden="true">Player</span>
      <span aria-hidden="true">Rating</span>
      <span aria-hidden="true">Country</span>
      {sides.map((side) => {
        const name = playerName(game, side)
        return (
          <div key={side} className="contents">
            <b title={name}>
              <span className="ph-disc" data-side={side} />
              <span className="truncate">{name}</span>
            </b>
            <RatingField
              name={name}
              value={ratingOf(game.headers, side, kind)}
              onChange={(rating) => change.onRating(side, rating)}
            />
            <CountryField
              name={name}
              value={playerCountry(game.headers, side)}
              onChange={(country) => change.onCountry(side, country)}
            />
          </div>
        )
      })}
    </div>
  )
}

/** A player at the board. While analyzing, a click changes the rating and the country. */
export function PlayerLabel({ c, side }: { c: PlyhouseController; side: Side }): React.JSX.Element {
  const { game } = c
  const kind = gameKind(game)
  const name = playerName(game, side)
  const rating = ratingOf(game.headers, side, kind)
  const country = playerCountry(game.headers, side)
  const label = (
    <>
      <span className="ph-disc" data-side={side} aria-label={side === 'w' ? 'White' : 'Black'} />
      <span className="truncate">{name}</span>
      {rating ? <span className="ph-rating">{rating}</span> : null}
      {country ? <Flag country={country} label /> : null}
    </>
  )
  if (c.mode !== 'analyze') return <span className="ph-player">{label}</span>
  const report = kind === 'chess' ? game.review : undefined
  const graded = side === 'w' ? report?.whiteRating : report?.blackRating
  const outdated = report && graded !== reviewRating(game, side, report.rating)
  return (
    <Popover>
      <PopoverTrigger className="ph-player" title="Change rating and country">
        {label}
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-72 flex-col gap-3 text-sm">
        <h3 className="truncate font-medium">{name}</h3>
        <div className="ph-player-fields">
          <span aria-hidden="true">Rating</span>
          <RatingField
            name={name}
            value={rating}
            // The review that is running takes the ratings it began with.
            disabled={kind === 'chess' && c.reviewRunning}
            onChange={(next) => c.setPlayerRating(side, next)}
          />
          <span aria-hidden="true">Country</span>
          <CountryField
            name={name}
            value={country}
            onChange={(next) => c.setPlayerCountry(side, next)}
          />
        </div>
        {outdated ? (
          <p className="text-xs text-muted-foreground">
            Choose “Review again” to grade the moves with this rating.
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
