import { validateStoredMateEvidence } from './review-mate-evidence'
import { mkdir, readFile, writeFile, rename, unlink, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type {
  BootstrapData,
  EngineOption,
  EngineProfile,
  GameDocument,
  LibraryEntry,
  Preferences
} from '../shared/types'
import {
  defaultPreferences,
  isId,
  parseGameJson,
  safeId,
  validateGame as validateGameBase,
  validatePreferences
} from '../shared/validation'
import { DEFAULT_PIECE_STYLE, isOwnPiecesId, type OwnPiecesId } from '../shared/appearance'
import { toLibraryEntry } from '../shared/game'
import { validateOwnPieces, type OwnPieces } from '../shared/own-pieces'
import {
  REGICIDE_ID,
  REGICIDE_NAME,
  bundledEngines,
  isBundledEngineId,
  shortName
} from './bundled-engines'
import { REGICIDE_DEFAULT_OPTIONS, REGICIDE_OPTIONS } from './regicide'

const validateGame = (value: unknown): GameDocument =>
  validateStoredMateEvidence(validateGameBase(value))

/** A study has at most 10 million characters, and none takes more than three bytes. */
const MAX_FILE_SIZE = 30_000_000

/** The index grows with the library, by about 350 bytes for a study. */
const MAX_INDEX_SIZE = 300_000_000

/** So many studies that the index is unsure about are read before Home appears. */
const AT_ONCE = 100

/** After this time without a deleted study, the index forgets it too. */
const FORGET_MS = 500

/** Refuses what would never end or fill the memory: pipes, devices and huge files. */
async function fileInfo(
  file: string,
  maxSize = MAX_FILE_SIZE
): Promise<{ mtimeMs: number; size: number }> {
  const info = await stat(file)
  if (!info.isFile() || info.size > maxSize) throw new Error('This is not a file of Plyhouse.')
  return info
}

async function readText(file: string, maxSize?: number): Promise<string> {
  await fileInfo(file, maxSize)
  return readFile(file, 'utf8')
}

const parseGame = (text: string): GameDocument => validateStoredMateEvidence(parseGameJson(text))

const errorCode = (error: unknown): unknown => (error as { code?: unknown } | undefined)?.code

/**
 * Writes a file that must not be there yet, so it can't lead somewhere else. One left behind by a
 * crash goes first.
 */
async function writeNew(file: string, text: string): Promise<void> {
  const write = (): Promise<void> => writeFile(file, text, { encoding: 'utf8', flag: 'wx' })
  try {
    await write()
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error
    await unlink(file)
    await write()
  }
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
interface GameFile {
  file: string
  modified: number
  size: number
}
/** What a game file held when it was last read. A file changed since is read again. */
interface IndexedGame extends Omit<GameFile, 'file'> {
  entry: LibraryEntry
}
function isIndexed(value: unknown): value is IndexedGame {
  const { modified, size, entry } = (value ?? {}) as IndexedGame
  return (
    typeof modified === 'number' &&
    typeof size === 'number' &&
    !!entry &&
    [entry.id, entry.title, entry.updatedAt, entry.white, entry.black, entry.result].every(
      (text) => typeof text === 'string'
    ) &&
    typeof entry.moves === 'number' &&
    // Home draws the position.
    (entry.fen === undefined || (typeof entry.fen === 'string' && entry.fen.length <= 200)) &&
    (entry.kind === undefined || entry.kind === 'chess' || entry.kind === 'checkers')
  )
}
/**
 * Raise the version when LibraryEntry changes, so every game is read again. Until that is done, the
 * window shows the old entries that `isIndexed` accepts.
 */
const INDEX_VERSION = 2

const newestFirst = (a: LibraryEntry, b: LibraryEntry): number =>
  b.updatedAt.localeCompare(a.updatedAt)

/** Whether a study is listed as it is. Its file was read just now. */
const isRight = (listed: LibraryEntry, read: LibraryEntry): boolean =>
  (Object.keys(read) as (keyof LibraryEntry)[]).every((key) => listed[key] === read[key])

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/** The usable ones of stored engine options, or nothing. */
function storedOptions(value: unknown): EngineProfile['options'] | undefined {
  if (!isObject(value)) return undefined
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string | number | boolean] =>
      ['string', 'number', 'boolean'].includes(typeof entry[1])
    )
  )
}

