import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronRight, FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import type { PlyhouseController } from '@/lib/controller-types'
import { inDialog, importProblem, type Problem } from '@/lib/problems'
import { pictureIn } from '@/lib/screenshot-reader'
import { movesText, resultText } from '@/lib/study-text'
import { GAMES, gameKind, type GameKind } from '../../../../shared/games'
import { mainline } from '../../../../shared/game'
import { MAX_GAME_TEXT } from '../../../../shared/game-file'
import { importGame } from '../../../../shared/import-game'
import { playerName, withCountry, withKnownCountries, withRating } from '../../../../shared/players'
import type { GameDocument } from '../../../../shared/types'
import { messageOf } from '@/lib/requests'
import { BoardThumbnail } from './BoardThumbnail'
import { ProblemNote } from './Message'
import { PlayerTable } from './PlayerDetails'

const TOO_LONG = 'Choose a game or position file smaller than 2 MB.'
const PASTE_KEYS = window.api?.platform === 'darwin' ? ['⌘', 'V'] : ['Ctrl', 'V']

/** The game that was found, before it opens. */
function Found({ game }: { game: GameDocument }): React.JSX.Element {
  const kind = gameKind(game)
  const rules = GAMES[kind]
  const { moves, last, end } = useMemo(() => {
    const moves = mainline(game)
    const last = moves.at(-1) ?? game.nodes[game.rootId]
    // Players and results come from the file. A mate on the board says more than "White won".
    const end = rules.outcome(game, last.id)?.reason ?? resultText(kind, game.headers.Result)
    return { moves: moves.length, last, end }
  }, [game, kind, rules])
  return (
    <>
      <BoardThumbnail kind={kind} fen={last.fen} />
      <div className="min-w-0">
        <h3 title={game.title}>{game.title}</h3>
        <p>
          {movesText(moves)}
          {end
            ? `, ${end.replace(/^Draw/, 'draw')}`
            : moves
              ? ''
              : `, ${rules.turn(last.fen) === 'w' ? 'White' : 'Black'} to move`}
        </p>
      </div>
    </>
  )
}

