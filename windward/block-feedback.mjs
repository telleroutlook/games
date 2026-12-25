import { blocks } from './engine.mjs';

const tones = {
  turf: 480, shale: 1450, timber: 760, reed: 1750, amber: 1900, plank: 850, lamp: 1250,
};

export function createBlockFeedback() {
  const particles = [];
  let audio, noise;

  function unlock() {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    try {
      audio ??= new Audio();
      if (audio.state === 'suspended') audio.resume().catch(() => {});
    } catch {}
  }

  function sound(kind, id) {
    if (audio?.state !== 'running') return;
    if (!noise) {
      noise = audio.createBuffer(1, Math.ceil(.16 * audio.sampleRate), audio.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    }
    const now = audio.currentTime;
    const duration = kind === 'hit' ? .05 : kind === 'place' ? .085 : .135;
    const source = audio.createBufferSource();
    source.buffer = noise;
    const filter = audio.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = (tones[id] ?? 900) * (kind === 'place' ? .64 : 1);
    const gain = audio.createGain();
    gain.gain.setValueAtTime(kind === 'hit' ? .23 : .42, now);
    gain.gain.exponentialRampToValueAtTime(.001, now + duration);
    source.connect(filter).connect(gain).connect(audio.destination);
    source.start(now);
    source.stop(now + duration);
  }

  function burst(kind, id, at, hit) {
    sound(kind, id);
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

  return { particles, unlock, burst, step };
}
