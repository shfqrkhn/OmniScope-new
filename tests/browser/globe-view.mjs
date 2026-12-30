// H6, H7: behaviour of the 3D globe, judged from what it draws and what it requests.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { writeRunRecord } from '../../tools/run-record.mjs';
import { createAlphaServers } from '../../tools/serve-alpha.mjs';

const servers = createAlphaServers({ publicPort: 0, privatePort: 0 });
const { publicOrigin } = await servers.start();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

// Pixels that visibly differ. Exact bytes vary with edge shading from one redraw to the next.
const judge = await browser.newPage();
const changed = (a, b) =>
  judge.evaluate(
    async (pair) => {
      const [x, y] = await Promise.all(
        pair.map(async (data) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height).data;
        }),
      );
      let n = 0;
      for (let i = 0; i < x.length; i += 4) {
        if (Math.max(...[0, 1, 2].map((c) => Math.abs(x[i + c] - y[i + c]))) > 32) n++;
      }
      return n;
    },
    [a.toString('base64'), b.toString('base64')],
  );
const sameView = async (a, b) => (await changed(a, b)) < 50;

// The drawn globe once two captures in a row agree.
async function settled(page) {
  let last = Buffer.alloc(0);
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(500);
    const shot = await page.locator('#globe-map canvas').screenshot();
    if (shot.equals(last)) return shot;
    last = shot;
  }
  throw new Error('globe never stopped changing');
}

async function open() {
  const page = await browser.newPage({ viewport: { width: 900, height: 800 }, reducedMotion: 'reduce' });
  await page.goto(publicOrigin);
  await page.locator('#globe-map canvas').waitFor();
  return page;
}

try {
  const page = await open();
  // Press reset with no pointer or focus left on the controls, so captures compare like with like.
  const reset = async () => {
    await page.click('#btn-whole-world');
    await page.locator('#btn-whole-world').blur();
    await page.mouse.move(0, 0);
    return settled(page);
  };
  const home = await reset();
  await page.locator('#globe-map canvas').focus();
  for (const key of ['ArrowLeft', 'ArrowDown', 'Shift+ArrowUp', 'Shift+ArrowRight', 'Equal']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(400);
  }
  await page.locator('#globe-map canvas').blur();
  assert.equal(await sameView(await settled(page), home), false, 'keyboard did not move the globe');
  assert.ok(await sameView(await reset(), home), 'reset did not show the opening view');
  console.log('Globe: reset returns to the whole world after keyboard movement.');

  // Picking and rotating ask the network for nothing, so no request can tell readers apart.
  const requests = [];
  page.context().on('request', (r) => requests.push(r.url()));
  const box = await page.locator('#globe-map canvas').boundingBox();
  const centre = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(...centre);
  await page.mouse.down();
  await page.mouse.move(centre[0] + 150, centre[1] + 60, { steps: 8 });
  await page.mouse.up();
  await page.mouse.click(...centre);
  await settled(page);
  assert.deepEqual(requests, []);
  console.log('Globe: rotating and picking made no request.');

  // What the globe says it drew: { areaId: [reportId] }.
  const drawn = async () => JSON.parse((await page.getAttribute('#globe-map', 'data-drawn')) ?? '{}');
  const cardIds = (selector) => page.locator(selector).evaluateAll((cards) => cards.map((c) => c.dataset.reportId));

  // Every marker has a card in the list.
  await reset();
  const listed = new Set(await cardIds('#view-world .card'));
  const onGlobe = Object.values(await drawn()).flat();
  assert.ok(onGlobe.length > 0, 'nothing drawn');
  assert.deepEqual(
    onGlobe.filter((id) => !listed.has(id)),
    [],
  );
  console.log('Globe: every marker has a list card.');

  // Every report shown for a chosen place is marked.
  await page.click('[data-tab="place"]');
  for (const area of await page.locator('#area-select option').evaluateAll((o) => o.map((x) => x.value))) {
    await page.selectOption('#area-select', area);
    const marked = new Set(Object.values(await drawn()).flat());
    const unmarked = await page
      .locator('#view-place .card[data-anchored="true"]')
      .evaluateAll((cards) => cards.map((c) => c.dataset.reportId));
    assert.deepEqual(
      unmarked.filter((id) => !marked.has(id)),
      [],
      `unmarked in ${area}`,
    );
  }
  console.log('Globe: reports listed for a place are marked.');

  // A marker holding several reports opens all of them.
  const [area, ids] = Object.entries(await drawn()).sort((a, b) => b[1].length - a[1].length)[0];
  assert.ok(ids.length > 1, 'fixture has no shared marker');
  await page.selectOption('#area-select', area);
  await page.locator('#globe-map').scrollIntoViewIfNeeded();
  await settled(page);
  const at = await page.locator('#globe-map canvas').boundingBox();
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await page.waitForTimeout(500);
  const opened = await page
    .locator('.card:has(details[open])')
    .evaluateAll((cards) => cards.filter((c) => c.checkVisibility()).map((c) => c.dataset.reportId));
  assert.deepEqual(
    ids.filter((id) => !opened.includes(id)),
    [],
  );
  console.log(`Globe: all ${ids.length} reports of one marker open.`);

  // Without WebGL, or after losing it, the list and place search still work.
  const listWorks = async (p) => {
    await p.locator('#view-world .card').first().waitFor();
    await p.click('[data-tab="place"]');
    await p.selectOption('#area-select', 'CA_QC');
    assert.ok((await p.locator('#view-place .card').count()) > 0);
  };
  const lost = await open();
  const errors = [];
  lost.on('pageerror', (e) => errors.push(e.message));
  await lost.evaluate(() => {
    const canvas = document.querySelector('#globe-map canvas');
    canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();
  });
  await listWorks(lost);
  assert.deepEqual(errors, []);
  const none = await browser.newPage();
  await none.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      return String(type).startsWith('webgl') ? null : real.call(this, type, ...rest);
    };
  });
  await none.goto(publicOrigin);
  await none.locator('#globe-stage[data-state="unavailable"]').waitFor();
  await listWorks(none);
  console.log('Globe: list and place search work with WebGL lost or absent.');
} finally {
  await browser.close();
  await servers.close();
}
writeRunRecord('globe-view', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: {},
});
