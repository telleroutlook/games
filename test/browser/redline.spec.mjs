import { expect, test } from '@playwright/test';

test('select either city and drive with the keyboard', async ({ page }) => {
  test.slow(Boolean(process.env.CI), 'Software WebGL can take longer to render in CI');
  await page.setViewportSize({ width: 960, height: 540 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/redline/');
  await expect(page.getByRole('button', { name: '单人驾驶' })).toBeEnabled();
  await page.getByRole('radio', { name: /赤岭旧城/ }).check();
  await page.getByRole('button', { name: '单人驾驶' }).click();
  await expect(page.locator('#district')).toHaveText('赤岭旧城');
  await expect(page.locator('.denominator')).toHaveText('/ 30');
  await page.keyboard.down('ArrowUp');
  try {
    await expect(page.locator('#speed')).not.toHaveText('000');
  } finally {
    await page.keyboard.up('ArrowUp');
  }
  await page.keyboard.press('KeyC');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: '驾驶已暂停' })).toBeVisible();
  await page.getByRole('button', { name: '回到车库' }).click();
  await page.getByRole('radio', { name: /霓虹港/ }).check();
  await page.getByRole('button', { name: '单人驾驶' }).click();
  await expect(page.locator('#district')).toHaveText('霓虹港');
  await expect(page.locator('#points')).toHaveText('0');
  expect(errors).toEqual([]);
});

test('room starts after two drivers join and the server owns the driving state', async ({ page }) => {
  // Use a lightweight same-origin page so this test exercises the socket independently of WebGL.
  await page.goto('/');
  const states = await page.evaluate(async () => {
    const code = crypto.randomUUID().slice(0, 8).toUpperCase();
    const sockets = [];
    function connect(name) {
      const url = new URL(`/api/sandbox/redline?map=harbor&room=${code}&name=${name}`, location.href);
      url.protocol = 'ws:';
      const socket = new WebSocket(url);
      sockets.push(socket);
      let id;
      let latest;
      return {
        socket,
        wait(check) {
          if (check(latest, id)) return Promise.resolve(latest);
          return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
              socket.removeEventListener('message', incoming);
              reject(new Error('Room state was not received'));
            }, 5000);
            function incoming() {
              if (!check(latest, id)) return;
              clearTimeout(timeout);
              socket.removeEventListener('message', incoming);
              resolve(latest);
            }
            socket.addEventListener('message', incoming);
          });
        },
        listen() {
          socket.addEventListener('message', ({ data }) => {
            const message = JSON.parse(data);
            if (message.type === 'welcome') id = message.id;
            if (message.type === 'state') latest = message;
          });
          return this;
        },
      }.listen();
    }
    try {
      const first = connect('First');
      const waiting = await first.wait((state) => state?.phase === 'waiting');
      const second = connect('Second');
      const running = await second.wait((state) => state?.phase === 'running');
      const send = () => second.socket.send(JSON.stringify({
        type: 'input', throttle: 1, brake: 0, steer: 0, x: 50_000, speed: 900, points: 12,
      }));
      send();
      const interval = setInterval(send, 60);
      let moved;
      try {
        moved = await second.wait((state, id) => state?.players.find((player) => player.id === id)?.car.speed > 1);
      } finally {
        clearInterval(interval);
      }
      first.socket.close();
      const result = await second.wait((state, id) => state?.phase === 'finished' && state.winner === id);
      second.socket.send(JSON.stringify({ type: 'ready' }));
      const third = connect('Third');
      // A late joiner can ready up for the next round.
      await third.wait((state) => state?.phase === 'finished');
      third.socket.send(JSON.stringify({ type: 'ready' }));
      const heartbeat = setInterval(() => third.socket.send(JSON.stringify({
        type: 'input', throttle: 0, brake: 0, steer: 0,
      })), 120);
      try {
        const restarted = await third.wait((state) => state?.phase === 'running' && state.round === 2);
        return { waiting, running, moved, result, restarted };
      } finally {
        clearInterval(heartbeat);
      }
    } finally {
      for (const socket of sockets) socket.close();
    }
  });
  expect(states.waiting.players).toHaveLength(1);
  expect(states.running.players).toHaveLength(2);
  const second = states.moved.players.find(({ name }) => name === 'Second').car;
  expect(Math.abs(second.x)).toBeLessThan(168);
  expect(second.points).toBe(0);
  expect(states.result.players.map(({ name }) => name)).toEqual(['Second']);
  expect(states.restarted.players.every(({ car }) => car?.points === 0)).toBe(true);
});
