const dateFormatter = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Stockholm',
});

export function dashboardDate(value) {
  // Date-only chart values represent Stockholm calendar days, not UTC instants.
  return dateFormatter.format(new Date(value.length === 10 ? `${value}T12:00:00Z` : value));
}

export function counted(value, singular, plural = `${singular}s`) {
  return `${value} ${value === 1 ? singular : plural}`;
}
