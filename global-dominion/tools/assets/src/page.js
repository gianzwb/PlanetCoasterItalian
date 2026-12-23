// Gira in Chromium headless: costruisce i modelli e li illumina accumulando molte passate con luci diverse
// (sole con penombra + cielo emisferico): ombre morbide, occlusione ambientale e antialias reali, senza GPU dedicata.
import * as THREE from 'three';
import { Kit } from './kit.js';
import { makeMaterials } from './materials.js';
import { MODELS } from './models/index.js';

const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, preserveDrawingBuffer: false });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.BasicShadowMap; renderer.setClearColor(0, 0); renderer.toneMapping = THREE.NoToneMapping; renderer.autoClear = false;
const mats = makeMaterials();
const NOISE2 = `float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}`;
const foam = new THREE.ShaderMaterial({
  side: THREE.DoubleSide, blending: THREE.NoBlending, uniforms: { uS: { value: 1 } },
  vertexShader: 'varying vec3 d; varying vec3 p; void main(){ d=normal; p=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec3 d; varying vec3 p; uniform float uS; ${NOISE2}
  void main(){ float n=vn(p.xz*vec2(.35,.9)*uS)*.6+vn(p.xz*vec2(1.1,2.2)*uS)*.4; float e=1.-d.x; float a=smoothstep(.25,1.05,e*1.05+n*.55-.28); if(d.y<0.) a*=pow(max(0.,1.+d.y*1.9),1.4)*.8; a*=.85;
  if(a<.02) discard; gl_FragColor=vec4(vec3(.80,.90,.93)*a,a); }`,
});
const rotor = new THREE.MeshBasicMaterial({ color: 0x1c2022, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false, premultipliedAlpha: true });

const envScene = new THREE.Scene();
envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 p; void main(){p=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying vec3 p; void main(){ float y=p.y; vec3 c = y>0. ? mix(vec3(1.25,1.22,1.12),vec3(.42,.60,.85),pow(y,.55)) : mix(vec3(.42,.40,.35),vec3(.16,.15,.13),pow(-y,.4)); gl_FragColor=vec4(c,1.);} ' })));
const envTex = new THREE.PMREMGenerator(renderer).fromScene(envScene, 0.02).texture;

const cache = new Map();
function model(id, view) {
  const key = `${id}/${view}`;
  if (cache.has(key)) return cache.get(key);
  const k = new Kit(), opt = MODELS[id](k, view) ?? {}, g = new THREE.Group();
  let tris = 0;
  for (const { mat, geo } of k.build()) {
    const m = mat === 'foam' ? foam : mat === 'rotor' ? rotor : mats[mat];
    if (!m) throw new Error(`${id}: materiale sconosciuto ${mat}`);
    const mesh = new THREE.Mesh(geo, m); mesh.castShadow = mat !== 'foam' && mat !== 'rotor'; mesh.receiveShadow = mesh.castShadow; mesh.userData.fx = !mesh.castShadow;
    if (mat === 'foam') mesh.renderOrder = 1; if (mat === 'rotor') mesh.renderOrder = 5;
    tris += geo.attributes.position.count / 3; g.add(mesh);
  }
  const r = { group: g, opt, tris }; cache.set(key, r); return r;
}
let seed = 1; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const quadMat = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, k: { value: 1 } }, vertexShader: 'varying vec2 u; void main(){u=uv; gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: 'varying vec2 u; uniform sampler2D t; uniform float k; void main(){gl_FragColor=texture2D(t,u)*k;}', blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, depthTest: false, depthWrite: false, transparent: true });
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), quadMat);

/** Restituisce un canvas w×h con alpha. */
function trace({ group, camera, w, h, N, sun, sunI, skyI, envI, ground, shadowSun, shadowSky, exposure, sat }) {
  const scene = new THREE.Scene(); scene.environment = envTex; scene.environmentIntensity = envI; scene.add(group); group.updateMatrixWorld(true);
  const box = new THREE.Box3(); group.traverse((o) => { if (o.isMesh && !o.userData.fx) { o.geometry.computeBoundingBox(); box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld)); } });
  if (ground !== null) box.expandByPoint(new THREE.Vector3((box.min.x + box.max.x) / 2, ground, (box.min.z + box.max.z) / 2));
  const sph = box.getBoundingSphere(new THREE.Sphere());
  const light = new THREE.DirectionalLight(0xffffff, 1); light.castShadow = true; const R = sph.radius * 1.05;
  light.shadow.mapSize.set(1024, 1024); Object.assign(light.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 0.1, far: R * 6 }); light.shadow.bias = -0.0006; light.shadow.normalBias = R * 0.0016;
  scene.add(light, light.target); light.target.position.copy(sph.center);
  let gm = null;
  if (ground !== null) {
    gm = new THREE.ShadowMaterial({ blending: THREE.NoBlending }); const gp = new THREE.Mesh(new THREE.PlaneGeometry(R * 12, R * 12), gm);
    gp.rotation.x = -Math.PI / 2; gp.position.y = ground; gp.receiveShadow = true; scene.add(gp);
  }
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, colorSpace: THREE.LinearSRGBColorSpace }), acc = new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType, depthBuffer: false });
  renderer.setRenderTarget(acc); renderer.clear();
  const nSun = Math.round(N * 0.4), nSky = N - nSun, S = sun.clone().normalize();
  const T = new THREE.Vector3(0, 1, 0).cross(S).normalize(), Bt = S.clone().cross(T);
  for (let i = 0; i < N; i++) {
    const isSun = i < nSun, d = new THREE.Vector3();
    if (isSun) { const a = halton(i + 1, 2) * 6.283, r = Math.sqrt(halton(i + 1, 3)) * 0.075; d.copy(S).addScaledVector(T, Math.cos(a) * r).addScaledVector(Bt, Math.sin(a) * r).normalize(); light.color.setRGB(1, 0.955, 0.87); light.intensity = (sunI * N) / nSun; }
    else { const j = i - nSun + 1, a = halton(j, 2) * 6.283, u = halton(j, 3), y = Math.sqrt(1 - u * 0.97), r = Math.sqrt(Math.max(0, 1 - y * y)); d.set(Math.cos(a) * r, y, Math.sin(a) * r); light.color.setRGB(0.80, 0.90, 1.06); light.intensity = (skyI * N) / nSky; }
    light.position.copy(sph.center).addScaledVector(d, R * 3);
    if (gm) gm.opacity = isSun ? (shadowSun * N) / nSun : (shadowSky * N) / nSky;
    camera.setViewOffset(w, h, halton(i + 1, 5) - 0.5, halton(i + 1, 7) - 0.5, w, h);
    renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, camera);
    quadMat.uniforms.t.value = rt.texture; quadMat.uniforms.k.value = 1 / N;
    renderer.setRenderTarget(acc); renderer.render(quad, quadCam);
  }
  camera.clearViewOffset();
  const px = new Float32Array(w * h * 4); renderer.readRenderTargetPixels(acc, 0, 0, w, h, px); renderer.setRenderTarget(null);
  rt.dispose(); acc.dispose(); light.shadow.map?.dispose(); light.dispose(); gm?.dispose(); scene.remove(group);
  const img = new ImageData(w, h), o = img.data;
  const tm = (x) => { x *= exposure; const y = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14); return y < 0 ? 0 : y > 1 ? 1 : y; }, enc = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((h - 1 - y) * w + x) * 4, j = (y * w + x) * 4, a = Math.min(1, px[i + 3]);
    if (a < 0.004) continue;
    let r = px[i] / a, g = px[i + 1] / a, b = px[i + 2] / a; const l = 0.21 * r + 0.72 * g + 0.07 * b;
    r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
    o[j] = enc(tm(Math.max(0, r))) * 255; o[j + 1] = enc(tm(Math.max(0, g))) * 255; o[j + 2] = enc(tm(Math.max(0, b))) * 255; o[j + 3] = a * 255;
  }
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').putImageData(img, 0, 0);
  return cv;
}
const verts = (group, fx = false) => { group.updateMatrixWorld(true); const out = [], v = new THREE.Vector3(); group.traverse((o) => { if (!o.isMesh || (o.userData.fx && !fx)) return; const p = o.geometry.attributes.position, step = p.count > 30000 ? 3 : 1; for (let i = 0; i < p.count; i += step) out.push(v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).clone()); }); return out; };

export function card(id, N = 96, K = 1) {
  const W = 480 * K, H = 300 * K;
  const { group, opt } = model(id, 'card'); const c = opt.card ?? {};
  group.position.set(0, 0, 0); group.scale.set(1, 1, 1); group.rotation.set(((c.roll ?? 0) * Math.PI) / 180, 0, ((c.pitch ?? 0) * Math.PI) / 180, 'YXZ');
  const az = ((c.az ?? 35) * Math.PI) / 180, el = ((c.el ?? 16) * Math.PI) / 180, dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  const cam = new THREE.PerspectiveCamera(c.fov ?? 24, W / H, 0.1, 5000), vs = verts(group), b = new THREE.Box3().setFromPoints(vs), s = b.getBoundingSphere(new THREE.Sphere());
  const target = s.center.clone(); let dist = s.radius * 5; const v = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();
  const mx = c.margin ?? 0.95, my = opt.ground === null || opt.air ? 0.93 : 0.9;
  for (let it = 0; it < 14; it++) {
    cam.position.copy(target).addScaledVector(dir, dist); cam.lookAt(target); cam.near = dist * 0.05; cam.far = dist * 4; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9; for (const p of vs) { v.copy(p).project(cam); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
    const hh = Math.tan((cam.fov * Math.PI) / 360) * dist; right.setFromMatrixColumn(cam.matrixWorld, 0); up.setFromMatrixColumn(cam.matrixWorld, 1);
    target.addScaledVector(right, ((x0 + x1) / 2) * hh * (W / H)).addScaledVector(up, ((y0 + y1) / 2 + (opt.air ? 0 : 0.0)) * hh);
    dist *= Math.max((x1 - x0) / 2 / mx, (y1 - y0) / 2 / my);
  }
  const r = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), back = new THREE.Vector3(dir.x, 0, dir.z).normalize();
  const sun = r.clone().multiplyScalar(-0.75).addScaledVector(back, 0.62).add(new THREE.Vector3(0, 1.05, 0));
  foam.uniforms.uS.value = opt.foamScale ?? 1;
  group.traverse((o) => { if (o.material === foam) o.visible = true; });
  return trace({ group, camera: cam, w: W, h: H, N, sun, sunI: 2.7, skyI: 1.35, envI: 0.42, ground: opt.air ? null : 0, shadowSun: 0.42, shadowSky: 0.55, exposure: 0.86 * (c.exp ?? 1), sat: 0.94 });
}
const CELL = 128;
export function sprite(id, N = 48) {
  const { group, opt } = model(id, 'sprite'), s = opt.sprite ?? {}, out = [];
  const el = (52 * Math.PI) / 180, [sx, sy, sz] = s.scale ?? [1, 1, 1];
  group.scale.set(sx, sy, sz); group.position.set(0, 0, 0);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 5000);
  // stessa scala per le 8 direzioni: il modello più ingombrante riempie la cella
  let half = 0; const cy = []; const views = [0, 1, 2, 3, 4, 5, 6, 7].map((h) => ((90 - h * 45) * Math.PI) / 180);
  const ux = new THREE.Vector3(1, 0, 0), uy = new THREE.Vector3(0, Math.cos(el), -Math.sin(el)); let r0 = 0;
  for (const a of views) {
    group.rotation.set(0, a, 0); const vs = verts(group); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const p of vs) { const X = p.dot(ux), Y = p.dot(uy); x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y); r0 = Math.max(r0, p.length()); }
    cy.push([(x0 + x1) / 2, (y0 + y1) / 2]); half = Math.max(half, (x1 - x0) / 2, (y1 - y0) / 2);
  }
  half *= opt.air ? 1.16 : 1.1; if (s.zoom) half /= s.zoom;
  views.forEach((a, i) => {
    group.rotation.set(0, a, 0); group.updateMatrixWorld(true);
    const t = ux.clone().multiplyScalar(cy[i][0]).addScaledVector(uy, cy[i][1]); if (opt.air) t.addScaledVector(uy, -half * 0.06).addScaledVector(ux, half * 0.05);
    cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half; cam.near = 0.1; cam.far = r0 * 10; cam.position.copy(t).add(new THREE.Vector3(0, Math.sin(el), Math.cos(el)).multiplyScalar(r0 * 4)); cam.lookAt(t); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    foam.uniforms.uS.value = (opt.foamScale ?? 1) * 0.6;
    const cv = trace({ group, camera: cam, w: CELL, h: CELL, N, sun: new THREE.Vector3(-0.72, 1.05, -0.02), sunI: 3.0, skyI: 1.5, envI: 0.5, ground: opt.air ? -half * 0.34 : 0, shadowSun: opt.air ? 0.42 : 0.5, shadowSky: opt.air ? 0.1 : 0.42, exposure: (opt.air || opt.foamScale ? 0.98 : 0.8) * (s.exp ?? 1), sat: opt.air || opt.foamScale ? 1.0 : 1.12 });
    out.push(outline(cv));
  });
  group.scale.set(1, 1, 1); group.position.set(0, 0, 0);
  return out;
}
/** Contorno scuro sottile: stacca la sagoma dal terreno. */
function outline(cv) {
  const o = document.createElement('canvas'); o.width = o.height = CELL; const x = o.getContext('2d');
  const m = document.createElement('canvas'); m.width = m.height = CELL; const y = m.getContext('2d'); y.drawImage(cv, 0, 0);
  const d = y.getImageData(0, 0, CELL, CELL); for (let i = 0; i < d.data.length; i += 4) { const a = d.data[i + 3], lum = d.data[i] + d.data[i + 1] + d.data[i + 2]; d.data[i + 3] = a > 225 || (lum > 60 && a > 120) ? 255 : 0; d.data[i] = 12; d.data[i + 1] = 15; d.data[i + 2] = 17; } y.putImageData(d, 0, 0);
  x.globalAlpha = 0.34; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) x.drawImage(m, a, b);
  x.globalAlpha = 1; x.drawImage(cv, 0, 0); return o;
}
const toB64 = (cv, q) => cv.toDataURL('image/webp', q).split(',')[1];
Object.assign(window, {
  ids: Object.keys(MODELS),
  tris: (id) => model(id, 'card').tris,
  cardB64: (id, N, q = 0.9, K = 1) => toB64(card(id, N, K), q),
  spritePng: (id, N) => sprite(id, N).map((c) => c.toDataURL('image/png').split(',')[1]),
  /** Compone l'atlante da PNG già resi. */
  atlasB64: async (list, cols, rows, q) => {
    const cv = document.createElement('canvas'); cv.width = cols * CELL; cv.height = rows * CELL; const x = cv.getContext('2d');
    for (const { x: cx, y: cy, png } of list) { const im = new Image(); im.src = `data:image/png;base64,${png}`; await im.decode(); x.drawImage(im, cx * CELL, cy * CELL); }
    return toB64(cv, q);
  },
  ready: true,
});
