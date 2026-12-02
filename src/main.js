import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import * as cloud from './cloud.js';
import * as gg from './google.js';
import FIREBASE_CONFIG from './firebase-config.js';

const $ = (id) => document.getElementById(id);
/* ---------- Si algo falla, que se vea (y se pueda enviar una foto) en vez de que los botones dejen de responder ---------- */
const APP_VERSION = (document.querySelector('meta[name="app-version"]') || {}).content || 'dev';
const ERRS = [];
function reportErr(msg){ msg = String(msg || 'Error').slice(0, 220); if (/ResizeObserver|Script error\.?$/.test(msg)) return;
  ERRS.push(new Date().toLocaleTimeString('es') + ' · ' + msg); if (ERRS.length > 6) ERRS.shift();
  let bar = document.getElementById('errbar'); if (!bar) { bar = document.createElement('button'); bar.id = 'errbar'; bar.type = 'button'; bar.addEventListener('click', () => location.reload()); document.body.appendChild(bar); }
  bar.textContent = 'Algo falló en la app. Toca aquí para recargar. (' + msg.slice(0, 90) + ')'; bar.hidden = false; renderDiag(); }
addEventListener('error', (e) => reportErr((e.message || 'Error') + (e.filename ? ' @' + String(e.filename).split('/').pop().split('?')[0] + ':' + e.lineno : '')));
addEventListener('unhandledrejection', (e) => { const r = e.reason; reportErr('Promesa: ' + ((r && (r.code || r.message)) || r)); });
/* iPhone con la app en la pantalla de inicio: en algunas versiones de iOS la ventana de la app termina antes del
   borde inferior (el sistema reserva esa franja). Si pasa, no hace falta el margen de la zona segura de abajo. */
function fitStandalone(){
  const sa = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches; let short = false;
  if (sa && window.screen) { const portrait = matchMedia('(orientation: portrait)').matches, H = portrait ? Math.max(screen.height, screen.width) : Math.min(screen.height, screen.width); const gap = H - innerHeight; short = gap > 8 && gap < 140; }
  document.documentElement.classList.toggle('short-view', short); }
fitStandalone(); addEventListener('resize', fitStandalone); addEventListener('orientationchange', () => setTimeout(fitStandalone, 350));
const small = matchMedia('(max-width: 700px)').matches;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = { get(k, d){ try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch(e){ return d; } }, set(k, v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} } };

/* ================= Estructura: áreas y proyectos (vienen de tu base de datos privada) ================= */
const FRUITS = { manzano: ['#b3141c', 'manzana roja'], limonero: ['#f1c117', 'limón'], olivo: ['#7f9b2c', 'aceituna'] };
const SPECIES_NAME = { manzano: 'Manzano', limonero: 'Limonero', olivo: 'Olivo' };
const DEFAULT_AREAS = [
  { id: 'trabajo', name: 'Trabajo', color: '#e5484d', projects: [{ id: 'p-general', name: 'General', species: 'manzano' }] },
  { id: 'personal', name: 'Personal', color: '#f5b82e', projects: [{ id: 'p-aprender', name: 'Aprender', species: 'limonero' }] }
];
let DATA = [], allProjects = [];
const SPECIES = {
  manzano:  { trunkH: 1.6, trunkR: .19, depth: 4, main: 4, spread: .72, upward: .28, lenDecay: .72, radDecay: .62, perTip: 7, leaf: .74, cluster: .52, tint: '#6a9440', fruits: 22, fruitR: .115, fruitStretch: .92 },
  limonero: { trunkH: 1.05,trunkR: .14, depth: 4, main: 5, spread: .85, upward: .34, lenDecay: .74, radDecay: .6,  perTip: 8, leaf: .6,  cluster: .48, tint: '#3f6e2b', fruits: 20, fruitR: .1,  fruitStretch: 1.25 },
  olivo:    { trunkH: 1.3, trunkR: .22, depth: 4, main: 3, spread: .92, upward: .14, lenDecay: .76, radDecay: .6,  perTip: 8, leaf: .48, cluster: .6,  tint: '#93a273', fruits: 28, fruitR: .065, fruitStretch: 1.3 }
};

