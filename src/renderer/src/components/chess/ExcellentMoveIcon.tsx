import type { SVGProps } from 'react'

/** A filled thumbs-up: the hand and its cuff, separated by a gap so it reads at badge size. */
export function ExcellentMoveIcon({
  className = 'inline-block size-4 shrink-0 align-middle',
  ...props
}: SVGProps<SVGSVGElement>): React.JSX.Element {
  return (
    <svg
      {...props}
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="1.5" y="10" width="4.5" height="12" rx="1.2" />
      <path d="M8 10.6 11.7 2.7a2.7 2.7 0 0 1 4.9 2L15.7 9.6h5a2.2 2.2 0 0 1 2.1 2.8l-2.3 8A2.2 2.2 0 0 1 18.4 22H8Z" />
    </svg>
  )
}
