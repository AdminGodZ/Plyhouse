import type * as React from 'react'
import { useState } from 'react'
import { useDropCursor } from '@/hooks/use-drop-cursor'

/** A number to type in or to change with the arrow keys. */
export function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  zero,
  onChange,
  ...props
}: {
  label: string
  value: number
  min: number
  max: number
  /** What an arrow key adds. Anything below 1 allows decimals. */
  step?: number
  /** What 0 looks like, when it means none or no end. */
  zero?: string
  onChange: (value: number) => void
} & Pick<React.ComponentProps<'input'>, 'autoFocus' | 'ref' | 'title'>): React.JSX.Element {
  useDropCursor()
  // What is being typed. It may be empty or out of range until the field is left.
  const [draft, setDraft] = useState<string | null>(null)
  const decimals = step < 1
  const parse = (text: string): number => {
    const number = Number(text.replace(',', '.')) || 0
    return decimals ? Math.round(number * 100) / 100 : Math.round(number)
  }
  const change = (next: number): void => {
    setDraft(null)
    const allowed = Math.max(min, Math.min(max, next))
    if (allowed !== value) onChange(allowed)
  }
  return (
    <input
      type="text"
      inputMode={decimals ? 'decimal' : 'numeric'}
      role="spinbutton"
      autoComplete="off"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuetext={value === 0 ? zero : undefined}
      value={draft ?? (value === 0 && zero ? zero : value)}
      onMouseDown={(event) => {
        // The first click selects the old number, so that typing replaces it.
        if (document.activeElement === event.currentTarget) return
        event.preventDefault()
        event.currentTarget.focus()
      }}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        const text = event.target.value.replace(decimals ? /[^\d.,-]/g : /[^\d-]/g, '')
        setDraft(text)
        const number = parse(text)
        if (text && number >= min && number <= max && number !== value) onChange(number)
      }}
      onBlur={() => change(draft ? parse(draft) : value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        change(parse(String(value + (event.key === 'ArrowUp' ? step : -step))))
      }}
      {...props}
    />
  )
}