/* ================= Utilidades ================= */
function rng32(a){ return function(){ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
function hash(x,y){ const s=Math.sin(x*127.1+y*311.7)*43758.5453; return s-Math.floor(s); }
function vnoise(x,y){ const xi=Math.floor(x), yi=Math.floor(y), xf=x-xi, yf=y-yi; const u=xf*xf*(3-2*xf), v=yf*yf*(3-2*yf);
  const a=hash(xi,yi), b=hash(xi+1,yi), c=hash(xi,yi+1), d=hash(xi+1,yi+1); return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v; }
function fbm(x,y){ let s=0,a=.5,f=1; for(let i=0;i<5;i++){ s+=a*vnoise(x*f,y*f); f*=2.03; a*=.5; } return s; }
const smooth = (e0,e1,x)=>{ const t=Math.min(1,Math.max(0,(x-e0)/(e1-e0))); return t*t*(3-2*t); };
const UP = new THREE.Vector3(0,1,0);

/* ================= Panal: geometría hexagonal ================= */
const S = 2.75, SQ3 = Math.sqrt(3);
const DIRS = [[1,0],[1,-1],[0,-1],[-1,0],[-1,1],[0,1]];
const NB = [[1,0,0,1],[0,1,1,2],[-1,1,2,3],[-1,0,3,4],[0,-1,4,5],[1,-1,5,0]];
const toWorld = (q, r) => ({ x: S*SQ3*(q + r/2), z: S*1.5*r });
function corner(cx, cz, s, i){ const a = Math.PI/180*(60*i - 30); return [cx + s*Math.cos(a), cz + s*Math.sin(a)]; }
function spiral(k){ const out=[[0,0]]; for(let n=1;n<=k;n++){ let q=DIRS[4][0]*n, r=DIRS[4][1]*n; for(let i=0;i<6;i++) for(let j=0;j<n;j++){ out.push([q,r]); q+=DIRS[i][0]; r+=DIRS[i][1]; } } return out; }
const kFor = (n) => { let k = 0; while (3*k*k + 3*k + 1 < n) k++; return k; };
function boundary(cells, s, y){ const set = new Set(cells.map(c => c.q+','+c.r)); const out = [];
  for (const c of cells) for (const [dq, dr, i0, i1] of NB) { if (set.has((c.q+dq)+','+(c.r+dr))) continue;
    const a = corner(c.x, c.z, s, i0), b = corner(c.x, c.z, s, i1); out.push(a[0], y, a[1], b[0], y, b[1]); } return out; }

/* Solo existen celdas con árbol: cada proyecto crece en espiral desde su centro.
   Los proyectos de un área encajan como panales vecinos; si uno se llena, todos los del área se agrandan. */
let cellsAll = [], forestR = 40;
function layout(){
  let cursor = 0; const GAP = 22;
  for (const a of DATA) {
    const K = kFor(Math.max(1, ...a.projects.map(p => p.trees.length)));
    const A = [2*K+1, -K], B = [K, K+1]; const SUP = spiral(3).map(([i, j]) => [i*A[0] + j*B[0], i*A[1] + j*B[1]]); const LOC = spiral(K);
    a.cells = [];
    a.projects.forEach((p, pi) => { p.cells = []; const [sq, sr] = SUP[pi];
      p.trees.forEach((t, idx) => { const [lq, lr] = LOC[idx]; const q = sq + lq, r = sr + lr, w = toWorld(q, r); const c = { q, r, x: w.x, z: w.z, project: p, tree: t }; t.cell = c; p.cells.push(c); a.cells.push(c); }); });
    if (!a.cells.length) continue;
    let mn = Infinity, mx = -Infinity; a.cells.forEach(c => { mn = Math.min(mn, c.x); mx = Math.max(mx, c.x); });
    const dx = cursor - mn; a.cells.forEach(c => { c.x += dx; }); cursor += (mx - mn) + S*SQ3 + GAP;
  }
  cellsAll = DATA.flatMap(a => a.cells);
  const off = -(cursor - GAP - S*SQ3)/2; let zn = Infinity, zx = -Infinity;
  cellsAll.forEach(c => { c.x += off; zn = Math.min(zn, c.z); zx = Math.max(zx, c.z); });
  const zm = (zn + zx)/2; cellsAll.forEach(c => { c.z -= zm; });
  forestR = 20; cellsAll.forEach(c => { forestR = Math.max(forestR, Math.hypot(c.x/1.3, c.z) + 14); });
  DATA.forEach(a => { const v = { x: 0, z: 0 }; a.cells.forEach(c => { v.x += c.x; v.z += c.z; }); const n = Math.max(1, a.cells.length); a.center = { x: v.x/n, z: v.z/n };
    a.projects.forEach(p => { p.center = p.cells[0] ? { x: p.cells[0].x, z: p.cells[0].z } : null; }); });
  buildCellHash();
}
/* Búsqueda rápida de celdas cercanas */
let cellHash = new Map(); const HB = 10; const HK = (x, z) => Math.floor(x/HB) + ',' + Math.floor(z/HB);
function buildCellHash(){ cellHash = new Map(); cellsAll.forEach(c => { for (let i=-3;i<=3;i++) for (let j=-3;j<=3;j++){ const k = HK(c.x + i*HB, c.z + j*HB); if (!cellHash.has(k)) cellHash.set(k, []); cellHash.get(k).push(c); } }); }
function distForest(x, z, far){ const list = far ? cellsAll : cellHash.get(HK(x, z)); if (!list || !list.length) return 999; let d = Infinity; for (const c of list) { const dd = (c.x - x)**2 + (c.z - z)**2; if (dd < d) d = dd; } return Math.sqrt(d); }
const insideCells = (x, z) => distForest(x, z) < S*1.02;

/* ================= Renderer y escena ================= */
const canvas = $('scene'), loadingEl = $('loading');
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); }
catch (e) { loadingEl.textContent = 'Tu navegador no pudo iniciar los gráficos 3D (WebGL).'; throw e; }
renderer.setPixelRatio(Math.min(devicePixelRatio, small ? 1.3 : 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .95;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, .3, 4000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = .07; controls.maxPolarAngle = 1.38; controls.minDistance = 6; controls.maxDistance = 220;
controls.target.set(0, 1, 0); camera.position.set(0, small ? 120 : 92, small ? 95 : 72);

const sky = new Sky(); sky.scale.setScalar(4500); scene.add(sky);
const sun = new THREE.DirectionalLight(0xffeccc, 3.3); sun.castShadow = true;
sun.shadow.mapSize.set(small ? 1024 : 4096, small ? 1024 : 4096);
Object.assign(sun.shadow.camera, { left: -90, right: 90, top: 70, bottom: -70, near: 10, far: 360 });
sun.shadow.bias = -.0004; sun.shadow.normalBias = .05; scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xcfe0f5, 0x4a5426, .45); scene.add(hemi);
const rim = new THREE.DirectionalLight(0x7f9cff, 0); rim.position.set(-80, -40, -60); scene.add(rim);

const world = new THREE.Group(); scene.add(world);       // panal + árboles (en el espacio, flota y cae)
const fx = new THREE.Group(); world.add(fx);             // celdas, rocas, contornos (se reconstruyen)
const surround = new THREE.Group(); scene.add(surround); // suelo y paisaje del escenario
const spaceFx = new THREE.Group(); scene.add(spaceFx);   // estrellas, planeta, estelas

/* ================= Viento ================= */
const uTime = { value: 0 };
function keepNormalFacing(sh){ sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize( vNormal );'); }
function addSway(mat, amp){ mat.onBeforeCompile = (sh) => { sh.uniforms.uTime = uTime;
  sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
    vec3 wo = vec3(modelMatrix[3][0], modelMatrix[3][1], modelMatrix[3][2]); float hg = max(position.y - 1.0, 0.0);
    float s = sin(uTime*1.05 + wo.x*.31 + wo.z*.17) + .35*sin(uTime*2.6 + position.x*1.7 + position.z*1.3);
    transformed.x += s * ${amp.toFixed(4)} * hg; transformed.z += cos(uTime*.85 + wo.z*.23) * ${(amp*.6).toFixed(4)} * hg;`);
  if (mat.userData.facing) keepNormalFacing(sh); }; }

/* ================= Texturas ================= */
function canvasTex(w, h, draw){ const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy(); return t; }
const lazy = (fn) => { let v; return () => v || (v = fn()); };
const leafTex = canvasTex(256, 256, (g, s) => { const r = rng32(7);
  for (let i=0;i<10;i++){ const ang=r()*Math.PI*2, rad=r()*62; const cx=s/2+Math.cos(ang)*rad, cy=s/2+Math.sin(ang)*rad; const L=64+r()*44, W=L*.4;
    g.save(); g.translate(cx,cy); g.rotate(ang+Math.PI/2+(r()-.5)*.9); const l=34+r()*16;
    const gr=g.createLinearGradient(-W,0,W,0); gr.addColorStop(0,`hsl(${92+r()*18},40%,${l-10}%)`); gr.addColorStop(.5,`hsl(${88+r()*16},46%,${l+8}%)`); gr.addColorStop(1,`hsl(96,40%,${l-12}%)`);
    g.fillStyle=gr; g.beginPath(); g.moveTo(0,-L/2); g.bezierCurveTo(W,-L/4,W*.9,L/4,0,L/2); g.bezierCurveTo(-W*.9,L/4,-W,-L/4,0,-L/2); g.fill();
    g.strokeStyle='rgba(235,245,200,.35)'; g.lineWidth=1.6; g.beginPath(); g.moveTo(0,-L/2); g.lineTo(0,L/2); g.stroke(); g.restore(); } });
const barkTex = canvasTex(256, 512, (g, w, h) => { const r=rng32(3); g.fillStyle='#5b4433'; g.fillRect(0,0,w,h);
  for (let i=0;i<900;i++){ const x=r()*w, y=r()*h, len=20+r()*90, l=18+r()*26; g.strokeStyle=`hsla(${22+r()*10},${18+r()*14}%,${l}%,.55)`; g.lineWidth=1+r()*4;
    g.beginPath(); g.moveTo(x,y); g.bezierCurveTo(x+(r()-.5)*8,y+len*.3,x+(r()-.5)*8,y+len*.6,x+(r()-.5)*6,y+len); g.stroke(); } });
barkTex.wrapS = barkTex.wrapT = THREE.RepeatWrapping; barkTex.repeat.set(2, 2);
const noiseTex = (seed, lo, hi) => { const t = canvasTex(512, 512, (g, w, h) => { const r=rng32(seed); const img=g.createImageData(w,h);
  for (let i=0;i<w*h;i++){ const v=lo+r()*(hi-lo); img.data[i*4]=v; img.data[i*4+1]=v; img.data[i*4+2]=v*.96; img.data[i*4+3]=255; } g.putImageData(img,0,0); });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
const grassTex = lazy(() => { const t = noiseTex(9, 200, 255); t.repeat.set(180, 180); return t; });
const soilTex = canvasTex(1024, 1024, (g, w, h) => { const r = rng32(21); g.fillStyle = '#5e4030'; g.fillRect(0, 0, w, h);
  const rows = 14, rh = h/rows;
  for (let i=0;i<rows;i++){ const y0 = i*rh; const gr = g.createLinearGradient(0, y0, 0, y0 + rh);
    gr.addColorStop(0, '#3e2a1d'); gr.addColorStop(.35, '#7a5a41'); gr.addColorStop(.55, '#8a6a4d'); gr.addColorStop(.8, '#55392a'); gr.addColorStop(1, '#3a271b');
    g.fillStyle = gr; g.beginPath(); g.moveTo(0, y0); for (let x=0;x<=w;x+=16) g.lineTo(x, y0 + Math.sin(x*.02 + i)*3); g.lineTo(w, y0+rh); g.lineTo(0, y0+rh); g.closePath(); g.fill(); }
  for (let i=0;i<9000;i++){ const x=r()*w, y=r()*h, s=1+r()*4.5, l=18+r()*30; g.fillStyle=`hsla(${20+r()*14},${25+r()*20}%,${l}%,${.35+r()*.5})`; g.beginPath(); g.ellipse(x, y, s, s*(.6+r()*.5), r()*3, 0, Math.PI*2); g.fill(); }
  for (let i=0;i<260;i++){ const x=r()*w, y=r()*h, a=r()*Math.PI, l=8+r()*16; g.strokeStyle=`hsla(${40+r()*12},45%,${55+r()*20}%,.55)`; g.lineWidth=1+r(); g.beginPath(); g.moveTo(x,y); g.lineTo(x+Math.cos(a)*l, y+Math.sin(a)*l); g.stroke(); }
  for (let i=0;i<70;i++){ const x=r()*w, y=Math.floor(r()*rows)*rh + rh*.45; g.fillStyle=`hsl(${95+r()*20},45%,${32+r()*12}%)`; for (let k=0;k<3;k++){ g.beginPath(); g.ellipse(x+(k-1)*3, y-2, 1.6, 4, (k-1)*.6, 0, Math.PI*2); g.fill(); } } });
soilTex.wrapS = soilTex.wrapT = THREE.RepeatWrapping; soilTex.repeat.set(.17, .17);
const sandTex = lazy(() => { const t = canvasTex(512, 512, (g, w, h) => { const r = rng32(41); g.fillStyle = '#e8cfa2'; g.fillRect(0, 0, w, h);
  for (let y=0;y<h;y+=7){ g.strokeStyle = `rgba(150,105,60,${.10 + r()*.12})`; g.lineWidth = 2 + r()*2; g.beginPath(); for (let x=0;x<=w;x+=8) g.lineTo(x, y + Math.sin(x*.035 + y*.3)*3.5); g.stroke(); }
  for (let i=0;i<14000;i++){ g.fillStyle = `rgba(${120+r()*120},${90+r()*80},${50+r()*50},.35)`; g.fillRect(r()*w, r()*h, 1.4, 1.4); } });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(90, 90); return t; });
const asphaltTex = lazy(() => { const t = canvasTex(1024, 1024, (g, w, h) => { const r = rng32(55); g.fillStyle = '#7d7f7c'; g.fillRect(0, 0, w, h);
  for (let i=0;i<40000;i++){ const l = 30 + r()*40; g.fillStyle = `hsla(90,4%,${l}%,.5)`; g.fillRect(r()*w, r()*h, 2, 2); }
  for (let i=0;i<26;i++){ let x = r()*w, y = r()*h; g.strokeStyle = 'rgba(30,30,28,.75)'; g.lineWidth = 1.5 + r()*2; g.beginPath(); g.moveTo(x, y);
    for (let k=0;k<14;k++){ x += (r()-.5)*70; y += (r()-.5)*70; g.lineTo(x, y); } g.stroke();
    g.strokeStyle = 'rgba(92,120,50,.55)'; g.lineWidth = 4; g.stroke(); }
  for (let i=0;i<30;i++){ g.fillStyle = `rgba(${70+r()*30},${95+r()*30},${40+r()*20},.35)`; g.beginPath(); g.ellipse(r()*w, r()*h, 20+r()*60, 12+r()*40, r()*3, 0, Math.PI*2); g.fill(); } });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(24, 24); return t; });
/* Fachadas: atlas de 4×4 ventanas (oscuras, rotas, tapiadas, con plantas) */
const facadeTex = lazy(() => { const t = canvasTex(512, 512, (g, w) => { const r = rng32(61), c = w/4; g.fillStyle = '#a19c92'; g.fillRect(0, 0, w, w);
  for (let i=0;i<9000;i++){ g.fillStyle = `rgba(${60+r()*80},${60+r()*70},${55+r()*60},.18)`; g.fillRect(r()*w, r()*w, 2, 2); }
  for (let i=0;i<4;i++) for (let j=0;j<4;j++){ const x = i*c + c*.2, y = j*c + c*.22, ww = c*.6, hh = c*.56, kind = r();
    g.fillStyle = '#2b3235'; g.fillRect(x, y, ww, hh);
    if (kind < .25) { g.fillStyle = 'rgba(160,175,180,.55)'; g.beginPath(); g.moveTo(x, y); g.lineTo(x+ww*.6, y); g.lineTo(x+ww*.3, y+hh*.5); g.lineTo(x, y+hh*.7); g.fill(); }
    else if (kind < .42) { g.fillStyle = '#6e5238'; for (let k=0;k<3;k++) g.fillRect(x - 3, y + hh*(.15 + k*.3), ww + 6, hh*.18); }
    else if (kind < .6) { g.fillStyle = '#4f7a34'; for (let k=0;k<10;k++){ g.beginPath(); g.arc(x + r()*ww, y + hh - r()*hh*.5, 4 + r()*6, 0, Math.PI*2); g.fill(); } }
    g.fillStyle = 'rgba(40,34,28,.35)'; g.fillRect(x, y + hh, ww, 4 + r()*20); } });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; });

/* ================= Celdas y rocas flotantes ================= */
const tileShape = new THREE.Shape(); for (let i=0;i<6;i++){ const [x, y] = corner(0, 0, S*.93, i); i ? tileShape.lineTo(x, y) : tileShape.moveTo(x, y); } tileShape.closePath();
const tileGeo = new THREE.ExtrudeGeometry(tileShape, { depth: .22, bevelEnabled: true, bevelThickness: .08, bevelSize: .1, bevelSegments: 3, curveSegments: 1 });
tileGeo.rotateX(-Math.PI/2); tileGeo.userData.keep = true;
const soilTop = new THREE.MeshStandardMaterial({ map: soilTex, roughness: .97, envMapIntensity: .45 });
const soilSide = new THREE.MeshStandardMaterial({ color: 0x3f2b1e, roughness: 1, envMapIntensity: .3 });
const TILE_TOP = .3;
const rockGeo = (() => { const g = new THREE.CylinderGeometry(S*.99, .35, 1, 6, 6, false); g.translate(0, -.5, 0); const p = g.attributes.position, col = new Float32Array(p.count*3), c = new THREE.Color();
  for (let i=0;i<p.count;i++){ const x = p.getX(i), y = p.getY(i), z = p.getZ(i); const k = y < -.02 ? 1 + (hash(Math.round(x*9), Math.round(y*37 + z*5)) - .5)*.5*(-y) : 1;
    p.setX(i, x*k); p.setZ(i, z*k); c.set(y > -.12 ? '#5a3f2a' : '#4b4a52').offsetHSL(0, 0, (hash(x*3, y*11) - .5)*.08); col.set([c.r, c.g, c.b], i*3); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); g.userData.keep = true; return g; })();
const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .95, flatShading: true });
let rockMesh = null;

/* ================= Árboles ================= */
const barkMat = new THREE.MeshStandardMaterial({ map: barkTex, color: 0xb8a898, roughness: .95, envMapIntensity: .5 }); addSway(barkMat, .012);
const deadMat = new THREE.MeshStandardMaterial({ map: barkTex, color: 0x9c9384, roughness: 1, envMapIntensity: .4 });
const leafMat = new THREE.MeshStandardMaterial({ map: leafTex, vertexColors: true, alphaTest: .45, side: THREE.DoubleSide, roughness: .72, envMapIntensity: .7 }); leafMat.userData.facing = true; addSway(leafMat, .012);
const leafDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: leafTex, alphaTest: .45 });
const fruitMats = {}; function fruitMat(hex){ if (!fruitMats[hex]) { const m = new THREE.MeshPhysicalMaterial({ color: hex, roughness: .34, clearcoat: .55, clearcoatRoughness: .28, envMapIntensity: .9 }); addSway(m, .012); fruitMats[hex] = m; } return fruitMats[hex]; }
function buildTree(sp, fruitHex, seed, dead){
  const r = rng32(seed); const bark = [], leaves = [], fruits = [], tips = [];
  function branch(start, dir, len, rad, depth){ const end = start.clone().addScaledVector(dir, len);
    const g = new THREE.CylinderGeometry(rad*sp.radDecay*1.05, rad, len, depth < 2 ? 9 : 5, 1, true); g.translate(0, len/2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir)); g.translate(start.x, start.y, start.z); bark.push(g);
    if (depth >= sp.depth) { tips.push(end); return; } if (depth >= sp.depth - 2 && r() < .55) tips.push(end.clone());
    const n = depth === 0 ? sp.main : 2 + (r() < .45 ? 1 : 0); const ref = Math.abs(dir.y) > .9 ? new THREE.Vector3(1,0,0) : UP;
    for (let i=0;i<n;i++){ if (dead && depth > 1 && r() < .35) continue; const perp = new THREE.Vector3().crossVectors(dir, ref).normalize().applyAxisAngle(dir, (i/n)*Math.PI*2 + r()*1.1);
      const nd = dir.clone().applyAxisAngle(perp, sp.spread*(.7 + r()*.5)*(dead ? 1.3 : 1)); nd.y += dead ? sp.upward*.3 : sp.upward; nd.normalize(); branch(end, nd, len*sp.lenDecay*(.85 + r()*.3), rad*sp.radDecay, depth+1); } }
  branch(new THREE.Vector3(), new THREE.Vector3((r()-.5)*(dead ? .4 : .16), 1, (r()-.5)*(dead ? .4 : .16)).normalize(), sp.trunkH, sp.trunkR, 0);
  const flare = new THREE.CylinderGeometry(sp.trunkR*.95, sp.trunkR*1.7, .45, 10, 1, true); flare.translate(0,.2,0); bark.push(flare);
  const group = new THREE.Group(); const pick = [];
  const barkMesh = new THREE.Mesh(mergeGeometries(bark), dead ? deadMat : barkMat); barkMesh.castShadow = barkMesh.receiveShadow = true; group.add(barkMesh); pick.push(barkMesh);
  if (!dead) {
    const center = new THREE.Vector3(); tips.forEach(t => center.add(t)); center.divideScalar(tips.length); center.y -= .4;
    const tint = new THREE.Color(sp.tint), tmp = new THREE.Color(), p = new THREE.Vector3(), nrm = new THREE.Vector3();
    for (const tip of tips) for (let k=0;k<sp.perTip;k++){ const s = sp.leaf*(.7 + r()*.6); const g = new THREE.PlaneGeometry(s, s);
      g.rotateX(r()*Math.PI); g.rotateY(r()*Math.PI*2); g.rotateZ(r()*Math.PI); g.translate(tip.x + (r()-.5)*sp.cluster*2, tip.y + (r()-.5)*sp.cluster*1.6, tip.z + (r()-.5)*sp.cluster*2);
      const pa = g.attributes.position, na = g.attributes.normal, cols = new Float32Array(pa.count*3); tmp.copy(tint).offsetHSL((r()-.5)*.04, (r()-.5)*.1, (r()-.5)*.08);
      for (let v=0; v<pa.count; v++){ p.fromBufferAttribute(pa, v); nrm.subVectors(p, center).normalize().lerp(UP, .25).normalize(); na.setXYZ(v, nrm.x, nrm.y, nrm.z);
        const shade = .55 + .45*THREE.MathUtils.clamp((p.y - center.y + 1.6)/3.2, 0, 1); cols[v*3]=tmp.r*shade*1.6; cols[v*3+1]=tmp.g*shade*1.6; cols[v*3+2]=tmp.b*shade*1.6; }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3)); leaves.push(g); }
    const fruitBase = new THREE.SphereGeometry(sp.fruitR, 14, 10); fruitBase.scale(1, sp.fruitStretch, 1);
    for (let i=0;i<sp.fruits;i++){ const tip = tips[Math.floor(r()*tips.length)]; const out = tip.clone().sub(center).normalize(); const g = fruitBase.clone(); g.rotateZ((r()-.5)*.6);
      g.translate(tip.x + out.x*sp.cluster*.75 + (r()-.5)*.3, tip.y + out.y*sp.cluster*.5 - .18 - r()*.15, tip.z + out.z*sp.cluster*.75 + (r()-.5)*.3); fruits.push(g); }
    const leafMesh = new THREE.Mesh(mergeGeometries(leaves), leafMat); leafMesh.castShadow = leafMesh.receiveShadow = true; leafMesh.customDepthMaterial = leafDepth;
    const fruitMesh = new THREE.Mesh(mergeGeometries(fruits), fruitMat(fruitHex)); fruitMesh.castShadow = true; group.add(leafMesh, fruitMesh); pick.push(leafMesh);
  }
  let top = 0; tips.forEach(t => { if (t.y > top) top = t.y; });
  bark.concat(leaves, fruits).forEach(g => g.dispose());
  return { group, pick, top: top + .5 };
}
const trees = [], treeById = new Map();
const tagsEl = $('tags');
const seedOf = (id) => { let h = 2166136261; for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
/* rec: { id, pid, task, at (ms), dead, young (0–1 del objetivo), hours } */
/* Árboles de la misma tarea (mismo proyecto y nombre) nacen juntos y se unen por raíces */
const normTask = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
/* Cada proyecto tiene su lista de tareas. Una tarea puede «complementar» a otra (after): sus árboles se unen por raíces.
   Grupo de raíces = la tarea raíz de la cadena; los árboles antiguos sin tarea se agrupan por nombre. */
function taskOfRec(r){ const p = allProjects.find(x => x.id === r.pid); if (!p) return null; return (r.tid && p.tasks.find(t => t.id === r.tid)) || p.tasks.find(t => normTask(t.name) === normTask(r.task)) || null; }
function chainRoot(p, t){ let cur = t; const seen = new Set(); while (cur && cur.after && !seen.has(cur.id)) { seen.add(cur.id); const nx = p.tasks.find(x => x.id === cur.after); if (!nx) break; cur = nx; } return cur; }
const gkeyOf = (r) => { const p = allProjects.find(x => x.id === r.pid), t = p && taskOfRec(r); return t ? r.pid + '|T:' + chainRoot(p, t).id : r.pid + '|' + normTask(r.task); };
function addTreeMesh(rec, project){
  const t = { id: rec.id, area: project.area, project, task: rec.task, at: rec.at || Date.now(), dead: !!rec.dead, young: rec.young ?? 1, hours: rec.hours ?? 0, demo: !!rec.demo, gkey: gkeyOf(rec), note: rec.note || '', mood: rec.mood || '' };
  const built = buildTree(SPECIES[project.species] || SPECIES.manzano, project.fruit, seedOf(rec.id), t.dead);
  t.key = project.species + (t.dead ? 'd' : ''); t.base = t.dead ? .7 : .45 + .55*t.young; built.pick.forEach(m => m.userData.tree = t);
  Object.assign(t, { group: built.group, pick: built.pick, top: built.top });
  t.tag = Object.assign(document.createElement('span'), { className: 'tag', textContent: rec.task, hidden: true }); tagsEl.appendChild(t.tag);
  trees.push(t); treeById.set(t.id, t); world.add(built.group); return t;
}
function disposeTree(t){ world.remove(t.group); t.group.traverse(n => { if (n.geometry) n.geometry.dispose(); }); t.tag.remove(); treeById.delete(t.id); const i = trees.indexOf(t); if (i >= 0) trees.splice(i, 1); }
/* Ajusta los árboles 3D a la lista de registros: añade, quita o rehace los que cambiaron de especie */
function syncTrees(recs){
  const want = new Map(); recs.forEach(r => { const p = allProjects.find(x => x.id === r.pid); if (p) want.set(r.id, { r, p }); });
  for (const t of [...trees]) { const w = want.get(t.id); if (!w || w.p.species + (w.r.dead ? 'd' : '') !== t.key) disposeTree(t); }
  for (const { r, p } of want.values()) { const t = treeById.get(r.id) || addTreeMesh(r, p); Object.assign(t, { area: p.area, project: p, task: r.task, gkey: gkeyOf(r), note: r.note || '', mood: r.mood || '' }); t.tag.textContent = r.task; }
  /* Orden en el panal: los árboles de una misma tarea quedan seguidos (celdas vecinas) */
  DATA.forEach(a => a.projects.forEach(p => { const list = trees.filter(t => t.project === p).sort((x, y) => x.at - y.at || (x.id < y.id ? -1 : 1)); const first = new Map();
    list.forEach(t => { if (!first.has(t.gkey)) first.set(t.gkey, t.at); });
    p.trees = list.sort((x, y) => (first.get(x.gkey) - first.get(y.gkey)) || (x.gkey < y.gkey ? -1 : x.gkey > y.gkey ? 1 : 0) || x.at - y.at || (x.id < y.id ? -1 : 1)); }));
  trees.forEach(t => { t.group.visible = inScope(t); });
}

/* ================= Contornos del panal (3 niveles) ================= */
const lineMats = []; let vw = 1, vh = 1;
function lines(positions, color, width){ const g = new LineSegmentsGeometry(); g.setPositions(positions);
  const mat = new LineMaterial({ linewidth: width, transparent: true, opacity: 1, depthWrite: false }); mat.color = new THREE.Color(color); mat.resolution.set(vw, vh); lineMats.push(mat);
  const l = new LineSegments2(g, mat); l.computeLineDistances(); l.renderOrder = 2; l.userData.own = true; fx.add(l); return mat; }
function clearGroup(g){ for (const o of [...g.children]) { g.remove(o); o.traverse(n => {
  if (n.isSprite && n.material) { if (n.material.map) n.material.map.dispose(); n.material.dispose(); return; }
  if (n.geometry && !n.geometry.userData.keep) n.geometry.dispose(); if (n.isInstancedMesh) n.dispose(); if (n.userData.own && n.material) [].concat(n.material).forEach(m => m.dispose()); }); } }

/* Reconstruye celdas (una por árbol), rocas y contornos según la disposición actual */
function rebuildForest(){
  clearGroup(fx); lineMats.length = 0; layout();
  const n = cellsAll.length, m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(1,1,1);
  const tiles = new THREE.InstancedMesh(tileGeo, [soilTop, soilSide], n); tiles.receiveShadow = tiles.castShadow = true;
  rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, n); rockMesh.castShadow = true; rockMesh.visible = theme === 'espacio';
  cellsAll.forEach((c, i) => { const h = hash(c.q + 7.1, c.r - 3.3);
    q.setFromAxisAngle(UP, Math.floor(h*6)*Math.PI/3); p.set(c.x, 0, c.z); s.set(1, 1, 1); m.compose(p, q, s); tiles.setMatrixAt(i, m);
    p.set(c.x, -.06, c.z); s.set(1, 1.6 + hash(c.r, c.q)*4.5 + (1 - Math.min(1, Math.hypot(c.x, c.z)/forestR))*4, 1); m.compose(p, q, s); rockMesh.setMatrixAt(i, m);
    const t = c.tree, sc = t.base*(.74 + hash(c.x, c.z)*.14); t.group.scale.setScalar(sc); t.group.rotation.y = hash(c.z, c.x)*Math.PI*2;
    t.group.position.set(c.x, TILE_TOP - .02, c.z); t.topLocal = new THREE.Vector3(c.x, TILE_TOP + t.top*sc, c.z); });
  fx.add(tiles, rockMesh);
  /* Raíces entre árboles seguidos de la misma tarea */
  noteSprites.length = 0;
  /* Raíces luminosas: brillan con el color del contorno de su área y laten suavemente */
  DATA.forEach(a => { a.rootMats = null; const paths = [], rooted = new Set();
    const glows = [];
    a.projects.forEach(p => { for (let i = 1; i < p.trees.length; i++) { const A = p.trees[i - 1], B = p.trees[i];
      if (A.gkey === B.gkey && A.cell && B.cell) { const rb = rootsBetween(A, B, seedOf(A.id + B.id)); paths.push(...rb.roots); glows.push(rb.glow); rooted.add(A); rooted.add(B); } } });
    rooted.forEach(t => paths.push(...baseRoots(t.cell, seedOf(t.id + 'r'))));
    if (!paths.length) return;
    const core = paths.map(q => taperTube(q.pts, q.r0, q.r1, q.seed, q.segs, q.radial, q.rf));
    const cm = new THREE.Mesh(mergeGeometries(core), new THREE.MeshStandardMaterial({ map: barkTex, color: 0xcdb497, roughness: .95, envMapIntensity: .45, side: THREE.DoubleSide })); cm.castShadow = cm.receiveShadow = true; cm.userData.own = true; fx.add(cm);
    const col = new THREE.Color(a.color), line = glows.map((g, i) => taperTube(g, 0, 0, i, 48, 6, () => .022)), halo = glows.map((g, i) => taperTube(g, 0, 0, i, 48, 8, () => .075));
    const lineMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .95, fog: false });
    const haloMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .25, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
    const lm = new THREE.Mesh(mergeGeometries(line), lineMat); lm.renderOrder = 4; lm.userData.own = true;
    const hm = new THREE.Mesh(mergeGeometries(halo), haloMat); hm.renderOrder = 5; hm.userData.own = true;
    fx.add(lm, hm); core.concat(line, halo).forEach(g => g.dispose()); a.rootMats = [lineMat, haloMat]; a.rootPhase = hash(a.color.length, a.name.length)*6; });
  /* Notas clavadas junto al árbol: la carita se ve, el texto no */
  cellsAll.forEach(c => { const t = c.tree; if (!t || t.demo || !(t.note || t.mood)) { if (t) t.noteSpr = null; return; }
    const r = rng32(seedOf(t.id + 'n')), sc = t.group.scale.x, y = TILE_TOP + (.62 + r()*.2)*sc*1.25;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: noteTexture(t.mood, !!t.note), transparent: true, depthWrite: false, rotation: (r() - .5)*.3 }));
    spr.scale.set(.46, .5, 1); spr.position.set(c.x, y, c.z + .24); spr.userData.noteOf = t; spr.renderOrder = 3; t.noteSpr = spr; t.noteBase = { x: c.x, y, z: c.z, rr: .17*sc/.8 + .1 }; noteSprites.push(spr); fx.add(spr); });
  DATA.forEach(a => { a.projMats = []; a.cellMat = a.areaMat = null; if (!a.cells.length) return;
    const cellPos = []; a.cells.forEach(c => { for (let i=0;i<6;i++){ const p0 = corner(c.x, c.z, S*.93, i), p1 = corner(c.x, c.z, S*.93, (i+1)%6); cellPos.push(p0[0], TILE_TOP + .04, p0[1], p1[0], TILE_TOP + .04, p1[1]); } });
    a.cellMat = lines(cellPos, a.color, 1.6);
    a.projMats = a.projects.filter(p => p.cells.length).map(p => lines(boundary(p.cells, S, .3), a.color, 3.4));
    a.areaMat = lines(boundary(a.cells, S, .36), a.color, 6); a.areaMat.fog = false; });
  refreshLabelCounts();
}
/* ---------- Raíces naturales: tubos que se afinan, recorridos irregulares, pegados a la tierra ---------- */
/* Tubo con grosor variable (grueso en el tronco, fino en la punta) y algo aplanado, como una raíz superficial */
function taperTube(pts, r0, r1, seed, segs = 30, radial = 7, rf){
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal'), frames = curve.computeFrenetFrames(segs, false), rnd = rng32(seed), len = curve.getLength();
  const pos = [], nor = [], uv = [], idx = [], P = new THREE.Vector3(), N = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) { const t = i/segs; curve.getPointAt(t, P); const rad = Math.max(.006, (rf ? rf(t) : r0 + (r1 - r0)*Math.pow(t, .7))*(1 + (rf ? 0 : (rnd() - .5)*.22))); const n = frames.normals[i], bn = frames.binormals[i];
    for (let j = 0; j <= radial; j++) { const ang = j/radial*Math.PI*2, cs = Math.cos(ang), sn = Math.sin(ang);
      N.set(cs*n.x + sn*bn.x, cs*n.y + sn*bn.y, cs*n.z + sn*bn.z).normalize();
      pos.push(P.x + N.x*rad, P.y + N.y*rad*.7, P.z + N.z*rad); nor.push(N.x, N.y, N.z); uv.push(j/radial*1.5, t*len*1.2); } }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) { const a = i*(radial + 1) + j, b = a + radial + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g; }
/* Altura de la superficie: encima de una celda (tierra) o en la hierba entre celdas */
const rootY = (x, z) => insideCells(x, z) ? TILE_TOP + .015 : groundH(x, z) + .02;
/* Raíz que sale del tronco (x0,z0) y avanza en dirección (ux,uz) una distancia len, serpenteando y pegada al suelo */
function rootPath(x0, z0, ux, uz, len, wob, seed, sink, endUp){ const r = rng32(seed), nx = -uz, nz = ux, pts = [], n = 9, ph = r()*6, ph2 = r()*6;
  for (let i = 0; i <= n; i++) { const t = i/n, s = len*t, side = Math.sin(t*Math.PI*1.3 + ph)*wob + Math.sin(t*Math.PI*3.1 + ph2)*wob*.35;
    const x = x0 + ux*s + nx*side, z = z0 + uz*s + nz*side; let y = rootY(x, z);
    if (i === 0) y = TILE_TOP + .14; else if (i === 1) y = Math.max(y, TILE_TOP + .06);
    if (sink && i >= n - 2) y -= (i - (n - 3))*.05;   /* la punta se hunde en la tierra */
    if (endUp) { if (i === n) y = TILE_TOP + .14; else if (i === n - 1) y = Math.max(y, TILE_TOP + .06); }
    pts.push(new THREE.Vector3(x, y, z)); }
  return pts; }
/* Raíces que unen dos árboles de la misma tarea: cada uno lanza raíces hacia el otro y se entrelazan en medio */
function rootsBetween(A, B, seed){ const r = rng32(seed), out = [], a = A.cell, b = B.cell, dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1, ux = dx/L, uz = dz/L;
  /* Raíz principal: de tronco a tronco, gruesa en los extremos y fina en medio */
  const main = rootPath(a.x + ux*.06, a.z + uz*.06, ux, uz, L - .12, .22, seed, false, true), rf = (t) => .11 - .075*Math.sin(Math.PI*t);
  out.push({ pts: main, rf, seed, segs: 40, radial: 7 });
  /* Secundarias desde cada árbol hacia el otro, que se hunden antes de llegar */
  [[a, ux, uz, 0], [b, -ux, -uz, 1]].forEach(([c, vx, vz, k]) => { const off = (k ? -1 : 1)*(.08 + r()*.05), ang = (r() - .5)*.3, cx = vx*Math.cos(ang) - vz*Math.sin(ang), cz = vx*Math.sin(ang) + vz*Math.cos(ang);
    out.push({ pts: rootPath(c.x - cz*off, c.z + cx*off, cx, cz, L*(.42 + r()*.12), .18, seed + 17 + k*31, true), r0: .075, r1: .01, seed: seed + 5 + k, segs: 26, radial: 6 }); });
  /* Línea de luz sobre la raíz principal (un poco por encima de su superficie) */
  const n = main.length - 1, glow = main.map((p, i) => new THREE.Vector3(p.x, p.y + rf(i/n)*.72 + .012, p.z));
  return { roots: out, glow }; }
/* Raíces cortas alrededor de la base que se hunden en la tierra */
function baseRoots(c, seed){ const r = rng32(seed), out = [], n = 5 + Math.floor(r()*2);
  for (let i = 0; i < n; i++) { const ang = (i/n)*Math.PI*2 + r()*.6, len = .55 + r()*.6;
    out.push({ pts: rootPath(c.x + Math.cos(ang)*.06, c.z + Math.sin(ang)*.06, Math.cos(ang), Math.sin(ang), len, .1, seed + i*13, true), r0: .085 + r()*.03, r1: .01, seed: seed + i, segs: 16, radial: 6 }); }
  return out; }
const noteSprites = [];
function noteTexture(mood, hasText){ const cv = document.createElement('canvas'); cv.width = 256; cv.height = 280; const g = cv.getContext('2d');
  g.fillStyle = 'rgba(0,0,0,.25)'; g.beginPath(); g.roundRect(18, 26, 226, 246, 18); g.fill();
  g.fillStyle = '#E7FBEF'; g.beginPath(); g.roundRect(10, 16, 226, 246, 18); g.fill();
  g.fillStyle = '#BDEFD0'; g.beginPath(); g.moveTo(236, 212); g.lineTo(236, 244); g.quadraticCurveTo(236, 262, 218, 262); g.lineTo(186, 262); g.closePath(); g.fill();
  g.fillStyle = '#16A34A'; g.beginPath(); g.arc(123, 26, 12, 0, Math.PI*2); g.fill();
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '104px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; g.fillText(mood || '📝', 123, 112);
  if (hasText) { g.strokeStyle = 'rgba(30,60,40,.28)'; g.lineCap = 'round'; [[178, 190], [204, 160], [230, 120]].forEach(([yy, w]) => { g.lineWidth = 9; g.beginPath(); g.moveTo(42, yy); g.lineTo(42 + w, yy); g.stroke(); }); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t; }
function setAreaColor(a, hex){ a.color = hex; [a.cellMat, a.areaMat, ...a.projMats].forEach(m => m && m.color.set(hex)); if (a.rootMats) { a.rootMats[0].color.set(hex); a.rootMats[1].color.set(hex); }
  a.labelEls.forEach(el => el.style.setProperty('--c', hex)); renderAreaChips(); saveStructure(); }

/* ================= Etiquetas de proyecto y área ================= */
function makeLabels(){ tagsEl.querySelectorAll('.plabel,.alabel').forEach(el => el.remove());
  DATA.forEach(a => { a.labelEls = [];
    a.projects.forEach(p => { const el = document.createElement('div'); el.className = 'plabel'; el.style.setProperty('--c', a.color); el.hidden = true;
      el.append(Object.assign(document.createElement('b'), { textContent: p.name }), Object.assign(document.createElement('span'), { textContent: '' })); p.labelEl = el; a.labelEls.push(el); tagsEl.appendChild(el); });
    const el = document.createElement('div'); el.className = 'alabel'; el.style.setProperty('--c', a.color); el.hidden = true;
    el.append(Object.assign(document.createElement('b'), { textContent: a.name }), Object.assign(document.createElement('span'), { textContent: '' })); a.labelEl = el; a.labelEls.push(el); tagsEl.appendChild(el); }); }
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function refreshLabelCounts(){ DATA.forEach(a => { a.projects.forEach(p => { p.labelEl.lastChild.textContent = plural(p.trees.length, 'árbol', 'árboles'); });
  a.labelEl.lastChild.textContent = `${plural(a.cells.length, 'árbol', 'árboles')} · ${plural(a.projects.length, 'proyecto', 'proyectos')}`; }); }

/* ================= Escenarios ================= */
const THEMES = {
  pradera:  { elev: 34, azim: 305, sun: 0xffeccc, sunI: 3.3, sky: [4.5, 1.1, .004], hemi: [0xcfe0f5, 0x4a5426, .45], fog: [0xc2cdc9, 140, 560], exp: .95 },
  desierto: { elev: 50, azim: 250, sun: 0xfff1d8, sunI: 3.6, sky: [9, 2.4, .006], hemi: [0xf6e6c8, 0xa47b4c, .6], fog: [0xe8d2ab, 150, 620], exp: .84 },
  ciudad:   { elev: 24, azim: 320, sun: 0xffd9a8, sunI: 2.6, sky: [14, .7, .01], hemi: [0xb9c2c6, 0x3b3d36, .6], fog: [0xa7aca8, 80, 430], exp: 1.0 },
  espacio:  { elev: 38, azim: 300, sun: 0xffffff, sunI: 3.8, sky: null, hemi: [0x7484c4, 0x1d1626, .55], fog: null, exp: 1.0 }
};
let theme = THEMES[store.get('bp-theme', 'pradera')] ? store.get('bp-theme', 'pradera') : 'pradera';
const envCache = {};
function envFor(name){ const P = THEMES[name]; if (!P.sky) return null; if (envCache[name]) return envCache[name];
  const pm = new THREE.PMREMGenerator(renderer), es = new THREE.Scene(), s2 = new Sky(); s2.scale.setScalar(4500); setSky(s2, P); es.add(s2);
  envCache[name] = pm.fromScene(es, .02).texture; pm.dispose(); return envCache[name]; }
function sunVec(P){ return new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - P.elev), THREE.MathUtils.degToRad(P.azim)); }
function setSky(s, P){ const u = s.material.uniforms; [u.turbidity.value, u.rayleigh.value, u.mieCoefficient.value] = P.sky; u.mieDirectionalG.value = .86; u.sunPosition.value.copy(sunVec(P)); }
/* Dunas: crestas afiladas (barjanes) que serpentean, más grandes a lo lejos */
function duneH(x, z){ const w = fbm(x*.006 + 4, z*.006)*9, c1 = Math.pow(1 - Math.abs(Math.sin(x*.026 + z*.011 + w)), 2.2), c2 = Math.pow(1 - Math.abs(Math.sin(x*.011 - z*.019 + w*.7)), 2);
  return c1*(9 + fbm(x*.01, z*.01)*12) + c2*(14 + fbm(x*.007 + 5, z*.007)*16) + fbm(x*.02 + 1, z*.02)*4; }
function groundH(x, z){ const r = Math.hypot(x/1.3, z);
  if (theme === 'ciudad') return -.14;
  if (theme === 'desierto') return (fbm(x*.03+2, z*.03)-.5)*.3 - .14 + duneH(x, z)*smooth(forestR + 6, forestR + 70, r);
  return (fbm(x*.03+11,z*.03+5)-.5)*.25 - .14 + smooth(forestR + 55, forestR + 160, r)*fbm(x*.011+3,z*.011+7)*34; }
function groundMesh(seg, colorAt, mat){ const SIZE = 1000, geo = new THREE.PlaneGeometry(SIZE, SIZE, seg, seg); geo.rotateX(-Math.PI/2);
  const pos = geo.attributes.position, col = new Float32Array(pos.count*3), c = new THREE.Color();
  for (let i=0;i<pos.count;i++){ const x = pos.getX(i), z = pos.getZ(i); pos.setY(i, groundH(x, z)); colorAt(x, z, c); col[i*3]=c.r; col[i*3+1]=c.g; col[i*3+2]=c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.computeVertexNormals(); mat.vertexColors = true;
  const g = new THREE.Mesh(geo, mat); g.receiveShadow = true; g.userData.own = true; surround.add(g); }
function bounds(){ let a = -40, b = 40, c = -30, d = 30; if (cellsAll.length) { a = c = Infinity; b = d = -Infinity; cellsAll.forEach(k => { a = Math.min(a, k.x); b = Math.max(b, k.x); c = Math.min(c, k.z); d = Math.max(d, k.z); }); } return [a, b, c, d]; }
/* Hierba en instancias; keep(x,z) da la probabilidad de que crezca en ese punto */
const bladeGeo = lazy(() => { const blade = new THREE.PlaneGeometry(.09, 1, 1, 4); blade.translate(0, .5, 0);
  const bp = blade.attributes.position, bc = new Float32Array(bp.count*3), base = new THREE.Color('#2b4317'), tipC = new THREE.Color('#a3b85a'), c = new THREE.Color();
  for (let i=0;i<bp.count;i++){ const y = bp.getY(i); bp.setX(i, bp.getX(i)*(1 - y*.92)); bp.setZ(i, y*y*.12); c.lerpColors(base, tipC, Math.pow(y, .8)); bc[i*3]=c.r; bc[i*3+1]=c.g; bc[i*3+2]=c.b; }
  blade.setAttribute('color', new THREE.BufferAttribute(bc, 3)); const bn = blade.attributes.normal; for (let i=0;i<bn.count;i++) bn.setXYZ(i, 0, 1, 0); blade.userData.keep = true; return blade; });
const bladeMat = lazy(() => { const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .85, envMapIntensity: .5 });
  mat.onBeforeCompile = (sh) => { sh.uniforms.uTime = uTime; sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
    vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]); float k = position.y * position.y;
    float wv = sin(uTime*1.7 + ip.x*.23 + ip.z*.17)*.5 + sin(uTime*3.2 + ip.x*.9 + ip.z*.4)*.15; transformed.x += k * wv * .32; transformed.z += k * wv * .12;`); keepNormalFacing(sh); }; return mat; });
