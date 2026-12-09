export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString()
}

// A YYYY-MM-DD calendar day; new Date('YYYY-MM-DD') would read it as UTC midnight.
export function formatLocalDate(day: string): string {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, month - 1, date).toLocaleDateString()
}
