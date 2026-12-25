function form(THREE, bands) {
  const positions = [];
  const faces = [];
  for (const [z, center, shoulder, width, sill] of bands) {
    for (const [x, y] of [[-width * .8, sill], [-width, shoulder], [-width * .68, center],
      [width * .68, center], [width, shoulder], [width * .8, sill]]) positions.push(x, y, z);
  }
  for (let i = 0; i < bands.length - 1; i += 1) for (let j = 0; j < 6; j += 1) {
    const a = i * 6 + j;
    const b = i * 6 + (j + 1) % 6;
    faces.push(a, a + 6, b, b, a + 6, b + 6);
  }
  const end = (bands.length - 1) * 6;
  for (let j = 1; j < 5; j += 1) {
    faces.push(0, j, j + 1, end, end + j + 1, end + j);
  }
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  mesh.setIndex(faces);
  mesh.computeVertexNormals();
  if (mesh.getAttribute('normal').getY(2) < 0) {
    for (let i = 0; i < faces.length; i += 3) [faces[i], faces[i + 1]] = [faces[i + 1], faces[i]];
    mesh.setIndex(faces);
    mesh.computeVertexNormals();
  }
  return mesh;
}

export function createCar(THREE, color) {
  const root = new THREE.Group();
  const body = new THREE.MeshPhysicalMaterial({
    color, metalness: .41, roughness: .32, clearcoat: .88, clearcoatRoughness: .18,
  });
  const glass = new THREE.MeshPhysicalMaterial({
    color: '#283f51', metalness: .55, roughness: .20, clearcoat: 1,
  });
  const matte = new THREE.MeshStandardMaterial({ color: '#151a22', roughness: .8 });
  const metal = new THREE.MeshStandardMaterial({ color: '#aebcc8', metalness: .61, roughness: .33 });
  const red = new THREE.MeshBasicMaterial({ color: '#ff523e', toneMapped: false });
  const white = new THREE.MeshBasicMaterial({ color: '#f1fafa', toneMapped: false });
  const marker = new THREE.MeshBasicMaterial({ color: '#ffbd74' });
  const box = new THREE.BoxGeometry();
  const bit = (geo, mat, x, y, z, sx, sy, sz, parent = root) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    parent.add(mesh);
    return mesh;
  };
  bit(form(THREE, [
    [-1.98, .60, .47, .68, .26], [-1.74, .71, .60, .93, .24],
    [-1.32, .75, .63, .97, .24], [-.57, .72, .57, .88, .22],
    [.47, .66, .54, .89, .23], [1.24, .63, .56, .96, .24],
    [1.72, .53, .45, .87, .24], [1.98, .42, .39, .72, .25],
  ]), body, 0, 0, 0, 1, 1, 1);
  bit(form(THREE, [
    [-1.42, .73, .73, .69, .70], [-.91, 1.10, .91, .72, .70],
    [-.45, 1.26, 1.03, .71, .68], [.05, 1.25, 1, .69, .65],
    [.39, 1.09, .88, .66, .64], [.96, .62, .63, .72, .61],
  ]), glass, 0, 0, 0, 1, 1, 1);
  bit(form(THREE, [
    [-.83, 1.12, 1.08, .44, 1.066], [-.47, 1.29, 1.23, .49, 1.23],
    [.05, 1.28, 1.23, .47, 1.22], [.32, 1.13, 1.09, .41, 1.07],
  ]), body, 0, 0, 0, 1, 1, 1);
  bit(box, matte, 0, .318, 1.947, 1.25, .145, .09);
  bit(box, matte, 0, .268, -1.904, 1.42, .17, .19);
  bit(box, matte, 0, .712, -1.845, 1.34, .062, .27);
  bit(box, metal, 0, .48, -1.995, .33, .12, .022);
  bit(box, red, 0, .569, -1.986, 1.06, .028, .028);
  for (const side of [-1, 1]) {
    const tail = bit(box, red, side * .415, .522, -1.942, .5, .047, .078);
    tail.rotation.y = -side * .17;
    const head = bit(box, white, side * .546, .488, 1.832, .41, .043, .08);
    head.rotation.y = side * .30;
    bit(box, marker, side * .776, .462, 1.7, .05, .047, .14);
    bit(box, metal, side * .5, .27, -1.985, .18, .084, .07);
    bit(box, body, side * .875, .816, .51, .24, .087, .16);
    bit(box, matte, side * .845, .277, 0, .117, .105, 1.43);
  }

  const wheel = new THREE.CylinderGeometry(.34, .34, .25, 18);
  wheel.rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(.235, .235, .035, 14);
  hub.rotateZ(Math.PI / 2);
  const pivots = [];
  for (const z of [-1.24, 1.24]) for (const side of [-1, 1]) {
    const steer = new THREE.Group();
    steer.position.set(side * .843, .343, z);
    root.add(steer);
    const axle = new THREE.Group();
    steer.add(axle);
    bit(wheel, matte, 0, 0, 0, 1, 1, 1, axle);
    bit(hub, metal, side * .129, 0, 0, 1, 1, 1, axle);
    for (let n = 0; n < 4; n += 1) {
      const inset = bit(box, matte, side * .147, 0, 0, .01, .044, .39, axle);
      inset.rotation.x = n * Math.PI / 4;
    }
    pivots.push({ steer, axle, front: z > 0 });
  }

  const shade = new THREE.MeshBasicMaterial({
    color: '#11101a', transparent: true, opacity: .32, depthWrite: false,
  });
  const shadow = bit(new THREE.CircleGeometry(1, 20), shade, 0, .028, 0, 1.03, 2.08, 1);
  shadow.rotation.x = -Math.PI / 2;
  return {
    root,
    update(speed, steering, brake, dt) {
      for (const { steer, axle, front } of pivots) {
        axle.rotation.x = (axle.rotation.x + speed * dt / .34) % (2 * Math.PI);
        if (front) steer.rotation.y += (-steering * .48 - steer.rotation.y) * Math.min(1, dt * 18);
      }
      red.color.set(brake ? '#ffb496' : '#ff4b38');
    },
  };
}
