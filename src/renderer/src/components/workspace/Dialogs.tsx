import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { Correction } from '@/hooks/use-screenshot'
import type { PlyhouseController, PlaySettings } from '@/lib/controller-types'
import { GAMES, gameKind, type GameKind } from '../../../../shared/games'
import { BoardAppearanceSettings } from './BoardAppearanceSettings'
import { EngineSettings } from './EngineSettings'
import { GameSetup } from './GameSetup'
import { ImportGame } from './ImportGame'
import { PositionEditor } from './PositionEditor'
import { StudyLibrary } from './StudyLibrary'

export type DialogKey =
  'import' | 'position' | 'play' | 'engines' | 'library' | 'rename' | 'appearance' | null

const TITLES: Record<Exclude<DialogKey, null>, string | ((kind: GameKind) => string)> = {
  import: 'Analyze a game',
  position: 'Set up a position',
  play: (kind) => `Play ${GAMES[kind].name.toLowerCase()}`,
  engines: 'Engine',
  library: 'Library',
  rename: 'Rename study',
  appearance: 'Customize Plyhouse'
}

function RenameStudy({
  c,
  close
}: {
  c: PlyhouseController
  close: () => void
}): React.JSX.Element {
  const [title, setTitle] = useState(c.game.title)
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        c.renameStudy(title)
        close()
      }}
      className="flex flex-col gap-4"
    >
      <Label htmlFor="study-title">Study name</Label>
      <Input
        id="study-title"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        maxLength={200}
        autoFocus
      />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" disabled={!title.trim()}>
          Save name
        </Button>
      </DialogFooter>
    </form>
  )
}

export function WorkspaceDialogs({
  c,
  dialog,
  kind,
  opponent,
  onDialogChange,
  onPicture,
  reading,
  correction
}: {
  c: PlyhouseController
  dialog: DialogKey
  /** Which game the dialogs are about. */
  kind: GameKind
  opponent: PlaySettings['opponent']
  onDialogChange: (key: DialogKey) => void
  onPicture: (picture: Blob) => void
  /** A picture is being read, for longer than usual. */
  reading: boolean
  /** A misread screenshot, for the position editor to put right. */
  correction: Correction | null
}): React.JSX.Element {
  const close = (): void => onDialogChange(null)
  const title = dialog && TITLES[dialog]
  const content = {
    import: () => (
      <ImportGame
        c={c}
        kind={kind}
        close={close}
        onLibrary={() => onDialogChange('library')}
        onPicture={onPicture}
        reading={reading}
      />
    ),
    position: () => {
      const current = c.page === 'workspace' && gameKind(c.game) === kind
      const start = current ? c.game.nodes[c.game.currentId].fen : GAMES[kind].startFen
      const forMatch = c.page === 'workspace' && c.mode === 'match' && !correction
      return (
        <PositionEditor
          key={correction?.fen}
          kind={correction?.kind ?? kind}
          initial={correction?.fen ?? start}
          orientation={c.preferences.orientation}
          problem={correction?.problem}
          action={forMatch ? 'Use for the match' : 'Open position'}
          onApply={(fen) => {
            const open =
              correction?.onApply ??
              ((fen: string) =>
                forMatch ? c.openWorkspace('match', kind, fen) : c.newStudy(fen, kind))
            void Promise.resolve(open(fen)).then(close)
          }}
        />
      )
    },
    play: () => <GameSetup c={c} kind={kind} opponent={opponent} close={close} />,
    engines: () => <EngineSettings c={c} kind={kind} close={close} />,
    library: () => <StudyLibrary c={c} close={close} />,
    rename: () => <RenameStudy c={c} close={close} />,
    appearance: () => <BoardAppearanceSettings c={c} kind={kind} onClose={close} />
  }
  return (
    <Dialog
      open={!!dialog}
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      {/* The titles say enough: there is no description to point at. */}
      {dialog && (
        <DialogContent
          panel={dialog}
          className="max-h-[92dvh] overflow-y-auto"
          aria-describedby={undefined}
        >
          <DialogHeader>
            <DialogTitle>{typeof title === 'function' ? title(kind) : title}</DialogTitle>
          </DialogHeader>
          {content[dialog]()}
        </DialogContent>
      )}
    </Dialog>
  )
}
