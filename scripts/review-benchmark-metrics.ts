import type { Classification, EngineLine } from '../src/shared/types'

export function validateBinaryReference(value: unknown, plies: number): boolean[] | undefined {
  if (value === undefined) return undefined
  if (
    !Array.isArray(value) ||
    value.length !== plies ||
    value.some((entry) => typeof entry !== 'boolean')
  )
    throw new Error('Binary reference annotations must contain one boolean per ply.')
  return value
}

export function summarizeBinaryDetection(
  expected: readonly boolean[],
  actual: readonly boolean[]
): {
  comparedCount: number
  support: number
  predicted: number
  truePositives: number
  falsePositives: number
  falseNegatives: number
  precision: number | null
  recall: number | null
  f1: number | null
} {
  if (expected.length !== actual.length)
    throw new Error('Binary annotations must cover the same plies.')
  const support = expected.filter(Boolean).length
  const predicted = actual.filter(Boolean).length
  const truePositives = expected.filter((value, index) => value && actual[index]).length
  return {
    comparedCount: expected.length,
    support,
    predicted,
    truePositives,
    falsePositives: predicted - truePositives,
    falseNegatives: support - truePositives,
    precision: predicted ? truePositives / predicted : null,
    recall: support ? truePositives / support : null,
    f1: support + predicted ? (2 * truePositives) / (support + predicted) : null
  }
}

export function summarizeClassificationAgreement(
  pairs: ReadonlyArray<{ expected: Classification; actual: Classification }>
): {
  standardComparedCount: number
  meanStandardBandDistance: number | null
  severeErrors: {
    truePositive: number
    falsePositive: number
    falseNegative: number
    f1: number | null
  }
  specialFalsePositives: number
} {
  const bands = ['best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder']
  const severe = new Set<Classification>(['mistake', 'miss', 'blunder'])
  const special = new Set<Classification>(['great', 'brilliant', 'miss'])
  let count = 0
  let distance = 0
  let truePositive = 0
  let falsePositive = 0
  let falseNegative = 0
  let specialFalsePositives = 0
  for (const { expected, actual } of pairs) {
    const expectedBand = bands.indexOf(expected)
    const actualBand = bands.indexOf(actual)
    if (expectedBand >= 0 && actualBand >= 0) {
      count++
      distance += Math.abs(expectedBand - actualBand)
    }
    if (severe.has(expected) && severe.has(actual)) truePositive++
    else if (severe.has(actual)) falsePositive++
    else if (severe.has(expected)) falseNegative++
    if (special.has(actual) && actual !== expected) specialFalsePositives++
  }
  const denominator = 2 * truePositive + falsePositive + falseNegative
  return {
    standardComparedCount: count,
    meanStandardBandDistance: count ? distance / count : null,
    severeErrors: {
      truePositive,
      falsePositive,
      falseNegative,
      f1: denominator ? (2 * truePositive) / denominator : null
    },
    specialFalsePositives
  }
}

export interface EvaluationErrorSummary {
  perspective: 'white'
  unit: 'pawns'
  displayedCount: number
  comparedCount: number
  excludedEngineMateCount: number
  coverage: number | null
  meanAbsoluteError: number | null
  medianAbsoluteError: number | null
}

export function validateDisplayedWhiteEvaluations(
  value: unknown,
  plies: number
): Array<number | null> | undefined {
  if (value === undefined) return undefined
  if (
    !Array.isArray(value) ||
    value.length !== plies ||
    value.some((evaluation) => evaluation !== null && !Number.isFinite(evaluation))
  )
    throw new Error(
      'Displayed white evaluations must contain one finite pawn score or null per ply.'
    )
  return value
}

export function summarizeEvaluationErrors(
  errors: readonly number[],
  displayedCount: number,
  excludedEngineMateCount: number
): EvaluationErrorSummary {
  const sorted = [...errors].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return {
    perspective: 'white',
    unit: 'pawns',
    displayedCount,
    comparedCount: errors.length,
    excludedEngineMateCount,
    coverage: displayedCount ? errors.length / displayedCount : null,
    meanAbsoluteError: errors.length
      ? errors.reduce((total, error) => total + error, 0) / errors.length
      : null,
    medianAbsoluteError: sorted.length
      ? sorted.length % 2
        ? sorted[middle]
        : (sorted[middle - 1] + sorted[middle]) / 2
      : null
  }
}

export function compareWhiteEvaluations(
  displayed: readonly (number | null)[],
  after: readonly Pick<EngineLine, 'cp' | 'mate'>[]
): { errors: number[]; summary: EvaluationErrorSummary } {
  if (displayed.length !== after.length)
    throw new Error('Displayed evaluations and engine positions must cover the same plies.')
  const errors: number[] = []
  let displayedCount = 0
  let excludedEngineMateCount = 0
  for (const [ply, evaluation] of displayed.entries()) {
    if (evaluation === null) continue
    displayedCount++
    if (after[ply].mate !== null) {
      excludedEngineMateCount++
      continue
    }
    if (!Number.isFinite(after[ply].cp)) continue
    errors.push(Math.abs(after[ply].cp / 100 - evaluation))
  }
  return {
    errors,
    summary: summarizeEvaluationErrors(errors, displayedCount, excludedEngineMateCount)
  }
}
