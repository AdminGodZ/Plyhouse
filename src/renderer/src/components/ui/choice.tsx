import type * as React from 'react'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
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
  /** Items with a `group` follow its name. */
  items: { value: string; label: string; group?: string }[]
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
        {[...new Set(items.map((item) => item.group))].map((group) => {
          const options = items
            .filter((item) => item.group === group)
            .map((item) => (
              <SelectItem value={item.value} key={item.value}>
                {item.label}
              </SelectItem>
            ))
          return group ? (
            <SelectGroup key={group} className="px-0">
              <SelectLabel>{group}</SelectLabel>
              {options}
            </SelectGroup>
          ) : (
            options
          )
        })}
      </SelectContent>
    </Select>
  )
}
