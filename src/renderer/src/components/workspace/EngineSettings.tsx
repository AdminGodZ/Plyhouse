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
import { messageOf } from '@/lib/requests'
import { segmentedProps } from '@/lib/segmented'
import { chosenEngine, engineIdFor, enginePlays, type GameKind } from '../../../../shared/games'
import type { EngineOption, EngineProfile } from '../../../../shared/types'
import { defaultPreferences } from '../../../../shared/validation'

/** What the bundled engines are good for. Your own engines show where they are instead. */
const ABOUT: Record<string, string> = {
  stockfish: 'The strongest. Comes with Plyhouse.',
  'stockfish-lite': 'Smaller and starts faster. Comes with Plyhouse.',
  regicide: 'Plays checkers. Comes with Plyhouse.'
}
/** The engines you can add. */
const OWN: Record<GameKind, string> = {
  chess: 'Any chess engine that speaks UCI.',
  checkers:
    window.api?.platform === 'win32'
      ? 'KingsRow, Cake or another CheckerBoard engine, or another Regicide.'
      : `A CheckerBoard engine made for ${window.api?.platform === 'darwin' ? 'the Mac' : 'Linux'}, or another Regicide.`
}
/** Set elsewhere: the number of lines in the analysis settings, the strength when a game starts. */
const SET_ELSEWHERE = ['MultiPV', 'UCI_LimitStrength', 'UCI_Elo', 'Skill Level']
/** Megabytes, with the default of every bundled engine. An engine that may have more offers it too. */
const MEMORY = [16, 32, 64, 256, 1024]
/** Seconds the computer may think about a move against you. */
const THINK_SECONDS = [1, 3, 10, 30]
/** How long typing and quick clicks may go on before the engine restarts with the new options. */
const SAVE_MS = 400

/** What the bundled Stockfish has, until it says so itself: the same rows, so nothing moves then. */
const EXPECTED: EngineOption[] = [
  { name: 'Threads', type: 'spin', min: 1, max: 2 },
  { name: 'Hash', type: 'spin', min: 1, max: 1024 },
  { name: 'Ponder', type: 'check' }
]

const isFolder = (option: EngineOption): boolean =>
  option.type === 'string' && /database|folder|directory/i.test(option.name)
const memoryLabel = (megabytes: number): string =>
  megabytes < 1024 ? `${megabytes} MB` : `${megabytes / 1024} GB`

