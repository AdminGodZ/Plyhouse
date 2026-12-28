import { useCallback, useEffect, useRef, useState } from 'react'
import type { ScreenshotPosition } from '../../../shared/screenshot'
import { GAMES, gameKind, type GameKind } from '../../../shared/games'
import { pictureIn, readPicture } from '@/lib/screenshot-reader'
import type { PlyhouseController } from '@/lib/controller-types'
import type { Problem } from '@/lib/problems'
import type { Side } from '../../../shared/types'

/** `bottomKnown` is set once the user has said which side is at the bottom. */
interface Opened {
  gameId: string
  position: ScreenshotPosition
  bottomKnown?: true
}

/** The open position that was read from a picture, with what the picture can get wrong. */
export interface OpenedScreenshot {
  position: ScreenshotPosition
  turn: Side
  turnKnown: boolean
  bottomKnown: boolean
  /** Null when the rules forbid that the other side moves. */
  setTurn: ((side: Side) => void) | null
  /** Puts a side at the bottom, with every piece where it is on the screen. Null when it's clear. */
  setBottom: ((side: Side) => void) | null
  /** Opens the position editor to change what was read. */
  correct: () => void
}

/** What the position editor starts from when a screenshot was misread. */
export interface Correction {
  kind: GameKind
  /** The rules can forbid it, for example because a chess king was covered. */
  fen: string
  problem?: string
  onApply: (fen: string) => Promise<unknown> | void
}

export interface Screenshots {
  /** Reads a picture and opens its position. */
  open(picture: Blob): Promise<void>
  /** It takes long enough to say so. */
  reading: boolean
  /** What was opened last, as long as nobody has moved. */
  opened: OpenedScreenshot | null
}

const NO_BOARD: Problem = {
  title: 'No board found',
  text: 'The whole board has to be visible, straight from above.',
  passing: true
}
const BROKEN_PICTURE: Problem = {
  title: 'This picture can’t be opened',
  text: 'Take a new screenshot and paste it again.',
  passing: true
}
/** Most pictures are read sooner, and then a message would only flash. */
const SLOW_MS = 400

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
  const [opened, setOpened] = useState<Opened | null>(null)
  const [reading, setReading] = useState(false)
  const latestRef = useRef(0)
  const { newStudy, setPreferences, setStartPosition, report, dismissProblem } = c

  const open = useCallback(
    async (picture: Blob) => {
      const request = ++latestRef.current
      const slow = setTimeout(() => {
        if (request === latestRef.current) setReading(true)
      }, SLOW_MS)
      const result = await readPicture(picture)
      clearTimeout(slow)
      if (request !== latestRef.current) return
      setReading(false)
      if ('problem' in result)
        return report(
          result.problem
            ? { title: 'This board can’t be read', text: result.problem, passing: true }
            : { ...BROKEN_PICTURE }
        )
      const { position } = result
      // A new object each time, so that the message shows that it tried again.
      if (!position) return report({ ...NO_BOARD })
      dismissProblem((problem) => !!problem.passing)
      const { kind = 'chess', fen, problem, bottom } = position
      const time = new Date().toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })
      const study = (fen: string): Promise<string | null> =>
        newStudy(fen, kind, `Screenshot, ${time}`)
      leave(() => {
        setPreferences({ orientation: bottom })
        if (problem) return onCorrect({ kind, fen, problem, onApply: study })
        void study(fen).then((gameId) => {
          if (gameId && request === latestRef.current) setOpened({ gameId, position })
        })
      })
    },
    [leave, newStudy, setPreferences, onCorrect, report, dismissProblem]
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
    opened &&
    c.page === 'workspace' &&
    c.mode === 'analyze' &&
    c.game.id === opened.gameId &&
    !root.children.length
      ? opened
      : null
  const change = (next: (position: ScreenshotPosition) => ScreenshotPosition): void =>
    setOpened((old) => old && { ...old, position: next(old.position) })
  const describe = ({ position, bottomKnown }: Opened): OpenedScreenshot => {
    const kind = gameKind(c.game)
    const turn = GAMES[kind].turn(root.fen)
    const other = withOtherSide(kind, root.fen)
    const { otherWay, ...thisWay } = position
    return {
      position,
      turn,
      turnKnown: position.sideKnown,
      bottomKnown: !!bottomKnown,
      setTurn:
        other &&
        ((side) => {
          if (side !== turn) setStartPosition(other.fen)
          const known = (position: ScreenshotPosition): ScreenshotPosition => ({
            ...position,
            fen: withSide(kind, position.fen, side),
            sideKnown: true,
            otherWay: position.otherWay && known(position.otherWay)
          })
          change(known)
        }),
      setBottom: otherWay
        ? (side) => {
            const turned = side !== position.bottom
            if (turned) {
              setPreferences({ orientation: side })
              setStartPosition(otherWay.fen)
            }
            setOpened(
              (old) =>
                old && {
                  ...old,
                  position: turned ? { ...otherWay, otherWay: thisWay } : position,
                  bottomKnown: true
                }
            )
          }
        : null,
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
  return { open, reading, opened: fresh && describe(fresh) }
}
