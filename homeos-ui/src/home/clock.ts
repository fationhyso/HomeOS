export function formatClock(date: Date, twelveHour: boolean) {
  const hours = date.getHours(), minutes = String(date.getMinutes()).padStart(2, '0')
  return twelveHour ? `${hours % 12 || 12}:${minutes}` : `${String(hours).padStart(2, '0')}:${minutes}`
}
