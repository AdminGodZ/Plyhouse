import { useCallback, useEffect, useRef, useState } from 'react'
import {
  UnsupportedBoard,
  readScreenshot,
  type ScreenshotPosition
} from '../../../shared/screenshot'
import { GAMES, gameKind, type GameKind } from '../../../shared/games'
import { decodePicture, pictureIn } from '@/lib/screenshot-picture'
import type { PlyhouseController } from '@/lib/controller-types'
import type { Side } from '../../../shared/types'

export type ScreenshotNotice =
  | { state: 'reading' }
  | { state: 'failed'; message: string }
  /** `turned` is set once the user has said which side is at the bottom. */
  | { state: 'opened'; gameId: string; position: ScreenshotPosition; turned?: true }

/** What the position editor starts from when a screenshot was misread. */
export interface Correction {
  kind: GameKind
  /** The rules can forbid it, for example because a chess king was covered. */
  fen: string
  problem?: string
  onApply: (fen: string) => Promise<unknown> | void
}

export interface Screenshots {
  notice: ScreenshotNotice | null
  dismiss(): void
  /** Reads a picture and opens its position. */
  open(picture: Blob): Promise<void>
  /** The open screenshot's position with the other side to move, or null when the rules forbid it. */
  otherSide: { side: Side; fen: string } | null
  /** Puts the other side at the bottom, with every piece where it is on the screen. */
  turnRound(): void
  switchSide(): void
  /** Opens the position editor to change what was read. */
  correct(): void
}

const NO_BOARD =
  'No chess or checkers position found in this picture. The whole board has to be visible, seen straight from above.'

function withSide(kind: GameKind, fen: string, side: Side): string {
  if (kind === 'checkers') return side.toUpperCase() + fen.slice(1)
  const [pieces, , castling] = fen.split(' ')
  return `${pieces} ${side} ${castling} - 0 1`
}

function withOtherSide(kind: GameKind, fen: string): { side: Side; fen: string } | null {
  const rules = GAMES[kind]
  const side: Side = rules.turn(fen) === 'w' ? 'b' : 'w'
  try {
    return { side, fen: rules.setupPosition(withSide(kind, fen, side)) }
  } catch {
    return null
  }
}

/**
 * Opens positions from screenshots that are pasted or dropped anywhere in the window. `leave` runs
 * its callback once nothing, such as a live game, keeps the window from opening something else.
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
        const { kind = 'chess', fen, problem, bottom } = position
        const time = new Date().toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })
        const study = (fen: string): Promise<string | null> =>
          newStudy(fen, kind, `Screenshot, ${time}`)
        setNotice(null)
        leave(() => {
          setPreferences({ orientation: bottom })
          if (problem) return onCorrect({ kind, fen, problem, onApply: study })
          void study(fen).then((gameId) => {
            if (gameId && request === latestRef.current)
              setNotice({ state: 'opened', gameId, position })
          })
        })
      } catch (error) {
        if (request !== latestRef.current) return
        const known = error instanceof UnsupportedBoard
        const message = known ? error.message : 'This picture could not be opened.'
        setNotice({ state: 'failed', message })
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

  const kind = gameKind(c.game)
  const root = c.game.nodes[c.game.rootId]
  // Once there are moves, the position is part of a study and no longer just a reading.
  const fresh =
    notice?.state === 'opened' &&
    c.page === 'workspace' &&
    c.mode === 'analyze' &&
    c.game.id === notice.gameId &&
    !root.children.length
  const otherSide = fresh ? withOtherSide(kind, root.fen) : null
  const change = (next: (position: ScreenshotPosition) => ScreenshotPosition): void =>
    setNotice((old) => (old?.state === 'opened' ? { ...old, position: next(old.position) } : old))
  return {
    notice: notice?.state === 'opened' && !fresh ? null : notice,
    dismiss: () => setNotice(null),
    open,
    otherSide,
    switchSide: () => {
      if (!otherSide) return
      setStartPosition(otherSide.fen)
      const known = (position: ScreenshotPosition): ScreenshotPosition => ({
        ...position,
        fen: withSide(kind, position.fen, otherSide.side),
        sideKnown: true,
        otherWay: position.otherWay && known(position.otherWay)
      })
      change(known)
    },
    turnRound: () => {
      if (notice?.state !== 'opened' || !notice.position.otherWay) return
      const { otherWay, ...position } = notice.position
      setPreferences({ orientation: otherWay.bottom })
      setStartPosition(otherWay.fen)
      setNotice({ ...notice, position: { ...otherWay, otherWay: position }, turned: true })
    },
    correct: () =>
      onCorrect({
        kind,
        fen: root.fen,
        onApply: (fen) => {
          setStartPosition(fen)
          const right = { fen, sideKnown: true, unsure: [], otherWay: undefined, held: undefined }
          change((position) => ({ ...position, ...right }))
        }
      })
  }
}
