import { useState } from 'react'
import { Bug, Check, Copy, GitBranch, Globe, Scale, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { VersionCheck } from './VersionCheck'
import type { AboutInfo, UpdateNotice } from '../../../../shared/types'

const EMPTY = '\u00a0'
const REPOSITORY = 'https://github.com/AdminGodZ/Plyhouse'

interface Facts {
  /** Known shortly after the start. Until then, its lines are empty but take their place. */
  info: AboutInfo | null
  update: UpdateNotice | null
}

/** The version, what it runs with, and where to find more. */
function About({ info, update }: Facts): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const link = (icon: React.ReactNode, label: string, url: string): React.JSX.Element => (
    <Button asChild variant="ghost" size="sm">
      <a href={url} target="_blank" rel="noreferrer">
        {icon} {label}
      </a>
    </Button>
  )
  return (
    <>
      <VersionCheck version={info?.version} notice={update} />
      <dl className="ph-about-facts">
        <dt>Chess engine</dt>
        <dd>{info?.chessEngine ?? EMPTY}</dd>
        <dt>Checkers engine</dt>
        <dd>{info?.checkersEngine ?? EMPTY}</dd>
        <dt>System</dt>
        <dd>{info?.system ?? EMPTY}</dd>
        {info?.sandboxOff && (
          <>
            <dt>Sandbox</dt>
            <dd>Off. Ubuntu needs the Debian package.</dd>
          </>
        )}
        <dt>Your games</dt>
        <dd className="flex items-center justify-between gap-2">
          Saved on this computer
          <Button
            size="sm"
            variant="outline"
            onClick={() => void window.api?.openLibraryFolder?.()}
          >
            Open folder
          </Button>
        </dd>
      </dl>
      <div className="ph-about-links">
        {link(
          <Sparkles />,
          `What’s new in ${info?.version ?? ''}`,
          `${REPOSITORY}/releases/tag/v${info?.version}`
        )}
        {link(<Globe />, 'Website', 'https://plyhouse.admingod.ch')}
        {link(<Bug />, 'Report a problem', `${REPOSITORY}/issues/new`)}
        {link(<GitBranch />, 'GitHub', REPOSITORY)}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            if (!info) return
            const { version, system, chessEngine, checkersEngine } = info
            void navigator.clipboard
              .writeText(`Plyhouse ${version}\n${system}\n${chessEngine}\n${checkersEngine}\n`)
              .then(() => setCopied(true))
          }}
        >
          {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy these details'}
        </Button>
        {link(<Scale />, 'Licenses', `${REPOSITORY}/blob/v${info?.version}/THIRD_PARTY_NOTICES.md`)}
      </div>
    </>
  )
}

export function AboutDialog({
  opened,
  onClose,
  ...facts
}: Facts & {
  /** 0 is closed. Every other number starts afresh, so that it looks for updates again. */
  opened: number
  onClose: () => void
}): React.JSX.Element {
  return (
    <Dialog
      open={opened > 0}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <About key={opened} {...facts} />
      </DialogContent>
    </Dialog>
  )
}
