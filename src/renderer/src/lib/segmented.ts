import type * as React from 'react'

export type SegmentedSize = 'sm' | 'default'

/** Props that size a `.ph-segmented` track and position its sliding thumb. */
export function segmentedProps(
  count: number,
  index: number,
  size: SegmentedSize = 'default'
): { 'data-size': SegmentedSize; 'data-empty': boolean; style: React.CSSProperties } {
  return {
    'data-size': size,
    'data-empty': index < 0,
    style: { '--count': count, '--index': Math.max(index, 0) } as React.CSSProperties
  }
}
