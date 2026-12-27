/** The knight from resources/icon.svg, in the header's foreground color. */
export function PlyhouseMark({
  children,
  ...props
}: React.ComponentProps<'svg'>): React.JSX.Element {
  return (
    <svg viewBox="0 0 96 96" fill="currentColor" aria-hidden="true" {...props}>
      <path
        fillRule="evenodd"
        d="M1 40 27 13 26 0Q43 11 51 22V10H73V32H57Q60 43 51 54Q42 66 36 81H56L61 94H3C8 72 23 58 36 47Q43 41 42 34Q36 43 26 43H19L11 52 1 50ZM22 30H29L34 23Z"
      />
      <rect x="51" y="54" width="22" height="22" />
      <rect x="73" y="32" width="22" height="22" />
      {children}
    </svg>
  )
}
