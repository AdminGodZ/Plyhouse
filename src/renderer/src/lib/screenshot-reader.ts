import type { ScreenshotPosition } from '../../../shared/screenshot'

/**
 * What was read, or null when the picture shows no board. Otherwise why its board can't be read, or
 * null when the picture itself is broken.
 */
export type ScreenshotResult = { position: ScreenshotPosition | null } | { problem: string | null }
export interface ScreenshotRequest {
  id: number
  picture: Blob
}
export type ScreenshotReply = ScreenshotResult & { id: number }

/** The first picture among pasted or dropped files. */
export function pictureIn(data: DataTransfer | null): File | null {
  return [...(data?.files ?? [])].find((file) => file.type.startsWith('image/')) ?? null
}

let worker: Worker | undefined
let requests = 0
const waiting = new Map<number, (result: ScreenshotResult) => void>()

/** Starts with the first screenshot and then stays, because it keeps the networks loaded. */
function startWorker(): Worker {
  const started = new Worker(new URL('./screenshot-worker.ts', import.meta.url), { type: 'module' })
  started.addEventListener('message', ({ data }: MessageEvent<ScreenshotReply>) => {
    waiting.get(data.id)?.(data)
    waiting.delete(data.id)
  })
  started.addEventListener('error', () => {
    worker = undefined
    started.terminate()
    for (const answer of waiting.values()) answer({ problem: null })
    waiting.clear()
  })
  return started
}

/** Reads the position in a picture away from the page, which stays usable meanwhile. */
export function readPicture(picture: Blob): Promise<ScreenshotResult> {
  worker ??= startWorker()
  const request: ScreenshotRequest = { id: ++requests, picture }
  return new Promise((resolve) => {
    waiting.set(request.id, resolve)
    worker!.postMessage(request)
  })
}
