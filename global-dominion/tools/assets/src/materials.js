// Materiali procedurali: mimetica 3D continua, pannellature, usura e polvere, senza texture esterne.
import * as THREE from 'three';

const NOISE = /* glsl */ `
float h31(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
float h21(vec2 p){ return h31(vec3(p,7.7)); }
float vn(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
 return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
  mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fbm(vec3 p){ return vn(p)*.55+vn(p*2.1+3.1)*.28+vn(p*4.3+9.7)*.17; }
float gridLine(vec2 p, vec2 cell, float w){
 vec2 g=p/cell; float row=floor(g.y); g.x+=h21(vec2(row,3.))*.9; vec2 f=abs(fract(g)-.5); vec2 d=(.5-f)*cell; vec2 aa=fwidth(p)+1e-5;
 vec2 l=1.-smoothstep(vec2(w),vec2(w)+aa,d); l*=clamp(vec2(w*2.)/aa,0.,1.)*.8+.2; return max(l.x,l.y); }
`;
const c = (h) => new THREE.Color(h);
/**
 * colors: 1-4 tinte; scale: frequenza macchie; kind: 0 tinta unita, 1 macchie, 2 digitale, 3 contro-ombra (chiaro sotto);
 * panel: [cella x, cella y] m; line: semilarghezza; dust: colore polvere fino all'altezza dustH.
 */
export function camo(o) {
  const cols = o.colors.map(c); while (cols.length < 4) cols.push(cols[cols.length - 1]);
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: o.rough ?? 0.72, metalness: o.metal ?? 0.05 });
  const u = {
    uC: { value: cols }, uScale: { value: o.scale ?? 0.5 }, uKind: { value: o.kind ?? 1 }, uPanel: { value: new THREE.Vector2(...(o.panel ?? [1, 1])) },
    uLine: { value: o.line ?? 0 }, uLineK: { value: o.lineK ?? 0.35 }, uDust: { value: c(o.dust ?? 0x000000) }, uDustH: { value: o.dustH ?? 0 }, uWear: { value: o.wear ?? 0.14 }, uSeed: { value: o.seed ?? 0 },
  };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP; varying vec3 vN0;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvP=position; vN0=normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vP; varying vec3 vN0;
uniform vec3 uC[4]; uniform float uScale,uLine,uLineK,uDustH,uWear,uSeed; uniform int uKind; uniform vec2 uPanel; uniform vec3 uDust;\n${NOISE}`)
      .replace('#include <color_fragment>', `
vec3 q=vP*uScale+uSeed; vec3 col=uC[0];
if(uKind==1){ float a=fbm(q*vec3(1.,1.3,1.)), b=fbm(q*vec3(1.1,1.2,1.)+17.3), d=fbm(q*1.2+41.7);
  float e=.02; col=mix(col,uC[1],smoothstep(.52-e,.52+e,a)); col=mix(col,uC[2],smoothstep(.57-e,.57+e,b)); col=mix(col,uC[3],smoothstep(.62-e,.62+e,d)); }
else if(uKind==2){ vec3 qq=floor(q*5.)/5.; float a=fbm(qq*vec3(1.,1.4,1.)), b=fbm(qq+17.3), d=fbm(qq*1.3+41.7);
  col=mix(col,uC[1],step(.5,a)); col=mix(col,uC[2],step(.56,b)); col=mix(col,uC[3],step(.6,d)); }
