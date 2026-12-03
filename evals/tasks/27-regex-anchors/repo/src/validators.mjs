export function isHexColor(s) {
  return /#([0-9a-f]{3}|[0-9a-f]{6})/i.test(s);
}

export function isUsername(s) {
  return /[a-z][a-z0-9_]{2,15}/.test(s) || s.length < 3;
}

export function isEmail(s) {
  return /.+@.+/.test(s);
}
