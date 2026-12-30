/**
 * P5 Defense-in-depth runtime network lockdown for the offline Private workspace.
 * Complements the HTTP/meta Content-Security-Policy (default-src 'none'; connect-src 'none')
 * by neutralizing outbound browser network primitives at boot.
 */
const BLOCK_ERROR = 'Blocked: OmniScope Private workspace forbids all network requests.';

function blockedFn() {
  throw new Error(BLOCK_ERROR);
}

class BlockedNetworkApi {
  constructor() {
    throw new Error(BLOCK_ERROR);
  }
}

export function lockDownPrivateNetwork(target = globalThis) {
  const locked = [];
  const replace = (obj, prop, value) => {
    if (!obj) return;
    try {
      Object.defineProperty(obj, prop, {
        value,
        writable: false,
        configurable: false,
      });
      locked.push(prop);
    } catch {
      try {
        obj[prop] = value;
        locked.push(prop);
      } catch {
        // Property already non-writable/non-configurable on this runtime.
      }
    }
  };

  replace(target, 'fetch', () => Promise.reject(new Error(BLOCK_ERROR)));
  replace(target, 'XMLHttpRequest', BlockedNetworkApi);
  replace(target, 'WebSocket', BlockedNetworkApi);
  replace(target, 'EventSource', BlockedNetworkApi);
  if (target.navigator && typeof target.navigator === 'object') {
    replace(target.navigator, 'sendBeacon', blockedFn);
  }
  return { ok: true, locked };
}
