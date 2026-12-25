const calm = matchMedia('(prefers-reduced-motion: reduce)')

export const isCalm = (): boolean => calm.matches

/** Waits, unless the visitor asked for less motion. */
export const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, isCalm() ? 0 : ms))