function grass(count, pad, keep){ const mesh = new THREE.InstancedMesh(bladeGeo(), bladeMat(), count); mesh.receiveShadow = true;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), pp = new THREE.Vector3(), col = new THREE.Color();
  const [x0, x1, z0, z1] = bounds(); const gr = rng32(77); let placed = 0, guard = 0;
  while (placed < count && guard++ < count*10) { const x = x0 - pad + gr()*(x1 - x0 + pad*2), z = z0 - pad*.9 + gr()*(z1 - z0 + pad*1.8); if (insideCells(x, z)) continue; if (keep && gr() > keep(x, z)) continue;
    e.set((gr()-.5)*.35, gr()*Math.PI*2, (gr()-.5)*.35); q.setFromEuler(e); s.set(1 + gr()*.6, .22 + gr()*.38, 1); pp.set(x, groundH(x, z) - .02, z);
    m.compose(pp, q, s); mesh.setMatrixAt(placed, m); col.setHSL(.22 + gr()*.05, .45 + gr()*.2, .42 + gr()*.18); mesh.setColorAt(placed, col); placed++; }
  mesh.count = placed; surround.add(mesh); }
/* Instancias genéricas: items = [{x,y,z,sx,sy,sz,ry,rx,rz,c}] */
function instances(geo, mat, items, shadow){ geo.userData.own = true; mat.envMapIntensity = theme === 'ciudad' ? .12 : .4; const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, items.length)); mesh.count = items.length; mesh.userData.own = true;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  items.forEach((it, i) => { e.set(it.rx || 0, it.ry || 0, it.rz || 0); q.setFromEuler(e); s.set(it.sx, it.sy ?? it.sx, it.sz ?? it.sx); p.set(it.x, it.y, it.z); m.compose(p, q, s); mesh.setMatrixAt(i, m); if (it.c) mesh.setColorAt(i, c.set(it.c)); });
  mesh.castShadow = !!shadow; mesh.receiveShadow = true; surround.add(mesh); return mesh; }
const bushGeo = () => mergeGeometries([new THREE.IcosahedronGeometry(1, 2).translate(0, 1.4, 0), new THREE.CylinderGeometry(.12, .18, 1.2, 6).translate(0, .3, 0)].map(g => g.toNonIndexed()));
function ring(rr, n, rMin, rMax, fn){ const out = []; for (let i=0;i<n;i++){ const a = rr()*Math.PI*2, d = rMin + rr()*(rMax - rMin); const x = Math.cos(a)*d*1.2, z = Math.sin(a)*d; const it = fn(x, z, rr); if (it) out.push(it); } return out; }
function ribbed(g, ribs, dark){ const p = g.attributes.position, col = new Float32Array(p.count*3), c = new THREE.Color();
  for (let i=0;i<p.count;i++){ const k = .5 + .5*Math.cos(Math.atan2(p.getZ(i), p.getX(i))*ribs); c.set(dark).multiplyScalar(.75 + .45*k); col.set([c.r, c.g, c.b], i*3); } g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g; }

let surroundSig = '';
const layoutSig = () => theme + '|' + cellsAll.map(c => c.q + ',' + c.r + ',' + Math.round(c.x)).join(';');
function buildSurround(){
  surroundSig = layoutSig(); clearGroup(surround); const R0 = forestR;
  if (theme === 'espacio') return;
  if (theme === 'pradera') {
    const gA = new THREE.Color('#3f5a22'), gB = new THREE.Color('#71803a'), far = new THREE.Color('#566b3a');
    groundMesh(small ? 180 : 260, (x, z, c) => { c.lerpColors(gA, gB, fbm(x*.06, z*.06)); c.lerp(far, smooth(70, 220, Math.hypot(x, z))*.6); }, new THREE.MeshStandardMaterial({ map: grassTex(), roughness: 1, envMapIntensity: .5 }));
    grass(small ? 14000 : 90000, 30);
    instances(bushGeo(), new THREE.MeshStandardMaterial({ color: 0x2f4a26, roughness: 1, envMapIntensity: .4 }), ring(rng32(11), 800, R0 + 175, R0 + 345, (x, z, r) => { const k = 4 + r()*6;
      return { x, y: groundH(x, z) - .5, z, sx: k*(.8+r()*.4), sy: k*(1.1+r()*.6), sz: k*(.8+r()*.4), ry: r()*6.28, c: new THREE.Color().setHSL(.26 + r()*.06, .35 + r()*.15, .18 + r()*.1) }; }));
  }
  if (theme === 'desierto') {
    const sA = new THREE.Color('#d9b077'), sB = new THREE.Color('#e9c995'), sC = new THREE.Color('#c98f58');
    groundMesh(small ? 220 : 340, (x, z, c) => { c.lerpColors(sA, sB, fbm(x*.02, z*.02)); c.lerp(sC, smooth(.55, .85, fbm(x*.006+9, z*.006))*.5); c.lerp(sB, smooth(6, 26, groundH(x, z))*.5); }, new THREE.MeshStandardMaterial({ map: sandTex(), roughness: 1, envMapIntensity: .55 }));
    const rr = rng32(91), far = (x, z, m) => distForest(x, z) > m;
    instances(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ roughness: .95, flatShading: true }), ring(rr, 420, R0*.5, 380, (x, z, r) => { if (!far(x, z, 5)) return null; const k = .3 + r()*r()*3.2;
      return { x, y: groundH(x, z) + k*.15, z, sx: k*(1 + r()*.6), sy: k*.55, sz: k, ry: r()*6.28, rx: (r()-.5)*.4, c: new THREE.Color().setHSL(.05 + r()*.04, .38 + r()*.15, .38 + r()*.14) }; }), true);
    const mesa = new THREE.CylinderGeometry(1, 1.25, 1, 9, 6); { const p = mesa.attributes.position, col = new Float32Array(p.count*3), c = new THREE.Color();
      for (let i=0;i<p.count;i++){ const y = p.getY(i), k = 1 + (hash(i % 10, Math.round(y*6))-.5)*.22; if (Math.abs(y) < .49) { p.setX(i, p.getX(i)*k); p.setZ(i, p.getZ(i)*k); }
        c.setHSL(.045 + Math.sin(y*22)*.01, .5, .42 + Math.sin(y*31)*.06); col.set([c.r, c.g, c.b], i*3); } mesa.setAttribute('color', new THREE.BufferAttribute(col, 3)); mesa.translate(0, .5, 0); mesa.computeVertexNormals(); }
    instances(mesa, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }), ring(rr, 34, 360, 560, (x, z, r) => { const w = 22 + r()*55; return { x, y: groundH(x, z) - 2, z, sx: w, sy: 18 + r()*55, sz: w*(.6 + r()*.6), ry: r()*6.28 }; }));
  }
  if (theme === 'ciudad') {
    const aG = new THREE.Color('#8a8c88'), aD = new THREE.Color('#5d605c'), mossG = new THREE.Color('#4f6a2e');
    groundMesh(small ? 140 : 200, (x, z, c) => { c.lerpColors(aG, aD, fbm(x*.04, z*.04)); c.lerp(mossG, (1 - smooth(4, 46, distForest(x, z, true)))*.85); }, new THREE.MeshStandardMaterial({ map: asphaltTex(), roughness: .96, envMapIntensity: .4 }));
    grass(small ? 14000 : 80000, 60, (x, z) => .12 + (1 - smooth(2, 26, distForest(x, z)))*.88);
    const rr = rng32(73), BLOCK = 34, LOT = 22, boxes = [], ivy = [], cars = [], rubble = [];
    const C0 = new THREE.Color('#ffffff'), C1 = new THREE.Color(), mossC = new THREE.Color('#5d7f35'), slabs = [], beams = [], moss = [];
    const mossCol = () => new THREE.Color().setHSL(.18 + rr()*.1, .45, .08 + rr()*.06);
    function addBox(x, z, w, dp, h, g){ const geo = new THREE.BoxGeometry(w, h, dp); const uv = geo.attributes.uv, pos = geo.attributes.position; const dims = [[dp, h], [dp, h], [0, 0], [0, 0], [w, h], [w, h]];
      for (let f=0; f<6; f++) for (let k=0;k<4;k++){ const vi = f*4 + k; const [a, b] = dims[f]; uv.setXY(vi, a ? uv.getX(vi)*a/16 : .01, b ? uv.getY(vi)*h/14 : .01); }
      const col = new Float32Array(pos.count*3);
      for (let k=0;k<pos.count;k++){ const yy = (pos.getY(k) + h/2)/h; const c = C0.clone().multiply(C1).multiplyScalar(.75 + .25*yy).lerp(mossC, Math.min(1, g*1.2)*(1 - yy)*.95); col.set([c.r, c.g, c.b], k*3); }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.translate(x, h/2 - .14, z); boxes.push(geo); }
    for (let bx=-9; bx<=9; bx++) for (let bz=-8; bz<=8; bz++){
      const cx = bx*BLOCK + 17, cz = bz*BLOCK + 9; const d = distForest(cx, cz, true) - LOT*.7;
      if (d < 4) continue;                                   // el bosque ya se comió esta manzana
      const g = 1 - smooth(6, 140, d);                       // cuánto lo ha invadido la vegetación
      const n = rr() < .55 ? 1 : 2;
      for (let i=0;i<n;i++) for (let j=0;j<n;j++){
        const w = LOT/n*(.72 + rr()*.22), dp = LOT/n*(.72 + rr()*.22), x = cx - LOT/2 + LOT/n*(i + .5), z = cz - LOT/2 + LOT/n*(j + .5);
        let h = 7 + rr()*rr()*58 + smooth(120, 260, d)*14; C1.setHSL(.08 + rr()*.06, .06 + rr()*.08, .55 + rr()*.3);
        const state = rr() < .2 + g*.35 ? 'pile' : rr() < .35 + g*.5 ? 'ruin' : 'stand';
        if (state === 'pile') {                              // edificio derrumbado: montaña de escombros con musgo
          for (let k=0;k<22;k++){ const s = .8 + rr()*rr()*3.2; rubble.push({ x: x + (rr()-.5)*w*1.1, y: s*.2, z: z + (rr()-.5)*dp*1.1, sx: s*(1 + rr()*.6), sy: s*(.45 + rr()*.4), sz: s, ry: rr()*6, rx: rr(), c: new THREE.Color().setHSL(.07, .06, .22 + rr()*.14) }); }
          addBox(x + (rr()-.5)*w*.3, z + (rr()-.5)*dp*.3, w*(.25 + rr()*.2), .7, 3 + rr()*7, g);
          for (let k=0;k<Math.round(4 + g*8);k++) moss.push({ x: x + (rr()-.5)*w, y: rr()*1.2, z: z + (rr()-.5)*dp, sx: 1 + rr()*2.4, sy: .15 + rr()*.2, sz: 1 + rr()*2.4, ry: rr()*6, c: mossCol() });
          for (let k=0;k<3;k++) beams.push({ x: x + (rr()-.5)*w*.7, y: 1.5, z: z + (rr()-.5)*dp*.7, sx: .22, sy: 3 + rr()*4, sz: .22, rx: (rr()-.5)*1.4, rz: (rr()-.5)*1.4, c: '#5a3a26' });
          continue; }
        if (state === 'stand') { addBox(x, z, w, dp, h*(1 - g*.3), g); }
        else {                                               // ruina: fachada partida en columnas de distinta altura, con huecos
          h *= .45 + rr()*.4; const segs = 3 + Math.floor(rr()*2), alongX = w >= dp, L2 = (alongX ? w : dp)/segs;
          for (let k=0;k<segs;k++){ if (k && rr() < .22) continue; const sh = h*(.25 + rr()*.75), off = -((alongX ? w : dp)/2) + L2*(k + .5);
            const sx2 = alongX ? x + off : x, sz2 = alongX ? z : z + off; addBox(sx2, sz2, alongX ? L2*.98 : w, alongX ? dp : L2*.98, sh, g);
            if (rr() < .6) beams.push({ x: sx2 + (rr()-.5)*2, y: sh + 1, z: sz2 + (rr()-.5)*2, sx: .2, sy: 1.5 + rr()*3, sz: .2, rx: (rr()-.5)*.8, rz: (rr()-.5)*.8, c: '#5a3a26' });
            if (rr() < .5) moss.push({ x: sx2, y: sh - .1, z: sz2, sx: 1.4 + rr()*2, sy: .12 + rr()*.15, sz: 1.4 + rr()*2, ry: rr()*6, c: mossCol() }); }
          for (let k=0;k<2;k++) slabs.push({ x: x + (rr()-.5)*w*.9, y: 1.4 + rr()*2, z: z + (rr()-.5)*dp*.9, sx: 4 + rr()*5, sy: .35, sz: 3 + rr()*4, ry: rr()*6, rx: (rr()-.5)*1.1, rz: (rr()-.5)*1.1, c: new THREE.Color().setHSL(.08, .04, .5 + rr()*.15) });
          for (let k=0;k<12;k++) rubble.push({ x: x + (rr()-.5)*w*1.5, y: 0, z: z + (rr()-.5)*dp*1.5, sx: .5 + rr()*2.2, sy: .4 + rr(), sz: .6 + rr()*1.8, ry: rr()*6, rx: rr(), c: new THREE.Color().setHSL(.07, .06, .22 + rr()*.14) }); }
        const hh = state === 'stand' ? h*(1 - g*.3) : h*.7;
        const ni = Math.round((.3 + g)*12*rr()); for (let k=0;k<ni;k++){ const side = Math.floor(rr()*4), along = (rr()-.5)*.85, ih = hh*(.3 + rr()*.7), iw = .8 + rr()*2.8;
          const px = side < 2 ? x + (side ? 1 : -1)*(w/2 + .12) : x + along*w, pz = side < 2 ? z + along*dp : z + (side === 2 ? 1 : -1)*(dp/2 + .12);
          ivy.push({ x: px, y: ih/2 - .1, z: pz, sx: side < 2 ? .25 : iw, sy: ih, sz: side < 2 ? iw : .25, c: new THREE.Color().setHSL(.26 + rr()*.05, .55, .09 + rr()*.06) }); }
      }
      const nm = Math.round((.2 + g)*10*rr()); for (let k=0;k<nm;k++){ const onX = rr() < .5, t = (rr()-.5)*BLOCK; moss.push({ x: onX ? cx + t : cx + BLOCK/2 + (rr()-.5)*8, y: -.1, z: onX ? cz + BLOCK/2 + (rr()-.5)*8 : cz + t, sx: .8 + rr()*2.2, sy: .12 + rr()*.2, sz: .8 + rr()*2.2, ry: rr()*6, c: mossCol() }); }
      if (rr() < .45) { const onX = rr() < .5, t = (rr()-.5)*BLOCK*.8; cars.push({ x: onX ? cx + t : cx + BLOCK/2 + (rr()-.5)*5, y: .55, z: onX ? cz + BLOCK/2 + (rr()-.5)*5 : cz + t, sx: 1, ry: (onX ? 0 : Math.PI/2) + (rr()-.5)*.5, rz: (rr()-.5)*.08, c: new THREE.Color().setHSL(rr() < .5 ? .03 + rr()*.05 : .55 + rr()*.1, .2 + rr()*.15, .22 + rr()*.12) }); }
    }
    if (boxes.length) { const bm = new THREE.Mesh(mergeGeometries(boxes), new THREE.MeshStandardMaterial({ map: facadeTex(), vertexColors: true, roughness: .94, envMapIntensity: .45 })); bm.castShadow = bm.receiveShadow = true; bm.userData.own = true; surround.add(bm); boxes.forEach(g => g.dispose()); }
    const veg = new THREE.MeshStandardMaterial({ roughness: .95, flatShading: true, envMapIntensity: .4 });
    instances(new THREE.SphereGeometry(1, 9, 4, 0, Math.PI*2, 0, Math.PI/2), veg, moss, false); instances(new THREE.BoxGeometry(1, 1, 1), veg, ivy, true);
    instances(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 1 }), slabs, true);
    instances(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: .8, metalness: .4 }), beams, true);
    instances(mergeGeometries([new THREE.BoxGeometry(4.2, .9, 1.9), new THREE.BoxGeometry(2.3, .7, 1.7).translate(-.2, .8, 0)]), new THREE.MeshStandardMaterial({ roughness: .8, metalness: .2 }), cars, true);
    instances(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }), rubble, true);
  }
}

/* ---------- Espacio: estrellas, planeta, estelas de caída y rocas ---------- */
let streaks, streakData, debris, debrisData;
{ const N = 6000, pos = new Float32Array(N*3), col = new Float32Array(N*3), r = rng32(5), v = new THREE.Vector3(), c = new THREE.Color();
  for (let i=0;i<N;i++){ v.randomDirection().multiplyScalar(2600); pos.set([v.x, v.y, v.z], i*3); c.setHSL(.58 + r()*.12, .4*r(), .45 + r()*r()*.55); col.set([c.r, c.g, c.b], i*3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  spaceFx.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 1.7, sizeAttenuation: false, vertexColors: true, fog: false })));
  const glow = (hex, a) => canvasTex(256, 256, (gg, w) => { const gr = gg.createRadialGradient(w/2, w/2, 0, w/2, w/2, w/2); gr.addColorStop(0, hex); gr.addColorStop(1, 'rgba(0,0,0,0)'); gg.globalAlpha = a; gg.fillStyle = gr; gg.fillRect(0, 0, w, w); });
  [[-1300, 500, -1900, 1500, 'rgba(140,80,190,1)', .55], [1500, -300, -1500, 1200, 'rgba(60,110,200,1)', .45]].forEach(([x, y, z, s, hex, a]) => { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow(hex, a), blending: THREE.AdditiveBlending, depthWrite: false, fog: false })); sp.position.set(x, y, z); sp.scale.setScalar(s); spaceFx.add(sp); });
  const planetTex = canvasTex(1024, 512, (gg, w, h) => { const rr = rng32(17); for (let y=0;y<h;y++){ const t = y/h, b = Math.sin(t*28 + Math.sin(t*9)*2)*.5 + .5; gg.fillStyle = `hsl(${20 + b*18},${45 + b*20}%,${30 + b*26 + rr()*3}%)`; gg.fillRect(0, y, w, 1); }
    gg.fillStyle = 'rgba(180,90,60,.6)'; gg.beginPath(); gg.ellipse(w*.62, h*.62, 60, 26, 0, 0, Math.PI*2); gg.fill(); });
  const planet = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), new THREE.MeshStandardMaterial({ map: planetTex, roughness: 1, fog: false })); planet.scale.setScalar(420); planet.position.set(-1100, -520, -1500); planet.rotation.z = .35; spaceFx.add(planet);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow('rgba(255,170,120,1)', .5), blending: THREE.AdditiveBlending, depthWrite: false, fog: false })); halo.position.copy(planet.position); halo.scale.setScalar(1150); spaceFx.add(halo);
  const ND = 60; debrisData = Array.from({ length: ND }, () => { const a = r()*Math.PI*2, d = 30 + r()*80; return { x: Math.cos(a)*d*1.3, y: (r()-.5)*120, z: Math.sin(a)*d, s: .3 + r()*r()*2.6, sp: 2 + r()*7, rx: r()*6, ry: r()*6, vr: (r()-.5)*1.4 }; });
  debris = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0x5b5662, roughness: .95, flatShading: true }), ND); debris.frustumCulled = false; spaceFx.add(debris);
}
const dm = new THREE.Matrix4(), dq = new THREE.Quaternion(), de = new THREE.Euler(), dv = new THREE.Vector3(), ds = new THREE.Vector3();
function animateSpace(dt, t){
  const c = controls.target, sp = reduceMotion ? 0 : 1;
  world.position.y = Math.sin(t*.45)*.8*sp; world.rotation.x = Math.sin(t*.21)*.035*sp; world.rotation.z = Math.cos(t*.17)*.035*sp;
  debrisData.forEach((d, i) => { d.y += d.sp*dt*sp; if (d.y > 70) d.y = -70; d.rx += d.vr*dt*sp; d.ry += d.vr*.7*dt*sp; de.set(d.rx, d.ry, 0); dq.setFromEuler(de); dv.set(d.x, d.y, d.z); ds.setScalar(d.s); dm.compose(dv, dq, ds); debris.setMatrixAt(i, dm); });
  debris.instanceMatrix.needsUpdate = true;
}

