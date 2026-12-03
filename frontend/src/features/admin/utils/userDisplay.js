const fullDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  hour12: false, timeZone: 'Europe/Stockholm',
});
const relativeDate = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

export function userName(user) {
  return `${user.firstName} ${user.lastName}`.trim();
}

export function formatUserDate(value) {
  return value ? fullDate.format(new Date(value)) : '—';
}

export function relativeUserDate(value, now = Date.now()) {
  if (!value) return '—';
  const seconds = (new Date(value).getTime() - now) / 1000;
  for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (Math.abs(seconds) >= size) return relativeDate.format(Math.round(seconds / size), unit);
  }
  return 'Just now';
}
