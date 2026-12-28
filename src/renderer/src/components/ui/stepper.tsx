import type * as React from 'react'
import { useState } from 'react'
import { Minus, Plus } from 'lucide-react'

/** A whole number to change with the buttons or the arrow keys, or to type in. */
export function Stepper({
  label,
  value,
  min,
  max,
  zero,
  onChange
}: {
  label: string
  value: number
  min: number
  max: number
  /** What 0 looks like, when it means none or no end. */
  zero?: string
  onChange: (value: number) => void
}): React.JSX.Element {
  // What is being typed. It may be empty or out of range until the field is left.
  const [draft, setDraft] = useState<string | null>(null)
  const change = (next: number): void => {
    setDraft(null)
    const allowed = Math.max(min, Math.min(max, next))
    if (allowed !== value) onChange(allowed)
  }
  return (
    <span className="ph-stepper">
      <button
        type="button"
        aria-label={`Lower ${label.toLowerCase()}`}
        disabled={value <= min}
        onClick={() => change(value - 1)}
      >
        <Minus />
      </button>
      <input
        type="text"
        inputMode="numeric"
        role="spinbutton"
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuetext={value === 0 ? zero : undefined}
        value={draft ?? (value === 0 && zero ? zero : value)}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          const text = event.target.value.replace(/[^\d-]/g, '')
          setDraft(text)
          const number = Number(text)
          if (text && number >= min && number <= max && number !== value) onChange(number)
        }}
        onBlur={() => change(draft ? Number(draft) || 0 : value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
          event.preventDefault()
          change(value + (event.key === 'ArrowUp' ? 1 : -1))
        }}
      />
      <button
        type="button"
        aria-label={`Raise ${label.toLowerCase()}`}
        disabled={value >= max}
        onClick={() => change(value + 1)}
      >
        <Plus />
      </button>
    </span>
  )
}
