import { validateStoredMateEvidence } from './review-mate-evidence'
import { mkdir, readFile, writeFile, rename, unlink, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileSync, renameSync } from 'node:fs'
import type {
  BootstrapData,
  EngineProfile,
  GameDocument,
  LibraryEntry,
  Preferences
} from '../shared/types'
import {
  defaultPreferences,
  parseGameJson,
  safeId,
  validateGame as validateGameBase,
  validatePreferences
} from '../shared/validation'
import { toLibraryEntry } from '../shared/game'
import { REGICIDE_ID, REGICIDE_NAME, bundledEngines, isBundledEngineId } from './bundled-engines'
import { REGICIDE_DEFAULT_OPTIONS, REGICIDE_OPTIONS } from './regicide'

const validateGame = (value: unknown): GameDocument =>
  validateStoredMateEvidence(validateGameBase(value))

async function readGame(file: string): Promise<GameDocument> {
  return validateStoredMateEvidence(parseGameJson(await readFile(file, 'utf8')))
}

interface State {
  lastId: string | null
  preferences: Preferences
  engines: EngineProfile[]
  bundledOptions: EngineProfile['options']
  bundledLiteOptions: EngineProfile['options']
  /** Absent in settings saved before Regicide was bundled. */
  regicideOptions?: EngineProfile['options']
}
/** What a game file held when it was last read. A file changed since is read again. */
interface IndexedGame {
  modified: number
  size: number
  entry: LibraryEntry
}
/** Raise the version when LibraryEntry changes, so every game is read again. */
const INDEX_VERSION = 2

