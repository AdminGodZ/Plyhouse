import { fork, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { bundledEnginePath } from './bundled-engines'
import { OwnedProcessGroup } from './owned-process-group'
import { object, validTrace, wireResult } from './mate-evidence-wire'
import { engineTransport } from './uci'
import type { SearchResult } from '../shared/types'
import { profileHash } from './mate-evidence-assets'
import {
  selectFirstEligible,
  summarizeConfirmation,
  ABORT_MS,
  HARD_MS,
  HARD_KILL_MS,
  CONFIRMATION_NODES,
  type UtilityJob
} from './mate-evidence-core'
import type { UciTraceEvent } from './uci'
import type { GameDocument, ReviewReport, EngineProfile } from '../shared/types'
export interface ControllerOptions {
  utilityScript: string
  // PRIVATE harness only. Omit for a compiled packaged utility.
  tsxLoader?: string
  cwd: string
  runtime?: string
  snapshot?: import('./mate-evidence-assets').EvidenceSnapshot
  snapshotRequired?: boolean
  blockedReason?: string
  onLease?: (pid: number | null) => void
}
/** Whether this computer and engine can confirm a checkmate after the review. */
export function confirmationSupported(profile: EngineProfile): boolean {
  return process.platform !== 'win32' && Number(profile.options.Threads) === 1
}
export class MateEvidenceController {
  private ownedGroups = new Set<OwnedProcessGroup>()
  private used = false
  private disposed = false
  private cancelActive: (() => void) | null = null
  constructor(private options: ControllerOptions) {}
  cancel(): void {
    this.disposed = true
    this.cancelActive?.()
  }
  /** Synchronous kill syscalls are required before the Electron host exits. */
  dispose(): void {
    this.cancel()
    for (const group of this.ownedGroups) group.signal('SIGKILL')
  }
  get hasRetainedCleanup(): boolean {
    const previouslyOwned = this.ownedGroups.size
    for (const group of this.ownedGroups)
      if (group.probe() === 'verified-empty') this.ownedGroups.delete(group)
    if (previouslyOwned && !this.ownedGroups.size) {
      try {
        this.options.onLease?.(null)
      } catch {
        /* Cleanup is verified; a failed observer cannot undo ownership state. */
      }
    }
    return this.ownedGroups.size > 0
  }
  async confirm(
    game: GameDocument,
    primary: ReviewReport,
    profile: EngineProfile,
    fullBundledPath: string,
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> {
    const start = performance.now(),
      epoch = Date.now(),
      original = createHash('sha256').update(JSON.stringify(primary)).digest('hex')
    let sourceFrame: import('./mate-evidence-core').ConfirmationFrame | null = null
    const wrap = (confirmation: unknown, budget: unknown): Record<string, unknown> => {
      if (createHash('sha256').update(JSON.stringify(primary)).digest('hex') !== original)
        throw new Error('Primary review mutated')
      return {
        sourceFrame,
        primaryReport: primary,
        primaryReportSHA256: original,
        primaryUnchanged: true,
        confirmation,
        budget,
        gradePromotionAllowed: false
      }
    }
    if (this.disposed || signal?.aborted)
      return wrap(
        { status: 'cancelled-before-launch' },
        { attempts: this.used ? 1 : 0, requestedNodesCharged: this.used ? CONFIRMATION_NODES : 0 }
      )
    if (profile.id !== primary.engineId)
      return wrap(
        {
          status: 'skipped-unsupported',
          reason: 'Unsupported process supervision or profile mismatch; no fallback'
        },
        { attempts: this.used ? 1 : 0, requestedNodesCharged: this.used ? CONFIRMATION_NODES : 0 }
      )
    let frame
    try {
      frame = selectFirstEligible(game, primary, start + ABORT_MS)
      sourceFrame = frame
    } catch (error) {
      if (performance.now() - start >= ABORT_MS) this.used = true
      return wrap(
        {
          status: this.used ? 'timeout-selection' : 'invalid-primary-provenance',
          reason: String(error),
          uncertainty: true
        },
        { attempts: this.used ? 1 : 0, requestedNodesCharged: this.used ? CONFIRMATION_NODES : 0 }
      )
    }
    if (!frame)
      return wrap(
        { status: 'not-eligible' },
        { attempts: 0, requestedNodesCharged: 0, wallMs: performance.now() - start }
      )
    if (this.options.blockedReason)
      return wrap(
        { status: 'skipped-unsupported', reason: this.options.blockedReason },
        {
          attempts: this.used ? 1 : 0,
          requestedNodesCharged: this.used ? CONFIRMATION_NODES : 0,
          wallMs: performance.now() - start
        }
      )
    if (!confirmationSupported(profile))
      return wrap(
        {
          status: 'skipped-unsupported',
          reason:
            'Confirmation requires Unix owned-group supervision and selected Threads 1; no fallback'
        },
        {
          attempts: this.used ? 1 : 0,
          requestedNodesCharged: this.used ? CONFIRMATION_NODES : 0,
          wallMs: performance.now() - start
        }
      )
    if (
      (this.options.snapshotRequired && !this.options.snapshot) ||
      (this.options.snapshot && this.options.snapshot.profileSHA256 !== profileHash(profile))
    )
      return wrap(
        {
          status: 'skipped-unsupported',
          reason: 'Immutable primary backend snapshot unavailable or changed'
        },
        {
          attempts: this.used ? 1 : 0,
          requestedNodesCharged: this.used ? CONFIRMATION_NODES : 0,
          wallMs: performance.now() - start
        }
      )
    if (this.used)
      return wrap(
        { status: 'not-run-budget', nodeId: frame.nodeId, ply: frame.ply },
        { attempts: 1, requestedNodesCharged: CONFIRMATION_NODES }
      )
    if (
      (profile.bundled && !['stockfish', 'stockfish-lite'].includes(profile.id)) ||
      (!profile.bundled && (!profile.path || profile.reviewBackend !== 'native-stockfish'))
    )
      return wrap(
        {
          status: 'skipped-unsupported',
          reason: 'Selected backend cannot use this factory without fallback'
        },
        { attempts: this.used ? 1 : 0, requestedNodesCharged: this.used ? CONFIRMATION_NODES : 0 }
      )
    this.used = true
    if (signal?.aborted || performance.now() - start >= ABORT_MS)
      return wrap(
        { status: 'cancelled-or-timeout-selection', uncertainty: true },
        { attempts: 1, requestedNodesCharged: CONFIRMATION_NODES }
      )
    const job: UtilityJob = {
      frame,
      profile: structuredClone(profile),
      bundledPath: bundledEnginePath(fullBundledPath, profile),
      runtime: this.options.runtime || process.execPath,
      snapshot: this.options.snapshot,
      attemptToken: randomUUID(),
      chargedAtUTC: new Date().toISOString(),
      abortAtEpochMs: epoch + ABORT_MS,
      hardAtEpochMs: epoch + HARD_KILL_MS
    }
    const input = Buffer.from(JSON.stringify(job)).toString('base64')
    if (input.length > 131072)
      return wrap(
        {
          status: 'skipped-unsupported',
          reason: 'Frame exceeds bounded transport size'
        },
        { attempts: 1, requestedNodesCharged: CONFIRMATION_NODES }
      )
    const trace: UciTraceEvent[] = [],
      metadata: Record<string, unknown> = { attemptToken: job.attemptToken }
    let group: OwnedProcessGroup | null = null,
      child: ChildProcess | null = null,
      utilityClosed = false,
      spawnConfirmed = false,
      final: { result: SearchResult | null; outcome: string | null; identity: unknown } | null =
        null,
      outcome: string | null = null
    let outputBytes = 0,
      enginePid: number | null = null,
      engineCloseAcknowledged = false,
      hardKillIssued = false,
      cleanupVerified = false,
      finished = false
    const timers: ReturnType<typeof setTimeout>[] = []
    const escalate = (): void => {
      if (finished) return
      hardKillIssued = true
      group?.signal('SIGKILL')
    }
    const cancel = (reason: string): void => {
      if (finished) return
      outcome ||= reason
      if (child?.connected) child.send({ type: 'cancel', attemptToken: job.attemptToken }, () => {})
      group?.signal('SIGTERM')
      timers.push(
        setTimeout(escalate, Math.max(0, Math.min(250, HARD_KILL_MS - (performance.now() - start))))
      )
    }
    const onAbort = (): void => {
      this.disposed = true
      cancel('cancelled')
    }
    this.cancelActive = () => cancel('cancelled')
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      child = fork(this.options.utilityScript, [input], {
        cwd: this.options.cwd,
        execPath: this.options.runtime || process.execPath,
        execArgv: this.options.tsxLoader ? ['--import', this.options.tsxLoader] : [],
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        detached: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
      })
      if (child.pid) {
        const ownedChild = child
        group = new OwnedProcessGroup(
          child.pid,
          () => ownedChild.exitCode === null && ownedChild.signalCode === null
        )
        this.ownedGroups.add(group)
        metadata.utilityPid = child.pid
        metadata.utilityProcessGroup = child.pid
        // Lease callback is invoked only after supervision listeners/timers exist.
      }
      timers.push(
        setTimeout(() => cancel('timeout'), Math.max(0, ABORT_MS - (performance.now() - start)))
      )
      timers.push(
        setTimeout(
          () => {
            outcome ||= 'timeout'
            escalate()
          },
          Math.max(0, HARD_KILL_MS - (performance.now() - start))
        )
      )
      child.on('message', (message) => {
        if (finished) return
        const m = object(message)
        if (!m || typeof m.type !== 'string') {
          cancel('invalid-utility-message')
          return
        }
        if (m.attemptToken !== job.attemptToken) {
          metadata.rejectedTokenMessages = Number(metadata.rejectedTokenMessages || 0) + 1
          return
        }
        if (m.type === 'engine-spawn') {
          if (
            !enginePid &&
            m.utilityPid === group?.id &&
            Number.isInteger(m.enginePid) &&
            Number(m.enginePid) > 1 &&
            m.enginePid !== process.pid &&
            m.enginePid !== group?.id
          ) {
            enginePid = Number(m.enginePid)
            metadata.engineSpawnReceipt = {
              pid: enginePid,
              utilityPid: m.utilityPid
            }
          } else metadata.rejectedSpawnReceipts = Number(metadata.rejectedSpawnReceipts || 0) + 1
        }
        if (m.type === 'engine-close') {
          const ack = object(m.closed)
          if (
            enginePid &&
            m.utilityPid === group?.id &&
            ack?.pid === enginePid &&
            (ack.code === null || Number.isSafeInteger(ack.code)) &&
            (ack.signal === null || (typeof ack.signal === 'string' && ack.signal.length < 30))
          ) {
            engineCloseAcknowledged = true
            metadata.engineCloseAcknowledgment = ack
          } else
            metadata.rejectedCloseAcknowledgments =
              Number(metadata.rejectedCloseAcknowledgments || 0) + 1
        }
        if (m.type === 'trace') {
          if (!validTrace(m.event)) {
            cancel('invalid-utility-trace')
            return
          }
          outputBytes += Buffer.byteLength(m.event.text)
          if (outputBytes <= 1048576) trace.push(m.event)
          else cancel('adverse-output-limit')
        }
        if (m.type === 'transport') {
          const actual = object(m.value),
            expected = engineTransport(job.profile, job.bundledPath, job.runtime)
          if (
            !actual ||
            actual.executable !== expected.executable ||
            JSON.stringify(actual.args) !== JSON.stringify(expected.args) ||
            actual.electronRunAsNode !== expected.electronRunAsNode
          ) {
            cancel('invalid-utility-transport')
            return
          }
          metadata.transport = {
            executable: actual.executable,
            args: expected.args,
            electronRunAsNode: expected.electronRunAsNode
          }
        }
        if (m.type === 'utility-error')
          metadata.utilityError =
            typeof m.message === 'string' ? m.message.slice(0, 2000) : 'Malformed utility error'
        if (m.type === 'result' && m.evidence) {
          try {
            final = wireResult(m.evidence, job)
          } catch (error) {
            metadata.invalidUtilityResult = String(error)
            cancel('invalid-utility-result')
          }
          metadata.resultReceivedAfterFailure = !!outcome
        }
      })
      const diagnostic = (value: unknown): void => {
        metadata.utilityDiagnostics = (
          String(metadata.utilityDiagnostics || '') + String(value)
        ).slice(-10000)
      }
      child.stdout?.on('data', diagnostic)
      child.stderr?.on('data', diagnostic)
      child.once('spawn', () => {
        spawnConfirmed = true
      })
      child.once('exit', (code, childSignal) => {
        metadata.utilityExitObserved = { code, signal: childSignal }
        if (code !== 0 || childSignal || !final || !engineCloseAcknowledged)
          cancel('error-utility-exit-or-missing-close')
      })
      child.once('error', (error) => {
        metadata.spawnError = String(error)
        utilityClosed = !child?.pid
        cancel('error-spawn')
      })
      child.once('close', (code, childSignal) => {
        utilityClosed = true
        metadata.utilityExit = { code, signal: childSignal }
        if (code !== 0 || childSignal || !final || !engineCloseAcknowledged)
          cancel('error-utility-exit-or-missing-close')
      })
      try {
        this.options.onLease?.(child.pid || null)
      } catch (error) {
        metadata.leaseCallbackError = String(error)
        cancel('error-lease-callback')
      }
      while (performance.now() - start < HARD_MS - 50) {
        const state =
          !spawnConfirmed && !utilityClosed
            ? 'unverifiable'
            : group?.probe() || (utilityClosed ? 'verified-empty' : 'unverifiable')
        if (utilityClosed && state === 'verified-empty') {
          cleanupVerified = true
          break
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 10))
      }
      if (!cleanupVerified) {
        group?.quarantine()
        outcome = 'cleanup-unverified'
        metadata.leaseRetained = !!group
      }
      if (!outcome && !engineCloseAcknowledged) outcome = 'error-missing-close-acknowledgment'
      metadata.engineCloseAcknowledged = engineCloseAcknowledged
      metadata.groupEmptyVerified = cleanupVerified
      metadata.groupEvents = group?.events || []
      metadata.cleanupVerified = cleanupVerified
      metadata.cleanupDeadlineMet = cleanupVerified && performance.now() - start <= HARD_MS
      metadata.actualConfirmationWallMs = performance.now() - start
      metadata.completedAtUTC = new Date().toISOString()
      metadata.chargedAtUTC = job.chargedAtUTC
      metadata.controllerStartedAtUTC = new Date(epoch).toISOString()
      // Reconstruct evidence in the parent from validated result + parent-owned trace.
      const validatedFinal = final as ReturnType<typeof wireResult> | null
      metadata.identity = validatedFinal?.identity || null
      metadata.closed = metadata.engineCloseAcknowledgment || null
      const evidence = summarizeConfirmation(
        job,
        validatedFinal?.result || null,
        trace,
        outcome || validatedFinal?.outcome || (validatedFinal ? null : 'error-no-result'),
        metadata
      )
      evidence.supervision = metadata
      return wrap(evidence, {
        attempts: 1,
        requestedNodesCharged: CONFIRMATION_NODES,
        wallMs: performance.now() - start,
        abortMs: ABORT_MS,
        hardCleanupMs: HARD_MS,
        hardKillIssued,
        retries: 0,
        primaryWallTimeExcluded: true
      })
    } catch (error) {
      outcome ||= 'error-controller'
      metadata.controllerError = String(error).slice(0, 2000)
      group?.signal('SIGKILL')
      if (!group) cleanupVerified = true
      while (!cleanupVerified && performance.now() - start < HARD_MS - 50) {
        if (utilityClosed && group?.probe() === 'verified-empty') cleanupVerified = true
        else await new Promise<void>((resolve) => setTimeout(resolve, 10))
      }
      if (!cleanupVerified) {
        group?.quarantine()
        metadata.leaseRetained = !!group
        outcome = 'cleanup-unverified'
      }
      metadata.cleanupVerified = cleanupVerified
      metadata.groupEmptyVerified = cleanupVerified
      metadata.cleanupDeadlineMet = cleanupVerified && performance.now() - start <= HARD_MS
      metadata.groupEvents = group?.events || []
      return wrap(summarizeConfirmation(job, null, trace, outcome, metadata), {
        attempts: 1,
        requestedNodesCharged: CONFIRMATION_NODES,
        wallMs: performance.now() - start,
        abortMs: ABORT_MS,
        hardCleanupMs: HARD_MS,
        hardKillIssued,
        retries: 0,
        primaryWallTimeExcluded: true
      })
    } finally {
      finished = true
      for (const timer of timers) clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      this.cancelActive = null
      if (cleanupVerified) {
        if (group) this.ownedGroups.delete(group)
        try {
          this.options.onLease?.(null)
        } catch (error) {
          metadata.leaseReleaseError = String(error)
        }
      }
      // Unknown cleanup remains leased. Never send delayed signals after return.
    }
  }
}
