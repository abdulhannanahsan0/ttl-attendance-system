// Headless check of src/sim.js against the same scenarios as sim/run_tests.py
const fs = require('fs');
require('./src/sim.js');
const { Sim, SEG, MS } = globalThis.AttSim;
const L = JSON.parse(fs.readFileSync('layout.json'));
const roms = { U4: fs.readFileSync('../fsm_lo.bin'), U5: fs.readFileSync('../fsm_hi.bin') };
const roster = fs.readFileSync('../roster.csv', 'utf8').trim().split('\n').slice(1).map(l => l.split(','));
let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; if (!ok) console.log('  FAIL', name, d === undefined ? '' : JSON.stringify(d)); };
function rig(o) { const s = new Sim(L.sim, roms, o); s.wait(300 * MS); return s; }
const btn = (s, net) => s.buttonOn(net);
const tap = (s, net, after) => s.press(btn(s, net), 60 * MS, (after || 60) * MS);
const clr = s => tap(s, 'CLR_RC', 250);
const type = (s, d) => { for (const ch of d) tap(s, 'K' + ch); };
const entry = (s, r, p) => { clr(s); type(s, r + p); tap(s, 'ENTER_N'); };
const leds = s => ['GREEN_N', 'YEL_N', 'RED_N', 'LOCKED_N'].filter(n => s.n(n) === 0).map(n => n.replace('_N', '')).join('+');
function disp(s, u) { let lit = ''; for (const x of 'abcdefg') if (s.v(u, 'Q' + x.toUpperCase()) === 0) lit += x; if (!lit) return ' '; for (const k in SEG) if (k < 10 && SEG[k] === lit) return k; return '?'; }
const roll = s => disp(s, 'U18') + disp(s, 'U19'), count = s => disp(s, 'U22') + disp(s, 'U23');
const [r1, p1] = roster[0], [r2, p2] = roster[5], [r3, p3] = roster[9];
let s = rig();
check('power-on clean', leds(s) === '' && s.state() === 0, [leds(s), s.state()]);
clr(s); type(s, r1[0]); check('echo', disp(s, 'U17') === r1[0]);
type(s, r1[1]); check('roll shown after 2 digits', roll(s) === r1 && disp(s, 'U17') === ' ', roll(s));
type(s, p1); check('accept', s.state() === (0x700 | parseInt(r1, 16)), s.state().toString(16));
tap(s, 'ENTER_N'); check('GREEN', leds(s) === 'GREEN', leds(s)); check('one write', s.writes.length === 1 && s.writes[0][1] === 0x101 && s.writes[0][2] === 1, s.writes);
check('count 01', count(s) === '01', count(s));
entry(s, r1, p1); check('YELLOW', leds(s) === 'YEL', leds(s)); check('count still 01', count(s) === '01', count(s));
entry(s, r1, p1); entry(s, r1, p1); check('3x same student: count 01', count(s) === '01' && s.writes.length === 1, [count(s), s.writes.length]);
entry(s, r2, p2); check('second student GREEN, count 02', leds(s) === 'GREEN' && count(s) === '02', [leds(s), count(s)]);
const bad = String((+p3[0] + 1) % 10) + p3.slice(1);
entry(s, r3, bad); check('RED', leds(s) === 'RED', leds(s));
entry(s, r3, bad); entry(s, r3, bad); check('LOCKED after 3', leds(s) === 'RED+LOCKED', leds(s));
entry(s, r3, p3); check('ENTER blocked while locked', leds(s) === 'LOCKED', leds(s));
tap(s, 'UNLOCK_N', 250); tap(s, 'ENTER_N'); check('UNLOCK then GREEN', leds(s) === 'GREEN' && count(s) === '03', [leds(s), count(s)]);
tap(s, 'CNTRST_RC', 250); check('COUNT RESET', count(s) === '00', count(s));
s.setLecture(2); entry(s, r1, p1); check('lecture 02 GREEN', leds(s) === 'GREEN' && s.ram[0x201] === 1, leds(s));
s.setLecture(1); clr(s);
s.setMode(true); const per = s.oscPeriod * 1e9; s.wait(per * 35);
const seen = [roll(s)]; for (let i = 0; i < 3; i++) { s.press(btn(s, 'K0'), 150 * MS, 60 * MS); s.wait(per * 35); seen.push(roll(s)); }
const present = [r1, r2, r3].sort(); check('review order', JSON.stringify(seen) === JSON.stringify(present.concat(present[0])), seen);
s.setMode(false); tap(s, 'ENTER_N'); check('review cannot mark', !leds(s).includes('GREEN'), leds(s));
check('no contention', s.contention === 0, s.contention);
console.log(`JS simulator: ${pass}/${pass + fail} checks passed`);
process.exit(fail ? 1 : 0);
