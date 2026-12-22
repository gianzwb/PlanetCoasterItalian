import { antenna, grille, hatch, hmg, light, track } from './parts.js';

const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
/** Fucile lungo +X; origine all'impugnatura. */
export function rifle(k, kind = 'rifle') {
  k.box('gun', -0.02, 0.05, 0, 0.42, 0.075, 0.05); k.box('dark', -0.05, -0.05, 0, 0.05, 0.13, 0.042, { rot: [0, 0, -18] });
  k.box('dark', 0.1, -0.07, 0, 0.07, 0.19, 0.036, { rot: [0, 0, 14] }); k.prof('dark', [[-0.22, 0.08], [-0.5, 0.075], [-0.5, -0.05], [-0.42, -0.05], [-0.22, 0.02]], 0.042, { bevel: 0.006 });
  k.box('dark', 0.34, 0.052, 0, 0.32, 0.07, 0.062); k.tube('gun', [0.48, 0.055, 0], [0.76, 0.055, 0], 0.013, 0.012, { seg: 6 });
  k.box('dark', 0.02, 0.115, 0, 0.17, 0.05, 0.05); k.cyl('gun', 0.04, 0.125, 0, 0.026, 0.03, 0.17, 'x', 10);
  if (kind === 'sf') { k.cyl('dark', 0.74, 0.055, 0, 0.027, 0.027, 0.24, 'x', 10); k.box('gun', 0.36, 0.105, 0, 0.1, 0.04, 0.045); } else k.cyl('gun', 0.77, 0.055, 0, 0.019, 0.019, 0.06, 'x', 8);
  if (kind === 'gl') { k.cyl('gun', 0.36, -0.01, 0, 0.032, 0.032, 0.3, 'x', 10); }
  if (kind === 'lmg') { k.box('olive', 0.08, -0.12, 0.02, 0.19, 0.17, 0.12); k.tube('gun', [0.48, 0.055, 0], [0.9, 0.055, 0], 0.022, 0.018, { seg: 8 }); for (const s of [1, -1]) k.tube('gun', [0.68, 0.04, 0], [0.75, -0.24, s * 0.11], 0.011, 0.011, { seg: 5 }); }
}
function launcher(k) { k.cyl('missileG', 0.12, 0.05, 0, 0.075, 0.075, 1.25, 'x', 16); k.cyl('missileG', 0.76, 0.05, 0, 0.1, 0.1, 0.12, 'x', 16); k.cyl('missileG', -0.52, 0.05, 0, 0.1, 0.1, 0.12, 'x', 16); k.cyl('hole', 0.825, 0.05, 0, 0.07, 0.07, 0.01, 'x', 14); k.box('gun', 0.12, 0.1, -0.15, 0.32, 0.2, 0.15); k.box('dark', 0.1, -0.08, 0, 0.05, 0.16, 0.05); }

