export function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function initials(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase())
    .join('');
}
