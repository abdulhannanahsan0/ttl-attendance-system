/* Interface for the attendance build guide. */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const L = window.GUIDE.layout, C = window.CONTENT, S = window.Scene3D, { Sim, SEG, MS } = window.AttSim;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const store = { get(k, d) { try { const v = localStorage.getItem('att.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem('att.' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } } };
  const cls = {}; C.CLASSES.forEach(c => { cls[c.id] = c; });

  // ---------------- indexes
  const P = {}; L.parts.forEach(p => { P[p.ref] = p; });
  const netPins = {}, netWires = {}, stripKey = h => h[0] + '|' + h[1] + '|' + (h[2].length > 1 ? h[2] : 'abcde'.includes(h[2]) ? 't' : 'b');
  L.parts.forEach(p => p.pins.forEach(q => { if (q.net) (netPins[q.net] = netPins[q.net] || []).push({ ref: p.ref, pin: q }); }));
  L.wires.forEach(w => { (netWires[w.net] = netWires[w.net] || []).push(w.id); });
  const bname = i => L.boards[i].name;
  const isPower = n => n === 'VCC' || n === 'GND';

  // ---------------- simulator
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const roms = { U4: b64(window.GUIDE.roms.U4), U5: b64(window.GUIDE.roms.U5) };
  let sim = new Sim(L.sim, roms, { lecture: 1 }); sim.wait(300 * MS);
  const alias = {}, analog = new Set(['OSC_T', 'OSC_DC', 'OSC_CV', 'KEY_CV', 'T1_C', 'T1_RC', 'T2_C', 'T2_RC']);
  L.parts.forEach(p => { if (p.kind === 'res' && /^RS\d/.test(p.ref)) alias[p.pins[1].net] = p.pins[0].net; });
  alias.BUZ_B = 'BUZZ';
  function level(n) {
    if (!n) return undefined; if (n === 'VCC') return 1; if (n === 'GND') return 0;
    if (analog.has(n)) return undefined; if (/^D1\d_A$/.test(n)) return 1; if (n === 'BUZ_C') return sim.n('BUZZ') ? 0 : 1;
    if (alias[n]) n = alias[n];
    return sim.value[n];
  }
  const btnOf = {}; ['K0', 'K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8', 'K9', 'CLR_RC', 'ENTER_N', 'UNLOCK_N', 'CNTRST_RC'].forEach(n => { btnOf[n] = sim.buttonOn(n); });
  const refNet = {}; L.parts.forEach(p => { if (p.kind === 'button') refNet[p.ref] = p.pins[0].net; });
  const uiQ = [];
  const later = (ms, fn) => uiQ.push({ at: sim.t + ms * MS, fn });
  function press(net, on) { sim.setSwitch(btnOf[net], on); }
  function segsOf(u) { let s = ''; for (const x of 'abcdefg') if (sim.v(u, 'Q' + x.toUpperCase()) === 0) s += x; return s; }
  function digitOf(u) { const s = segsOf(u); if (!s) return ' '; for (let k = 0; k < 10; k++) if (SEG[k] === s) return String(k); return '?'; }

  // state names (same trie as make_roms.py)
  const codes = { '': 0 }, prefixOf = { 0: '' };
  (function () {
    let nr = 1, np = 0x100; const bcd = r => (Math.floor(r / 10) << 4) | (r % 10);
    for (const [roll, pin] of window.GUIDE.roster) {
      const seq = roll + pin;
      for (let d = 1; d <= 6; d++) {
        const pre = seq.slice(0, d); if (pre in codes) continue;
        codes[pre] = d === 6 ? (0x700 | bcd(+roll)) : d === 2 ? (0x300 | bcd(+roll)) : d < 2 ? nr++ : np++;
        prefixOf[codes[pre]] = pre;
      }
    }
  })();
  function stateInfo(st, review) {
    const hex = st.toString(16).toUpperCase().padStart(3, '0'), low = st & 0x3FF, roll = ((st >> 4) & 15) + '' + (st & 15);
    if (st >> 10) return { hex, node: 'accept', text: 'ACCEPT: roll ' + roll + ' and its PIN are correct' };
    if (low === 0) return { hex, node: 'start', text: 'START: waiting for the first roll digit' };
    if (low === 0x1FF) return { hex, node: 'dead', text: 'DEAD: no student matches. Waits for CLR.' };
    if ((low >> 8) === 3) return review ? { hex, node: 'review', text: 'REVIEW: showing roll ' + roll } : { hex, node: 'roll', text: 'Roll ' + roll + ' recognised. Waiting for the PIN.' };
    const pre = prefixOf[low];
    if (pre !== undefined && pre.length === 1) return { hex, node: 'd1', text: 'First roll digit typed (' + pre + ')' };
    if (pre !== undefined) return { hex, node: 'pin', text: 'PIN: ' + (pre.length - 2) + ' of 4 digits correct so far' };
    return { hex, node: 'dead', text: 'Unused state' };
  }

  // ---------------- UI state
  const ui = { tab: store.get('tab', 'build'), sel: null, classesOff: new Set(), live: store.get('live', false), builtOnly: false,
    done: new Set(store.get('done', [])), bought: new Set(store.get('bought', [])), flip: store.get('flip', false), tour: -1, tourFocus: null, cur: null };
  const hn = h => S.holeName(h);

  // ---------------- build steps
  const ORDER = ['G', 'E', 'C', 'A', 'D', 'F', 'B'];
  const steps = [];
  function partLine(p) {
    const b = p.board, k = p.kind, h = q => hn(q.hole);
    if (k === 'ic') return `<b>${p.ref}</b> ${p.value} <span class="where">pin 1 at ${h(p.pins[0])}, notch to the left</span>`;
    if (k === 'seg7') return `<b>${p.ref}</b> display <span class="where">pin 1 (bottom left) at ${h(p.pins[0])}, decimal point bottom right</span>`;
    if (k === 'button') return `<b>${p.ref}</b> button "${esc(p.value)}" <span class="where">legs at ${h(p.pins[0])}, ${h(p.pins[1])}, ${h(p.pins[2])}, ${h(p.pins[3])}</span>`;
    if (k === 'dip') return `<b>${p.ref}</b> DIP switch <span class="where">switch 1 at column ${p.col}, across the centre gap</span>`;
    if (k === 'slide') return `<b>${p.ref}</b> slide switch <span class="where">${h(p.pins[0])}, ${h(p.pins[1])}, ${h(p.pins[2])}</span>`;
    if (k === 'npn') return `<b>${p.ref}</b> ${p.value} <span class="where">C ${h(p.pins[0])}, B ${h(p.pins[1])}, E ${h(p.pins[2])}, flat face towards you</span>`;
    if (k === 'power') return `<b>${p.ref}</b> 5 V input <span class="where">+ to ${h(p.pins[0])}, − to ${h(p.pins[1])}</span>`;
    const pol = { ecap: ['+ leg', '− leg (stripe)'], diode: ['plain end', 'banded end'], led: ['long leg', 'short leg'], buzzer: ['+', '−'] }[k] || ['', ''];
    const nm = { res: 'resistor', cap: 'capacitor', ecap: 'electrolytic', diode: 'diode', led: 'LED', buzzer: 'buzzer' }[k];
    return `<b>${p.ref}</b> ${esc(p.value)} ${nm} <span class="where">${pol[0]} ${h(p.pins[0])} → ${pol[1]} ${h(p.pins[1])}</span>`;
  }
  const cutCm = w => (S.cutLength(w).total / 10).toFixed(1);
  const cm = v => (v / 10).toFixed(1);
  const cutHTML = w => { const k = S.cutLength(w); return `<b class="cut">Cut ${cutCm(w)} cm</b><span class="cutparts">${cm(k.strip)} bare + ${cm(k.sleeve)} insulated + ${cm(k.strip)} bare</span>`; };
  const ARROW = { over: '', left: '↰', right: '↱', back: '↩', jog: '~', down: '' };
  function bendText(b, i, n) {
    if (b.kind === 'over') return `Bend 90°. The bare end points down into the hole, the wire heads <b>${b.dir}</b>`;
    if (b.kind === 'down') return 'Bend 90° <b>down</b> into the second hole';
    if (b.kind === 'jog') return `Small sideways step of ${Math.round(b.short * 10) / 10} mm, then carry on <b>${b.dir}</b>`;
    if (b.kind === 'back') return `Turn back <b>${b.dir}</b>`;
    return `Bend 90° flat, <b>${b.kind}</b> turn (now heading ${b.dir})`;
  }
  // the wire drawn straight, before bending: a tick at every bend, distances between ticks
  function stripSVG(w) {
    const k = S.wirePlan(w), c = cls[w.cls], W0 = 340, n = k.pieces.length, min = Math.min(38, (W0 - 8) / n), sum = k.total;
    const free = W0 - 8 - min * n, px = k.pieces.map(v => min + free * v / sum); let x = 4, g = '';
    const id = 'sw' + w.id + Math.random().toString(36).slice(2, 6);
    const fill = c.band ? `<defs><linearGradient id="${id}" x1="0" x2="18" y1="0" y2="0" gradientUnits="userSpaceOnUse" spreadMethod="repeat"><stop offset="${1 - c.share}" stop-color="${c.color}"/><stop offset="${1 - c.share}" stop-color="${c.band}"/></linearGradient></defs>` : '';
    const bareA = px[0] * Math.min(1, k.strip / k.pieces[0]), bareB = px[n - 1] * Math.min(1, k.strip / k.pieces[n - 1]);
    g += `<rect x="4" y="33" width="${W0 - 8}" height="4" fill="#c98b4a"/><rect x="${4 + bareA}" y="30" width="${W0 - 8 - bareA - bareB}" height="10" rx="2" fill="${c.band ? `url(#${id})` : c.color}" stroke="#495057" stroke-width=".8"/>`;
    px.forEach((p, i) => {
      g += `<text x="${x + p / 2}" y="58" text-anchor="middle" class="sv">${cm(k.pieces[i])}</text>`; x += p;
      if (i < n - 1) g += `<line x1="${x}" x2="${x}" y1="22" y2="46" stroke="var(--hi)" stroke-width="2"/><circle cx="${x}" cy="12" r="9" fill="var(--hi)"/><text x="${x}" y="16" text-anchor="middle" class="sn">${i + 1}</text>`;
    });
    return `<svg class="strip" viewBox="0 0 ${W0} 64" role="img" aria-label="Bend positions along the straight wire, in cm">${fill}${g}</svg>`;
  }
  function bendTable(w) {
    const k = S.wirePlan(w), n = k.bends.length;
    return `<table class="live bends"><tr><th>Bend</th><th>From last</th><th>From start</th><th>What to do</th></tr>${k.bends.map((b, i) => `<tr><td><b>${i + 1}</b> ${ARROW[b.kind]}</td><td>${cm(b.gap)} cm</td><td>${cm(b.at)} cm</td><td>${bendText(b, i, n)}</td></tr>`).join('')}<tr><td>End</td><td>${cm(k.tail)} cm</td><td>${cm(k.total)} cm</td><td>Other bare end</td></tr></table>`;
  }
  function wireLine(w) {
    const c = cls[w.cls];
    return `<i class="sw" style="background:${c.bg}"></i>${c.wire} <span class="where">${hn(w.a)} → ${hn(w.b)}</span> <span class="len">cut ${cutCm(w)} cm</span> <span class="net">${w.net}</span>`;
  }
  (function makeSteps() {
    const T = (id, html) => ({ id: 't:' + id, html });
    steps.push({ title: 'Before you start', note: 'Read once. Tick each line when it is true.', items: [
      T('p1', 'Clip the 7 boards together in 2 columns and 4 rows as shown, and label them A to G with tape.'),
      T('p2', 'Turn every board so column 1 is on the left. Check the row letters against the switch above.'),
      T('p3', 'Program U4 with fsm_lo.bin and U5 with fsm_hi.bin, clear U8, and label all three chips.'),
      T('p4', 'Cut and strip wires as you go: about 7 mm bare at each end. Lay them flat with square bends.'),
      T('p5', 'Keep the power off while you place parts and wires. Never pull a chip with the power on.')] });
    const rail = L.wires.filter(w => w.kind === 'rail'), bridge = L.wires.filter(w => w.kind === 'bridge');
    steps.push({ title: 'Power rails', note: 'Every + rail joins every other + rail, and the same for −. The short centre bridges are only needed on boards whose red and blue lines have a gap in the middle. Fitting them anyway does no harm.',
      items: [{ id: 'p:J1' }].concat(L.parts.filter(p => /^CB/.test(p.ref)).map(p => ({ id: 'p:' + p.ref })), rail.map(w => ({ id: 'w:' + w.id })), bridge.map(w => ({ id: 'w:' + w.id })),
        [T('pw', 'Power test: connect 5 V. Measure between a + rail and a − rail on every board: 4.9 to 5.2 V. Then disconnect.')]) });
    const built = new Set();
    ORDER.forEach(bn => {
      const bi = L.boards.findIndex(b => b.name === bn), title = 'Board ' + bn + ': ' + L.boards[bi].title;
      built.add(bi);
      const ps = L.parts.filter(p => p.board === bn && !/^(CB|J1)/.test(p.ref));
      const rank = p => ({ ic: 0, seg7: 1, dip: 1, button: 2, slide: 2, res: 4, diode: 5, cap: 6, ecap: 6, led: 3, npn: 3, buzzer: 3 }[p.kind]);
      ps.sort((a, b) => rank(a) - rank(b) || a.pins[0].hole[1] - b.pins[0].hole[1]);
      steps.push({ title: title + ' · parts', board: bi, items: ps.map(p => ({ id: 'p:' + p.ref })) });
      steps.push({ title: title + ' · power jumpers', board: bi, note: 'Plain white to a + rail, plain black to a − rail. These are short. Do not use the white/grey or black/grey banded wire here.',
        items: L.wires.filter(w => w.kind === 'power' && w.a[0] === bi).sort((a, b) => a.a[1] - b.a[1]).map(w => ({ id: 'w:' + w.id })) });
      const sig = L.wires.filter(w => w.kind === 'signal' && (w.a[0] === bi || w.b[0] === bi) && built.has(w.a[0]) && built.has(w.b[0]) && !w._s);
      sig.forEach(w => { w._s = 1; });
      sig.sort((a, b) => (a.cls < b.cls ? -1 : a.cls > b.cls ? 1 : 0) || a.net.localeCompare(b.net, undefined, { numeric: true }));
      steps.push({ title: title + ' · signal wires', board: bi, items: sig.map(w => ({ id: 'w:' + w.id })) });
      if (bn === 'A') steps.push({ title: 'Test 1 · keypad, state machine, roll display', test: true, items: [
        T('t1a', 'Power on. All displays blank. Press CLR.'), T('t1b', 'Type 0: DS1 shows 0. Type 1: DS1 shows 1 while held, then DS2 DS3 show 01.'),
        T('t1c', 'Type 4 1 2 0: DS1 stays blank. After the last digit DS2 DS3 show 01 again.'), T('t1d', 'CLR, then 9 8: DS2 DS3 stay blank (98 is not on the list).')] });
      if (bn === 'F') steps.push({ title: 'Test 2 · marking, lights, lockout', test: true, items: [
        T('t2a', 'Lecture switch: only switch 1 ON (lecture 01). MODE on entry.'), T('t2b', 'CLR, 01 4120, ENTER: green. ENTER again: nothing changes.'),
        T('t2c', 'CLR, 01 4120, ENTER: yellow.'), T('t2d', 'CLR, 21 8816, ENTER: red and buzzer. Twice more: LOCKED lights. ENTER now does nothing.'),
        T('t2e', 'UNLOCK: the LOCKED light goes off.')] });
      if (bn === 'B') steps.push({ title: 'Test 3 · count and review', test: true, items: [
        T('t3a', 'COUNT RESET: DS4 DS5 show 00. Mark two new students: 02. A yellow or red does not change it.'),
        T('t3b', 'MODE to review: the roll display scans and stops on the first marked roll.'), T('t3c', 'Tap any digit key: it moves to the next marked roll, and wraps around.'),
        T('t3d', 'MODE to entry, CLR. Done.')] });
    });
  })();
  const itemIndex = {}; steps.forEach((s, si) => s.items.forEach(it => { itemIndex[it.id] = si; }));
  const allItems = steps.flatMap(s => s.items.map(i => i.id));
  function itemHTML(it) { if (it.html) return it.html; const [t, id] = it.id.split(':'); return t === 'p' ? partLine(P[id]) : wireLine(L.wires[+id]); }

  // ---------------- view
  function focusFor(sel) {
    if (!sel) return null;
    const parts = new Set(), wires = new Set(), marks = [];
    const addNet = n => { (netWires[n] || []).forEach(w => wires.add(w)); (netPins[n] || []).forEach(x => parts.add(x.ref)); };
    if (sel.type === 'part') {
      const p = P[sel.ref]; parts.add(p.ref);
      const strips = new Set(p.pins.map(q => stripKey(q.hole)));
      p.pins.forEach(q => { if (q.net && !isPower(q.net)) addNet(q.net); });
      L.wires.forEach(w => { if (isPower(w.net) && w.kind === 'power' && (strips.has(stripKey(w.a)) || strips.has(stripKey(w.b)))) wires.add(w.id); });
      if (p.pins.every(q => !q.net || isPower(q.net))) p.pins.forEach(q => marks.push(q.hole));
    } else if (sel.type === 'net') { addNet(sel.net); if (sel.pin) marks.push(sel.pin); }
    else if (sel.type === 'wire') { const w = L.wires[sel.id]; if (isPower(w.net)) { wires.add(w.id); (netPins[w.net] || []).forEach(x => { if (x.pin.hole[0] === w.a[0] && stripKey(x.pin.hole) === stripKey(w.a)) parts.add(x.ref); }); } else addNet(w.net); marks.push(w.a, w.b); }
    else if (sel.type === 'group') { sel.parts.forEach(r => parts.add(r)); sel.nets.forEach(addNet); sel.parts.forEach(r => parts.add(r)); }
    return { parts, wires, marks };
  }
  function refreshView() { renderCut();
    const v = { classesOff: ui.classesOff, hideParts: new Set(), hideWires: new Set(), parts: null, wires: null };
    if (ui.tab === 'build' && ui.builtOnly) {
      allItems.forEach(id => { if (ui.done.has(id) || id === ui.cur) return; const [t, x] = id.split(':'); if (t === 'p') v.hideParts.add(x); else if (t === 'w') v.hideWires.add(+x); });
    }
    const f = focusFor(ui.sel || ui.tourFocus);
    if (f) { v.parts = f.parts; v.wires = f.wires; }
    S.applyView(v); S.mark(f ? f.marks : null);
  }
  function select(sel, opts) {
    ui.sel = sel; opts = opts || {};
    if (sel && !opts.keepTab && sel.type !== 'group') showTab('inspect');
    refreshView(); renderInspector();
    if (sel && opts.fly !== false) {
      const f = focusFor(sel); let holes = [];
      if (sel.type === 'part') holes = P[sel.ref].pins.map(q => q.hole);
      else if (sel.type === 'wire') holes = [L.wires[sel.id].a, L.wires[sel.id].b];
      else if (sel.type === 'net') holes = (netPins[sel.net] || []).map(x => x.pin.hole);
      if (sel.type === 'part' && opts.wide) { f.wires.forEach(id => { holes.push(L.wires[id].a, L.wires[id].b); }); }
      if (holes.length && !isPower(sel.net || '')) S.focusPoints(holes, sel.type === 'part' ? 210 : 170);
    }
    $('#clearSel').hidden = !ui.sel && !ui.tourFocus;
  }
  // labels floating on the selected wire: bend numbers, and the distance between bends
  function renderSeg(w) {
    const el = $('#segLabels'); if (!w) { el.innerHTML = ''; el._p = null; return; }
    const k = S.wirePlan(w), p = [];
    el.innerHTML = k.bends.map((b, i) => { p.push(b.pos); return `<i class="bn">${i + 1}</i>`; }).join('') + k.mids.map(m => { p.push(m.pos); return `<i class="bl">${cm(m.len)} cm</i>`; }).join('');
    el._p = p;
  }
  function placeSeg() {
    const el = $('#segLabels'); if (!el._p) return; const r = $('#stage').getBoundingClientRect(), at = [];
    [...el.children].forEach((c, i) => {
      const q = S.project(el._p[i]); const num = c.className === 'bn'; let x = q[0], y = q[1] - (num ? 16 : -16);
      for (let t = 0; t < 6 && at.some(a => Math.abs(a[0] - x) < (a[2] + (num ? 10 : 26)) && Math.abs(a[1] - y) < 18); t++) y += num ? -18 : 18;
      at.push([x, y, num ? 10 : 26]);
      c.style.display = q[2] && x > 0 && y > 0 && x < r.width && y < r.height ? '' : 'none'; c.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    });
  }
  const FITS = [['rail', 'Row a to the nearest rail hole'], ['stack', 'Bottom − rail to top + rail of the board below'], ['side', 'Column 63 to column 1 of the board on the right'], ['strip', 'Bare wire at each end'], ['extra', 'Spare per wire']];
  function applyFit() {
    S.setFit(store.get('fit', {}));
    renderBuild(); renderInspector(); renderCut(); if ($('#shopBody').innerHTML) renderShop();
  }
  function renderFit() {
    $('#fitBox').innerHTML = `<p class="hint">Measure these on your boards with a ruler, from hole centre to hole centre, in mm. Every cut and bend length updates.</p>` +
      FITS.map(([k, t]) => `<label>${t}<span><input type="number" step="0.1" min="0" max="60" data-fit="${k}" value="${S.fit[k]}"> mm</span></label>`).join('') +
      `<label>I press wires flat on the board (ignore the drawn heights)<span><input type="checkbox" data-fit="flat" ${S.fit.flat ? 'checked' : ''}></span></label><button class="mini" id="fitReset">Reset</button>`;
  }
  function renderCut() {
    renderSeg(ui.sel && ui.sel.type === 'wire' ? L.wires[ui.sel.id] : null);
    const el = $('#cutCard'), w = ui.sel && ui.sel.type === 'wire' ? L.wires[ui.sel.id] : null; el.hidden = !w; if (!w) return;
    const c = cls[w.cls]; el.innerHTML = `${cutHTML(w)}${stripSVG(w)}<span class="cutwhere"><i class="sw" style="background:${c.bg}"></i>${c.wire} · ${hn(w.a)} → ${hn(w.b)}</span>`;
  }

  // ---------------- inspector
  const lv = n => { const v = level(n); return v === undefined ? 'x' : v; };
  const dot = n => `<i class="lv lv${lv(n)}" data-lv="${esc(n || '')}"></i>`;
  const chip = n => n ? `<button class="net c-${L.nets[n] || 'ctrl'}" data-net="${esc(n)}">${esc(n)}</button>` : '<span class="nc">not connected</span>';
  function pinout(p) {
    const n = p.pins.length, half = n / 2; let rows = '';
    for (let i = 0; i < half; i++) {
      const a = p.pins[i], b = p.pins[n - 1 - i];
      rows += `<tr><td class="pn-net r">${chip(a.net)} ${dot(a.net)}</td><td class="pn-name r">${esc(a.name.replace(/^[A-F]:/, ''))}</td><td class="pn-num">${a.id}</td>
        <td class="pn-body">${i === 0 ? '<span class="notch"></span>' : ''}</td>
        <td class="pn-num">${b.id}</td><td class="pn-name">${esc(b.name.replace(/^[A-F]:/, ''))}</td><td class="pn-net">${dot(b.net)} ${chip(b.net)}</td></tr>`;
    }
    return `<div class="scrollx"><table class="pinout">${rows}</table></div>`;
  }
  const gateDefs = { '74LS00': [['A', [1, 2], 3], ['B', [4, 5], 6], ['C', [10, 9], 8], ['D', [13, 12], 11]], '74LS10': [['A', [1, 2, 13], 12], ['B', [3, 4, 5], 6], ['C', [9, 10, 11], 8]],
    '74LS20': [['A', [1, 2, 4, 5], 6], ['B', [9, 10, 12, 13], 8]], '74LS14': [['A', [1], 2], ['B', [3], 4], ['C', [5], 6], ['D', [13], 12], ['E', [11], 10], ['F', [9], 8]] };
  const pinNet = (p, num) => (p.pins.find(q => q.id === num) || {}).net;
  const bit = n => { const v = level(n); return v === undefined ? '?' : v; };
  const liveRow = (cells, on) => `<tr class="${on ? 'on' : ''}">${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
  function liveHTML(p) {
    const t = p.value, N = num => pinNet(p, num), B = num => bit(N(num));
    if (gateDefs[t]) {
      const inv = t === '74LS14';
      let h = `<table class="live"><tr><th>Gate</th><th>Inputs</th><th>Output</th></tr>`;
      for (const [g, ins, out] of gateDefs[t]) {
        const used = N(out) !== undefined;
        h += liveRow([g, ins.map(i => `${chip(N(i))} = <b>${B(i)}</b>`).join('<br>'), used ? `${chip(N(out))} = <b>${B(out)}</b>` : '<span class="nc">spare</span>'], used && B(out) === 0);
      }
      return h + `</table><p class="rule">${inv ? 'Output is the opposite of the input.' : 'Output is 0 only when every input is 1. Highlighted rows are gates whose output is 0 right now.'}</p>`;
    }
    if (t === '74LS147') {
      let key = 0; for (let i = 9; i > 0; i--) if (level('K' + i) === 0) { key = i; break; }
      let h = '<table class="live"><tr><th>Key held</th><th>/A3 /A2 /A1 /A0</th><th>Digit</th></tr>';
      for (let k = 0; k <= 9; k++) h += liveRow([k === 0 ? 'none (or 0)' : k, (15 - k).toString(2).padStart(4, '0').split('').join(' '), k], k === key);
      return h + '</table><p class="rule">Outputs are inverted. U3 flips them back.</p>';
    }
    if (t === '74LS175' || t === '74LS273') {
      const nb = t === '74LS273' ? 8 : 4, clr = bit(N(1)) === 0;
      const dq = t === '74LS273' ? [[3, 2], [4, 5], [7, 6], [8, 9], [13, 12], [14, 15], [17, 16], [18, 19]] : [[4, 2], [5, 7], [12, 10], [13, 15]];
      let h = '<table class="live"><tr><th>Bit</th><th>D (waiting)</th><th>Q (stored)</th></tr>';
      dq.forEach(([d, q], i) => { h += liveRow([i, `${chip(N(d))} = <b>${B(d)}</b>`, N(q) ? `${chip(N(q))} = <b>${B(q)}</b>` : `<b>${sim.regs && sim.regs[p.ref] ? sim.regs[p.ref][i] : '?'}</b> <span class="nc">(pin unused)</span>`], false); });
      h += '</table><table class="live"><tr><th>Condition</th><th>What happens</th></tr>' +
        liveRow(['/CLR = 0', 'All Q forced to 0'], clr) + liveRow(['CLK rises', 'Q copies D'], false) + liveRow(['otherwise', 'Q holds its value'], !clr) + '</table>';
      return h + `<p class="rule">Clock: ${chip(N(t === '74LS273' ? 11 : 9))} = ${B(t === '74LS273' ? 11 : 9)}. Clear: ${chip(N(1))} = ${B(1)}.</p>`;
    }
    if (t === 'AT28C256' && p.ref !== 'U8') {
      const st = sim.state(), low = st & 0x3FF, db = [0, 1, 2, 3].reduce((a, i) => a | (sim.n('DB' + i) << i), 0), mode = sim.n('REVIEW');
      const addr = (mode << 14) | (low << 4) | db, nxt = roms.U4[addr] | ((roms.U5[addr] & 7) << 8), ni = stateInfo(nxt, mode);
      return `<table class="live"><tr><th>Address part</th><th>Pins</th><th>Now</th></tr>
        ${liveRow(['Digit in the key buffer', 'A0-A3', db], false)}${liveRow(['Current state (S0-S9)', 'A4-A13', low.toString(16).toUpperCase().padStart(3, '0') + ' hex'], false)}${liveRow(['Mode', 'A14', mode ? '1 = review' : '0 = entry'], false)}
        ${liveRow(['<b>Address</b>', '', '<b>' + addr.toString(16).toUpperCase().padStart(4, '0') + ' hex</b>'], true)}</table>
        <p class="rule">Byte stored there: <b>${roms[p.ref][addr].toString(16).toUpperCase().padStart(2, '0')} hex</b>. Together U4 and U5 say: if the clock ticks now, go to state <b>${ni.hex}</b> (${esc(ni.text)}).</p>
        <p class="rule">The ROM never changes. It is a lookup table with one row for every combination of mode, state and digit: 32,768 rows.</p>`;
    }
    if (p.ref === 'U8') {
      const lec = sim.lecture, st = sim.state(), roll = ((st >> 4) & 15) * 10 + (st & 15), base = (Math.floor(lec / 10) << 12) | ((lec % 10) << 8);
      let grid = ''; for (const [r] of window.GUIDE.roster) { const a = base | (Math.floor(+r / 10) << 4) | (+r % 10); grid += `<span class="cell ${sim.ram[a] & 1 ? 'on' : ''}">${r}</span>`; }
      return `<table class="live"><tr><th>Address part</th><th>Pins</th><th>Now</th></tr>
        ${liveRow(['Roll (state bits S0-S7)', 'A0-A7', ((st & 0xFF).toString(16).toUpperCase().padStart(2, '0'))], false)}${liveRow(['Lecture (DIP switch)', 'A8-A14', String(lec).padStart(2, '0')], false)}
        ${liveRow(['Data bit 0 (AD0)', 'I/O0', bit('AD0') + (bit('AD0') === 1 ? ' = marked' : ' = not marked')], bit('AD0') === 1)}</table>
        <p class="rule">Writes so far: <b>${sim.writes.length}</b>. Students marked in lecture ${String(lec).padStart(2, '0')}:</p><div class="grid">${grid}</div>
        <p class="rule">Reading is the normal condition. A write happens only when /OE goes high and /WE pulses low: the resistors then hold the data pins at 0000 0001.</p>`;
    }
    if (t === '74LS123') {
      const row = (g, a, q, w) => liveRow(['One-shot ' + g, `trigger ${chip(N(a))} falling`, `${chip(N(q))} high for ${w}`, (sim.pulses && sim.pulses[p.ref + ':' + g]) || 0], false);
      return `<table class="live"><tr><th></th><th>Starts on</th><th>Output</th><th>Fired</th></tr>${row('A', 1, 13, '4.5 µs')}${liveRow(['One-shot B', `trigger ${chip(N(9))} falling`, `${chip(N(12))} low for 1 µs`, (sim.pulses && sim.pulses['U9:B']) || 0], false)}</table>
        <p class="rule">Pulse width ≈ 0.45 × R × C. A: 10 kΩ and 1 nF. B: 10 kΩ and 220 pF. The pulses are far too short to see on an LED.</p>`;
    }
    if (t === '74LS74') {
      let h = '<table class="live"><tr><th>Flip-flop</th><th>D</th><th>CLK</th><th>/PRE</th><th>/CLR</th><th>Q</th></tr>';
      [['A', 2, 3, 4, 1, 5], ['B', 12, 11, 10, 13, 9]].forEach(([g, d, c, s, r, q]) => { h += liveRow([g, `${chip(N(d))}=${B(d)}`, `${chip(N(c))}=${B(c)}`, `${chip(N(s))}=${B(s)}`, `${chip(N(r))}=${B(r)}`, `${chip(N(q))} = <b>${B(q)}</b>`], B(q) === 1); });
      return h + '</table><table class="live"><tr><th>Condition</th><th>Q becomes</th></tr><tr><td>/PRE = 0</td><td>1</td></tr><tr><td>/CLR = 0</td><td>0</td></tr><tr><td>CLK rises (both high)</td><td>copy of D</td></tr><tr><td>otherwise</td><td>unchanged</td></tr></table>';
    }
    if (t === '74LS47') {
      const code = [7, 1, 2, 6].reduce((a, pn, i) => a | ((level(N(pn)) || 0) << i), 0), bi = bit(N(4));
      let h = '<div class="digits">'; for (let k = 0; k < 10; k++) h += `<span class="cell ${k === code && bi === 1 ? 'on' : ''}">${k}<small>${SEG[k]}</small></span>`;
      return h + `</div><p class="rule">Input number: <b>${code}</b>. /BI = ${bi}: ${bi === 0 ? 'display blanked' : code > 9 ? 'not a digit, so the display shows a blank or odd shape' : 'showing ' + code}. Each output goes low to light its segment.</p>`;
    }
    if (t === '74LS90') {
      const st = sim.counters && sim.counters[p.ref], val = st ? st.a + 2 * st.b : 0, rst = bit(N(2)) === 1 && bit(N(3)) === 1;
      let h = '<div class="digits">'; for (let k = 0; k < 10; k++) h += `<span class="cell ${k === val ? 'on' : ''}">${k}</span>`;
      return h + `</div><p class="rule">Count = <b>${val}</b>. Counts when ${chip(N(14))} falls. Reset (${chip(N(2))}) is ${rst ? 'active: held at 0' : 'off'}.</p>`;
    }
    if (t === 'NE555') {
      if (p.ref === 'U2') return `<table class="live"><tr><th>KEYNODE</th><th>KEYS (output)</th></tr>${liveRow(['below 1/3 of 5 V (a key is held)', '1'], bit('KEYNODE') === 0)}${liveRow(['above 2/3 of 5 V (no key)', '0'], bit('KEYNODE') === 1)}${liveRow(['in between', 'keeps its last value'], false)}</table><p class="rule">That gap between the two thresholds is what removes switch bounce. C1 slows KEYNODE so short glitches never cross it.</p>`;
      return `<table class="live"><tr><th>MODE</th><th>Output</th></tr>${liveRow(['entry (REVIEW = 0): reset held', 'stays 0'], bit('REVIEW') === 0)}${liveRow(['review (REVIEW = 1)', 'square wave, about ' + (1 / sim.oscPeriod).toFixed(0) + ' Hz'], bit('REVIEW') === 1)}</table><p class="rule">C4 charges through R13 + R14 and discharges through R14. Period ≈ 0.693 × (R13 + 2 × R14) × C4.</p>`;
    }
    return '';
  }
  let scopeNets = [];
  function renderInspector() {
    const el = $('#inspect'), sel = ui.sel; scopeNets = [];
    if (!sel || sel.type === 'group') { el.innerHTML = `<div class="empty"><h3>Nothing selected</h3><p>Click any chip, part or wire in the 3D view. Everything it is not connected to fades out.</p><p>Right-click a chip for its datasheet.</p></div>`; return; }
    let h = '';
    if (sel.type === 'part') {
      const p = P[sel.ref], ty = C.TYPES[p.value], pa = C.PASSIVE[p.kind] || {}, ds = (ty && ty.ds) || pa.ds;
      h += `<header class="ihead"><div><h3>${p.ref} <span>${esc(p.kind === 'ic' ? p.value : p.value)}</span></h3><p class="sub">${esc(ty ? ty.name : pa.name || '')} · board ${p.board}</p></div>
        ${ds ? `<a class="btn" href="${ds}" target="_blank" rel="noopener">Datasheet</a>` : ''}</header>`;
      if (p.kind === 'ic') {
        h += `<p class="role">${esc(C.ROLES[p.ref] || '')}</p><p class="what">${esc(ty.what)}</p>
          <h4>Pins and where they go</h4><p class="hint">Top view, as in the datasheet. On the board the notch points left and pin 1 is the bottom-left leg, at ${hn(p.pins[0].hole)}. Click a signal to trace it.</p>${pinout(p)}
          <h4>What it is doing right now</h4><div id="liveBox">${liveHTML(p)}</div><h4>Signals over the last 6 seconds</h4><canvas id="scope" height="10"></canvas>`;
        scopeNets = [...new Set(p.pins.map(q => q.net).filter(n => n && !isPower(n) && !analog.has(n)))].slice(0, 14);
      } else {
        h += `${pa.note ? `<p class="role">${esc(pa.note)}</p>` : ''}${p.decouple ? `<p class="what">Decoupling capacitor for ${p.decouple}. It sits across the + and − rails next to the chip and absorbs the tiny current spikes the chip makes when it switches.</p>` : ''}
          <h4>Legs</h4><table class="live"><tr><th>Leg</th><th>Hole</th><th>Signal</th></tr>${p.pins.map(q => liveRow([esc(q.name), hn(q.hole), q.net ? chip(q.net) + ' ' + dot(q.net) : '<span class="nc">not used</span>'], false)).join('')}</table>`;
      }
    } else {
      const net = sel.type === 'wire' ? L.wires[sel.id].net : sel.net, c = cls[L.nets[net] || (net === 'VCC' ? 'vcc' : 'gnd')];
      h += `<header class="ihead"><div><h3>${esc(net)} <span>${dot(net)}</span></h3><p class="sub">${c.wire} wire · ${esc(c.label)}</p></div></header><p class="role">${esc(C.netInfo(net))}</p>`;
      if (sel.type === 'wire') { const w = L.wires[sel.id]; h += `<h4>This wire</h4><p class="what"><i class="sw" style="background:${c.bg}"></i>${hn(w.a)} → ${hn(w.b)}</p><div class="cutbox">${cutHTML(w)}${stripSVG(w)}</div><h4>Where to bend</h4><p class="hint">Start from the end that goes into ${hn(w.a)}. Distances run along the wire from the cut tip, bare end included. Left and right are seen from above.</p>${bendTable(w)}<p class="fine">Bends closer together than 2.6 mm are given as one bend. Lengths use your measurements under Build, "Match my real boards".</p>`; }
      if (!isPower(net)) {
        h += `<h4>Connected legs</h4><table class="live"><tr><th>Part</th><th>Leg</th><th>Hole</th></tr>${(netPins[net] || []).map(x => `<tr><td><button class="lnk" data-ref="${x.ref}">${x.ref}</button></td><td>${x.pin.id} ${esc(x.pin.name)}</td><td>${hn(x.pin.hole)}</td></tr>`).join('')}</table>
          <h4>Wires (${(netWires[net] || []).length})</h4><ul class="wl">${(netWires[net] || []).map(id => `<li><button class="lnk" data-wire="${id}">${hn(L.wires[id].a)} → ${hn(L.wires[id].b)}</button></li>`).join('')}</ul><h4>Signal over the last 6 seconds</h4><canvas id="scope" height="10"></canvas>`;
        scopeNets = [net];
      } else h += `<p class="what">${net === 'VCC' ? 'Every plain white wire and every + rail.' : 'Every plain black wire and every − rail.'}</p>`;
    }
    el.innerHTML = h; drawScope();
  }
  function drawScope() {
    const cv = $('#scope'); if (!cv || !scopeNets.length) return;
    const css = getComputedStyle(document.documentElement), w = cv.clientWidth || 320, rowH = 22, hgt = scopeNets.length * rowH + 6, dpr = Math.min(2, devicePixelRatio || 1);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(hgt * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hgt * dpr); cv.style.height = hgt + 'px'; }
    const x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, hgt);
    const span = 6000 * MS, t1 = sim.t, t0 = t1 - span, lab = 78, X = t => lab + (t - t0) / span * (w - lab - 4);
    x.font = '11px "JetBrains Mono", ui-monospace, monospace'; x.textBaseline = 'middle';
    scopeNets.forEach((n, i) => {
      const y1 = i * rowH + 5, y0 = y1 + rowH - 9, src = alias[n] || n, hist = sim.history[src] || [];
      x.fillStyle = css.getPropertyValue('--muted'); x.fillText(n.length > 10 ? n.slice(0, 10) : n, 2, y1 + 7);
      x.strokeStyle = css.getPropertyValue('--line'); x.lineWidth = 1; x.beginPath(); x.moveTo(lab, y0 + 2.5); x.lineTo(w - 4, y0 + 2.5); x.stroke();
      let v = hist.length ? 1 - hist[0][1] : (sim.value[src] === undefined ? 1 : sim.value[src]), k = 0;
      if (hist.length && hist[0][0] <= t0) { while (k < hist.length && hist[k][0] <= t0) { v = hist[k][1]; k++; } }
      x.strokeStyle = cls[L.nets[n] || 'ctrl'].color === '#f1f3f5' ? css.getPropertyValue('--fg') : cls[L.nets[n] || 'ctrl'].color; x.lineWidth = 1.6; x.beginPath();
      const Y = b => (b ? y1 : y0); x.moveTo(lab, Y(v));
      for (; k < hist.length; k++) { const px = Math.max(lab, X(hist[k][0])); x.lineTo(px, Y(v)); v = hist[k][1]; x.lineTo(px + 0.8, Y(v)); }
      x.lineTo(w - 4, Y(v)); x.stroke();
    });
  }

  // ---------------- understand tab
  const logItems = [];
  function log(text, parts, nets) { logItems.unshift({ text, parts: parts || [], nets: nets || [] }); if (logItems.length > 9) logItems.pop(); renderLog(); }
  function renderLog() { const el = $('#log'); if (!el) return; el.innerHTML = logItems.map((l, i) => `<li><button data-log="${i}">${l.text}</button></li>`).join('') || '<li class="nc">Press a key on the panel above, or on the 3D keypad.</li>'; }
  const prev = {};
  function watch() {
    const g = n => sim.n(n), st = sim.state(), now = { KEYS: g('KEYS'), CLR_N: g('CLR_N'), ENT_G: g('ENT_G'), ENTER: g('ENTER'), DONE: g('DONE'), LOCKED_N: g('LOCKED_N'), ADV: g('ADV'), st, wr: sim.writes.length,
      cnt: digitOf('U22') + digitOf('U23'), rev: sim.review };
    if (prev.st === undefined) { Object.assign(prev, now); return; }
    const db = [0, 1, 2, 3].reduce((a, i) => a | (g('DB' + i) << i), 0), R = sim.review;
    if (now.CLR_N < prev.CLR_N) log('<b>CLR.</b> The key buffer, the state and DONE are cleared. State is 000.', ['S10', 'U16', 'U3', 'U6', 'U7', 'U11'], ['CLR_RC', 'CLR', 'CLR_N']);
    if (now.KEYS > prev.KEYS && !R) log(`<b>Key ${db} down.</b> Its diode pulls KEYNODE low, U2 raises KEYS, and that edge stores ${db} in U3.`, ['U1', 'U2', 'U3', 'U17', 'DS1'], ['KEYNODE', 'KEYS', 'DB0', 'DB1', 'DB2', 'DB3', 'K' + db]);
    if (now.st !== prev.st) {
      const si = stateInfo(st, R);
      if (!R || si.node !== 'review' || now.ADV === 0) log(`<b>State ${si.hex}.</b> ${esc(si.text)}${R ? '' : '. FSM_CLK rose and U6, U7 loaded the ROM output.'}`, ['U4', 'U5', 'U6', 'U7', 'U14'], ['FSM_CLK', 'S8', 'S9', 'S10']);
    }
    if (now.ENT_G > prev.ENT_G) log(`<b>ENTER accepted.</b> U10 captured OKQ = ${g('S10')} (${g('S10') ? 'entry correct' : 'entry wrong'}) and SAMEQ = ${g('AD0')} (${g('AD0') ? 'already marked' : 'not marked yet'}).`, ['S11', 'U15', 'U16', 'U10'], ['ENTER', 'ENT_G', 'OKQ', 'SAMEQ', 'AD0', 'S10']);
    else if (now.ENTER > prev.ENTER && now.ENT_G === 0) log(`<b>ENTER ignored.</b> ${R ? 'MODE is on review.' : g('LOCKED_N') === 0 ? 'The system is LOCKED. Press UNLOCK.' : 'DONE is already set. Press CLR first.'}`, ['S11', 'U15'], ['ENTER', 'ENT_G_N', 'DONE_N', 'LOCKED_N', 'REVIEW_N']);
    if (now.DONE > prev.DONE) {
      const r = g('GREEN_N') === 0 ? ['GREEN: marked present', 'D11'] : g('YEL_N') === 0 ? ['YELLOW: already marked in this lecture', 'D12'] : ['RED: wrong roll or PIN. The buzzer sounds and the wrong-try counter adds 1', 'D13'];
      log(`<b>ENTER released.</b> DONE = 1. U12 lights ${r[0]}.`, ['U11', 'U12', r[1], 'U24', 'U13'], ['DONE', 'GREEN_N', 'YEL_N', 'RED_N']);
    }
    if (now.wr > prev.wr) { const w = sim.writes[sim.writes.length - 1]; log(`<b>Write.</b> U9 turned U8's outputs off for 4.5 µs and pulsed /WE for 1 µs. U8 stored 01 at lecture ${(w[1] >> 12)}${(w[1] >> 8) & 15}, roll ${(w[1] >> 4) & 15}${w[1] & 15}.`, ['U9', 'U8'], ['GREEN_N', 'WR_ACT', 'WE_N', 'AD0']); }
    if (now.cnt !== prev.cnt) log(`<b>Present count ${now.cnt}.</b>`, ['U20', 'U21', 'U22', 'U23', 'DS4', 'DS5'], ['GREEN_N', 'CNT_U0', 'CNT_U1', 'CNT_U2', 'CNT_U3', 'COUNT_RST']);
    if (now.LOCKED_N < prev.LOCKED_N) log('<b>LOCKED.</b> Three wrong tries in a row. ENTER is blocked until UNLOCK.', ['U24', 'U13', 'U11', 'D14'], ['WQA', 'WQB', 'LOCK_SET_N', 'LOCKED_N']);
    if (now.LOCKED_N > prev.LOCKED_N) log('<b>Unlocked.</b>', ['S12', 'U11', 'U24'], ['UNLOCK_N', 'LOCKED_N', 'WRESET']);
    if (now.rev !== prev.rev) log(now.rev ? '<b>Review mode.</b> U25 starts ticking. The ROM ignores the keys and steps through the class list.' : '<b>Entry mode.</b> The scanner stops. Press CLR before typing.', ['SW1', 'U25', 'U14', 'U15'], ['REVIEW', 'REVIEW_N', 'SCAN_OSC']);
    if (R && now.ADV < prev.ADV) { const si = stateInfo(st, true); log(`<b>Scan stopped.</b> ${esc(si.text)}: AD0 = 1, so U15 holds the clock. Tap a digit key for the next one.`, ['U15', 'U8', 'U14', 'DS2', 'DS3'], ['AD0', 'S9', 'ADV', 'SGN', 'FSM_CLK']); }
    Object.assign(prev, now);
  }
  function renderPanel() {
    const st = sim.state(), si = stateInfo(st, sim.review);
    $('#dEcho').textContent = digitOf('U17'); $('#dRoll').textContent = digitOf('U18') + digitOf('U19'); $('#dCount').textContent = digitOf('U22') + digitOf('U23');
    [['ledG', 'GREEN_N'], ['ledY', 'YEL_N'], ['ledR', 'RED_N'], ['ledL', 'LOCKED_N']].forEach(([id, n]) => $('#' + id).classList.toggle('on', sim.n(n) === 0));
    $('#buzz').classList.toggle('on', sim.n('BUZZ') === 1);
    $('#stHex').textContent = si.hex; $('#stText').textContent = si.text;
    $$('#fsm [data-node]').forEach(n => n.classList.toggle('on', n.dataset.node === si.node));
    $('#modeEntry').classList.toggle('on', !sim.review); $('#modeReview').classList.toggle('on', sim.review);
    $('#lecVal').textContent = String(sim.lecture).padStart(2, '0');
  }
  function runTour(i) {
    ui.tour = i; const stp = C.TOUR[i];
    ui.tourFocus = stp.focus.parts.length ? { type: 'group', parts: stp.focus.parts, nets: stp.focus.nets } : null; ui.sel = null;
    $('#tourTitle').textContent = (i + 1) + ' of ' + C.TOUR.length + ' · ' + stp.title; $('#tourBody').textContent = stp.body;
    $('#tourPrev').disabled = i === 0; $('#tourNext').textContent = i === C.TOUR.length - 1 ? 'Finish' : 'Next step';
    $('#tourCard').hidden = false; $('#tourStart').hidden = true;
    if (!ui.live) setLive(true);
    refreshView(); $('#clearSel').hidden = false;
    if (ui.tourFocus) { const holes = []; stp.focus.parts.forEach(r => P[r].pins.forEach(q => holes.push(q.hole))); S.focusPoints(holes, 170); } else S.home();
    let at = 150; const q = (ms, fn) => { later(at, fn); at += ms; };
    for (const a of stp.run) {
      if (a[0] === 'tap') { q(140, () => press(a[1], true)); q(a[2] || 130, () => press(a[1], false)); }
      else if (a[0] === 'down') q(60, () => press(a[1], true));
      else if (a[0] === 'up') q(140, () => press(a[1], false));
      else if (a[0] === 'type') for (const ch of a[1]) { q(130, () => press('K' + ch, true)); q(130, () => press('K' + ch, false)); }
      else if (a[0] === 'mode') q(60, () => sim.setMode(!!a[1]));
      else if (a[0] === 'lecture') q(30, () => sim.setLecture(a[1]));
    }
  }
  function endTour() { ui.tour = -1; ui.tourFocus = null; $('#tourCard').hidden = true; $('#tourStart').hidden = false; refreshView(); $('#clearSel').hidden = !ui.sel; }
  function setLive(on) { ui.live = on; store.set('live', on); $('#liveBtn').setAttribute('aria-pressed', on); $('#legendMode').textContent = on ? 'Live: red = 1, blue = 0' : 'Wire colours'; if (!on) S.wireColors(null); document.body.classList.toggle('live', on); }

  // ---------------- shopping list
  function bom() {
    const rows = [], add = (g, item, qty, spare, price, note, ds) => rows.push({ g, item, qty, buy: qty === null ? null : qty + spare, price, note: note || '', ds });
    const count = (f, key) => { const m = {}; L.parts.filter(f).forEach(p => { const k = key(p); (m[k] = m[k] || []).push(p.ref); }); return m; };
    const ics = count(p => p.kind === 'ic', p => p.value);
    Object.keys(ics).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).forEach(t => {
      const n = ics[t].length, ty = C.TYPES[t];
      add('Chips', `${t} · ${ty.name}`, n, t === 'AT28C256' ? 1 : n >= 3 ? 1 : 1, C.PRICE[t], t === 'AT28C256' ? 'DIP-28. Any maker\'s 28C256 works. Not 27C256 (needs a UV eraser) and not 62256 (RAM, forgets when the power goes).' : ics[t].join(', '), ty.ds);
    });
    const order = v => { const m = /([\d.]+)(k?)/.exec(v); return parseFloat(m[1]) * (m[2] ? 1000 : 1); };
    const res = count(p => p.kind === 'res', p => p.value);
    Object.keys(res).sort((a, b) => order(a) - order(b)).forEach(v => add('Resistors, ¼ W', v === '330' ? '330 Ω' : v.replace('k', ' kΩ'), res[v].length, 5, [1, 3], { '330': 'One per display segment', '10k': 'Pull-ups, pull-downs, timing', '1k': 'LEDs and buzzer transistor' }[v] || res[v].join(', ')));
    const caps = count(p => p.kind === 'cap' || p.kind === 'ecap', p => p.value + '|' + p.kind);
    const cv = s => { const m = /([\d.]+)([pnu])/.exec(s); return parseFloat(m[1]) * { p: 1, n: 1e3, u: 1e6 }[m[2]]; };
    Object.keys(caps).sort((a, b) => cv(a) - cv(b)).forEach(k => { const [v, kind] = k.split('|'); add('Capacitors', v.replace('uF', ' µF').replace('nF', ' nF').replace('pF', ' pF') + (kind === 'ecap' ? ' electrolytic, 16 V or more' : ' ceramic'), caps[k].length, kind === 'ecap' ? 1 : 3, kind === 'ecap' ? [5, 15] : [2, 6], v === '100nF' ? 'One next to every chip (code 104)' : v === '100uF' ? 'One per board across the rails' : caps[k].join(', ')); });
    const n = f => L.parts.filter(f).length;
    add('Other parts', '7-segment display, 0.56 inch, common anode, single digit', n(p => p.kind === 'seg7'), 1, [25, 50], 'Ask for "common anode". Part numbers like 5161BS.');
    add('Other parts', 'Tactile push button, 6 × 6 mm, 4-leg', n(p => p.kind === 'button'), 2, [5, 12], 'Taller stems or coloured caps make a nicer keypad.');
    add('Other parts', '1N4148 signal diode', n(p => p.kind === 'diode'), 5, [2, 4], '', C.PASSIVE.diode.ds);
    add('Other parts', 'LED 5 mm: 1 green, 1 yellow, 2 red', n(p => p.kind === 'led'), 2, [3, 6], '');
    add('Other parts', 'DIP switch, 8-way', 1, 0, [40, 70], 'Sets the lecture number.');
    add('Other parts', 'Slide switch, 3-pin SPDT, 2.54 mm pitch (SS12D00)', 1, 1, [10, 30], 'MODE: entry or review. Check the pins fit a breadboard.');
    add('Other parts', 'BC547 NPN transistor', 1, 1, [5, 12], '', C.PASSIVE.npn.ds);
    add('Other parts', 'Active buzzer, 5 V', 1, 0, [30, 60], 'The kind that beeps when you give it 5 V.');
    C.EXTRAS.forEach(e => add(e.g, e.item, e.qty, 0, e.price, e.note, e.ds));
    return rows;
  }
  function wireNeeds() {
    const m = {}; L.wires.forEach(w => { m[w.cls] = (m[w.cls] || 0) + S.cutLength(w).total; });
    return C.CLASSES.map(c => ({ c, n: L.wires.filter(w => w.cls === c.id).length, m: Math.max(1, Math.ceil((m[c.id] || 0) / 1000 * 1.4)) }));
  }
  function renderShop() {
    const rows = bom(); let lo = 0, hi = 0, g = '', h = '';
    rows.forEach((r, i) => {
      if (r.g !== g) { g = r.g; h += `<tr class="grp"><th colspan="5">${esc(g)}</th></tr>`; }
      const sub = r.price && r.buy ? [r.price[0] * r.buy, r.price[1] * r.buy] : null; if (sub) { lo += sub[0]; hi += sub[1]; }
      const id = 'b' + i;
      h += `<tr class="${ui.bought.has(r.item) ? 'got' : ''}"><td><input type="checkbox" id="${id}" data-bought="${esc(r.item)}" ${ui.bought.has(r.item) ? 'checked' : ''}></td>
        <td><label for="${id}">${esc(r.item)}</label>${r.ds ? ` <a href="${r.ds}" target="_blank" rel="noopener">datasheet</a>` : ''}${r.note ? `<small>${esc(r.note)}</small>` : ''}</td>
        <td class="num">${r.qty === null ? '' : r.qty}</td><td class="num"><b>${r.buy === null ? 'see below' : r.buy}</b></td><td class="num">${sub ? sub[0].toLocaleString() + '–' + sub[1].toLocaleString() : ''}</td></tr>`;
    });
    const wn = wireNeeds();
    $('#shopBody').innerHTML = `<p class="lead">Everything for the circuit, the wiring, and the Arduino board that programs the EEPROMs. "Buy" includes a few spares, because bent pins and lost resistors happen.</p>
      <div class="scrollx"><table class="bom"><thead><tr><th></th><th>Item</th><th class="num">Need</th><th class="num">Buy</th><th class="num">≈ Rs</th></tr></thead><tbody>${h}</tbody>
      <tfoot><tr><td></td><td>Rough total, without wire</td><td></td><td></td><td class="num"><b>${lo.toLocaleString()}–${hi.toLocaleString()}</b></td></tr></tfoot></table></div>
      <p class="fine">Prices are rough guesses in rupees from online listings seen in November 2026 (digilog.pk, electronicstore.pk, w11stop.com, hallroadlahore.pk) and typical counter prices. No Pakistani price was found for the AT28C256 or for wire, so ask first. Hall Road is usually cheaper than online for the 74LS chips.</p>
      <h3>Where to buy</h3>
      <ul class="plain"><li><b>Hall Road, Lahore:</b> the 74LS chips, 555s, resistors, capacitors, displays, buttons, breadboards and wire. Take this list and ask for "74LS", not "74HC". 74HCT is an acceptable substitute. Do not mix plain 74HC with 74LS.</li>
      <li><b>digilog.pk and electrobes.com:</b> good for breadboards, the U-shape jumper kit, the ZIF socket, the Arduino, and anything Hall Road is out of. Order early: delivery takes days.</li>
      <li><b>AT28C256:</b> the hardest part to find. Phone ahead. You need 3, buy 4.</li></ul>
      <h3>Wire: what the neat builds use</h3>
      <p>The tidy breadboard computers you see online are wired with <b>22 AWG solid-core hookup wire</b> (one stiff copper strand, about 0.6 mm), cut to length for every connection and laid flat with square bends. Solid wire holds its shape and grips the breadboard clips. Stranded wire splays and loosens, and wire thicker than 22 AWG damages the clips. The flexible "DuPont" jumper wires work electrically but arch over the board and hide everything.</p>
      <ul class="plain"><li>Ask for "single core hookup wire, 22 gauge" or "breadboard wire". Buy by the metre. This guide uses plain white, plain black and six banded colours.</li>
      <li>Budget option: a metre or two of solid <b>Cat5e or Cat6 network cable</b>. Strip the jacket and you get 8 wires in 8 colour patterns. It is 24 AWG, slightly thin but fine for breadboards.</li>
      <li>The 140-piece box of pre-bent U-shape jumpers covers most of the short power jumpers. Their colours go by length, so follow the holes, not the colour.</li>
      <li>Strip about 7 mm at each end. Route wires around chips, never over them, so any chip can be pulled.</li></ul>
      <div class="scrollx"><table class="bom"><thead><tr><th>Colour</th><th>Used for</th><th class="num">Wires</th><th class="num">Buy</th></tr></thead><tbody>
      ${wn.map(x => `<tr><td><i class="sw" style="background:${x.c.bg}"></i>${x.c.wire}</td><td>${esc(x.c.label)}</td><td class="num">${x.n}</td><td class="num"><b>${x.m} m</b></td></tr>`).join('')}</tbody>
      <tfoot><tr><td></td><td>Total (${L.wires.length} wires)</td><td></td><td class="num"><b>${wn.reduce((a, x) => a + x.m, 0)} m</b></td></tr></tfoot></table></div>
      <p class="fine">There is no red wire: <b>plain white is +5 V and plain black is ground, and nothing else</b>. White with grey bands is a display signal, so check for the grey before plugging a white wire into a rail. The orange and yellow strands look almost alike, so they share one group. Black with grey bands is the spare: use it when a banded colour runs out, for whole signals at a time.</p>
      <p class="fine">Wire advice checked against: <a href="https://forum.digikey.com/t/definitive-guide-to-breadboarding-circuits/36584" target="_blank" rel="noopener">DigiKey breadboarding guide</a>, <a href="https://learn.adafruit.com/breadboards-for-beginners" target="_blank" rel="noopener">Adafruit breadboards for beginners</a>, <a href="https://www.adafruit.com/products/1311" target="_blank" rel="noopener">Adafruit 22 AWG solid-core spool set</a>.</p>`;
  }

  // ---------------- build tab rendering
  function renderBuild() {
    const done = allItems.filter(id => ui.done.has(id)).length;
    $('#progText').textContent = `${done} of ${allItems.length} done`; $('#progBar').style.width = (done / allItems.length * 100).toFixed(1) + '%';
    const open = new Set(store.get('open', [0])); let h = '';
    steps.forEach((s, si) => {
      const d = s.items.filter(i => ui.done.has(i.id)).length, all = d === s.items.length;
      h += `<details class="step ${all ? 'all' : ''} ${s.test ? 'test' : ''}" data-step="${si}" ${open.has(si) ? 'open' : ''}><summary><span class="st-n">${si + 1}</span><span class="st-t">${esc(s.title)}</span><span class="st-c">${d}/${s.items.length}</span></summary>
        ${s.note ? `<p class="note">${esc(s.note)}</p>` : ''}${s.board !== undefined ? `<button class="mini" data-board="${s.board}">Show board ${bname(s.board)}</button>` : ''}
        <ul>${s.items.map(it => `<li class="${ui.done.has(it.id) ? 'done' : ''} ${ui.cur === it.id ? 'cur' : ''}" data-item="${it.id}"><input type="checkbox" id="c-${it.id}" ${ui.done.has(it.id) ? 'checked' : ''} aria-label="done"><div class="it">${itemHTML(it)}</div></li>`).join('')}</ul></details>`;
    });
    $('#steps').innerHTML = h;
  }
  function gotoItem(id, scroll) {
    ui.cur = id; const [t, x] = id.split(':');
    $$('#steps li.cur').forEach(e => e.classList.remove('cur'));
    const li = $(`#steps li[data-item="${CSS.escape(id)}"]`);
    if (li) { li.classList.add('cur'); const det = li.closest('details'); if (!det.open) det.open = true; if (scroll) li.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    if (t === 'p') select({ type: 'part', ref: x }, { keepTab: true }); else if (t === 'w') select({ type: 'wire', id: +x }, { keepTab: true }); else { select(null, { keepTab: true }); }
  }
  function nextItem() { const i = allItems.findIndex(id => !ui.done.has(id)); if (i >= 0) gotoItem(allItems[i], true); }

  // ---------------- tabs
  function showTab(t) {
    ui.tab = t; store.set('tab', t === 'inspect' ? 'build' : t);
    $$('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === t));
    $$('.pane').forEach(p => { p.hidden = p.id !== 'pane-' + t; });
    if (t === 'shop' && !$('#shopBody').innerHTML) renderShop();
    $('#keyHint').hidden = t !== 'understand';
    refreshView();
  }

  // ---------------- events
  function tipFor(h) {
    if (!h) return '';
    if (h.ref) { const p = P[h.ref], ty = C.TYPES[p.value]; return `<b>${p.ref}</b> ${esc(p.value)}${ty ? ' · ' + esc(ty.name) : ''}`; }
    const w = L.wires[h.wire]; return `<b>${esc(w.net)}</b> ${cls[w.cls].wire} · cut ${cutCm(w)} cm · ${hn(w.a)} → ${hn(w.b)}${ui.live && !isPower(w.net) ? ' · ' + (level(w.net) === undefined ? 'analog' : level(w.net)) : ''}`;
  }
  let heldRef = null;
  function wire3D() {
    const tip = $('#tip'), menu = $('#menu');
    let pend = null;
    S.onHover = e => { pend = e; };
    S.onFrameHover = () => { if (!pend) return; const e = pend; pend = null; const h = S.hit(e), r = $('#stage').getBoundingClientRect(); if (!h) { tip.hidden = true; $('#stage').style.cursor = ''; return; } tip.innerHTML = tipFor(h); tip.hidden = false; tip.style.left = Math.min(r.width - 220, e.clientX - r.left + 14) + 'px'; tip.style.top = (e.clientY - r.top + 14) + 'px'; $('#stage').style.cursor = 'pointer'; };
    S.onDown = e => {
      menu.hidden = true; if (e.button !== 0 || ui.tab !== 'understand') return;
      const h = S.hit(e); if (h && h.ref && P[h.ref].kind === 'button') { heldRef = h.ref; S.dragLock = true; press(refNet[h.ref], true); }
    };
    S.onUp = (e, click, btn) => {
      if (heldRef) { press(refNet[heldRef], false); heldRef = null; S.dragLock = false; return; }
      if (!click) return; const h = S.hit(e);
      if (btn === 2) { if (h) openMenu(e, h); return; }
      if (!h) { if (ui.sel) select(null, { keepTab: true }); return; }
      if (ui.tab === 'understand' && h.ref === 'SW1') { sim.setMode(!sim.review); return; }
      select(h.ref ? { type: 'part', ref: h.ref } : { type: 'wire', id: h.wire }, { fly: false });
    };
    function openMenu(e, h) {
      const r = $('#stage').getBoundingClientRect(); let items = '';
      if (h.ref) {
        const p = P[h.ref], ty = C.TYPES[p.value], pa = C.PASSIVE[p.kind] || {}, ds = (ty && ty.ds) || pa.ds;
        items += `<div class="m-h">${p.ref} · ${esc(p.value)}</div>`;
        if (ds) items += `<a href="${ds}" target="_blank" rel="noopener" role="menuitem">Open datasheet (PDF)</a>`;
        items += `<button data-m="explain" data-ref="${p.ref}" role="menuitem">Explain this part</button><button data-m="isolate" data-ref="${p.ref}" role="menuitem">Isolate and zoom to its wiring</button><button data-m="board" data-board="${L.boards.findIndex(b => b.name === p.board)}" role="menuitem">Show board ${p.board}</button>`;
      } else { const w = L.wires[h.wire]; items += `<div class="m-h">${esc(w.net)}</div><button data-m="net" data-net="${esc(w.net)}" role="menuitem">Trace this whole signal</button><button data-m="wire" data-wire="${w.id}" role="menuitem">Show both ends of this wire</button>`; }
      menu.innerHTML = items; menu.hidden = false;
      menu.style.left = Math.min(r.width - 230, e.clientX - r.left) + 'px'; menu.style.top = Math.min(r.height - 170, e.clientY - r.top) + 'px';
    }
    menu.addEventListener('click', e => {
      const b = e.target.closest('[data-m]'); menu.hidden = true; if (!b) return;
      if (b.dataset.m === 'explain') select({ type: 'part', ref: b.dataset.ref });
      if (b.dataset.m === 'isolate') select({ type: 'part', ref: b.dataset.ref }, { wide: true });
      if (b.dataset.m === 'board') S.focusBoard(+b.dataset.board);
      if (b.dataset.m === 'net') select({ type: 'net', net: b.dataset.net });
      if (b.dataset.m === 'wire') select({ type: 'wire', id: +b.dataset.wire });
    });
    document.addEventListener('pointerdown', e => { if (!menu.hidden && !menu.contains(e.target)) menu.hidden = true; }, true);
  }
  function wireUI() {
    $('.tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); });
    $('#side').addEventListener('click', e => {
      const t = e.target;
      const net = t.closest('[data-net]'); if (net) { select({ type: 'net', net: net.dataset.net }); return; }
      const ref = t.closest('[data-ref]'); if (ref) { select({ type: 'part', ref: ref.dataset.ref }); return; }
      const w = t.closest('[data-wire]'); if (w) { select({ type: 'wire', id: +w.dataset.wire }); return; }
      const lg = t.closest('[data-log]'); if (lg) { const l = logItems[+lg.dataset.log]; ui.tourFocus = null; select({ type: 'group', parts: l.parts, nets: l.nets }, { keepTab: true, fly: false }); const holes = []; l.parts.forEach(r => P[r].pins.forEach(q => holes.push(q.hole))); S.focusPoints(holes, 170); return; }
      const bd = t.closest('[data-board]'); if (bd) { S.focusBoard(+bd.dataset.board); return; }
      const li = t.closest('li[data-item]');
      if (li) {
        const id = li.dataset.item;
        if (t.matches('input[type=checkbox]')) {
          if (t.checked) ui.done.add(id); else ui.done.delete(id); store.set('done', [...ui.done]); li.classList.toggle('done', t.checked);
          const det = li.closest('details'), s = steps[+det.dataset.step], d = s.items.filter(i => ui.done.has(i.id)).length;
          $('.st-c', det).textContent = d + '/' + s.items.length; det.classList.toggle('all', d === s.items.length);
          const n = allItems.filter(x => ui.done.has(x)).length; $('#progText').textContent = `${n} of ${allItems.length} done`; $('#progBar').style.width = (n / allItems.length * 100).toFixed(1) + '%';
          if (t.checked && ui.cur === id) { const k = allItems.indexOf(id); if (k + 1 < allItems.length && itemIndex[allItems[k + 1]] === itemIndex[id]) gotoItem(allItems[k + 1], false); else refreshView(); } else refreshView();
        } else gotoItem(id, false);
      }
    });
    $('#steps').addEventListener('toggle', e => { const open = $$('#steps details[open]').map(d => +d.dataset.step); store.set('open', open); }, true);
    $('#nextBtn').addEventListener('click', nextItem);
    $('#builtOnly').addEventListener('change', e => { ui.builtOnly = e.target.checked; refreshView(); });
    $('#flipRows').checked = ui.flip; $('#flipRows').addEventListener('change', e => { ui.flip = e.target.checked; store.set('flip', ui.flip); S.setFlip(ui.flip); renderBuild(); renderInspector(); });
    $('#resetProg').addEventListener('click', () => { const b = $('#resetProg'); if (b.dataset.sure) { ui.done.clear(); store.set('done', []); renderBuild(); refreshView(); delete b.dataset.sure; b.textContent = 'Reset progress'; } else { b.dataset.sure = 1; b.textContent = 'Click again to clear all ticks'; setTimeout(() => { delete b.dataset.sure; b.textContent = 'Reset progress'; }, 3500); } });
    $('#shopBody').addEventListener('change', e => { const c = e.target.closest('[data-bought]'); if (!c) return; if (c.checked) ui.bought.add(c.dataset.bought); else ui.bought.delete(c.dataset.bought); store.set('bought', [...ui.bought]); c.closest('tr').classList.toggle('got', c.checked); });
    // stage controls
    $('#viewHome').addEventListener('click', () => S.home()); $('#viewTop').addEventListener('click', () => S.top());
    $('#clearSel').addEventListener('click', () => { if (ui.tour >= 0) endTour(); select(null, { keepTab: true }); });
    $('#liveBtn').addEventListener('click', () => setLive(!ui.live));
    const lg = $('#legend'); lg.innerHTML = C.CLASSES.map(c => `<button data-cls="${c.id}" aria-pressed="true" title="${c.wire}"><i style="background:${c.bg}"></i>${esc(c.label)}</button>`).join('');
    lg.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const id = b.dataset.cls; if (ui.classesOff.has(id)) ui.classesOff.delete(id); else ui.classesOff.add(id); b.setAttribute('aria-pressed', !ui.classesOff.has(id)); refreshView(); });
    $('#boards').innerHTML = L.boards.map((b, i) => `<button data-board="${i}" title="${esc(b.title)}">${b.name}</button>`).join('');
    $('#boards').addEventListener('click', e => { const b = e.target.closest('button'); if (b) S.focusBoard(+b.dataset.board); });
    // front panel
    const pad = $('#pad'); pad.innerHTML = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'CLR', '0', 'ENTER'].map(k => `<button data-key="${k}" class="k-${k.toLowerCase()}">${k}</button>`).join('');
    const keyNet = k => (/^\d$/.test(k) ? 'K' + k : { CLR: 'CLR_RC', ENTER: 'ENTER_N', UNLOCK: 'UNLOCK_N', RESET: 'CNTRST_RC' }[k]);
    const hold = (el) => { el.addEventListener('pointerdown', e => { const b = e.target.closest('[data-key]'); if (!b) return; b.setPointerCapture(e.pointerId); b.classList.add('down'); press(keyNet(b.dataset.key), true); });
      const up = e => { const b = e.target.closest('[data-key]'); if (!b || !b.classList.contains('down')) return; b.classList.remove('down'); press(keyNet(b.dataset.key), false); };
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
      el.addEventListener('keydown', e => { const b = e.target.closest('[data-key]'); if (b && (e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); e.stopPropagation(); b.classList.add('down'); press(keyNet(b.dataset.key), true); } });
      el.addEventListener('keyup', e => { const b = e.target.closest('[data-key]'); if (b && (e.key === ' ' || e.key === 'Enter')) { e.stopPropagation(); b.classList.remove('down'); press(keyNet(b.dataset.key), false); } }); };
    hold(pad); hold($('#teacher'));
    $('#modeEntry').addEventListener('click', () => sim.setMode(false)); $('#modeReview').addEventListener('click', () => sim.setMode(true));
    $('#lecDown').addEventListener('click', () => sim.setLecture(Math.max(1, sim.lecture - 1))); $('#lecUp').addEventListener('click', () => sim.setLecture(Math.min(79, sim.lecture + 1)));
    $('#simReset').addEventListener('click', () => { sim = new Sim(L.sim, roms, { lecture: 1 }); sim.wait(300 * MS); uiQ.length = 0; logItems.length = 0; for (const k in prev) delete prev[k]; renderLog(); if (ui.tour >= 0) endTour(); renderInspector(); });
    const held = new Set();
    window.addEventListener('keydown', e => { if (ui.tab !== 'understand' || e.repeat || e.ctrlKey || e.metaKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return; const k = /^\d$/.test(e.key) ? e.key : e.key === 'Enter' ? 'ENTER' : (e.key === 'Escape' || e.key === 'Backspace') ? 'CLR' : null; if (!k || e.target.closest('button')) return; e.preventDefault(); held.add(k); press(keyNet(k), true); const b = $(`#pad [data-key="${k}"]`); if (b) b.classList.add('down'); });
    window.addEventListener('keyup', e => { const k = /^\d$/.test(e.key) ? e.key : e.key === 'Enter' ? 'ENTER' : (e.key === 'Escape' || e.key === 'Backspace') ? 'CLR' : null; if (!k || !held.has(k)) return; held.delete(k); press(keyNet(k), false); const b = $(`#pad [data-key="${k}"]`); if (b) b.classList.remove('down'); });
    $('#tourStart').addEventListener('click', () => { $('#simReset').click(); runTour(0); });
    $('#tourNext').addEventListener('click', () => { if (ui.tour >= C.TOUR.length - 1) endTour(); else runTour(ui.tour + 1); });
    $('#tourPrev').addEventListener('click', () => { if (ui.tour > 0) { ui.tour--; const s = C.TOUR[ui.tour]; $('#tourTitle').textContent = (ui.tour + 1) + ' of ' + C.TOUR.length + ' · ' + s.title; $('#tourBody').textContent = s.body; ui.tourFocus = s.focus.parts.length ? { type: 'group', parts: s.focus.parts, nets: s.focus.nets } : null; $('#tourPrev').disabled = ui.tour === 0; $('#tourNext').textContent = 'Next step'; refreshView(); } });
    $('#tourEnd').addEventListener('click', endTour);
    $('#roster').innerHTML = window.GUIDE.roster.slice(0, 8).map(([r, p]) => `<span class="cell"><b>${r}</b> ${p}</span>`).join('');
  }

  // ---------------- main loop
  let last = performance.now(), tick = 0;
  function frame(now) {
    const dt = Math.min(100, now - last); last = now;
    const target = sim.t + dt * MS;
    uiQ.sort((a, b) => a.at - b.at);
    while (uiQ.length && uiQ[0].at <= target) { const it = uiQ.shift(); sim.runUntil(Math.max(sim.t, it.at)); it.fn(); }
    sim.runUntil(target);
    watch();
    if (S.onFrameHover) S.onFrameHover();
    placeSeg();
    const leds = { D11: sim.n('GREEN_N') === 0, D12: sim.n('YEL_N') === 0, D13: sim.n('RED_N') === 0, D14: sim.n('LOCKED_N') === 0 };
    const segs = { DS1: segsOf('U17'), DS2: segsOf('U18'), DS3: segsOf('U19'), DS4: segsOf('U22'), DS5: segsOf('U23') };
    const down = {}; for (const r in refNet) down[r] = !!sim.sw[btnOf[refNet[r]]];
    const dip = []; for (let i = 1; i <= 8; i++) dip.push(!!sim.sw['DSW1.' + i]);
    const sig = JSON.stringify([leds, segs, down, sim.review, dip]);
    if (sig !== frame.sig) { frame.sig = sig; S.setLive({ leds, segs, down, review: sim.review, dip }); }
    if (++tick % 4 === 0) {
      if (ui.live) S.wireColors(level);
      if (ui.tab === 'understand') renderPanel();
      if (ui.tab === 'inspect') { $$('#inspect [data-lv]').forEach(e => { e.className = 'lv lv' + lv(e.dataset.lv); }); if (tick % 16 === 0 && ui.sel && ui.sel.type === 'part' && P[ui.sel.ref].kind === 'ic' && !$('#liveBox:hover')) $('#liveBox').innerHTML = liveHTML(P[ui.sel.ref]); drawScope(); }
    }
  }
  function boot() {
    const bg = () => getComputedStyle(document.documentElement).getPropertyValue('--bench').trim() || '#cfd6dd';
    S.init($('#stage'), bg());
    const mq = window.matchMedia('(prefers-color-scheme: dark)'); const re = () => S.setBackground(bg());
    if (mq.addEventListener) mq.addEventListener('change', re); new MutationObserver(re).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    if (ui.flip) S.setFlip(true);
    S.setFit(store.get('fit', {})); renderFit();
    $('#fitBox').addEventListener('change', e => { const k = e.target.dataset.fit; if (!k) return; const f = store.get('fit', {}), v = e.target.type === 'checkbox' ? e.target.checked : parseFloat(e.target.value); if (v === true || v === false || (v >= 0 && v <= 60)) f[k] = v; store.set('fit', f); applyFit(); renderFit(); });
    $('#fitBox').addEventListener('click', e => { if (e.target.id === 'fitReset') { store.set('fit', {}); applyFit(); renderFit(); } });
    wireUI(); wire3D(); renderBuild(); renderLog(); renderInspector(); setLive(ui.live); showTab(ui.tab);
    S.onFrame = frame;
    const route = () => { const h = location.hash.slice(1); if (['build', 'understand', 'shop'].includes(h)) showTab(h); else if (/^part-/.test(h) && P[h.slice(5)]) select({ type: 'part', ref: h.slice(5) }); else if (h === 'tour') { showTab('understand'); runTour(6); } };
    route(); window.addEventListener('hashchange', route);
    window.__guide = { sim: () => sim, select, showTab, runTour, S, ui };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
