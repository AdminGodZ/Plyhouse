export { cn } from 'cn'

/** A date in the app's language, English: "Dec 26, 2026". */
export const formatDate = (date: string): string => {
  const d = new Date(date)
  return Number.isNaN(d.getTime())
    ? date
    : d.toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })
}