function memorySizes(option: EngineOption, value: number): number[] {
  const max = option.max ?? 1024
  const sizes = [...new Set([...MEMORY.filter((size) => size <= max), max, value])]
  sizes.sort((a, b) => a - b)
  // The smallest ones make room for larger ones.
  while (sizes.length > 5) sizes.splice(sizes[0] === value ? 1 : 0, 1)
  return sizes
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

/** A few numbers to choose from, side by side. */
function Sizes({
  label,
  values,
  value,
  name,
  onChange
}: {
  label: string
  values: number[]
  value: number
  name: (value: number) => string
  onChange: (value: number) => void
}): React.JSX.Element {
  return (
    <div
      className="ph-segmented ph-sizes"
      role="group"
      aria-label={label}
      {...segmentedProps(values.length, values.indexOf(value))}
    >
      <SegmentedThumb />
      {values.map((number) => (
        <button
          type="button"
          key={number}
          aria-pressed={number === value}
          onClick={() => onChange(number)}
        >
          {name(number)}
        </button>
      ))}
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
  const [adding, setAdding] = useState(false)
  const { inspectEngine: inspect, saveEngine, clearError } = c
  // Read here, so not once more on the board.
  useEffect(() => clearError, [clearError])
  const profile = found?.id === engineId ? found : engines.find((engine) => engine.id === engineId)
  const ready = !!profile?.availableOptions
  const options = (profile?.availableOptions ?? (profile?.bundled ? EXPECTED : [])).filter(
    (option) =>
      option.type !== 'button' &&
      !SET_ELSEWHERE.includes(option.name) &&
      // One possible value is no choice.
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
        if (!stale) setError(messageOf(problem))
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
  const change = (changed: EngineProfile['options']): void => {
    if (!profile) return
    const next = { ...profile, options: { ...profile.options, ...changed } }
    setFound(next)
    rememberInspected(next)
    clearTimeout(unsavedRef.current?.timer)
    unsavedRef.current = { profile: next, timer: window.setTimeout(save, SAVE_MS) }
  }
  const choose = (id: string): void => {
    save()
    setError('')
    setFound(inspectedEngine(id))
    c.setPreferences(chosenEngine(kind, id))
  }
  // An engine with a big endgame database takes a few seconds to start.
  const add = (): void => {
    if (adding) return
    setAdding(true)
    void c.addEngine(kind).then(() => setAdding(false))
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

  // Threads and memory say how much of the computer the engine gets, the depth when it stops.
  const power = [threads, memory].filter((option) => option !== undefined)
  const full =
    c.preferences.depth === 0 &&
    power.every((option) => option.max !== undefined && Number(valueOf(option)) >= option.max)
  const setFull = (on: boolean): void => {
    const value = ({ min, max, default: usual }: EngineOption): number =>
      (on ? max : Number(usual)) || min || 1
    change(Object.fromEntries(power.map((option) => [option.name, value(option)])))
    c.setPreferences({ depth: on ? 0 : defaultPreferences.depth })
  }

  const control = (option: EngineOption, label = option.name): React.JSX.Element => {
    const value = valueOf(option)
    if (option.type === 'check')
      return (
        <Switch
          aria-label={option.name}
          checked={value === true || value === 'true'}
          onCheckedChange={(checked) => change({ [option.name]: checked })}
        />
      )
    if (option.type === 'combo')
      return (
        <Choice
          label={option.name}
          value={String(value)}
          onChange={(chosen) => change({ [option.name]: chosen })}
          items={(option.values ?? []).map((name) => ({ value: name, label: name }))}
        />
      )
    if (option.type === 'spin')
      return (
        <Stepper
          label={label}
          value={Number(value)}
          min={option.min ?? 0}
          max={option.max ?? 4096}
          onChange={(number) => change({ [option.name]: number })}
        />
      )
    return (
      <Input
        aria-label={option.name}
        className="w-64"
        value={String(value)}
        onChange={(event) => change({ [option.name]: event.target.value })}
      />
    )
  }
  const sizes = memory ? memorySizes(memory, Number(valueOf(memory))) : []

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
        <button type="button" className="ph-engine-choice" aria-disabled={adding} onClick={add}>
          <Plus />
          <span className="min-w-0 flex-1">
            <b>Add your own engine</b>
            <small>{adding ? <span className="ph-shimmer">Adding…</span> : OWN[kind]}</small>
          </span>
        </button>
      </div>
      <div className="ph-options" inert={!ready} aria-busy={!ready && !error}>
        <OptionRow
          title="Full strength"
          text="Everything your computer has, without a depth limit."
        >
          <Switch aria-label="Full strength" checked={full} onCheckedChange={setFull} />
        </OptionRow>
        {threads && (
          <OptionRow
            title="Processor cores"
            text={ready ? `Up to ${threads.max}. More is faster.` : 'More is faster.'}
          >
            {control(threads, 'Processor cores')}
          </OptionRow>
        )}
        {memory && (
          <OptionRow title="Memory" text="For long analysis.">
            <Sizes
              label="Memory"
              values={sizes}
              value={Number(valueOf(memory))}
              name={memoryLabel}
              onChange={(megabytes) => change({ [memory.name]: megabytes })}
            />
          </OptionRow>
        )}
        <OptionRow title="Time per move" text="When you play it at full strength.">
          <Sizes
            label="Time per move"
            values={THINK_SECONDS}
            value={c.preferences.thinkSeconds}
            name={(seconds) => `${seconds} s`}
            onChange={(thinkSeconds) => c.setPreferences({ thinkSeconds })}
          />
        </OptionRow>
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
                        if (chosen) change({ [option.name]: chosen })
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
                    onClick={() => change({ [option.name]: '' })}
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
