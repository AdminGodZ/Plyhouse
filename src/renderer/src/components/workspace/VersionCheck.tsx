import { RotateCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PlyhouseMark } from './PlyhouseMark'
import { GetUpdate, WhatsNew } from './UpdateMessage'
import type { UpdateCheck, UpdateNotice } from '../../../../shared/types'

type Found = UpdateCheck | { state: 'checking' } | { state: 'offline' }

const STATES = {
  wait: 'downloading',
  restart: 'ready',
  retry: 'stopped',
  download: 'available'
} as const
const fromNotice = ({ version, action }: UpdateNotice): Found =>
  action === 'refuse' ? { state: 'unsigned' } : { state: STATES[action], version }

async function askForUpdates(): Promise<Found> {
  try {
    return (await window.api?.checkForUpdates?.()) ?? { state: 'offline' }
  } catch {
    return { state: 'offline' }
  }
}

/** Lets the walking squares of the logo come home, so that they never jump. */
async function finishLap(logo: Element | null): Promise<void> {
  const walks = logo?.getAnimations({ subtree: true }) ?? []
  for (const { effect } of walks)
    effect?.updateTiming({ iterations: (effect.getComputedTiming().currentIteration ?? 0) + 1 })
  await Promise.allSettled(walks.map((walk) => walk.finished))
}

/** One line. When it says something else (a new `id`), the new words push the old ones out. */
function Words({ id, text }: { id: string; text: string }): React.JSX.Element {
  const [shown, setShown] = useState({ id, text, before: '' })
  if (shown.id !== id) setShown({ id, text, before: shown.text })
  else if (shown.text !== text) setShown({ ...shown, text })
  return (
    <p className="ph-version-words" role="status">
      {shown.before && (
        <span
          key={`before ${id}`}
          aria-hidden="true"
          onAnimationEnd={() => setShown({ ...shown, before: '' })}
        >
          {shown.before}
        </span>
      )}
      <span key={id}>{text}</span>
    </p>
  )
}

/**
 * The name and the version of this copy. It looks for a newer one as soon as it shows, and the logo
 * tells how that goes: its squares walk, a new version is a new square, and a download fills it. A
 * download that stopped starts again right away.
 */
export function VersionCheck({
  version,
  notice
}: {
  version: string | undefined
  notice: UpdateNotice | null
}): React.JSX.Element {
  const [answer, setAnswer] = useState<Found>(() =>
    notice && notice.action !== 'retry' ? fromNotice(notice) : { state: 'checking' }
  )
  const [percent, setPercent] = useState<number | null>(null)
  const [opened, setOpened] = useState(false)
  const logoRef = useRef<SVGSVGElement>(null)
  const checking = answer.state === 'checking'
  useEffect(() => window.api?.onUpdateProgress?.(setPercent), [])
  useEffect(() => {
    if (!checking) return
    let stale = false
    void askForUpdates().then(async (result) => {
      await finishLap(logoRef.current)
      if (!stale) setAnswer(result)
    })
    return () => {
      stale = true
    }
  }, [checking])

  // A download can end, well or not, while this is open. Without a connection, there is no other try.
  const offline = answer.state === 'offline' && notice?.action === 'retry'
  const found = checking || offline || !notice ? answer : fromNotice(notice)
  const newer = 'version' in found ? found.version : ''
  const text = {
    checking: 'Checking for updates…',
    current: 'You have the newest version.',
    offline: 'Couldn’t reach GitHub. Are you online?',
    unsigned: 'Unsigned update. Don’t install it.',
    downloading: `Downloading ${newer}${percent === null ? '…' : `, ${Math.floor(percent)}%`}`,
    stopped: `The download of ${newer} stopped.`,
    available: opened ? 'Quit Plyhouse, then open the download.' : `Version ${newer} is available.`,
    ready: `${newer} is ready. It installs when you quit.`
  }[found.state]
  return (
    <DialogHeader className="ph-version" data-state={found.state}>
      <PlyhouseMark
        ref={logoRef}
        style={
          {
            '--done': ['downloading', 'stopped'].includes(found.state) ? (percent ?? 0) / 100 : 1
          } as React.CSSProperties
        }
      >
        <g>
          <rect x="73.8" y="76.8" width="20.4" height="20.4" />
          <rect x="73" y="76" width="22" height="22" />
        </g>
      </PlyhouseMark>
      <div>
        <div className="ph-version-name">
          <DialogTitle>Plyhouse</DialogTitle>
          <DialogDescription>
            <span className="sr-only">Version </span>
            {version}
          </DialogDescription>
        </div>
        <Words id={`${found.state} ${opened}`} text={text} />
        <div className="ph-version-actions" key={found.state}>
          {['current', 'offline', 'unsigned'].includes(found.state) && (
            <Button size="sm" variant="outline" onClick={() => setAnswer({ state: 'checking' })}>
              Check again
            </Button>
          )}
          {found.state === 'stopped' && (
            <Button size="sm" onClick={() => setAnswer({ state: 'checking' })}>
              <RotateCw />
              Try again
            </Button>
          )}
          {(found.state === 'available' || found.state === 'ready') && (
            <GetUpdate
              restart={found.state === 'ready'}
              opened={opened}
              onOpen={() => setOpened(true)}
            />
          )}
          {newer && <WhatsNew version={newer} />}
        </div>
      </div>
    </DialogHeader>
  )
}
