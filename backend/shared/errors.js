export function httpError(status, message, fields, details) {
  return Object.assign(new Error(message), { status, fields, details });
}
