/** An id for a request to the main process. */
export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

const FULL = 'The disk is full. Make some room, then try again.'
const FORBIDDEN = 'Plyhouse isn’t allowed to use this file or folder.'
/** What the system's error codes mean to somebody who uses a computer. */
const SYSTEM_ERRORS = new Map([
  ['ENOSPC', FULL],
  ['EDQUOT', FULL],
  ['EACCES', FORBIDDEN],
  ['EPERM', FORBIDDEN],
  ['EROFS', 'This disk can only be read, not written.'],
  ['ENOENT', 'The file or folder isn’t there any more.'],
  ['EBUSY', 'Another program is using the file.'],
  ['EIO', 'The disk doesn’t answer as it should.']
])
/** What is wrong with a position, where the rules of chess.js say it for programmers. */
const POSITION_ERRORS = new Map([
  ['missing white king', 'White has no king.'],
  ['missing black king', 'Black has no king.'],
  ['too many white kings', 'White has more than one king.'],
  ['too many black kings', 'Black has more than one king.'],
  ['some pawns are on the edge rows', 'Pawns can’t stand on the first or the last row.']
])

/** The same reason in words that help somebody who didn't write the program. */
function inPlainWords(reason: string): string {
  const system = SYSTEM_ERRORS.get(/\b(E[A-Z]{2,})\b/.exec(reason)?.[1] ?? '')
  if (system) {
    const engine = /^(.* could not start): /.exec(reason)?.[1]
    return engine ? `${engine}. ${system}` : system
  }
  const position = /^(?:Invalid FEN(?: ".*")?|Illegal position): (.*)$/s.exec(reason)?.[1] ?? reason
  const known = POSITION_ERRORS.get(position)
  if (known || position === reason) return known ?? reason
  const sentence = position.replace(/\.?$/, '.')
  return /^(?:black|white|a (?:black|white)) /i.test(sentence)
    ? sentence[0].toUpperCase() + sentence.slice(1)
    : `This FEN has a mistake: ${sentence}`
}

/** What went wrong, without Electron's own words before an error from the main process. */
export function messageOf(error: unknown): string {
  return inPlainWords(
    (error instanceof Error ? error.message : String(error)).replace(
      /^Error invoking remote method '[^']*': (?:\w*Error: )?/,
      ''
    )
  )
}

export function isCancelled(error: unknown): boolean {
  return /cancel/i.test(messageOf(error))
}