export function ImportGame({
  c,
  kind,
  close,
  onLibrary,
  onPicture,
  reading
}: {
  c: PlyhouseController
  kind: GameKind
  close: () => void
  onLibrary: () => void
  onPicture: (picture: Blob) => void
  /** A picture is being read, for longer than usual. */
  reading: boolean
}): React.JSX.Element {
  const [text, setText] = useState('')
  const [typing, setTyping] = useState(false)
  const [found, setFound] = useState<GameDocument | null>(null)
  const [wrong, setWrong] = useState<Problem | string | null>(null)
  const { dismissProblem } = c
  // Pictures say it there. They are read for the whole window.
  const problem = wrong ?? (c.problem && inDialog(c.problem) ? c.problem : null)
  const clear = useCallback(() => {
    setWrong(null)
    dismissProblem(inDialog)
  }, [dismissProblem])
  useEffect(() => clear, [clear])
  const [over, setOver] = useState(false)
  const { fileFormat } = GAMES[kind]
  const chess = kind === 'chess'
  const yours = useMemo(
    () =>
      c.library.filter((entry) => (entry.kind ?? 'chess') === kind && entry.moves > 0).slice(0, 3),
    [c.library, kind]
  )

  /** Shows the game in `value`, or the text itself with what is wrong in it. */
  const read = (value: string): void => {
    clear()
    if (value.length > MAX_GAME_TEXT) return setWrong(TOO_LONG)
    if (!value.trim()) return
    setText(value)
    try {
      setFound(withKnownCountries(importGame(value), c.preferences.countries))
      setTyping(false)
    } catch (error) {
      setFound(null)
      setWrong(importProblem(error))
      setTyping(true)
    }
  }
  const open = (): void => {
    void (found ? c.openImported(found) : c.importText(text, setWrong)).then((opened) => {
      if (opened) close()
    })
  }
  const readFile = async (file: Promise<string | Blob | null>): Promise<void> => {
    clear()
    try {
      const content = await file
      if (content instanceof Blob) onPicture(content)
      else if (content) read(content)
    } catch (error) {
      setWrong(messageOf(error))
    }
  }

  // Pictures are read anywhere in the window (see use-screenshot.ts), text only here.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement)
        return
      const pasted = event.clipboardData?.getData('text/plain')
      if (!pasted?.trim()) return
      event.preventDefault()
      read(pasted)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  })

  const note = problem && <ProblemNote problem={problem} />
  return (
    <div className="flex flex-col gap-5">
      {found ? (
        <form
          className="ph-found"
          onSubmit={(event) => {
            event.preventDefault()
            open()
          }}
        >
          <Found game={found} />
          {/* A position alone has no players. */}
          {mainline(found).length > 0 && (
            <PlayerTable
              game={found}
              onRating={(side, rating) => setFound(withRating(found, side, rating))}
              onCountry={(side, country) => {
                setFound(withCountry(found, side, country))
                c.rememberCountry(playerName(found, side), country)
              }}
            />
          )}
          <div className="flex gap-2">
            <Button autoFocus type="submit" disabled={c.transitioning}>
              Analyze
            </Button>
            <Button type="button" variant="ghost" onClick={() => setFound(null)}>
              Paste another
            </Button>
          </div>
          {note}
        </form>
      ) : typing ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            open()
          }}
        >
          <Textarea
            autoFocus
            aria-label={`Moves, ${fileFormat} or FEN`}
            aria-invalid={!!problem}
            className="ph-fen"
            spellCheck={false}
            placeholder={chess ? '1. e4 e5 2. Nf3 Nc6…' : '1. 11-15 23-19 2. 8-11 22-17…'}
            value={text}
            onChange={(event) => {
              clear()
              setText(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }}
          />
          <DialogFooter className="ph-quiet-footer border-0 pt-0">
            {note || <span className="flex-1" />}
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setTyping(false)
                clear()
              }}
            >
              Back
            </Button>
            <Button type="submit" disabled={!text.trim() || c.transitioning}>
              Analyze
            </Button>
          </DialogFooter>
        </form>
      ) : (
        <div className="flex flex-col gap-3">
          <div
            className="ph-drop"
            data-over={over}
            onDragOver={() => setOver(true)}
            onDragLeave={() => setOver(false)}
            onDrop={(event) => {
              setOver(false)
              const file = event.dataTransfer.files[0]
              if (!file || pictureIn(event.dataTransfer)) return
              if (file.size > MAX_GAME_TEXT) setWrong(TOO_LONG)
              else void readFile(file.text())
            }}
          >
            <span className="flex gap-1.5" aria-hidden="true">
              {PASTE_KEYS.map((key) => (
                <kbd key={key}>{key}</kbd>
              ))}
            </span>
            <h3>Paste a game or a screenshot</h3>
            {reading ? (
              <p className="ph-shimmer">Reading the screenshot…</p>
            ) : (
              note || (
                <p>{fileFormat}, FEN or a picture of a board. You can also drop a file here.</p>
              )
            )}
            <div className="flex gap-1">
              <Button variant="outline" onClick={() => void readFile(c.chooseFile())}>
                <FolderOpen /> Choose file
              </Button>
              <Button variant="ghost" onClick={() => setTyping(true)}>
                Type moves
              </Button>
            </div>
          </div>
        </div>
      )}
      {!found && !typing && yours.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="Your games">
          <div className="flex items-center justify-between">
            <h3 className="font-medium">Or one of your games</h3>
            <Button
              variant="ghost"
              size="sm"
              className="-mr-2 text-muted-foreground"
              onClick={onLibrary}
            >
              See all <ChevronRight />
            </Button>
          </div>
          <ul className="ph-studies">
            {yours.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className="ph-study"
                  onClick={() =>
                    void c.loadStudy(entry.id).then(() => {
                      c.setMode('analyze')
                      close()
                    })
                  }
                >
                  <BoardThumbnail kind={kind} fen={entry.fen} />
                  <b title={entry.title}>{entry.title}</b>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