function applyTheme(name, skipSurround){
  theme = name; store.set('bp-theme', name); const P = THEMES[name], space = name === 'espacio';
  sky.visible = !space; if (!space) setSky(sky, P); scene.background = space ? new THREE.Color(0x020309) : null;
  scene.environment = envFor(name); scene.fog = P.fog ? new THREE.Fog(P.fog[0], P.fog[1], P.fog[2]) : null;
  sun.color.set(P.sun); sun.intensity = P.sunI; sun.position.copy(sunVec(P)).multiplyScalar(160);
  hemi.color.set(P.hemi[0]); hemi.groundColor.set(P.hemi[1]); hemi.intensity = P.hemi[2]; rim.intensity = space ? 1.6 : 0;
  renderer.toneMappingExposure = P.exp; spaceFx.visible = space; if (rockMesh) rockMesh.visible = space;
  controls.maxPolarAngle = space ? 2.5 : 1.38; world.position.set(0, 0, 0); world.rotation.set(0, 0, 0);
  if (!skipSurround) { if (!$('v-bosque').hidden) buildSurround(); else forestDirty = true; }
  document.querySelectorAll('#themeSeg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.themeId === name ? 'true' : 'false'));
}
document.querySelectorAll('#themeSeg button').forEach(b => b.addEventListener('click', () => { if (b.dataset.themeId !== theme) { applyTheme(b.dataset.themeId); savePrefs(); } }));

/* ================= HUD del bosque ================= */
const state = { area: null, project: null, names: true };
const nf = (d) => new Intl.NumberFormat('es-ES', { maximumFractionDigits: d });
const fmtDate = (ms) => new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(ms));
function chip(content, pressed, onClick){ const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.append(...content); b.setAttribute('aria-pressed', pressed ? 'true' : 'false'); b.addEventListener('click', onClick); return b; }
const swatch = (hex) => { const i = document.createElement('i'); i.style.background = hex; return i; };
function renderAreaChips(){
  $('areaChips').replaceChildren(chip(['Todo'], !state.area, () => setFilter(null, null)), ...DATA.map(a => chip([swatch(a.color), a.name], state.area === a, () => setFilter(a, null))));
  $('projWrap').hidden = !state.area;
  if (state.area) $('projChips').replaceChildren(chip(['Todos'], !state.project, () => setFilter(state.area, null)), ...state.area.projects.map(p => chip([p.name], state.project === p, () => setFilter(state.area, p))));
}
const inScope = (t) => (!state.area || t.area === state.area) && (!state.project || t.project === state.project);
function updateStats(){
  const scoped = currentRecs().map(r => { const p = allProjects.find(x => x.id === r.pid); return p && { area: p.area, project: p, dead: !!r.dead, young: r.young ?? 1, hours: r.hours || 0 }; }).filter(Boolean).filter(inScope), alive = scoped.filter(t => !t.dead), dead = scoped.length - alive.length;
  const n = scoped.length, m2 = n*25, ha = m2/10000, pitch = m2/7140, hrs = scoped.reduce((s, t) => s + t.hours, 0);
  const scope = state.project ? `${state.project.name} (${state.area.name})` : state.area ? state.area.name : 'todo tu bosque';
  if (showingDemo()) $('lead').replaceChildren('Bosque de ', Object.assign(document.createElement('strong'), { textContent: 'ejemplo' }), ` con ${plural(n, 'árbol', 'árboles')}. No se guarda: tus árboles reales aparecerán aquí.`);
  else $('lead').replaceChildren('Has cultivado ', Object.assign(document.createElement('strong'), { textContent: plural(alive.length, 'árbol vivo', 'árboles vivos') }), dead ? ` y ${plural(dead, 'seco', 'secos')}` : '', ` en ${scope}.`);
  $('ha').textContent = nf(ha < .01 ? 4 : 3).format(ha); $('m2').textContent = nf(0).format(m2) + ' m²'; $('hrs').textContent = nf(1).format(hrs) + ' h';
  $('pitch').textContent = pitch < 1 ? nf(1).format(pitch*100) + ' %' : nf(1).format(pitch) + ' canchas'; $('co2').textContent = nf(0).format(alive.reduce((s, t) => s + 22*t.young, 0)) + ' kg';
}
const fly = { active: false, t: 0, fromP: new THREE.Vector3(), toP: new THREE.Vector3(), fromT: new THREE.Vector3(), toT: new THREE.Vector3() };
function flyTo(x, z, dist){ fly.fromP.copy(camera.position); fly.fromT.copy(controls.target); fly.toT.set(x, 1, z);
  const dir = camera.position.clone().sub(controls.target); dir.y = 0; if (dir.lengthSq() < .01) dir.set(0, 0, 1); dir.normalize();
  fly.toP.set(x + dir.x*dist*.78, 1 + dist*.62, z + dir.z*dist*.78); fly.t = reduceMotion ? 1 : 0; fly.active = true; }
function scopeCenter(){ const cs = state.project ? state.project.cells : state.area ? state.area.cells : cellsAll; if (!cs.length) return { x: 0, z: 0 }; let x = 0, z = 0; cs.forEach(c => { x += c.x; z += c.z; }); return { x: x/cs.length, z: z/cs.length }; }
function setFilter(area, project){ state.area = area; state.project = project; trees.forEach(t => { t.group.visible = inScope(t); });
  DATA.forEach(a => { a.dim = area && a !== area ? .25 : 1; });
  renderAreaChips(); updateStats(); const c = scopeCenter(); flyTo(c.x, c.z, project ? 34 : area ? 72 : 120); }
$('names').addEventListener('change', (e) => { state.names = e.target.checked; });
const LOD_DIST = [26, 70, 160];
document.querySelectorAll('#lod button').forEach(b => b.addEventListener('click', () => { const c = controls.target; flyTo(c.x, c.z, LOD_DIST[+b.dataset.lod]); }));

const tip = $('tip'), ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let downAt = null;
function pickAt(cx, cy, notes){ const rect = canvas.getBoundingClientRect(); ptr.set(((cx - rect.left)/rect.width)*2 - 1, -((cy - rect.top)/rect.height)*2 + 1); ray.setFromCamera(ptr, camera);
  if (notes) { const nh = ray.intersectObjects(noteSprites.filter(s => s.visible), false); if (nh.length) return { note: nh[0].object.userData.noteOf }; }
  const hits = ray.intersectObjects(trees.filter(t => t.group.visible).flatMap(t => t.pick), false); return hits.length ? hits[0].object.userData.tree : null; }
function showTip(t, cx, cy){ if (!t) { tip.hidden = true; canvas.style.cursor = ''; return; } const rect = canvas.getBoundingClientRect();
  const b = (txt) => Object.assign(document.createElement('span'), { textContent: txt });
  const status = t.dead ? 'Árbol seco: te rendiste a mitad del foco' : t.young < 1 ? `Árbol joven: terminaste antes (${Math.round(t.young*100)} % del objetivo)` : `fruto: ${t.project.fruitName}`;
  tip.replaceChildren(Object.assign(document.createElement('strong'), { textContent: t.task }), b(`${t.project.name} · ${t.area.name}`), b(`${nf(1).format(t.hours)} h de foco · ${fmtDate(t.at)}`), b(status));
  tip.style.left = Math.min(cx - rect.left, rect.width - 260) + 'px'; tip.style.top = Math.min(cy - rect.top, rect.height - 130) + 'px'; tip.hidden = false; canvas.style.cursor = 'pointer'; }
canvas.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' && e.buttons === 0) showTip(pickAt(e.clientX, e.clientY), e.clientX, e.clientY); });
canvas.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => { if (downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) < 6) { const hit = pickAt(e.clientX, e.clientY, true);
    if (hit && hit.note) { tip.hidden = true; openNote(hit.note.id); } else if (hit && !hit.demo) { tip.hidden = true; openTreeEditor(hit.id); } else showTip(hit, e.clientX, e.clientY); } downAt = null; });
canvas.addEventListener('pointerleave', () => { tip.hidden = true; });
if (small) $('panel').open = false;

/* ================= Bucle de render ================= */
const forestView = $('v-bosque');
function resize(){ const w = forestView.clientWidth, h = forestView.clientHeight; if (!w || !h) return; vw = w; vh = h; renderer.setSize(w, h, false); camera.aspect = w/h; camera.updateProjectionMatrix(); lineMats.forEach(m => m.resolution.set(w, h)); }
new ResizeObserver(resize).observe(forestView);
const clock = new THREE.Clock(), v = new THREE.Vector3(); let firstFrame = true, lodShown = -1, elapsed = 0;
function place(el, wx, wy, wz, alpha){ if (alpha < .05) { el.hidden = true; return; } v.set(wx, wy, wz).applyMatrix4(world.matrixWorld).project(camera);
  if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) { el.hidden = true; return; }
  el.hidden = false; el.style.opacity = alpha.toFixed(2); el.style.transform = `translate(${(v.x*.5+.5)*vw}px, ${(-v.y*.5+.5)*vh}px) translate(-50%, -100%)`; }
function frame(){
  const dt = Math.min(clock.getDelta(), .05); elapsed += dt; if (!reduceMotion) uTime.value += dt;
  if (fly.active) { fly.t = Math.min(1, fly.t + dt/1.5); const e = 1 - Math.pow(1 - fly.t, 3); camera.position.lerpVectors(fly.fromP, fly.toP, e); controls.target.lerpVectors(fly.fromT, fly.toT, e); if (fly.t >= 1) fly.active = false; }
  controls.update();
  if (theme === 'espacio') animateSpace(dt, elapsed);
  world.updateMatrixWorld();
  const d = camera.position.distanceTo(controls.target);
  const cellA = 1 - smooth(34, 62, d), projA = smooth(26, 52, d) * (1 - .55*smooth(150, 190, d)), areaA = smooth(85, 135, d);
  DATA.forEach(a => { if (a.rootMats) { const w = reduceMotion ? 0 : Math.sin(uTime.value*1.6 + a.rootPhase), k = a.dim ?? 1; a.rootMats[0].opacity = (.72 + .25*w)*k; a.rootMats[1].opacity = (.2 + .14*w)*k; } });
  DATA.forEach(a => { const k = a.dim ?? 1; if (!a.cellMat) { a.labelEl.hidden = true; a.projects.forEach(p => { p.labelEl.hidden = true; }); return; }
    a.cellMat.opacity = cellA*.85*k; a.projMats.forEach(m => { m.opacity = projA*k; }); a.areaMat.opacity = areaA*k;
    a.cellMat.visible = cellA > .02; a.areaMat.visible = areaA > .02;
    a.projects.forEach(p => { if (!p.center) { p.labelEl.hidden = true; return; } place(p.labelEl, p.center.x, 4.6, p.center.z, smooth(44, 62, d)*(1 - smooth(140, 175, d))*k); });
    place(a.labelEl, a.center.x, 9, a.center.z, smooth(120, 160, d)*k); });
  const lod = d < 45 ? 0 : d < 120 ? 1 : 2; if (lod !== lodShown) { lodShown = lod; document.querySelectorAll('#lod button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.lod === lod ? 'true' : 'false')); }
  renderer.render(scene, camera);
  for (const t of trees) { if (t.noteSpr) { const a = (1 - smooth(40, 60, d))*(t.group.visible ? 1 : 0); t.noteSpr.visible = a > .02; t.noteSpr.material.opacity = a;
      if (t.noteSpr.visible) { const nb = t.noteBase, dx = camera.position.x - nb.x, dz = camera.position.z - nb.z, L = Math.hypot(dx, dz) || 1; t.noteSpr.position.set(nb.x + dx/L*nb.rr, nb.y, nb.z + dz/L*nb.rr); } }
    if (!state.names || !t.group.visible || d > 46 || !t.topLocal) { t.tag.hidden = true; continue; } place(t.tag, t.topLocal.x, t.topLocal.y, t.topLocal.z, 1 - smooth(36, 46, d)); }
  if (firstFrame) { firstFrame = false; loadingEl.classList.add('done'); }
}

/* ================= Navegación entre secciones ================= */
const VIEWS = ['hoy','foco','bosque','progreso','areas','cuentas'];
function route(){ const name = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'hoy';
  VIEWS.forEach(n => { $('v-' + n).hidden = n !== name; }); document.querySelectorAll('.tab').forEach(t => { t.toggleAttribute('aria-current', false); if (t.dataset.view === name) t.setAttribute('aria-current', 'page'); });
  if (name === 'bosque') { if (forestDirty) rebuild3D(); resize(); clock.getDelta(); renderer.setAnimationLoop(frame); } else renderer.setAnimationLoop(null);
  if (name === 'progreso') renderStats(); if (name === 'cuentas') { renderDiag(); renderInstall(); } if (name === 'areas') renderAreas(); if (name === 'foco') { mainSvg = ''; renderFocus(); } if (name === 'hoy') gLoad(false); }
addEventListener('hashchange', route);
/* Las pestañas cambian de vista al tocarlas aunque el cambio de dirección falle */
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', (e) => { e.preventDefault(); const v = t.dataset.view;
  if (location.hash !== '#' + v) { try { history.pushState(null, '', '#' + v); } catch (err) { location.hash = '#' + v; } } route(); }));
addEventListener('popstate', route);
function toast(msg){ const el = $('toast'); el.textContent = msg; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 4200); }

/* ================= Hoy ================= */
function renderHoy(){
  const now = new Date(), d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const fmt = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long' }).format(now); $('hoyDate').textContent = fmt.charAt(0).toUpperCase() + fmt.slice(1);
  const real = ST.trees, todayS = ST.sessions.filter(x => x.end >= d0), mins = todayS.reduce((a, x) => a + (x.min || 0), 0);
  $('hoySummary').textContent = mins ? `${fmtMin(mins)} de foco hoy · ${Math.round(mins/F.goal*100)} % de tu meta` : real.length ? `Hoy aún no empiezas · ${plural(real.length, 'árbol', 'árboles')} en tu bosque` : 'Tu bosque todavía está vacío';
  $('hoySub').textContent = mins ? `${plural(todayS.length, 'bloque', 'bloques')} · meta diaria ${fmtMin(F.goal)} · ${plural(real.length, 'árbol', 'árboles')} en tu bosque` : `Completa ${F.cycles} pomodoros seguidos y nace un árbol. Tu meta diaria: ${fmtMin(F.goal)}.`;
  $('hoyTasks').replaceChildren(...allProjects.map(p => { const row = document.createElement('div'); row.className = 'row';
    const bar = document.createElement('span'); bar.className = 'bar'; bar.style.background = p.area.color;
    const n = real.filter(r => r.pid === p.id).length, last = real.filter(r => r.pid === p.id).reduce((m, r) => Math.max(m, r.at), 0);
    const g = document.createElement('div'); g.className = 'grow';
    g.append(Object.assign(document.createElement('p'), { className: 't1', textContent: p.name }), Object.assign(document.createElement('p'), { className: 't2', textContent: `${p.area.name} · ${plural(n, 'árbol', 'árboles')}${last ? ' · último ' + fmtDate(last) : ''}` }));
    const btn = Object.assign(document.createElement('button'), { type: 'button', className: 'btn primary', textContent: 'Enfocar' });
    btn.addEventListener('click', () => { if (inProgress()) { toast('Ya tienes un árbol creciendo: termínalo o suéltalo primero.'); location.hash = '#foco'; return; } $('fProject').value = p.id; resetFocus(); location.hash = '#foco'; });
    row.append(bar, g, btn); return row; }));
}

/* ================= Foco (pomodoro) ================= */
let booted = false;
const F = { goal: 120, endsAt: 0, work: 25, rest: 5, cycles: 4, phase: 'work', done: 0, remaining: 25*60, running: false, last: 0, pid: '', strict: store.get('bp-strict', true) };
function renderTaskOpts(){ const p = allProjects.find(x => x.id === $('fProject').value); const tasks = p ? p.tasks : [];
  $('taskOpts').replaceChildren(...tasks.map(t => Object.assign(document.createElement('option'), { value: t.name })));
  const name = $('fTask').value.trim(), exists = tasks.some(t => normTask(t.name) === normTask(name)), cur = $('fAfter').value;
  $('fAfterWrap').hidden = !name || exists || !tasks.length;
  $('fAfter').replaceChildren(Object.assign(document.createElement('option'), { value: '', textContent: 'No, es una tarea nueva e independiente' }), ...tasks.map(t => Object.assign(document.createElement('option'), { value: t.id, textContent: t.name })));
  if (tasks.some(t => t.id === cur)) $('fAfter').value = cur;
  const t = tasks.find(x => normTask(x.name) === normTask(name)), parent = t && t.after && tasks.find(x => x.id === t.after);
  $('fTaskInfo').textContent = t ? `Tarea existente${parent ? ` · complementa a «${parent.name}»` : ''}: su próximo árbol nacerá unido a los anteriores.` : name ? 'Tarea nueva: se añadirá a este proyecto.' : ''; }
function renderProjectSelect(){ const sel = $('fProject'), cur = sel.value || F.pid;
  sel.replaceChildren(...DATA.map(a => { const og = document.createElement('optgroup'); og.label = a.name; og.append(...a.projects.map(p => Object.assign(document.createElement('option'), { value: p.id, textContent: p.name }))); return og; }));
  if (allProjects.some(p => p.id === cur)) sel.value = cur; else if (allProjects[0]) sel.value = allProjects[0].id;
  if (!inProgress()) F.pid = sel.value; }
const SETTINGS = [ ['work', 'Trabajo', ' min', 5, 5, 90], ['rest', 'Descanso', ' min', 1, 1, 30], ['cycles', 'Ciclos por árbol', '', 1, 1, 8], ['goal', 'Meta diaria de foco', ' min', 30, 30, 720] ];
SETTINGS.forEach(([key, label, unit, step, min, max]) => { const row = document.createElement('div'); row.className = 'step';
  const out = document.createElement('output'); const mk = (txt, delta, aria) => { const b = Object.assign(document.createElement('button'), { type: 'button', textContent: txt }); b.setAttribute('aria-label', aria);
    b.addEventListener('click', () => { if (key !== 'goal' && inProgress()) { toast('Cambia los tiempos cuando no haya un árbol creciendo.'); return; } F[key] = Math.max(min, Math.min(max, F[key] + delta)); if (key === 'goal') { renderFocus(); renderHoy(); } else resetFocus(); savePrefs(); }); return b; };
  const ctl = document.createElement('div'); ctl.className = 'ctl'; ctl.append(mk('−', -step, 'Bajar ' + label), out, mk('+', step, 'Subir ' + label));
  row.append(Object.assign(document.createElement('span'), { textContent: label }), ctl); row.dataset.key = key; row.dataset.unit = unit; $('fSettings').appendChild(row); });
{ const lab = document.createElement('label'); lab.className = 'toggle note'; lab.style.color = 'var(--ink)';
  const cb = Object.assign(document.createElement('input'), { type: 'checkbox', id: 'fStrict', checked: F.strict }); cb.addEventListener('change', () => { F.strict = cb.checked; store.set('bp-strict', F.strict); savePrefs(); });
  lab.append(cb, 'Modo estricto: si sales de la app más de 10 s mientras trabajas, te pregunto si quieres matar el árbol. En el descanso puedes salir.'); $('fSettings').appendChild(lab); }
const note = Object.assign(document.createElement('p'), { className: 'note' }); note.id = 'fTotal'; $('fSettings').appendChild(note);
const workTotal = () => F.work*60;
const progress = () => Math.min(1, Math.max(0, (F.done + (F.phase === 'work' ? 1 - Math.max(0, F.remaining)/workTotal() : 0))/F.cycles));
const inProgress = () => F.phase === 'work' && (F.running || F.remaining < workTotal() || F.done > 0);
function resetFocus(){ if (booted) keepAwake(false); F.phase = 'work'; F.done = 0; F.remaining = workTotal(); F.running = false; F.endsAt = 0; F.pid = $('fProject').value; saveTimer(); renderFocus(); }
const TIMER_KEY = () => 'bp-timer:' + (sync.uid || 'guest');
function saveTimer(){ if (!booted) return; store.set(TIMER_KEY(), { phase: F.phase, done: F.done, remaining: F.remaining, running: F.running, endsAt: F.endsAt, pid: F.pid, task: $('fTask').value, work: F.work, rest: F.rest, cycles: F.cycles }); }
function toggleRun(){ keepAwake(!F.running); if (!F.running) { unlockAudio(); askNotify(); const p0 = allProjects.find(x => x.id === F.pid), nm = $('fTask').value.trim(); if (p0 && nm) { ensureTask(p0, nm, $('fAfter').value); renderTaskOpts(); } if (F.remaining >= (F.phase === 'work' ? F.work : F.rest)*60 - 2) setTimeout(() => islandTimer(F.phase), 0); } if (F.running) { F.remaining = Math.max(0, (F.endsAt - Date.now())/1000); F.running = false; } else { F.running = true; F.endsAt = Date.now() + F.remaining*1000; }
  saveTimer(); renderFocus(); }
/* Recupera un pomodoro que estaba en marcha al cerrar o recargar la app. Devuelve true si había uno. */
function restoreTimer(){ const t = store.get(TIMER_KEY(), null); if (!t || typeof t !== 'object' || t.work !== F.work || t.rest !== F.rest || t.cycles !== F.cycles) return false;
  if (!(t.done > 0 || t.running || t.remaining < F.work*60 - 1)) return false;
  Object.assign(F, { phase: t.phase === 'rest' ? 'rest' : 'work', done: t.done | 0, remaining: +t.remaining || workTotal(), running: !!t.running, endsAt: +t.endsAt || 0 });
  if (allProjects.some(p => p.id === t.pid)) { $('fProject').value = t.pid; F.pid = t.pid; } if (typeof t.task === 'string') $('fTask').value = t.task;
  let guardLoop = 0; while (F.running && F.endsAt <= Date.now() && guardLoop++ < 40) finishPhase(F.endsAt);
  if (F.running) F.remaining = (F.endsAt - Date.now())/1000; renderFocus(); return true; }
function plantFromFocus(kind){
  closeZen();
  const p = allProjects.find(x => x.id === F.pid), name = $('fTask').value.trim() || 'Tarea sin nombre', pr = kind === 'full' ? 1 : progress();
  if (F.running) F.remaining = Math.max(0, (F.endsAt - Date.now())/1000);
  const workedH = (F.done*F.work + (F.phase === 'work' ? F.work - F.remaining/60 : 0))/60;
  if (kind !== 'full' && F.phase === 'work') addSession(F.work - F.remaining/60, Date.now(), true);
  if (!p) { toast('Crea un proyecto en Áreas para poder plantar.'); resetFocus(); return; }
  const tid = ensureTask(p, name, $('fAfter').value);
  const rec = { id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), pid: p.id, tid, task: name, at: Date.now(), dead: kind === 'dead', young: kind === 'young' ? Math.round(Math.max(.1, pr)*100)/100 : 1, hours: Math.round((kind === 'dead' ? 0 : kind === 'full' ? F.cycles*F.work/60 : workedH)*100)/100 };
  const linked = ST.trees.some(r => gkeyOf(r) === gkeyOf(rec));
  addTreeRecord(rec);
  resetFocus();
  if (kind === 'dead') { toast(`El árbol «${name}» se secó. Queda en ${p.name} como recordatorio.`); goToTree(rec.id); return; }
  openDone(rec.id, kind, pr, linked);
}
function goToTree(id){ location.hash = '#bosque'; setTimeout(() => { const t = treeById.get(id); if (t && t.cell) flyTo(t.cell.x, t.cell.z, 22); }, 120); }
/* Al terminar un bloque el reloj se detiene, avisa (sonido, vibración, notificación) y pregunta qué sigue */
function finishPhase(at, quiet){
  if (F.phase === 'work') { if (!quiet) addSession(F.work, at || Date.now()); F.done++;
    if (F.done >= F.cycles) { if (!quiet) alertEnd('Nació un árbol', `Completaste ${F.cycles} bloques de ${F.work} min. Toca para verlo.`); plantFromFocus('full'); return; }
    F.phase = 'rest'; F.remaining = F.rest*60; }
  else { F.phase = 'work'; F.remaining = workTotal(); }
  F.running = false; F.endsAt = 0; saveTimer(); renderFocus(); keepAwake(zenOpen);
  if (quiet) return; const workEnded = F.phase === 'rest';
  alertEnd(workEnded ? `¡${F.work} minutos completados!` : 'Se acabó el descanso', workEnded ? `¿Tomas el descanso de ${F.rest} min o sigues? Toca para elegir.` : `¿Empiezas el siguiente bloque de ${F.work} min?`);
  showPhase(workEnded ? 'work' : 'rest'); }

