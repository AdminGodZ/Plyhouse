import { useEffect, useState } from 'react'
import type { UpdateNotice } from '../../../shared/types'

/** The newer version found while the app runs, or null. */
export function useUpdateNotice(): UpdateNotice | null {
  const [notice, setNotice] = useState<UpdateNotice | null>(null)
  useEffect(() => {
    const off = window.api?.onUpdateNotice?.(setNotice)
    // The first check may have finished before this page was there.
    void window.api?.updateNotice?.().then((known) => {
      if (known) setNotice(known)
    })
    return off
  }, [])
  return notice
}
