import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/lib/utils'
import type { LibraryEntry } from '../../../../shared/types'
import { GAMES } from '../../../../shared/games'

/** Matches .ph-library-row in main.css. */
const ROW_HEIGHT = 54
const LIST_HEIGHT = 384
/** Rows are drawn in blocks: the one in view, and one before and after it. */
const BLOCK_ROWS = 20

/** The studies matching the search. Only the rows around the visible ones are drawn. */
export function LibraryList({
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
  const [block, setBlock] = useState(0)
  const start = Math.max(0, block - 1) * BLOCK_ROWS
  const shown = entries.slice(start, (block + 2) * BLOCK_ROWS)
  return (
    <div
      className="overflow-y-auto"
      // As tall as the whole library, so the dialog keeps its place while a search narrows it.
      style={{ maxHeight: LIST_HEIGHT, minHeight: Math.min(total * ROW_HEIGHT, LIST_HEIGHT) }}
      onScroll={(event) =>
        setBlock(Math.floor(event.currentTarget.scrollTop / ROW_HEIGHT / BLOCK_ROWS))
      }
    >
      <div
        style={{
          paddingTop: start * ROW_HEIGHT,
          paddingBottom: Math.max(0, entries.length - start - shown.length) * ROW_HEIGHT
        }}
      >
        {shown.map((entry) => (
          <div key={entry.id} className="ph-library-row flex items-center gap-2 rounded-md px-2">
            <Button
              variant="ghost"
              className="h-auto min-w-0 flex-1 justify-start py-1 text-left"
              aria-label={`Open ${entry.title}`}
              onClick={() => onOpen(entry.id)}
            >
              <span className="min-w-0">
                <span className="block truncate text-sm">{entry.title}</span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {GAMES[entry.kind ?? 'chess'].name} · {Math.ceil(entry.moves / 2)}{' '}
                  {entry.moves > 0 && entry.moves <= 2 ? 'move' : 'moves'} ·{' '}
                  {entry.result === '*' ? '' : `${entry.result} · `}
                  {formatDate(entry.updatedAt)}
                </span>
              </span>
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Delete ${entry.title}`}
              onClick={() => {
                if (window.confirm(`Delete "${entry.title}"?`)) onDelete(entry.id)
              }}
            >
              <Trash2 size={14} />
            </Button>
          </div>
        ))}
      </div>
      {entries.length ? null : children}
    </div>
  )
}
