import type * as React from 'react'
import { cn } from 'cn'
import { Tabs as TabsPrimitive } from 'radix-ui'
import { segmentedProps, type SegmentedSize } from '@/lib/segmented'

export function SegmentedThumb(): React.JSX.Element {
  return <span className="ph-segmented-thumb" aria-hidden="true" />
}

/** Radix tab list rendered as a segmented control; use inside `<Tabs>`. */
export function SegmentedTabsList({
  tabs,
  value,
  size,
  className,
  ...props
}: Omit<React.ComponentProps<typeof TabsPrimitive.List>, 'children'> & {
  tabs: { value: string; label: React.ReactNode }[]
  value: string
  size?: SegmentedSize
}): React.JSX.Element {
  return (
    <TabsPrimitive.List
      className={cn('ph-segmented', className)}
      {...segmentedProps(
        tabs.length,
        tabs.findIndex((t) => t.value === value),
        size
      )}
      {...props}
    >
      <SegmentedThumb />
      {tabs.map((t) => (
        <TabsPrimitive.Trigger key={t.value} value={t.value}>
          {t.label}
        </TabsPrimitive.Trigger>
      ))}
    </TabsPrimitive.List>
  )
}
