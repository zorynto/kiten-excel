// What the pane remembers on this computer. NEVER the workbook: anything stored in the file itself travels with the file, and so would the key.
export interface Store {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export const K = { key: "zorynto.kiten.key", base: "zorynto.kiten.base", rps: "zorynto.kiten.rps", fields: "zorynto.kiten.fields", review: "zorynto.kiten.review" } as const;

/** localStorage when the host allows it; memory for this session when it does not (some hosts block it). */
export function browserStore(): Store {
  const mem = new Map<string, string>();
  const ls = (): Storage | null => {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  };
  return {
    get(key) {
      try { return ls()?.getItem(key) ?? mem.get(key) ?? null; } catch { return mem.get(key) ?? null; }
    },
    set(key, value) {
      mem.set(key, value);
      try { ls()?.setItem(key, value); } catch { /* memory only */ }
    },
    remove(key) {
      mem.delete(key);
      try { ls()?.removeItem(key); } catch { /* nothing */ }
    },
  };
}
