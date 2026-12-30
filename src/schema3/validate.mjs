import crypto from 'node:crypto';
import {
  MAX_MANIFEST_BYTES,
  MAX_BUNDLE_BYTES,
  validateSnapshotCore,
  projectSnapshot,
} from './validate-core.mjs';

export { MAX_MANIFEST_BYTES, MAX_BUNDLE_BYTES, projectSnapshot };

export function validateSnapshot(manifestRaw, bundleRaw) {
  const bundleBuf = Buffer.isBuffer(bundleRaw)
    ? bundleRaw
    : typeof bundleRaw === 'string'
      ? Buffer.from(bundleRaw, 'utf8')
      : bundleRaw instanceof Uint8Array
        ? Buffer.from(bundleRaw)
        : null;
  const actualBundleHash = bundleBuf
    ? crypto.createHash('sha256').update(bundleBuf).digest('hex')
    : '';
  return validateSnapshotCore(manifestRaw, bundleRaw, actualBundleHash);
}