/* ---------- Avisos: sonido, vibración y notificación del sistema ---------- */
let audioCtx = null;
function unlockAudio(){ try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === 'suspended') audioCtx.resume(); } catch (e) {} }
function chime(){ if (!audioCtx) return; try { const t = audioCtx.currentTime;
  [[784, 0], [1047, .2], [1319, .4], [1047, .9], [1319, 1.1], [1568, 1.3]].forEach(([f, d]) => { const o = audioCtx.createOscillator(), g = audioCtx.createGain(); o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(.0001, t + d); g.gain.exponentialRampToValueAtTime(.4, t + d + .02); g.gain.exponentialRampToValueAtTime(.0001, t + d + .6); o.connect(g); g.connect(audioCtx.destination); o.start(t + d); o.stop(t + d + .65); }); } catch (e) {} }
const notifSupported = () => 'Notification' in window && 'serviceWorker' in navigator;
async function notifySys(title, body){ try { if (!notifSupported() || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker.getRegistration();
  const opts = { body, tag: 'bosque-fase', renotify: true, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', vibrate: [300, 150, 300, 150, 300], data: { url: './#foco' } };
  if (reg) await reg.showNotification(title, opts); else new Notification(title, opts); } catch (e) {} }
function alertEnd(title, body){ chime(); try { if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 300]); } catch (e) {} if (document.hidden || zenOpen) notifySys(title, body); }
function renderNotifState(){ const el = $('nState'), b = $('nBtn'); if (!el) return;
  const sa = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (!notifSupported()) { el.textContent = /iPhone|iPad/.test(navigator.userAgent) && !sa ? 'Abre la app desde el icono de tu pantalla de inicio para poder activar las notificaciones.' : 'Este navegador no permite notificaciones.'; b.hidden = true; return; }
  const p = Notification.permission; b.hidden = p !== 'default';
  el.textContent = p === 'granted' ? 'Activadas: suena y te avisa al terminar cada bloque.' : p === 'denied' ? 'Bloqueadas. Actívalas en Ajustes del teléfono → Notificaciones → Bosque.' : 'Suena al terminar cada bloque. Activa las notificaciones para que también te avise el sistema.'; }
function askNotify(){ try { if (notifSupported() && Notification.permission === 'default') Notification.requestPermission().then(renderNotifState).catch(() => {}); } catch (e) {} }

/* ---------- Pregunta al terminar: descanso o seguir ---------- */
let phaseKind = null;
function showPhase(kind){ phaseKind = kind;
  if (kind === 'work') { $('pTitle').textContent = `¡${F.work} minutos completados!`; $('pText').textContent = `Bloque ${F.done} de ${F.cycles} listo. ¿Tomas el descanso de ${F.rest} min o sigues con el siguiente bloque?`; $('pMain').textContent = `Tomar descanso (${F.rest} min)`; $('pAlt').textContent = 'Saltar descanso y seguir'; }
  else { $('pTitle').textContent = 'Se acabó el descanso'; $('pText').textContent = `¿Empiezas el bloque ${F.done + 1} de ${F.cycles} (${F.work} min)?`; $('pMain').textContent = `Empezar ${F.work} min`; $('pAlt').textContent = `${F.rest} min más de descanso`; }
  $('phaseDlg').hidden = false; $('pMain').focus(); }
function closePhase(){ $('phaseDlg').hidden = true; phaseKind = null; }
function startPhase(ph){ keepAwake(true); F.phase = ph; F.remaining = (ph === 'work' ? F.work : F.rest)*60; F.running = true; F.endsAt = Date.now() + F.remaining*1000; saveTimer(); renderFocus(); islandTimer(ph); }
$('pMain').addEventListener('click', () => { const k = phaseKind; closePhase(); unlockAudio(); startPhase(k === 'work' ? 'rest' : 'work'); });
$('pAlt').addEventListener('click', () => { const k = phaseKind; closePhase(); unlockAudio(); startPhase(k === 'work' ? 'work' : 'rest'); });
$('pLater').addEventListener('click', closePhase);
const PLAY_SVG = '<svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>';
const PAUSE_SVG = '<svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/></svg>';
let mainSvg = '';
function renderFocus(){
  const total = (F.phase === 'work' ? F.work : F.rest)*60;
  const box = $('fClock'), portrait = box.clientHeight > box.clientWidth*1.05; paintClock(box, clockState(portrait)); box.style.opacity = (CK.bright/100).toFixed(2);
  $('fDots').replaceChildren(...Array.from({ length: F.cycles }, (_, i) => { const s = document.createElement('span'); if (i < F.done) s.className = 'on'; else if (i === F.done && F.phase === 'work') s.className = 'now'; return s; }));
  const st = $('fStart'); const want = F.running ? 'pause' : 'play'; if (st.dataset.icon !== want) { st.innerHTML = F.running ? PAUSE_SVG : PLAY_SVG; st.dataset.icon = want; }
  st.setAttribute('aria-label', F.running ? 'Pausar' : (F.remaining < total || F.done ? 'Continuar' : 'Iniciar'));
  $('fReset').parentElement.style.visibility = inProgress() ? 'visible' : 'hidden'; $('fStartLab').textContent = F.running ? 'Pausar' : (F.remaining < total || F.done ? 'Continuar' : 'Iniciar');
  const p = allProjects.find(x => x.id === F.pid) || allProjects.find(x => x.id === $('fProject').value);
  $('fWhatT').textContent = $('fTask').value.trim() || 'Tarea sin nombre'; $('fWhatP').textContent = p ? '· ' + p.name : ''; $('fWhatDot').style.background = p ? p.area.color : 'transparent';
  const mins = F.cycles*(F.work + F.rest), h = Math.floor(mins/60), m = mins%60; const tl = (h ? h + ' h' : '') + (h && m ? ' ' : '') + (m ? m + ' min' : '');
  $('fGoal').textContent = F.phase === 'rest' ? `Descanso · ciclo ${F.done} de ${F.cycles} hecho` : `Ciclo ${Math.min(F.done + 1, F.cycles)} de ${F.cycles} · ${F.cycles} ciclos (${tl}) y nace un árbol`;
  document.querySelectorAll('#fSettings .step').forEach(r => { r.querySelector('output').textContent = F[r.dataset.key] + r.dataset.unit; });
  $('fTotal').textContent = `1 árbol = ${F.cycles} × (${F.work} + ${F.rest} min) = ${tl}` + (F.cycles > 2 && F.work >= 25 ? '. Con 2 ciclos nace un árbol por cada hora.' : ''); renderZen(); }
$('fStart').addEventListener('click', () => { toggleRun(); if (F.running && CK.auto) openZen(); });
$('fDemo').addEventListener('click', () => { closeSet(); if (F.phase === 'rest') { F.phase = 'work'; } finishPhase(0, true); if (F.phase === 'rest') { F.phase = 'work'; F.remaining = workTotal(); renderFocus(); } });
/* El contador se reactiva cada vez que vuelves a la app (iOS a veces no reanuda los temporizadores tras bloquear) */
let tickTimer = 0, lastTick = 0;
function tick(){ lastTick = Date.now(); if (!F.running) return; F.remaining = (F.endsAt - Date.now())/1000; if (F.remaining <= 0) finishPhase(F.endsAt); else renderFocus(); }
function startTicker(){ clearInterval(tickTimer); tickTimer = setInterval(tick, 250); tick(); }
startTicker();
['pageshow', 'focus'].forEach(ev => addEventListener(ev, () => { startTicker(); if (F.running) keepAwake(true); }));
addEventListener('pointerdown', () => { if (F.running && Date.now() - lastTick > 1500) startTicker(); }, true);

/* ---------- Pantalla encendida mientras corre el reloj ---------- */
const AW = { lock: null, video: null, want: false, pending: false };
async function keepAwake(on){ AW.want = !!on && CK.awake !== false;
  if (!AW.want) { try { if (AW.lock) AW.lock.release(); } catch (e) {} AW.lock = null; if (AW.video) AW.video.pause(); return; }
  if (document.hidden) return;
  if ('wakeLock' in navigator) { if ((AW.lock && !AW.lock.released) || AW.pending) return;
    AW.pending = true;
    try { const l = await navigator.wakeLock.request('screen'); AW.pending = false;
      if (!AW.want) { l.release().catch(() => {}); return; }
      AW.lock = l; l.addEventListener('release', () => { if (AW.lock === l) AW.lock = null; if (AW.want && !document.hidden) setTimeout(() => keepAwake(true), 300); }); return; }
    catch (e) { AW.pending = false; AW.lock = null; } }
  /* Respaldo: un vídeo negro y mudo en bucle mantiene la pantalla encendida en versiones de iOS sin «Wake Lock» */
  if (!AW.video) { const v = document.createElement('video'); v.src = 'media/nosleep.mp4?v=' + APP_VERSION; v.muted = true; v.loop = true; v.playsInline = true;
    v.setAttribute('playsinline', ''); v.setAttribute('muted', ''); v.setAttribute('aria-hidden', 'true'); v.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:.01;pointer-events:none;z-index:-1'; document.body.appendChild(v); AW.video = v; }
  AW.video.play().catch(() => {}); }

/* ---------- ¿Seguro que quieres matar este árbol? ---------- */
const guardEl = $('guard'); let guardReason = null;
function fmtDur(s){ s = Math.round(s); const m = Math.floor(s/60), r = s%60; return m ? `${m} min${r ? ' ' + r + ' s' : ''}` : `${r} s`; }
function guard(reason, away){ if (!guardEl.hidden && reason === 'away' && guardReason === 'away') return; guardReason = reason; const pct = Math.round(progress()*100);
  const isAway = reason === 'away';
  $('gTitle').textContent = isAway ? `Volviste tras ${fmtDur(away)}` : '¿Seguro que quieres matar este árbol?';
  $('gStay').textContent = isAway ? 'Seguí concentrado' : 'Seguir enfocado'; $('gQuit').textContent = isAway ? 'Me distraje (el árbol se seca)' : 'Rendirme';
  const lead = isAway ? 'El reloj siguió contando. Si bloqueaste el teléfono para concentrarte, sigue. ' : reason === 'project' ? 'Cambiar de proyecto suelta el árbol que está creciendo. ' : '';
  $('gText').textContent = `${lead}Vas en el ciclo ${Math.min(F.done + 1, F.cycles)} de ${F.cycles} (${pct} %). Si terminaste la tarea, planto un árbol joven de ese tamaño.`;
  guardEl.hidden = false; $('gStay').focus(); }
function closeGuard(){ guardEl.hidden = true; guardReason = null; }
$('gStay').addEventListener('click', () => { if (guardReason === 'project') $('fProject').value = F.pid; closeGuard(); });
guardEl.addEventListener('click', (e) => { if (e.target === guardEl) $('gStay').click(); });
$('gDone').addEventListener('click', () => { closeGuard(); plantFromFocus('young'); });
$('gQuit').addEventListener('click', () => { closeGuard(); plantFromFocus('dead'); });
guardEl.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('gStay').click(); });
$('fReset').addEventListener('click', () => { if (inProgress()) guard('reset'); else resetFocus(); });
$('fClock').addEventListener('click', openZen);
$('fTask').addEventListener('input', () => { renderFocus(); renderTaskOpts(); }); $('fTask').addEventListener('change', saveTimer);
const openSet = () => { $('setSheet').hidden = false; renderNotifState(); renderIsland(); $('setClose').focus(); }, closeSet = () => { $('setSheet').hidden = true; mainSvg = ''; renderFocus(); };
$('fOpenSet').addEventListener('click', openSet); $('fWhat').addEventListener('click', openSet); $('setClose').addEventListener('click', closeSet);
$('setSheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeSet(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('setSheet').hidden && guardEl.hidden) closeSet(); });
new ResizeObserver(() => { mainSvg = ''; if (!$('v-foco').hidden) renderFocus(); }).observe($('fClock'));
$('fProject').addEventListener('change', () => { if (inProgress()) guard('project'); else resetFocus(); renderTaskOpts(); });
/* Modo estricto: si sales más de 60 s mientras trabajas, al volver te pregunta qué hacer con el árbol */
const GRACE = 60; let hiddenAt = 0, awayExempt = false;
const markSeen = () => { try { localStorage.setItem('bp-seen', String(Date.now())); } catch (e) {} };
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (awayExempt) { awayExempt = false; hiddenAt = 0; store.set('bp-seen', 0); return; } markSeen(); if (F.strict && F.running && F.phase === 'work') hiddenAt = Date.now(); return; }
  if (zenOpen) showUI(); startTicker(); if (F.running || zenOpen) keepAwake(true);
  if (!hiddenAt) return; const away = (Date.now() - hiddenAt)/1000; hiddenAt = 0;
  if (away > GRACE && F.running && F.phase === 'work') guard('away', away); });
addEventListener('pagehide', markSeen);
addEventListener('beforeunload', (e) => { if (F.strict && F.running && F.phase === 'work') { e.preventDefault(); e.returnValue = ''; } });


/* ================= Relojes de pantalla completa (OLED: fondo #000) ================= */
const CLOCK_COLORS = [['#4ADE80', 'Verde'], ['#5EEAD4', 'Aqua'], ['#d4d4d4', 'Blanco tenue'], ['#ffb547', 'Ámbar'], ['#ff4a3d', 'Rojo noche']];
const CK = Object.assign({ face: 'digital', color: '#4ADE80', bright: 80, secs: true, auto: true, awake: true }, store.get('bp-clock', {}));
const saveCK = () => { store.set('bp-clock', CK); savePrefs(); };
const pad2 = (n) => String(n).padStart(2, '0');
const DIM = '#161616', DIM2 = '#2e2e2e', T = 'text-anchor="middle" font-family="Outfit, system-ui, sans-serif" style="font-variant-numeric:tabular-nums"';
const wrap = (vb, inner) => `<svg viewBox="${vb}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${inner}</svg>`;
const ts = (s) => s.secs ? `${pad2(s.mm)}:${pad2(s.ss)}` : `${s.mUp} min`;
const polar = (r, deg, cx = 200, cy = 200) => [cx + r*Math.sin(deg*Math.PI/180), cy - r*Math.cos(deg*Math.PI/180)];
const SPROUT = (() => { const r = rng32(404), segs = [], tips = [];
  (function br(x, y, a, len, d){ const x2 = x + Math.sin(a)*len, y2 = y - Math.cos(a)*len; segs.push({ x, y, x2, y2, d, w: Math.max(1.2, 6.5 - d*1.05) });
    if (d >= 6) { tips.push([x2, y2]); return; } const sp = .32 + r()*.22; br(x2, y2, a - sp + (r()-.5)*.15, len*(.72 + r()*.08), d + 1); br(x2, y2, a + sp + (r()-.5)*.15, len*(.72 + r()*.08), d + 1); })(200, 400, 0, 88, 0);
  return { segs, tips }; })();
function flipCard(x, y, w, h, d, c){ return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="#0a0a0a" stroke="#1b1b1b"/><text x="${x + w/2}" y="${y + h*.78}" font-size="${h*.76}" font-weight="600" fill="${c}" ${T}>${d}</text><rect x="${x}" y="${y + h/2 - 1.5}" width="${w}" height="3" fill="#000"/>`; }
const FACES = {
  digital: { name: 'Digital', svg(s){ const c = s.col;
    if (s.portrait) { const y0 = s.secs ? 300 : 440;
      return wrap('0 0 400 600', `<text x="200" y="${s.secs ? 262 : 330}" font-size="${s.secs ? 250 : 290}" font-weight="200" fill="${c}" ${T}>${s.secs ? pad2(s.mm) : s.mUp}</text>` +
        (s.secs ? `<text x="200" y="550" font-size="250" font-weight="200" fill="${c}" opacity=".45" ${T}>${pad2(s.ss)}</text>` : `<text x="200" y="400" font-size="40" font-weight="300" fill="${c}" opacity=".5" ${T}>min</text>`) +
        `<rect x="90" y="${y0}" width="220" height="3" fill="${DIM}"/><rect x="90" y="${y0}" width="${(220*(1 - s.frac)).toFixed(1)}" height="3" fill="${c}"/>`); }
    return wrap('0 0 640 280', `<text x="320" y="190" font-size="${s.secs ? 200 : 170}" font-weight="200" fill="${c}" ${T}>${ts(s)}</text><rect x="70" y="242" width="500" height="3" fill="${DIM}"/><rect x="70" y="242" width="${(500*(1 - s.frac)).toFixed(1)}" height="3" fill="${c}"/>`); } },
  anillo: { name: 'Anillo', svg(s){ const c = s.col, C = 2*Math.PI*170, [ex, ey] = polar(170, (1 - s.frac)*360);
    return wrap('0 0 400 400', `<circle cx="200" cy="200" r="170" fill="none" stroke="${DIM}" stroke-width="4"/><circle cx="200" cy="200" r="170" fill="none" stroke="${c}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C*s.frac).toFixed(1)}" transform="rotate(-90 200 200)"/>
      <circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="7" fill="${c}"/><text x="200" y="${s.secs ? 224 : 228}" font-size="${s.secs ? 78 : 64}" font-weight="300" fill="${c}" ${T}>${ts(s)}</text><text x="200" y="276" font-size="20" fill="${c}" opacity=".4" ${T}>${s.phaseLabel}</text>`); } },
  disco: { name: 'Disco', svg(s){ const c = s.col; let ticks = '';
    for (let i=0;i<60;i++){ const mj = i % 5 === 0, [x1, y1] = polar(mj ? 166 : 174, i*6), [x2, y2] = polar(184, i*6); ticks += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${mj ? DIM2 : DIM}" stroke-width="${mj ? 3 : 2}"/>`; }
    const ang = s.frac*360, [ex, ey] = polar(156, -ang);
    const wedge = s.frac > .999 ? `<circle cx="200" cy="200" r="156" fill="${c}" opacity=".5"/>` : s.frac > .001 ? `<path d="M200 200 L200 44 A156 156 0 ${ang > 180 ? 1 : 0} 0 ${ex.toFixed(1)} ${ey.toFixed(1)} Z" fill="${c}" opacity=".5"/>` : '';
    return wrap('0 0 400 470', ticks + wedge + `<line x1="200" y1="200" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}" stroke="${c}" stroke-width="3" stroke-linecap="round"/><circle cx="200" cy="200" r="12" fill="#000" stroke="${c}" stroke-width="3"/><text x="200" y="450" font-size="36" font-weight="300" fill="${c}" opacity=".7" ${T}>${ts(s)}</text>`); } },
  flip: { name: 'Flip', svg(s){ const c = s.col, m = s.secs ? pad2(s.mm) : pad2(s.mUp), sec = pad2(s.ss);
    if (s.portrait) { const W = 132, H = 196, G = 12, x0 = 18; let out = flipCard(x0, 20, W, H, m[0], c) + flipCard(x0 + W + G, 20, W, H, m[1], c);
      if (s.secs) out += flipCard(x0, 256, W, H, sec[0], c) + flipCard(x0 + W + G, 256, W, H, sec[1], c);
      return wrap(`0 0 312 ${s.secs ? 472 : 236}`, out); }
    const W = 132, H = 200, G = 12, CG = 52; const digs = s.secs ? [m[0], m[1], sec[0], sec[1]] : [m[0], m[1]]; let x = 20, out = '';
    digs.forEach((d, i) => { if (i === 2) { out += `<circle cx="${x + CG/2 - G/2}" cy="95" r="7" fill="${c}" opacity=".5"/><circle cx="${x + CG/2 - G/2}" cy="145" r="7" fill="${c}" opacity=".5"/>`; x += CG; } out += flipCard(x, 20, W, H, d, c); x += W + G; });
    return wrap(`0 0 ${x + 8} 240`, out); } },
  brote: { name: 'Brote', svg(s){ const c = s.col, g = s.prog*7; let out = `<line x1="130" y1="402" x2="270" y2="402" stroke="${DIM2}" stroke-width="3" stroke-linecap="round"/>`;
    for (const sg of SPROUT.segs){ const k = Math.min(1, Math.max(0, g - sg.d)); if (k <= 0) continue; out += `<line x1="${sg.x.toFixed(1)}" y1="${sg.y.toFixed(1)}" x2="${(sg.x + (sg.x2 - sg.x)*k).toFixed(1)}" y2="${(sg.y + (sg.y2 - sg.y)*k).toFixed(1)}" stroke="${c}" stroke-width="${sg.w.toFixed(1)}" stroke-linecap="round"/>`; }
    if (s.prog < .02) out += `<circle cx="200" cy="396" r="5" fill="${c}"/>`;
    if (s.prog > .86) { const a = Math.min(1, (s.prog - .86)/.14); SPROUT.tips.forEach(([x, y]) => { out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.4" fill="${c}" opacity="${a.toFixed(2)}"/>`; }); }
    return wrap('0 0 400 470', out + `<text x="200" y="452" font-size="34" font-weight="300" fill="${c}" opacity=".7" ${T}>${ts(s)}</text>`); } }
};
if (!FACES[CK.face]) CK.face = 'digital'; if (CK.color === '#7fd17a') CK.color = '#4ADE80';
function clockState(portrait){ const total = (F.phase === 'work' ? F.work : F.rest)*60, rem = Math.max(0, F.remaining);
  return { mm: Math.floor(rem/60), ss: Math.floor(rem % 60), mUp: Math.ceil(rem/60), frac: rem/total, prog: progress(), phaseLabel: F.phase === 'work' ? 'Trabajo' : 'Descanso', col: CK.color, secs: CK.secs, portrait }; }

/* ---------- Reloj de paletas: componente DOM con animación mecánica ---------- */
class FlipCard {
  constructor(d){ this.el = document.createElement('div'); this.el.className = 'fc';
    this.el.innerHTML = '<div class="th"><span></span></div><div class="bh"><span></span></div><div class="ft"><span></span></div><div class="fb"><span></span></div><i class="hinge"></i>';
    [this.th, this.bh, this.ft, this.fb] = [...this.el.querySelectorAll('span')]; this.cur = d; this.th.textContent = this.bh.textContent = d; this.t = 0; }
  set(d){ if (d === this.cur) return; const old = this.cur; this.cur = d;
    clearTimeout(this.t); this.el.classList.remove('go');
    if (reduceMotion) { this.th.textContent = this.bh.textContent = d; return; }
    this.th.textContent = d; this.bh.textContent = old; this.ft.textContent = old; this.fb.textContent = d;
    void this.el.offsetWidth; this.el.classList.add('go');
    this.t = setTimeout(() => { this.bh.textContent = d; this.el.classList.remove('go'); }, 600); }
}
class FlipBoard {
  constructor(root){ this.root = root; root.innerHTML = ''; this.wrap = document.createElement('div'); this.wrap.className = 'fboard'; root.append(this.wrap); this.cards = []; this.key = ''; }
  build(digits, portrait){ const n = digits.length, key = n + (portrait ? 'p' : 'l'); if (key === this.key) return; this.key = key; this.portrait = portrait; this.n = n;
    this.cards = [...digits].map(d => new FlipCard(d)); const colon = () => { const c = document.createElement('div'); c.className = 'fcolon'; c.append(document.createElement('i'), document.createElement('i')); return c; };
    const row = (cards, withColon) => { const r = document.createElement('div'); r.className = 'frow'; cards.forEach((c, i) => { if (withColon && i === 2) r.append(colon()); r.append(c.el); }); return r; };
    this.wrap.replaceChildren(...(portrait && n === 4 ? [row(this.cards.slice(0, 2)), row(this.cards.slice(2))] : [row(this.cards, n === 4)])); }
  size(){ const W = this.root.clientWidth, H = this.root.clientHeight; if (!W || !H) return; const R = 1.42; let cw;
    if (this.portrait && this.n === 4) cw = Math.min(W/2.1, H/(2*R + .16)); else cw = Math.min(W/(this.n + (this.n - 1)*.08 + (this.n === 4 ? .34 : 0)), H/R);
    cw *= .96; const st = this.wrap.style; st.setProperty('--cw', cw + 'px'); st.setProperty('--ch', cw*R + 'px'); st.setProperty('--fs', cw*R*.74 + 'px'); st.setProperty('--g', cw*.08 + 'px');
    st.setProperty('--rg', cw*.16 + 'px'); st.setProperty('--colw', cw*.26 + 'px'); st.setProperty('--r', Math.max(6, cw*.09) + 'px'); }
  update(s){ const digits = s.secs ? pad2(s.mm) + pad2(s.ss) : pad2(s.mUp); this.build(digits, s.portrait); this.wrap.style.setProperty('--fc', s.col); this.size(); [...digits].forEach((d, i) => this.cards[i].set(d)); }
}
const boards = new WeakMap();
/* Pinta el reloj elegido en una caja; el Flip es DOM animado, los demás son SVG */
function paintClock(box, s){
  if (CK.face === 'flip') { let fb = boards.get(box); if (!fb || box.dataset.mode !== 'flip') { fb = new FlipBoard(box); boards.set(box, fb); box.dataset.mode = 'flip'; } fb.update(s); return; }
  const svg = FACES[CK.face].svg(s); if (box.dataset.mode !== 'svg' || box.dataset.svg !== svg) { box.innerHTML = svg; box.dataset.mode = 'svg'; box.dataset.svg = svg; } }
const SAMPLE = () => ({ mm: 18, ss: 42, mUp: 19, frac: .75, prog: .62, phaseLabel: 'Trabajo', col: CK.color, secs: CK.secs, portrait: false });
function renderClockCard(){
  $('ckFaces').replaceChildren(...Object.entries(FACES).map(([id, f]) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'face'; b.setAttribute('aria-pressed', CK.face === id ? 'true' : 'false');
    b.innerHTML = f.svg(SAMPLE()); b.append(f.name); b.addEventListener('click', () => { CK.face = id; saveCK(); renderClockCard(); renderFocus(); }); return b; }));
  $('ckColors').replaceChildren(...CLOCK_COLORS.map(([hex, name]) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'dotsw'; b.style.background = hex; b.setAttribute('aria-label', name); b.title = name;
    b.setAttribute('aria-pressed', CK.color === hex ? 'true' : 'false'); b.addEventListener('click', () => { CK.color = hex; saveCK(); renderClockCard(); renderFocus(); }); return b; }));
  $('ckBright').value = CK.bright; $('ckBrightOut').textContent = CK.bright + ' %'; $('ckSecs').checked = CK.secs; $('ckAuto').checked = CK.auto; $('ckAwake').checked = CK.awake !== false; }
