import { randomUUID, createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { profileHash } from './mate-evidence-assets'
import type { SearchResult, EngineOption } from '../shared/types'
import { UciEngine, type UciTraceEvent } from './uci'
import { summarizeConfirmation, CONFIRMATION_NODES, type UtilityJob } from './mate-evidence-core'
const job = JSON.parse(Buffer.from(process.argv[2], 'base64').toString('utf8')) as UtilityJob
let engine: UciEngine | null = null,
  outcome: string | null = null
let result: SearchResult | null = null
let closed: {
  pid?: number
  code: number | null
  signal: string | null
} | null = null
let outputBytes = 0
const trace: UciTraceEvent[] = [],
  startedAtUTC = new Date().toISOString()
const send = (value: Record<string, unknown>): void => {
  if (process.connected) process.send?.({ ...value, attemptToken: job.attemptToken })
}
const abort = (reason: string): void => {
  outcome ||= reason
  engine?.dispose()
}
process.on('message', (message) => {
  if (
    (message as { type?: string; attemptToken?: string })?.type === 'cancel' &&
    (message as { attemptToken?: string }).attemptToken === job.attemptToken
  )
    abort('cancelled')
})
process.on('SIGTERM', () => abort(Date.now() >= job.abortAtEpochMs ? 'timeout' : 'cancelled'))
process.on('disconnect', () => {
  abort('parent-disconnected')
  setTimeout(
    () => {
      engine?.hardTerminate()
      process.exit(124)
    },
    Math.max(0, Math.min(500, job.hardAtEpochMs - Date.now()))
  )
})
const soft = setTimeout(() => abort('timeout'), Math.max(0, job.abortAtEpochMs - Date.now()))
const hard = setTimeout(
  () => {
    outcome ||= 'timeout'
    engine?.hardTerminate()
    setTimeout(() => process.exit(124), 20)
  },
  Math.max(0, job.hardAtEpochMs - Date.now())
)
async function main(): Promise<void> {
  let identity: unknown = null,
    transport: unknown = null
  try {
    if (Date.now() >= job.abortAtEpochMs) {
      outcome = 'timeout-startup'
      return
    }
    if (job.snapshot) {
      if (profileHash(job.profile) !== job.snapshot.profileSHA256)
        throw new Error('Immutable profile mismatch')
      for (const asset of job.snapshot.assets) {
        if (Date.now() >= job.abortAtEpochMs) {
          outcome = 'timeout-startup'
          return
        }
        if (createHash('sha256').update(readFileSync(asset.path)).digest('hex') !== asset.sha256)
          throw new Error('Backend asset changed since primary review')
      }
    }
    engine = new UciEngine(job.profile, job.bundledPath, job.runtime, (event) => {
      outputBytes += Buffer.byteLength(event.text)
      if (outputBytes <= 1048576) {
        trace.push(event)
        send({ type: 'trace', event })
      } else abort('adverse-output-limit')
    })
    send({
      type: 'engine-spawn',
      enginePid: engine.processId(),
      utilityPid: process.pid
    })
    transport = engine.transportInfo()
    send({ type: 'transport', value: transport })
    const info = await engine.inspect()
    identity = info
    const option = (name: string): EngineOption | undefined =>
      info.options.find((x) => x.name === name)
    const hash = Number(job.profile.options.Hash),
      threads = Number(job.profile.options.Threads)
    const singleBuild = job.profile.bundled && /-single\.js$/.test(job.bundledPath)
    const compatible =
      /^Stockfish\s+(?:19|[2-9]\d)\b/i.test(info.name) &&
      option('Hash')?.type === 'spin' &&
      hash >= (option('Hash')?.min || 0) &&
      hash <= (option('Hash')?.max || 0) &&
      threads === 1 &&
      ((option('Threads')?.type === 'spin' &&
        (option('Threads')?.min || 0) <= 1 &&
        (option('Threads')?.max || 0) >= 1) ||
        (!option('Threads') && singleBuild)) &&
      option('MultiPV')?.type === 'spin' &&
      option('UCI_ShowWDL')?.type === 'check'
    if (!compatible) {
      outcome = 'skipped-unsupported'
      return
    }
    if (outcome) return
    result = await engine.search(
      {
        id: randomUUID(),
        engineId: job.profile.id,
        channel: 'review',
        fen: job.frame.parentFen,
        depth: 14,
        nodes: CONFIRMATION_NODES,
        multiPV: 1,
        searchMoves: [job.frame.move],
        history: job.frame.history
      },
      job.profile,
      () => {}
    )
    if (!outcome) closed = await engine.closeGracefully()
  } catch (error) {
    outcome ||= 'error'
    send({ type: 'utility-error', message: String(error) })
  } finally {
    if (engine && !closed) {
      engine.dispose()
      closed = await engine.waitClosed()
    }
    if (closed) send({ type: 'engine-close', closed, utilityPid: process.pid })
    clearTimeout(soft)
    clearTimeout(hard)
    const evidence = summarizeConfirmation(job, result, trace, outcome, {
      identity,
      transport,
      closed,
      utilityStartedAtUTC: startedAtUTC,
      utilityCompletedAtUTC: new Date().toISOString(),
      chargedAtUTC: job.chargedAtUTC
    })
    if (process.connected)
      await new Promise<void>((resolve) =>
        process.send?.({ type: 'result', evidence, attemptToken: job.attemptToken }, () =>
          resolve()
        )
      )
    process.exit(0)
  }
}
main().catch((error) => {
  console.error(error)
  engine?.hardTerminate()
  process.exit(1)
})
