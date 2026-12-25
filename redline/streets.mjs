import { ALLEY_HALF, LIMIT, MAPS, ROAD_HALF, signalPhase } from './rules.mjs';

// Each row lists the lots from west to east, starting with the northernmost row.
const neighborhoods = {
  harbor: [
    ['industrial', 'industrial', 'park', 'residential', 'residential', 'school'],
    ['industrial', 'commercial', 'commercial', 'school', 'park', 'church'],
    ['commercial', 'commercial', 'commercial', 'park', 'residential', 'residential'],
    ['residential', 'commercial', 'school', 'commercial', 'commercial', 'park'],
    ['residential', 'commercial', 'church', 'residential', 'school', 'industrial'],
    ['church', 'residential', 'park', 'residential', 'industrial', 'industrial'],
  ],
  highlands: [
    ['industrial', 'industrial', 'residential', 'residential', 'school', 'park'],
    ['residential', 'park', 'school', 'residential', 'church', 'commercial'],
    ['school', 'residential', 'church', 'park', 'commercial', 'residential'],
    ['residential', 'church', 'commercial', 'commercial', 'school', 'park'],
    ['park', 'school', 'commercial', 'residential', 'commercial', 'industrial'],
    ['residential', 'commercial', 'park', 'church', 'industrial', 'industrial'],
  ],
};

