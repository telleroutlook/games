import { expect, test } from '@playwright/test';

test('game hub launches the Threedog WebGL game', async ({ page }) => {
  test.slow(Boolean(process.env.CI), 'Software WebGL can take longer to render in CI');
  await page.setViewportSize({ width: 960, height: 540 });
  await page.addInitScript(() => { HTMLElement.prototype.requestPointerLock = undefined; });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.locator('a[href="./windward/"]').click();
  await page.locator('#start').click();
  await expect(page.locator('#field-lite')).toBeHidden();
  await expect(page.locator('#field')).toBeVisible();
  await expect(page.locator('#hud')).toBeVisible();
  await expect(page.locator('#objective')).toHaveText('信风台 0 / 3');
  await page.locator('#menu').click();
  await expect(page.locator('#pause')).toBeVisible();
  expect(errors).toEqual([]);
});

test('two players on one island see each other and share chat', async ({ browser }) => {
  const first = await browser.newContext();
  const second = await browser.newContext();
  try {
    for (const context of [first, second]) {
      await context.addInitScript(() => localStorage.setItem('windward-quality', 'lite'));
    }
    const one = await first.newPage();
    const two = await second.newPage();

    async function join(page, name) {
      await page.goto('/windward/');
      await page.locator('#join-online').click();
      await page.locator('#call-sign').fill(name);
      await page.locator('#online-form button[type=submit]').click();
      await expect(page.locator('#open-chat')).toBeVisible();
    }

    await join(one, '木帆');
    await join(two, '芦灯');
    await expect(one.locator('#wind')).toContainText('2 人');
    await expect(two.locator('#wind')).toContainText('2 人');
    for (const page of [one, two]) {
      await page.keyboard.press('t');
      await expect(page.locator('#chat')).toBeVisible();
    }
    await one.locator('#chat-input').fill('出发去信风台');
    await one.locator('#chat-input').press('Enter');
    await expect(two.locator('#chat-log')).toContainText('木帆 · 出发去信风台');
    await second.close();
    await expect(one.locator('#wind')).toContainText('1 人');
  } finally {
    await first.close();
    await second.close();
  }
});

test('a reconnect receives the shared terrain edits', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('windward-quality', 'lite'));
  await page.goto('/windward/');
  const edits = await page.evaluate(async () => {
    function exchange(name, onMessage) {
      return new Promise((resolve, reject) => {
        const url = new URL('/api/sandbox/windward', location.href);
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        url.search = new URLSearchParams({ map: 'fern-sill', name }).toString();
        const socket = new WebSocket(url);
        socket.onerror = () => reject(new Error('联机连接失败'));
        socket.onmessage = ({ data }) => {
          const message = JSON.parse(data);
          if (message.type === 'error') reject(new Error(message.text));
          onMessage(message, socket, (result) => {
            socket.close();
            resolve(result);
          });
        };
      });
    }

    await exchange('采木者', (message, socket, done) => {
      if (message.type === 'welcome') socket.send(JSON.stringify({ kind: 'dig', at: [13, 5, 28] }));
      if (message.type === 'terrain' && message.id === null) {
        socket.send(JSON.stringify({ kind: 'pose', at: [16.5, 5, 28.5], yaw: 0 }));
        socket.send(JSON.stringify({
          kind: 'place', at: [16, 5, 28], id: 'timber', pose: { at: [16.5, 5, 29.5], yaw: 0 },
        }));
      }
      if (message.type === 'terrain' && message.id === 'timber') done();
    });
    return exchange('后来者', (message, _socket, done) => {
      if (message.type === 'welcome') done(message.edits);
    });
  });
  expect(edits['13,5,28']).toBeNull();
  expect(edits['16,5,28']).toBe('timber');
});
