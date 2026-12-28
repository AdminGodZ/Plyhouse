import { Download, RotateCw } from 'lucide-react'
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

/** A newer version is there. About Plyhouse says what to do about it. */
export function UpdateHint({
  notice,
  onOpen
}: {
  notice: UpdateNotice
  onOpen: () => void
}): React.JSX.Element {
  return (
    <div className="ph-update" role="status">
      <Button size="sm" variant="outline" onClick={onOpen}>
        {notice.action === 'restart' ? <RotateCw /> : <Download />}
        Update to {notice.version}
      </Button>
    </div>
  )
}
