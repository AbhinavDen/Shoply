export function orderReference(id) {
  // Seeded orders share their first UUID segment, so display their unique final segment.
  const reference = id.startsWith('00000006-0000-4000-8000-') ? id.slice(-12) : id.slice(0, 8);
  return '#' + reference.toUpperCase();
}
