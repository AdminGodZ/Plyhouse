import { useEffect, useState } from 'react'
import { Bug, Check, Copy, GitBranch, Globe, Scale, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { PlyhouseMark } from './PlyhouseMark'
import { UpdateOffer } from './UpdateMessage'
import type { AboutInfo, UpdateNotice } from '../../../../shared/types'

const REPOSITORY = 'https://github.com/AdminGodZ/Plyhouse'

/** Null when there is something to install or download: the notice about that is on its way. */
async function askForUpdates(): Promise<string | null> {
  try {
    const result = await window.api?.checkForUpdates?.()
    if (result?.state === 'current') return 'You have the newest version.'
    if (result?.state === 'downloading')
      return `Plyhouse ${result.version} is downloading. It installs when you quit.`
    return null
  } catch {
    return 'Couldn’t reach GitHub. Check your internet connection.'
  }
}

/** Looks for a newer version as soon as it shows. */
function UpdateStatus(): React.JSX.Element {
  const [answer, setAnswer] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  useEffect(() => {
    let stale = false
    void askForUpdates().then((text) => {
      if (!stale) setAnswer(text)
    })
    return () => {
      stale = true
    }
  }, [round])
  return (
    <>
      <p>{answer ?? 'Checking for updates…'}</p>
      <Button
        size="sm"
        variant="outline"
        disabled={!answer}
        onClick={() => {
          setAnswer(null)
          setRound(round + 1)
        }}
      >
        Check again
      </Button>
    </>
  )
}

/** The version, what it runs with, and where to find more. */
export function AboutDialog({
  update,
  onClose
}: {
  update: UpdateNotice | null
  onClose: () => void
}): React.JSX.Element {
  const [info, setInfo] = useState<AboutInfo | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    void window.api?.about?.().then(setInfo)
  }, [])
  const link = (icon: React.ReactNode, label: string, url: string): React.JSX.Element => (
    <Button asChild variant="ghost" size="sm">
      <a href={url} target="_blank" rel="noreferrer">
        {icon} {label}
      </a>
    </Button>
  )
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader className="flex-row items-center gap-4">
          <PlyhouseMark className="size-12 text-primary-ink" />
          <div className="grid gap-2.5">
            <DialogTitle className="text-xl font-semibold tracking-tight">Plyhouse</DialogTitle>
            <DialogDescription className="text-base leading-none text-foreground">
              {info ? `Version ${info.version}` : 'Version'}
            </DialogDescription>
          </div>
        </DialogHeader>
        <div className="ph-about-update" role="status">
          {update ? <UpdateOffer notice={update} /> : <UpdateStatus />}
        </div>
        {info && (
          <>
            <dl className="ph-about-facts">
              <dt>Chess engine</dt>
              <dd>{info.chessEngine}</dd>
              <dt>Checkers engine</dt>
              <dd>{info.checkersEngine}</dd>
              <dt>System</dt>
              <dd>{info.system}</dd>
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
                `What’s new in ${info.version}`,
                `${REPOSITORY}/releases/tag/v${info.version}`
              )}
              {link(<Globe />, 'Website', 'https://plyhouse.admingod.ch')}
              {link(<Bug />, 'Report a problem', `${REPOSITORY}/issues/new`)}
              {link(<GitBranch />, 'GitHub', REPOSITORY)}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  const { version, system, chessEngine, checkersEngine } = info
                  void navigator.clipboard
                    .writeText(
                      `Plyhouse ${version}\n${system}\n${chessEngine}\n${checkersEngine}\n`
                    )
                    .then(() => setCopied(true))
                }}
              >
                {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy these details'}
              </Button>
              {link(
                <Scale />,
                'Licenses',
                `${REPOSITORY}/blob/v${info.version}/THIRD_PARTY_NOTICES.md`
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
