export type GroupState = 'owned-live' | 'verified-empty' | 'unverifiable'
export class OwnedProcessGroup {
  readonly events: Record<string, unknown>[] = []
  private empty = false
  private quarantined = false
  constructor(
    readonly id: number,
    private leaderAlive: () => boolean = () => false
  ) {
    if (!Number.isInteger(id) || id <= 1 || id === process.pid)
      throw new Error('Invalid owned detached child group')
  }
  probe(): GroupState {
    if (this.empty) return 'verified-empty'
    try {
      process.kill(-this.id, 0)
      return 'owned-live'
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ESRCH') {
        this.empty = true
        this.events.push({
          kind: 'permanently-revoked-after-empty',
          group: this.id,
          atUTC: new Date().toISOString()
        })
        return 'verified-empty'
      }
      this.events.push({
        kind: 'probe-unverifiable',
        code,
        atUTC: new Date().toISOString()
      })
      return 'unverifiable'
    }
  }
  signal(how: NodeJS.Signals): void {
    // Completed unverifiable cleanup remains quarantined. A dead leader's
    // numeric group cannot be signaled later solely on the basis of kill(0).
    if (this.quarantined && !this.leaderAlive()) return
    // Only the original detached spawn handle supplies this ID. Never messages.
    // Empty revokes ownership permanently, including after late acknowledgments.
    if (this.probe() !== 'owned-live') return
    try {
      process.kill(-this.id, how)
      this.events.push({
        kind: 'signal',
        group: this.id,
        how,
        atUTC: new Date().toISOString()
      })
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ESRCH') this.empty = true
      this.events.push({
        kind: 'signal-returned',
        group: this.id,
        how,
        code,
        atUTC: new Date().toISOString()
      })
    }
  }
  quarantine(): void {
    this.quarantined = true
  }
}
