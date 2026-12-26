import { useState } from 'react'
import { Download, RotateCw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { UpdateNotice } from '../../../../shared/types'

/** A newer version, ready to install or to download, with its buttons. */
export function UpdateOffer({ notice }: { notice: UpdateNotice }): React.JSX.Element {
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
    <>
      <p>
        <strong>
          Plyhouse {notice.version} is {restart ? 'ready' : 'available'}.
        </strong>{' '}
        {text}
      </p>
      <div className="ph-update-actions">
        <Button asChild size="sm" variant="ghost">
          <a
            href={`https://github.com/AdminGodZ/Plyhouse/releases/tag/v${notice.version}`}
            target="_blank"
            rel="noreferrer"
          >
            What’s new
          </a>
        </Button>
        <Button
          size="sm"
          variant={opened && !restart ? 'outline' : 'default'}
          onClick={() => {
            setOpened(true)
            void window.api?.getUpdate?.()
          }}
        >
          {restart ? <RotateCw /> : <Download />}
          {restart ? 'Restart now' : opened ? 'Download again' : 'Download'}
        </Button>
      </div>
    </>
  )
}

/** Says it on Home. */
export function UpdateMessage({
  notice,
  onClose
}: {
  notice: UpdateNotice
  onClose: () => void
}): React.JSX.Element {
  return (
    <div className="ph-update" role="status">
      <UpdateOffer notice={notice} />
      <Button size="icon-sm" variant="ghost" aria-label="Dismiss" onClick={onClose}>
        <X />
      </Button>
    </div>
  )
}
