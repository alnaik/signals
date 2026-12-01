// A press that runs for a while (Narrow, Make proof folder, Write a draft) may start from its block
// on the thread or from the thread's footer: both show it running, and a second one never starts.
import { useEffect, useState } from "react";

const running = new Set<string>();
const listeners = new Set<() => void>();
const tell = () => {
  for (const l of listeners) l();
};

/** Run the press named `key` unless it is running already; undefined when it was. */
export async function press<T>(key: string, run: () => Promise<T>): Promise<T | undefined> {
  if (running.has(key)) return undefined;
  running.add(key);
  tell();
  try {
    return await run();
  } finally {
    running.delete(key);
    tell();
  }
}

/** Is the press named `key` running, wherever it was started? */
export function usePressing(key: string): boolean {
  const [on, setOn] = useState(running.has(key));
  useEffect(() => {
    const l = () => setOn(running.has(key));
    listeners.add(l);
    l();
    return () => {
      listeners.delete(l);
    };
  }, [key]);
  return on;
}
