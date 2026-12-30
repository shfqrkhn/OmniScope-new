// H8 helper: placeholders become inline Lucide SVGs; unknown names fail the build.
import assert from 'node:assert/strict';
import test from 'node:test';
import { inlineIcons } from '../../tools/icons.mjs';

test('a placeholder becomes a decorative inline svg with shapes', () => {
  const out = inlineIcons('<button><svg class="icon" data-icon="plus"></svg></button>');
  assert.match(out, /<svg class="icon" data-icon="plus"[^>]*aria-hidden="true"[^>]*focusable="false"[^>]*>/);
  assert.match(out, /<path d="M5 12h14"\/><path d="M12 5v14"\/>/);
  assert.match(out, /stroke="currentColor"/);
});

test('already-filled svgs are left alone', () => {
  const html = '<svg data-icon="plus"><path d="M0 0h1"/></svg>';
  assert.equal(inlineIcons(html), html);
});

test('an unknown icon name fails instead of shipping an empty box', () => {
  assert.throws(() => inlineIcons('<svg data-icon="not-a-real-icon"></svg>'), /not-a-real-icon/);
});
