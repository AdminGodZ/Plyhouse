import { useState } from 'react'
import { Download, RotateCw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { UpdateNotice } from '../../../../shared/types'

export function WhatsNew({ version }: { version: string }): React.JSX.Element {
  return (
    <Button asChild size="sm" variant="ghost">
      <a
        href={`https://github.com/AdminGodZ/Plyhouse/releases/tag/v${version}`}
        target="_blank"
        rel="noreferrer"
      >
        What’s new
      </a>
    </Button>
  )
}

/** Restarts into the new version, or opens its download in the browser. */
export function GetUpdate({
  restart,
  opened,
  onOpen
}: {
  restart: boolean
  /** The browser has the download already. */
  opened: boolean
  onOpen: () => void
}): React.JSX.Element {
  return (
    <Button
      size="sm"
      variant={opened && !restart ? 'outline' : 'default'}
      onClick={() => {
        onOpen()
        void window.api?.getUpdate?.()
      }}
    >
      {restart ? <RotateCw /> : <Download />}
      {restart ? 'Restart now' : opened ? 'Download again' : 'Download'}
    </Button>
  )
}

/** A newer version, ready to install or to download. Home says it. */
export function UpdateMessage({
  notice,
  onClose
}: {
  notice: UpdateNotice
  onClose: () => void
}): React.JSX.Element {
  const [opened, setOpened] = useState(false)
  const restart = notice.action === 'restart'
  const text = restart
    ? 'Restart now, or it installs when you quit.'
    : !opened
      ? null
      : window.api?.platform === 'darwin'
        ? 'After the download, quit Plyhouse and drag the new one to Applications.'
        : 'After the download, quit Plyhouse and open the file.'
  return (
    <div className="ph-update" role="status">
      <p>
        <strong>
          Plyhouse {notice.version} is {restart ? 'ready' : 'available'}.
        </strong>{' '}
        {text}
      </p>
      <div className="ph-update-actions">
        <WhatsNew version={notice.version} />
        <GetUpdate restart={restart} opened={opened} onOpen={() => setOpened(true)} />
      </div>
      <Button size="icon-sm" variant="ghost" aria-label="Dismiss" onClick={onClose}>
        <X />
      </Button>
    </div>
  )
}
