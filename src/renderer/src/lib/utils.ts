export { cn } from 'cn'

export const capitalize = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1)

/** A day in the app's language, English: "Today", "Yesterday", "Dec 26" or "Dec 26, 2025". */
export const formatDate = (date: string, now = new Date()): string => {
  const d = new Date(date)
  if (Number.isNaN(d.getTime())) return date
  const midnight = (day: Date): number => new Date(day).setHours(0, 0, 0, 0)
  // Rounded, because a day has 23 or 25 hours when the clocks change.
  const days = Math.round((midnight(now) - midnight(d)) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString('en', {
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  })
}
