import { useSyncExternalStore } from 'react';

// One short message at the bottom of the screen after something is done, such as "Saved".
let message = '';
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

export function announce(text: string) {
  message = text;
  clearTimeout(timer);
  if (text) timer = setTimeout(() => announce(''), 8_000);
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useAnnouncement = () => useSyncExternalStore(subscribe, () => message);
