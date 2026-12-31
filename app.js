import * as T from './vendor/three.js';
const $ = q => document.querySelector(q), el = (t, p = {}) => Object.assign(document.createElement(t), p);
const VERSIONS = {
  today: {tab: 'Today', title: 'The house today', text: 'Three bedrooms, with the garage and a studio downstairs.', list: ['Double garage and studio on the lower level', 'Study beside the living room', 'Wood heater in the dining area']},
  a: {tab: 'A', title: 'Plan A: a bedroom on each level', text: 'The garage becomes living space. No extension.', list: ['5 bedrooms: 4 up, 1 down', 'Second living room downstairs, 20 m²', 'Work study downstairs behind its own lobby', 'New stair from the old study', 'Dining table for 8, wood heater removed', 'Carport for 2 cars']},
  b: {tab: 'B', title: 'Plan B: work study up, two bedrooms down', text: 'The garage becomes two bedrooms and a second living room.', list: ['5 bedrooms: 3 up, 2 down', 'Second living room downstairs, 18 m², through a wide opening', 'Work study upstairs with a garden window', 'New stair from the old study', 'Dining table for 8, wood heater removed', 'Carport for 2 cars']},
  c: {tab: 'C', title: 'Plan C: garage remodel plus a family room', text: 'The garage is converted and a family room is added at the back.', list: ['5 bedrooms: 3 up, 2 down', 'New 36 m² family room opening to a longer deck', 'Balcony continues around the family room', 'Work study and kids’ lounge downstairs', 'Laundry stays upstairs', 'Carport for 2 cars']}};
