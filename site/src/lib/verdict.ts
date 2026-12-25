// The line under a board on the first screen: what to do, or what Plyhouse says about your move.
import { GLYPHS, type Grade } from './review'

export interface VerdictText {
  title: string
  text: string
  /** The label of the button beside it. */
  action: string
  grade?: Grade
}

/** Writes into a table that holds a Verdict.astro. */
export function say(table: HTMLElement, { title, text, action, grade }: VerdictText): void {
  const strong = document.createElement('strong')
  const glyph = grade && GLYPHS[grade]
  if (glyph) {
    const badge = document.createElement('span')
    badge.className = 'badge'
    badge.dataset.grade = grade
    badge.ariaHidden = 'true'
    badge.textContent = glyph
    strong.append(badge)
  }
  strong.append(title)
  table.querySelector('.verdict-text')!.replaceChildren(strong, text)
  table.querySelector('.verdict .button')!.textContent = action
}
