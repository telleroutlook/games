import { blocks } from './engine.mjs';

const materials = {
  turf: 'grass', reed: 'grass', shale: 'stone', timber: 'wood', plank: 'wood', amber: 'glass', lamp: 'glass',
};

export function createBlockFeedback(audio) {
  const particles = [];

  function burst(kind, id, at, hit) {
    const volume = kind === 'hit' ? .18 : kind === 'break' ? .46 : .34;
    const rate = (kind === 'place' ? .84 : 1) * (.94 + Math.random() * .12);
    audio.play(materials[id], volume, rate);
    if (kind === 'place') return;
    const color = blocks[id].color;
    const count = kind === 'hit' ? 4 : 16;
    for (let i = 0; i < count; i += 1) {
      const origin = (hit ?? at.map((n) => n + .5)).map((n) => n + (Math.random() - .5) * (hit ? .16 : .74));
      const velocity = origin.map(() => (Math.random() - .5) * 3);
      if (hit) {
        for (let axis = 0; axis < 3; axis += 1) {
          velocity[axis] += 3 * (hit[axis] - at[axis] - .5);
        }
      }
      velocity[1] += 1.25;
      particles.push({ at: origin, velocity, color, size: .055 + Math.random() * .09, life: .25 + Math.random() * .28 });
    }
    if (particles.length > 80) particles.splice(0, particles.length - 80);
  }

  function step(dt) {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const part = particles[i];
      part.life -= dt;
      if (part.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      part.velocity[1] -= 8 * dt;
      for (let axis = 0; axis < 3; axis += 1) part.at[axis] += part.velocity[axis] * dt;
    }
  }

  return { particles, burst, step };
}