const canvas = $('#view'), hash = () => location.hash.slice(1).split('/');
let gl; try { gl = new T.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance'}); } catch { say('This device can’t show the 3D views. The floor plans still work.'); }
let ver, mode = 'walk', here, tour, yaw = 0, pitch = 0, zoom = 1, dirty = true, level = 'main', drawing = false, fly = false, cut = 'whole';
const tours = {}, v3 = (x, y, z) => new T.Vector3(x, z, -y);      // Blender (x along the house, y to the rear, z up) to three.js
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
function say(t) { $('#msg').textContent = t || ''; $('#msg').hidden = !t; }
const press = (box, on) => box.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', on(b)));

// ---- Files: everything small is fetched before the tour opens, sharp photos follow ----
const files = new Map(), pics = new Map();
function get(url) {                                                 // one download per file; null when it doesn't exist
  if (!files.has(url)) files.set(url, (async () => { for (let n = 0; ; n++) try { const r = await fetch(url); if (r.status === 404) return null; if (!r.ok) throw Error(r.status); return await r.blob(); } catch (e) { if (n > 1) { files.delete(url); return null; } await new Promise(r => setTimeout(r, 700 * (n + 1))); } })());
  return files.get(url); }
async function pic(url) { if (!pics.has(url)) { const b = await get(url); if (!b) return ''; pics.set(url, URL.createObjectURL(b)); } return pics.get(url); }
async function pool(list, width, step) { list = [...list]; await Promise.all(Array.from({length: width}, async () => { while (list.length) { await get(list.shift()); step?.(); } })); }
async function preload() {
  await Promise.all(Object.keys(VERSIONS).map(async v => { const b = await get(`data/${v}/tour.json`); if (b) tours[v] = JSON.parse(await b.text()); }));
  const all = new Set(); for (const [v, t] of Object.entries(tours)) { all.add(`data/${v}/model.glb`).add(`data/${v}/map-main.webp`).add(`data/${v}/map-lower.webp`); for (const p of Object.values(t.points)) all.add(`data/${p.img}-lo.webp`); }
  let n = 0; const bar = $('#load i'), txt = $('#load span'); await pool(all, 8, () => { const f = ++n / all.size; bar.style.width = f * 100 + '%'; txt.textContent = `Loading rooms and 3D models, ${Math.round(f * 100)}%`; }); }
async function sharpen() {                                          // this version first, then the rest
  if (navigator.connection?.saveData || maxTex < 4096) return; const order = [ver, ...Object.keys(VERSIONS).filter(v => v !== ver)], all = new Set(order.flatMap(v => Object.values(tours[v]?.points || {}).map(p => `data/${p.img}.webp`)));
  let n = 0; const s = $('#sharp'); s.hidden = false; await pool(all, 3, () => s.textContent = `Loading sharp photos, ${++n} of ${all.size}`); s.hidden = true; }

// ---- 360 photos -----------------------------------------------------------
const pano = new T.Scene(), cam = new T.PerspectiveCamera(70, 1, .05, 300), ball = new T.SphereGeometry(50, 64, 40); ball.scale(-1, 1, 1); ball.rotateY(-Math.PI / 2);
const cache = new Map(), maxTex = gl?.capabilities.maxTextureSize || 0;
let front, token = 0, plain = false;                             // plain: no photo here, so show the 3D model from the same spot
async function photo(url) {
  if (cache.has(url)) { const t = cache.get(url); cache.delete(url); cache.set(url, t); return t; }
  const file = await get(url); if (!file) throw Error(url);
  const bmp = await createImageBitmap(file, {imageOrientation: 'flipY'}), t = new T.Texture(bmp);
  Object.assign(t, {flipY: false, colorSpace: T.SRGBColorSpace, minFilter: T.LinearFilter, generateMipmaps: false, needsUpdate: true, anisotropy: 4});
  t.onUpdate = () => { bmp.close?.(); t.onUpdate = null; }; cache.set(url, t);
  for (const [k, old] of cache) { if (cache.size <= 14) break; if (old !== front?.material.map && old !== t) { old.dispose(); cache.delete(k); } }   // keep phone memory down
  return t;
}
function show(tex, fade) {
  const m = new T.Mesh(ball, new T.MeshBasicMaterial({map: tex, transparent: true, depthTest: false, depthWrite: false})), old = front; front = m; m.renderOrder = 1; if (old) old.renderOrder = 0; pano.add(m);
  const drop = () => { if (old) { pano.remove(old); old.material.dispose(); } dirty = true; };
  if (!fade || calm) return drop(); m.material.opacity = 0; const t0 = performance.now();
  (function step(n) { m.material.opacity = Math.min(1, Math.max(0, (n - t0) / 380)); dirty = true; m.material.opacity < 1 ? requestAnimationFrame(step) : drop(); })(t0);
}
async function go(id, turn = true) {
  if (!tour.points[id]) id = tour.start;
  const p = tour.points[id], my = ++token; here = id; level = p.level; const url = `data/${p.img}`;
  if (turn) { yaw = Math.atan2(p.face[0] - p.p[0], p.face[1] - p.p[1]); pitch = -.12; }
  history.replaceState(null, '', `#${ver}/${id}`); $('#where').textContent = p.name; spots(); mini(); dirty = true;
  const slow = setTimeout(() => my === token && say('Loading…'), 500);
  try {
    if (!cache.has(url + '.webp')) { const lo = await photo(url + '-lo.webp').catch(() => null); if (my !== token) return; if (lo) { plain = false; lo.at = url; show(lo, true); clearTimeout(slow); say(); } }
    if (maxTex >= 4096) { const hi = await photo(url + '.webp'); if (my !== token) return; await new Promise(r => setTimeout(r, calm ? 0 : 400)); if (my !== token) return; plain = false; hi.at = url; show(hi, !front); }
    clearTimeout(slow); say(); for (const n of near(id)) photo(`data/${tour.points[n].img}-lo.webp`).catch(() => {});
  } catch { if (my === token && front && front.material.map.at === url) { clearTimeout(slow); say(); } else if (my === token) { clearTimeout(slow); if (front) { pano.remove(front); front = null; } dirty = true; say(); plain = true; slicing(); model(); } }
}
const near = id => tour.links.flatMap(([a, b]) => a === id ? [b] : b === id ? [a] : []);

// ---- Buttons that sit in the scene ----------------------------------------
let pins = [];
function spots() {
  const box = $('#spots'); box.textContent = ''; pins = []; if (mode === 'plan' || !tour) return;
  if (mode === 'walk') {
    const s = tour.points[here];
    for (const id of near(here)) {
      const q = tour.points[id], via = tour.via[`${here}>${id}`]; let at;
      if (via) at = v3(...via); else {
        const dx = q.p[0] - s.p[0], dy = q.p[1] - s.p[1], d = Math.hypot(dx, dy), far = Math.abs(q.floor - s.floor) > 2 || here === 'above', k = far ? 1 : Math.min(1, 3.4 / d);
        at = v3(s.p[0] + dx * k, s.p[1] + dy * k, far ? q.floor + (id === 'above' ? 3 : .3) : s.floor + (q.floor - s.floor) * k); }
      const b = el('button', {className: 'spot', onclick: () => go(id, false).then(() => {})}); b.innerHTML = '<svg viewBox="0 0 52 34" aria-hidden="true"><path d="M26 3 49 25l-7 6-16-14L10 31l-7-6z" fill="#fff"/></svg>'; b.append(el('span', {textContent: q.name}));
      b.onclick = () => { const a = Math.atan2(q.p[0] - s.p[0], q.p[1] - s.p[1]); if (!via) { yaw = a; pitch = Math.max(-.25, Math.min(.1, pitch)); go(id, !/^(entry|dining|hall|lowhall|nook|porch|street|drive|deck|garden)$/.test(id)); } else go(id); };
      box.append(b); pins.push([b, at]); }
  } else if (!fly) for (const [id, q] of Object.entries(tour.points)) {
    const outdoors = /^(street|drive|deck|garden|balcony|porch|above)$/.test(id); if (cut === 'whole' ? !outdoors : q.level !== cut || /^(street|above)$/.test(id)) continue;
    const b = el('button', {className: 'spot dot', onclick: () => { setMode('walk'); go(id); }}); b.title = b.ariaLabel = q.name; b.append(el('span', {textContent: q.name})); box.append(b); pins.push([b, v3(q.p[0], q.p[1], q.floor + .2)]); }
}
const tmp = new T.Vector3();
function place(c) { const put = []; for (const [b, at] of pins) { tmp.copy(at).project(c); const off = tmp.z > 1 || Math.abs(tmp.x) > 1.15 || Math.abs(tmp.y) > 1.15; b.style.visibility = off ? 'hidden' : 'visible'; if (!off) b.style.transform = `translate(${(tmp.x + 1) / 2 * innerWidth}px,${(1 - tmp.y) / 2 * innerHeight}px) translate(-50%,-22px)`; if (off) continue;
    const t = b.lastChild, w = t.textContent.length * 4 + 3, x = (tmp.x + 1) / 2 * innerWidth, y = (1 - tmp.y) / 2 * innerHeight; const hit = mode === 'model' && put.some(q => Math.abs(q[0] - x) < q[2] + w && Math.abs(q[1] - y) < 19); t.style.visibility = hit ? 'hidden' : ''; if (!hit) put.push([x, y, w]); } }

// ---- Maps -----------------------------------------------------------------
const frac = p => { const [x0, x1, y0, y1] = tour.bounds; return [(p[0] - x0) / (x1 - x0), 1 - (p[1] - y0) / (y1 - y0)]; };
function mini() {
  const im = $('#mini img'), [fx, fy] = frac(tour.points[here].p), box = $('#mini').clientWidth || 132, w = box * 3, h = w * (tour.bounds[3] - tour.bounds[2]) / (tour.bounds[1] - tour.bounds[0]), src = `data/${ver}/map-${level}.webp`;
  if (im.dataset.src !== src) { im.dataset.src = src; im.style.visibility = 'hidden'; pic(src).then(u => { if (u && im.dataset.src === src) { im.src = u; im.style.visibility = ''; } }); } im.style.width = w + 'px'; im.style.left = box / 2 - fx * w + 'px'; im.style.top = box / 2 - fy * h + 'px'; }
let size = 1;
function planView() {
  const pane = $('#paperimg'), dots = $('#dots'); dots.textContent = ''; pane.src = drawing ? `plans/plan-${ver}.svg` : pics.get(`data/${ver}/map-${level}.webp`) || ''; if (!drawing && !pane.getAttribute('src')) pic(`data/${ver}/map-${level}.webp`).then(u => { if (u && mode === 'plan' && !drawing) pane.src = u; }); pane.alt = drawing ? 'Floor plan drawing' : `Map of the ${level} level`;
  if (!drawing) for (const [id, p] of Object.entries(tour.points)) if (p.level === level) { const [x, y] = frac(p.p), b = el('button', {className: id === here ? 'here' : '', onclick: () => { setMode('walk'); go(id); }}); b.style.left = x * 100 + '%'; b.style.top = y * 100 + '%'; b.append(el('span', {textContent: p.name})); dots.append(b); }
  pane.style.aspectRatio = drawing ? '' : `${tour.bounds[1] - tour.bounds[0]} / ${tour.bounds[3] - tour.bounds[2]}`; $('#plan').style.background = drawing ? '#fff' : '#2c3a22'; fit(); }
function fit(z) { const s = $('#sheet'), cx = (s.scrollLeft + s.clientWidth / 2) / s.scrollWidth, cy = (s.scrollTop + s.clientHeight / 2) / s.scrollHeight;
  if (z) size = Math.max(.5, Math.min(5, size * z)); else size = drawing ? Math.max(1, 1000 / innerWidth) : Math.max(1, 760 / innerWidth);
  const base = drawing ? Math.min(innerWidth, 1500) : Math.min(innerWidth, (innerHeight - 190) * 1.07); $('#paper').style.width = Math.max(base, 300) * (z || innerWidth < 760 ? size : 1) + 'px';
  if (z) { s.scrollLeft = cx * s.scrollWidth - s.clientWidth / 2; s.scrollTop = cy * s.scrollHeight - s.clientHeight / 2; } else { s.scrollLeft = drawing ? 0 : (s.scrollWidth - s.clientWidth) / 2; s.scrollTop = 0; } }
$('#zoom').onclick = e => e.target.dataset.z && fit(+e.target.dataset.z);

// ---- 3D model -------------------------------------------------------------
const world = new T.Scene(), eye = new T.PerspectiveCamera(50, 1, .08, 200); world.background = new T.Color(0xb9cbd6);
const sun = new T.DirectionalLight(0xfff0dc, 2.6); sun.position.copy(v3(-.384 * 40 + 6, -.548 * 40 + 4, .743 * 40)); sun.target.position.copy(v3(6, 4, 0)); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0006; sun.shadow.normalBias = .03;
Object.assign(sun.shadow.camera, {left: -19, right: 19, top: 19, bottom: -19, near: 5, far: 90}); const sky = new T.HemisphereLight(0xffffff, 0x9a8f80, 2.1); world.add(sun, sun.target, sky);
const slice = new T.Plane(new T.Vector3(0, -1, 0), 99), orbit = gl && new T.OrbitControls(eye, canvas), models = {}; let shown, loading;
if (gl) { gl.localClippingEnabled = true; gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFShadowMap; gl.shadowMap.autoUpdate = false; Object.assign(orbit, {enabled: false, enableDamping: false, maxPolarAngle: 1.52, minDistance: 3, maxDistance: 60, zoomToCursor: true}); orbit.addEventListener('change', () => dirty = true); }
const loader = new T.GLTFLoader().setDRACOLoader(new T.DRACOLoader().setDecoderPath('vendor/draco/'));
function dress(m, land) {                                          // cut walls look solid: anything seen from the inside is drawn dark
  m.side = T.DoubleSide; if (land) return; m.clippingPlanes = [slice]; m.clipShadows = true; if (m.transparent) return;
  m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n if(!gl_FrontFacing && capped>.5) gl_FragColor=vec4(.035,.037,.04,1.);').replace('void main() {', 'uniform float capped;\nvoid main() {'); s.uniforms.capped = cap; }; }
const cap = {value: 0};
async function model() {
  const want = ver; if (!models[want]) { say('Loading the 3D model…'); loading = want;
    try { const g = await get(`data/${want}/model.glb`).then(b => b.arrayBuffer()).then(b => loader.parseAsync(b, '')); g.scene.traverse(o => { if (!o.isMesh) return; const land = (o.name + (o.parent?.name || '')).startsWith('Land'); o.castShadow = !o.material.transparent; o.receiveShadow = true; if (land) o.material = o.material.clone(); dress(o.material, land); }); models[want] = g.scene; }
    catch (e) { console.error(e); if (ver === want) say('The 3D model didn’t load. Reload the page to try again.'); return; } }
  if (ver !== want) return; say(); if (shown) world.remove(shown); world.add(shown = models[want]); slicing(); }
function slicing() { const h = fly || mode === 'walk' || cut === 'whole' ? 99 : tour.cuts[cut]; slice.constant = h; sky.intensity = fly || mode === 'walk' ? 3.4 : 2.1; cap.value = h < 90 ? 1 : 0; if (gl) gl.shadowMap.needsUpdate = true; spots(); dirty = true; }
function frame() { const tall = innerWidth < innerHeight ? (cut === 'lower' ? 1.8 : 2.2) : 1, low = cut === 'lower', c = low ? v3(4, 3, -2) : v3(8.5, 4.5, 0), d = (low ? 14 : 23) * tall;
  orbit.target.copy(c); eye.position.copy(c).add(cut === 'whole' ? new T.Vector3(-.62 * d, .42 * d, .72 * d) : new T.Vector3(0, .93 * d, .42 * d)); orbit.update(); dirty = true; }
function setFly(on) { fly = on; orbit.enabled = !on && mode === 'model'; $('#pad').hidden = !on; if (on) { const p = tour.points[here]; eye.position.copy(v3(...p.p)); eye.fov = 70; pitch = -.05; eye.near = .05; } else { eye.fov = 50; frame(); } eye.updateProjectionMatrix(); slicing(); sub(); }

// ---- Modes and versions ---------------------------------------------------
function sub() {
  const box = $('#sub'); box.textContent = ''; const add = (t, on, f) => box.append(el('button', {textContent: t, ariaPressed: on, onclick: f}));
  if (mode === 'plan') { for (const l of ['main', 'lower']) add(l === 'main' ? 'Main level' : 'Lower level', !drawing && level === l, () => { drawing = false; level = l; planView(); sub(); }); if (ver !== 'today') add('Drawing', drawing, () => { drawing = true; planView(); sub(); }); }
  if (mode === 'model') { for (const [k, t] of [['whole', 'Whole house'], ['main', 'Main level'], ['lower', 'Lower level']]) add(t, !fly && cut === k, () => { cut = k; if (fly) setFly(false); else { frame(); slicing(); sub(); } }); add('Fly', fly, () => setFly(!fly)); } }
function setMode(m) {
  if (!gl && m !== 'plan') m = 'plan'; if (fly) setFly(false); mode = m; document.body.className = m; $('#plan').hidden = m !== 'plan'; if (orbit) orbit.enabled = m === 'model'; press($('#modes'), b => b.dataset.mode === m); say();
  if (m === 'model') { frame(); model(); } if (m === 'plan') { get(`data/${ver}/map-${level}.webp`).then(b => { if (!b && ver !== 'today' && mode === 'plan') { drawing = true; planView(); sub(); } }); planView(); } if (m === 'walk') { if (plain) { slicing(); model(); } drawing = false; level = tour.points[here].level; mini(); } sub(); spots(); dirty = true; }
let turnTo = 0;
async function setVersion(v, id) {
  const my = ++turnTo; if (!tours[v]) { return say('That plan didn’t load. Check your connection and try again.'); }
  if (my !== turnTo) return; ver = v; tour = tours[v]; const same = !!here && !id; const next = id && tour.points[id] ? id : tour.points[here] ? here : ({living2: 'garage', lounge: 'garage', nook: 'study', garage: v === 'c' ? 'lounge' : 'living2', studio: v === 'b' ? 'living2b' : 'work', study: 'nook'})[here]; if (v === 'today') drawing = false;
  press($('#versions'), b => b.dataset.v === v); const i = VERSIONS[v]; $('#info h1').textContent = i.title; $('#info p').textContent = i.text; $('#info ul').replaceChildren(...i.list.map(t => el('li', {textContent: t})));
  const to = tour.points[next] ? next : tour.start; if (gl) go(to, !(same && to === here)); else here = to; if (mode === 'model') { slicing(); model(); } if (mode === 'plan') { planView(); } sub(); }   // same room and direction, so plans can be compared in place
for (const [k, v] of Object.entries(VERSIONS)) { const b = el('button', {onclick: () => setVersion(k)}); b.dataset.v = k; if (v.tab.length < 2) b.append(el('span', {className: 'long', textContent: 'Plan '})); b.append(v.tab); b.ariaLabel = v.title; $('#versions').append(b); }
$('#modes').onclick = e => e.target.dataset.mode && setMode(e.target.dataset.mode); $('#mini').onclick = () => setMode('plan');
const info = on => { $('#info').hidden = !on; $('#about').setAttribute('aria-expanded', on); }; $('#about').onclick = () => info($('#info').hidden); $('#closeinfo').onclick = () => info(false);

// ---- Looking and moving ---------------------------------------------------
const fingers = new Map(); let pinch = 0; const keys = new Set(), stick = [0, 0]; let lift = 0;
const looking = () => mode === 'walk' || fly;
canvas.addEventListener('pointerdown', e => { if (!looking()) return; canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; });
canvas.addEventListener('pointermove', e => { const f = fingers.get(e.pointerId); if (!f || !looking()) return; const k = cam.fov * Math.PI / 180 / innerHeight;
  if (fingers.size === 1) { yaw -= (e.clientX - f[0]) * k; pitch = Math.max(-1.5, Math.min(1.5, pitch + (e.clientY - f[1]) * k)); }
  f[0] = e.clientX; f[1] = e.clientY; if (fingers.size === 2) { const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom = Math.max(.7, Math.min(2.6, zoom * d / pinch)); pinch = d; } dirty = true; });
for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, e => { fingers.delete(e.pointerId); pinch = 0; });
canvas.addEventListener('wheel', e => { if (!looking()) return; e.preventDefault(); zoom = Math.max(.7, Math.min(2.6, zoom * Math.exp(-e.deltaY * .001))); dirty = true; }, {passive: false});
addEventListener('keydown', e => { if (e.ctrlKey || e.metaKey || e.altKey) return; if (e.key === 'Escape') info(false); keys.add(e.key.toLowerCase()); if (looking() && /^arrow/i.test(e.key)) e.preventDefault(); dirty = true; });
addEventListener('keyup', e => keys.delete(e.key.toLowerCase())); addEventListener('blur', () => keys.clear());
const st = $('#stick'), knob = (x, y) => { stick[0] = x; stick[1] = y; st.firstChild.style.transform = `translate(${x * 34}px,${y * 34}px)`; dirty = true; };
const push = e => { const r = st.getBoundingClientRect(); let x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1; const l = Math.max(1, Math.hypot(x, y)); knob(x / l, y / l); };
st.onpointerdown = e => { st.setPointerCapture(e.pointerId); push(e); }; st.onpointermove = e => st.hasPointerCapture(e.pointerId) && push(e); st.onpointerup = st.onpointercancel = () => knob(0, 0);
for (const b of document.querySelectorAll('[data-up]')) { b.onpointerdown = () => { lift = +b.dataset.up; dirty = true; }; b.onpointerup = b.onpointerleave = b.onpointercancel = () => lift = 0; }
let last = 0;
function tick(now) {
  requestAnimationFrame(tick); const dt = Math.min(.05, (now - last) / 1000); last = now; if (!gl || !tour) return; const k = (...n) => n.some(q => keys.has(q)) ? 1 : 0;
  if (looking()) { const t = k('arrowright', 'e') - k('arrowleft', 'q'); if (t) { yaw += t * dt * 1.5; dirty = true; } if (!fly) { const u = k('arrowup') - k('arrowdown'); if (u) { pitch = Math.max(-1.5, Math.min(1.5, pitch + u * dt)); dirty = true; } } }
  if (fly) { const f = k('w', 'arrowup') - k('s', 'arrowdown') - stick[1], s = k('d') - k('a') + stick[0], u = k('r', ' ') - k('f') + lift; if (f || s || u) { const v = dt * (k('shift') ? 5 : 2.2); eye.position.x += (Math.sin(yaw) * f + Math.cos(yaw) * s) * v; eye.position.z += (-Math.cos(yaw) * f + Math.sin(yaw) * s) * v; eye.position.y += u * v; dirty = true; } }
  if (!dirty) return; dirty = false; const c = mode === 'walk' ? cam : eye, scene = mode === 'walk' && !plain ? pano : world; if (mode === 'plan') return; c.aspect = innerWidth / innerHeight;
  if (looking()) { c.fov = Math.min(100, (c.aspect < 1 ? 88 : 68) / zoom); c.lookAt(c.position.x + Math.sin(yaw) * Math.cos(pitch), c.position.y + Math.sin(pitch), c.position.z - Math.cos(yaw) * Math.cos(pitch)); }
  if (mode === 'walk') { const p = v3(...tour.points[here].p); cam.position.copy(p); front?.position.copy(p); pano.children.forEach(q => q.position.copy(p)); cam.lookAt(p.x + Math.sin(yaw) * Math.cos(pitch), p.y + Math.sin(pitch), p.z - Math.cos(yaw) * Math.cos(pitch)); $('#mini i').style.transform = `rotate(${yaw}rad)`; }
  c.updateProjectionMatrix(); c.updateMatrixWorld(); gl.render(scene, c); place(c); }
function resize() { gl?.setPixelRatio(Math.min(devicePixelRatio, 2)); gl?.setSize(innerWidth, innerHeight, false); dirty = true; if (tour) { mini(); if (mode === 'plan') fit(); } }
addEventListener('resize', resize); resize();
addEventListener('hashchange', () => { const [v, p] = hash(); if (VERSIONS[v] && (v !== ver || p !== here)) setVersion(v, p); });
await preload(); $('#load').remove();
{ const [v, p] = hash(); await setVersion(VERSIONS[v] ? v : 'b', p || 'entry'); setMode('walk'); requestAnimationFrame(tick); setTimeout(sharpen, 1500); }
