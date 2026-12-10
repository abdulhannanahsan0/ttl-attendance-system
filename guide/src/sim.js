/* Logic simulator for the attendance system (JavaScript port of sim/logicsim.py).
   Nets resolve by strength: rail > IC output > diode clamp > resistor pull > floating (TTL reads 1).
   Times are nanoseconds. */
(function (root) {
  'use strict';
  const NS = 1, US = 1e3, MS = 1e6;
  const VCC = '+5V', GND = 'GND';
  const RAIL = 4, DRIVE = 3, CLAMP = 2, PULL = 1;

  function valOf(v) {
    const m = /^([\d.]+)\s*([pnuµmkM]?)/.exec(v);
    const mult = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3, k: 1e3, M: 1e6, '': 1 };
    return parseFloat(m[1]) * mult[m[2]];
  }

  class Heap {
    constructor() { this.a = []; }
    get size() { return this.a.length; }
    peek() { return this.a[0]; }
    push(x) {
      const a = this.a; a.push(x); let i = a.length - 1;
      while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] < a[i][0] || (a[p][0] === a[i][0] && a[p][1] < a[i][1])) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
    }
    pop() {
      const a = this.a, top = a[0], last = a.pop();
      if (a.length) {
        a[0] = last; let i = 0;
        for (;;) {
          let l = 2 * i + 1, r = l + 1, m = i;
          const less = (x, y) => a[x][0] < a[y][0] || (a[x][0] === a[y][0] && a[x][1] < a[y][1]);
          if (l < a.length && less(l, m)) m = l;
          if (r < a.length && less(r, m)) m = r;
          if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m;
        }
      }
      return top;
    }
  }

  class Sim {
    constructor(devs, roms, opts) {
      opts = opts || {};
      this.devs = devs; this.rom = roms;
      this.t = 0; this.seq = 0; this.q = new Heap();
      this.out = new Map(); this.value = {}; this.history = {}; this.listeners = {};
      this.sw = {}; this.links = []; this.pulls = {}; this.diodes = [];
      this.capTau = {}; this.capRise = {}; this.pendingRise = new Set();
      this.ram = new Uint8Array(32768); this.writes = []; this.contention = 0;
      this.oscPeriod = 0; this.groupsCache = null; this.onWrite = null;
      const nets = new Set();
      for (const n in devs) for (const p in devs[n].pins) nets.add(devs[n].pins[p]);
      this.nets = [...nets].sort();
      this.build(opts.lecture || 1, !!opts.review);
      this.resolveAll();
    }
    net(part, pin) { const d = this.devs[part]; return d ? d.pins[pin] : undefined; }
    partsOf(type) { return Object.keys(this.devs).filter(n => this.devs[n].type === type).sort(); }
    build(lecture, review) {
      const isRail = n => n === VCC || n === GND;
      for (const r of this.partsOf('RES')) {
        const a = this.net(r, '1'), b = this.net(r, '2');
        for (const [x, y] of [[a, b], [b, a]]) {
          if (isRail(x) && y && !isRail(y)) (this.pulls[y] = this.pulls[y] || []).push([x === VCC ? 1 : 0, valOf(this.devs[r].value)]);
        }
      }
      for (const d of this.partsOf('DIODE')) this.diodes.push([this.net(d, 'A'), this.net(d, 'K')]);
      for (const c of this.partsOf('CAPACITOR')) {
        const a = this.net(c, '1'), b = this.net(c, '2');
        for (const [x, y] of [[a, b], [b, a]]) {
          if (x === GND && y && !isRail(y) && this.pulls[y]) {
            const r = Math.min(...this.pulls[y].map(p => p[1]));
            this.capTau[y] = Math.round(1.1 * r * valOf(this.devs[c].value) * 1e9);
            this.capRise[y] = this.capTau[y];
          }
        }
      }
      for (const b of this.partsOf('RTSWITCH')) { this.links.push([b, this.net(b, '1'), this.net(b, '2')]); this.sw[b] = false; }
      for (const s of this.partsOf('SW-DPDT')) {
        this.modeSw = s;
        this.links.push([s + '.NC1', this.net(s, 'COM1'), this.net(s, 'NC1')]);
        this.links.push([s + '.NO1', this.net(s, 'COM1'), this.net(s, 'NO1')]);
        this.sw[s + '.NC1'] = !review; this.sw[s + '.NO1'] = review;
      }
      for (const d of this.partsOf('DIPSW_8')) {
        this.dip = d;
        for (let i = 1; i <= 8; i++) this.links.push([d + '.' + i, this.net(d, 'COM' + i), this.net(d, 'NO' + i)]);
        this.setLecture(lecture, true);
      }
      this.review = review; this.lecture = lecture;
      for (const name of Object.keys(this.devs).sort()) { const m = MODELS[this.devs[name].type]; if (m) m(this, name); }
    }
    setLecture(lec, init) {
      this.lecture = lec;
      const bits = (lec % 10) | (Math.floor(lec / 10) << 4);
      for (let i = 0; i < 8; i++) this.sw[this.dip + '.' + (i + 1)] = !!(bits >> i & 1);
      this.groupsCache = null; if (!init) this.resolveAll();
    }
    setDipBit(i, on) {
      this.sw[this.dip + '.' + (i + 1)] = on; this.groupsCache = null; this.resolveAll();
      let bits = 0; for (let k = 0; k < 7; k++) if (this.sw[this.dip + '.' + (k + 1)]) bits |= 1 << k;
      this.lecture = (bits >> 4) * 10 + (bits & 15);
    }
    setMode(review) {
      this.review = review;
      this.sw[this.modeSw + '.NC1'] = !review; this.sw[this.modeSw + '.NO1'] = review;
      this.groupsCache = null; this.resolveAll();
    }
    setSwitch(name, on) { if (this.sw[name] === on) return; this.sw[name] = on; this.groupsCache = null; this.resolveAll(); }
    buttonOn(net) { return this.partsOf('RTSWITCH').find(b => this.net(b, '1') === net || this.net(b, '2') === net); }
    groups() {
      if (this.groupsCache) return this.groupsCache;
      const parent = {}; for (const n of this.nets) parent[n] = n;
      const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
      for (const [name, a, b] of this.links) if (a && b && this.sw[name]) parent[find(a)] = find(b);
      const g = {}; for (const n of this.nets) (g[find(n)] = g[find(n)] || []).push(n);
      const groups = Object.values(g), gid = {};
      groups.forEach((gr, i) => gr.forEach(n => { gid[n] = i; }));
      return (this.groupsCache = { groups, gid });
    }
    resolveAll() {
      const drivers = {};
      for (const [key, v] of this.out) {
        if (v === null) continue;
        const [p, pin] = key.split('|'); const n = this.net(p, pin);
        if (n) (drivers[n] = drivers[n] || []).push(v);
      }
      const { groups, gid } = this.groups();
      const level = new Array(groups.length);
      for (let i = 0; i < groups.length; i++) {
        const g = groups[i]; let best = [0, 1];
        if (g.includes(GND)) best = [RAIL, 0]; else if (g.includes(VCC)) best = [RAIL, 1];
        if (best[0] < RAIL) {
          let has0 = false, has1 = false, any = false;
          for (const n of g) for (const v of (drivers[n] || [])) { any = true; if (v === 0) has0 = true; else has1 = true; }
          if (has0 && has1) this.contention++;
          if (any) best = [DRIVE, has0 ? 0 : 1];
        }
        level[i] = best;
      }
      let changed = true;
      while (changed) {
        changed = false;
        for (const [a, k] of this.diodes) {
          if (!a || !k) continue;
          const ia = gid[a], ik = gid[k];
          if (level[ik][1] === 0 && level[ik][0] >= PULL && level[ia][0] < CLAMP) { level[ia] = [CLAMP, 0]; changed = true; }
        }
        if (!changed) {
          for (let i = 0; i < groups.length; i++) {
            if (level[i][0] === 0) {
              let p0 = false, any = false;
              for (const n of groups[i]) for (const p of (this.pulls[n] || [])) { any = true; if (p[0] === 0) p0 = true; }
              if (any) { level[i] = [PULL, p0 ? 0 : 1]; changed = true; }
            }
          }
        }
      }
      const changes = [];
      for (let i = 0; i < groups.length; i++) {
        const lv = level[i][0];
        for (const n of groups[i]) {
          let v = level[i][1];
          if (n in this.capTau) {
            if (lv <= PULL && v === 1) {
              if (this.capRise[n] == null) this.capRise[n] = this.t + this.capTau[n];
              if (this.t < this.capRise[n]) {
                v = 0;
                if (!this.pendingRise.has(this.capRise[n])) { this.pendingRise.add(this.capRise[n]); this.schedule(this.capRise[n], () => this.resolveAll()); }
              }
            } else this.capRise[n] = null;
          }
          if (this.value[n] !== v) {
            this.value[n] = v;
            const h = (this.history[n] = this.history[n] || []); h.push([this.t, v]); if (h.length > 300) h.splice(0, 100);
            changes.push(n);
          }
        }
      }
      for (const n of changes) for (const fn of (this.listeners[n] || [])) fn();
    }
    schedule(t, fn) { this.q.push([t, this.seq++, fn]); }
    drive(part, pin, v, delay) {
      if (delay === undefined) delay = 10 * NS;
      const key = part + '|' + pin;
      this.schedule(this.t + delay, () => { if (this.out.get(key) !== v) { this.out.set(key, v); this.resolveAll(); } });
    }
    v(part, pin) { const n = this.net(part, pin); if (n === undefined) return 1; const x = this.value[n]; return x === undefined ? 1 : x; }
    n(name) { const x = this.value[name]; return x === undefined ? 1 : x; }
    on(part, pins, fn) { for (const pin of pins) { const n = this.net(part, pin); if (n) (this.listeners[n] = this.listeners[n] || []).push(fn); } }
    runUntil(tEnd) {
      let guard = 0;
      while (this.q.size && this.q.peek()[0] <= tEnd) {
        const [t, , fn] = this.q.pop(); this.t = t; fn();
        if (++guard > 2e6) throw new Error('simulation runaway');
      }
      this.t = tEnd;
    }
    wait(dt) { this.runUntil(this.t + dt); }
    press(btn, hold, after) { this.setSwitch(btn, true); this.wait(hold || 60 * MS); this.setSwitch(btn, false); this.wait(after || 60 * MS); }
    state() { let s = 0; for (let i = 0; i < 11; i++) s |= this.n('S' + i) << i; return s; }
  }

  function edge(c, part, pin, rising, fn) {
    let last = c.v(part, pin);
    c.on(part, [pin], () => { const now = c.v(part, pin); if (now !== last) { last = now; if (now === (rising ? 1 : 0)) fn(); } });
  }
  function gate(c, p, ins, func) {
    const ev = () => c.drive(p, 'Y', func(ins.map(i => c.v(p, i))));
    c.on(p, ins, ev); c.schedule(0, ev);
  }
  const nand = n => (c, p) => gate(c, p, ['A', 'B', 'C', 'D'].slice(0, n), x => (x.every(Boolean) ? 0 : 1));
  const inv = (c, p) => gate(c, p, ['A'], x => 1 - x[0]);
  function m147(c, p) {
    const ins = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
    const ev = () => {
      let code = 0; for (let i = 9; i > 0; i--) if (c.v(p, String(i)) === 0) { code = i; break; }
      for (let b = 0; b < 4; b++) c.drive(p, 'Q' + b, (code >> b & 1) ? 0 : 1);
    };
    c.on(p, ins, ev); c.schedule(0, ev);
  }
  const reg = (nbits, invq) => (c, p) => {
    const st = new Array(nbits).fill(0);
    c.regs = c.regs || {}; c.regs[p] = st;
    const out = () => { for (let i = 0; i < nbits; i++) { c.drive(p, 'Q' + i, st[i], 20 * NS); if (invq) c.drive(p, '$Q' + i + '$', 1 - st[i], 20 * NS); } };
    const clk = () => { if (c.v(p, 'MR') === 1) { for (let i = 0; i < nbits; i++) st[i] = c.v(p, 'D' + i); out(); } };
    const mr = () => { if (c.v(p, 'MR') === 0) { st.fill(0); out(); } };
    edge(c, p, 'CLK', true, clk); c.on(p, ['MR'], mr); c.schedule(0, out); c.schedule(0, mr);
  };
  function m74(c, p) {
    let st = 0;
    const out = () => {
      const s = c.v(p, 'S'), r = c.v(p, 'R');
      const q = (s === 0 && r === 0) ? 1 : st, qn = (s === 0 && r === 0) ? 1 : 1 - st;
      c.drive(p, 'Q', q, 20 * NS); c.drive(p, '$Q$', qn, 20 * NS);
    };
    const as = () => { const s = c.v(p, 'S'), r = c.v(p, 'R'); if (s === 0 && r === 1) st = 1; else if (r === 0 && s === 1) st = 0; out(); };
    const clk = () => { if (c.v(p, 'S') === 1 && c.v(p, 'R') === 1) { st = c.v(p, 'D'); out(); } };
    edge(c, p, 'CLK', true, clk); c.on(p, ['S', 'R'], as); c.schedule(0, as);
  }
  const WIDTH123 = { 'U9:A': 4500, 'U9:B': 1000 };
  function m123(c, p) {
    const width = WIDTH123[p] || 5000; let end = 0;
    const setq = v => { c.drive(p, 'Q', v, 20 * NS); c.drive(p, '$Q$', 1 - v, 20 * NS); };
    const trig = () => {
      if (c.v(p, 'MR') === 0) return;
      end = c.t + width; setq(1);
      c.pulses = c.pulses || {}; c.pulses[p] = (c.pulses[p] || 0) + 1; c.lastPulse = c.lastPulse || {}; c.lastPulse[p] = c.t;
      c.schedule(end + 20 * NS, () => { if (c.t >= end + 20 * NS) setq(0); });
    };
    edge(c, p, 'A', false, () => { if (c.v(p, 'B') === 1) trig(); });
    edge(c, p, 'B', true, () => { if (c.v(p, 'A') === 0) trig(); });
    edge(c, p, 'MR', true, () => { if (c.v(p, 'A') === 0 && c.v(p, 'B') === 1) trig(); });
    c.on(p, ['MR'], () => { if (c.v(p, 'MR') === 0) { end = 0; setq(0); } });
    c.schedule(0, () => setq(0));
  }
  const ADDR = Array.from({ length: 15 }, (_, i) => 'A' + i);
  function mrom(c, p) {
    const ev = () => {
      let a = 0; for (let i = 0; i < 15; i++) a |= c.v(p, 'A' + i) << i;
      const en = c.v(p, '$CE$') === 0 && c.v(p, '$OE$') === 0, d = c.rom[p][a];
      for (let i = 0; i < 8; i++) c.drive(p, 'D' + i, en ? (d >> i & 1) : null, 150 * NS);
    };
    c.on(p, ADDR.concat(['$CE$', '$OE$']), ev); c.schedule(0, ev);
  }
  function mram(c, p) {
    const addr = () => { let a = 0; for (let i = 0; i < 15; i++) a |= c.v(p, 'A' + i) << i; return a; };
    const ev = () => {
      const en = c.v(p, '$CE$') === 0 && c.v(p, '$OE$') === 0 && c.v(p, '$WE$') === 1, d = c.ram[addr()];
      for (let i = 0; i < 8; i++) c.drive(p, 'D' + i, en ? (d >> i & 1) : null, 100 * NS);
    };
    c.ramRefresh = ev;
    edge(c, p, '$WE$', true, () => {
      if (c.v(p, '$CE$') === 0) {
        const a = addr(); let d = 0; for (let i = 0; i < 8; i++) d |= c.v(p, 'D' + i) << i;
        c.ram[a] = d; c.writes.push([c.t, a, d]); if (c.onWrite) c.onWrite(a, d); ev();
      }
    });
    c.on(p, ADDR.concat(['$CE$', '$OE$', '$WE$']), ev); c.schedule(0, ev);
  }
  function m90(c, p) {
    const st = { a: 0, b: 0 };
    c.counters = c.counters || {}; c.counters[p] = st;
    const out = () => { c.drive(p, 'Q0', st.a, 20 * NS); for (let i = 0; i < 3; i++) c.drive(p, 'Q' + (i + 1), st.b >> i & 1, 20 * NS); };
    const reset = () => {
      const r0 = c.v(p, 'R0(1)') && c.v(p, 'R0(2)'), r9 = c.v(p, 'R9(1)') && c.v(p, 'R9(2)');
      if (r9) { st.a = 1; st.b = 4; out(); return true; }
      if (r0) { st.a = 0; st.b = 0; out(); return true; }
      return false;
    };
    edge(c, p, 'CKA', false, () => { if (!reset()) { st.a ^= 1; out(); } });
    edge(c, p, 'CKB', false, () => { if (!reset()) { st.b = (st.b + 1) % 5; out(); } });
    c.on(p, ['R0(1)', 'R0(2)', 'R9(1)', 'R9(2)'], reset); c.schedule(0, reset); c.schedule(0, out);
  }
  const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'cdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcfg',
    10: 'deg', 11: 'cdg', 12: 'bfg', 13: 'adfg', 14: 'defg', 15: '' };
  function m47(c, p) {
    const ev = () => {
      let code = 0; ['A', 'B', 'C', 'D'].forEach((x, i) => { code |= c.v(p, x) << i; });
      let on = c.v(p, 'BI/RBO') === 1 ? SEG[code] : '';
      if (c.v(p, 'LT') === 0) on = 'abcdefg';
      for (const s of 'abcdefg') c.drive(p, 'Q' + s.toUpperCase(), on.includes(s) ? 0 : 1, 20 * NS);
    };
    c.on(p, ['A', 'B', 'C', 'D', 'BI/RBO', 'LT'], ev); c.schedule(0, ev);
  }
  function m555(c, p) {
    const dc = c.net(p, 'DC'), tn = c.net(p, 'TR');
    const res = c.partsOf('RES');
    const astable = dc !== undefined && tn !== dc && res.some(r => c.net(r, '1') === dc || c.net(r, '2') === dc);
    if (!astable) {
      const ev = () => c.drive(p, 'Q', c.v(p, 'R') === 0 ? 0 : 1 - c.v(p, 'TR'), 1 * US);
      c.on(p, ['TR', 'R'], ev); c.schedule(0, ev); return;
    }
    let ra, rb, cap;
    for (const r of res) {
      const a = c.net(r, '1'), b = c.net(r, '2'), v = valOf(c.devs[r].value);
      if ((a === VCC && b === dc) || (b === VCC && a === dc)) ra = v;
      if ((a === dc && b === tn) || (b === dc && a === tn)) rb = v;
    }
    for (const k of c.partsOf('CAPACITOR')) {
      const a = c.net(k, '1'), b = c.net(k, '2');
      if ((a === tn && b === GND) || (b === tn && a === GND)) cap = valOf(c.devs[k].value);
    }
    const th = Math.round(0.693 * (ra + rb) * cap * 1e9), tl = Math.round(0.693 * rb * cap * 1e9);
    c.oscPeriod = (th + tl) / 1e9;
    let run = 0;
    const ev = () => {
      const token = ++run;
      if (c.v(p, 'R') === 0) { c.drive(p, 'Q', 0, 1 * US); return; }
      c.drive(p, 'Q', 1, 1 * US);
      const lo = () => { if (run === token && c.v(p, 'R')) { c.drive(p, 'Q', 0, 0); c.schedule(c.t + tl, hi); } };
      const hi = () => { if (run === token && c.v(p, 'R')) { c.drive(p, 'Q', 1, 0); c.schedule(c.t + th, lo); } };
      c.schedule(c.t + Math.round(1.1 * (ra + rb) * cap * 1e9), lo);
    };
    c.on(p, ['R'], ev); c.schedule(0, ev);
  }
  const MODELS = { '74LS00': nand(2), '74LS10': nand(3), '74LS20': nand(4), '74LS14': inv, '74LS147': m147,
    '74LS175': reg(4, true), '74LS273': reg(8, false), '74LS74': m74, '74LS123': m123, '27256': mrom, '62256': mram,
    '74LS90': m90, '74LS47': m47, 'NE555': m555 };

  root.AttSim = { Sim, SEG, MS, US, NS };
})(typeof window !== 'undefined' ? window : globalThis);
