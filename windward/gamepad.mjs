const empty = { x: 0, z: 0, lookX: 0, lookY: 0, jump: false, sprint: false };
const axis = (value = 0) => Math.abs(value) < .18 ? 0 : Math.sign(value) * (Math.abs(value) - .18) / .82;

export function createGamepad(onInput, onPress, onMine, onPlace) {
  let index = null;
  let previous = [];
  let neutral = false;

  return function poll() {
    let pads;
    try { pads = navigator.getGamepads?.() ?? []; }
    catch { return empty; }
    const pad = pads[index] ?? Array.from(pads).find((item) => item?.mapping === 'standard');
    if (!pad) {
      if (previous[7]) onMine(false);
      if (previous[6]) onPlace(false);
      index = null;
      previous = [];
      neutral = false;
      return empty;
    }
    index = pad.index;
    const buttons = Array.from(pad.buttons, (button) => button.pressed || button.value > .52);
    const [x,z,lookX,lookY] = Array.from({ length: 4 }, (_, i) => axis(pad.axes[i]));
    const active = buttons.some(Boolean) || Boolean(x || z || lookX || lookY);
    if (!active) neutral = true;
    if (!neutral) return empty;
    if (active) onInput();
    if (buttons[7] !== previous[7]) onMine(Boolean(buttons[7]));
    if (buttons[6] !== previous[6]) onPlace(Boolean(buttons[6]));
    for (const i of [0,1,2,3,4,5,9,11,12,13,14,15]) {
      if (buttons[i] && !previous[i]) onPress(i);
    }
    previous = buttons;
    return { x, z, lookX, lookY, jump: buttons[0], sprint: buttons[10] };
  };
}
