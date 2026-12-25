export const KEY_MS = 600_000;

// One result for each key in KEY_MS: calls at the same time share it, a failed one frees the key.
export const recentKeys = <T>(now: () => number = Date.now) => {
  const kept = new Map<string, { at: number; result: Promise<T> }>();
  const prune = () => {
    for (const [key, { at }] of kept) if (now() - at >= KEY_MS) kept.delete(key);
  };
  return (key: string, make: () => Promise<T>): Promise<T> => {
    prune();
    const found = kept.get(key);
    if (found) return found.result;
    const result = make();
    kept.set(key, { at: now(), result });
    // A late failure must not drop a newer result of the same key.
    result.catch(() => {
      if (kept.get(key)?.result === result) kept.delete(key);
    });
    return result;
  };
};