function canvasTexture(THREE, width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function buildCity(THREE, scene, mapId) {
  const { x: columns, z: rows, alleys } = MAPS[mapId];
  const night = mapId === 'harbor';
  let seed = night ? 1052 : 2113;
  const rng = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const between = (min, max) => min + (max - min) * rng();
  const pick = (values) => values[Math.floor(rng() * values.length)];
  const solid = (color, settings) => new THREE.MeshStandardMaterial({ color, ...settings });
  const glow = (color, settings) => new THREE.MeshBasicMaterial({ color, ...settings });
  const skyTop = night ? '#14132c' : '#4b8ca5';
  const skyEdge = night ? '#71586a' : '#d9c1a0';
  scene.background = new THREE.Color(skyTop);
  scene.fog = new THREE.FogExp2(skyEdge, night ? .0085 : .0065);
  const sky = canvasTexture(THREE, 512, 256, (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 16, 0, h);
    gradient.addColorStop(0, skyTop);
    gradient.addColorStop(.39, skyTop);
    gradient.addColorStop(.52, skyEdge);
    gradient.addColorStop(.65, night ? '#26223a' : '#a2a395');
    gradient.addColorStop(1, night ? '#171525' : '#736e61');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < (night ? 150 : 0); i += 1) {
      ctx.fillStyle = '#dce7f2' + pick(['1f', '35', '61', '91']);
      ctx.fillRect(rng() * w, rng() * h * .43, between(.4, 1.2), between(.4, 1.2));
    }
    for (let i = 0; i < 26; i += 1) {
      const x = rng() * w;
      const y = between(.36, .53) * h;
      const size = between(5, 39);
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(2.7, .28);
      const cloud = ctx.createRadialGradient(0, 0, 0, 0, 0, size);
      cloud.addColorStop(0, night ? '#df9bac3b' : '#ffecce70');
      cloud.addColorStop(1, '#ffffff00');
      ctx.fillStyle = cloud;
      ctx.fillRect(-size, -size, size * 2, size * 2);
      ctx.restore();
    }
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(460, 32, 20),
    glow('#ffffff', { map: sky, fog: false, side: THREE.BackSide, depthWrite: false, toneMapped: false }));
  dome.renderOrder = -5;
  scene.add(dome);
  const ambient = new THREE.HemisphereLight(night ? '#a4bbff' : '#e6f2fd', night ? '#433351' : '#a77749', night ? 1.45 : 2);
  const sun = new THREE.DirectionalLight(night ? '#ffd2d3' : '#ffdfb3', night ? 1.1 : 2.45);
  sun.position.set(-60, night ? 42 : 85, 68);
  scene.add(ambient, sun);

  const unit = new THREE.BoxGeometry();
  const cone = new THREE.CylinderGeometry(.06, .69, 1, 4);
  const tree = new THREE.IcosahedronGeometry(.7, 1);
  const stamp = new THREE.Object3D();
  const groups = new Map();

  function add(material, x, y, z, w, h, d, yaw = 0, geometry = unit) {
    if (!groups.has(material)) groups.set(material, new Map());
    const pieces = groups.get(material);
    if (!pieces.has(geometry)) pieces.set(geometry, []);
    pieces.get(geometry).push({ x, y, z, w, h, d, yaw });
  }

  const paving = solid(night ? '#6d6573' : '#bca68c', { roughness: .92 });
  const curb = solid(night ? '#b7aeb3' : '#d9bf9c');
  const ground = solid(night ? '#3d3b4a' : '#9d7751');
  const water = solid(night ? '#172a47' : '#607e80', { roughness: .24, metalness: .28 });
  const roadTexture = canvasTexture(THREE, 128, 128, (ctx, w, h) => {
    ctx.fillStyle = night ? '#343746' : '#57524e';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 1900; i += 1) {
      ctx.fillStyle = rng() > .48 ? '#ffffff11' : '#0b112b1d';
      ctx.fillRect(rng() * w, rng() * h, between(.4, 2.8), between(.5, 2.3));
    }
  });
  roadTexture.wrapS = roadTexture.wrapT = THREE.RepeatWrapping;
  roadTexture.repeat.set(45, 45);
  const asphalt = solid('#ffffff', { map: roadTexture, roughness: night ? .65 : .92 });
  const amber = glow(night ? '#edbe84' : '#dec18c');
  const line = glow(night ? '#e1dfdb' : '#ede6d9');
  const trunk = solid(night ? '#614a56' : '#674536');
  const leaf = [night ? '#2d5a58' : '#768844', night ? '#3a6763' : '#556d36', night ? '#254b4c' : '#a35465'].map((c) => solid(c));
  const trim = solid(night ? '#45475e' : '#a27557');
  const roof = solid(night ? '#4c465c' : '#b15435');
  const roofline = solid(night ? '#708997' : '#e1bb89');
  const pole = solid(night ? '#353d57' : '#4e473d');
  const lamp = glow(night ? '#ffdaa5' : '#fff5ce');
  const accents = (night ? ['#f788a1', '#62e9f6', '#ffc082'] : ['#9e423e', '#426d6d', '#d29b50']).map((c) => glow(c));
  const plaster = (night ? ['#79758c', '#a48688', '#587a87'] : ['#e5bc93', '#cf9177', '#abd0c3']).map((color) => solid(color));
  const brick = solid(night ? '#735365' : '#ad654d');
  const stone = solid(night ? '#928491' : '#d5b593');
  const steel = solid(night ? '#7089a0' : '#687b78');
  const grass = solid(night ? '#294b46' : '#7c914f');
  const court = solid(night ? '#426665' : '#a2644e');
  const glass = night ? glow('#ffd297') : solid('#415d66');
  const roseGlass = glow(night ? '#dd8dc3' : '#8d486b');
  const cylinder = new THREE.CylinderGeometry(.5, .5, 1, 12);
  const spike = new THREE.CylinderGeometry(0, .71, 1, 4, 1, false, Math.PI / 4);
  const roundel = cylinder.clone().rotateX(Math.PI / 2);
  const courtCircle = new THREE.RingGeometry(.45, .5, 24).rotateX(-Math.PI / 2);
  const hoop = new THREE.TorusGeometry(.2, .025, 6, 16).rotateX(-Math.PI / 2);
  const roofProfile = new THREE.Shape();
  roofProfile.moveTo(-.5, -.5);
  roofProfile.lineTo(.5, -.5);
  roofProfile.lineTo(0, .5);
  roofProfile.closePath();
  const gable = new THREE.ExtrudeGeometry(roofProfile, { depth: 1, bevelEnabled: false }).translate(0, 0, -.5);

  function horizontal(material, x, y, z, width, depth) {
    add(material, x, y, z, width, .02, depth);
  }

  add(water, 0, -.8, 0, 800, .2, 800);
  add(ground, 0, -.24, 0, LIMIT * 2 + 3, .45, LIMIT * 2 + 3);
  horizontal(asphalt, 0, -.015, 0, LIMIT * 2, LIMIT * 2);

  function corridors(axis) {
    const breaks = [-LIMIT, ...axis.flatMap((coordinate) => [coordinate - ROAD_HALF, coordinate + ROAD_HALF]), LIMIT];
    return breaks.filter((_, index) => index % 2 === 0).map((start, index) => [start, breaks[2 * index + 1]]);
  }
  for (const x of columns) {
    for (const [start, end] of corridors(rows)) {
      for (const edge of [-6.45, 6.45]) horizontal(line, x + edge, .011, (start + end) / 2, .10, end - start);
    }
    for (let z = -161; z < 166; z += 5.2) {
      if (rows.some((r) => Math.abs(z - r) < 9.2)) continue;
      horizontal(amber, x - .15, .016, z, .12, 2.7);
      horizontal(amber, x + .15, .016, z, .12, 2.7);
    }
  }
  for (const z of rows) {
    for (const [start, end] of corridors(columns)) {
      for (const edge of [-6.45, 6.45]) horizontal(line, (start + end) / 2, .01, z + edge, end - start, .10);
    }
    for (let x = -161; x < 166; x += 5.2) {
      if (columns.some((r) => Math.abs(x - r) < 9.2)) continue;
      horizontal(amber, x, .016, z - .15, 2.7, .12);
      horizontal(amber, x, .016, z + .15, 2.7, .12);
    }
  }

  const haloTexture = canvasTexture(THREE, 64, 64, (ctx) => {
    const fill = ctx.createRadialGradient(32, 32, 1, 32, 32, 32);
    fill.addColorStop(0, '#ffffffff');
    fill.addColorStop(.35, '#ffffff50');
    fill.addColorStop(1, '#ffffff00');
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, 64, 64);
  });
  const halo = night ? new THREE.MeshBasicMaterial({ color: '#ffc98a', map: haloTexture, transparent: true,
    opacity: .23, depthWrite: false, blending: THREE.AdditiveBlending }) : null;
  const blueReflection = night ? glow('#68e2ed', { map: haloTexture, opacity: .26, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false }) : null;
  const redReflection = night ? glow('#fe6b8d', { map: haloTexture, opacity: .22, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false }) : null;
  const roadShadow = night ? null : glow('#49352f', { map: canvasTexture(THREE, 64, 64, (ctx) => {
    const band = ctx.createLinearGradient(0, 0, 64, 0);
    band.addColorStop(0, '#ffffff00');
    band.addColorStop(.036, '#ffffffce');
    band.addColorStop(.75, '#ffffffb4');
    band.addColorStop(1, '#ffffff00');
    ctx.fillStyle = band;
    ctx.fillRect(0, 0, 64, 64);
  }), transparent: true, opacity: .48, depthWrite: false });
  const groundPlane = new THREE.PlaneGeometry(1, 1);
  groundPlane.rotateX(-Math.PI / 2);
  function streetLamp(x, z, facing) {
    add(pole, x, 2.65, z, .11, 5.3, .11);
    add(pole, x + facing * .72, 5.16, z, 1.45, .08, .11);
    add(lamp, x + facing * 1.38, 5.09, z, .62, .09, .3);
    if (halo) {
      add(halo, x + facing * 3.9, .031, z, 10, 1, 14, 0, groundPlane);
      add(facing > 0 ? blueReflection : redReflection, x + facing * 2.25, .033, z + 2.9, 3.4, 1, 10.8, 0, groundPlane);
    }
  }
  function foliage(x, z, size) {
    add(trunk, x, size * .4, z, .17, size * .9, .17);
    add(pick(leaf), x, size * 1.18, z, size * .69, size, size * .62, rng() * 3, tree);
    add(pick(leaf), x + size * .2, size * .95, z - size * .12, size * .55, size * .78, size * .6, rng() * 3, tree);
  }

  const facades = [];
  for (const [index, tone] of (night ? ['#26354d', '#35344e', '#333a50', '#3d3546', '#4a455c']
    : ['#b3906e', '#bda181', '#a78264', '#c2a787', '#bf966d']).entries()) {
    const windows = night ? ['#ffdb9f', '#76dcea', '#53758e', '#ec9c9b', '#192739']
      : ['#514846', '#50636e', '#597074', '#685244', '#7d7663'];
    const texture = canvasTexture(THREE, 128, 256, (ctx) => {
      ctx.fillStyle = tone;
      ctx.fillRect(0, 0, 128, 256);
      if (!night) {
        for (let row = 0; row < 6; row += 1) {
          for (let column = 0; column < 5; column += 1) {
            const x = 13 + column * 25.5;
            const y = 14 + row * 42;
            ctx.fillStyle = '#ebc8a3';
            ctx.beginPath();
            ctx.arc(x, y, 8.4, Math.PI, 0);
            ctx.lineTo(x + 8.4, y + 19);
            ctx.lineTo(x - 8.4, y + 19);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = pick(windows);
            ctx.beginPath();
            ctx.arc(x, y + 1, 6, Math.PI, 0);
            ctx.lineTo(x + 6, y + 17);
            ctx.lineTo(x - 6, y + 17);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#8e654c';
            ctx.fillRect(x - 10, y + 18, 20, 2);
            ctx.fillStyle = '#d3a27e';
            ctx.fillRect(x - 10, y + 20, 20, 2);
          }
          ctx.fillStyle = '#ecd4b33b';
          ctx.fillRect(0, 40 + row * 42, 128, 3);
        }
        return;
      }
      for (let row = 0; row < 16; row += 1) {
        ctx.fillStyle = night ? '#bfd4ea39' : '#775d4559';
        ctx.fillRect(0, row * 16, 128, 1);
        for (let column = 0; column < 8; column += 1) {
          const x = column * 16 + 3;
          const y = row * 16 + 4;
          ctx.fillStyle = night ? '#101720a0' : '#eee2c38c';
          ctx.fillRect(x - 1, y - 1, 11, 10);
          ctx.fillStyle = pick(windows);
          ctx.fillRect(x, y, 9, 8);
          ctx.fillStyle = night ? '#ffffff25' : '#1c243550';
          ctx.fillRect(x + 4, y, 1, 8);
          if (index % 2) ctx.fillRect(x - 1, y + 7, 11, 2);
        }
      }
    });
    facades.push(solid('#ffffff', { map: texture, emissive: night ? '#d5bab4' : '#000000',
      emissiveMap: texture, emissiveIntensity: night ? .48 : 0, roughness: .58 }));
  }

  function commercial(x, z, w, d, h) {
    const facade = pick(facades);
    add(trim, x, 1.25, z, w + .4, 2.5, d + .4);
    if (roadShadow) {
      add(roadShadow, x + w * .51 + h * .36, .009, z - h * .31, h * 1.15, 1, d * .92, .37, groundPlane);
      add(roadShadow, x + h * .25, .009, z - d * .49 - h * .41, w, 1, h * 1.25, .37, groundPlane);
    }
    add(facade, x, h / 2 + 1.2, z, w, h, d);
    add(roof, x, h + 1.62, z, w + .33, .85, d + .33);
    if (night) {
      const cap = pick(accents);
      add(cap, x, h + 2.18, z, w + .1, .16, d + .1);
      add(roof, x, h + 2.3, z, w * .62, 1.4, d * .67);
      add(cap, x + w / 2 + .07, h * .57, z + d / 2, .13, h * .72, .13);
      add(cap, x - w / 2, h * .57, z - d / 2 - .07, .13, h * .72, .13);
      add(cap, x, 2.7, z - d / 2 - .2, w * .8, .2, .17);
    } else {
      add(roof, x, h + 2.6, z, w, 2.8, d, Math.PI / 4, cone);
      for (const height of [2.6, h + .85]) add(roofline, x, height, z, w + .58, .24, d + .58);
    }
    for (const side of [-1, 1]) {
      for (let offset = -w / 2 + 1.3; offset < w / 2; offset += 2.45) {
        add(glass, x + offset, 1.45, z + side * (d / 2 + .24), 1.38, 1.67, .06);
        add(night ? trim : roof, x + offset, 2.55, z + side * (d / 2 + .64), 1.65, .19, 1.04);
      }
      add(glass, x + side * (w / 2 + .22), 1.55, z, .08, 1.8, d * .73);
      add(night ? pick(accents) : roof, x + side * (w / 2 + .5), 2.75, z, .95, .24, d * .8);
    }
  }

  function residential(x, z, w, d) {
    const count = w >= 40 ? 3 : w >= 22 ? 2 : 1;
    const spacing = (w - 5) / count;
    const width = Math.min(spacing - 1.5, 10);
    const depth = Math.min(d * .55, 14);
    for (let house = 0; house < count; house += 1) {
      const center = x + (house - (count - 1) / 2) * spacing;
      const height = between(4.5, 6.4);
      add(pick(plaster), center, .27 + height / 2, z, width, height, depth);
      add(roof, center, height + 1.35, z, width + .65, 2.25, depth + .65, 0, gable);
      for (const side of [-1, 1]) {
        const front = z + side * (depth / 2 + .04);
        add(pole, center, 1.22, front, 1.02, 1.9, .12);
        add(roofline, center, .38, front + side * .35, 1.5, .22, .78);
        for (const offset of [-.27, .27]) {
          add(glass, center + width * offset, height * .7, front, 1.05, 1.06, .11);
          add(glass, center + side * (width / 2 + .02), height * .65, z + depth * offset, .1, 1.12, 1.32);
        }
      }
      add(brick, center + width * .28, height + 1.15, z + depth * .28, .67, 2.5, .67);
    }
    foliage(x - w * .34, z - d * .33, between(2.5, 3.8));
  }

  function industrial(x, z, w, d) {
    const width = w - 6;
    const depth = d * .63;
    const bay = width / 3;
    add(brick, x, 2.64, z, width, 4.74, depth);
    for (const offset of [-bay, 0, bay]) {
      add(steel, x + offset, 5.92, z, bay + .18, 2.2, depth + .6, 0, gable);
      for (const side of [-1, 1]) {
        const end = z + side * (depth / 2 + .08);
        add(steel, x + offset, 1.82, end, bay * .75, 3.04, .14);
        for (const height of [.95, 1.36, 1.77, 2.18, 2.59]) {
          add(trim, x + offset, height, end + side * .08, bay * .74, .06, .04);
        }
        add(glass, x + offset, 4.22, end, bay * .68, .63, .17);
      }
    }
    for (const offset of [-.24, .24]) {
      const stackX = x + width * offset;
      const stackZ = z + depth * .29;
      const height = between(10.5, 14);
      add(brick, stackX, height / 2, stackZ, 1.36, height, 1.36, 0, cylinder);
      add(roofline, stackX, height - 1.25, stackZ, 1.42, .53, 1.42, 0, cylinder);
      add(trim, stackX, height, stackZ, 1.62, .32, 1.62, 0, cylinder);
    }
  }

  function school(x, z, w, d) {
    const width = w - 5;
    const depth = d * .37;
    const wing = z + d * .2;
    add(plaster[0], x, 3.33, wing, width, 6.1, depth);
    add(roof, x, 6.5, wing, width + .46, .38, depth + .46);
    for (const side of [-1, 1]) {
      for (const height of [2, 4.65]) {
        add(glass, x, height, wing + side * (depth / 2 + .03), width - 1.4, .98, .08);
        for (let offset = -width / 2 + 2; offset < width / 2 - .7; offset += 1.65) {
          add(stone, x + offset, height, wing + side * (depth / 2 + .08), .14, 1.15, .1);
        }
      }
    }
    add(steel, x, 1.62, wing - depth / 2 - .11, 2.24, 2.7, .26);
    add(roofline, x, 3.02, wing - depth / 2 - .56, 3.4, .23, 1.35);
    const yard = z - d * .2;
    const courtWidth = Math.min(w - 7, 19);
    const courtDepth = d * .33;
    add(court, x, .285, yard, courtWidth, .045, courtDepth);
    for (const side of [-1, 1]) {
      horizontal(line, x, .322, yard + side * (courtDepth / 2 - .2), courtWidth - .4, .09);
      const end = x + side * (courtWidth / 2 - .2);
      horizontal(line, end, .322, yard, .09, courtDepth - .4);
      add(pole, end, 1.58, yard, .12, 2.6, .12);
      add(roofline, end - side * .27, 2.82, yard, .13, .61, 1.38);
      add(roof, end - side * .55, 2.55, yard, 1, 1, 1, 0, hoop);
    }
    horizontal(line, x, .322, yard, .09, courtDepth - .4);
    add(line, x, .33, yard, 2.25, 1, 2.25, 0, courtCircle);
  }

  function church(x, z, w, d) {
    const width = Math.min(w - 6, 12);
    const depth = Math.min(d * .55, 21);
    const front = z - depth / 2;
    add(stone, x, 3.55, z, width, 6.56, depth);
    add(roof, x, 8.28, z, width + .64, 3.3, depth + .54, 0, gable);
    for (const side of [-1, 1]) {
      for (const offset of [-.27, 0, .27]) {
        add(roofline, x + side * (width / 2 + .07), 3.96, z + depth * offset, .18, 2.96, 1.37);
        add(roseGlass, x + side * (width / 2 + .17), 3.96, z + depth * offset, .09, 2.42, .86);
      }
    }
    add(stone, x, 5.69, front, 4.55, 10.84, 4.55);
    add(roofline, x, 11.23, front, 4.84, .35, 4.84);
    add(roof, x, 13.69, front, 4.8, 4.6, 4.8, 0, spike);
    add(roofline, x, 16.62, front, .14, 1.42, .14);
    add(roofline, x, 16.72, front, .91, .14, .14);
    add(roofline, x, 16.72, front, .14, .14, .91);
    add(trim, x, 1.74, front - 2.29, 1.72, 2.9, .16);
    add(roofline, x, 5.83, front - 2.3, 2.2, 2.2, .17, 0, roundel);
    add(roseGlass, x, 5.83, front - 2.42, 1.79, 1.79, .11, 0, roundel);
    add(roofline, x, 5.83, front - 2.49, .075, 1.78, .06);
    add(roofline, x, 5.83, front - 2.49, 1.78, .075, .06);
    for (const side of [-1, 1]) {
      add(pole, x + side * 2.31, 9.14, front, .12, 2.11, .91);
    }
  }

  function park(x, z, w, d) {
    add(grass, x, .286, z, w - 5.2, .04, d - 5.2);
    add(curb, x, .313, z, 2.3, .028, d - .45);
    add(curb, x, .314, z, w - .45, .03, 2.3);
    for (const dx of [-.31, .31]) {
      for (const dz of [-.31, .31]) foliage(x + w * dx, z + d * dz, between(3, 4.8));
    }
    add(stone, x, .54, z, 6.5, .47, 6.5, 0, cylinder);
    add(water, x, .78, z, 5.83, .05, 5.83, 0, cylinder);
    add(roofline, x, 1.19, z, .76, .83, .76, 0, cylinder);
    add(stone, x, 1.6, z, 1.61, .24, 1.61, 0, cylinder);
    for (const side of [-1, 1]) {
      const bench = z + side * (d * .33);
      add(trunk, x + 1.8, .72, bench, .55, .13, 1.62);
      add(pole, x + 1.8, .496, bench, .37, .39, .38);
      add(trunk, x + 2.08, .99, bench, .11, .48, 1.62);
      add(pole, x - 1.6, 1.64, bench, .12, 2.72, .12);
      add(lamp, x - 1.6, 3.06, bench, .32, .22, .32);
      if (halo) add(halo, x - 1.6, .342, bench, 5.7, 1, 6.4, 0, groundPlane);
    }
  }

  function commercialBlock(x, z, w, d) {
    const offsets = w > 28 ? [-.24, .24] : [0];
    for (const offset of offsets) {
      const height = night ? between(15, 42) : between(6, 12);
      commercial(x + w * offset, z, w * (offset === 0 ? .72 : .41), d * between(.58, .72), height);
    }
  }
  const lots = { residential, industrial, school, church, park, commercial: commercialBlock };
  const centers = (axis) => axis.slice(0, -1).map((value, i) => [value + ROAD_HALF, axis[i + 1] - ROAD_HALF]);
  for (const [i, [left, right]] of centers(columns).entries()) {
    for (const [j, [bottom, top]] of centers(rows).entries()) {
      const x = (left + right) / 2;
      const z = (bottom + top) / 2;
      const w = right - left;
      const d = top - bottom;
      const alley = alleys.some(([axis, from, to]) => axis === x && bottom > from && top < to);
      if (alley) {
        const wing = w / 2 - ALLEY_HALF;
        for (const side of [-1, 1]) {
          const center = x + side * (ALLEY_HALF + wing / 2);
          add(curb, center, .09, z, wing, .22, d);
          add(paving, center, .22, z, wing - .35, .1, d - .4);
          commercial(center, z, wing - 2.7, d * .65, night ? between(8, 22) : between(5, 9));
          streetLamp(x + side * (ALLEY_HALF + .4), z - d * .24, -side);
        }
        continue;
      }
      add(curb, x, .09, z, w, .22, d);
      add(paving, x, .22, z, w - .4, .1, d - .4);
      lots[neighborhoods[mapId][j][i]](x, z, w, d);
      streetLamp(left + .9, z, -1);
      streetLamp(right - .9, z, 1);
    }
  }

  for (let i = 0; i < 32; i += 1) {
    const angle = i / 32 * Math.PI * 2;
    const range = between(175, 254);
    const x = Math.sin(angle) * range;
    const z = Math.cos(angle) * range;
    if (Math.max(Math.abs(x), Math.abs(z)) < 171) continue;
    if (night) {
      const h = between(13, 57);
      add(pick(facades), x, h / 2 - .5, z, between(8, 17), h, between(8, 18));
    } else {
      const h = between(17, 47);
      add(pick([ground, trim, roofline]), x, h * .38 - 4, z, between(33, 70), h, between(37, 80),
        angle + between(-.6, .6), cone);
    }
  }

  const [gateX, spawnZ] = MAPS[mapId].spawn;
  const gateZ = rows.find((coordinate) => coordinate > spawnZ) + 15;
  if (night) {
    // A lit pedestrian bridge marks the entrance to the waterfront avenue.
    const truss = solid('#24495a', { metalness: .5, roughness: .47 });
    const glazing = solid('#4a7b8c', { roughness: .32, metalness: .15, transparent: true, opacity: .62 });
    for (const side of [-1, 1]) {
      add(truss, gateX + side * 8.9, 3.5, gateZ, 1.4, 7, 3.1);
      add(accents[1], gateX + side * 8.94, 3.95, gateZ - 1.58, .61, 5.8, .06);
    }
    add(truss, gateX, 6.98, gateZ, 19.1, .42, 3.2);
    for (const side of [-1, 1]) {
      add(accents[1], gateX, 7.21, gateZ + side * 1.47, 19, .10, .11);
      add(truss, gateX, 9.28, gateZ + side * 1.45, 19, .23, .26);
      add(glazing, gateX, 8.14, gateZ + side * 1.45, 18.4, 1.89, .09);
      for (let x = -8.3; x <= 8.4; x += 1.2) add(truss, gateX + x, 8.3, gateZ + side * 1.5, .11, 1.96, .13);
    }
  } else {
    // A masonry gate spans the old city's main market street.
    const arches = new THREE.Shape();
    arches.moveTo(-11.7, .22);
    arches.lineTo(-7.2, .22);
    arches.lineTo(-7.2, 3);
    arches.quadraticCurveTo(-7.2, 8.7, 0, 9.4);
    arches.quadraticCurveTo(7.2, 8.7, 7.2, 3);
    arches.lineTo(7.2, .22);
    arches.lineTo(11.7, .22);
    arches.lineTo(11.7, 11.6);
    arches.lineTo(-11.7, 11.6);
    arches.closePath();
    const masonry = new THREE.ExtrudeGeometry(arches, { depth: 2.55, bevelEnabled: true,
      bevelThickness: .11, bevelSize: .12, bevelSegments: 2, curveSegments: 22 });
    const gate = new THREE.Mesh(masonry, solid('#b98159'));
    gate.position.set(gateX, 0, gateZ - 1.275);
    scene.add(gate);
    for (const side of [-1, 1]) {
      add(roofline, gateX + side * 9.4, 1.1, gateZ, 4.65, 1.8, 3.25);
      add(roofline, gateX + side * 9.4, 3.26, gateZ, 4.65, .24, 3.22);
      add(roofline, gateX + side * 9.4, 7.35, gateZ, 4.65, .23, 3.22);
    }
    add(roofline, gateX, 10.8, gateZ, 24.3, .24, 3.3);
    add(roof, gateX, 11.66, gateZ, 24.8, .46, 3.7);
    for (let x = -11; x <= 11; x += 1.8) add(roof, gateX + x, 12.03, gateZ, 1.04, .35, 3.3);
  }
  const sign = canvasTexture(THREE, 512, 96, (ctx) => {
    ctx.fillStyle = night ? '#173943' : '#78503c';
    ctx.fillRect(0, 0, 512, 96);
    ctx.strokeStyle = night ? '#77f2f2' : '#f1c58c';
    ctx.lineWidth = 6;
    ctx.strokeRect(7, 7, 498, 82);
    ctx.fillStyle = night ? '#b9ffef' : '#ffdeb0';
    ctx.font = '700 32px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(night ? '海港大道' : '赤岭市集', 256, 48);
    ctx.font = '700 15px system-ui';
    ctx.fillText(night ? 'HARBOR AVENUE' : 'OLD TOWN MARKET', 256, 72);
  });
  const signFace = new THREE.Mesh(new THREE.PlaneGeometry(night ? 5.9 : 5.6, 1.1), glow('#ffffff', { map: sign }));
  signFace.position.set(gateX, night ? 8.1 : 9.97, gateZ - 1.82);
  signFace.rotateY(Math.PI);
  scene.add(signFace);
  const rainPositions = night ? new Float32Array(370 * 6) : null;
  const rainDrops = rainPositions ? Array.from({ length: rainPositions.length / 6 }, () =>
    [between(-14, 14), between(0, 10), between(-12, 24), between(7.5, 15), between(.2, .43)]) : [];
  let rain;
  if (rainPositions) {
    const mirrorMap = canvasTexture(THREE, 512, 128, (ctx) => {
      ctx.translate(0, 128);
      ctx.scale(1, -1);
      ctx.drawImage(sign.image, 0, 0, 512, 128);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const mask = ctx.createLinearGradient(0, 0, 0, 128);
      mask.addColorStop(0, '#ffffff00');
      mask.addColorStop(.65, '#ffffffb5');
      mask.addColorStop(1, '#ffffffff');
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = mask;
      ctx.fillRect(0, 0, 512, 128);
    });
    add(glow('#56c0d0', { map: mirrorMap, transparent: true, opacity: .13, depthWrite: false,
      blending: THREE.AdditiveBlending }), gateX, .034, gateZ - 4.5, 5.6, 1, 6.5, 0, groundPlane);
    add(blueReflection, gateX, .033, gateZ, 18, 1, 12, 0, groundPlane);
    const drops = new THREE.BufferGeometry();
    drops.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3).setUsage(THREE.DynamicDrawUsage));
    rain = new THREE.LineSegments(drops, new THREE.LineBasicMaterial({
      color: '#b1c1dc', transparent: true, opacity: .24, depthWrite: false,
    }));
    rain.frustumCulled = false;
    scene.add(rain);
  }

  const signalHeads = [];
  const red = glow('#ff433c');
  const green = glow('#62fff0');
  const off = glow('#262b2c');
  function signal(x, z, dx, dz, ns) {
    add(pole, x, 2.22, z, .14, 4.44, .14);
    add(pole, x + dx * .55, 4.24, z + dz * .55, ns ? 1.22 : .11, .11, ns ? .11 : 1.22);
    signalHeads.push({ x: x + dx * 1.06, z: z + dz * 1.06, ns });
    add(pole, x + dx * 1.06, 4.01, z + dz * 1.06, ns ? .40 : .32, .77, ns ? .32 : .40);
  }
  for (const x of columns) for (const z of rows) {
    for (const side of [-1, 1]) {
      for (const offset of [-4.4, -3.4, -2.4, -1.4, -.4, .6, 1.6, 2.6, 3.6, 4.6]) {
        horizontal(line, x + offset, .027, z + side * 6.45, .40, 1.22);
        horizontal(line, x + side * 6.45, .029, z + offset, 1.22, .40);
      }
      horizontal(line, x + side * 2.85, .029, z + side * 7.12, 5.3, .21);
      horizontal(line, x - side * 7.12, .029, z + side * 2.85, .21, 5.3);
    }
    signal(x - 7.31, z + 6.25, 1, 0, true);
    signal(x + 7.31, z - 6.25, -1, 0, true);
    signal(x - 6.25, z - 7.31, 0, 1, false);
    signal(x + 6.25, z + 7.31, 0, -1, false);
  }

  for (const [material, byGeometry] of groups) {
    for (const [geometry, pieces] of byGeometry) {
      const mesh = new THREE.InstancedMesh(geometry, material, pieces.length);
      for (const [i, { x, y, z, w, h, d, yaw }] of pieces.entries()) {
        stamp.position.set(x, y, z);
        stamp.scale.set(w, h, d);
        stamp.rotation.set(0, yaw, 0);
        stamp.updateMatrix();
        mesh.setMatrixAt(i, stamp.matrix);
      }
      scene.add(mesh);
    }
  }

  const count = signalHeads.length;
  const lights = new THREE.InstancedMesh(unit, glow('#ffffff'), count * 2);
  const lightColor = new THREE.Color();
  const phases = new Array(count);
  for (const [index, light] of signalHeads.entries()) {
    const centerX = columns.reduce((a, b) => Math.abs(a - light.x) < Math.abs(b - light.x) ? a : b);
    const centerZ = rows.reduce((a, b) => Math.abs(a - light.z) < Math.abs(b - light.z) ? a : b);
    phases[index] = { centerX, centerZ };
    for (let bulb = 0; bulb < 2; bulb += 1) {
      stamp.position.set(light.x, 4.17 - bulb * .32, light.z);
      stamp.scale.set(light.ns ? .22 : .39, .19, light.ns ? .39 : .22);
      stamp.rotation.set(0, 0, 0);
      stamp.updateMatrix();
      lights.setMatrixAt(index * 2 + bulb, stamp.matrix);
    }
  }
  scene.add(lights);
  let prevSecond = -1;
  return { update(seconds, visualSeconds, camera) {
    if (rain) {
      rain.position.set(camera.position.x, 0, camera.position.z);
      rain.rotation.y = camera.rotation.y + Math.PI;
      for (const [i, [x, initialY, z, speed, length]] of rainDrops.entries()) {
        const y = 10 - ((initialY + visualSeconds * speed) % 10);
        const offset = i * 6;
        const drift = x + y * .14;
        rainPositions[offset] = drift;
        rainPositions[offset + 1] = y;
        rainPositions[offset + 2] = z;
        rainPositions[offset + 3] = drift + .1;
        rainPositions[offset + 4] = y + length;
        rainPositions[offset + 5] = z;
      }
      rain.geometry.attributes.position.needsUpdate = true;
    }
    if (Math.floor(seconds) === prevSecond) return;
    prevSecond = Math.floor(seconds);
    for (const [i, light] of signalHeads.entries()) {
      const { centerX, centerZ } = phases[i];
      const pass = signalPhase(seconds, centerX, centerZ) === (light.ns ? 'ns' : 'ew');
      for (let bulb = 0; bulb < 2; bulb += 1) {
        lightColor.copy((pass ? (bulb ? green : off) : (bulb ? off : red)).color);
        lights.setColorAt(i * 2 + bulb, lightColor);
      }
    }
    lights.instanceColor.needsUpdate = true;
  } };
}
