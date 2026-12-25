// A board that Board.astro has drawn, taken over by script: it moves the pieces, marks squares and
// points out moves. Squares keep their own column and row (--c, --r); global.css turns the board.
import type { Position } from './position'
import { GLYPHS, type Grade } from './review'
import { isFlipped, SIDE_CHANGED } from './side'

/** A square to highlight, and how. */
export type Mark = [index: number, ...kinds: ('last' | 'chosen' | 'target' | 'taken' | 'gone')[]]

interface Piece {
  piece: string
  element: HTMLElement
}

type Point = [x: number, y: number]

const SVG = 'http://www.w3.org/2000/svg'

/** An arrow through these points, in squares from the top left corner of White's view. */
function drawArrow(points: Point[]): SVGSVGElement {
  const [x1, y1] = points.at(-2)!
  const [x2, y2] = points.at(-1)!
  const length = Math.hypot(x2 - x1, y2 - y1)
  const [ux, uy] = [(x2 - x1) / length, (y2 - y1) / length]
  const neck: Point = [x2 - ux * 0.4, y2 - uy * 0.4]
  // The tip stops short of the middle, so the piece there stays visible.
  const tip: Point = [x2 - ux * 0.08, y2 - uy * 0.08]
  const [sx, sy] = [points[1][0] - points[0][0], points[1][1] - points[0][1]]
  const start = Math.hypot(sx, sy)
  const first: Point = [points[0][0] + (sx / start) * 0.28, points[0][1] + (sy / start) * 0.28]
  const line = (through: Point[]): string => through.map((point) => point.join(' ')).join('L')
  const shaft = line([first, ...points.slice(1, -1), neck])
  const head = line([
    tip,
    [neck[0] - uy * 0.2, neck[1] + ux * 0.2],
    [neck[0] + uy * 0.2, neck[1] - ux * 0.2]
  ])
  const draw = (color: string, grow: number): string =>
    `<path d="M${shaft}" fill="none" stroke="${color}" stroke-width="${0.13 + grow}" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<path d="M${head}Z" fill="${color}" stroke="${color}" stroke-width="${0.05 + grow}" stroke-linejoin="round"/>`
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 8 8')
  svg.setAttribute('class', 'arrow')
  svg.innerHTML = `<g opacity=".95">${draw('#171717', 0.07)}${draw('#fff', 0)}</g>`
  return svg
}

const distance = (a: number, b: number): number =>
  Math.hypot((a % 8) - (b % 8), (a >> 3) - (b >> 3))

function place(element: HTMLElement, index: number): void {
  element.style.setProperty('--c', String(index % 8))
  element.style.setProperty('--r', String(index >> 3))
}

export class Board {
  readonly element: HTMLElement
  private readonly draw: (piece: string) => string
  private pieces: Map<number, Piece>
  private marks: { element: HTMLElement; index: number }[]
  private arrow: SVGSVGElement | null = null
  private badge: { element: HTMLElement; index: number; from?: number } | null = null

  constructor(element: HTMLElement, draw: (piece: string) => string) {
    this.element = element
    this.draw = draw
    const indexOf = (item: HTMLElement): number =>
      Number(item.style.getPropertyValue('--r')) * 8 + Number(item.style.getPropertyValue('--c'))
    this.pieces = new Map(
      [...element.querySelectorAll<HTMLElement>('.piece')].map((item) => [
        indexOf(item),
        { piece: item.dataset.piece!, element: item }
      ])
    )
    this.marks = [...element.querySelectorAll<HTMLElement>('.square')].map((item) => ({
      element: item,
      index: indexOf(item)
    }))
    document.addEventListener(SIDE_CHANGED, () => this.placeBadge())
  }

  /** Moves the pieces already on the board to the new position, adding and removing the rest. */
  show(position: Position): void {
    const left = new Map(this.pieces)
    const wanted: [number, string][] = []
    const next = new Map<number, Piece>()
    for (const [index, piece] of position) {
      const here = left.get(index)
      if (here?.piece === piece) {
        next.set(index, here)
        left.delete(index)
      } else wanted.push([index, piece])
    }
    for (const [index, piece] of wanted) {
      const near = [...left]
        .filter(([, candidate]) => candidate.piece === piece)
        .sort(([a], [b]) => distance(a, index) - distance(b, index))[0]
      let entry: Piece
      if (near) {
        left.delete(near[0])
        entry = near[1]
        const { element } = entry
        element.classList.add('moving')
        setTimeout(() => element.classList.remove('moving'), 300)
      } else {
        entry = { piece, element: document.createElement('div') }
        entry.element.className = 'piece'
        entry.element.dataset.piece = piece
        entry.element.innerHTML = this.draw(piece)
        this.element.append(entry.element)
      }
      place(entry.element, index)
      next.set(index, entry)
    }
    for (const { element } of left.values()) {
      element.classList.add('leaving')
      setTimeout(() => element.remove(), 200)
    }
    this.pieces = next
  }