const POSES = {
  aim: { hip: [0, 0.93, 0], chest: [0.1, 1.38, 0], head: [0.19, 1.66, 0.03], tilt: 6, feet: [[-0.24, 0, 0.17], [0.3, 0, -0.14]], knees: [[-0.07, 0.5, 0.18], [0.27, 0.52, -0.15]], gun: [0.3, 1.36, 0.1], gunRot: [0, 4, 0], hands: [[0.27, 1.32, 0.11], [0.66, 1.36, 0.05]], elbows: [[0.12, 1.17, 0.36], [0.42, 1.18, -0.17]] },
  kneel: { hip: [0, 0.52, 0], chest: [0.08, 0.98, 0], head: [0.18, 1.26, 0.03], tilt: 5, feet: [[-0.42, 0.03, 0.17], [0.38, 0, -0.16]], knees: [[-0.02, 0.09, 0.2], [0.36, 0.52, -0.17]], gun: [0.3, 0.96, 0.1], gunRot: [0, 4, 0], hands: [[0.27, 0.92, 0.11], [0.66, 0.96, 0.05]], elbows: [[0.1, 0.78, 0.36], [0.4, 0.62, -0.2]] },
  ready: { hip: [0, 0.94, 0], chest: [0.03, 1.4, 0], head: [0.07, 1.69, 0], tilt: 0, feet: [[-0.13, 0, 0.17], [0.15, 0, -0.17]], knees: [[-0.02, 0.51, 0.17], [0.13, 0.51, -0.17]], gun: [0.24, 1.14, 0.1], gunRot: [0, 32, -30], hands: [[0.25, 1.09, 0.12], [0.52, 0.97, -0.1]], elbows: [[-0.08, 1.12, 0.35], [0.14, 1.08, -0.34]] },
  run: { hip: [0, 0.9, 0], chest: [0.17, 1.33, 0], head: [0.3, 1.6, 0], tilt: 10, feet: [[-0.62, 0.2, 0.12], [0.42, 0, -0.12]], knees: [[-0.12, 0.45, 0.14], [0.36, 0.52, -0.13]], gun: [0.36, 1.1, 0.06], gunRot: [0, 28, 14], hands: [[0.34, 1.05, 0.09], [0.6, 1.13, -0.09]], elbows: [[0.05, 1.03, 0.38], [0.3, 0.98, -0.32]] },
  hang: { hip: [0, 0.93, 0], chest: [0, 1.4, 0], head: [0.05, 1.68, 0], tilt: 0, feet: [[0.02, 0.08, 0.1], [0.12, 0.05, -0.1]], knees: [[0.14, 0.52, 0.12], [0.2, 0.5, -0.12]], gun: [0.2, 1.05, 0.12], gunRot: [0, 60, -65], hands: [[0.06, 1.86, 0.24], [0.06, 1.86, -0.24]], elbows: [[0.05, 1.56, 0.4], [0.05, 1.56, -0.4]] },
};
/** Soldato completo di equipaggiamento, rivolto verso +X. */
export function soldier(k, { at = [0, 0], face = 0, pose = 'aim', cloth = 'cloth', vest = 'vest', helmet = 'helmet', gun = 'rifle', pack = true, nvg = false, radio = false, y = 0, mask = false } = {}) {
  const P = POSES[pose];
  k.at([at[0], y, at[1]], [0, face, 0], () => {
    const pel = P.hip, ch = P.chest;
    // gambe
    P.feet.forEach((f, i) => {
      const s = i ? -1 : 1, hipJ = [pel[0], pel[1] - 0.02, pel[2] + s * 0.1], kn = P.knees[i], an = [f[0] - 0.03, f[1] + 0.12, f[2]];
      k.tube(cloth, hipJ, kn, 0.105, 0.078, { round: true, seg: 12 }); k.tube(cloth, kn, lerp(kn, an, 0.72), 0.078, 0.066, { round: true, seg: 12 }); k.tube('boots', lerp(kn, an, 0.66), an, 0.062, 0.056, { round: true, seg: 10 });
      const back = pose === 'kneel' && i === 0; k.box('boots', f[0] + (back ? -0.02 : 0.05), f[1] + (back ? 0.08 : 0.055), f[2], back ? 0.12 : 0.29, back ? 0.24 : 0.11, 0.115, { r: 0.045 }); if (!back) k.box('black', f[0] + 0.05, f[1] + 0.012, f[2], 0.3, 0.03, 0.12, { r: 0.012 });
      k.at(kn, () => k.box(vest, 0.055, 0.0, 0, 0.055, 0.15, 0.13, { r: 0.025 })); // ginocchiere
    });
    k.box(vest, lerp(P.knees[0], pel, 0.62)[0], lerp(P.knees[0], pel, 0.62)[1], pel[2] + 0.22, 0.17, 0.17, 0.07, { r: 0.02 }); // tasca/fondina
    // busto
    const lean = (Math.atan2(ch[0] - pel[0], ch[1] - pel[1]) * 180) / Math.PI, H = Math.hypot(ch[0] - pel[0], ch[1] - pel[1]);
    k.at(pel, [0, 0, 90 - lean], () => {
      k.loft(cloth, [{ x: -0.12, w: 0.16, h: 0.115 }, { x: 0, w: 0.175, h: 0.125 }, { x: H * 0.5, w: 0.17, h: 0.12 }, { x: H, w: 0.215, h: 0.13 }, { x: H + 0.12, w: 0.12, h: 0.085 }], { seg: 16 });
      k.loft(vest, [{ x: H * 0.3, w: 0.19, h: 0.155, n: 3 }, { x: H * 0.98, w: 0.2, h: 0.165, n: 3 }, { x: H * 1.13, w: 0.15, h: 0.12, n: 3 }], { seg: 20 });
      k.loft('dark', [{ x: 0.0, w: 0.185, h: 0.14 }, { x: 0.06, w: 0.185, h: 0.14 }], { seg: 16 });
      for (const z of [-0.125, -0.042, 0.042, 0.125]) k.box(vest, H * 0.5, -0.185, z, 0.15, 0.06, 0.074, { r: 0.015 }); // caricatori (davanti = -y locale)
      k.box('dark', H * 0.92, -0.17, 0.11, 0.1, 0.04, 0.05); for (const s of [1, -1]) k.box(vest, H * 0.4, 0, s * 0.21, 0.16, 0.15, 0.06, { r: 0.02 });
      if (pack) { k.box(vest, H * 0.72, 0.265, 0, 0.44, 0.2, 0.33, { r: 0.06 }); k.box(vest, H * 0.5, 0.38, 0, 0.2, 0.07, 0.24, { r: 0.03 }); k.cyl('canvas', H * 0.72 + 0.27, 0.24, 0, 0.075, 0.075, 0.4, 'z', 12); }
      if (radio) { k.box('dark', H * 0.8, 0.3, 0.2, 0.3, 0.12, 0.1); k.tube('dark', [H * 0.9, 0.3, 0.2], [H * 0.9 + 0.75, 0.36, 0.22], 0.008, 0.004, { seg: 4 }); }
    });
    // braccia
    P.hands.forEach((h, i) => {
      const s = i ? -1 : 1, sh = [ch[0], ch[1] + 0.05, ch[2] + s * 0.215], el = P.elbows[i];
      k.sphere(cloth, sh, 0.092); k.tube(cloth, sh, el, 0.08, 0.062, { round: true, seg: 12 }); k.tube(cloth, el, lerp(el, h, 0.84), 0.062, 0.047, { round: true, seg: 12 }); k.sphere('glove', h, 0.058, [1.15, 0.95, 0.9], 10);
      k.box('dark', lerp(sh, el, 0.35)[0], lerp(sh, el, 0.35)[1], lerp(sh, el, 0.35)[2] + s * 0.075, 0.09, 0.08, 0.012);
    });
    // testa ed elmetto
    k.at(P.head, [0, 0, -P.tilt], () => {
      k.tube(mask ? 'clothD' : 'skin', [-0.03, -0.2, 0], [0, -0.05, 0], 0.062); k.sphere(mask ? 'clothD' : 'skin', [0.012, 0, 0], 0.108, [1, 1.16, 0.88]); k.box(mask ? 'clothD' : 'skin', 0.112, -0.015, 0, 0.04, 0.05, 0.032, { r: 0.014 });
      k.dome(helmet, [-0.012, 0.03, 0], 0.142, [1.08, 1.02, 0.96]); k.loft(helmet, [{ x: -0.165, y: -0.005, w: 0.075, h: 0.06 }, { x: -0.1, y: -0.02, w: 0.137, h: 0.075 }, { x: 0.0, y: 0.01, w: 0.142, h: 0.05 }, { x: 0.1, y: 0.045, w: 0.1, h: 0.022 }], { seg: 16 });
      for (const s of [1, -1]) { k.box('dark', 0.02, -0.045, s * 0.115, 0.07, 0.09, 0.03, { r: 0.012 }); } k.tube('dark', [0.02, -0.06, 0.105], [0.09, -0.11, 0], 0.009, 0.009, { seg: 5 }); k.tube('dark', [0.02, -0.06, -0.105], [0.09, -0.11, 0], 0.009, 0.009, { seg: 5 });
      if (nvg) { k.box('dark', 0.15, 0.09, 0, 0.05, 0.05, 0.06); for (const s of [1, -1]) { k.cyl('dark', 0.2, 0.035, s * 0.032, 0.026, 0.03, 0.12, 'x', 10); k.cyl('lens', 0.262, 0.035, s * 0.032, 0.022, 0.022, 0.006, 'x', 10); } }
      else { k.box('glass', 0.115, 0.025, 0, 0.03, 0.055, 0.16, { r: 0.012 }); k.box('dark', 0.13, 0.115, 0, 0.03, 0.045, 0.05); }
    });
    if (gun) k.at(P.gun, P.gunRot, () => (gun === 'at' ? launcher(k) : rifle(k, gun)));
  });
}

