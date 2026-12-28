import type * as React from 'react'
import { Minus, Plus } from 'lucide-react'
import { NumberField } from '@/components/ui/number-field'

/** A whole number to change with the buttons or the arrow keys, or to type in. */
export function Stepper({
  label,
  value,
  min,
  max,
  onChange
}: {
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}): React.JSX.Element {
  return (
    <span className="ph-stepper">
      <button
        type="button"
        aria-label={`Lower ${label.toLowerCase()}`}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Minus />
      </button>
      <NumberField label={label} value={value} min={min} max={max} onChange={onChange} />
      <button
        type="button"
        aria-label={`Raise ${label.toLowerCase()}`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        <Plus />
      </button>
    </span>
  )
}
