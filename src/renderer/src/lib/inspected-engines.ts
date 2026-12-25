import type { EngineProfile } from '../../../shared/types'

/**
 * Engine options read by starting the engine, kept for the session. Reading them takes a moment,
 * so the engine settings dialog shows these at once instead of filling in after it opens.
 */
const inspected = new Map<string, EngineProfile>()

export function inspectedEngine(id: string): EngineProfile | undefined {
  return inspected.get(id)
}

export function rememberInspected(profile: EngineProfile): void {
  inspected.set(profile.id, profile)
}

export function forgetInspected(id: string): void {
  inspected.delete(id)
}
