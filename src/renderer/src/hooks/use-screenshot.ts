import { useCallback, useEffect, useRef, useState } from 'react'
import { readScreenshot } from '../../../shared/screenshot'
import { setupPosition } from '../../../shared/game'
import { decodePicture, pictureIn } from '@/lib/screenshot-picture'
import type { PlyhouseController } from '@/lib/controller-types'
import type { Side } from '../../../shared/types'

export type ScreenshotNotice =
  | { state: 'reading' }
  | { state: 'failed'; message: string }
  /**
   * `sideKnown` is false when the picture doesn't show whose move it is. `unsure` names the squares
   * that were hard to read.
   */
  | { state: 'opened'; gameId: string; sideKnown: boolean; unsure: string[] }

/** What the position editor starts from when a screenshot was misread. */
export interface Correction {
  /** Chess rules can forbid it, for example because a king was covered. */
  fen: string
  problem?: string
  onApply: (fen: string) => Promise<unknown> | void
}

export interface Screenshots {
  notice: ScreenshotNotice | null
  dismiss(): void
  /** Reads a picture and opens its position. */
  open(picture: Blob): Promise<void>
  /** The open screenshot's position with the other side to move, or null when chess forbids it. */
  otherSide: { side: Side; fen: string } | null
  setFen(fen: string): void
  /** Opens the position editor to change what was read. */
  correct(): void
}

const NO_BOARD =
  'No chess position found in this picture. The whole board has to be visible, seen straight from above.'

function withOtherSide(fen: string): { side: Side; fen: string } | null {
  const [pieces, turn, castling] = fen.split(' ')
  const side: Side = turn === 'w' ? 'b' : 'w'
  try {
    return { side, fen: setupPosition(`${pieces} ${side} ${castling} - 0 1`) }
  } catch {
    return null
  }
}

/**
 * Opens chess positions from screenshots that are pasted or dropped anywhere in the window. `leave`
 * runs its callback once nothing, such as a live game, keeps the window from opening something else.
 */
export function useScreenshot(
  c: PlyhouseController,
  leave: (run: () => void) => void,
  onCorrect: (correction: Correction) => void
): Screenshots {
  const [notice, setNotice] = useState<ScreenshotNotice | null>(null)
  const latestRef = useRef(0)
  const { newStudy, setPreferences, setStartPosition } = c

  const open = useCallback(
    async (picture: Blob) => {
      const request = ++latestRef.current
      setNotice({ state: 'reading' })
      // Reading keeps the page busy for a moment, so show the message first.
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)))
      try {
        const position = await readScreenshot(await decodePicture(picture))
        if (request !== latestRef.current) return
        if (!position) return setNotice({ state: 'failed', message: NO_BOARD })
        const { fen, problem, sideKnown, bottom, unsure } = position
        const time = new Date().toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })
        const study = (fen: string): Promise<string | null> =>
          newStudy(fen, 'chess', `Screenshot, ${time}`)
        setNotice(null)
        leave(() => {
          setPreferences({ orientation: bottom })
          if (problem) return onCorrect({ fen, problem, onApply: study })
          void study(fen).then((gameId) => {
            if (gameId && request === latestRef.current)
              setNotice({ state: 'opened', gameId, sideKnown, unsure })
          })
        })
      } catch {
        if (request === latestRef.current)
          setNotice({ state: 'failed', message: 'This picture could not be opened.' })
      }
    },
    [leave, newStudy, setPreferences, onCorrect]
  )

  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      const picture = pictureIn(event.clipboardData)
      // Office programs copy text together with a picture of it.
      if (!picture || event.clipboardData?.getData('text/plain').trim()) return
      event.preventDefault()
      void open(picture)
    }
    const onDrag = (event: DragEvent): void => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
    }
    const onDrop = (event: DragEvent): void => {
      const picture = pictureIn(event.dataTransfer)
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
      if (picture) void open(picture)
    }
    window.addEventListener('paste', onPaste)
    window.addEventListener('dragover', onDrag)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('paste', onPaste)
      window.removeEventListener('dragover', onDrag)
      window.removeEventListener('drop', onDrop)
    }
  }, [open])

  const root = c.game.nodes[c.game.rootId]
  // Once there are moves, the position is part of a study and no longer just a reading.
  const fresh =
    notice?.state === 'opened' &&
    c.page === 'workspace' &&
    c.mode === 'analyze' &&
    c.game.id === notice.gameId &&
    !root.children.length
  const setFen = useCallback(
    (fen: string) => {
      setStartPosition(fen)
      setNotice((old) => (old?.state === 'opened' ? { ...old, sideKnown: true } : old))
    },
    [setStartPosition]
  )
  return {
    notice: notice?.state === 'opened' && !fresh ? null : notice,
    dismiss: () => setNotice(null),
    open,
    otherSide: fresh ? withOtherSide(root.fen) : null,
    setFen,
    correct: () =>
      onCorrect({
        fen: root.fen,
        onApply: (fen) => {
          setFen(fen)
          setNotice((old) => (old?.state === 'opened' ? { ...old, unsure: [] } : old))
        }
      })
  }
}
