import { useId } from 'react'
import type { CheckersPiece } from '../../../../shared/games/checkers'

/** The king's crown, engraved into the face of the piece (centred on 0,0). */
const CROWN = 'M-18 9 L-21 -8 L-10 0 L0 -15 L10 0 L21 -8 L18 9 Z'

/**
 * A checkers man or king. Kings carry an engraved crown: a light lower edge and a shadowed upper
 * edge make it read as cut into the piece. On black the cut is inlaid in a lighter grey, since a
 * dark engraving disappears into a dark piece.
 */
export function CheckersPieceArt({
  piece,
  size,
  className
}: {
  piece: CheckersPiece
  size?: number
  className?: string
}): React.JSX.Element {
  // A plain id: React's contain characters that url(#…) would need escaped.
  const id = `ph-crown-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const black = piece.color === 'black'
  const inlay = black ? `url(#${id})` : 'rgb(120 98 58 / 0.6)'
  const shadow = black ? 'rgb(0 0 0 / 0.7)' : 'rgb(95 75 40 / 0.35)'
  const light = black ? 'rgb(255 255 255 / 0.22)' : 'rgb(255 255 255 / 0.9)'
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className={className} aria-hidden="true">
      {piece.king && black ? (
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#a8a8a8" />
            <stop offset="1" stopColor="#6e6e6e" />
          </linearGradient>
        </defs>
      ) : null}
      <circle cx="50" cy="54" r="42" fill={black ? '#0d0d0d' : '#b9ae98'} />
      <circle cx="50" cy="48" r="42" fill={black ? '#2b2b2b' : '#efe8da'} />
      <circle
        cx="50"
        cy="48"
        r="30"
        fill="none"
        stroke={black ? '#454545' : '#d9cfbb'}
        strokeWidth="3"
      />
      <ellipse
        cx="38"
        cy="31"
        rx="17"
        ry="8"
        fill={black ? 'rgb(255 255 255 / 0.14)' : 'rgb(255 255 255 / 0.7)'}
      />
      {piece.king ? (
        <g transform="translate(50 48)">
          <path d={CROWN} transform="translate(0 1.4)" fill={light} />
          <rect x="-18" y="12.4" width="36" height="4" rx="2" fill={light} />
          <path d={CROWN} transform="translate(0 -0.9)" fill={shadow} />
          <rect x="-18" y="10.1" width="36" height="4" rx="2" fill={shadow} />
          <path d={CROWN} fill={inlay} />
          <rect x="-18" y="11" width="36" height="4" rx="2" fill={inlay} />
        </g>
      ) : null}
    </svg>
  )
}
