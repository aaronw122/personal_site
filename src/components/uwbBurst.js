let current = null;
const listeners = new Set();

export function publishBurst(signs) {
  current = signs;
  for (const listener of listeners) listener(signs);
}

export function subscribeBurst(listener) {
  listeners.add(listener);
  if (current) listener(current);
  return () => listeners.delete(listener);
}