$('ckBright').addEventListener('input', (e) => { CK.bright = +e.target.value; $('ckBrightOut').textContent = CK.bright + ' %'; saveCK(); renderFocus(); });
$('ckSecs').addEventListener('change', (e) => { CK.secs = e.target.checked; saveCK(); renderClockCard(); renderFocus(); });
$('ckAuto').addEventListener('change', (e) => { CK.auto = e.target.checked; saveCK(); });
$('ckAwake').addEventListener('change', (e) => { CK.awake = e.target.checked; saveCK(); keepAwake(F.running || zenOpen); });

const zen = $('zen'); let zenOpen = false, lastSvg = '', uiTimer = 0, shiftTimer = 0;
function showUI(){ zen.classList.add('ui'); clearTimeout(uiTimer); uiTimer = setTimeout(() => { if (F.running) zen.classList.remove('ui'); }, 3500); }
function openZen(){ if (zenOpen) return; zenOpen = true; zen.hidden = false; lastSvg = ''; showUI(); $('zHint').hidden = false; clearTimeout(openZen.h); openZen.h = setTimeout(() => { $('zHint').hidden = true; }, 9000);
  try { const p = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen({ navigationUI: 'hide' }); if (p && p.catch) p.catch(() => {}); } catch (e) {}
  keepAwake(true); shiftTimer = setInterval(() => { $('zenStage').style.transform = `translate(${Math.round((Math.random()-.5)*16)}px, ${Math.round((Math.random()-.5)*16)}px)`; }, 60000); renderZen(); }
function closeZen(){ if (!zenOpen) return; zenOpen = false; zen.hidden = true; clearInterval(shiftTimer); clearTimeout(uiTimer);
  try { if (document.fullscreenElement) { const p = document.exitFullscreen(); if (p && p.catch) p.catch(() => {}); } } catch (e) {}
  keepAwake(F.running); }
function renderZen(){ if (!zenOpen) return; const portrait = innerHeight > innerWidth*1.05;
  paintClock($('zenFace'), clockState(portrait));
  $('zenFace').style.opacity = (CK.bright/100).toFixed(2);
  const p = allProjects.find(x => x.id === F.pid);
  $('zenMeta').textContent = `${F.phase === 'work' ? 'Trabajo' : 'Descanso: puedes salir sin perder el árbol'} · ciclo ${Math.min(F.done + 1, F.cycles)} de ${F.cycles} · ${p ? p.name : ''} · ${$('fTask').value.trim() || 'Tarea sin nombre'}`;
  $('zPause').textContent = F.running ? 'Pausar' : 'Continuar'; $('zEnd').hidden = !inProgress(); if (!F.running) zen.classList.add('ui'); }
zen.addEventListener('pointerdown', showUI); zen.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') showUI(); });
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && zenOpen) closeZen(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && zenOpen && guardEl.hidden) closeZen(); });
addEventListener('resize', () => { lastSvg = ''; renderZen(); });
$('zPause').addEventListener('click', () => { toggleRun(); showUI(); });
$('zEnd').addEventListener('click', () => { if (inProgress()) guard('reset'); });
$('zExit').addEventListener('click', closeZen); $('zX').addEventListener('click', (e) => { e.stopPropagation(); closeZen(); });
$('fZen').addEventListener('click', () => { closeSet(); openZen(); });

/* ================= Áreas: nombre, color y tipo de árbol ================= */
const PRESETS = ['#e5484d','#f5b82e','#3fb67b','#4a8ff0','#a970ff','#f07b3f','#ecebe4'];
const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function nameInput(value, label, big, onInput){ const i = Object.assign(document.createElement('input'), { type: 'text', value, className: 'ainput' + (big ? ' big' : ''), maxLength: 60 });
  i.setAttribute('aria-label', label); i.addEventListener('input', () => onInput(i.value)); i.addEventListener('change', () => { if (!i.value.trim()) { i.value = label.includes('área') ? 'Área' : 'Proyecto'; onInput(i.value); } }); return i; }
function renamed(){ makeLabels(); refreshLabelCounts(); renderProjectSelect(); renderAreaChips(); renderHoy(); renderFocus(); saveStructure(); }
function structuralChange(){ saveStructure(); scheduleRefresh(true); }
function renderAreas(){
  const cards = DATA.map(a => { const card = document.createElement('section'); card.className = 'card area-card';
    const n = a.projects.reduce((s, p) => s + ST.trees.filter(r => r.pid === p.id).length, 0);
    const head = document.createElement('div'); head.className = 'area-head';
    head.innerHTML = `<svg class="logo" width="46" height="46" viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" rx="24" fill="${a.color}" opacity=".18"/><rect x="1.5" y="1.5" width="97" height="97" rx="23" fill="none" stroke="${a.color}" stroke-width="3"/><g transform="translate(50 50) scale(.66) translate(-50 -50)" fill="${a.color}"><path d="M47 82 V52 a3 3 0 0 1 6 0 V82 a3 3 0 0 1 -6 0Z"/><path d="M50 58 C33 58 21 47 20 30 C37 30 50 40 50 58Z"/><path d="M50 49 C50 31 61 18 81 16 C82 35 70 49 50 49Z"/></g></svg>`;
    const info = document.createElement('div'); info.className = 'grow';
    info.append(nameInput(a.name, 'Nombre del área', true, (v) => { a.name = v.trim() || 'Área'; renamed(); }), Object.assign(document.createElement('p'), { className: 't2', textContent: `${plural(n, 'árbol', 'árboles')} · ${plural(a.projects.length, 'proyecto', 'proyectos')}`, style: 'padding-left:8px' }));
    head.appendChild(info);
    if (!n && DATA.length > 1) { const del = Object.assign(document.createElement('button'), { type: 'button', className: 'xbtn', textContent: '×', title: 'Borrar área vacía' }); del.setAttribute('aria-label', 'Borrar el área ' + a.name);
      del.addEventListener('click', () => { DATA = DATA.filter(x => x !== a); structuralChange(); }); head.appendChild(del); }
    const lbl = Object.assign(document.createElement('p'), { className: 'label', textContent: 'Color del contorno' });
    const sw = document.createElement('div'); sw.className = 'swatches';
    PRESETS.forEach(hex => { const b = Object.assign(document.createElement('button'), { type: 'button', className: 'sw' }); b.style.background = hex; b.setAttribute('aria-label', 'Contorno ' + hex); b.setAttribute('aria-pressed', hex === a.color ? 'true' : 'false'); b.addEventListener('click', () => { setAreaColor(a, hex); renderAreas(); }); sw.appendChild(b); });
    const custom = document.createElement('label'); custom.className = 'custom'; const ci = Object.assign(document.createElement('input'), { type: 'color', value: a.color, id: 'color-' + a.id }); ci.addEventListener('input', () => setAreaColor(a, ci.value)); ci.addEventListener('change', renderAreas); custom.append(ci, 'Otro color'); sw.appendChild(custom);
    const plbl = Object.assign(document.createElement('p'), { className: 'label', textContent: 'Proyectos' });
    const list = document.createElement('div');
    a.projects.forEach(p => { const row = document.createElement('div'); row.className = 'prow';
      const dot = document.createElement('span'); dot.style.cssText = `width:12px;height:12px;border-radius:50%;background:${p.fruit}`;
      const sel = document.createElement('select'); sel.setAttribute('aria-label', 'Tipo de árbol de ' + p.name);
      Object.keys(SPECIES).forEach(k => sel.append(Object.assign(document.createElement('option'), { value: k, textContent: `${SPECIES_NAME[k]} · ${FRUITS[k][1]}`, selected: k === p.species })));
      sel.addEventListener('change', () => { p.species = sel.value; structuralChange(); });
      const pn = ST.trees.filter(r => r.pid === p.id).length;
      row.append(dot, nameInput(p.name, 'Nombre del proyecto', false, (v) => { p.name = v.trim() || 'Proyecto'; renamed(); }), sel, Object.assign(document.createElement('span'), { className: 't2 cnt', textContent: plural(pn, 'árbol', 'árboles') }));
      if (!pn && a.projects.length > 1) { const del = Object.assign(document.createElement('button'), { type: 'button', className: 'xbtn', textContent: '×', title: 'Borrar proyecto vacío' }); del.setAttribute('aria-label', 'Borrar el proyecto ' + p.name);
        del.addEventListener('click', () => { a.projects = a.projects.filter(x => x !== p); structuralChange(); }); row.append(del); } else row.append(document.createElement('span'));
      list.appendChild(row);
      const tk = el('div', 'tchips');
      p.tasks.forEach(t => { const n = ST.trees.filter(r => r.pid === p.id && taskOfRec(r) === t).length, parent = t.after && p.tasks.find(x => x.id === t.after);
        const b = el('button', 'tchip'); b.type = 'button'; b.append(el('span', null, t.name), el('small', null, (parent ? '↳ ' + parent.name + ' · ' : '') + plural(n, 'árbol', 'árboles'))); b.addEventListener('click', () => openTaskEditor(p.id, t.id)); tk.append(b); });
      const addT = el('button', 'tchip add', '+ Tarea'); addT.type = 'button'; addT.addEventListener('click', () => openTaskEditor(p.id, null)); tk.append(addT);
      list.appendChild(tk); });
    const add = Object.assign(document.createElement('button'), { type: 'button', className: 'btn', textContent: '+ Añadir proyecto' }); add.style.alignSelf = 'flex-start';
    add.addEventListener('click', () => { a.projects.push({ id: newId('p-'), name: 'Nuevo proyecto', species: 'manzano', trees: [], tasks: [] }); structuralChange(); });
    card.append(head, lbl, sw, plbl, list, add); return card; });
  const addArea = Object.assign(document.createElement('button'), { type: 'button', className: 'btn primary', textContent: '+ Añadir área' }); addArea.style.alignSelf = 'flex-start';
  addArea.addEventListener('click', () => { DATA.push({ id: newId('a-'), name: 'Nueva área', color: PRESETS[DATA.length % PRESETS.length], projects: [{ id: newId('p-'), name: 'General', species: 'olivo', trees: [], tasks: [] }] }); structuralChange(); });
  $('areaList').replaceChildren(...cards, addArea); }

/* ================= Estado, guardado local y sincronización ================= */
/* Todo vive en ST. En la nube se guarda en data/users/<tu id>/…: una zona que el servidor solo deja leer y escribir a ti. */
const ST = { areas: null, trees: [], sessions: [], prefs: {}, demo: false };
const KEEP_DAYS = 120, keepFrom = () => Date.now() - KEEP_DAYS*864e5;
/* Copia local por cuenta (para abrir rápido y funcionar sin conexión). Se borra al cerrar sesión. */
let LOCAL_KEY = 'bp-local-v1:guest';
const sync = { mode: 'local', refs: null, uploaded: false, unsubs: [], uid: null };
const canon = (v) => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((o, k) => (o[k] = canon(v[k]), o), {}) : v;
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
/* Árboles y sesiones creados o editados aquí que la nube aún no ha confirmado. Se guardan en el dispositivo y se
   reenvían al conectar, así un árbol plantado al abrir la app (el pomodoro terminó con ella cerrada) no se pierde. */
const PEND = { trees: new Map(), sess: new Map() }; let pendSeq = 0;
function loadLocal(){ PEND.trees.clear(); PEND.sess.clear(); const d = store.get(LOCAL_KEY, null); if (d && typeof d === 'object') { if (Array.isArray(d.areas) && d.areas.length) ST.areas = d.areas; if (Array.isArray(d.trees)) ST.trees = d.trees; if (d.prefs && typeof d.prefs === 'object') ST.prefs = d.prefs; if (Array.isArray(d.sessions)) ST.sessions = d.sessions;
  if (d.pend && typeof d.pend === 'object') ['trees', 'sess'].forEach(k => (Array.isArray(d.pend[k]) ? d.pend[k] : []).forEach(id => typeof id === 'string' && PEND[k].set(id, 0))); } }
function saveLocal(){ const k = keepFrom(); ST.sessions = ST.sessions.filter(x => x.end >= k); store.set(LOCAL_KEY, { areas: ST.areas, trees: ST.trees, sessions: ST.sessions, prefs: ST.prefs, pend: { trees: [...PEND.trees.keys()], sess: [...PEND.sess.keys()] } }); }
const recsOf = (kind) => kind === 'trees' ? ST.trees : ST.sessions;
function pushRec(kind, rec){ const n = ++pendSeq; PEND[kind].set(rec.id, n); saveLocal(); if (sync.mode !== 'cloud' || !sync.refs) return;
  const done = () => { if (PEND[kind].get(rec.id) === n) { PEND[kind].delete(rec.id); saveLocal(); } };
  (kind === 'trees' ? sync.refs.treesCol : sync.refs.sessCol).doc(rec.id).set(rec).then(done, (e) => { if (!(e && e.code === 'unavailable')) done(); onDbError(e); }); }
/* Une lo que llega de la nube con lo pendiente de este dispositivo (lo local gana hasta que se confirme) */
function withPending(kind, recs){ if (!PEND[kind].size) return recs; const by = new Map(recs.map(r => [r.id, r]));
  PEND[kind].forEach((_, id) => { const r = recsOf(kind).find(x => x.id === id); if (r) by.set(id, r); }); return [...by.values()]; }
const structOut = () => DATA.map(a => ({ id: a.id, name: a.name, color: a.color, projects: a.projects.map(p => ({ id: p.id, name: p.name, species: p.species, tasks: (p.tasks || []).map(t => t.after ? { id: t.id, name: t.name, after: t.after } : { id: t.id, name: t.name }) })) }));
/* Un cambio local queda marcado como "sin confirmar" (también en el almacenamiento del dispositivo) hasta que la nube
   lo acepta. Así, si la app se cierra o recarga antes, se reenvía al volver y la copia vieja de la nube no lo pisa. */
const dirtyKey = (name) => LOCAL_KEY + ':dirty:' + name;
const isDirty = (name) => { try { return localStorage.getItem(dirtyKey(name)) === '1'; } catch (e) { return false; } };
const setDirty = (name, on) => { try { on ? localStorage.setItem(dirtyKey(name), '1') : localStorage.removeItem(dirtyKey(name)); } catch (e) {} };
function makeWriter(name, getRef, delay){ let timer = 0, inflight = false, pending = null;
  const flush = async () => { if (inflight || !pending || !sync.refs) return; const body = pending; pending = null; inflight = true;
    try { await getRef().set(body); if (!pending) setDirty(name, false); }
    catch (e) { if (e && e.code === 'unavailable') { pending = pending || body; setTimeout(flush, 1500 + Math.random()*1500); } else { setDirty(name, false); onDbError(e); } }
    inflight = false; if (pending) flush(); };
  const w = (body) => { pending = body; setDirty(name, true); clearTimeout(timer); timer = setTimeout(() => { timer = 0; flush(); }, delay); };
  w.flush = () => { clearTimeout(timer); timer = 0; flush(); }; w.busy = () => !!timer || !!pending || inflight || isDirty(name); w.dirty = () => isDirty(name); return w; }
const writeForest = makeWriter('forest', () => sync.refs.forestRef, 400), writePrefs = makeWriter('prefs', () => sync.refs.prefsRef, 400);
/* Al salir de la app (o cambiar a otra), envía ya los cambios pendientes para que no se pierdan */
const flushWrites = () => { try { writeForest.flush(); writePrefs.flush(); } catch (e) {} };
addEventListener('pagehide', flushWrites); document.addEventListener('visibilitychange', () => { if (document.hidden) flushWrites(); });
function saveStructure(){ ST.areas = structOut(); saveLocal(); if (sync.mode === 'cloud') writeForest({ v: 1, areas: ST.areas }); }
const curPrefs = () => ({ theme, clock: { ...CK }, strict: F.strict, work: F.work, rest: F.rest, cycles: F.cycles, goal: F.goal, google: !!G.on, music: M.cur || null, island: ISL.mode });
function savePrefs(){ const p = curPrefs(); if (same(p, ST.prefs)) return; ST.prefs = p; saveLocal(); if (sync.mode === 'cloud') writePrefs(p); }
/* Cada bloque de trabajo terminado (o el tramo trabajado si terminas antes) queda registrado para Progreso */
function addSession(min, end, partial){ if (!(min >= 1)) return; const p = allProjects.find(x => x.id === F.pid);
  const rec = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), pid: p ? p.id : '', task: ($('fTask').value.trim() || 'Tarea sin nombre').slice(0, 80), start: Math.round(end - min*60000), end: Math.round(end), min: Math.round(min*10)/10 };
  if (partial) rec.partial = true;
  ST.sessions = ST.sessions.concat(rec); saveLocal(); renderHoy(); if (!$('v-progreso').hidden) renderStats();
  pushRec('sess', rec); }
function updateTreeRecord(id, patch){ const old = ST.trees.find(r => r.id === id); if (!old) return; const rec = { ...old, ...patch };
  Object.keys(rec).forEach(k => { if (rec[k] === undefined || rec[k] === '') delete rec[k]; });
  ST.trees = ST.trees.map(r => r.id === id ? rec : r); pushRec('trees', rec); }
function removeTreeRecord(id){ ST.trees = ST.trees.filter(r => r.id !== id); PEND.trees.delete(id); saveLocal(); refreshAll(); if (sync.mode === 'cloud' && sync.refs) sync.refs.treesCol.doc(id).delete().catch(onDbError); }
function addTreeRecord(rec){ ST.trees = ST.trees.concat(rec); ST.demo = false; pushRec('trees', rec); refreshAll(); }
function applyPrefsValues(){ const p = ST.prefs || {};
  if (p.clock && typeof p.clock === 'object') Object.assign(CK, p.clock); if (!FACES[CK.face]) CK.face = 'digital';
  G.on = !!p.google; if (['off', 'rest', 'all'].includes(p.island)) ISL.mode = p.island; if (Number.isFinite(p.goal)) F.goal = p.goal; M.cur = p.music && (p.music.list || p.music.v) ? p.music : null;
  if (typeof p.strict === 'boolean') { F.strict = p.strict; const cb = $('fStrict'); if (cb) cb.checked = p.strict; }
  if (!inProgress()) { let ch = false; ['work', 'rest', 'cycles'].forEach(k => { if (Number.isFinite(p[k]) && p[k] !== F[k]) { F[k] = p[k]; ch = true; } }); if (ch) resetFocus(); } }
function applyPrefs(){ applyPrefsValues(); renderClockCard(); renderFocus(); renderGoogle(); renderMusic(); renderHoy(); if (ST.prefs.theme && THEMES[ST.prefs.theme] && ST.prefs.theme !== theme) applyTheme(ST.prefs.theme); }

/* Bosque de ejemplo (solo en memoria) mientras no tengas árboles reales */
const showingDemo = () => !ST.trees.length && ST.demo;
function demoRecs(){ const r = rng32(99), names = ['Revisión', 'Borrador', 'Lectura', 'Repaso', 'Informe', 'Ideas', 'Práctica', 'Plan', 'Notas'], out = []; let k = 0;
  allProjects.forEach(p => { const n = 4 + Math.floor(r()*9); for (let i=0;i<n;i++) out.push({ id: 'demo' + (k++), pid: p.id, task: names[Math.floor(r()*names.length)] + ' ' + (i + 1), at: Date.now() - (n - i)*86400000, dead: r() < .06, young: r() < .12 ? .5 : 1, hours: 2, demo: true }); });
  return out; }
function updateEmpty(){ const el = $('emptyCard'); if (ST.trees.length || (store.get('bp-empty-off', false) && !ST.demo)) { el.hidden = true; return; } el.hidden = false;
  $('emptyTitle').textContent = ST.demo ? 'Esto es un bosque de ejemplo' : 'Tu bosque está vacío';
  $('emptyText').textContent = ST.demo ? 'No se guarda. Cuando completes tu primer pomodoro, aquí solo quedarán tus árboles reales.' : `Cada ${F.cycles} pomodoros completos nace un árbol con su propia celda. Se guarda solo y lo verás en todos tus dispositivos.`;
  $('demoBtn').textContent = ST.demo ? 'Ocultar el ejemplo' : 'Ver un bosque de ejemplo'; }
$('emptyX').addEventListener('click', () => { store.set('bp-empty-off', true); ST.demo = false; refreshAll(); });
$('demoBtn').addEventListener('click', () => { ST.demo = !ST.demo; refreshAll(); const c = scopeCenter(); flyTo(c.x, c.z, ST.demo ? 120 : 70); });

