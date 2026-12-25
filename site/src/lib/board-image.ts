// The boards with a texture, drawn the way the app draws them (piece-theme.ts).
import type { BOARDS } from './pieces'

type BoardStyle = (typeof BOARDS)[number]

const TEXTURES = {
  wood:
    '<filter id="t" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.012 0.38" numOctaves="3" seed="7"/>' +
    '<feColorMatrix values="0 0 0 0 0.25  0 0 0 0 0.13  0 0 0 0 0.04  0 0 0 0.9 -0.28"/></filter>',
  marble:
    '<filter id="t" x="0" y="0" width="1" height="1"><feTurbulence type="turbulence" baseFrequency="0.006 0.012" numOctaves="4" seed="3"/>' +
    '<feColorMatrix values="0 0 0 0 0.3  0 0 0 0 0.3  0 0 0 0 0.3  -1.2 0 0 0 0.62"/></filter>'
}

/** The whole board as a CSS image, or nothing for a board of two plain colors. */
export function boardImage(style: BoardStyle): string {
  if (!('texture' in style)) return ''
  let squares = ''
  for (let i = 0; i < 64; i++)
    squares += `<rect x="${i % 8}" y="${i >> 3}" width="1" height="1" fill="${((i % 8) + (i >> 3)) % 2 ? style.dark : style.light}"/>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges">${squares}${TEXTURES[style.texture]}<rect width="800" height="800" filter="url(#t)" transform="scale(0.01)"/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}
