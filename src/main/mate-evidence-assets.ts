import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { engineTransport } from './uci'
import type { EngineProfile } from '../shared/types'
export interface EvidenceAsset {
  path: string
  sha256: string
}
export interface EvidenceSnapshot {
  profileSHA256: string
  assets: EvidenceAsset[]
}
export const profileHash = (profile: EngineProfile): string =>
  createHash('sha256').update(JSON.stringify(profile)).digest('hex')
export async function snapshotBackend(
  profile: EngineProfile,
  bundledPath: string,
  runtime: string,
  utility: string,
  signal?: AbortSignal
): Promise<EvidenceSnapshot> {
  const scope = new AbortController(),
    timer = setTimeout(() => scope.abort(), 5000)
  const abort = (): void => scope.abort()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) scope.abort()
  try {
    const transport = engineTransport(profile, bundledPath, runtime)
    const files = [
      ...new Set([
        transport.executable,
        runtime,
        ...transport.args.flatMap((script) => [script, script.replace(/\.js$/, '.wasm')]),
        utility
      ])
    ]
    const assets: EvidenceAsset[] = []
    for (const file of files) {
      if (scope.signal.aborted) throw new Error('Backend snapshot cancelled')
      const size = await stat(file)
      if (!size.isFile() || size.size > 512 * 1024 * 1024)
        throw new Error('Unsupported backend asset size/type')
      const sha = createHash('sha256')
      for await (const chunk of createReadStream(file, { signal: scope.signal })) sha.update(chunk)
      assets.push({ path: resolve(file), sha256: sha.digest('hex') })
    }
    return { profileSHA256: profileHash(profile), assets }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}