const isAvailableOption = (value: unknown): value is EngineOption =>
  isObject(value) &&
  typeof value.name === 'string' &&
  ['spin', 'check', 'combo', 'string', 'button'].includes(String(value.type)) &&
  (value.default === undefined || typeof value.default === 'string') &&
  (value.values === undefined ||
    (Array.isArray(value.values) && value.values.every((choice) => typeof choice === 'string')))

/** One of the user's own engines as it was stored, or nothing if it can't be used. */
function storedEngine(value: unknown): EngineProfile[] {
  if (
    !isObject(value) ||
    value.bundled ||
    !isId(value.id) ||
    isBundledEngineId(value.id) ||
    typeof value.name !== 'string' ||
    typeof value.path !== 'string'
  )
    return []
  const { availableOptions, games, scoreSide } = value
  const engine = { ...value, bundled: false, options: storedOptions(value.options) ?? {} }
  return [
    {
      ...(engine as unknown as EngineProfile),
      name: shortName(value.name),
      // The engine names its options again when it starts.
      availableOptions: Array.isArray(availableOptions)
        ? availableOptions.filter(isAvailableOption)
        : undefined,
      games:
        Array.isArray(games) && games.every((game) => game === 'chess' || game === 'checkers')
          ? games
          : undefined,
      scoreSide:
        scoreSide === 'mover' || scoreSide === 'black' || scoreSide === 'white'
          ? scoreSide
          : undefined
    }
  ]
}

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
  /** Studies that are listed as the index knows them, and what the new index holds so far. */
  private unchecked?: { files: (GameFile & IndexedGame)[]; games: Map<string, IndexedGame> }
  private check?: Promise<boolean>
  private queue: Promise<unknown> = Promise.resolve()
  private recovery: Promise<void> | null = null
  /** The files of deleted studies that the index still knows. */
  private forgotten: string[] = []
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
    await writeNew(temp, JSON.stringify(data))
    await rename(temp, path)
  }
  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.queue.then(fn)
    this.queue = task.catch(() => {})
    return task
  }
  /** Until everything that was asked for so far is on disk, or has failed. */
  async settled(): Promise<void> {
    await this.queue
  }
  async initialize(): Promise<void> {
    await mkdir(join(this.directory, 'games'), { recursive: true })
    const state = await this.readState()
    let preferences = { ...defaultPreferences }
    try {
      preferences = validatePreferences(state.preferences!)
    } catch {
      /* Reset only the preferences; keep engines, their options and the last study. */
    }
    // Earlier development builds also bundled Cake; whoever chose it gets Regicide.
    if (preferences.checkersEngineId === 'cake') preferences.checkersEngineId = REGICIDE_ID
    const regicideOptions = storedOptions(state.regicideOptions)
    this.state = {
      lastId: state.lastId ?? null,
      preferences,
      engines: Array.isArray(state.engines) ? state.engines.flatMap(storedEngine) : [],
      bundledOptions: storedOptions(state.bundledOptions) ?? { ...bundledEngine.options },
      bundledLiteOptions: storedOptions(state.bundledLiteOptions) ?? {
        Hash: bundledEngines[1].hash
      },
      ...(regicideOptions && { regicideOptions })
    }
    this.entries = await this.readLibrary()
  }
  private async readState(): Promise<Partial<State>> {
    const file = join(this.directory, 'state.json')
    try {
      const state: unknown = JSON.parse(await readText(file))
      if (isObject(state)) return state
    } catch (error) {
      // First launch.
      if (errorCode(error) === 'ENOENT') return {}
    }
    // The next changed setting writes a new file. Keep what is in the damaged one.
    await rename(file, file + '.damaged').catch(() => undefined)
    return {}
  }
  /**
   * Lists the games without opening them all: only files the index does not know are read. Those it
   * is only unsure about are listed as it knows them when they are many, and `checkLibrary` reads
   * them. That happens after an update or when the library was copied.
   */
  private async readLibrary(): Promise<LibraryEntry[]> {
    const directory = join(this.directory, 'games')
    const files = (await readdir(directory)).filter((name) => name.endsWith('.json'))
    const { version, games: known } = await this.readIndex()
    const games = new Map<string, IndexedGame>()
    const changed: GameFile[] = []
    const unsure: (GameFile & IndexedGame)[] = []
    await Promise.all(
      files.map(async (file) => {
        const info = await fileInfo(join(directory, file)).catch(() => null)
        if (!info) return
        const { mtimeMs: modified, size } = info
        const game = known.get(file)
        if (game?.size !== size || file !== `${game.entry.id}.json`)
          changed.push({ file, modified, size })
        else if (game.modified !== modified || version !== INDEX_VERSION)
          unsure.push({ file, modified, size, entry: game.entry })
        else games.set(file, game)
      })
    )
    // The last ones that were saved are the likeliest to be different.
    unsure.sort((a, b) => b.modified - a.modified)
    changed.push(...unsure.splice(0, AT_ONCE))
    const copies = await this.readGames(changed, games)
    // Someone copied or renamed the file of a study. Without a name of its own, deleting one of them
    // would delete the other.
    for (const { file, game } of copies)
      try {
        game.id = randomUUID()
        const own = `${game.id}.json`
        await rename(join(directory, file), join(directory, own))
        await this.atomic(join(directory, own), game)
        const { mtimeMs: modified, size } = await stat(join(directory, own))
        games.set(own, { modified, size, entry: toLibraryEntry(game) })
        files.push(own)
      } catch {
        /* It is not listed, and the next start tries again. */
      }
    if (unsure.length) this.unchecked = { files: unsure, games }
    else if (
      known.size !== games.size ||
      copies.length ||
      changed.some(({ file }) => games.has(file))
    )
      // Without an index, the next start only takes longer.
      await this.writeIndex(games).catch(() => undefined)
    const listed = new Map(unsure.map(({ file, entry }) => [file, entry]))
    // Preserve directory order for ties.
    return files.flatMap((file) => games.get(file)?.entry ?? listed.get(file) ?? [])
  }
  /** Adds the studies in `files` to `games`. Gives those that have the name of another study. */
  private async readGames(
    files: GameFile[],
    games: Map<string, IndexedGame>
  ): Promise<{ file: string; game: GameDocument }[]> {
    const copies: { file: string; game: GameDocument }[] = []
    // Overlap reads, bounding the number of open files and study documents in memory.
    const batchSize = 4
    for (let i = 0; i < files.length; i += batchSize)
      // Leave malformed files on disk for recovery.
      await Promise.allSettled(
        files.slice(i, i + batchSize).map(async ({ file, modified, size }) => {
          const game = parseGame(await readFile(join(this.directory, 'games', file), 'utf8'))
          if (file === `${game.id}.json`)
            games.set(file, { modified, size, entry: toLibraryEntry(game) })
          else copies.push({ file, game })
        })
      )
    return copies
  }
  /**
   * Reads the studies that are only listed as the index knows them. Gives the whole library if any
   * of them is different, or nothing.
   */
  async checkLibrary(): Promise<LibraryEntry[] | null> {
    const different = await (this.check ??= this.readUnchecked())
    return different ? [...this.entries] : null
  }
  private async readUnchecked(): Promise<boolean> {
    if (!this.unchecked) return false
    const { files, games } = this.unchecked
    this.unchecked = undefined
    // A study with the name of another one is not listed. The next start gives it an own name.
    await this.readGames(files, games)
    return this.locked(async () => {
      // What was saved in the meantime has a new entry, and that one is right.
      const unchecked = new Set(files.map(({ entry }) => entry))
      let different = false
      let moved = false
      this.entries = this.entries.flatMap((entry) => {
        const read = unchecked.has(entry) ? games.get(`${entry.id}.json`)?.entry : entry
        if (read && isRight(entry, read)) return entry
        different = true
        if (!read) return []
        moved ||= read.updatedAt !== entry.updatedAt
        return read
      })
      // Otherwise every study keeps its place in the window.
      if (moved) this.entries.sort(newestFirst)
      // Some may have been deleted after they were read.
      const listed = new Set(this.entries.map(({ id }) => `${id}.json`))
      for (const file of games.keys()) if (!listed.has(file)) games.delete(file)
      await this.writeIndex(games).catch(() => undefined)
      return different
    })
  }
  private get indexPath(): string {
    return join(this.directory, 'index.json')
  }
  private async readIndex(): Promise<{ version: unknown; games: Map<string, IndexedGame> }> {
    try {
      const index = JSON.parse(await readText(this.indexPath, MAX_INDEX_SIZE))
      return {
        version: index.version,
        games: new Map(
          Object.entries(index.games).filter((game): game is [string, IndexedGame] =>
            isIndexed(game[1])
          )
        )
      }
    } catch {
      /* First launch or damaged index: read every game. */
    }
    return { version: INDEX_VERSION, games: new Map() }
  }
  private writeIndex(
    games: Map<string, IndexedGame>,
    version: unknown = INDEX_VERSION
  ): Promise<void> {
    return this.atomic(this.indexPath, { version, games: Object.fromEntries(games) })
  }
  private saveState(): Promise<void> {
    return this.atomic(join(this.directory, 'state.json'), this.state)
  }
  checkpoint(value: GameDocument): void {
    const game = validateGame(value)
    const path = join(this.directory, 'checkpoint.json')
    rmSync(path + '.tmp', { force: true })
    writeFileSync(path + '.tmp', JSON.stringify(game), { encoding: 'utf8', flag: 'wx' })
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
    const file = join(this.directory, 'checkpoint.json')
    try {
      const game = parseGame(await readText(file))
      // From its file: the index may not know its last change yet.
      const saved = await this.loadGame(game.id).catch(() => null)
      // An old one is left over from a start that could not save it.
      if (!saved || saved.updatedAt <= game.updatedAt) await this.saveGame(game)
      await unlink(file)
    } catch {
      /* Nothing to restore, or no space on the disk. Then the next start tries again. */
    }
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
    const stockfish = bundledEngines.map((engine) => ({
      id: engine.id,
      name: engine.name,
      bundled: true,
      options: {
        ...(engine.id === 'stockfish' ? this.state.bundledOptions : this.state.bundledLiteOptions)
      }
    }))
    return [
      ...[...stockfish, regicide].map((engine) => {
        const unavailable = this.availability?.(engine)
        return unavailable ? { ...engine, unavailable } : engine
      }),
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
    // The window keeps this order, and what it gets from `checkLibrary` has to follow it.
    this.entries.sort(newestFirst)
    return {
      games: [...this.entries],
      current,
      engines: this.engines(),
      preferences: { ...this.state.preferences },
      ownPieces: await this.ownPieces()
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
    return parseGame(await readText(join(this.directory, 'games', safeId(id) + '.json')))
  }
  deleteGame(id: string): Promise<void> {
    safeId(id)
    return this.locked(async () => {
      await unlink(join(this.directory, 'games', id + '.json'))
      this.entries = this.entries.filter((entry) => entry.id !== id)
      if (this.state.lastId === id) this.state.lastId = null
      await this.saveState()
      // The index holds the title and the players as well. Once for all that are deleted in a row.
      if (!this.forgotten.length) setTimeout(() => void this.forget(), FORGET_MS)
      this.forgotten.push(id + '.json')
    })
  }
  private forget(): Promise<void> {
    return this.locked(async () => {
      const { version, games } = await this.readIndex()
      const known = this.forgotten.splice(0).filter((file) => games.delete(file))
      // An old index stays an old one until every study is read.
      if (known.length) await this.writeIndex(games, version).catch(() => unlink(this.indexPath))
    }).catch(() => undefined)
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
  private piecesFile(id: OwnPiecesId): string {
    if (!isOwnPiecesId(id)) throw new Error('Invalid identifier.')
    return join(this.directory, 'pieces', id + '.json')
  }
  /** The user's own chess sets by name. A damaged one is left out. */
  private async ownPieces(): Promise<OwnPieces[]> {
    const files = await readdir(join(this.directory, 'pieces')).catch(() => [])
    const sets = await Promise.all(
      files
        .filter((file) => file.endsWith('.json'))
        .map(async (file) => {
          const id = file.slice(0, -'.json'.length) as OwnPiecesId
          try {
            return [validateOwnPieces({ ...JSON.parse(await readText(this.piecesFile(id))), id })]
          } catch {
            return []
          }
        })
    )
    return sets.flat().sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  }
  async addPieces(value: Omit<OwnPieces, 'id'>): Promise<OwnPieces> {
    const pieces = validateOwnPieces({ ...value, id: `own-${randomUUID()}` })
    const { name, pictures } = pieces
    return this.locked(async () => {
      await mkdir(join(this.directory, 'pieces'), { recursive: true })
      await this.atomic(this.piecesFile(pieces.id), { name, pictures })
      return pieces
    })
  }
  async removePieces(id: OwnPiecesId): Promise<void> {
    const file = this.piecesFile(id)
    return this.locked(async () => {
      await unlink(file)
      if (this.state.preferences.pieceStyle !== id) return
      this.state.preferences.pieceStyle = DEFAULT_PIECE_STYLE
      await this.saveState()
    })
  }
}
