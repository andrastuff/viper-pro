/** Bumped after a delete/clear/rename/new title so every open history view (sidebar, embed drawer) reloads. */
let version = 0;
const listeners = new Set<() => void>();

export function refreshHistory(): void {
  version += 1;
  listeners.forEach((listener) => listener());
}

export function subscribeHistory(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const historyVersion = () => version;