else if(uKind==3){ float a=smoothstep(-.35,.15,vN0.y+(fbm(q)-.5)*.7); col=mix(uC[1],uC[0],a); col=mix(col,uC[2],smoothstep(.54,.58,fbm(q+9.))*a); }
float w=fbm(vP*1.7+5.)-.5; float fine=vn(vP*23.)-.5; col*=1.+w*uWear*2.+fine*uWear*.5;
vec3 an=abs(vN0); vec2 pp= an.y>an.x&&an.y>an.z ? vP.xz : (an.z>an.x ? vP.xy : vP.zy);
float streak=vn(vec3(pp.x*7.,pp.y*.8,3.))-.5; if(an.y<.6) col*=1.+streak*uWear*1.2;
if(uLine>0.) col*=1.-gridLine(pp,uPanel,uLine)*uLineK;
if(uDustH>0.){ float d=smoothstep(uDustH,0.,vP.y+w*uDustH*.7)*1.; d+=max(0.,vN0.y)*.22*(.6+w*1.5); col=mix(col,uDust,clamp(d,0.,.85)); }
diffuseColor.rgb=col;`);
  };
  m.customProgramCacheKey = () => 'camo';
  return m;
}
const std = (color, roughness, metalness) => new THREE.MeshStandardMaterial({ color, roughness, metalness });

export function makeMaterials() {
  const DUST = 0x8d8064;
  const M = {
    // terra: verde/oliva/bruno schiariti perché restino leggibili a 50 px
    army: camo({ colors: [0x737b5d, 0x565f49, 0x786a52, 0x3b3f37], scale: 0.62, kind: 1, panel: [2.6, 1.7], line: 0.01, lineK: 0.2, dust: DUST, dustH: 0.9 }),
    army2: camo({ colors: [0x7a8264, 0x5f6850, 0x7e7058, 0x43473b], scale: 0.7, kind: 1, panel: [2.3, 1.5], line: 0.01, lineK: 0.2, dust: DUST, dustH: 0.7, seed: 31 }),
    olive: camo({ colors: [0x6c7552], kind: 0, panel: [0.8, 0.8], line: 0.01, lineK: 0.3, dust: DUST, dustH: 0.6 }),
    canvas: camo({ colors: [0x7f8262, 0x737757], scale: 1.2, kind: 1, rough: 0.95, wear: 0.22 }),
    // aria
    airGrey: camo({ colors: [0x8d979f, 0xb3bbc0, 0x77828b], scale: 0.28, kind: 3, panel: [2.4, 1.6], line: 0.012, lineK: 0.22, rough: 0.55, metal: 0.12 }),
    airLight: camo({ colors: [0xa7b0b5, 0xc3cacd, 0x99a3a9], scale: 0.2, kind: 3, panel: [2.5, 1.7], line: 0.012, lineK: 0.2, rough: 0.5, metal: 0.1 }),
    airDark: camo({ colors: [0x5b646b, 0x737c82, 0x505960], scale: 0.2, kind: 3, panel: [2.2, 1.4], line: 0.02, lineK: 0.3, rough: 0.6, metal: 0.1 }),
    stealth: camo({ colors: [0x6a747d, 0x7c868e, 0x5f6971], scale: 0.12, kind: 3, panel: [2.6, 1.7], line: 0.016, lineK: 0.22, rough: 0.42, metal: 0.25 }),
    stealthEdge: camo({ colors: [0x535c64], kind: 0, rough: 0.5, metal: 0.2 }),
    b2: camo({ colors: [0x4c545c, 0x5a636b, 0x464e56], scale: 0.08, kind: 3, panel: [3.4, 2.2], line: 0.025, lineK: 0.25, rough: 0.48, metal: 0.2 }),
    white: camo({ colors: [0xd3d8da, 0xbfc6c9, 0xcdd2d4], scale: 0.1, kind: 3, panel: [5, 3], line: 0.018, lineK: 0.13, rough: 0.42, metal: 0.05 }),
    heli: camo({ colors: [0x5f6950, 0x515b45], scale: 0.4, kind: 1, panel: [0.9, 0.7], line: 0.01, lineK: 0.35, rough: 0.7 }),
    heliCamo: camo({ colors: [0x7a8362, 0x5a644b, 0x786c55, 0x48503f], scale: 0.45, kind: 1, panel: [1, 0.7], line: 0.011, lineK: 0.3, rough: 0.7, seed: 5 }),
    heliNavy: camo({ colors: [0x929ca3, 0xb0b8bd, 0x838e96], scale: 0.3, kind: 3, panel: [1.9, 1.3], line: 0.01, lineK: 0.2, rough: 0.6 }),
    a10: camo({ colors: [0x858f8a, 0xa2aaa7, 0x747f78], scale: 0.25, kind: 3, panel: [2.4, 1.5], line: 0.012, lineK: 0.22, rough: 0.65 }),
    // mare
    ship: camo({ colors: [0x93a0a8], kind: 0, panel: [12, 4], line: 0.05, lineK: 0.12, rough: 0.6, wear: 0.1 }),
    shipUp: camo({ colors: [0xa4b0b6], kind: 0, panel: [7, 3.4], line: 0.05, lineK: 0.12, rough: 0.6, wear: 0.08 }),
    deck: camo({ colors: [0x626d73], kind: 0, panel: [9, 6], line: 0.07, lineK: 0.2, rough: 0.9, wear: 0.16 }),
    flight: camo({ colors: [0x525a5f], kind: 0, panel: [14, 10], line: 0.1, lineK: 0.22, rough: 0.92, wear: 0.2 }),
    cargoShip: camo({ colors: [0x5f7280], kind: 0, panel: [8, 3], line: 0.06, lineK: 0.2, rough: 0.6, wear: 0.16 }),
    subHull: camo({ colors: [0x3d464d, 0x4a545b], scale: 0.09, kind: 1, panel: [6, 2.4], line: 0.05, lineK: 0.25, rough: 0.5, metal: 0.15, wear: 0.16 }),
    boot: std(0x2a2422, 0.7, 0), red: std(0x8c3b2e, 0.7, 0),
    // dettagli
    gun: std(0x3c4143, 0.5, 0.55), metal: std(0x83898b, 0.38, 0.8), dark: std(0x23272a, 0.75, 0.2), black: std(0x131517, 0.8, 0.05), rubber: std(0x2b2c2c, 0.92, 0),
    track: std(0x4a4640, 0.85, 0.35), hub: std(0x5c6249, 0.75, 0.1), hole: std(0x090a0b, 1, 0),
    glass: std(0x33464f, 0.24, 0.6), canopy: std(0x64777c, 0.2, 0.9), lens: std(0x5b2e1c, 0.1, 0.6),
    burner: std(0x5a5450, 0.42, 0.85), radome: std(0x787f82, 0.6, 0), radomeL: std(0xaeb4b5, 0.6, 0), whiteP: std(0xd6d9d6, 0.65, 0), missile: std(0xc9cdca, 0.55, 0.05), missileG: std(0x79806a, 0.65, 0.05), yellow: std(0xc9a13a, 0.7, 0), orange: std(0xb9642c, 0.7, 0),
    mark: std(0xd7dad8, 0.85, 0), markY: std(0xc4a64a, 0.85, 0), blade: std(0x35393a, 0.6, 0.2),
    // soldati
    cloth: camo({ colors: [0x7d8160, 0x5c6447, 0x857350, 0x464a37], scale: 7, kind: 1, rough: 0.95, wear: 0.1 }),
    clothD: camo({ colors: [0x5a6058, 0x474d47, 0x6a6a5a, 0x363b38], scale: 7, kind: 1, rough: 0.95, wear: 0.1 }),
    clothN: camo({ colors: [0x7f8a80, 0x5f6d68, 0x8b8b74, 0x47534f], scale: 9, kind: 2, rough: 0.95, wear: 0.1 }),
    vest: camo({ colors: [0x656a4b, 0x596041], scale: 5, kind: 1, rough: 0.95 }), vestD: camo({ colors: [0x40453f, 0x383d38], scale: 5, kind: 1, rough: 0.95 }),
    helmet: camo({ colors: [0x747957, 0x596044, 0x7d6d4c], scale: 6, kind: 1, rough: 0.85 }), helmetD: std(0x4a4f49, 0.8, 0),
    skin: std(0xb98a68, 0.7, 0), cB: std(0x3f6482, 0.7, 0.1), cR: std(0x8c4234, 0.7, 0.1), cG: std(0x4f7257, 0.7, 0.1), cO: std(0xb07a3c, 0.7, 0.1), cW: std(0xb9bdb9, 0.7, 0.1), raft: std(0x565d60, 0.6, 0), chuteA: std(0x9a9c84, 0.9, 0), chuteB: std(0x7f836a, 0.9, 0), boots: std(0x4b3f2f, 0.85, 0), glove: std(0x4a4a3c, 0.9, 0), wood: std(0x7a6040, 0.85, 0),
  };
  for (const m of Object.values(M)) m.side = THREE.DoubleSide;
  return M;
}
