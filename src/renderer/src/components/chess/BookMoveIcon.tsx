import { BookOpen } from 'lucide-react'
import type { ComponentProps } from 'react'

export function BookMoveIcon({
  className = 'size-4 shrink-0',
  ...props
}: ComponentProps<typeof BookOpen>): React.JSX.Element {
  return <BookOpen {...props} aria-hidden="true" focusable="false" className={className} />
}
