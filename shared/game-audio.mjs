export function createGameAudio(assets, muteButton, storageKey) {
  const Audio = window.AudioContext ?? window.webkitAudioContext;
  const buffers = new Map();
  const loops = new Map();
  let context, output;
  let muted = false;
  try { muted = localStorage.getItem(storageKey) === '1'; } catch {}

  function updateButton() {
    muteButton.setAttribute('aria-pressed', String(muted));
    muteButton.textContent = muted ? '音效：关' : '音效：开';
  }

  function unlock() {
    if (!Audio || muted || document.hidden) return;
    try {
      if (!context) {
        context = new Audio();
        output = context.createGain();
        output.connect(context.destination);
        for (const [path, url] of Object.entries(assets)) {
          const name = path.split('/').at(-1).split('.')[0];
          fetch(url)
            .then((response) => {
              if (!response.ok) throw new Error('Audio download failed');
              return response.arrayBuffer();
            })
            .then((data) => context.decodeAudioData(data))
            .then((buffer) => buffers.set(name, buffer))
            .catch(() => {});
        }
      }
      if (context.state !== 'running') context.resume().catch(() => {});
    } catch {}
  }

  function start(name, volume, rate, loop) {
    const buffer = buffers.get(name);
    if (!buffer || muted || document.hidden || context.state !== 'running') return;
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.loop = loop;
    source.playbackRate.value = rate;
    gain.gain.value = volume;
    source.connect(gain).connect(output);
    source.start();
    return { source, gain };
  }

  function play(name, volume, rate = 1) {
    start(name, volume, rate, false);
  }

  function stopLoop(name) {
    const sound = loops.get(name);
    if (!sound) return;
    const now = context.currentTime;
    sound.gain.gain.setTargetAtTime(0, now, .012);
    sound.source.stop(now + .06);
    loops.delete(name);
  }

  function loop(name, volume, rate = 1) {
    if (!volume || muted || document.hidden) return stopLoop(name);
    const sound = loops.get(name);
    if (sound) {
      const now = context.currentTime;
      if (Math.abs(sound.volume - volume) >= .005) {
        sound.volume = volume;
        sound.gain.gain.setTargetAtTime(volume, now, .07);
      }
      if (Math.abs(sound.rate - rate) >= .015) {
        sound.rate = rate;
        sound.source.playbackRate.setTargetAtTime(rate, now, .09);
      }
    } else {
      const next = start(name, 0, rate, true);
      if (next) {
        next.gain.gain.setTargetAtTime(volume, context.currentTime, .07);
        loops.set(name, { ...next, volume, rate });
      }
    }
  }

  function stopLoops() {
    for (const name of loops.keys()) stopLoop(name);
  }

  function updateOutput() {
    if (output) output.gain.value = muted || document.hidden ? 0 : 1;
    if (muted || document.hidden) stopLoops();
  }

  muteButton.disabled = !Audio;
  updateButton();
  muteButton.addEventListener('click', () => {
    muted = !muted;
    try { localStorage.setItem(storageKey, muted ? '1' : '0'); } catch {}
    updateButton();
    updateOutput();
    unlock();
  });

  for (const type of ['pointerup', 'keydown', 'click']) {
    document.addEventListener(type, (event) => { if (event.isTrusted) unlock(); }, true);
  }
  document.addEventListener('visibilitychange', updateOutput);
  return { play, loop, stopLoops };
}
