import { useBoardAppearance } from '@/components/chess/piece-theme'
import type { CheckersStyleId } from '../../../../shared/appearance'
import type { CheckersPiece } from '../../../../shared/games/checkers'

const pictures = import.meta.glob<string>('../../assets/checkers/*/*.{svg,avif}', {
  eager: true,
  query: '?url',
  import: 'default'
})
const images = Object.fromEntries(
  Object.entries(pictures).map(([path, url]) => [path.match(/(\w+\/\w+)\.\w+$/)![1], url])
)

/** A checkers man or king of the chosen set, or of `set`. */
export function CheckersPieceArt({
  piece,
  set,
  className
}: {
  piece: CheckersPiece
  set?: CheckersStyleId
  className?: string
}): React.JSX.Element {
  const { checkersStyle } = useBoardAppearance()
  return (
    <img
      src={images[`${set ?? checkersStyle.id}/${piece.color[0]}${piece.king ? 'k' : 'm'}`]}
      alt=""
      draggable={false}
      data-checkers-piece
      className={className}
    />
  )
}
