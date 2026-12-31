import crypto from 'node:crypto';
import { MAX_BUNDLE_BYTES, MAX_MANIFEST_BYTES, projectSnapshot, validateSnapshotCore } from './validate-core.mjs';

export { MAX_BUNDLE_BYTES, MAX_MANIFEST_BYTES, projectSnapshot };

export function validateSnapshot(manifestRaw, bundleRaw) {
  const bundleBuf = Buffer.isBuffer(bundleRaw)
    ? bundleRaw
    : typeof bundleRaw === 'string'
      ? Buffer.from(bundleRaw, 'utf8')
      : bundleRaw instanceof Uint8Array
        ? Buffer.from(bundleRaw)
        : null;
  const actualBundleHash = bundleBuf ? crypto.createHash('sha256').update(bundleBuf).digest('hex') : '';
  return validateSnapshotCore(manifestRaw, bundleRaw, actualBundleHash);
}
