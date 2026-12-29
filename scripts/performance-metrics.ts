/** What Plyhouse may never get worse at, and when a difference counts. */
export interface Metric {
  label: string
  unit: 'ms' | 'MB' | 'KB' | ''
  /** How much of the old value a new one may be above it: more than measuring twice differs. */
  tolerance: number
  /** Differences up to this size don't matter to anybody. */
  floor: number
}

const time = (label: string, floor: number): Metric => ({
  label,
  unit: 'ms',
  tolerance: 0.15,
  floor
})

export const METRICS = {
  start: time('Start with 300 studies', 40),
  firstFreeze: time('First screenshot after a start: longest freeze of the window', 10),
  chessFreeze: time('Chess screenshot: longest freeze of the window', 10),
  chessPicture: time('Chess screenshot: until its position is open', 25),
  checkersFreeze: time('Checkers screenshot: longest freeze of the window', 10),
  checkersPicture: time('Checkers screenshot: until its position is open', 25),
  step: time('One step in a study with 1,600 moves', 1),
  letter: time('One letter in a note of that study', 1),
  analysis: time('One step with live analysis, work for the window', 5),
  redraws: {
    label: 'Redraws while the evaluation bar moves to a mate',
    unit: '',
    tolerance: 0.25,
    floor: 5
  },
  painted: {
    label: 'Areas painted during 12 moves on the board',
    unit: '',
    tolerance: 0.15,
    floor: 8
  },
  check: time('Check of a search at move 100', 0.3),
  setting: time('Change of an engine setting', 10),
  review: time('Review of 18 moves at depth 10', 150),
  hiddenEngines: {
    label: 'Engines at work while nobody can see the window',
    unit: '',
    tolerance: 0,
    floor: 0
  },
  appMemory: { label: 'Memory of the app', unit: 'MB', tolerance: 0.08, floor: 15 },
  engineMemory: { label: 'Memory of Stockfish', unit: 'MB', tolerance: 0.05, floor: 10 },
  pageSize: { label: 'Page: scripts and styles', unit: 'KB', tolerance: 0.02, floor: 5 },
  size: { label: 'Built app without engines', unit: 'KB', tolerance: 0.02, floor: 20 }
} satisfies Record<string, Metric>

export type MetricId = keyof typeof METRICS
/** Every value measured so far. */
export type Samples = Partial<Record<MetricId, number[]>>

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** What got worse. Values that the reference cannot measure have nothing to be compared with. */
export function worse(reference: Samples, current: Samples): MetricId[] {
  return (Object.keys(METRICS) as MetricId[]).filter((id) => {
    const [before, after] = [reference[id], current[id]]
    if (!before?.length || !after?.length) return false
    const { tolerance, floor } = METRICS[id]
    const [old, now] = [median(before), median(after)]
    return now - old > Math.max(floor, old * tolerance)
  })
}

/** The result as a Markdown table. */
export function table(reference: Samples | undefined, current: Samples): string {
  const bad = new Set(reference && worse(reference, current))
  const rows = (Object.keys(METRICS) as MetricId[]).map((id) => {
    const { label, unit } = METRICS[id]
    const show = (values: number[] | undefined): string => {
      if (!values?.length) return 'not measured'
      const value = median(values)
      const digits = unit && value < 100 ? 1 : 0
      return `${value.toLocaleString('en', { maximumFractionDigits: digits })} ${unit}`.trim()
    }
    const now = show(current[id])
    if (!reference) return `| ${label} | ${now} |`
    const verdict = bad.has(id) ? '**worse**' : reference[id]?.length ? 'ok' : 'new'
    return `| ${label} | ${show(reference[id])} | ${now} | ${verdict} |`
  })
  const head = reference
    ? '| | Reference | Now | |\n| --- | ---: | ---: | --- |'
    : '| | Now |\n| --- | ---: |'
  return [head, ...rows].join('\n')
}
