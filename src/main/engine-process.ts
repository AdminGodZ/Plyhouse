import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'

/** The longest proper line has about 16 KB. It comes from the host of CheckerBoard engines. */
const MAX_LINE = 65_536
/** How long someone's own engine may take to end after it was asked to. */
const END_MS = 1000

/** The user's own engines that still run, so that none of them outlives Plyhouse. */
const own = new Set<EngineProcess>()

export interface EngineEvents {
  /** One line of the engine's answers, without its end. */
  line: (line: string) => void
  stderr?: (text: string) => void
  /** It could not start. */
  error: (error: Error) => void
  /** It ended, or has to end. `said` is the last it wrote to its error output, or the reason. */
  exit: (said: string) => void
}

/** The program of an engine: starts it, passes on its lines and ends it. */
export class EngineProcess {
  readonly child: ChildProcessWithoutNullStreams
  private rest = ''
  private diagnostics = ''
  private ended = false
  /** Its process is gone, and the number of it can belong to another program by now. */
  private gone = false
  private grouped: boolean
  constructor(
    executable: string,
    args: string[],
    private events: EngineEvents,
    { env, group = false }: { env?: NodeJS.ProcessEnv; group?: boolean } = {}
  ) {
    // Someone's own engine can be a script around the real one. In a group of their own, all of
    // them end together. On Windows, that would open a console, and scripts don't run there anyway.
    this.grouped = group && process.platform !== 'win32'
    this.child = spawn(executable, args, {
      stdio: 'pipe',
      windowsHide: true,
      shell: false,
      detached: this.grouped,
      env
    })
    if (group) own.add(this)
    this.child.stdin.on('error', () => {})
    this.child.stderr.on('data', (data) => {
      events.stderr?.(String(data))
      this.diagnostics = (this.diagnostics + String(data)).slice(-2048)
    })
    this.child.stdout.setEncoding('utf8').on('data', (text: string) => this.read(text))
    this.child.on('error', (error) => {
      if (this.child.pid === undefined) own.delete(this)
      events.error(error)
    })
    this.child.on('exit', () => {
      // Whatever the engine started itself ends with it.
      if (this.grouped) this.kill('SIGKILL')
      this.gone = true
      own.delete(this)
      events.exit(this.diagnostics.trim())
    })
  }
  private read(text: string): void {
    let start = 0
    for (let end = text.indexOf('\n'); end >= 0 && !this.ended; end = text.indexOf('\n', start)) {
      const line = this.rest + text.slice(start, end)
      this.rest = ''
      start = end + 1
      if (line.length > MAX_LINE) return this.tooLong()
      this.events.line(line.trimEnd())
    }
    if (this.ended) return
    this.rest += text.slice(start)
    if (this.rest.length > MAX_LINE) this.tooLong()
  }
  private tooLong(): void {
    this.ended = true
    this.rest = ''
    this.events.exit('Its answer has no end.')
  }
  send(command: string): void {
    // A line break would start another command.
    if (/[\r\n]/.test(command)) throw new Error('Invalid engine command.')
    this.child.stdin.write(command + '\n')
  }
  kill(signal: NodeJS.Signals): void {
    this.ended = true
    if (this.gone) return
    if (!this.grouped || !this.child.pid) this.child.kill(signal)
    else
      try {
        process.kill(-this.child.pid, signal)
      } catch {
        /* All of them have ended. */
      }
  }
  /** Asks the engine to end, and makes it when it doesn't. */
  end(): void {
    this.kill('SIGTERM')
    if (!own.has(this)) return
    const timer = setTimeout(() => this.kill('SIGKILL'), END_MS)
    timer.unref()
    this.child.once('exit', () => clearTimeout(timer))
  }
}

/** Ends all of the user's own engines at once, also those that were already asked to. */
export function killOwnEngines(): void {
  for (const engine of own) engine.kill('SIGKILL')
}
