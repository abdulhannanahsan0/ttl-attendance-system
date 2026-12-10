/* 3D scene: breadboards, parts, wires. Exposes window.Scene3D. */
window.Scene3D = (function () {
  'use strict';
  const T = THREE;
  const G = () => window.GUIDE.layout.geom;
  let renderer, scene, camera, canvas, host;
  let flip = false;                       // row letters printed j..a from the top
  const parts = {}, wires = [], boards = [];
  const pick = [];                        // meshes used for picking
  const cam = { target: new T.Vector3(), dist: 520, az: 0, pol: 0.62, anim: null };
  let needs = true, origin = { x: 0, z: 0 };
  const CLS = {}; let liveColor = null;
  const HI = new T.Color('#ff3b30'), LO = new T.Color('#1c7ed6');

  function holeXZ(h) {
    const g = G(), b = window.GUIDE.layout.boards[h[0]];
    return [b.gx * g.px + 3.8 + (h[1] - 1) * 2.54 - origin.x, b.gy * g.py + g.rowy[h[2]] - origin.z];
  }
  const ROWS = 'abcdefghij';
  function rowLabel(r) { if (r.length > 1) return r; return flip ? ROWS[9 - ROWS.indexOf(r)] : r; }
  function holeName(h) {
    const b = window.GUIDE.layout.boards[h[0]].name;
    if (h[2].length > 1) return b + '-' + h[1] + ' ' + (h[2][0] === 'T' ? 'top' : 'bottom') + ' ' + (h[2][1] === '+' ? '+' : '−') + ' rail';
    return b + '-' + h[1] + rowLabel(h[2]);
  }

  // ---------- helpers
  function mergeGeoms(list) {
    let n = 0, ni = 0;
    for (const g of list) { n += g.attributes.position.count; ni += g.index.count; }
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), idx = new Uint32Array(ni);
    let o = 0, oi = 0;
    for (const g of list) {
      pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3);
      const ia = g.index.array; for (let i = 0; i < ia.length; i++) idx[oi + i] = ia[i] + o;
      o += g.attributes.position.count; oi += ia.length; g.dispose();
    }
    const m = new T.BufferGeometry();
    m.setAttribute('position', new T.BufferAttribute(pos, 3)); m.setAttribute('normal', new T.BufferAttribute(nor, 3));
    m.setIndex(new T.BufferAttribute(idx, 1)); return m;
  }
  function box(w, h, d, x, y, z) { const g = new T.BoxGeometry(w, h, d); g.translate(x, y, z); return g; }
  function cyl(r, h, x, y, z, seg, rx, rz) { const g = new T.CylinderGeometry(r, r, h, seg || 14); if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); g.translate(x, y, z); return g; }
  function mat(color, o) { return new T.MeshStandardMaterial(Object.assign({ color, roughness: 0.6, metalness: 0.05, transparent: true }, o || {})); }
  function textTexture(lines, o) {
    o = Object.assign({ w: 256, h: 64, bg: '#1d1f23', fg: '#e9ecef', font: '600 30px "JetBrains Mono", ui-monospace, monospace' }, o || {});
    const c = document.createElement('canvas'); c.width = o.w; c.height = o.h;
    const x = c.getContext('2d'); x.fillStyle = o.bg; x.fillRect(0, 0, o.w, o.h);
    if (o.draw) o.draw(x, o);
    x.fillStyle = o.fg; x.textBaseline = 'middle'; x.textAlign = 'center';
    lines.forEach((ln, i) => { x.font = ln.font || o.font; x.fillStyle = ln.fg || o.fg; x.fillText(ln.t, ln.x === undefined ? o.w / 2 : ln.x, ln.y === undefined ? o.h * (i + 0.5) / lines.length : ln.y); });
    const t = new T.CanvasTexture(c); t.anisotropy = 4; return t;
  }
  function sprite(text, o) {
    o = Object.assign({ scale: 26, fg: '#ffffff', bg: 'rgba(20,26,34,.82)' }, o || {});
    const c = document.createElement('canvas'), x = c.getContext('2d');
    x.font = '600 34px "Space Grotesk", system-ui, sans-serif'; const w = Math.ceil(x.measureText(text).width) + 36;
    c.width = w; c.height = 56; x.font = '600 34px "Space Grotesk", system-ui, sans-serif';
    x.fillStyle = o.bg; const r = 14; x.beginPath(); x.moveTo(r, 0); x.arcTo(w, 0, w, 56, r); x.arcTo(w, 56, 0, 56, r); x.arcTo(0, 56, 0, 0, r); x.arcTo(0, 0, w, 0, r); x.fill();
    x.fillStyle = o.fg; x.textBaseline = 'middle'; x.fillText(text, 18, 29);
    const s = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(c), transparent: true, depthTest: false }));
    s.scale.set(o.scale * w / 56 * 0.42, o.scale * 0.42, 1); s.renderOrder = 5; return s;
  }

  // ---------- boards
  function boardTexture(b) {
    const g = G(), S = 6, c = document.createElement('canvas'); c.width = Math.round(g.bw * S); c.height = Math.round(g.bh * S);
    const x = c.getContext('2d');
    x.fillStyle = '#70797f'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#646d73'; x.fillRect(0, (g.rowy.e + 2.2) * S, c.width, (g.rowy.f - g.rowy.e - 4.4) * S);
    x.fillStyle = '#676f75'; x.fillRect(0, (g.rowy['T-'] + 2.4) * S, c.width, 1.2 * S); x.fillRect(0, (g.rowy.j + 2.6) * S, c.width, 1.2 * S);
    const hx = col => (3.8 + (col - 1) * 2.54) * S;
    for (const [rail, color, dy] of [['T+', '#d6336c', -1.9], ['T-', '#1c7ed6', 1.9], ['B+', '#d6336c', -1.9], ['B-', '#1c7ed6', 1.9]]) {
      x.strokeStyle = color; x.lineWidth = 2.2; x.beginPath(); x.moveTo(hx(2.4), (g.rowy[rail] + dy) * S); x.lineTo(hx(61.6), (g.rowy[rail] + dy) * S); x.stroke();
      x.fillStyle = color; x.font = '700 15px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(rail[1] === '+' ? '+' : '−', hx(1.2), (g.rowy[rail] + dy * 0.5) * S); x.fillText(rail[1] === '+' ? '+' : '−', hx(62.8), (g.rowy[rail] + dy * 0.5) * S);
      x.fillStyle = '#1b1e21'; for (const col of g.railcols) x.fillRect(hx(col) - 3.3, g.rowy[rail] * S - 3.3, 6.6, 6.6);
    }
    x.fillStyle = '#1b1e21';
    for (let col = 1; col <= g.ncol; col++) for (const r of ROWS) x.fillRect(hx(col) - 3.3, g.rowy[r] * S - 3.3, 6.6, 6.6);
    x.fillStyle = '#1f2327'; x.font = '600 10px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle';
    for (let col = 1; col <= g.ncol; col++) if (col === 1 || col % 5 === 0) { x.fillText(col, hx(col), (g.rowy.a - 2.0) * S); x.fillText(col, hx(col), (g.rowy.j + 2.0) * S); }
    for (const r of ROWS) { x.fillText(rowLabel(r), hx(0.1), g.rowy[r] * S); x.fillText(rowLabel(r), hx(63.9), g.rowy[r] * S); }
    const t = new T.CanvasTexture(c); t.anisotropy = renderer.capabilities.getMaxAnisotropy(); return t;
  }
  function buildBoards() {
    const g = G(), L = window.GUIDE.layout;
    L.boards.forEach((b, i) => {
      const side = mat('#7c858b');
      const top = new T.MeshStandardMaterial({ map: boardTexture(b), roughness: 0.85, transparent: true });
      const m = new T.Mesh(new T.BoxGeometry(g.bw, 8, g.bh), [side, side, top, side, side, side]);
      m.position.set(b.gx * g.px + g.bw / 2 - origin.x, -4, b.gy * g.py + g.bh / 2 - origin.z);
      m.userData = { board: i }; scene.add(m);
      const s = sprite(b.name + '  ' + b.title, { scale: 17 }); s.center.set(0, 0.5);
      s.position.set(b.gx * g.px - origin.x + 9, 9, b.gy * g.py - origin.z + 0.5); scene.add(s);
      boards.push({ mesh: m, top, label: s });
    });
  }
  function setFlip(f) { flip = f; const L = window.GUIDE.layout; boards.forEach((b, i) => { b.top.map.dispose(); b.top.map = boardTexture(L.boards[i]); b.top.needsUpdate = true; }); needs = true; }

  // ---------- parts
  function lead(a, b, h) {   // two vertical legs and nothing else; body drawn separately
    return [cyl(0.28, h, a[0], h / 2, a[1], 6), cyl(0.28, h, b[0], h / 2, b[1], 6)];
  }
  function along(a, b) { const dx = b[0] - a[0], dz = b[1] - a[1]; return { len: Math.hypot(dx, dz), ang: Math.atan2(dz, dx), mx: (a[0] + b[0]) / 2, mz: (a[1] + b[1]) / 2 }; }
  function axial(a, b, h, r, bodyLen, color, bands) {
    const o = along(a, b), grp = new T.Group();
    const metal = mat('#c9ccd1', { metalness: 0.7, roughness: 0.3 });
    const wire = new T.CylinderGeometry(0.28, 0.28, o.len, 6); wire.rotateZ(Math.PI / 2);
    const lw = new T.Mesh(mergeGeoms([wire].map(g => g)), metal); lw.position.set(o.mx, h, o.mz); lw.rotation.y = -o.ang; grp.add(lw);
    const legs = new T.Mesh(mergeGeoms(lead(a, b, h)), metal); grp.add(legs);
    const bl = Math.min(bodyLen, Math.max(2.4, o.len - 1.6));
    const bg = new T.CylinderGeometry(r, r, bl, 12); bg.rotateZ(Math.PI / 2);
    const body = new T.Mesh(bg, mat(color, { roughness: 0.5 })); body.position.set(o.mx, h, o.mz); body.rotation.y = -o.ang; grp.add(body);
    (bands || []).forEach(([p, c, w]) => {
      const g2 = new T.CylinderGeometry(r + 0.03, r + 0.03, w || 0.45, 12); g2.rotateZ(Math.PI / 2);
      const m2 = new T.Mesh(g2, mat(c)); m2.position.set(o.mx + Math.cos(o.ang) * p * bl, h, o.mz + Math.sin(o.ang) * p * bl); m2.rotation.y = -o.ang; grp.add(m2);
    });
    return grp;
  }
  const RC = ['#000000', '#8b4513', '#e03131', '#f76707', '#f2c200', '#2f9e44', '#1c7ed6', '#9c36b5', '#868e96', '#ffffff'];
  function resBands(v) {
    const m = /^([\d.]+)(k?)/.exec(v); let ohm = parseFloat(m[1]) * (m[2] ? 1000 : 1);
    let e = 0; while (ohm >= 100) { ohm /= 10; e++; }
    const d1 = Math.floor(ohm / 10), d2 = Math.round(ohm % 10);
    return [[-0.32, RC[d1]], [-0.14, RC[d2]], [0.04, RC[e]], [0.32, '#c9a227']];
  }
  function buildPart(p) {
    const grp = new T.Group(); grp.userData = { ref: p.ref };
    const H = p.pins.map(q => holeXZ(q.hole));
    const k = p.kind;
    if (k === 'ic') {
      const n = p.n, wide = p.wide, x0 = H[0][0], x1 = H[n / 2 - 1][0], zb = H[0][1], zt = H[n - 1][1];
      const len = x1 - x0 + 2.3, wd = Math.abs(zb - zt) - 1.3, cx = (x0 + x1) / 2, cz = (zb + zt) / 2;
      const tex = textTexture([{ t: p.ref, font: '700 34px "Space Grotesk", sans-serif', y: wide ? 44 : 22 }, { t: p.value, font: '500 19px "JetBrains Mono", monospace', fg: '#adb5bd', y: wide ? 84 : 48 }],
        { w: Math.round(len * 8.5), h: wide ? 128 : 64, draw: (x, o) => { x.fillStyle = '#0d0e10'; x.beginPath(); x.arc(0, o.h / 2, o.h * 0.17, -Math.PI / 2, Math.PI / 2); x.fill(); x.fillStyle = '#ced4da'; x.beginPath(); x.arc(o.h * 0.2, o.h * 0.84, 4.5, 0, 7); x.fill(); } });
      const side = mat('#1d1f23');
      const body = new T.Mesh(new T.BoxGeometry(len, 3.4, wd), [side, side, new T.MeshStandardMaterial({ map: tex, roughness: 0.55, transparent: true }), side, side, side]);
      body.position.set(cx, 3.1, cz); grp.add(body);
      const legs = [];
      H.forEach((h, i) => { const s = i < n / 2 ? 1 : -1; legs.push(box(0.55, 2.6, 0.3, h[0], 1.3, h[1])); legs.push(box(1.3, 0.3, 0.9, h[0], 2.5, h[1] - s * 0.45)); });
      grp.add(new T.Mesh(mergeGeoms(legs), mat('#c9ccd1', { metalness: 0.75, roughness: 0.3 })));
      grp.userData.top = 5;
    } else if (k === 'seg7') {
      const x0 = H[0][0], x1 = H[4][0], zb = H[0][1], zt = H[9][1], cx = (x0 + x1) / 2, cz = (zb + zt) / 2;
      grp.add(new T.Mesh(box(12.5, 7.6, 18.8, cx, 4.2, cz), mat('#2a2c31')));
      const face = new T.Mesh(box(11.6, 0.2, 17.6, cx, 8.05, cz), mat('#141518')); grp.add(face);
      const segs = {}, W = 5.4, Hh = 6.2, t = 1.15;
      const def = { a: [0, -Hh, W, t], g: [0, 0, W, t], d: [0, Hh, W, t], f: [-W / 2 - 0.2, -Hh / 2, t, Hh - 0.6], b: [W / 2 + 0.2, -Hh / 2, t, Hh - 0.6], e: [-W / 2 - 0.2, Hh / 2, t, Hh - 0.6], c: [W / 2 + 0.2, Hh / 2, t, Hh - 0.6] };
      for (const s in def) {
        const d = def[s], m = new T.Mesh(box(d[2], 0.25, d[3], cx + d[0] - 0.4, 8.2, cz + d[1]), new T.MeshStandardMaterial({ color: '#3a1113', emissive: '#000000', roughness: 0.4, transparent: true }));
        segs[s] = m; grp.add(m);
      }
      grp.add(new T.Mesh(cyl(0.5, 0.25, cx + 4.6, 8.2, cz + Hh + 0.2, 10), mat('#3a1113')));
      grp.userData.segs = segs; grp.userData.top = 9;
      grp.add(new T.Mesh(mergeGeoms(H.map(h => box(0.5, 1.2, 0.3, h[0], 0.2, h[1]))), mat('#c9ccd1', { metalness: 0.7 })));
    } else if (k === 'button') {
      const cx = (H[0][0] + H[2][0]) / 2, cz = (H[0][1] + H[1][1]) / 2;
      grp.add(new T.Mesh(box(6.2, 3.4, 6.2, cx, 1.9, cz), mat('#1d1f23')));
      const special = { CLR: '#e8590c', ENTER: '#2f9e44', UNLOCK: '#1c7ed6', 'COUNT RESET': '#9c36b5' }[p.value];
      const cap = new T.Mesh(cyl(3.3, 2.6, 0, 0, 0, 20), mat(special || '#f1f3f5', { roughness: 0.4 }));
      cap.position.set(cx, 4.9, cz); grp.add(cap); grp.userData.cap = cap;
      const tex = textTexture([{ t: p.value.length > 2 ? p.value.split(' ').map(w => w[0]).join('') : p.value, font: '700 46px "Space Grotesk", sans-serif' }], { w: 64, h: 64, bg: special || '#f1f3f5', fg: special ? '#ffffff' : '#1d1f23' });
      const lab = new T.Mesh(new T.CircleGeometry(3.25, 20), new T.MeshBasicMaterial({ map: tex, transparent: true })); lab.rotation.x = -Math.PI / 2; lab.position.set(0, 1.32, 0); cap.add(lab);
      grp.add(new T.Mesh(mergeGeoms(H.map(h => box(0.7, 2, 0.3, h[0], 0.6, h[1]))), mat('#c9ccd1', { metalness: 0.7 })));
      if (p.value.length > 2) { const s = sprite(p.value, { scale: 11 }); s.position.set(cx, 11, cz); grp.add(s); grp.userData.tag = s; }
      grp.userData.top = 7;
    } else if (k === 'res') {
      grp.add(axial(H[0], H[1], 2.6, 1.05, 6.2, '#d9b382', resBands(p.value)));
    } else if (k === 'diode') {
      grp.add(axial(H[0], H[1], 2.4, 0.85, 3.8, '#e8590c', [[0.33, '#111111', 0.6]]));
    } else if (k === 'cap') {
      const o = along(H[0], H[1]);
      grp.add(new T.Mesh(mergeGeoms(lead(H[0], H[1], 3)), mat('#c9ccd1', { metalness: 0.7 })));
      const g2 = new T.SphereGeometry(2.1, 14, 10); g2.scale(1, 1, 0.42);
      const m = new T.Mesh(g2, mat(p.decouple ? '#4c6ef5' : '#e67700', { roughness: 0.45 })); m.position.set(o.mx, 4.4, o.mz); m.rotation.y = -o.ang; grp.add(m);
    } else if (k === 'ecap') {
      const o = along(H[0], H[1]); const big = /100uF/.test(p.value);
      grp.add(new T.Mesh(mergeGeoms(lead(H[0], H[1], 2)), mat('#c9ccd1', { metalness: 0.7 })));
      const r = big ? 3.1 : 2.5, hh = big ? 11 : 8;
      grp.add(new T.Mesh(cyl(r, hh, o.mx, 2 + hh / 2, o.mz, 18), mat('#1f2a44', { roughness: 0.4 })));
      grp.add(new T.Mesh(cyl(r + 0.02, hh * 0.8, o.mx, 2 + hh / 2, o.mz, 18, 0, 0), mat('#1f2a44')));
      const stripe = new T.Mesh(box(0.25, hh * 0.9, r * 1.1, 0, 0, 0), mat('#dee2e6'));
      stripe.position.set(o.mx + Math.cos(o.ang) * (r + 0.02), 2 + hh / 2, o.mz + Math.sin(o.ang) * (r + 0.02)); stripe.rotation.y = -o.ang; grp.add(stripe);
      grp.add(new T.Mesh(cyl(r * 0.92, 0.2, o.mx, 2 + hh + 0.05, o.mz, 18), mat('#adb5bd', { metalness: 0.6 })));
    } else if (k === 'led') {
      const o = along(H[0], H[1]), col = { green: '#2f9e44', yellow: '#f2c200', red: '#e03131' }[p.value] || '#e03131';
      grp.add(new T.Mesh(mergeGeoms(lead(H[0], H[1], 5)), mat('#c9ccd1', { metalness: 0.7 })));
      const dome = new T.Mesh(mergeGeoms([cyl(2.5, 4, o.mx, 7, o.mz, 16), (() => { const s = new T.SphereGeometry(2.5, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2); s.translate(o.mx, 9, o.mz); return s; })()]),
        new T.MeshStandardMaterial({ color: col, emissive: '#000000', roughness: 0.25, transparent: true, opacity: 0.92 }));
      grp.add(dome); grp.userData.led = dome; grp.userData.ledColor = col; grp.userData.top = 12;
      const names = { D11: 'GREEN', D12: 'YELLOW', D13: 'RED', D14: 'LOCKED' };
      if (names[p.ref]) { const s = sprite(names[p.ref], { scale: 10 }); s.position.set(o.mx, 17, o.mz - 6 - (['D12', 'D14'].includes(p.ref) ? 5 : 0)); grp.add(s); grp.userData.tag = s; }
    } else if (k === 'buzzer') {
      const o = along(H[0], H[1]);
      grp.add(new T.Mesh(cyl(6, 9, o.mx, 5.5, o.mz, 24), mat('#16181b')));
      grp.add(new T.Mesh(cyl(1.1, 0.3, o.mx, 10.1, o.mz, 12), mat('#000000')));
      grp.add(new T.Mesh(mergeGeoms(lead(H[0], H[1], 1.2)), mat('#c9ccd1', { metalness: 0.7 })));
      grp.userData.top = 11;
    } else if (k === 'npn') {
      const cx = H[1][0], cz = H[1][1];
      const g2 = new T.CylinderGeometry(2.4, 2.4, 4.6, 16, 1, false, 0, Math.PI); g2.rotateY(Math.PI / 2); g2.translate(cx, 6, cz + 0.6);
      grp.add(new T.Mesh(mergeGeoms([g2, box(4.8, 4.6, 0.2, cx, 6, cz + 0.6)]), mat('#16181b')));
      grp.add(new T.Mesh(mergeGeoms(H.map(h => cyl(0.25, 4, h[0], 2, h[1], 6))), mat('#c9ccd1', { metalness: 0.7 })));
    } else if (k === 'dip') {
      const x0 = H[0][0], x1 = H[7][0], zb = H[0][1], zt = H[15][1], cx = (x0 + x1) / 2, cz = (zb + zt) / 2;
      grp.add(new T.Mesh(box(x1 - x0 + 2.4, 4, 9.4, cx, 2.6, cz), mat('#1864ab')));
      const nubs = [];
      for (let i = 0; i < 8; i++) {
        grp.add(new T.Mesh(box(1.5, 0.2, 5.4, H[i][0], 4.7, cz), mat('#0b3c6b')));
        const nub = new T.Mesh(box(1.3, 1.1, 2.0, 0, 0, 0), mat('#f8f9fa')); nub.position.set(H[i][0], 5.1, cz + 1.5); grp.add(nub); nubs.push(nub);
      }
      grp.userData.nubs = nubs; grp.userData.nubZ = cz;
      const s = sprite('LECTURE', { scale: 10 }); s.position.set(cx, 12, cz - 4); grp.add(s); grp.userData.tag = s;
      grp.add(new T.Mesh(mergeGeoms(H.map(h => box(0.5, 1.6, 0.3, h[0], 0.6, h[1]))), mat('#c9ccd1', { metalness: 0.7 })));
      grp.userData.top = 7;
    } else if (k === 'slide') {
      const cx = H[1][0], cz = H[1][1];
      grp.add(new T.Mesh(box(8.6, 4.2, 4.2, cx, 2.9, cz), mat('#868e96', { metalness: 0.5 })));
      const nub = new T.Mesh(box(2.2, 3, 2.2, 0, 0, 0), mat('#16181b')); nub.position.set(cx + 1.6, 6.2, cz); grp.add(nub); grp.userData.slide = nub; grp.userData.slideX = cx;
      const s = sprite('MODE', { scale: 10 }); s.position.set(cx, 13, cz - 3); grp.add(s); grp.userData.tag = s;
      grp.add(new T.Mesh(mergeGeoms(H.map(h => box(0.5, 1.6, 0.3, h[0], 0.6, h[1]))), mat('#c9ccd1', { metalness: 0.7 })));
    } else if (k === 'power') {
      const cx = H[0][0], cz = H[0][1] - 9;
      grp.add(new T.Mesh(box(11, 9, 11, cx - 6, 4.5, cz - 6), mat('#2b8a3e')));
      const s = sprite('5 V IN', { scale: 11 }); s.position.set(cx - 6, 15, cz - 6); grp.add(s); grp.userData.tag = s;
      grp.add(new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3([new T.Vector3(cx - 4, 7, cz - 2), new T.Vector3(H[0][0], 7, H[0][1] - 3), new T.Vector3(H[0][0], 0, H[0][1])]), 12, 0.6, 6), mat('#e03131')));
      grp.add(new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3([new T.Vector3(cx - 8, 7, cz - 2), new T.Vector3(H[1][0] - 2.5, 8, H[1][1] - 4), new T.Vector3(H[1][0], 0, H[1][1])]), 12, 0.6, 6), mat('#23272e')));
    }
    grp.traverse(o => { if (o.isMesh) { o.userData.ref = p.ref; pick.push(o); } });
    let cx = 0, cz = 0; H.forEach(h => { cx += h[0]; cz += h[1]; });
    grp.userData.center = new T.Vector3(cx / H.length, 0, cz / H.length);
    scene.add(grp); parts[p.ref] = { p, grp };
  }

  // ---------- wires
  // Routes come from route3d.py: w.path (corners, mm), w.h (height), w.over (passes above a resistor or diode).
  function wireCurve(w) {
    const h = w.h, C = 0.9, P = w.path.map(q => [q[0] - origin.x, q[1] - origin.z]), n = P.length;
    const dir = (u, v) => { const L = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1; return [(v[0] - u[0]) / L, (v[1] - u[1]) / L]; };
    const half = (u, v) => Math.min(C, Math.hypot(v[0] - u[0], v[1] - u[1]) / 2 - 0.02);
    const pts = [new T.Vector3(P[0][0], -1, P[0][1]), new T.Vector3(P[0][0], h - 0.5, P[0][1])];
    for (let k = 0; k < n; k++) {      // soften every corner a little
      if (k > 0) { const d = dir(P[k - 1], P[k]), c = k === n - 1 ? Math.min(0.5, half(P[k - 1], P[k])) : half(P[k - 1], P[k]); pts.push(new T.Vector3(P[k][0] - d[0] * c, h, P[k][1] - d[1] * c)); }
      if (k < n - 1) { const d = dir(P[k], P[k + 1]), c = k === 0 ? Math.min(0.5, half(P[k], P[k + 1])) : half(P[k], P[k + 1]); pts.push(new T.Vector3(P[k][0] + d[0] * c, h, P[k][1] + d[1] * c)); }
    }
    pts.push(new T.Vector3(P[n - 1][0], h - 0.5, P[n - 1][1]), new T.Vector3(P[n - 1][0], -1, P[n - 1][1]));
    const path = new T.CurvePath();
    for (let k = 0; k < pts.length - 1; k++) path.add(new T.LineCurve3(pts[k], pts[k + 1]));
    return { path, n: Math.ceil(path.getLength() / 0.8) + pts.length * 3, mid: pts[Math.floor(pts.length / 2)] };
  }
  // ---------- cutting and bending plan (all mm, measured along the wire)
  // fit = the user's real boards: rail = row a to nearest rail hole, stack = bottom − rail to next board's top + rail,
  // side = column 63 to next board's column 1, strip = bare end, extra = spare per wire, flat = ignore drawn heights.
  const FIT0 = { rail: 5.9, stack: 9.9, side: 7.6, strip: 7, extra: 1, flat: false }, fit = Object.assign({}, FIT0);
  let planCache = {}, mapX = null, mapZ = null;
  function setFit(f) { Object.assign(fit, FIT0, f || {}); planCache = {}; mapX = mapZ = null; }
  function piecewise(knots) {        // knots: [drawn, real] ascending
    return v => {
      let k = 1; while (k < knots.length - 1 && v > knots[k][0]) k++;
      const [a, A] = knots[k - 1], [b, B] = knots[k];
      if (v < a) return A - (a - v); if (v > b) return B + (v - b);
      return A + (v - a) * (B - A) / (b - a);
    };
  }
  function buildMaps() {
    const g = G(), L = window.GUIDE.layout, r = g.rowy, kz = [], kx = [];
    const nx = Math.max(...L.boards.map(b => b.gx)), nz = Math.max(...L.boards.map(b => b.gy));
    let R = 0;
    for (let i = 0; i <= nz; i++) {
      if (i) R += fit.stack;
      const o = i * g.py, push = (k, d) => { R += d; kz.push([o + r[k], R]); };
      push('T+', 0); push('T-', 2.54); push('a', fit.rail); push('j', r.j - r.a); push('B+', fit.rail); push('B-', 2.54);
    }
    R = 0;
    for (let i = 0; i <= nx; i++) { if (i) R += fit.side; const o = i * g.px + 3.8; kx.push([o, R]); R += 62 * 2.54; kx.push([o + 62 * 2.54, R]); }
    mapX = piecewise(kx); mapZ = piecewise(kz);
  }
  const SHORT = 2.6;                 // two bends closer than this are made as one
  function wirePlan(w) {
    if (planCache[w.id]) return planCache[w.id];
    if (!mapX) buildMaps();
    const R = w.path.map(q => [mapX(q[0]), mapZ(q[1])]), n = R.length - 1;
    const rise = (fit.flat ? 0.8 : Math.max(0.8, w.h - 0.4)) + fit.extra / 2, leg = fit.strip + rise;
    let runs = [];
    for (let k = 0; k < n; k++) {
      const dx = R[k + 1][0] - R[k][0], dz = R[k + 1][1] - R[k][1];
      runs.push({ len: Math.abs(dx) + Math.abs(dz), dir: Math.abs(dx) > Math.abs(dz) ? [Math.sign(dx), 0] : [0, Math.sign(dz)], k });
    }
    // path distance -> point on the drawn wire, for the labels
    const total0 = runs.reduce((a, s) => a + s.len, 0);
    const pointAt = d => {           // d measured from hole a along the flat part
      d = Math.max(0, Math.min(total0, d)); let k = 0; while (k < runs.length - 1 && d > runs[k].len) { d -= runs[k].len; k++; }
      const t = runs[k].len ? d / runs[k].len : 0, P = w.path, q = [P[k][0] + (P[k + 1][0] - P[k][0]) * t, P[k][1] + (P[k + 1][1] - P[k][1]) * t];
      return new T.Vector3(q[0] - origin.x, w.h, q[1] - origin.z);
    };
    const turn = (a, b) => { const c = a[0] * b[1] - a[1] * b[0]; return c > 0 ? 'right' : c < 0 ? 'left' : a[0] * b[0] + a[1] * b[1] < 0 ? 'back' : 'jog'; };
    const word = d => (d[0] > 0 ? 'right' : d[0] < 0 ? 'left' : d[1] > 0 ? 'down' : 'up');
    // group: long runs are kept, short ones are absorbed in the bend between them
    const longs = runs.filter(s => s.len >= SHORT), keep = longs.length ? longs : [runs.reduce((a, s) => (s.len > a.len ? s : a))];
    const bends = []; let pos = 0, at = leg, side = 0;
    const start = []; for (const s of runs) { start.push(pos); pos += s.len; }
    const first = keep[0], last = keep[keep.length - 1];
    side = start[first.k];
    bends.push({ d: side, kind: 'over', dir: word(first.dir), short: side });
    for (let i = 1; i < keep.length; i++) {
      const e = start[keep[i - 1].k] + keep[i - 1].len, b = start[keep[i].k];
      bends.push({ d: (e + b) / 2, kind: turn(keep[i - 1].dir, keep[i].dir), dir: word(keep[i].dir), short: b - e });
    }
    const end = start[last.k] + last.len;
    bends.push({ d: end, kind: 'down', dir: 'down', short: total0 - end });
    const total = Math.ceil(2 * leg + total0 - 1e-6);
    let prev = 0;
    bends.forEach(b => { b.at = Math.round(leg + b.d); b.gap = b.at - prev; prev = b.at; b.pos = pointAt(b.d); });
    const tail = total - prev, pieces = bends.map(b => b.gap).concat(tail);
    const mids = []; for (let i = 1; i < bends.length; i++) mids.push({ len: bends[i].gap, pos: pointAt((bends[i - 1].d + bends[i].d) / 2) });
    return (planCache[w.id] = { total, strip: fit.strip, sleeve: total - 2 * fit.strip, bends, pieces, mids, tail, rise, leg });
  }
  function cutLength(w) { return wirePlan(w); }
  // banded insulation: one repeat of the pattern every 7 mm of wire
  const BAND = {};
  function bandTexture(c) {
    if (!c.band) return null;
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 4; const x = cv.getContext('2d'), p = 64 * (1 - c.share);
    x.fillStyle = c.color; x.fillRect(0, 0, 64, 4); x.fillStyle = c.band; x.fillRect(p, 0, 64 - p, 4);
    const t = new T.CanvasTexture(cv); t.wrapS = T.RepeatWrapping; t.anisotropy = 4; return t;
  }
  function wireColor(m, cl, live) {   // live: hex/Color, or null for the real insulation
    const map = live ? null : BAND[cl] || null;
    if (m.map !== map) { m.map = map; m.needsUpdate = true; }
    if (live) m.color.set(live); else m.color.set(map ? '#ffffff' : CLS[cl]);
  }
  function buildWires() {
    window.CONTENT.CLASSES.forEach(c => { BAND[c.id] = bandTexture(c); });
    window.GUIDE.layout.wires.forEach((w, i) => {
      const { path, n, mid } = wireCurve(w);
      const m = new T.Mesh(new T.TubeGeometry(path, n, w.kind === 'signal' ? 0.62 : 0.55, 6), mat(CLS[w.cls], { roughness: 0.45 }));
      const uv = m.geometry.attributes.uv, reps = Math.max(1, path.getLength() / 7); for (let k = 0; k < uv.count; k++) uv.setX(k, uv.getX(k) * reps);
      wireColor(m.material, w.cls, null);
      m.userData = { wire: w.id }; scene.add(m); pick.push(m);
      wires[w.id] = { w, mesh: m, mid };
    });
  }

  // ---------- camera
  function applyCam() {
    const sp = Math.sin(cam.pol), cp = Math.cos(cam.pol);
    camera.position.set(cam.target.x + cam.dist * sp * Math.sin(cam.az), cam.target.y + cam.dist * cp, cam.target.z + cam.dist * sp * Math.cos(cam.az));
    camera.lookAt(cam.target); needs = true;
  }
  function flyTo(target, dist, pol, az) {
    cam.anim = { t0: performance.now(), from: { t: cam.target.clone(), d: cam.dist, p: cam.pol, a: cam.az }, to: { t: target.clone(), d: dist === undefined ? cam.dist : dist, p: pol === undefined ? cam.pol : pol, a: az === undefined ? cam.az : az } };
  }
  function controls() {
    const st = { mode: null, x: 0, y: 0, moved: 0, pts: new Map(), pinch: 0 };
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => {
      canvas.setPointerCapture(e.pointerId); st.pts.set(e.pointerId, [e.clientX, e.clientY]);
      st.x = e.clientX; st.y = e.clientY; st.moved = 0; st.btn = e.button;
      st.mode = (e.button === 1 || e.shiftKey || e.button === 2) ? 'pan' : 'rot';
      if (st.pts.size === 2) { const p = [...st.pts.values()]; st.pinch = Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]); st.mode = 'pinch'; st.moved = 99; }
      cam.anim = null; api.onDown && api.onDown(e);
    });
    canvas.addEventListener('pointermove', e => {
      if (!st.pts.has(e.pointerId)) { api.onHover && api.onHover(e); return; }
      const dx = e.clientX - st.x, dy = e.clientY - st.y; st.x = e.clientX; st.y = e.clientY; st.moved += Math.abs(dx) + Math.abs(dy);
      st.pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (st.mode === 'pinch' && st.pts.size === 2) {
        const p = [...st.pts.values()], d = Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]);
        cam.dist = Math.max(40, Math.min(1400, cam.dist * st.pinch / d)); st.pinch = d;
        pan(dx * 0.5, dy * 0.5);
      } else if (st.moved > 4) {
        if (api.dragLock) return;
        if (st.mode === 'rot') { cam.az -= dx * 0.006; cam.pol = Math.max(0.02, Math.min(1.45, cam.pol - dy * 0.005)); }
        else pan(dx, dy);
      }
      applyCam();
    });
    const pan = (dx, dy) => {
      const k = cam.dist * 0.0016, rx = Math.cos(cam.az), rz = -Math.sin(cam.az);
      cam.target.x -= (dx * rx + dy * Math.sin(cam.az)) * k; cam.target.z -= (dx * rz + dy * Math.cos(cam.az)) * k;
    };
    const up = e => {
      if (!st.pts.has(e.pointerId)) return;
      st.pts.delete(e.pointerId);
      api.onUp && api.onUp(e, st.moved <= 4, st.btn);
      st.mode = null;
    };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', e => { e.preventDefault(); cam.anim = null; cam.dist = Math.max(40, Math.min(1400, cam.dist * Math.exp(e.deltaY * 0.0012))); applyCam(); }, { passive: false });
  }
  const ray = new T.Raycaster(), v2 = new T.Vector2();
  function hit(e) {            // exact first; on a miss, look a few pixels round the pointer so thin wires are easy to click
    const h = hitAt(e.clientX, e.clientY); if (h) return h;
    for (const d of [3, 6]) for (let k = 0; k < 8; k++) { const q = hitAt(e.clientX + d * Math.cos(k * Math.PI / 4), e.clientY + d * Math.sin(k * Math.PI / 4)); if (q && q.wire !== undefined) return q; }
    return null;
  }
  function hitAt(px, py) {
    const r = canvas.getBoundingClientRect();
    v2.set(((px - r.left) / r.width) * 2 - 1, -((py - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(v2, camera);
    const hs = ray.intersectObjects(pick, false);
    for (const h of hs) {
      const o = h.object; if (o.material && !Array.isArray(o.material) && o.material.opacity < 0.2) continue;
      if (o.userData.wire !== undefined) { if (!o.visible) continue; return { wire: o.userData.wire }; }
      if (o.userData.ref) { if (!parts[o.userData.ref].grp.visible || parts[o.userData.ref].ghost) continue; return { ref: o.userData.ref }; }
    }
    return null;
  }

  // ---------- visibility / highlight
  function setOpacity(obj, o) {
    obj.traverse(m => {
      if (m.isSprite) { m.material.opacity = o < 0.5 ? 0 : 1; return; }
      if (!m.isMesh) return;
      (Array.isArray(m.material) ? m.material : [m.material]).forEach(mt => { const base = mt.userData.base === undefined ? (mt.userData.base = mt.opacity) : mt.userData.base; mt.opacity = base * o; mt.depthWrite = o > 0.5; });
    });
  }
  /* view = { parts: Set|null (focus), wires: Set|null, hideParts: Set, hideWires: Set, classes: Set(off) } */
  function applyView(view) {
    for (const ref in parts) {
      const it = parts[ref], hidden = view.hideParts && view.hideParts.has(ref);
      it.grp.visible = !hidden;
      it.ghost = !!(view.parts && !view.parts.has(ref));
      setOpacity(it.grp, it.ghost ? 0.07 : 1);
    }
    wires.forEach(it => {
      const off = (view.classesOff && view.classesOff.has(it.w.cls)) || (view.hideWires && view.hideWires.has(it.w.id));
      it.mesh.visible = !off;
      const ghost = view.wires && !view.wires.has(it.w.id);
      it.mesh.material.opacity = ghost ? 0.05 : 1; it.mesh.material.depthWrite = !ghost;
      it.mesh.scale.setScalar(1);
    });
    boards.forEach(b => { b.top.opacity = 1; });
    needs = true;
  }
  function wireColors(fn) {      // fn(net) -> 0/1/undefined ; null = function colours
    liveColor = fn;
    wires.forEach(it => {
      const m = it.mesh.material, e = m.emissive;
      if (!fn || it.w.cls === 'vcc' || it.w.cls === 'gnd') { wireColor(m, it.w.cls, null); e.set('#000000'); return; }
      const v = fn(it.w.net);
      if (v === 1) { wireColor(m, it.w.cls, HI); e.set('#5a0a06'); } else { wireColor(m, it.w.cls, v === 0 ? LO : '#868e96'); e.set('#000000'); }
    });
    needs = true;
  }
  function setLive(state) {      // {leds:{ref:bool}, segs:{ref:'abc'}, down:{ref:bool}, review:bool, dip:[bool x8]}
    for (const ref in state.leds) { const g = parts[ref].grp.userData; g.led.material.emissive.set(state.leds[ref] ? g.ledColor : '#000000'); g.led.material.emissiveIntensity = state.leds[ref] ? 1.6 : 0; }
    for (const ref in state.segs) { const sg = parts[ref].grp.userData.segs; for (const s in sg) { const on = state.segs[ref].includes(s); sg[s].material.color.set(on ? '#ff3b30' : '#3a1113'); sg[s].material.emissive.set(on ? '#ff2a1f' : '#000000'); sg[s].material.emissiveIntensity = on ? 1.4 : 0; } }
    for (const ref in state.down) { const cap = parts[ref].grp.userData.cap; if (cap) cap.position.y = state.down[ref] ? 4.0 : 4.9; }
    const sw = parts.SW1.grp.userData; sw.slide.position.x = sw.slideX + (state.review ? -1.6 : 1.6);
    const dp = parts.DSW1.grp.userData; dp.nubs.forEach((n, i) => { n.position.z = dp.nubZ + (state.dip[i] ? -1.5 : 1.5); });
    needs = true;
  }

  // ---------- markers for a selected hole pair / pin
  let marker;
  function mark(points) {
    if (marker) { scene.remove(marker); marker = null; }
    if (!points || !points.length) { needs = true; return; }
    marker = new T.Group();
    points.forEach(h => { const [x, z] = holeXZ(h); const m = new T.Mesh(new T.TorusGeometry(2.1, 0.42, 8, 24), new T.MeshBasicMaterial({ color: '#00d1b2', depthTest: false, transparent: true })); m.rotation.x = Math.PI / 2; m.position.set(x, 1.2, z); m.renderOrder = 6; marker.add(m); });
    scene.add(marker); needs = true;
  }

  function resize() {
    const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix(); needs = true;
  }
  function frame(now) {
    if (cam.anim) {
      const k = Math.min(1, (now - cam.anim.t0) / 550), e = 1 - Math.pow(1 - k, 3), f = cam.anim.from, t = cam.anim.to;
      cam.target.lerpVectors(f.t, t.t, e); cam.dist = f.d + (t.d - f.d) * e; cam.pol = f.p + (t.p - f.p) * e; cam.az = f.a + (t.a - f.a) * e;
      if (k >= 1) cam.anim = null; applyCam();
    }
    if (marker) { marker.children.forEach(m => m.scale.setScalar(1 + 0.18 * Math.sin(now / 160))); needs = true; }
    if (api.onFrame) api.onFrame(now);
    if (needs) { needs = false; renderer.render(scene, camera); }
    requestAnimationFrame(frame);
  }
  function project(v) { const p = v.clone().project(camera), r = canvas.getBoundingClientRect(); return [(p.x + 1) / 2 * r.width, (1 - p.y) / 2 * r.height, p.z < 1]; }

  const api = {
    init(hostEl, bg) {
      host = hostEl; canvas = host.querySelector('canvas');
      window.CONTENT.CLASSES.forEach(c => { CLS[c.id] = c.color; });
      renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false });
      scene = new T.Scene(); scene.background = new T.Color(bg);
      camera = new T.PerspectiveCamera(32, 1, 5, 6000);
      scene.add(new T.HemisphereLight('#ffffff', '#8a8f98', 0.95));
      const d = new T.DirectionalLight('#ffffff', 0.75); d.position.set(-200, 500, 260); scene.add(d);
      const L = window.GUIDE.layout, g = G();
      const maxx = Math.max(...L.boards.map(b => b.gx)), maxy = Math.max(...L.boards.map(b => b.gy));
      origin = { x: (maxx * g.px + g.bw) / 2, z: (maxy * g.py + g.bh) / 2 };
      const bench = new T.Mesh(new T.PlaneGeometry(4000, 4000), new T.MeshStandardMaterial({ color: bg, roughness: 1 })); bench.rotation.x = -Math.PI / 2; bench.position.y = -8.2; scene.add(bench); api.bench = bench;
      buildBoards(); L.parts.forEach(buildPart); buildWires();
      controls(); resize(); new ResizeObserver(resize).observe(host);
      api.home(true); requestAnimationFrame(frame);
    },
    setBackground(c) { scene.background.set(c); api.bench.material.color.set(c); needs = true; },
    home(now) { const t = new T.Vector3(0, 0, 8), a = camera.aspect || 1.5, k = Math.tan(16 * Math.PI / 180); const d = Math.max(200 / (k * a), 150 / k); if (now) { cam.target.copy(t); cam.dist = d; cam.pol = 0.5; cam.az = 0; applyCam(); } else flyTo(t, d, 0.5, 0); },
    top() { flyTo(cam.target, cam.dist, 0.02, 0); },
    focusBoard(i) { const b = boards[i].mesh.position; flyTo(new T.Vector3(b.x, 0, b.z), 215, 0.42, 0); },
    focusPoints(holes, minDist) {
      if (!holes.length) return; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      holes.forEach(h => { const [x, z] = holeXZ(h); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); });
      const span = Math.max(x1 - x0, (z1 - z0) * 1.6);
      flyTo(new T.Vector3((x0 + x1) / 2, 0, (z0 + z1) / 2), Math.max(minDist || 90, span * 1.9 + 60), Math.min(cam.pol, 0.75));
    },
    holeXZ, cutLength, wirePlan, setFit, fit, FIT0, applyView, wireColors, setLive, mark, hit, holeName, rowLabel, setFlip, project, parts, wires,
    partTop(ref) { const g = parts[ref].grp.userData; return new T.Vector3(g.center.x, (g.top || 5) + 2, g.center.z); },
    refresh() { needs = true; },
  };
  return api;
})();
