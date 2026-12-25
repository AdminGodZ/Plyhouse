import type { PlyhouseAPI } from '../shared/types'
declare global {
  interface Window {
    api: PlyhouseAPI
  }
}
