import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'

/**
 * The user's own engines that may start on this computer. A library can come from someone else, and
 * the engines in it are programs. So the list lies outside of the library, and a program that isn't
 * in it is asked about once.
 */
export class EngineApprovals {
  private allowed: Set<string> | undefined
  private refused = new Set<string>()
  private asking = new Map<string, Promise<boolean>>()
  constructor(
    private file: string,
    private ask: (path: string) => Promise<boolean>
  ) {}
  private list(): Set<string> {
    if (this.allowed) return this.allowed
    let paths: unknown
    try {
      paths = JSON.parse(readFileSync(this.file, 'utf8'))
    } catch {
      /* No engine was allowed yet. */
    }
    return (this.allowed = new Set(
      Array.isArray(paths) ? paths.filter((path) => typeof path === 'string') : []
    ))
  }
  /** For a program that the user has just chosen. */
  allow(path: string): void {
    this.refused.delete(path)
    if (this.list().has(path)) return
    this.list().add(path)
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file + '.tmp', JSON.stringify([...this.list()]), 'utf8')
      renameSync(this.file + '.tmp', this.file)
    } catch {
      /* Then the next start asks again. */
    }
  }
  /** Whether the program may start. Asks the user when nobody knows yet. */
  check(path: string): boolean | Promise<boolean> {
    // From where would a relative one start?
    if (!isAbsolute(path) || this.refused.has(path)) return false
    if (this.list().has(path)) return true
    const asked =
      this.asking.get(path) ??
      this.ask(path)
        .then((yes) => {
          if (yes) this.allow(path)
          else this.refused.add(path)
          return yes
        })
        .finally(() => this.asking.delete(path))
    this.asking.set(path, asked)
    return asked
  }
}
