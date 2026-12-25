import { expect, test } from '@playwright/test';

test('solo battle starts offline and leaves the exploration save alone', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    HTMLElement.prototype.requestPointerLock = undefined;
    localStorage.setItem('windward-quality', 'lite');
  });
  await page.goto('/windward/');
  await expect(page.locator('#open-battle')).toBeEnabled();
  await context.setOffline(true);
  await page.locator('#open-battle').click();
  await page.locator('#solo-battle').click();
  await expect(page.locator('#objective')).toContainText('对战');
  await expect(page.locator('#battle-scores')).toHaveText('你 0 分');
  await expect(page.locator('#hearts')).toHaveAttribute('aria-label', '生命 5 / 5');
  await expect(page.locator('#belt')).toBeHidden();
  await page.keyboard.press('Escape');
  await page.locator('#leave').click();
  expect(await page.evaluate(() => localStorage.getItem('windward-v1:fern-sill'))).toBeNull();
  await page.locator('#start').click();
  await expect(page.locator('#belt')).toBeVisible();
  await expect(page.locator('#objective')).toContainText('信风台');
  expect(errors).toEqual([]);
});

test('the online battle lobby joins the selected map and shows the authoritative roster', async ({ browser }) => {
  const games = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    const [one, two] = await Promise.all(games.map(async (context, i) => {
      await context.addInitScript(() => localStorage.setItem('windward-quality', 'lite'));
      const page = await context.newPage();
      await page.goto('/windward/');
      await page.locator('#map-choice').selectOption('tide-eye');
      await page.locator('#open-battle').click();
      await page.locator('#call-sign').fill(i ? '芦灯' : '木帆');
      await page.locator('#online-submit').click();
      await expect(page.locator('#objective')).toContainText('对战');
      await expect(page.locator('#map-name')).toHaveText('潮眼环礁');
      return page;
    }));
    await expect(one.locator('#battle-scores')).toContainText('芦灯 0 分');
    await expect(two.locator('#battle-scores')).toContainText('木帆 0 分');
  } finally {
    await Promise.all(games.map((context) => context.close()));
  }
});

test('two live clients receive the same server-scored player knockout', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    async function join(name) {
      const url = new URL('/api/sandbox/windward', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      url.search = new URLSearchParams({ mode: 'battle', map: 'fern-sill', name });
      const socket = new WebSocket(url);
      const peer = { socket, state: null, knockout: null, rival: null };
      await new Promise((resolve, reject) => {
        socket.onerror = () => reject(new Error('Connection failed'));
        socket.onmessage = ({ data }) => {
          const message = JSON.parse(data);
          if (message.type === 'error') reject(new Error(message.text));
          if (message.type === 'welcome') {
            peer.id = message.id;
            resolve();
          }
          if (message.type === 'battle') {
            peer.state = message;
            if (message.events.some(({ result, from, to }) => result === 'knockout'
              && from === (name === '木帆' ? peer.id : peer.rival)
              && to === (name === '木帆' ? peer.rival : peer.id))) peer.knockout = message;
          }
        };
      });
      return peer;
    }

    const one = await join('木帆');
    const two = await join('芦灯');
    one.rival = two.id;
    two.rival = one.id;
    try {
      return await new Promise((resolve, reject) => {
        const deadline = performance.now() + 15_000;
        const timer = setInterval(() => {
          if (one.knockout && two.knockout) {
            clearInterval(timer);
            resolve([one.knockout, two.knockout].map((state) => ({
              attacker: state.players.find(({ id }) => id === one.id),
              defender: state.players.find(({ id }) => id === two.id),
            })));
            return;
          }
          if (performance.now() >= deadline) {
            clearInterval(timer);
            reject(new Error(JSON.stringify(one.state)));
            return;
          }
          const a = one.state?.players.find(({ id }) => id === one.id);
          const b = one.state?.players.find(({ id }) => id === two.id);
          if (!a || !b) return;
          const dz = b.at[2] - a.at[2];
          one.socket.send(JSON.stringify({ kind: 'input', dx: 0,
            dz: dz > 2 ? 1 : 0, yaw: -Math.PI, pitch: -.12, attack: dz <= 2.8 && !b.shield }));
          two.socket.send(JSON.stringify({ kind: 'input', dx: 0, dz: dz > 2 ? -1 : 0, yaw: 0, pitch: 0 }));
        }, 105);
      });
    } finally {
      one.socket.close();
      two.socket.close();
    }
  });
  expect(result[0]).toEqual(result[1]);
  expect(result[0].attacker.score).toBeGreaterThanOrEqual(2);
  expect(result[0].defender.hp).toBe(0);
  expect(result[0].defender.respawn).toBeGreaterThan(0);
});