/** Trasporto truppe cingolato. */
function apc(k) {
  const road = [-1.75, -1.05, -0.35, 0.35, 1.05].map((x) => [x, 0.34, 0.3]);
  k.mirror(() => { track(k, 1.12, 0.42, [[-2.3, 0.55, 0.25], ...road, [1.9, 0.56, 0.26]]); k.box('army2', -0.3, 0.98, 1.36, 4.3, 0.34, 0.05); light(k, 2.42, 1.12, 0.95, 0.08); k.box('army2', -0.6, 1.52, 1.37, 2.4, 0.42, 0.12); });
  k.prof('army2', [[-2.6, 0.45], [1.7, 0.42], [2.4, 0.85], [2.42, 1.05], [1.45, 1.86], [-2.6, 1.9]], 2.64, { taper: (x, y) => (y < 0.8 ? 0.68 : 1), bevel: 0.05 });
  k.box('dark', -2.63, 1.15, 0, 0.03, 1.25, 1.7); k.box('army2', -2.66, 1.15, 0, 0.05, 1.15, 1.55); grille(k, 1.1, 1.9, -0.6, 0.6, 0.8, 6); hatch(k, 'army2', 1.0, 1.88, 0.7, 0.3); k.box('army2', -1.5, 1.94, 0, 1.4, 0.07, 1.5);
  k.at([-0.05, 0, 0], () => { k.cyl('army2', 0, 2.0, 0, 0.5, 0.46, 0.2); hmg(k, 0.3, 2.42, 0, { len: 1.35, shield: true }); hatch(k, 'army2', -0.15, 2.08, 0, 0.34); }); k.box('canvas', -1.6, 2.1, 0.5, 0.9, 0.26, 0.5, { r: 0.09 }); k.box('olive', -1.9, 2.12, -0.4, 0.6, 0.28, 0.5); antenna(k, -2.3, 1.9, -1.0, 2.2);
}
const squad = (k, list, base = {}) => list.forEach((s) => soldier(k, { ...base, ...s }));

