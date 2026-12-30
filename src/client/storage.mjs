/**
 * Versioned atomic in-memory / adapter-backed store for P4/P6 transaction safety.
 * Guarantees cancelled or quota-failing writes commit nothing and leave prior state intact.
 */
export function createAtomicStore(initialValue, opts = {}) {
  let current = structuredClone(initialValue);
  let version = 1;
  const maxBytes = opts.maxBytes ?? 512_000;

  return {
    get() {
      return structuredClone(current);
    },
    version() {
      return version;
    },
    replaceAtomic(nextValue) {
      let serialized;
      try {
        serialized = JSON.stringify(nextValue);
      } catch {
        return { ok: false, error: 'Unserializable store value' };
      }
      if (new TextEncoder().encode(serialized).byteLength > maxBytes) {
        return { ok: false, error: 'Storage quota exceeded; prior state preserved' };
      }
      current = structuredClone(nextValue);
      version += 1;
      return { ok: true, version };
    },
  };
}
