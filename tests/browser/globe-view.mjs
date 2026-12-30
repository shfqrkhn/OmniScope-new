// H6, H7: behaviour of the 3D globe, judged from what it draws and what it requests.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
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
} finally {
  await browser.close();
  await servers.close();
}
