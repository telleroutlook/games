// 岩心纪 · 程序化 WebAudio 音效（无音频素材，振荡器+噪声合成）
// 首次用户手势时解锁 AudioContext；静音开关持久化到 localStorage。
const MUTE_KEY = 'stoneheart:v1:mute';

export function createAudio() {
  let ac = null;
  let master = null;
  let muted = false;
  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* 隐私模式 */ }
  let noiseBuf = null;

  function ensure() {
    if (ac) return true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ac = new AC();
      master = ac.createGain();
      master.gain.value = muted ? 0 : 0.5;
      master.connect(ac.destination);
      // 预生成 1s 白噪声
      noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      return true;
    } catch { return false; }
  }

  function unlock() {
    if (!ensure()) return;
    if (ac.state === 'suspended') ac.resume();
  }

  function setMuted(m) {
    muted = m;
    try { localStorage.setItem(MUTE_KEY, m ? '1' : '0'); } catch { /* ignore */ }
    if (master) master.gain.value = m ? 0 : 0.5;
  }

  // 基础发声单元
  function tone(freq, dur, type = 'sine', vol = 0.3, slideTo = null, delay = 0) {
    if (muted || !ensure()) return;
    const t0 = ac.currentTime + delay;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g); g.connect(master);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }

  function noise(dur, vol = 0.3, filterFreq = 1200, type = 'lowpass', delay = 0) {
    if (muted || !ensure()) return;
    const t0 = ac.currentTime + delay;
    const src = ac.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const f = ac.createBiquadFilter();
    f.type = type; f.frequency.value = filterFreq;
    const g = ac.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(t0); src.stop(t0 + dur + 0.02);
  }

  // 节流：同类音效最小间隔（避免拖划凿击时爆音）
  const lastAt = {};
  function throttled(key, ms) {
    const now = performance.now();
    if (lastAt[key] && now - lastAt[key] < ms) return false;
    lastAt[key] = now;
    return true;
  }

  const api = {
    unlock,
    setMuted,
    get muted() { return muted; },
    // 凿击：短促石击
    dig() {
      if (!throttled('dig', 70)) return;
      noise(0.07, 0.22, 900 + Math.random() * 500);
      tone(140 + Math.random() * 60, 0.06, 'square', 0.10, 80);
    },
    // 建造：木质/敲击双音
    build() {
      tone(320, 0.08, 'triangle', 0.22);
      tone(480, 0.10, 'triangle', 0.18, null, 0.07);
    },
    // 拆除：下行
    remove() {
      tone(300, 0.12, 'sawtooth', 0.12, 120);
      noise(0.1, 0.12, 600);
    },
    // 收获：清亮双音
    harvest() {
      if (!throttled('harvest', 120)) return;
      tone(660, 0.09, 'sine', 0.2);
      tone(880, 0.12, 'sine', 0.18, null, 0.08);
    },
    // 塌方：低频轰
    cavein() {
      noise(0.5, 0.4, 300);
      tone(70, 0.4, 'sine', 0.35, 40);
    },
    // 爆炸：噪声冲击 + 低频
    boom() {
      noise(0.6, 0.5, 500);
      tone(90, 0.5, 'sine', 0.4, 30);
      tone(200, 0.2, 'sawtooth', 0.15, 60, 0.02);
    },
    // 水声：柔和噪声
    splash() {
      if (!throttled('splash', 200)) return;
      noise(0.25, 0.15, 2000, 'bandpass');
    },
    // 锻造：金属叮
    craft() {
      tone(1200, 0.15, 'square', 0.08, 900);
      tone(1800, 0.2, 'sine', 0.1, null, 0.05);
      noise(0.08, 0.1, 4000, 'highpass', 0.02);
    },
    // 居民到来：温暖三音
    arrival() {
      tone(392, 0.12, 'sine', 0.18);
      tone(494, 0.12, 'sine', 0.18, null, 0.1);
      tone(587, 0.18, 'sine', 0.2, null, 0.2);
    },
    // 目标完成：号角式上行
    goal() {
      tone(523, 0.14, 'triangle', 0.22);
      tone(659, 0.14, 'triangle', 0.22, null, 0.12);
      tone(784, 0.26, 'triangle', 0.26, null, 0.24);
    },
    // UI 点击
    click() {
      if (!throttled('click', 50)) return;
      tone(700, 0.04, 'square', 0.06);
    },
    // 错误/不可行
    deny() {
      if (!throttled('deny', 150)) return;
      tone(180, 0.12, 'square', 0.1, 120);
    },
  };
  return api;
}