const bundledEngine: EngineProfile = {
  id: bundledEngines[0].id,
  name: bundledEngines[0].name,
  bundled: true,
  options: { Hash: bundledEngines[0].hash }
}
export class Storage {
  private state: State = {
    lastId: null,
    preferences: defaultPreferences,
    engines: [],
    bundledOptions: { ...bundledEngine.options },
    bundledLiteOptions: { Hash: bundledEngines[1].hash }
  }
  private entries: LibraryEntry[] = []
  private queue: Promise<unknown> = Promise.resolve()
  private recovery: Promise<void> | null = null
  /**
   * `availability` says why an engine cannot run (a bundled engine that is not built), so the
   * engine list can show it as unavailable.
   */
  constructor(
    private directory: string,
    private availability?: (profile: EngineProfile) => string | undefined
  ) {}
  private async atomic(path: string, data: unknown): Promise<void> {
    const temp = path + '.tmp'
    await writeFile(temp, JSON.stringify(data), 'utf8')
    await rename(temp, path)
  }
  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.queue.then(fn)
    this.queue = task.catch(() => {})
    return task
  }
  async initialize(): Promise<void> {
    await mkdir(join(this.directory, 'games'), { recursive: true })
    try {
      const state = JSON.parse(await readFile(join(this.directory, 'state.json'), 'utf8')) as State
      let preferences = { ...defaultPreferences }
      try {
        preferences = validatePreferences(state.preferences)
      } catch {
        /* Reset only the preferences; keep engines, their options and the last study. */
      }
      this.state = {
        lastId: state.lastId,
        preferences,
        engines: Array.isArray(state.engines)
          ? state.engines.filter(
              (e) => !e.bundled && typeof e.path === 'string' && !isBundledEngineId(e.id)
            )
          : [],
        bundledOptions: state.bundledOptions || { ...bundledEngine.options },
        bundledLiteOptions: state.bundledLiteOptions || { Hash: bundledEngines[1].hash },
        ...(state.regicideOptions ? { regicideOptions: state.regicideOptions } : {})
      }
      // Earlier development builds also bundled Cake; whoever chose it gets Regicide.
      if (preferences.checkersEngineId === 'cake') preferences.checkersEngineId = REGICIDE_ID
    } catch {
      /* First launch or damaged settings: recover studies independently. */
    }
    this.entries = await this.readLibrary()
  }
  /** Lists the games without opening them all: only files the index does not know are read. */
  private async readLibrary(): Promise<LibraryEntry[]> {
    const directory = join(this.directory, 'games')
    const files = (await readdir(directory)).filter((name) => name.endsWith('.json'))
    const known = await this.readIndex()
    const games = new Map<string, IndexedGame>()
    const changed: { file: string; modified: number; size: number }[] = []
    await Promise.all(
      files.map(async (file) => {
        const { mtimeMs: modified, size } = await stat(join(directory, file))
        const game = known.get(file)
        if (game?.modified === modified && game.size === size) games.set(file, game)
        else changed.push({ file, modified, size })
      })
    )
    // Overlap reads, bounding the number of open files and study documents in memory.
    const batchSize = 4
    for (let i = 0; i < changed.length; i += batchSize)
      // Leave malformed files on disk for recovery.
      await Promise.allSettled(
        changed.slice(i, i + batchSize).map(async ({ file, modified, size }) => {
          const entry = toLibraryEntry(await readGame(join(directory, file)))
          games.set(file, { modified, size, entry })
        })
      )
    if (known.size !== games.size || changed.some(({ file }) => games.has(file)))
      try {
        const index = { version: INDEX_VERSION, games: Object.fromEntries(games) }
        await this.atomic(this.indexPath, index)
      } catch {
        /* Without an index, the next start only takes longer. */
      }
    // Preserve directory order for ties.
    return files.flatMap((file) => games.get(file)?.entry ?? [])
  }
  private get indexPath(): string {
    return join(this.directory, 'index.json')
  }
  private async readIndex(): Promise<Map<string, IndexedGame>> {
    try {
      const index = JSON.parse(await readFile(this.indexPath, 'utf8'))
      if (index.version === INDEX_VERSION) return new Map(Object.entries(index.games))
    } catch {
      /* First launch or damaged index: read every game. */
    }
    return new Map()
  }
  private saveState(): Promise<void> {
    return this.atomic(join(this.directory, 'state.json'), this.state)
  }
  checkpoint(value: GameDocument): void {
    const game = validateGame(value)
    const path = join(this.directory, 'checkpoint.json')
    writeFileSync(path + '.tmp', JSON.stringify(game), 'utf8')
    renameSync(path + '.tmp', path)
  }
  private recoverCheckpoint(): Promise<void> {
    if (this.recovery) return this.recovery
    this.recovery = this.restoreCheckpoint().finally(() => {
      this.recovery = null
    })
    return this.recovery
  }
  private async restoreCheckpoint(): Promise<void> {
    let game: GameDocument
    try {
      game = await readGame(join(this.directory, 'checkpoint.json'))
    } catch {
      return
    }
    await this.saveGame(game)
    await unlink(join(this.directory, 'checkpoint.json'))
  }
  engines(): EngineProfile[] {
    const regicide: EngineProfile = {
      id: REGICIDE_ID,
      name: REGICIDE_NAME,
      bundled: true,
      games: ['checkers'],
      options: { ...(this.state.regicideOptions ?? REGICIDE_DEFAULT_OPTIONS) },
      availableOptions: REGICIDE_OPTIONS
    }
    const unavailable = this.availability?.(regicide)
    return [
      ...bundledEngines.map((engine) => ({
        id: engine.id,
        name: engine.name,
        bundled: true,
        options: {
          ...(engine.id === 'stockfish' ? this.state.bundledOptions : this.state.bundledLiteOptions)
        }
      })),
      unavailable ? { ...regicide, unavailable } : regicide,
      ...structuredClone(this.state.engines)
    ]
  }
  engine(id: string): EngineProfile {
    const engine = this.engines().find((e) => e.id === id)
    if (!engine) throw new Error('Engine no longer exists. Select another engine.')
    return engine
  }
  async bootstrap(): Promise<BootstrapData> {
    await this.queue
    await this.recoverCheckpoint()
    let current: GameDocument | null = null
    if (this.state.lastId)
      try {
        current = await this.loadGame(this.state.lastId)
      } catch {
        /* Open library instead. */
      }
    return {
      games: [...this.entries].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      current,
      engines: this.engines(),
      preferences: { ...this.state.preferences }
    }
  }
  saveGame(value: GameDocument): Promise<LibraryEntry> {
    const game = validateGame(value)
    return this.locked(async () => {
      await this.atomic(join(this.directory, 'games', safeId(game.id) + '.json'), game)
      const entry = toLibraryEntry(game)
      this.entries = [entry, ...this.entries.filter((e) => e.id !== game.id)]
      if (this.state.lastId !== game.id) {
        this.state.lastId = game.id
        await this.saveState()
      }
      return entry
    })
  }
  async loadGame(id: string): Promise<GameDocument> {
    return readGame(join(this.directory, 'games', safeId(id) + '.json'))
  }
  deleteGame(id: string): Promise<void> {
    safeId(id)
    return this.locked(async () => {
      await unlink(join(this.directory, 'games', id + '.json'))
      this.entries = this.entries.filter((entry) => entry.id !== id)
      if (this.state.lastId === id) this.state.lastId = null
      await this.saveState()
    })
  }
  savePreferences(value: Preferences): Promise<void> {
    const preferences = validatePreferences(value)
    return this.locked(async () => {
      this.state.preferences = preferences
      await this.saveState()
    })
  }
  updateEngine(engine: EngineProfile): Promise<EngineProfile> {
    return this.locked(async () => {
      if (isBundledEngineId(engine.id)) {
        if (engine.id === 'stockfish') this.state.bundledOptions = structuredClone(engine.options)
        else if (engine.id === REGICIDE_ID)
          this.state.regicideOptions = structuredClone(engine.options)
        else this.state.bundledLiteOptions = structuredClone(engine.options)
      } else {
        if (engine.bundled) throw new Error('Unknown bundled engine.')
        this.state.engines = [...this.state.engines.filter((e) => e.id !== engine.id), engine]
      }
      await this.saveState()
      return isBundledEngineId(engine.id) ? { ...engine, ...this.engine(engine.id) } : engine
    })
  }
  removeEngine(id: string): Promise<void> {
    if (isBundledEngineId(id)) throw new Error('Bundled engines cannot be removed.')
    return this.locked(async () => {
      this.state.engines = this.state.engines.filter((engine) => engine.id !== id)
      if (this.state.preferences.engineId === id) this.state.preferences.engineId = 'stockfish'
      if (this.state.preferences.checkersEngineId === id)
        this.state.preferences.checkersEngineId = REGICIDE_ID
      await this.saveState()
    })
  }
}
