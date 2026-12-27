import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, Plus, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Choice } from '@/components/ui/choice'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { SegmentedThumb } from '@/components/ui/segmented'
import { Stepper } from '@/components/ui/stepper'
import { Switch } from '@/components/ui/switch'
import type { PlyhouseController } from '@/lib/controller-types'
import { forgetInspected, inspectedEngine, rememberInspected } from '@/lib/inspected-engines'
import { segmentedProps } from '@/lib/segmented'
import { engineIdFor, enginePlays, type GameKind } from '../../../../shared/games'
import type { EngineOption, EngineProfile } from '../../../../shared/types'

/** What the bundled engines are good for. Your own engines show where they are instead. */
const ABOUT: Record<string, string> = {
  stockfish: 'The strongest. Comes with Plyhouse.',
  'stockfish-lite': 'Smaller and starts faster. Comes with Plyhouse.',
  regicide: 'Plays checkers. Comes with Plyhouse.'
}
/** Set elsewhere: the number of lines in the analysis settings, the strength when a game starts. */
const SET_ELSEWHERE = ['MultiPV', 'UCI_LimitStrength', 'UCI_Elo', 'Skill Level']
/** Megabytes, with the default of every bundled engine. Plyhouse gives no engine more than 1 GB. */
const MEMORY = [16, 32, 64, 256, 1024]
/** How long typing and quick clicks may go on before the engine restarts with the new options. */
const SAVE_MS = 400

/** What the bundled Stockfish has, until it says so itself: the same rows, so nothing moves then. */
const EXPECTED: EngineOption[] = [
  { name: 'Hash', type: 'spin', min: 1, max: 1024 },
  { name: 'Ponder', type: 'check' }
]

const isFolder = (option: EngineOption): boolean =>
  option.type === 'string' && /database|folder|directory/i.test(option.name)
const memoryLabel = (megabytes: number): string =>
  megabytes < 1024 ? `${megabytes} MB` : `${megabytes / 1024} GB`

function memorySizes(option: EngineOption, value: number): number[] {
  const sizes = MEMORY.filter((size) => size <= (option.max ?? 1024))
  return [...new Set([...sizes, value])].sort((a, b) => a - b)
}

function OptionRow({
  title,
  text,
  children
}: {
  title: string
  text?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="ph-option" role="group" aria-label={title}>
      <div className="min-w-0">
        <h3>{title}</h3>
        {text && <p>{text}</p>}
      </div>
      {children}
    </div>
  )
}

