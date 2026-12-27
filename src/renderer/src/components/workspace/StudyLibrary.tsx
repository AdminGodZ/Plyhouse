import { useMemo, useState } from 'react'
import { Search, Trash2 } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { SegmentedThumb } from '@/components/ui/segmented'
import type { PlyhouseController } from '@/lib/controller-types'
import { segmentedProps } from '@/lib/segmented'
import { movesText, resultText } from '@/lib/study-text'
import { formatDate } from '@/lib/utils'
import { GAMES, GAME_KINDS, type GameKind } from '../../../../shared/games'
import type { LibraryEntry } from '../../../../shared/types'
import { BoardThumbnail } from './BoardThumbnail'

const COLUMNS = 3
/** A board, the two lines below it and the space to the next row. */
const ROW_HEIGHT = 236
/** Rows drawn above and below the visible ones. */
const SPARE_ROWS = 2

const kindOf = (entry: LibraryEntry): GameKind => entry.kind ?? 'chess'

/** Every study as a board. Only the rows around the visible ones are drawn. */
function Studies({
  entries,
  total,
  onOpen,
  onDelete,
  children
}: {
  entries: LibraryEntry[]
  /** Studies in the whole library. */
  total: number
  onOpen: (id: string) => void
  onDelete: (id: string) => void
  /** Shown when there are no entries. */
  children: React.ReactNode
}): React.JSX.Element {
  const [firstRow, setFirstRow] = useState(0)
  const rows = Math.ceil(entries.length / COLUMNS)
  const start = Math.max(0, Math.min(firstRow, rows - 1) - SPARE_ROWS)
  // The list shows up to three rows at once.
  const end = Math.min(rows, start + 3 + 2 * SPARE_ROWS)
  return (
    <div
      className="ph-studies-scroll"
      // As tall as the whole library, so the dialog keeps its place while a search narrows it.
      style={{ '--full': `${Math.ceil(total / COLUMNS) * ROW_HEIGHT}px` } as React.CSSProperties}
      onScroll={(event) => setFirstRow(Math.floor(event.currentTarget.scrollTop / ROW_HEIGHT))}
    >
      <ul
        className="ph-studies"
        style={{
          gridAutoRows: ROW_HEIGHT,
          paddingTop: start * ROW_HEIGHT,
          paddingBottom: (rows - end) * ROW_HEIGHT
        }}
      >
        {entries.slice(start * COLUMNS, end * COLUMNS).map((entry) => (
          <li key={entry.id}>
            <button
              type="button"
              className="ph-study"
              aria-label={`Open ${entry.title}`}
              onClick={() => onOpen(entry.id)}
            >
              <BoardThumbnail kind={kindOf(entry)} fen={entry.fen} />
              <b title={entry.title}>{entry.title}</b>
              <small>
                <span>{resultText(kindOf(entry), entry.result) || movesText(entry.moves)}</span>
                <span>{formatDate(entry.updatedAt)}</span>
              </small>
            </button>
            <button
              type="button"
              className="ph-study-delete"
              aria-label={`Delete ${entry.title}`}
              title="Delete"
              onClick={() => {
                if (window.confirm(`Delete "${entry.title}"?`)) onDelete(entry.id)
              }}
            >
              <Trash2 />
            </button>
          </li>
        ))}
      </ul>
      {entries.length ? null : children}
    </div>
  )
}

export function StudyLibrary({
  c,
  close
}: {
  c: PlyhouseController
  close: () => void
}): React.JSX.Element {
  const { library } = c
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<GameKind | 'all'>('all')
  const words = query.trim().toLowerCase()
  const entries = useMemo(
    () =>
      library.filter(
        (entry) =>
          (kind === 'all' || kindOf(entry) === kind) &&
          `${entry.title} ${entry.white} ${entry.black}`.toLowerCase().includes(words)
      ),
    [library, kind, words]
  )
  // A library with one of the games needs no filter for it.
  const mixed = useMemo(() => new Set(library.map(kindOf)).size > 1, [library])
  if (!library.length)
    return (
      <p className="py-10 text-center text-muted-foreground">
        Your games and studies are saved here automatically.
      </p>
    )
  const filters = ['all', ...GAME_KINDS] as const
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2.5">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label="Search studies"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`Search ${library.length} ${library.length === 1 ? 'study' : 'studies'}`}
            className="h-9 pl-9"
          />
        </div>
        {(mixed || kind !== 'all') && (
          <div
            className="ph-segmented"
            role="group"
            aria-label="Show"
            {...segmentedProps(filters.length, filters.indexOf(kind))}
          >
            <SegmentedThumb />
            {filters.map((filter) => (
              <button
                key={filter}
                type="button"
                aria-pressed={kind === filter}
                onClick={() => setKind(filter)}
              >
                {filter === 'all' ? 'All' : GAMES[filter].name}
              </button>
            ))}
          </div>
        )}
      </div>
      <Studies
        // Every search starts at the top.
        key={`${kind} ${words}`}
        entries={entries}
        total={library.length}
        onOpen={(id) => void c.loadStudy(id).then(close)}
        onDelete={(id) => void c.deleteStudy(id)}
      >
        <p className="py-10 text-center text-muted-foreground">
          No studies match “{query.trim()}”.
        </p>
      </Studies>
    </div>
  )
}
