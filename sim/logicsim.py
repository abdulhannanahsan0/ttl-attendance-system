"""Event-driven logic simulator for the attendance system.

Reads the connectivity Proteus itself produced (an SDF netlist captured from %TEMP%\\LISA*.SDF
when the simulation starts), so it checks the wiring as drawn, not as documented.

Model
  * Nets resolve by strength: power rail > IC output > diode clamp > resistor pull > floating.
    A floating TTL input reads 1. Closed switches merge nets.
  * A capacitor on a net that is only pulled up delays the rise by about 1.1 RC and starts at 0
    at power-on (power-on clear, key release filter).
  * ICs are behavioural with fixed delays. 74LS123 widths come from the documented R/C values,
    because Proteus does not model the Cext pins either.
Times are in nanoseconds.
"""
import heapq
from collections import defaultdict

from sdf import parse, toplevel

NS, US, MS = 1, 1_000, 1_000_000
VCC_NET, GND_NET = "+5V", "GND"

RAIL, DRIVE, CLAMP, PULL = 4, 3, 2, 1


def val_of(v):
    return float(v.replace("u", "e-6").replace("n", "e-9").replace("p", "e-12").replace("k", "e3")
                 .replace("M", "e6").replace("m", "e-3").rstrip("FΩR"))


class Circuit:
    def __init__(self, sdf_path, rom_lo, rom_hi, lecture=1, ram_init=None, review=False, overlay=None):
        parts, nets = parse(sdf_path)
        self.parts = parts
        self.pin_net = {}
        for net, mem in toplevel(parts, nets).items():
            for p, pin in mem:
                self.pin_net[(p, pin)] = net
        if overlay:
            overlay(self.parts, self.pin_net)
        self.nets = sorted(set(self.pin_net.values()))
        self.t = 0
        self.q = []
        self.seq = 0
        self.out = {}            # (part, pin) -> 0/1/None(Z)
        self.value = {}          # net -> 0/1
        self.history = defaultdict(list)
        self.contention = []
        self.switch = {}         # part -> closed?
        self.models = []
        self.listeners = defaultdict(list)
        self.cap_rise = {}       # net -> time when its RC rise completes
        self.cap_tau = {}
        self.pending_rise = set()
        self.rom = {"U4": rom_lo, "U5": rom_hi}
        self.ram = bytearray(ram_init if ram_init is not None else bytes(32768))
        self.writes = []
        self._build(lecture, review)
        self.resolve_all()

    # ---------- wiring ----------
    def net(self, part, pin):
        return self.pin_net.get((part, pin))

    def parts_of(self, typ):
        return sorted(p for p, d in self.parts.items() if d["type"] == typ)

    def _build(self, lecture, review):
        self.pulls = defaultdict(list)   # net -> [value]
        self.diodes = []
        self.links = []                  # (part, netA, netB) switch contacts
        # resistors to a rail act as pulls
        for r in self.parts_of("RES"):
            a, b = self.net(r, "1"), self.net(r, "2")
            for x, y in ((a, b), (b, a)):
                if x in (VCC_NET, GND_NET) and y and y not in (VCC_NET, GND_NET):
                    self.pulls[y].append((1 if x == VCC_NET else 0, val_of(self.parts[r]["value"]), r))
        for rp in self.parts_of("RESPACK-8"):
            c = self.net(rp, "C")
            for i in range(1, 9):
                n = self.net(rp, f"R{i}")
                if c in (VCC_NET, GND_NET) and n and n not in (VCC_NET, GND_NET):
                    self.pulls[n].append((1 if c == VCC_NET else 0, 10e3, rp))
        for d in self.parts_of("DIODE"):
            self.diodes.append((self.net(d, "A"), self.net(d, "K")))
        for c in self.parts_of("CAPACITOR"):
            a, b = self.net(c, "1"), self.net(c, "2")
            for x, y in ((a, b), (b, a)):
                if x == GND_NET and y and y not in (VCC_NET, GND_NET) and self.pulls.get(y):
                    r = min(p[1] for p in self.pulls[y])
                    self.cap_tau[y] = int(1.1 * r * val_of(self.parts[c]["value"]) * 1e9)
                    self.cap_rise[y] = self.cap_tau[y]   # starts discharged at power-on
        for b in self.parts_of("RTSWITCH"):
            self.links.append((b, self.net(b, "1"), self.net(b, "2")))
            self.switch[b] = False
        for sw in self.parts_of("SW-DPDT"):
            for k in "12":
                self.links.append((sw + ".NC" + k, self.net(sw, "COM" + k), self.net(sw, "NC" + k)))
                self.links.append((sw + ".NO" + k, self.net(sw, "COM" + k), self.net(sw, "NO" + k)))
            self.set_mode(sw, review, init=True)
        for dsw in self.parts_of("DIPSW_8"):
            self.dip = dsw
            for i in range(1, 9):
                self.links.append((f"{dsw}.{i}", self.net(dsw, f"COM{i}"), self.net(dsw, f"NO{i}")))
            self.set_lecture(lecture, init=True)
        for p, d in sorted(self.parts.items()):
            m = MODELS.get(d["type"])
            if m:
                m(self, p)

    def set_lecture(self, lec, init=False):
        bits = (lec % 10) | (lec // 10) << 4
        for i in range(8):
            self.switch[f"{self.dip}.{i + 1}"] = bool(bits >> i & 1)
        if not init:
            self.resolve_all()

    def set_mode(self, sw, review, init=False):
        for k in "12":
            self.switch[f"{sw}.NC{k}"] = not review
            self.switch[f"{sw}.NO{k}"] = review
        if not init:
            self.resolve_all()

    # ---------- resolution ----------
    def groups(self):
        parent = {n: n for n in self.nets}

        def find(x):
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x
        for name, a, b in self.links:
            if a and b and self.switch.get(name):
                parent[find(a)] = find(b)
        g = defaultdict(list)
        for n in self.nets:
            g[find(n)].append(n)
        return list(g.values())

    def resolve_all(self):
        drivers = defaultdict(list)
        for (p, pin), v in self.out.items():
            if v is not None:
                n = self.net(p, pin)
                if n:
                    drivers[n].append((v, p + "." + pin))
        groups = self.groups()
        gid = {n: i for i, g in enumerate(groups) for n in g}
        level = {}
        for i, g in enumerate(groups):
            best = (0, 1)
            for n in g:
                if n == VCC_NET:
                    best = max(best, (RAIL, 1), key=lambda x: x[0])
                if n == GND_NET:
                    best = (RAIL, 0)
            if best[0] < RAIL:
                ds = [d for n in g for d in drivers.get(n, [])]
                vals = {v for v, _ in ds}
                if len(vals) > 1:
                    self.contention.append((self.t, g, ds))
                if ds:
                    best = (DRIVE, 0 if 0 in vals else 1)
            level[i] = best
        # diode clamps (anode pulled low by a low cathode), iterate to a fixed point
        changed = True
        while changed:
            changed = False
            for a, k in self.diodes:
                if not a or not k:
                    continue
                ia, ik = gid[a], gid[k]
                if level[ik][1] == 0 and level[ik][0] >= PULL and level[ia][0] < CLAMP:
                    level[ia] = (CLAMP, 0)
                    changed = True
        for i, g in enumerate(groups):
            if level[i][0] < CLAMP:
                ps = [v for n in g for v, _, _ in self.pulls.get(n, [])]
                if ps:
                    level[i] = (PULL, 0 if 0 in ps else 1)
        changes = []
        for i, g in enumerate(groups):
            lv, v = level[i]
            for n in g:
                if n in self.cap_tau:
                    if lv <= PULL and v == 1:
                        if self.cap_rise.get(n) is None:
                            self.cap_rise[n] = self.t + self.cap_tau[n]
                        if self.t < self.cap_rise[n]:
                            v = 0
                            if self.cap_rise[n] not in self.pending_rise:
                                self.pending_rise.add(self.cap_rise[n])
                                self.schedule(self.cap_rise[n], self.resolve_all)
                    else:
                        self.cap_rise[n] = None
                if self.value.get(n) != v:
                    self.value[n] = v
                    self.history[n].append((self.t, v))
                    changes.append(n)
        for n in changes:
            for fn in self.listeners[n]:
                fn()

    # ---------- engine ----------
    def schedule(self, t, fn):
        self.seq += 1
        heapq.heappush(self.q, (t, self.seq, fn))

    def drive(self, part, pin, v, delay=10 * NS):
        def f():
            if self.out.get((part, pin), "x") != v:
                self.out[(part, pin)] = v
                self.resolve_all()
        self.schedule(self.t + delay, f)

    def v(self, part, pin):
        n = self.net(part, pin)
        if n is None:
            return 1               # unconnected TTL input floats high
        return self.value.get(n, 1)

    def on(self, part, pins, fn):
        for pin in pins:
            n = self.net(part, pin)
            if n:
                self.listeners[n].append(fn)

    def run_until(self, t_end):
        while self.q and self.q[0][0] <= t_end:
            t, _, fn = heapq.heappop(self.q)
            self.t = t
            fn()
        self.t = t_end

    def wait(self, dt):
        self.run_until(self.t + dt)

    def press(self, button, hold=60 * MS, after=60 * MS):
        self.switch[button] = True
        self.resolve_all()
        self.wait(hold)
        self.switch[button] = False
        self.resolve_all()
        self.wait(after)

    def n(self, name):
        return self.value.get(name, 1)


# ---------- part models ----------
def edge_detector(c, part, pin, rising, fn):
    last = [c.v(part, pin)]

    def chk():
        now = c.v(part, pin)
        if now != last[0]:
            last[0] = now
            if now == (1 if rising else 0):
                fn()
    c.on(part, [pin], chk)


def gate(c, p, ins, func, out="Y"):
    def ev():
        c.drive(p, out, func([c.v(p, i) for i in ins]))
    c.on(p, ins, ev)
    c.schedule(0, ev)


def m_nand(n):
    def m(c, p):
        gate(c, p, "ABCD"[:n], lambda x: 0 if all(x) else 1)
    return m


def m_inv(c, p):
    gate(c, p, ["A"], lambda x: 1 - x[0])


def m_147(c, p):
    ins = [str(i) for i in range(1, 10)]

    def ev():
        code = 0
        for i in range(9, 0, -1):
            if c.v(p, str(i)) == 0:
                code = i
                break
        for b in range(4):
            c.drive(p, f"Q{b}", 0 if code >> b & 1 else 1)
    c.on(p, ins, ev)
    c.schedule(0, ev)


def m_reg(nbits, invq):
    def m(c, p):
        st = [0] * nbits

        def out():
            for i in range(nbits):
                c.drive(p, f"Q{i}", st[i], 20 * NS)
                if invq:
                    c.drive(p, f"${'Q'}{i}$", 1 - st[i], 20 * NS)

        def clk():
            if c.v(p, "MR") == 1:
                for i in range(nbits):
                    st[i] = c.v(p, f"D{i}")
                out()

        def mr():
            if c.v(p, "MR") == 0:
                for i in range(nbits):
                    st[i] = 0
                out()
        edge_detector(c, p, "CLK", True, clk)
        c.on(p, ["MR"], mr)
        c.schedule(0, out)
        c.schedule(0, mr)
    return m


FF_DELAY = {}     # part -> ns, to test races between flip-flops (real 74LS74: 13-40 ns)


def m_74(c, p):
    st = [0]
    dly = FF_DELAY.get(p, 20) * NS

    def out():
        s, r = c.v(p, "S"), c.v(p, "R")
        if s == 0 and r == 0:
            q, qn = 1, 1
        else:
            q, qn = st[0], 1 - st[0]
        c.drive(p, "Q", q, dly)
        c.drive(p, "$Q$", qn, dly)

    def async_():
        s, r = c.v(p, "S"), c.v(p, "R")
        if s == 0 and r == 1:
            st[0] = 1
        elif r == 0 and s == 1:
            st[0] = 0
        out()

    def clk():
        if c.v(p, "S") == 1 and c.v(p, "R") == 1:
            st[0] = c.v(p, "D")
            out()
    edge_detector(c, p, "CLK", True, clk)
    c.on(p, ["S", "R"], async_)
    c.schedule(0, async_)


WIDTH_123 = {"U9:A": int(0.45 * 10e3 * 1e-9 * 1e9), "U9:B": 1 * US}   # 0.45 R C ≈ 4.5 µs, ~1 µs


def m_123(c, p):
    width = WIDTH_123.get(p, 5 * US)
    end = [0]

    def set_q(v):
        c.drive(p, "Q", v, 20 * NS)
        c.drive(p, "$Q$", 1 - v, 20 * NS)

    def trigger():
        if c.v(p, "MR") == 0:
            return
        end[0] = c.t + width
        set_q(1)
        c.schedule(end[0] + 20 * NS, lambda: set_q(0) if c.t >= end[0] + 20 * NS else None)

    def a_fall():
        if c.v(p, "B") == 1:
            trigger()

    def b_rise():
        if c.v(p, "A") == 0:
            trigger()

    def mr():
        if c.v(p, "MR") == 0:
            end[0] = 0
            set_q(0)

    def mr_rise():
        if c.v(p, "A") == 0 and c.v(p, "B") == 1:
            trigger()
    edge_detector(c, p, "A", False, a_fall)
    edge_detector(c, p, "B", True, b_rise)
    edge_detector(c, p, "MR", True, mr_rise)
    c.on(p, ["MR"], mr)
    c.schedule(0, lambda: set_q(0))


def m_rom(c, p):
    def ev():
        a = sum(c.v(p, f"A{i}") << i for i in range(15))
        enabled = c.v(p, "$CE$") == 0 and c.v(p, "$OE$") == 0
        d = c.rom[p][a]
        for i in range(8):
            c.drive(p, f"D{i}", (d >> i & 1) if enabled else None, 150 * NS)
    c.on(p, [f"A{i}" for i in range(15)] + ["$CE$", "$OE$"], ev)
    c.schedule(0, ev)


def m_ram(c, p):
    def addr():
        return sum(c.v(p, f"A{i}") << i for i in range(15))

    def ev():
        ce, oe, we = c.v(p, "$CE$"), c.v(p, "$OE$"), c.v(p, "$WE$")
        en = ce == 0 and oe == 0 and we == 1
        d = c.ram[addr()]
        for i in range(8):
            c.drive(p, f"D{i}", (d >> i & 1) if en else None, 100 * NS)

    def we_rise():
        if c.v(p, "$CE$") == 0:
            a = addr()
            d = sum(c.v(p, f"D{i}") << i for i in range(8))
            c.ram[a] = d
            c.writes.append((c.t, a, d))
            ev()
    edge_detector(c, p, "$WE$", True, we_rise)
    c.on(p, [f"A{i}" for i in range(15)] + ["$CE$", "$OE$", "$WE$"], ev)
    c.schedule(0, ev)


def m_90(c, p):
    st = {"a": 0, "b": 0}

    def out():
        c.drive(p, "Q0", st["a"], 20 * NS)
        for i in range(3):
            c.drive(p, f"Q{i + 1}", st["b"] >> i & 1, 20 * NS)

    def reset():
        r0 = c.v(p, "R0(1)") and c.v(p, "R0(2)")
        r9 = c.v(p, "R9(1)") and c.v(p, "R9(2)")
        if r9:
            st["a"], st["b"] = 1, 4
            out()
            return True
        if r0:
            st["a"], st["b"] = 0, 0
            out()
            return True
        return False

    def cka():
        if not reset():
            st["a"] ^= 1
            out()

    def ckb():
        if not reset():
            st["b"] = (st["b"] + 1) % 5
            out()
    edge_detector(c, p, "CKA", False, cka)
    edge_detector(c, p, "CKB", False, ckb)
    c.on(p, ["R0(1)", "R0(2)", "R9(1)", "R9(2)"], reset)
    c.schedule(0, reset)
    c.schedule(0, out)


SEG = {0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg", 6: "acdefg", 7: "abc",
       8: "abcdefg", 9: "abcdfg"}


def m_47(c, p):
    """74LS47 (only digits 0-9 and blanking matter here; codes 10-15 shown as their real 7447 glyphs)."""
    glyph = dict(SEG)
    glyph.update({6: "cdefg", 9: "abcfg", 10: "deg", 11: "cdg", 12: "bfg", 13: "adfg", 14: "defg", 15: ""})

    def ev():
        code = sum(c.v(p, x) << i for i, x in enumerate("ABCD"))
        on = glyph[code] if c.v(p, "BI/RBO") == 1 else ""
        if c.v(p, "LT") == 0:
            on = "abcdefg"
        for s in "abcdefg":
            c.drive(p, "Q" + s.upper(), 0 if s in on else 1, 20 * NS)
    c.on(p, list("ABCD") + ["BI/RBO", "LT"], ev)
    c.schedule(0, ev)


def m_555(c, p):
    """U2: Schmitt buffer (TR/TH tied); U25: astable from the R/C on its pins."""
    astable = c.net(p, "TR") != c.net(p, "DC") and c.net(p, "DC") is not None and \
        any(c.net(r, "1") == c.net(p, "DC") or c.net(r, "2") == c.net(p, "DC")
            for r in c.parts_of("RES"))
    if not astable:
        def ev():
            if c.v(p, "R") == 0:
                c.drive(p, "Q", 0, 1 * US)
            else:
                c.drive(p, "Q", 1 - c.v(p, "TR"), 1 * US)
        c.on(p, ["TR", "R"], ev)
        c.schedule(0, ev)
        return
    # find Ra (VCC-DC), Rb (DC-T), C (T-GND)
    dc, tn = c.net(p, "DC"), c.net(p, "TR")
    ra = rb = cap = None
    for r in c.parts_of("RES"):
        ns = {c.net(r, "1"), c.net(r, "2")}
        if ns == {VCC_NET, dc}:
            ra = val_of(c.parts[r]["value"])
        if ns == {dc, tn}:
            rb = val_of(c.parts[r]["value"])
    for k in c.parts_of("CAPACITOR"):
        if {c.net(k, "1"), c.net(k, "2")} == {tn, GND_NET}:
            cap = val_of(c.parts[k]["value"])
    th = int(0.693 * (ra + rb) * cap * 1e9)
    tl = int(0.693 * rb * cap * 1e9)
    c.osc_period = (th + tl) / 1e9
    run = [0]

    def ev():
        run[0] += 1
        token = run[0]
        if c.v(p, "R") == 0:
            c.drive(p, "Q", 0, 1 * US)
            return
        # first cycle from a discharged cap is longer (charges from 0 to 2/3): about 1.1 RC
        first = int(1.1 * (ra + rb) * cap * 1e9)
        c.drive(p, "Q", 1, 1 * US)

        def lo():
            if run[0] == token and c.v(p, "R"):
                c.drive(p, "Q", 0, 0)
                c.schedule(c.t + tl, hi)

        def hi():
            if run[0] == token and c.v(p, "R"):
                c.drive(p, "Q", 1, 0)
                c.schedule(c.t + th, lo)
        c.schedule(c.t + first, lo)
    c.on(p, ["R"], ev)
    c.schedule(0, ev)


MODELS = {
    "74LS00": m_nand(2), "74LS10": m_nand(3), "74LS20": m_nand(4), "74LS14": m_inv,
    "74LS147": m_147, "74LS175": m_reg(4, True), "74LS273": m_reg(8, False), "74LS74": m_74,
    "74LS123": m_123, "27256": m_rom, "62256": m_ram, "74LS90": m_90, "74LS47": m_47, "NE555": m_555,
}