export function EngineSettings({
  c,
  kind,
  close
}: {
  c: PlyhouseController
  kind: GameKind
  close: () => void
}): React.JSX.Element {
  const engines = c.engines.filter((engine) => enginePlays(engine, kind))
  const engineId = engineIdFor(kind, c.preferences)
  /** The engine with the options it has, which it says once it runs, and with the latest changes. */
  const [found, setFound] = useState<EngineProfile | undefined>(() => inspectedEngine(engineId))
  const [error, setError] = useState('')
  const { inspectEngine: inspect, saveEngine } = c
  const profile = found?.id === engineId ? found : engines.find((engine) => engine.id === engineId)
  const ready = !!profile?.availableOptions
  const options = (profile?.availableOptions ?? (profile?.bundled ? EXPECTED : [])).filter(
    (option) =>
      option.type !== 'button' &&
      !SET_ELSEWHERE.includes(option.name) &&
      // One possible value is no choice, such as the threads of the bundled Stockfish.
      !(option.type === 'spin' && option.min !== undefined && option.min === option.max)
  )
  const threads = options.find((option) => option.name === 'Threads' && option.type === 'spin')
  const memory = options.find((option) => option.name === 'Hash' && option.type === 'spin')
  const folders = options.filter(isFolder)
  const expert = options.filter(
    (option) => option !== threads && option !== memory && !folders.includes(option)
  )

  useEffect(() => {
    // Starting an engine takes a moment, so its options are read once per session.
    if (!engineId || inspectedEngine(engineId)) return
    let stale = false
    inspect(engineId)
      .then((inspected) => {
        if (stale) return
        rememberInspected(inspected)
        setFound(inspected)
      })
      .catch((problem) => {
        if (!stale) setError(problem instanceof Error ? problem.message : String(problem))
      })
    return () => {
      stale = true
    }
  }, [engineId, inspect])

  // Changes apply right away, but not with every key and click: the engine restarts for them.
  const unsavedRef = useRef<{ profile: EngineProfile; timer: number } | null>(null)
  const save = useCallback(() => {
    const unsaved = unsavedRef.current
    if (!unsaved) return
    unsavedRef.current = null
    clearTimeout(unsaved.timer)
    void saveEngine(unsaved.profile)
  }, [saveEngine])
  useEffect(() => save, [save])
  const change = (name: string, value: string | number | boolean): void => {
    if (!profile) return
    const next = { ...profile, options: { ...profile.options, [name]: value } }
    setFound(next)
    rememberInspected(next)
    clearTimeout(unsavedRef.current?.timer)
    unsavedRef.current = { profile: next, timer: window.setTimeout(save, SAVE_MS) }
  }
  const choose = (id: string): void => {
    save()
    setError('')
    setFound(inspectedEngine(id))
    c.setPreferences({ engineId: id })
  }
  const remove = (engine: EngineProfile): void => {
    if (!window.confirm(`Remove ${engine.name}?`)) return
    unsavedRef.current = null
    void c.removeEngine(engine.id).then(() => {
      forgetInspected(engine.id)
      if (engine.id === engineId) choose(engines.find((other) => other.bundled)?.id ?? '')
    })
  }
  const valueOf = (option: EngineOption): string | number | boolean =>
    profile?.options[option.name] ?? option.default ?? ''

  const control = (option: EngineOption): React.JSX.Element => {
    const value = valueOf(option)
    if (option.type === 'check')
      return (
        <Switch
          aria-label={option.name}
          checked={value === true || value === 'true'}
          onCheckedChange={(checked) => change(option.name, checked)}
        />
      )
    if (option.type === 'combo')
      return (
        <Choice
          label={option.name}
          value={String(value)}
          onChange={(chosen) => change(option.name, chosen)}
          items={(option.values ?? []).map((name) => ({ value: name, label: name }))}
        />
      )
    if (option.type === 'spin')
      return (
        <Stepper
          label={option.name}
          value={Number(value)}
          min={option.min ?? 0}
          max={option.max ?? 4096}
          onChange={(number) => change(option.name, number)}
        />
      )
    return (
      <Input
        aria-label={option.name}
        className="w-64"
        value={String(value)}
        onChange={(event) => change(option.name, event.target.value)}
      />
    )
  }
  const sizes = memory ? memorySizes(memory, Number(valueOf(memory))) : []
  const size = memory ? sizes.indexOf(Number(valueOf(memory))) : -1

  return (
    <div className="flex flex-col gap-5">
      <div className="ph-engines" role="radiogroup" aria-label="Engine">
        {engines.map((engine) => (
          <label key={engine.id} className="ph-engine-choice">
            <input
              type="radio"
              name="engine"
              checked={engine.id === engineId}
              disabled={!!engine.unavailable}
              onChange={() => choose(engine.id)}
            />
            <span className="min-w-0 flex-1">
              <b>{engine.name}</b>
              {engine.unavailable || ABOUT[engine.id] ? (
                <small>{engine.unavailable ?? ABOUT[engine.id]}</small>
              ) : (
                <small className="whitespace-nowrap" title={engine.path}>
                  {engine.path}
                </small>
              )}
            </span>
            {!engine.bundled && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${engine.name}`}
                title="Remove"
                onClick={() => remove(engine)}
              >
                <Trash2 />
              </Button>
            )}
          </label>
        ))}
        {/* Your own engines speak UCI, a language for chess. */}
        {kind === 'chess' && (
          <button type="button" className="ph-engine-choice" onClick={() => void c.addEngine()}>
            <Plus />
            <b>Add your own engine</b>
          </button>
        )}
      </div>
      <div className="ph-options" inert={!ready} aria-busy={!ready && !error}>
        {threads && (
          <OptionRow title="Threads" text="More is faster.">
            {control(threads)}
          </OptionRow>
        )}
        {memory && (
          <OptionRow title="Memory" text="For long analysis.">
            <div
              className="ph-segmented ph-memory"
              role="group"
              aria-label="Memory"
              {...segmentedProps(sizes.length, size)}
            >
              <SegmentedThumb />
              {sizes.map((megabytes, i) => (
                <button
                  type="button"
                  key={megabytes}
                  aria-pressed={i === size}
                  onClick={() => change(memory.name, megabytes)}
                >
                  {memoryLabel(megabytes)}
                </button>
              ))}
            </div>
          </OptionRow>
        )}
        {folders.map((option) => {
          const folder = String(valueOf(option))
          return (
            <OptionRow
              key={option.name}
              title={option.name}
              text={folder || 'A folder with solved endings. Optional.'}
            >
              <span className="flex items-center gap-1">
                <Button
                  variant="outline"
                  onClick={() =>
                    void c
                      .chooseFolder(`Choose ${profile!.name}'s ${option.name.toLowerCase()}`)
                      .then((chosen) => {
                        if (chosen) change(option.name, chosen)
                      })
                  }
                >
                  {folder ? 'Change folder' : 'Choose folder'}
                </Button>
                {folder && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Clear ${option.name.toLowerCase()}`}
                    title="Clear"
                    onClick={() => change(option.name, '')}
                  >
                    <X />
                  </Button>
                )}
              </span>
            </OptionRow>
          )
        })}
        {expert.length > 0 && (
          <details className="ph-expert">
            <summary>
              <ChevronRight />
              <b>Expert options</b>
              <span className="truncate">
                {ready &&
                  expert
                    .slice(0, 2)
                    .map((option) => option.name)
                    .join(', ')}
                {ready && expert.length > 2 && ` and ${expert.length - 2} more`}
              </span>
            </summary>
            <div>
              {expert.map((option) => (
                <OptionRow key={option.name} title={option.name}>
                  {control(option)}
                </OptionRow>
              ))}
            </div>
          </details>
        )}
      </div>
      {(error || c.error) && (
        <p className="ph-error" role="alert">
          {error || c.error}
        </p>
      )}
      <DialogFooter className="ph-quiet-footer">
        <p>Changes apply right away.</p>
        <Button onClick={close}>Done</Button>
      </DialogFooter>
    </div>
  )
}