let forestDirty = true, demoCache = null;
const currentRecs = () => ST.trees.length ? ST.trees : ST.demo ? (demoCache || (demoCache = demoRecs())) : [];
/* El bosque 3D es lo más pesado: solo se reconstruye cuando la pestaña Bosque está a la vista */
function rebuild3D(){ forestDirty = false; syncTrees(currentRecs()); rebuildForest(); if (layoutSig() !== surroundSig) buildSurround(); }
function ensureTasksFromTrees(){ let changed = false;
  ST.trees.forEach(r => { const p = allProjects.find(x => x.id === r.pid); if (!p || taskOfRec(r) || !String(r.task || '').trim()) return; p.tasks.push({ id: r.tid || newId('k-'), name: String(r.task).slice(0, 80), after: '' }); changed = true; });
  if (changed) saveStructure(); }
function ensureTask(p, name, after){ const t = p.tasks.find(x => normTask(x.name) === normTask(name)); if (t) return t.id;
  const nt = { id: newId('k-'), name: name.slice(0, 80), after: after && p.tasks.some(x => x.id === after) ? after : '' }; p.tasks.push(nt); saveStructure(); renderTaskOpts(); return nt.id; }
function refreshAll(){
  ensureTasksFromTrees();
  if (!$('v-bosque').hidden) rebuild3D(); else forestDirty = true;
  updateStats(); renderAreaChips(); renderHoy(); updateEmpty(); if (!$('v-areas').hidden) renderAreas(); renderFocus(); }
let refreshT = 0, structDirty = false;
function setStructure(areas){
  DATA = areas.map(a => ({ id: a.id, name: a.name, color: a.color, cells: [], projMats: [], projects: (a.projects || []).map(p => ({ id: p.id, name: p.name, species: SPECIES[p.species] ? p.species : 'manzano', trees: [], tasks: (p.tasks || []).filter(t => t && t.id && t.name).map(t => ({ id: t.id, name: String(t.name).slice(0, 80), after: t.after || '' })) })) }));
  DATA.forEach(a => a.projects.forEach(p => { p.area = a; [p.fruit, p.fruitName] = FRUITS[p.species]; }));
  allProjects = DATA.flatMap(a => a.projects);
  if (state.area) state.area = DATA.find(a => a.id === state.area.id) || null; if (state.project) state.project = allProjects.find(p => p.id === state.project.id) || null;
  demoCache = null; makeLabels(); renderProjectSelect(); renderTaskOpts(); }
function scheduleRefresh(structChanged){ structDirty = structDirty || structChanged; clearTimeout(refreshT);
  refreshT = setTimeout(() => { if (structDirty) setStructure(ST.areas && ST.areas.length ? ST.areas : DEFAULT_AREAS); structDirty = false; refreshAll(); }, 40); }

function setSyncState(st, detail){
  const T = { connecting: ['Conectando con tu cuenta…', 'Conectando…', 'var(--muted)'], ok: ['Sincronizado en todos tus dispositivos', 'Activa', '#9fd39a'],
    slow: ['Sin conexión por ahora: se guarda en este dispositivo y se sube al volver la conexión', 'Esperando', '#f0c36a'],
    local: ['Modo de prueba: guardado solo en este dispositivo', 'Solo local', '#f0c36a'],
    error: ['No se pudo sincronizar' + (detail ? ': ' + detail : '') + '. Tus datos siguen guardados en este dispositivo.', 'Error', '#ff8a80'] }[st];
  $('syncLine').textContent = T[0]; $('syncText').textContent = T[0]; $('syncPill').textContent = T[1]; $('syncPill').style.color = T[2]; }
function onDbError(e){ const code = e && e.code;
  if (code === 'resource-exhausted') { toast('Se alcanzó el límite diario gratuito de la base de datos. Se guardará al reanudarse.'); setSyncState('error', 'límite diario'); return; }
  if (code === 'permission-denied' || code === 'unauthenticated') { setSyncState('error', 'permiso denegado'); return; }
  if (code === 'unavailable') { setSyncState('slow'); return; }
  setSyncState('error', 'el servicio no respondió'); }
function startCloud(uid){
  const base = cloud.userSpace(uid), forestRef = base.doc('forest'), prefsRef = base.doc('prefs'), treesCol = forestRef.collection('trees');
  const sessCol = base.doc('stats').collection('sessions');
  sync.refs = { forestRef, prefsRef, treesCol, sessCol }; sync.mode = 'cloud'; sync.uploaded = false; let sessUploaded = false;
  if (writeForest.dirty() && Array.isArray(ST.areas) && ST.areas.length) writeForest({ v: 1, areas: ST.areas });
  ['trees', 'sess'].forEach(k => [...PEND[k].keys()].forEach(id => { const r = recsOf(k).find(x => x.id === id); if (r) pushRec(k, r); else PEND[k].delete(id); }));
  if (writePrefs.dirty() && ST.prefs && Object.keys(ST.prefs).length) writePrefs(ST.prefs);
  const got = { forest: false, prefs: false, trees: false }; const timer = setTimeout(() => { if (!(got.forest && got.prefs && got.trees)) setSyncState('slow'); }, 10000);
  const settle = (k, snap) => { if (snap.metadata.fromCache) return; got[k] = true; if (got.forest && got.prefs && got.trees) { clearTimeout(timer); setSyncState('ok'); } };
  const fail = (e) => { clearTimeout(timer); onDbError(e); };
  sync.unsubs.push(forestRef.onSnapshot((snap) => {
    if (snap.exists) { const d = snap.data(); if (!writeForest.busy() && Array.isArray(d.areas) && d.areas.length && !same(d.areas, ST.areas)) { ST.areas = d.areas; saveLocal(); scheduleRefresh(true); } }
    else if (!snap.metadata.fromCache) { if (!ST.areas) ST.areas = structOut(); writeForest({ v: 1, areas: ST.areas }); }
    settle('forest', snap); }, fail));
  sync.unsubs.push(prefsRef.onSnapshot((snap) => {
    if (snap.exists) { const d = snap.data(); if (!writePrefs.busy() && !same(d, ST.prefs)) { ST.prefs = { ...d }; saveLocal(); applyPrefs(); } }
    else if (!snap.metadata.fromCache) { ST.prefs = curPrefs(); saveLocal(); writePrefs(ST.prefs); }
    settle('prefs', snap); }, fail));
  sync.unsubs.push(treesCol.onSnapshot((snap) => {
    const recs = withPending('trees', snap.docs.map(d => ({ ...d.data(), id: d.id })).filter(r => r && r.pid));
    if (!snap.metadata.fromCache && !sync.uploaded) { sync.uploaded = true; const have = new Set(recs.map(r => r.id));
      ST.trees.filter(r => !have.has(r.id) && !r.demo).forEach(r => { recs.push(r); treesCol.doc(r.id).set(r).catch(onDbError); }); }
    if (!same(recs.map(r => r.id).sort(), ST.trees.map(r => r.id).sort()) || recs.some(r => !same(r, ST.trees.find(x => x.id === r.id)))) { ST.trees = recs; saveLocal(); scheduleRefresh(false); }
    settle('trees', snap); }, fail));
  sync.unsubs.push(sessCol.where('end', '>=', keepFrom()).onSnapshot((snap) => {
    const recs = withPending('sess', snap.docs.map(d => ({ ...d.data(), id: d.id })).filter(r => r && r.end));
    if (!snap.metadata.fromCache && !sessUploaded) { sessUploaded = true; const have = new Set(recs.map(r => r.id));
      ST.sessions.filter(r => !have.has(r.id)).forEach(r => { recs.push(r); sessCol.doc(r.id).set(r).catch(onDbError); }); }
    if (!same(recs.map(r => r.id).sort(), ST.sessions.map(r => r.id).sort())) { ST.sessions = recs; saveLocal(); renderHoy(); if (!$('v-progreso').hidden) renderStats(); } }, fail));
}