export function infantry(k, view) {
  if (view === 'card') squad(k, [{ at: [0.55, 0.35], pose: 'kneel', gun: 'gl', face: 4 }, { at: [0.1, -0.75], pose: 'aim', face: 6 }, { at: [-0.95, 0.55], pose: 'ready', gun: 'lmg', radio: true, face: -12 }]);
  else squad(k, [{ at: [0.95, 0], pose: 'aim' }, { at: [0.05, 0.95], pose: 'kneel', gun: 'lmg', face: -8 }, { at: [0.1, -0.95], pose: 'aim', face: 8 }, { at: [-0.95, 0.42], pose: 'run' }, { at: [-0.9, -0.55], pose: 'ready', radio: true }]);
  return { card: { az: 42, el: 9, margin: 0.8 }, sprite: { scale: [1.12, 1.05, 1.12] } };
}
export function mech_infantry(k, view) {
  k.at([view === 'card' ? -0.7 : -0.5, 0, view === 'card' ? -0.7 : -0.9], () => apc(k));
  if (view === 'card') squad(k, [{ at: [1.9, 1.35], pose: 'kneel', gun: 'gl' }, { at: [0.5, 1.65], pose: 'aim' }, { at: [-1.4, 1.75], pose: 'run' }]);
  else k.scale(1.3, 1.3, 1.3, () => squad(k, [{ at: [1.55, 1.25], pose: 'aim' }, { at: [0.35, 1.5], pose: 'kneel' }, { at: [-0.95, 1.35], pose: 'run' }]));
  return { card: { az: 40, el: 13 }, sprite: { scale: [1, 1.1, 1.05] } };
}
function raft(k) {
  const tube = (pts, r) => { for (let i = 0; i + 1 < pts.length; i++) k.tube('raft', pts[i], pts[i + 1], r, r, { round: true, seg: 14 }); };
  tube([[-2.1, 0.32, 0.82], [0.9, 0.32, 0.82], [1.7, 0.42, 0.55], [2.1, 0.56, 0], [1.7, 0.42, -0.55], [0.9, 0.32, -0.82], [-2.1, 0.32, -0.82]], 0.27);
  k.box('dark', -0.4, 0.2, 0, 3.2, 0.08, 1.2); k.box('gun', -2.0, 0.42, 0, 0.08, 0.5, 1.2); k.box('black', -2.28, 0.82, 0, 0.42, 0.5, 0.34, { r: 0.1 }); k.box('gun', -2.35, 0.35, 0, 0.16, 0.6, 0.14); for (const x of [-1.4, -0.5, 0.4]) for (const s of [1, -1]) k.box('mark', x, 0.6, s * 0.86, 0.3, 0.02, 0.05); k.cyl('orange', -1.5, 0.42, 0.3, 0.16, 0.16, 0.42, 'x');
}
export function naval_infantry(k, view) {
  const b = { cloth: 'clothN', vest: 'vest', helmet: 'helmet' };
  if (view === 'card') { k.at([-0.3, 0, -1.1], [0, 8, 0], () => raft(k)); squad(k, [{ at: [1.25, 0.4], pose: 'kneel' }, { at: [0.2, 0.75], pose: 'aim', gun: 'gl' }, { at: [-1.2, 0.85], pose: 'run' }], b); }
  else { raft(k); squad(k, [{ at: [0.75, 0], pose: 'kneel', y: 0.24 }, { at: [-0.9, 0.35], pose: 'kneel', y: 0.24, gun: 'lmg' }, { at: [0.3, 1.55], pose: 'aim' }, { at: [0.2, -1.55], pose: 'aim' }], b); }
  return { card: { az: 38, el: 12 }, sprite: { scale: [1, 1.05, 1] } };
}
function chute(k, x, y, z, r) {
  const n = 12; // calotta a spicchi
  for (let i = 0; i < n; i++) { const a0 = (i / n) * 6.2832, a1 = ((i + 1) / n) * 6.2832, m = i % 2 ? 'chuteA' : 'chuteB'; const rings = [[0, 0.62], [0.35, 0.58], [0.65, 0.44], [0.88, 0.2], [1, -0.05]]; for (let j = 0; j + 1 < rings.length; j++) { const [q0, h0] = rings[j], [q1, h1] = rings[j + 1], p = (q, h, a) => [x + Math.cos(a) * r * q, y + h * r, z + Math.sin(a) * r * q]; k.quad(m, p(q0, h0, a0), p(q0, h0, a1), p(q1, h1, a1), p(q1, h1, a0)); } k.tube('mark', [x + Math.cos(a0) * r, y - 0.05 * r, z + Math.sin(a0) * r], [x, y - r * 1.15, z + (Math.sin(a0) > 0 ? 0.15 : -0.15)], 0.009, 0.009, { seg: 4 }); }
}
export function airborne_infantry(k, view) {
  if (view === 'card') { chute(k, -1.35, 3.0, -0.9, 1.35); soldier(k, { at: [-1.35, -0.9], y: -0.02, pose: 'hang', face: 20 }); squad(k, [{ at: [1.5, 0.5], pose: 'kneel', gun: 'at' }, { at: [0.15, 0.7], pose: 'aim' }]); return { card: { az: 36, el: 6 } }; }
  chute(k, -0.75, 2.5, 0, 1.3); soldier(k, { at: [-0.75, 0], y: -0.5, pose: 'hang' }); squad(k, [{ at: [1.2, 0.75], pose: 'aim', y: -0.5 }, { at: [1.25, -0.7], pose: 'kneel', y: -0.5 }]);
  return { sprite: { scale: [1, 1, 1] } };
}
export function special_forces(k, view) {
  const b = { cloth: 'clothD', vest: 'vestD', helmet: 'helmetD', gun: 'sf', nvg: true, mask: true, pack: false };
  if (view === 'card') squad(k, [{ at: [0.65, 0.35], pose: 'kneel' }, { at: [0.05, -0.6], pose: 'aim', face: 4 }, { at: [-0.95, 0.3], pose: 'run', face: -4, radio: true }], b);
  else squad(k, [{ at: [0.95, 0.1], pose: 'kneel' }, { at: [-0.05, 0.85], pose: 'aim', face: -6 }, { at: [-0.05, -0.8], pose: 'aim', face: 6 }, { at: [-1.05, 0], pose: 'run' }], b);
  return { card: { az: 42, el: 9, margin: 0.8 }, sprite: { scale: [1.15, 1.05, 1.15] } };
}
