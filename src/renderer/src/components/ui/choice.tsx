import type * as React from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

/** A single choice from a list that opens on a click. */
export function Choice({
  value,
  onChange,
  label,
  items,
  className,
  disabled,
  onCloseAutoFocus
}: {
  value: string
  onChange: (value: string) => void
  label: string
  items: { value: string; label: string }[]
  className?: string
  disabled?: boolean
  onCloseAutoFocus?: React.ComponentProps<typeof SelectContent>['onCloseAutoFocus']
}): React.JSX.Element {
  return (
    <Select value={value || undefined} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger aria-label={label} className={className}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent onCloseAutoFocus={onCloseAutoFocus}>
        {items.map((item) => (
          <SelectItem value={item.value} key={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
