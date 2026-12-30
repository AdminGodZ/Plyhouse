import type * as React from 'react'
import { COUNTRIES, FLAG_COLUMNS, FLAG_ROWS, countryName } from '../../../../shared/countries'

/** The flag of a country. Without `label` its name stands next to it. */
export function Flag({ country, label }: { country: string; label?: boolean }): React.JSX.Element {
  const index = COUNTRIES.indexOf(country)
  const x = (index % FLAG_COLUMNS) / (FLAG_COLUMNS - 1)
  const y = Math.floor(index / FLAG_COLUMNS) / (FLAG_ROWS - 1)
  return (
    <span
      className="ph-flag"
      style={{ backgroundPosition: `${x * 100}% ${y * 100}%` }}
      {...(label
        ? { role: 'img', 'aria-label': countryName(country), title: countryName(country) }
        : { 'aria-hidden': true })}
    />
  )
}
