import { devices, expect, test } from '@playwright/test';

function disableWebGL() {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...options) {
    if (type.startsWith('webgl') || type === 'experimental-webgl') return null;
    return original.call(this, type, ...options);
  };
}

test('a narrow touch screen can play and rotate without covering the inventory', async ({ browser }) => {
  const context = await browser.newContext({
    ...devices['iPhone SE'], defaultBrowserType: undefined, viewport: { width: 320, height: 568 },
  });
  try {
    const page = await context.newPage();
    await context.addInitScript(disableWebGL);
    await context.addInitScript(() => localStorage.setItem('windward-v1:tide-eye', JSON.stringify({
      version: 1, inventory: { timber: 1 },
    })));
    await page.goto('/windward/');
    await page.locator('#map-choice').selectOption('tide-eye');
    await page.locator('#start').tap();
    await expect(page.locator('body')).toHaveAttribute('data-input', 'touch');
    await expect(page.locator('#field-lite')).toBeVisible();
    await expect(page.locator('#touch')).toBeVisible();
    await page.locator('[data-act=sneak]').tap();
    await expect(page.locator('[data-act=sneak]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-act=talk]').tap();
    await expect(page.locator('#message')).toContainText('芦歌');
    for (const width of [667, 568, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 320 });
      const [moves, actions, belt, documentWidth] = await Promise.all([
        page.locator('.touch-pad').boundingBox(), page.locator('.touch-actions').boundingBox(),
        page.locator('#belt').boundingBox(), page.evaluate(() => document.documentElement.scrollWidth),
      ]);
      expect(documentWidth).toBe(width);
      for (const group of [moves, actions]) {
        const overlaps = group.x < belt.x + belt.width && group.x + group.width > belt.x
          && group.y < belt.y + belt.height && group.y + group.height > belt.y;
        expect(overlaps).toBe(false);
      }
    }
    await page.locator('#menu').tap();
    await expect(page.locator('#pause')).toBeVisible();
    await page.locator('#resume').tap();
    await expect(page.locator('#crosshair')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('Canvas fallback renders a playable first-person world without WebGL or pointer lock', async ({ page }) => {
  const graphicsRequests = [];
  page.on('request', (request) => { if (request.url().includes('/vendor/three.mjs')) graphicsRequests.push(request.url()); });
  await page.addInitScript(disableWebGL);
  await page.addInitScript(() => { HTMLElement.prototype.requestPointerLock = undefined; });
  await page.goto('/windward/');
  await page.locator('#start').click();
  await expect(page.locator('#field-lite')).toBeVisible();
  await expect(page.locator('#belt')).toBeHidden();
  await expect(page.locator('#item')).toBeHidden();
  await expect.poll(() => page.locator('#field-lite').evaluate((canvas) => {
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    return new Set(Array.from({ length: pixels.length / 64 | 0 }, (_, i) => pixels[i * 64])).size;
  })).toBeGreaterThan(10);
  await page.keyboard.press('f');
  await expect(page.locator('#message')).toContainText('松鸢');
  const viewport = page.viewportSize();
  await page.mouse.move(viewport.width/2, viewport.height/2);
  await page.mouse.down();
  await page.mouse.move(viewport.width/2 + 140, viewport.height/2 + 97, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('#aim')).toHaveText('风苇');
  await page.keyboard.down('q');
  const reed = page.locator('#belt button').nth(3).locator('.slot-count');
  await expect(page.locator('#mining')).toBeVisible();
  await expect(reed).toHaveText('1');
  await page.keyboard.up('q');
  await expect(page.locator('#item')).toBeVisible();
  await expect(page.getByRole('button', { name: '风苇' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+r');
  await expect(reed).toBeEmpty();
  await expect(page.locator('#belt')).toBeHidden();
  await expect(page.locator('#item')).toBeHidden();
  await page.keyboard.press('e');
  await expect(page.locator('#crafting')).toBeVisible();
  await page.locator('#close-crafting').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause')).toBeVisible();
  await expect(page.locator('#quality-status')).toContainText('兼容');
  expect(graphicsRequests).toEqual([]);
});

test('locked mouse supports overlapping buttons, held placement and middle-click picking', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('windward-quality', 'lite');
    localStorage.setItem('windward-v1:fern-sill', JSON.stringify({
      version: 1, inventory: { turf: 10, timber: 1 },
    }));
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/windward/');
  await page.locator('#start').click();
  await expect.poll(() => page.evaluate(() => document.pointerLockElement?.id)).toBe('field');
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', { movementY: 235 })));
  await expect(page.locator('#aim')).toHaveText('风苔');
  await page.keyboard.press('Digit1');
  const turf = page.getByRole('button', { name: '风苔' });
  await page.mouse.down({ button: 'left' });
  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'left' });
  await expect(turf.locator('.slot-count')).toHaveText('8');
  await page.mouse.up({ button: 'right' });
  await expect(page.locator('#aim')).toHaveText('风苔');
  await page.keyboard.press('Digit3');
  await page.mouse.down({ button: 'middle' });
  await page.mouse.up({ button: 'middle' });
  await expect(turf).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.down({ button: 'left' });
  await expect.poll(async () => Number(await turf.locator('.slot-count').textContent())).toBeGreaterThanOrEqual(9);
  await page.mouse.up({ button: 'left' });
  expect(errors).toEqual([]);
});

test('a standard gamepad can enter a map, interact and pause', async ({ page }) => {
  await page.addInitScript(disableWebGL);
  await page.addInitScript(() => {
    HTMLElement.prototype.requestPointerLock = undefined;
    window.padButtons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    Object.defineProperty(navigator, 'getGamepads', { value: () => [{
      index: 0, mapping: 'standard', axes: [0, 0, 0, 0], buttons: window.padButtons,
    }] });
  });
  await page.goto('/windward/');
  async function press(index, result) {
    await page.evaluate((i) => { window.padButtons[i] = { pressed: true, value: 1 }; }, index);
    await result;
    await page.evaluate((i) => { window.padButtons[i] = { pressed: false, value: 0 }; }, index);
  }
  await page.waitForFunction(() => document.querySelector('#field-lite').width > 300);
  await press(0, expect(page.locator('#hud')).toBeVisible());
  await expect(page.locator('body')).toHaveAttribute('data-input', 'gamepad');
  await press(2, expect(page.locator('#message')).toContainText('松鸢'));
  const { width, height } = page.viewportSize();
  await page.mouse.move(width/2, height/2);
  await page.mouse.down();
  await page.mouse.move(width/2 + 140, height/2 + 97, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('#aim')).toHaveText('风苇');
  const reed = page.getByRole('button', { name: '风苇' });
  await press(7, expect(reed.locator('.slot-count')).toHaveText('1'));
  await press(6, expect(page.locator('#belt')).toBeHidden());
  await press(9, expect(page.locator('#pause')).toBeVisible());
  await expect(page.locator('#pause-help')).toContainText('摇杆');
});

test('a hybrid device can switch from touch to mouse in the same session', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses Chromium hybrid input emulation');
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
  try {
    await context.addInitScript(disableWebGL);
    const page = await context.newPage();
    await page.goto('/windward/');
    await page.locator('#start').tap();
    await expect(page.locator('#touch')).toBeVisible();
    await page.mouse.click(512, 280);
    await expect(page.locator('body')).toHaveAttribute('data-input', 'keyboard');
    await expect(page.locator('#touch')).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.pointerLockElement?.id)).toBe('field');
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('lifting a second contact does not interrupt a held touch mining action', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses Chromium touch injection');
  const context = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
  try {
    await context.addInitScript(disableWebGL);
    const page = await context.newPage();
    await page.goto('/windward/');
    await page.locator('#start').tap();
    const input = await context.newCDPSession(page);
    await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 145, y: 230, id: 1 }] });
    await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 221, y: 283, id: 1 }] });
    await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.locator('#aim')).toHaveText('风苇');
    const { x, y, width, height } = await page.locator('[data-act=dig]').boundingBox();
    await input.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: x + width/2, y: y + height/2, id: 2 }],
    });
    await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', pointerId: 999 })));
    const reed = page.getByRole('button', { name: '风苇' });
    await expect(reed.locator('.slot-count')).toHaveText('1');
    await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(reed).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-act=place]').tap();
    await expect(page.locator('#belt')).toBeHidden();
  } finally {
    await context.close();
  }
});