/* ================= Google Calendar y Tasks (solo lectura de eventos; las tareas se pueden completar) ================= */
const G = { on: false, events: null, tasks: null, calErr: null, taskErr: null, loadedAt: 0, busy: false, err: '' };
const API_LINK = { calendar: 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com?project=bosque-8c47b', tasks: 'https://console.cloud.google.com/apis/library/tasks.googleapis.com?project=bosque-8c47b' };
const fmtT = (ms) => new Intl.DateTimeFormat('es', { hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
const fmtMin = (min) => { min = Math.round(min); const h = Math.floor(min/60), m = min % 60; return (h ? h + ' h' : '') + (h && m ? ' ' : '') + (m || !h ? m + ' min' : ''); };
function gConnect(){ G.err = ''; saveTimer(); gg.authorize(sync.email); }
async function gLoad(force){
  if (!gg.hasToken() || G.busy) return; if (!force && Date.now() - G.loadedAt < 300000) return;
  G.busy = true; G.err = ''; renderGoogle();
  const [ev, tk] = await Promise.allSettled([gg.granted.calendar ? gg.todayEvents() : Promise.resolve(null), gg.granted.tasks ? gg.openTasks() : Promise.resolve(null)]);
  G.events = ev.status === 'fulfilled' && ev.value ? ev.value.events : null; G.calErr = ev.status === 'rejected' ? ev.reason : null;
  G.tasks = tk.status === 'fulfilled' ? tk.value : null; G.taskErr = tk.status === 'rejected' ? tk.reason : null;
  G.loadedAt = Date.now(); G.busy = false; renderGoogle(); }
function focusOn(title){ if (inProgress()) { toast('Ya tienes un árbol creciendo: termínalo o suéltalo primero.'); location.hash = '#foco'; return; }
  $('fTask').value = String(title).slice(0, 80); resetFocus(); location.hash = '#foco'; }
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
function infoRow(text, btnLabel, onClick){ const row = el('div', 'row'); const g = el('div', 'grow'); g.append(el('p', 't2', text)); row.append(g);
  if (btnLabel) { const b = el('button', 'btn primary smallbtn', btnLabel); b.type = 'button'; b.addEventListener('click', onClick); row.append(b); } return row; }
function apiErrRow(err, which){
  if (err && err.code === 'api_disabled') { const row = el('div', 'row'); const g = el('div', 'grow');
    g.append(el('p', 't1', which === 'tasks' ? 'Falta activar Google Tasks en tu proyecto' : 'Falta activar Google Calendar en tu proyecto'), el('p', 't2', 'Abre el enlace con tu cuenta, toca «Habilitar» y luego vuelve y toca Actualizar.'));
    const a = el('a', 'btn smallbtn', 'Activar'); a.href = API_LINK[which]; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.style.cssText = 'display:inline-flex;align-items:center;text-decoration:none';
    row.append(g, a); return row; }
  if (err && err.code === 'no_token') return infoRow('El permiso de Google caducó (dura una hora).', 'Cargar de nuevo', gConnect);
  return infoRow('No se pudo leer de Google: ' + ((err && err.message) || 'error') + '.', 'Reintentar', () => gLoad(true)); }
function renderGoogle(){
  const has = gg.hasToken();
  $('gConnBtn').textContent = G.on ? 'Desconectar' : 'Conectar';
  $('gStatus').textContent = !G.on ? 'Se leen desde tu navegador; los eventos y tareas no se guardan en ningún sitio.' : has ? `Conectado · ${gg.granted.calendar ? 'Calendar' : ''}${gg.granted.calendar && gg.granted.tasks ? ' y ' : ''}${gg.granted.tasks ? 'Tasks' : ''}` : 'Conectado. En cada dispositivo se pide permiso de nuevo cada hora con un toque.';
  $('agRefresh').hidden = !has || G.busy;
  const list = $('agendaList'), rows = [];
  if (G.err) rows.push(infoRow(G.err + '.', 'Reintentar', gConnect));
  if (!G.on) rows.push(infoRow('Conecta Google Calendar y Google Tasks para ver aquí tu agenda y tus tareas de hoy. También verás los calendarios de iCloud u Outlook que suscribas en Google Calendar.', 'Conectar', gConnect));
  else if (!has) rows.push(infoRow('Toca para cargar tu agenda de Google. Por seguridad, el permiso dura una hora.', 'Cargar agenda', gConnect));
  else if (G.busy && !G.events) rows.push(infoRow('Cargando tu agenda…'));
  else if (G.calErr) rows.push(apiErrRow(G.calErr, 'calendar'));
  else if (!gg.granted.calendar) rows.push(infoRow('No diste permiso para leer tu calendario.', 'Dar permiso', gConnect));
  else if (G.events && !G.events.length) rows.push(infoRow('No tienes eventos hoy.'));
  else if (G.events) { const now = Date.now();
    G.events.forEach((e) => { const row = el('div', 'row agrow' + (!e.allDay && e.end < now ? ' past' : ''));
      const bar = el('span', 'bar'); bar.style.background = e.color;
      const g = el('div', 'grow'); g.append(el('p', 't1', e.title), el('p', 't2', `${e.cal}${e.allDay ? '' : ' · ' + fmtMin((e.end - e.start)/60000)}`));
      const b = el('button', 'btn smallbtn', 'Enfocar'); b.type = 'button'; b.addEventListener('click', () => focusOn(e.title));
      row.append(el('span', 'time', e.allDay ? 'Todo el día' : fmtT(e.start)), bar, g, b); rows.push(row); }); }
  list.replaceChildren(...rows);
  const showTasks = G.on && has && gg.granted.tasks; $('gtSection').hidden = !showTasks;
  if (showTasks) { const tl = $('gtaskList'), tr = [];
    if (G.taskErr) tr.push(apiErrRow(G.taskErr, 'tasks'));
    else if (!G.tasks) tr.push(infoRow('Cargando tus tareas…'));
    else if (!G.tasks.length) tr.push(infoRow('No tienes tareas pendientes en Google Tasks.'));
    else { const end = new Date(); end.setHours(23, 59, 59, 999);
      G.tasks.forEach((t) => { const row = el('div', 'row');
        const ck = el('button', 'agcheck'); ck.type = 'button'; ck.setAttribute('aria-label', 'Completar ' + t.title);
        ck.addEventListener('click', () => { ck.disabled = true; gg.completeTask(t).then(() => { G.tasks = G.tasks.filter(x => x !== t); renderGoogle(); toast('Tarea completada en Google Tasks.'); }).catch((e) => { ck.disabled = false; toast(e.code === 'no_token' ? 'El permiso caducó: toca «Cargar agenda».' : 'No se pudo completar la tarea.'); if (e.code === 'no_token') renderGoogle(); }); });
        const due = t.due ? (t.due <= end.getTime() ? (t.due < end.getTime() - 86400000 ? 'venció ' : 'vence hoy') + (t.due < end.getTime() - 86400000 ? fmtDate(t.due) : '') : 'vence ' + fmtDate(t.due)) : '';
        const g = el('div', 'grow'); g.append(el('p', 't1', t.title), el('p', 't2', t.listName + (due ? ' · ' + due : '')));
        const b = el('button', 'btn smallbtn', 'Enfocar'); b.type = 'button'; b.addEventListener('click', () => focusOn(t.title));
        row.append(ck, g, b); tr.push(row); }); }
    tl.replaceChildren(...tr); }
}
$('nBtn').addEventListener('click', askNotify);
$('reloadBtn').addEventListener('click', () => { saveTimer(); location.reload(); });
$('diagBox').addEventListener('toggle', renderDiag);
$('gConnBtn').addEventListener('click', () => { if (G.on) { gg.disconnect(); G.on = false; G.events = G.tasks = null; G.calErr = G.taskErr = null; savePrefs(); renderGoogle(); } else gConnect(); });
$('agRefresh').addEventListener('click', () => gLoad(true));

/* Tras entrar: recupera el pomodoro en marcha y, en modo estricto, pregunta si estuviste fuera mucho rato */
function afterRestore(){ const had = restoreTimer(); if (!had) resetFocus(); booted = true; saveTimer();
  const seen = +(store.get('bp-seen', 0)) || 0, away = seen ? (Date.now() - seen)/1000 : 0;
  if (had && F.strict && F.running && F.phase === 'work' && away > GRACE) { location.hash = '#foco'; guard('away', away); } }

/* ================= Progreso: tu foco del día, la semana, tus reuniones y tu bosque ================= */
const W = { events: null, at: 0, busy: false };
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const addDays = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };
/* Minutos ocupados por reuniones en un día (sin todo el día; solapes unidos) */
function busyMinutes(events, from, to){ const iv = (events || []).filter(e => !e.allDay && e.end > from && e.start < to).map(e => [Math.max(e.start, from), Math.min(e.end, to)]).sort((a, b) => a[0] - b[0]);
  let tot = 0, cs = -1, ce = -1; for (const [a, b] of iv) { if (a > ce) { if (ce > cs) tot += ce - cs; cs = a; ce = b; } else ce = Math.max(ce, b); } if (ce > cs) tot += ce - cs; return tot/60000; }
function loadWeekEvents(){ if (W.busy || !gg.hasToken() || !gg.granted.calendar || (W.at && Date.now() - W.at < 600000)) return;
  const d0 = dayStart(Date.now()); W.busy = true;
  gg.eventsBetween(addDays(d0, -6), addDays(d0, 1)).then((r) => { W.events = r.events; W.at = Date.now(); }).catch(() => {}).finally(() => { W.busy = false; if (!$('v-progreso').hidden) renderStats(); }); }
function streakDays(){ const days = new Set(ST.sessions.map(x => dayStart(x.end))); let d = dayStart(Date.now()); if (!days.has(d)) d = addDays(d, -1); let n = 0; while (days.has(d)) { n++; d = addDays(d, -1); } return n; }
function renderStats(){
  const now = Date.now(), d0 = dayStart(now), d1 = addDays(d0, 1), S7 = addDays(d0, -6);
  const fmtDay = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date()); $('stDate').textContent = fmtDay.charAt(0).toUpperCase() + fmtDay.slice(1);
  const todayS = ST.sessions.filter(x => x.end >= d0), mins = todayS.reduce((a, x) => a + (x.min || 0), 0), pct = Math.min(1, mins/F.goal);
  const evToday = (W.events || G.events || []).filter(e => e.start < d1 && e.end > d0), meetToday = (gg.hasToken() && (W.events || G.events)) ? busyMinutes(evToday, d0, d1) : null;
  /* Anillo de la meta */
  const C = 2*Math.PI*52; $('stRing').innerHTML = `<svg viewBox="0 0 120 120" width="120" height="120" aria-hidden="true"><circle cx="60" cy="60" r="52" fill="none" stroke="#1d1d1d" stroke-width="10"/><circle cx="60" cy="60" r="52" fill="none" stroke="#4ADE80" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C*(1 - pct)).toFixed(1)}" transform="rotate(-90 60 60)"/><text x="60" y="66" text-anchor="middle" font-family="Outfit, sans-serif" font-size="24" font-weight="700" fill="#F4F1E6">${Math.round(pct*100)}%</text></svg>`;
  $('stToday').textContent = fmtMin(mins); $('stGoal').textContent = `de ${fmtMin(F.goal)} de meta`;
  const st = streakDays();
  $('stFacts').replaceChildren(...[[plural(todayS.length, 'bloque', 'bloques'), 'hoy'], [plural(st, 'día', 'días'), 'seguidos'], [meetToday == null ? '—' : fmtMin(meetToday), 'en tu agenda hoy']].map(([a, b]) => { const d = el('div', 'stfact'); d.append(el('b', null, a), el('span', null, b)); return d; }));
  /* Línea del día: agenda y foco */
  const tl = $('stTimeline'), items = [...todayS.map(x => ({ s: x.start, e: x.end, kind: 'foco', title: x.task })), ...evToday.filter(e => !e.allDay).map(e => ({ s: e.start, e: e.end, kind: 'agenda', title: e.title, color: e.color }))];
  let h0 = 7, h1 = 22; items.forEach(it => { h0 = Math.min(h0, new Date(Math.max(it.s, d0)).getHours()); h1 = Math.max(h1, Math.ceil((Math.min(it.e, d1) - d0)/3600000)); });
  const t0 = d0 + h0*3600000, span = (h1 - h0)*3600000, pos = (t) => Math.max(0, Math.min(100, (t - t0)/span*100));
  const lane = (kind, label) => { const row = el('div', 'tlrow'); row.append(el('span', 'tllab', label)); const tr = el('div', 'tltrack');
    items.filter(i => i.kind === kind).forEach(i => { const b = el('div', 'tlblk ' + kind); b.style.left = pos(i.s) + '%'; b.style.width = Math.max(.8, pos(i.e) - pos(i.s)) + '%'; if (i.color) b.style.background = i.color; b.title = i.title; tr.append(b); });
    if (now >= t0 && now <= t0 + span) { const n = el('div', 'tlnow'); n.style.left = pos(now) + '%'; tr.append(n); } row.append(tr); return row; };
  const axis = el('div', 'tlaxis'); for (let h = h0; h <= h1; h += (h1 - h0 > 12 ? 3 : 2)) { const t = el('span', null, String(h)); t.style.left = ((h - h0)/(h1 - h0)*100) + '%'; axis.append(t); }
  tl.replaceChildren(lane('agenda', 'Agenda'), lane('foco', 'Foco'), axis);
  $('stTlNote').textContent = !gg.hasToken() ? (G.on ? 'Toca «Cargar agenda» en Hoy para ver tu agenda aquí.' : 'Conecta Google Calendar en Hoy para ver tu agenda junto a tu foco.') : !todayS.length ? 'Cuando completes un bloque de foco aparecerá en verde.' : '';
  /* Últimos 7 días */
  const days = Array.from({ length: 7 }, (_, i) => addDays(S7, i)).map(ds => { const de = addDays(ds, 1); return { ds, focus: ST.sessions.filter(x => x.end >= ds && x.end < de).reduce((a, x) => a + (x.min || 0), 0), meet: W.events ? busyMinutes(W.events, ds, de) : null }; });
  const max = Math.max(F.goal, ...days.map(d => Math.max(d.focus, d.meet || 0)), 30), wk = $('stWeek');
  const cols = el('div', 'wkcols'); const goalLine = el('div', 'wkgoal'); goalLine.style.setProperty('--r', (F.goal/max).toFixed(3)); goalLine.append(el('span', null, 'meta')); cols.append(goalLine);
  days.forEach(d => { const c = el('div', 'wkcol' + (d.ds === d0 ? ' today' : '')); const bars = el('div', 'wkbars');
    const f = el('div', 'wkbar foco'); f.style.height = (d.focus/max*100) + '%'; f.title = `Foco: ${fmtMin(d.focus)}`; bars.append(f);
    if (d.meet != null) { const m = el('div', 'wkbar agenda'); m.style.height = (d.meet/max*100) + '%'; m.title = `Agenda: ${fmtMin(d.meet)}`; bars.append(m); }
    c.append(el('span', 'wkval', d.focus ? fmtMin(d.focus).replace(' min', 'm').replace(' h', 'h') : ''), bars, el('span', 'wkday', new Intl.DateTimeFormat('es', { weekday: 'short' }).format(new Date(d.ds)).replace('.', ''))); cols.append(c); });
  wk.replaceChildren(cols);
  const wFocus = days.reduce((a, d) => a + d.focus, 0), wMeet = W.events ? days.reduce((a, d) => a + d.meet, 0) : null;
  $('stWeekNote').textContent = `Esta semana: ${fmtMin(wFocus)} de foco` + (wMeet != null ? ` y ${fmtMin(wMeet)} ocupados en tu agenda.` : '.') + (W.events ? '' : gg.hasToken() ? ' Cargando tu agenda…' : ' Conecta Google Calendar para comparar con tu agenda.');
  /* Por área */
  const weekS = ST.sessions.filter(x => x.end >= S7), byArea = DATA.map(a => ({ a, m: weekS.filter(x => a.projects.some(p => p.id === x.pid)).reduce((s, x) => s + (x.min || 0), 0) })).filter(x => x.m > 0).sort((x, y) => y.m - x.m);
  const amax = Math.max(1, ...byArea.map(x => x.m));
  $('stAreas').replaceChildren(...(byArea.length ? byArea.map(({ a, m }) => { const row = el('div', 'row arow'); const g = el('div', 'grow'); g.append(el('p', 't1', a.name)); const tr = el('div', 'abar'); const fill = el('span'); fill.style.width = (m/amax*100) + '%'; fill.style.background = a.color; tr.append(fill); g.append(tr); row.append(g, el('span', 'aval', fmtMin(m))); return row; })
    : [infoRow('Todavía no hay bloques de foco esta semana.')]));
  /* Bosque */
  const alive = ST.trees.filter(t => !t.dead), young = alive.filter(t => (t.young ?? 1) < 1).length, dead = ST.trees.length - alive.length, totalMin = ST.sessions.reduce((a, x) => a + (x.min || 0), 0);
  $('stForest').replaceChildren(...[[String(alive.length - young), 'árboles adultos'], [String(young), 'árboles jóvenes'], [String(dead), 'árboles secos'], [fmtMin(totalMin), `de foco (${KEEP_DAYS} días)`]].map(([a, b]) => { const d = el('div', 'stfact'); d.append(el('b', null, a), el('span', null, b)); return d; }));
  loadWeekEvents(); }

/* ================= Tareas: crear, renombrar, «complementa a», borrar ================= */
const TK = { pid: null, id: null, confirmDel: false };
const descendants = (p, id) => { const out = new Set([id]); let grew = true; while (grew) { grew = false; p.tasks.forEach(t => { if (t.after && out.has(t.after) && !out.has(t.id)) { out.add(t.id); grew = true; } }); } return out; };
function openTaskEditor(pid, id){ const p = allProjects.find(x => x.id === pid); if (!p) return; const t = id ? p.tasks.find(x => x.id === id) : null; TK.pid = pid; TK.id = id; TK.confirmDel = false;
  $('kTitle').textContent = t ? 'Tarea' : 'Nueva tarea'; $('kProj').textContent = `${p.area.name} · ${p.name}`; $('kName').value = t ? t.name : '';
  const blocked = t ? descendants(p, t.id) : new Set();
  $('kAfter').replaceChildren(Object.assign(document.createElement('option'), { value: '', textContent: 'Ninguna (tarea independiente)' }), ...p.tasks.filter(x => !blocked.has(x.id)).map(x => Object.assign(document.createElement('option'), { value: x.id, textContent: x.name })));
  $('kAfter').value = t && t.after ? t.after : '';
  const n = t ? ST.trees.filter(r => r.pid === pid && taskOfRec(r) === t).length : 0; $('kInfo').textContent = t ? plural(n, 'árbol', 'árboles') + ' en esta tarea.' : '';
  $('kDel').hidden = !t || n > 0; $('kDel').textContent = 'Borrar tarea'; $('kFocus').hidden = !t; $('taskDlg').hidden = false; $('kName').focus(); }
$('kSave').addEventListener('click', () => { const p = allProjects.find(x => x.id === TK.pid); if (!p) return; const name = $('kName').value.trim().slice(0, 80); if (!name) { $('kName').focus(); return; }
  const after = $('kAfter').value;
  if (TK.id) { const t = p.tasks.find(x => x.id === TK.id); const old = t.name; t.name = name; t.after = after;
    ST.trees.filter(r => r.pid === p.id && (r.tid === t.id || (!r.tid && normTask(r.task) === normTask(old)))).forEach(r => updateTreeRecord(r.id, { tid: t.id, task: name })); }
  else if (!p.tasks.some(x => normTask(x.name) === normTask(name))) p.tasks.push({ id: newId('k-'), name, after });
  saveStructure(); $('taskDlg').hidden = true; refreshAll(); renderTaskOpts(); });
$('kFocus').addEventListener('click', () => { const p = allProjects.find(x => x.id === TK.pid), t = p && p.tasks.find(x => x.id === TK.id); if (!t) return;
  if (inProgress()) { toast('Ya tienes un árbol creciendo: termínalo o suéltalo primero.'); return; }
  $('taskDlg').hidden = true; $('fProject').value = p.id; $('fTask').value = t.name; resetFocus(); renderTaskOpts(); location.hash = '#foco'; route(); toast(`Pulsa Iniciar para enfocarte en «${t.name}».`); });
$('kDel').addEventListener('click', () => { if (!TK.confirmDel) { TK.confirmDel = true; $('kDel').textContent = '¿Seguro? Toca otra vez'; return; }
  const p = allProjects.find(x => x.id === TK.pid); if (!p) return; p.tasks.forEach(x => { if (x.after === TK.id) x.after = ''; }); p.tasks = p.tasks.filter(x => x.id !== TK.id);
  saveStructure(); $('taskDlg').hidden = true; refreshAll(); renderTaskOpts(); });
$('kClose').addEventListener('click', () => { $('taskDlg').hidden = true; });
$('taskDlg').addEventListener('click', (e) => { if (e.target === e.currentTarget) $('taskDlg').hidden = true; });

/* ================= Árboles: nota y carita al terminar, editar, leer la nota, lista ================= */
const MOODS = [['🤩', 'Increíble'], ['😊', 'Bien'], ['🙂', 'Normal'], ['😐', 'Regular'], ['😕', 'Difícil'], ['😫', 'Agotador']];
function moodPicker(box, cur, onPick){ box.replaceChildren(...MOODS.map(([e, label]) => { const b = el('button', 'mood', e); b.type = 'button'; b.title = label; b.setAttribute('aria-label', label);
  b.setAttribute('aria-pressed', e === cur ? 'true' : 'false'); b.addEventListener('click', () => { const v = b.getAttribute('aria-pressed') === 'true' ? '' : e; box.querySelectorAll('.mood').forEach(x => x.setAttribute('aria-pressed', x === b && v ? 'true' : 'false')); onPick(v); }); return b; })); }
const recById = (id) => ST.trees.find(r => r.id === id);
const projOf = (r) => allProjects.find(p => p.id === r.pid);
const treeState = (r) => r.dead ? 'Árbol seco' : (r.young ?? 1) < 1 ? `Árbol joven (${Math.round((r.young ?? 1)*100)} %)` : 'Árbol adulto';
/* Al nacer un árbol: cómo te fue, nota y seguir con la misma tarea */
const DN = { id: null, mood: '' };
function openDone(id, kind, pr, linked){ const r = recById(id); if (!r) return; DN.id = id; DN.mood = '';
  $('dTitle').textContent = kind === 'young' ? 'Árbol joven plantado' : '¡Nació un árbol!';
  $('dSub').textContent = `«${r.task}» · ${projOf(r) ? projOf(r).name : ''}` + (linked ? ' · unido por raíces a los anteriores de esta tarea' : '') + (kind === 'young' ? ` · ${Math.round(pr*100)} % del objetivo` : '');
  moodPicker($('dMoods'), '', (v) => { DN.mood = v; }); $('dNote').value = ''; $('doneDlg').hidden = false; }
function saveDone(){ const r = recById(DN.id); if (!r) return; const note = $('dNote').value.trim().slice(0, 500); if (note || DN.mood) { updateTreeRecord(DN.id, { note, mood: DN.mood }); refreshAll(); } $('doneDlg').hidden = true; }
$('dMore').addEventListener('click', () => { saveDone(); location.hash = '#foco'; route(); if (!F.running) $('fStart').click(); toast('Sigues con la misma tarea: el próximo árbol nacerá unido a este.'); });
$('dForest').addEventListener('click', () => { const id = DN.id; saveDone(); goToTree(id); });
$('dSkip').addEventListener('click', () => { const id = DN.id; $('doneDlg').hidden = true; goToTree(id); });
/* Editar un árbol */
const TE = { id: null, mood: '', confirmDel: false };
function openTreeEditor(id){ const r = recById(id); if (!r) return; TE.id = id; TE.mood = r.mood || ''; TE.confirmDel = false; $('tDel').textContent = 'Borrar árbol';
  const n = ST.trees.filter(x => gkeyOf(x) === gkeyOf(r)).length;
  $('tMeta').textContent = `${treeState(r)} · ${nf(1).format(r.hours || 0)} h de foco · ${fmtDate(r.at)}` + (n > 1 ? ` · unido por raíces a ${plural(n - 1, 'árbol', 'árboles')}` : '');
  $('tNote').value = r.note || '';
  $('tProj').replaceChildren(...DATA.map(a => { const og = document.createElement('optgroup'); og.label = a.name; og.append(...a.projects.map(p => Object.assign(document.createElement('option'), { value: p.id, textContent: p.name }))); return og; }));
  $('tProj').value = r.pid; fillTreeTasks(r.pid, (taskOfRec(r) || {}).id); $('tGroupHint').hidden = true;
  moodPicker($('tMoods'), TE.mood, (v) => { TE.mood = v; }); $('treeDlg').hidden = false; }
function fillTreeTasks(pid, tid){ const p = allProjects.find(x => x.id === pid), tasks = p ? p.tasks : [];
  $('tTaskSel').replaceChildren(...tasks.map(t => Object.assign(document.createElement('option'), { value: t.id, textContent: t.name })), Object.assign(document.createElement('option'), { value: '__new', textContent: '+ Nueva tarea…' }));
  $('tTaskSel').value = tid && tasks.some(t => t.id === tid) ? tid : (tasks[0] ? tasks[0].id : '__new'); $('tTask').hidden = $('tTaskSel').value !== '__new'; $('tTask').value = ''; }
$('tProj').addEventListener('change', () => fillTreeTasks($('tProj').value, null));
$('tTaskSel').addEventListener('change', () => { $('tTask').hidden = $('tTaskSel').value !== '__new'; if (!$('tTask').hidden) $('tTask').focus(); });
$('tSave').addEventListener('click', () => { const r = recById(TE.id); if (!r) return; const pid = $('tProj').value || r.pid, p = allProjects.find(x => x.id === pid);
  let tid = $('tTaskSel').value, task = r.task;
  if (p) { if (tid === '__new') { const nm = $('tTask').value.trim().slice(0, 80); if (!nm) { $('tTask').focus(); return; } tid = ensureTask(p, nm, ''); }
    const t = p.tasks.find(x => x.id === tid); if (t) task = t.name; }
  updateTreeRecord(TE.id, { pid, tid, task, note: $('tNote').value.trim().slice(0, 500), mood: TE.mood }); refreshAll(); $('treeDlg').hidden = true; toast('Árbol actualizado.'); if (!$('treesDlg').hidden) renderTreesList(); });
$('tCont').addEventListener('click', () => { const r = recById(TE.id); if (!r) return; if (inProgress()) { toast('Ya tienes un árbol creciendo: termínalo o suéltalo primero.'); return; }
  $('treeDlg').hidden = true; $('treesDlg').hidden = true; $('fProject').value = r.pid; $('fTask').value = r.task; resetFocus(); location.hash = '#foco'; route();
  toast(`Listo: pulsa Iniciar para seguir con «${r.task}». El próximo árbol nacerá unido a este.`); });
$('tDel').addEventListener('click', () => { if (!TE.confirmDel) { TE.confirmDel = true; $('tDel').textContent = '¿Seguro? Toca otra vez para borrar'; return; }
  removeTreeRecord(TE.id); $('treeDlg').hidden = true; toast('Árbol borrado.'); if (!$('treesDlg').hidden) renderTreesList(); });
$('tClose').addEventListener('click', () => { $('treeDlg').hidden = true; });
/* Leer la nota */
function openNote(id){ const r = recById(id); if (!r) return; TE.id = id; $('nEmoji').textContent = r.mood || '📝'; $('nTask').textContent = r.task;
  $('nMeta').textContent = `${projOf(r) ? projOf(r).name + ' · ' : ''}${fmtDate(r.at)} · ${nf(1).format(r.hours || 0)} h de foco`; $('nText').textContent = r.note || 'Sin nota escrita.'; $('noteDlg').hidden = false; }
$('nEdit').addEventListener('click', () => { $('noteDlg').hidden = true; openTreeEditor(TE.id); });
$('nClose').addEventListener('click', () => { $('noteDlg').hidden = true; });
/* Lista de árboles */
function renderTreesList(){ const list = [...ST.trees].sort((a, b) => b.at - a.at);
  $('treesList').replaceChildren(...(list.length ? list.map(r => { const row = el('button', 'row trow'); row.type = 'button'; const p = projOf(r);
    const g = el('span', 'grow'); g.append(el('span', 't1', r.task), el('span', 't2', `${p ? p.name + ' · ' : ''}${fmtDate(r.at)} · ${treeState(r)}`));
    row.append(el('span', 'temoji', r.mood || (r.dead ? '🥀' : '🌳')), g); row.addEventListener('click', () => openTreeEditor(r.id)); return row; }) : [infoRow('Todavía no tienes árboles.')])); }
$('stTrees').addEventListener('click', () => { renderTreesList(); $('treesDlg').hidden = false; });
$('treesClose').addEventListener('click', () => { $('treesDlg').hidden = true; });
['doneDlg', 'treeDlg', 'noteDlg', 'treesDlg'].forEach(idd => $(idd).addEventListener('click', (e) => { if (e.target === e.currentTarget && idd !== 'doneDlg') $(idd).hidden = true; }));

/* ================= Música para concentrarte (YouTube Music / YouTube) ================= */
const M = { cur: null };
function parseMusic(url){ try { const u = new URL(String(url).trim()); if (!/(^|\.)youtube\.com$|^youtu\.be$/.test(u.hostname)) return null;
  const list = u.searchParams.get('list'), v = u.hostname === 'youtu.be' ? u.pathname.slice(1) : u.searchParams.get('v'), vOk = v && /^[\w-]{11}$/.test(v) ? v : null;
  if (list && /^[\w-]{10,80}$/.test(list)) return { list, v: vOk }; if (vOk) return { v: vOk }; return null; } catch (e) { return null; } }
const musicOpenUrl = (m) => m.list ? `https://music.youtube.com/playlist?list=${encodeURIComponent(m.list)}` : `https://music.youtube.com/watch?v=${encodeURIComponent(m.v)}`;
const musicEmbedUrl = (m) => (m.list ? `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(m.list)}` : `https://www.youtube-nocookie.com/embed/${encodeURIComponent(m.v)}`) + (m.list ? '&' : '?') + 'autoplay=1&playsinline=1&rel=0';
function renderMusic(){ $('mLabel').textContent = M.cur ? (M.cur.label || 'Tu música') : 'Música para concentrarte';
  const has = !!M.cur; $('mHas').hidden = !has; $('mEdit').hidden = has && !M.editing; if (has) { $('mName').textContent = M.cur.label || 'Tu música'; $('mOpen').href = musicOpenUrl(M.cur); } $('mErr').textContent = ''; }
function setMusic(m, label){ M.cur = m ? { ...m, label: (label || '').slice(0, 60) || 'Tu música' } : null; M.editing = false; savePrefs(); renderMusic(); }
$('mChip').addEventListener('click', () => { M.editing = !M.cur; renderMusic(); $('musicDlg').hidden = false; });
$('mClose').addEventListener('click', () => { $('musicDlg').hidden = true; });
$('musicDlg').addEventListener('click', (e) => { if (e.target === e.currentTarget) $('musicDlg').hidden = true; });
$('mChange').addEventListener('click', () => { M.editing = true; renderMusic(); $('mUrl').value = ''; $('mUrl').focus(); });
$('mSave').addEventListener('click', () => { const m = parseMusic($('mUrl').value); if (!m) { $('mErr').textContent = 'Ese enlace no es de YouTube Music ni de YouTube. Copia el enlace con «Compartir → Copiar enlace».'; return; } setMusic(m, $('mNameIn').value.trim() || 'Mi playlist de concentración'); });
$('mPreset').addEventListener('click', () => setMusic({ v: 'jfKfPfyJRdk' }, 'Lofi Girl · radio 24/7'));
$('mOpen').addEventListener('click', () => { awayExempt = true; $('musicDlg').hidden = true; });
$('mHere').addEventListener('click', () => { if (!M.cur) return; $('mFrame').src = musicEmbedUrl(M.cur); $('miniPlayer').hidden = false; document.documentElement.classList.add('has-player'); $('musicDlg').hidden = true; mainSvg = ''; renderFocus(); });
$('mStop').addEventListener('click', () => { $('mFrame').src = 'about:blank'; $('miniPlayer').hidden = true; document.documentElement.classList.remove('has-player'); mainSvg = ''; renderFocus(); });

/* ================= Isla dinámica (iPhone): temporizador del sistema mediante un atajo ================= */
/* Las apps web no pueden crear Live Activities propias. El temporizador del iPhone sí sale en la isla dinámica
   y suena aunque el teléfono esté bloqueado; la app lo inicia con el atajo «Temporizador Bosque». */
const ISL = { mode: 'off', name: 'Temporizador Bosque' };
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
function runIslandShortcut(min){ awayExempt = true; location.href = `shortcuts://run-shortcut?name=${encodeURIComponent(ISL.name)}&input=text&text=${encodeURIComponent(String(min))}`; }
function islandTimer(ph){ if (!isIOS() || ISL.mode === 'off' || (ISL.mode === 'rest' && ph !== 'rest')) return; runIslandShortcut(Math.max(1, Math.ceil(F.remaining/60))); }
function renderIsland(){ const row = $('islandBox'); if (!row) return; row.hidden = !isIOS(); $('islandMode').value = ISL.mode; }
$('islandMode').addEventListener('change', (e) => { ISL.mode = e.target.value; savePrefs(); renderIsland(); });
$('islandTest').addEventListener('click', () => runIslandShortcut(1));

/* ================= Instalar la app en este dispositivo ================= */
let installEvt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; renderInstall(); });
addEventListener('appinstalled', () => { installEvt = null; renderInstall(); });
function renderInstall(){ const t = $('instText'), b = $('instBtn'); if (!t) return; const ua = navigator.userAgent, sa = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1), mac = /Macintosh/.test(ua) && !ios, safari = /Safari/.test(ua) && !/Chrome|CriOS|Edg|FxiOS|Firefox/.test(ua);
  b.hidden = !installEvt || sa;
  t.textContent = sa ? 'Ya está instalada aquí: abre al instante, funciona sin conexión y se actualiza sola.'
    : installEvt ? 'Instálala para abrirla como una app, más rápida y sin conexión.'
    : ios ? 'En Safari: botón Compartir → «Añadir a pantalla de inicio».'
    : mac && safari ? 'En Safari: menú Archivo → «Añadir al Dock».'
    : /Firefox/.test(ua) ? 'Firefox no instala apps web: ábrela en Chrome, Edge o Safari para instalarla.'
    : 'En Chrome o Edge: menú ⋮ → «Instalar Bosque» (o el icono de instalar en la barra de direcciones).'; }
$('instBtn').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); try { await installEvt.userChoice; } catch (e) {} installEvt = null; renderInstall(); });

/* ================= Diagnóstico (Cuentas) ================= */
function safeAreas(){ const p = document.createElement('div'); p.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
  document.body.appendChild(p); const c = getComputedStyle(p), r = [c.paddingTop, c.paddingBottom].map(v => Math.round(parseFloat(v) || 0)); p.remove(); return r; }
function renderDiag(){ const el = $('diagText'); if (!el) return; const [st, sb] = safeAreas(), vv = window.visualViewport;
  const sa = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const lines = [`Versión: ${APP_VERSION}`, `Pantalla: ${screen.width}×${screen.height} · Ventana: ${innerWidth}×${innerHeight}${vv ? ` · Visible: ${Math.round(vv.width)}×${Math.round(vv.height)} (+${Math.round(vv.offsetTop)})` : ''}`,
    `Zona segura: arriba ${st} · abajo ${sb} · App de inicio: ${sa ? 'sí' : 'no'} · Ajuste barra: ${document.documentElement.classList.contains('short-view') ? 'sí' : 'no'}`,
    `Barra: ${Math.round($('v-hoy').closest('.app').querySelector('.tabs').getBoundingClientRect().bottom)} · Actualizador: ${navigator.serviceWorker && navigator.serviceWorker.controller ? 'activo' : 'no'}`,
    ERRS.length ? 'Errores:\n' + ERRS.join('\n') : 'Errores: ninguno'];
  el.textContent = lines.join('\n'); }
addEventListener('resize', renderDiag);

/* ================= Entrada con Google ================= */
const gate = $('gate');
function showGate(msg, busy){ gate.hidden = false; $('gMsg').textContent = msg || ''; $('gSignIn').disabled = !!busy; $('gSignIn').hidden = !!busy; }
$('gSignIn').addEventListener('click', async () => { $('gMsg').textContent = 'Abriendo Google…'; $('gSignIn').disabled = true;
  try { await cloud.signIn(); } catch (e) { const c = e && e.code;
    $('gMsg').textContent = c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request' ? 'Se cerró la ventana de Google antes de terminar.' : c === 'auth/unauthorized-domain' ? 'Este dominio no está autorizado en Firebase (Authentication → Settings → Authorized domains).' : 'No se pudo iniciar sesión. Inténtalo de nuevo.'; }
  $('gSignIn').disabled = false; });
$('signOutBtn').addEventListener('click', async () => {
  if (inProgress() && !confirmSignOut()) return;
  sync.unsubs.forEach(u => { try { u(); } catch (e) {} }); sync.unsubs = [];
  try { localStorage.removeItem(LOCAL_KEY); setDirty('forest', false); setDirty('prefs', false); } catch (e) {}
  gg.disconnect(); await cloud.signOutAndWipe(); location.hash = ''; location.reload(); });
function confirmSignOut(){ toast('Termina o suelta el árbol que está creciendo antes de cerrar sesión.'); return false; }
function enterAs(user){
  LOCAL_KEY = 'bp-local-v1:' + user.uid; sync.uid = user.uid;
  ST.areas = null; ST.trees = []; ST.sessions = []; ST.prefs = {}; loadLocal(); applyPrefsValues();
  if (ST.prefs.theme && THEMES[ST.prefs.theme] && ST.prefs.theme !== theme) applyTheme(ST.prefs.theme);
  setStructure(ST.areas && ST.areas.length ? ST.areas : DEFAULT_AREAS); afterRestore(); refreshAll(); renderClockCard();
  $('acctRow').hidden = false; sync.email = user.email || ''; $('acctName').textContent = user.displayName || 'Cuenta de Google';
  gate.hidden = true; setSyncState('connecting'); startCloud(user.uid); renderMusic();
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) {}
  if (G_RETURN && G_RETURN.ok) { G.on = true; savePrefs(); }
  if (G_RETURN && G_RETURN.error && G_RETURN.error !== 'state') toast(G_RETURN.error === 'access_denied' ? 'No diste permiso en Google. Puedes intentarlo de nuevo en Hoy.' : 'Google no pudo conectar: ' + G_RETURN.error);
  G_RETURN = null; renderGoogle(); if (!$('v-hoy').hidden) gLoad(true); }

/* ================= Arranque ================= */
let G_RETURN = gg.consumeRedirect(); gg.restoreToken();
setStructure(DEFAULT_AREAS); resetFocus(); refreshAll(); applyTheme(theme, true); renderClockCard(); route();
const EMU = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has('emu');
const CONFIG = EMU ? { apiKey: 'demo-key', authDomain: 'localhost', projectId: 'demo-bosque', appId: 'demo' } : FIREBASE_CONFIG;
if (!CONFIG) { loadLocal(); applyPrefsValues(); setStructure(ST.areas && ST.areas.length ? ST.areas : DEFAULT_AREAS); afterRestore(); refreshAll(); setSyncState('local'); }
else {
  showGate('Comprobando tu sesión…', true); setTimeout(() => { if (!gate.hidden && $('gSignIn').hidden) showGate('Si no avanza, toca Entrar con Google.', false); }, 8000);
  cloud.init(CONFIG, EMU);
  if (EMU) window.__emuSignIn = (email) => cloud.emuSignIn(email);
  let entered = false;
  cloud.onUser((user) => { if (user && !entered) { entered = true; enterAs(user); } else if (!user) { if (entered) location.reload(); else showGate('', false); } });
}
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => { reg.update().catch(() => {}); document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); }); }).catch(() => {});
  /* Cuando se instala una versión nueva, recarga una vez para no mezclar versiones (el pomodoro se conserva) */
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!hadController || sessionStorage.getItem('bp-reloaded') === APP_VERSION) return; try { sessionStorage.setItem('bp-reloaded', APP_VERSION); } catch (e) {} saveTimer(); location.reload(); });
}