  mark(marks: Mark[]): void {
    for (const { element } of this.marks) element.remove()
    this.marks = marks.map(([index, ...kinds]) => {
      const element = document.createElement('div')
      element.className = ['square', ...kinds.map((kind) => `square-${kind}`)].join(' ')
      place(element, index)
      this.element.prepend(element)
      return { element, index }
    })
    // The coordinates on a highlighted square turn darker.
    const lit = marks
      .filter(([, kind]) => kind === 'last' || kind === 'chosen')
      .map(([index]) => String(index))
    for (const label of this.element.querySelectorAll<HTMLElement>('.coordinate'))
      label.classList.toggle('on-mark', lit.includes(label.dataset.index!))
  }

  /** Draws an arrow from one square to another, or takes it away. */
  point(from?: number, to?: number): void {
    this.arrow?.remove()
    this.arrow = null
    if (from === undefined || to === undefined) return
    const center = (index: number): Point => [(index % 8) + 0.5, (index >> 3) + 0.5]
    const points = [center(from), center(to)]
    const [[x1, y1], [x2, y2]] = points
    const [dx, dy] = [Math.abs(x2 - x1), Math.abs(y2 - y1)]
    // A knight's move bends, the way the app draws it.
    if (dx * dy === 2) points.splice(1, 0, dx === 2 ? [x2, y1] : [x1, y2])
    this.arrow = drawArrow(points)
    this.element.append(this.arrow)
  }

  /** Puts the grade on a corner of its square, clear of an arrow coming from `from`. */
  stamp(index?: number, grade?: Grade, from?: number): void {
    this.badge?.element.remove()
    this.badge = null
    const glyph = grade && GLYPHS[grade]
    if (index === undefined || !glyph) return
    const element = document.createElement('div')
    element.className = 'badge'
    element.dataset.grade = grade
    element.innerHTML = `<span>${glyph}</span>`
    this.badge = { element, index, from }
    this.placeBadge()
    this.element.append(element)
  }

  private placeBadge(): void {
    if (!this.badge) return
    const flipped = isFlipped()
    const center = (index: number): Point => {
      const at = flipped ? 63 - index : index
      return [(at % 8) + 0.5, (at >> 3) + 0.5]
    }
    const { element, index, from = index } = this.badge
    const [x, y] = center(index)
    const [fromX, fromY] = center(from)
    const left = fromX > x && fromY < y
    element.style.left = `${(left ? Math.max(x - 0.65, -0.06) : Math.min(x + 0.22, 7.6)) * 12.5}%`
    element.style.top = `${Math.max(y - 0.62, -0.06) * 12.5}%`
  }

  pieceAt(index: number): HTMLElement | undefined {
    return this.pieces.get(index)?.element
  }

  /** The square under the pointer. */
  at(event: PointerEvent): number | null {
    const box = this.element.getBoundingClientRect()
    const column = Math.floor(((event.clientX - box.left) / box.width) * 8)
    const row = Math.floor(((event.clientY - box.top) / box.height) * 8)
    if (column < 0 || column > 7 || row < 0 || row > 7) return null
    return isFlipped() ? 63 - (row * 8 + column) : row * 8 + column
  }

  /**
   * Adds one button per square for the keyboard and screen readers. Arrow keys move between them.
   * Returns a function that reads the descriptions again, for after a move.
   */
  addKeys(describe: (index: number) => string | null, press: (index: number) => void): () => void {
    const grid = document.createElement('div')
    grid.className = 'keys'
    const buttons = Array.from({ length: 64 }, () => {
      const button = document.createElement('button')
      button.type = 'button'
      button.tabIndex = -1
      grid.append(button)
      return button
    })
    const indexOf = (cell: number): number => (isFlipped() ? 63 - cell : cell)
    const relabel = (): void =>
      buttons.forEach((button, cell) => {
        const text = describe(indexOf(cell))
        button.ariaLabel = text ?? ''
        button.ariaHidden = text ? null : 'true'
      })
    buttons[60].tabIndex = 0
    grid.addEventListener('click', (event) => {
      const cell = buttons.indexOf(event.target as HTMLButtonElement)
      if (cell >= 0) press(indexOf(cell))
    })
    grid.addEventListener('keydown', (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 }[event.key]
      const cell = buttons.indexOf(event.target as HTMLButtonElement)
      if (!step || cell < 0) return
      event.preventDefault()
      const next = cell + step
      if (next < 0 || next > 63 || (Math.abs(step) === 1 && next >> 3 !== cell >> 3)) return
      buttons[cell].tabIndex = -1
      buttons[next].tabIndex = 0
      buttons[next].focus()
    })
    this.element.append(grid)
    document.addEventListener(SIDE_CHANGED, relabel)
    relabel()
    return relabel
  }
}
