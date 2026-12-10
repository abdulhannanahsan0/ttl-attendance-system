#!/usr/bin/env python3
"""Generate the breadboard layout for the attendance system.

1. Takes IC connectivity from the netlist Proteus produced (sim/design_stage3.sdf, 42/42 tests),
   applies the documented v3.1 fixes, and maps pin names to real pin numbers (AT28C256 for U4/U5/U8).
2. Places every part on 7 breadboards (830-point) and routes every wire hole to hole.
3. Re-extracts the netlist from the holes and wires and checks it equals the intended one.
4. Runs the full logic-simulation test suite on that extracted netlist.
5. Writes layout.json for the interactive guide.
"""
import json
import sys
import route3d
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT / "sim"))
from sdf import parse, toplevel  # noqa: E402

# ---------------------------------------------------------------- pin maps (name -> pin number)
def gates(**g):
    return g

PINMAP = {
    "74LS147": {"": {"4": 1, "5": 2, "6": 3, "7": 4, "8": 5, "Q2": 6, "Q1": 7, "GND": 8, "Q0": 9, "9": 10,
                     "1": 11, "2": 12, "3": 13, "Q3": 14, "VCC": 16}},
    "NE555": {"": {"GND": 1, "TR": 2, "Q": 3, "R": 4, "CV": 5, "TH": 6, "DC": 7, "VCC": 8}},
    "74LS175": {"": {"MR": 1, "Q0": 2, "$Q0$": 3, "D0": 4, "D1": 5, "$Q1$": 6, "Q1": 7, "GND": 8, "CLK": 9,
                     "Q2": 10, "$Q2$": 11, "D2": 12, "D3": 13, "$Q3$": 14, "Q3": 15, "VCC": 16}},
    "74LS273": {"": {"MR": 1, "Q0": 2, "D0": 3, "D1": 4, "Q1": 5, "Q2": 6, "D2": 7, "D3": 8, "Q3": 9, "GND": 10,
                     "CLK": 11, "Q4": 12, "D4": 13, "D5": 14, "Q5": 15, "Q6": 16, "D6": 17, "D7": 18, "Q7": 19,
                     "VCC": 20}},
    "74LS74": {"A": {"R": 1, "D": 2, "CLK": 3, "S": 4, "Q": 5, "$Q$": 6},
               "B": {"R": 13, "D": 12, "CLK": 11, "S": 10, "Q": 9, "$Q$": 8}, "": {"GND": 7, "VCC": 14}},
    "74LS123": {"A": {"A": 1, "B": 2, "MR": 3, "$Q$": 4, "Q": 13, "CX": 14, "RX/CX": 15},
                "B": {"A": 9, "B": 10, "MR": 11, "$Q$": 12, "Q": 5, "CX": 6, "RX/CX": 7},
                "": {"GND": 8, "VCC": 16}},
    "74LS00": {"A": {"A": 1, "B": 2, "Y": 3}, "B": {"A": 4, "B": 5, "Y": 6}, "C": {"A": 10, "B": 9, "Y": 8},
               "D": {"A": 13, "B": 12, "Y": 11}, "": {"GND": 7, "VCC": 14}},
    "74LS10": {"A": {"A": 1, "B": 2, "C": 13, "Y": 12}, "B": {"A": 3, "B": 4, "C": 5, "Y": 6},
               "C": {"A": 9, "B": 10, "C": 11, "Y": 8}, "": {"GND": 7, "VCC": 14}},
    "74LS20": {"A": {"A": 1, "B": 2, "C": 4, "D": 5, "Y": 6}, "B": {"A": 9, "B": 10, "C": 12, "D": 13, "Y": 8},
               "": {"GND": 7, "VCC": 14}},
    "74LS14": {"A": {"A": 1, "Y": 2}, "B": {"A": 3, "Y": 4}, "C": {"A": 5, "Y": 6}, "D": {"A": 13, "Y": 12},
               "E": {"A": 11, "Y": 10}, "F": {"A": 9, "Y": 8}, "": {"GND": 7, "VCC": 14}},
    "74LS47": {"": {"B": 1, "C": 2, "LT": 3, "BI/RBO": 4, "RBI": 5, "D": 6, "A": 7, "GND": 8, "QE": 9, "QD": 10,
                    "QC": 11, "QB": 12, "QA": 13, "QG": 14, "QF": 15, "VCC": 16}},
    "74LS90": {"": {"CKB": 1, "R0(1)": 2, "R0(2)": 3, "VCC": 5, "R9(1)": 6, "R9(2)": 7, "Q2": 8, "Q1": 9,
                    "GND": 10, "Q3": 11, "Q0": 12, "CKA": 14}},
    "AT28C256": {"": {"A14": 1, "A12": 2, "A7": 3, "A6": 4, "A5": 5, "A4": 6, "A3": 7, "A2": 8, "A1": 9, "A0": 10,
                      "D0": 11, "D1": 12, "D2": 13, "GND": 14, "D3": 15, "D4": 16, "D5": 17, "D6": 18, "D7": 19,
                      "$CE$": 20, "A10": 21, "$OE$": 22, "A11": 23, "A9": 24, "A8": 25, "A13": 26, "$WE$": 27,
                      "VCC": 28}},
}
NPINS = {"74LS147": 16, "NE555": 8, "74LS175": 16, "74LS273": 20, "74LS74": 14, "74LS123": 16, "74LS00": 14,
         "74LS10": 14, "74LS20": 14, "74LS14": 14, "74LS47": 16, "74LS90": 14, "AT28C256": 28}
SIMTYPE = {"AT28C256": "27256"}        # logicsim model names (U8 overridden to 62256 below)
# nice pin labels for the guide
LABEL = {"$Q$": "/Q", "MR": "/CLR", "R": "/CLR", "S": "/PRE", "$CE$": "/CE", "$OE$": "/OE", "$WE$": "/WE",
         "BI/RBO": "/BI", "LT": "/LT", "RBI": "/RBI", "RX/CX": "Rext/Cext", "CX": "Cext"}
for i in range(4):
    LABEL[f"$Q{i}$"] = f"/Q{i}"

# ---------------------------------------------------------------- 1. intended netlist
def build_netlist():
    parts, nets = parse(str(ROOT / "sim" / "design_stage3.sdf"))
    pn = {}
    for net, mem in toplevel(parts, nets).items():
        for p, pin in mem:
            pn[(p, pin)] = net
    ics = {}          # ref -> type
    pin = {}          # (ref, number) -> net
    names = {}        # (ref, number) -> pin name (with gate)
    anon = {}

    def netname(ref, name, n):
        if n == "+5V":
            return "VCC"
        if n.startswith("#"):
            if n not in anon:
                anon[n] = None
            return n
        return n

    for (p, name), n in pn.items():
        if not p.startswith("U") or "_" in p:
            continue
        ref, _, g = p.partition(":")
        typ = parts[p]["type"]
        typ = {"27256": "AT28C256", "62256": "AT28C256"}.get(typ, typ)
        if typ not in PINMAP:
            continue
        ics[ref] = typ
        if name in ("VCC", "GND", "VPP"):
            continue
        m = PINMAP[typ].get(g, {})
        if name not in m:
            raise SystemExit(f"no pin map for {p}.{name}")
        pin[(ref, m[name])] = netname(ref, name, n)
        names[(ref, m[name])] = (g + ":" if g else "") + LABEL.get(name, name)
    for ref, typ in ics.items():
        pin[(ref, PINMAP[typ][""]["VCC"])] = "VCC"
        pin[(ref, PINMAP[typ][""]["GND"])] = "GND"
        names[(ref, PINMAP[typ][""]["VCC"])] = "VCC"
        names[(ref, PINMAP[typ][""]["GND"])] = "GND"

    # --- real-build changes ---
    pin[("U4", 27)] = pin[("U5", 27)] = "VCC"            # AT28C256 /WE high: read only
    names[("U4", 27)] = names[("U5", 27)] = "/WE"
    pin[("U10", 1)] = pin[("U10", 13)] = "VCC"           # v3.1: CLR clears only DONE
    for p_, nm in ((12, "D:B"), (13, "D:A")):              # spare NAND makes REVIEW_N from REVIEW
        pin[("U14", p_)] = "REVIEW"
        names[("U14", p_)] = nm
    pin[("U14", 11)] = "REVIEW_N"
    names[("U14", 11)] = "D:Y"

    # rename anonymous nets
    ren = {}
    for (ref, num), n in sorted(pin.items()):
        if n.startswith("#"):
            nm = names[(ref, num)]
            if ref == "U8" and nm.startswith("D"):
                ren[n] = "AD" + nm[1:]
            elif ics[ref] == "74LS47":
                ren[n] = f"{ref}_{nm[1].lower()}"          # U17_a .. U17_g (decoder side of the resistor)
            elif ref == "U9":
                ren[n] = {"A:Cext": "T1_C", "A:Rext/Cext": "T1_RC", "B:Cext": "T2_C", "B:Rext/Cext": "T2_RC"}.get(nm)
            elif ref == "U25":
                ren[n] = {"DC": "OSC_DC", "TH": "OSC_T", "TR": "OSC_T", "CV": "OSC_CV"}[nm]
            elif ref == "U2" and nm == "CV":
                ren[n] = "KEY_CV"
            else:
                ren[n] = None                               # unused output: leave unconnected
    for k in list(pin):
        n = pin[k]
        if n in ren:
            if ren[n] is None:
                del pin[k]
            else:
                pin[k] = ren[n]
    return ics, pin, names


# ---------------------------------------------------------------- 2. boards and placement
BOARDS = [  # name, title, grid position (column, row)
    ("A", "Roll and echo displays", 0, 0), ("B", "Present count", 1, 0),
    ("C", "State machine (ROMs)", 0, 1), ("D", "Attendance memory", 1, 1),
    ("E", "Key encoder and clocks", 0, 2), ("F", "Control, LEDs, buzzer", 1, 2),
    ("G", "Keypad", 0, 3),
]
BI = {b[0]: i for i, b in enumerate(BOARDS)}
NCOL = 63
TOP, BOT = "abcde", "fghij"
RAILS = ("T+", "T-", "B+", "B-")
ROWY = {"T+": 4.0, "T-": 6.54, "a": 12.4, "b": 14.94, "c": 17.48, "d": 20.02, "e": 22.56, "f": 30.18,
        "g": 32.72, "h": 35.26, "i": 37.8, "j": 40.34, "B+": 46.2, "B-": 48.74}
BW, BH, PX, PY = 165.1, 54.6, 171.0, 60.0


def rail_cols():
    return [c for c in range(3, 62) if (c - 3) % 6 != 5]


def hole_xy(h):
    b, col, row = h
    _, _, gx, gy = BOARDS[b]
    return gx * PX + 3.8 + (col - 1) * 2.54, gy * PY + ROWY[row]


class Layout:
    def __init__(self, ics, pin, names):
        self.ics, self.pin, self.names = ics, pin, names
        self.used = {}                 # hole -> what
        self.parts = []                # dicts for the guide
        self.partpins = {}             # (ref, pinid) -> hole
        self.net_of = {}               # (ref, pinid) -> net   (ICs + passives)
        self.wires = []
        self.strip_net = {}            # strip -> net (intended)
        self.internal = []             # (holeA, holeB) joined inside a part (button legs)

    # ---- holes
    def take(self, hole, what):
        assert hole not in self.used, f"hole {hole} used by {self.used[hole]} and {what}"
        b, col, row = hole
        assert 1 <= col <= NCOL, hole
        self.used[hole] = what
        return hole

    @staticmethod
    def strip(hole):
        b, col, row = hole
        if row in RAILS:
            return ("rail", row[1])
        return (b, col, "t" if row in TOP else "b")

    def free_hole(self, strip, prefer):
        b, col, half = strip
        for row in prefer:
            if (b, col, row) not in self.used:
                return (b, col, row)
        raise SystemExit(f"strip {BOARDS[b][0]}{col}{half} is full ({self.strip_net.get(strip)})")

    def free_count(self, strip):
        b, col, half = strip
        return sum((b, col, r) not in self.used for r in (TOP if half == "t" else BOT))

    def rail_hole(self, b, rail, col):
        for c in sorted(rail_cols(), key=lambda c: abs(c - col)):
            if (b, c, rail) not in self.used:
                return (b, c, rail)
        raise SystemExit("rail full")

    def setnet(self, hole, net):
        s = self.strip(hole)
        if s[0] == "rail":
            return
        assert self.strip_net.get(s, net) == net, f"strip {s}: {self.strip_net[s]} vs {net}"
        self.strip_net[s] = net

    # ---- parts
    def add_part(self, ref, kind, value, board, pins, **geom):
        """pins: list of (pinid, label, net, hole)"""
        for pid, label, net, hole in pins:
            self.take(hole, f"{ref}.{pid}")
            self.partpins[(ref, pid)] = hole
            if net:
                self.net_of[(ref, pid)] = net
                self.setnet(hole, net)
        self.parts.append(dict(ref=ref, kind=kind, value=value, board=board,
                               pins=[dict(id=pid, name=label, net=net, hole=hole) for pid, label, net, hole in pins],
                               **geom))

    def ic(self, ref, board, col):
        typ = self.ics[ref]
        n = NPINS[typ]
        wide = typ == "AT28C256"
        rt, rb = ("d", "h") if wide else ("e", "f")
        pins = []
        for p in range(1, n + 1):
            hole = (BI[board], col + p - 1, rb) if p <= n // 2 else (BI[board], col + n - p, rt)
            pins.append((p, self.names.get((ref, p), "NC"), self.pin.get((ref, p)), hole))
        self.add_part(ref, "ic", typ, board, pins, col=col, n=n, wide=wide)

    def display(self, ref, board, col, seg_nets):
        order = {1: "e", 2: "d", 3: "COM", 4: "c", 5: "DP", 6: "b", 7: "a", 8: "COM", 9: "f", 10: "g"}
        pins = []
        for p in range(1, 11):
            hole = (BI[board], col + p - 1, "h") if p <= 5 else (BI[board], col + 10 - p, "d")
            name = order[p]
            net = "VCC" if p == 8 else seg_nets.get(name)
            pins.append((p, name, net, hole))
        self.add_part(ref, "seg7", "0.56in CA", board, pins, col=col)
        for c in range(col, col + 5):          # the 19 mm body overhangs the rows next to its pins
            for row in "cefgi":
                self.take((BI[board], c, row), f"under {ref}")

    def two(self, ref, kind, value, board, a, b, net_a, net_b, **geom):
        self.add_part(ref, kind, value, board, [(1, geom.pop("l1", "1"), net_a, a), (2, geom.pop("l2", "2"), net_b, b)],
                      **geom)

    def to_rail(self, ref, kind, value, board, col, half, net, rail, **geom):
        """2-pin part from a column strip to a power rail (pull-up, pull-down, cap to ground)."""
        b = BI[board]
        hole = self.free_hole((b, col, half), "abcd" if half == "t" else "jihg")
        rh = self.rail_hole(b, rail, col)
        railnet = "VCC" if rail[1] == "+" else "GND"
        self.two(ref, kind, value, board, hole, rh, net, railnet, **geom)

    def trench(self, ref, kind, value, board, col, net_top, net_bot, **geom):
        b = BI[board]
        self.two(ref, kind, value, board, (b, col, "e"), (b, col, "f"), net_top, net_bot, **geom)

    def button(self, ref, label, board, col, net):
        b = BI[board]
        pins = [(1, "A", net, (b, col, "e")), (2, "A", net, (b, col, "f")),
                (3, "B", "GND", (b, col + 2, "e")), (4, "B", "GND", (b, col + 2, "f"))]
        self.add_part(ref, "button", label, board, pins, col=col)
        self.internal.append(((b, col, "e"), (b, col, "f")))
        self.internal.append(((b, col + 2, "e"), (b, col + 2, "f")))

    # ---- wires
    def wire(self, a, b, net, kind="signal"):
        self.take(a, f"wire {net}")
        self.take(b, f"wire {net}")
        self.wires.append(dict(a=a, b=b, net=net, kind=kind))

    def power_jumpers(self):
        for s, net in sorted(self.strip_net.items()):
            if net not in ("VCC", "GND"):
                continue
            b, col, half = s
            hole = self.free_hole(s, "abcd" if half == "t" else "jihg")
            rail = ("T" if half == "t" else "B") + ("+" if net == "VCC" else "-")
            self.wire(hole, self.rail_hole(b, rail, col), net, "power")

    def route(self):
        by_net = defaultdict(list)
        for s, net in self.strip_net.items():
            if net not in ("VCC", "GND"):
                by_net[net].append(s)

        def pos(s):
            b, col, half = s
            return hole_xy((b, col, "c" if half == "t" else "h"))

        def dist(s, t):
            (x1, y1), (x2, y2) = pos(s), pos(t)
            return abs(x1 - x2) + abs(y1 - y2) + (0 if s[0] == t[0] else 40)
        for net in sorted(by_net):
            strips = sorted(by_net[net])
            if len(strips) < 2:
                continue
            cap = {s: self.free_count(s) for s in strips}
            assert all(c >= 1 for c in cap.values()), f"{net}: a strip has no free hole"
            # Prim's spanning tree with a degree limit (= free holes on the strip)
            start = min(strips, key=lambda s: cap[s])
            tree, deg, edges = [start], defaultdict(int), []
            rest = set(strips) - {start}
            while rest:
                best = None
                for s in tree:
                    if deg[s] >= cap[s]:
                        continue
                    for t in rest:
                        # keep one hole spare on t if it still has to carry others
                        d = dist(s, t)
                        if best is None or d < best[0]:
                            best = (d, s, t)
                assert best, f"{net}: cannot route, strips full"
                _, s, t = best
                deg[s] += 1
                deg[t] += 1
                tree.append(t)
                rest.discard(t)
                edges.append((s, t))
            for s, t in edges:
                ha = self.free_hole(s, "dcba" if s[2] == "t" else "ghij")
                self.take(ha, "tmp")
                hb = self.free_hole(t, "dcba" if t[2] == "t" else "ghij")
                del self.used[ha]
                self.wire(ha, hb, net)

    def rails(self):
        cols = rail_cols()
        for b, (name, _, gx, gy) in enumerate(BOARDS):
            # tie top and bottom rails together at the right-hand end
            self.wire((b, 61, "T+"), (b, 61, "B+"), "VCC", "rail")
            self.wire((b, 60, "T-"), (b, 60, "B-"), "GND", "rail")
            for rail in RAILS:      # bridge the gap some boards have in the middle of each rail
                self.wire((b, 31, rail), (b, 33, rail), "VCC" if rail[1] == "+" else "GND", "bridge")
        for b, (name, _, gx, gy) in enumerate(BOARDS):
            for b2, (n2, _, gx2, gy2) in enumerate(BOARDS):
                if gx2 == gx and gy2 == gy + 1:           # board below
                    self.wire((b, 3, "B+"), (b2, 3, "T+"), "VCC", "rail")
                    self.wire((b, 4, "B-"), (b2, 4, "T-"), "GND", "rail")
                if gy2 == gy and gx2 == gx + 1 and gy in (0, 2):   # board to the right
                    self.wire((b, 59, "T+"), (b2, 5, "T+"), "VCC", "rail")
                    self.wire((b, 58, "T-"), (b2, 6, "T-"), "GND", "rail")


def place(L):
    a = BI["A"]
    L.add_part("J1", "power", "5 V 2 A supply", "A", [(1, "+5V", "VCC", (a, 7, "T+")), (2, "GND", "GND", (a, 7, "T-"))],
               col=7)
    # ---------------- Board G: keypad, keys in keyboard order 1..9, 0
    for i, d in enumerate("1234567890"):
        c = 2 + 6 * i
        k = f"K{d}"
        L.button(f"S{d}", d, "G", c, k)
        L.to_rail(f"R{int(d) if d != '0' else 10}", "res", "10k", "G", c, "t", k, "T+")
        L.two(f"D{int(d) if d != '0' else 10}", "diode", "1N4148", "G", (BI["G"], c + 4, "i"), (BI["G"], c, "i"),
              "KEYNODE", k, l1="A", l2="K")
    # ---------------- Board E: CLR, ENTER, encoder, debounce, clocks
    L.button("S10", "CLR", "E", 2, "CLR_RC")
    L.to_rail("R12", "res", "10k", "E", 2, "t", "CLR_RC", "T+")
    L.to_rail("C3", "ecap", "2.2uF", "E", 2, "b", "CLR_RC", "B-", l1="+", l2="-")
    L.button("S11", "ENTER", "E", 7, "ENTER_N")
    L.to_rail("R18", "res", "10k", "E", 7, "t", "ENTER_N", "T+")
    L.ic("U1", "E", 12)
    L.ic("U2", "E", 21)
    L.to_rail("R11", "res", "47k", "E", 23, "t", "KEYNODE", "T+")
    L.to_rail("C1", "cap", "220nF", "E", 22, "b", "KEYNODE", "B-")
    L.to_rail("C2", "cap", "10nF", "E", 24, "t", "KEY_CV", "T-")
    L.ic("U3", "E", 26)
    L.ic("U16", "E", 35)
    L.ic("U14", "E", 43)
    L.ic("U25", "E", 51)
    L.to_rail("R13", "res", "10k", "E", 52, "t", "OSC_DC", "T+")
    L.to_rail("C5", "cap", "10nF", "E", 54, "t", "OSC_CV", "T-")
    L.to_rail("C4", "cap", "470nF", "E", 52, "b", "OSC_T", "B-")
    L.trench("R14", "res", "68k", "E", 56, "OSC_DC", "OSC_T")
    # ---------------- Board C: state machine
    L.ic("U4", "C", 2)
    L.ic("U5", "C", 17)
    L.ic("U6", "C", 32)
    L.ic("U7", "C", 43)
    # ---------------- Board D: attendance memory
    b = BI["D"]
    pins = []
    for n in range(1, 9):
        pins.append((n, f"SW{n}", f"LEC{n - 1}" if n <= 7 else None, (b, 1 + n, "f")))
    for n in range(1, 9):
        pins.append((17 - n, f"SW{n}", "VCC" if n <= 7 else None, (b, 1 + n, "e")))
    L.add_part("DSW1", "dip", "8-way DIP switch", "D", pins, col=2, n=16)
    for n in range(7):
        L.to_rail(f"RL{n}", "res", "10k", "D", 2 + n, "b", f"LEC{n}", "B-")
    L.ic("U8", "D", 12)
    L.to_rail("R15", "res", "10k", "D", 22, "b", "AD0", "B+")
    L.to_rail("RD1", "res", "10k", "D", 23, "b", "AD1", "B-")
    L.to_rail("RD2", "res", "10k", "D", 24, "b", "AD2", "B-")
    for n, col in ((3, 25), (4, 24), (5, 23), (6, 22), (7, 21)):
        L.to_rail(f"RD{n}", "res", "10k", "D", col, "t", f"AD{n}", "T-")
    L.ic("U9", "D", 27)
    L.two("C6", "cap", "1nF", "D", (b, 29, "c"), (b, 28, "c"), "T1_C", "T1_RC")
    L.to_rail("R16", "res", "10k", "D", 28, "t", "T1_RC", "T+")
    L.two("C7", "cap", "220pF", "D", (b, 32, "h"), (b, 33, "h"), "T2_C", "T2_RC")
    L.to_rail("R17", "res", "10k", "D", 33, "b", "T2_RC", "B+")
    L.ic("U10", "D", 36)
    L.ic("U11", "D", 44)
    # ---------------- Board F: control
    L.ic("U12", "F", 2)
    L.ic("U13", "F", 10)
    L.ic("U15", "F", 18)
    L.ic("U24", "F", 26)
    b = BI["F"]
    for i, (ref, colr, net, r) in enumerate((("D11", "green", "GREEN_N", "R20"), ("D12", "yellow", "YEL_N", "R21"),
                                             ("D13", "red", "RED_N", "R22"), ("D14", "red", "LOCKED_N", "R23"))):
        col = 35 + 2 * i
        L.trench(ref, "led", colr, "F", col, f"{ref}_A", net, l1="A (long leg)", l2="K (short leg)")
        L.to_rail(r, "res", "1k", "F", col, "t", f"{ref}_A", "T+")
    L.two("BZ1", "buzzer", "5 V active buzzer", "F", (b, 45, "e"), (b, 45, "f"), "VCC", "BUZ_C", l1="+", l2="-")
    for c in range(43, 47):                    # 12 mm body covers these holes
        for row in "cdegh" if c != 45 else "cdgh":
            if (b, c, row) not in L.used:
                L.take((b, c, row), "under BZ1")
        if c != 45:
            L.take((b, c, "f"), "under BZ1")
    L.add_part("Q1", "npn", "BC547", "F", [(1, "C", "BUZ_C", (b, 47, "h")), (2, "B", "BUZ_B", (b, 48, "h")),
                                           (3, "E", "GND", (b, 49, "h"))], col=47)
    L.trench("R24", "res", "1k", "F", 48, "BUZZ", "BUZ_B")
    L.button("S12", "UNLOCK", "F", 52, "UNLOCK_N")
    L.to_rail("R19", "res", "10k", "F", 52, "t", "UNLOCK_N", "T+")
    L.to_rail("C8", "ecap", "10uF", "F", 52, "b", "UNLOCK_N", "B-", l1="+", l2="-")
    L.button("S13", "COUNT RESET", "F", 57, "CNTRST_RC")
    L.to_rail("R25", "res", "10k", "F", 57, "t", "CNTRST_RC", "T+")
    L.to_rail("C9", "ecap", "10uF", "F", 57, "b", "CNTRST_RC", "B-", l1="+", l2="-")
    L.add_part("SW1", "slide", "SPDT slide switch (MODE)", "F",
               [(1, "REVIEW side", "VCC", (b, 61, "g")), (2, "COM", "REVIEW", (b, 62, "g")),
                (3, "ENTRY side", "GND", (b, 63, "g"))], col=61)

    # ---------------- Boards A and B: decoders, segment resistors, displays
    def decoder(board, uref, ucol, rcol, dsref, dscol, rprefix):
        L.ic(uref, board, ucol)
        segs = {}
        for i, s in enumerate("abcdefg"):
            segs[s] = f"{dsref}_{s}"
            L.trench(f"{rprefix}{s}", "res", "330", board, rcol + i, f"{uref}_{s}", f"{dsref}_{s}")
        L.display(dsref, board, dscol, segs)
    decoder("A", "U17", 2, 10, "DS1", 17, "RS1")
    decoder("A", "U18", 23, 31, "DS2", 38, "RS2")
    decoder("A", "U19", 55, 48, "DS3", 43, "RS3")
    L.ic("U20", "B", 2)
    L.ic("U21", "B", 10)
    decoder("B", "U22", 18, 26, "DS4", 33, "RS4")
    decoder("B", "U23", 50, 43, "DS5", 38, "RS5")
    # ---------------- power: decoupling and bulk capacitors, supply input
    n = 0
    for part in list(L.parts):
        if part["kind"] == "ic":
            n += 1
            b = BI[part["board"]]
            col = part["col"] + 1
            h1, h2 = L.rail_hole(b, "T+", col), None
            h2 = L.rail_hole(b, "T-", h1[1])
            L.two(f"CD{n}", "cap", "100nF", part["board"], h1, h2, "VCC", "GND", decouple=part["ref"])
    for i, (name, *_ ) in enumerate(BOARDS):
        h1 = L.rail_hole(i, "B+", 41 if name == "D" else 9)   # clear of the RL resistors on D
        h2 = L.rail_hole(i, "B-", h1[1])
        L.two(f"CB{i + 1}", "ecap", "100uF", name, h1, h2, "VCC", "GND", l1="+", l2="-")


# ---------------------------------------------------------------- 3. extract and verify
def extract(L):
    parent = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        parent[find(a)] = find(b)
    rails_seen = set()
    for hole, what in L.used.items():
        if str(what).startswith("under "):
            continue
        b, col, row = hole
        if row in RAILS:
            union(hole, ("railseg", b, row, 0 if col <= 31 else 1))   # each rail may be split in the middle
        else:
            union(hole, ("strip", b, col, "t" if row in TOP else "b"))
    for w in L.wires:
        union(tuple(w["a"]), tuple(w["b"]))
    for a, b in L.internal:
        union(a, b)
    return find


def verify(L):
    find = extract(L)
    net_roots, root_net = defaultdict(set), {}
    for (ref, pid), hole in L.partpins.items():
        net = L.net_of.get((ref, pid))
        r = find(hole)
        if net is None:
            continue
        net_roots[net].add(r)
        if root_net.setdefault(r, net) != net:
            raise SystemExit(f"SHORT: {root_net[r]} and {net} joined at {ref}.{pid}")
    for net, roots in net_roots.items():
        if len(roots) != 1:
            raise SystemExit(f"OPEN: net {net} is in {len(roots)} pieces")
    # pins meant to be unconnected must be alone on their strip
    for (ref, pid), hole in L.partpins.items():
        if L.net_of.get((ref, pid)) is None and find(hole) in root_net:
            raise SystemExit(f"NC pin {ref}.{pid} touches {root_net[find(hole)]}")
    # every IC pin of the intended netlist is present
    for (ref, num), net in L.pin.items():
        assert L.net_of.get((ref, num)) == net, (ref, num, net)
    return find, root_net


def simulate(L, find, root_net):
    """Run sim/run_tests.py and sim/stress.py on the netlist extracted from the breadboard."""
    parts, pin_net = {}, {}

    def net(ref, pid):
        h = L.partpins.get((ref, pid))
        if h is None:
            return None
        n = root_net.get(find(h))
        return {"VCC": "+5V"}.get(n, n)
    rev = {typ: {g: {num: name for name, num in m.items()} for g, m in gm.items()} for typ, gm in PINMAP.items()}
    for part in L.parts:
        ref, kind = part["ref"], part["kind"]
        if kind == "ic":
            typ = part["value"]
            for g, m in PINMAP[typ].items():
                if g == "" and len(PINMAP[typ]) > 1:
                    continue
                name = f"{ref}:{g}" if g else ref
                st = "62256" if ref == "U8" else SIMTYPE.get(typ, typ)
                parts[name] = {"type": st, "value": "", "props": ""}
                for pname, num in m.items():
                    if pname in ("VCC", "GND"):
                        continue
                    n = net(ref, num)
                    if n:
                        pin_net[(name, pname)] = n
        elif kind in ("res", "cap", "ecap"):
            parts[ref] = {"type": "RES" if kind == "res" else "CAPACITOR",
                          "value": part["value"].replace("330", "330R"), "props": ""}
            pin_net[(ref, "1")], pin_net[(ref, "2")] = net(ref, 1), net(ref, 2)
        elif kind == "diode":
            parts[ref] = {"type": "DIODE", "value": "", "props": ""}
            pin_net[(ref, "A")], pin_net[(ref, "K")] = net(ref, 1), net(ref, 2)
        elif kind == "button":
            parts["BUTTON#" + ref] = {"type": "RTSWITCH", "value": "", "props": ""}
            pin_net[("BUTTON#" + ref, "1")], pin_net[("BUTTON#" + ref, "2")] = net(ref, 1), net(ref, 3)
        elif kind == "slide":
            parts["SW1"] = {"type": "SW-DPDT", "value": "", "props": ""}
            pin_net[("SW1", "COM1")], pin_net[("SW1", "NO1")], pin_net[("SW1", "NC1")] = net(ref, 2), net(ref, 1), net(ref, 3)
        elif kind == "dip":
            parts["DSW1"] = {"type": "DIPSW_8", "value": "", "props": ""}
            for n in range(1, 8):
                pin_net[("DSW1", f"COM{n}")], pin_net[("DSW1", f"NO{n}")] = net(ref, 17 - n), net(ref, n)
    pin_net = {k: v for k, v in pin_net.items() if v}

    sys.argv = [sys.argv[0], str(ROOT / "sim" / "design_stage3.sdf"), "--key-next"]
    import run_tests as R

    def overlay(p, pn):
        p.clear()
        pn.clear()
        p.update(parts)
        pn.update(pin_net)
    R.ADD_STAGE3 = True
    R.stage3_overlay = overlay
    import io
    import contextlib
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        rc = R.main()
    out = buf.getvalue()
    fails = [ln for ln in out.splitlines() if "FAIL" in ln]
    print("logic simulation of the breadboard netlist:", out.strip().splitlines()[-1])
    for f in fails:
        print("   ", f)
    if rc:
        raise SystemExit("simulation failed")
    return parts, pin_net


# ---------------------------------------------------------------- colours
def net_class(n):
    if n == "VCC":
        return "vcc"
    if n == "GND":
        return "gnd"
    if n[0] == "K" and (n[1:].isdigit() or n.startswith(("KEYNODE", "KA", "KEY_CV"))) or n.startswith("DB"):
        return "key"
    if n.startswith("S") and (n[1:].isdigit() or n == "S8_N"):
        return "state"
    if n.startswith("F") and n[1:].isdigit():
        return "next"
    if n.startswith(("CNT_", "DS", "U17_", "U18_", "U19_", "U22_", "U23_")):
        return "disp"
    if n.startswith(("AD", "LEC", "WR_ACT", "WE_N", "OKQ", "SAMEQ", "DONE", "GREEN", "YEL", "RED_N", "LOCK", "WQ",
                     "WRESET", "OKD", "BUZ", "D1", "T1_", "T2_")):
        return "result"
    return "ctrl"


def main():
    ics, pin, names = build_netlist()
    L = Layout(ics, pin, names)
    L.rails()
    place(L)
    L.power_jumpers()
    L.route()
    route3d.L_rail_cols = rail_cols
    moves, stuck = route3d.hidden_holes(L, hole_xy, RAILS, TOP)
    for m in moves:
        print("moved wire", *m)
    for m in stuck:
        print("STUCK", *m)
    find, root_net = verify(L)
    print(f"layout verified: {len(L.parts)} parts, {len(L.wires)} wires, "
          f"{len(set(L.net_of.values()))} nets, no shorts, no opens")
    simparts, simpins = simulate(L, find, root_net)
    simdev = {name: dict(type=d["type"], value=d["value"], pins={}) for name, d in simparts.items()}
    for (name, pname), n in simpins.items():
        simdev[name]["pins"][pname] = n

    for i, w in enumerate(L.wires):
        (x1, y1), (x2, y2) = hole_xy(w["a"]), hole_xy(w["b"])
        w["id"] = i
        w["cls"] = net_class(w["net"])
        w["len"] = round(abs(x1 - x2) + abs(y1 - y2), 1)
    if not stuck:
        touching = route3d.route_all(L.wires, L.parts, BOARDS, hole_xy,
                                     dict(rowy=ROWY, px=PX, py=PY, bw=BW, bh=BH, ncol=NCOL))
        print(f"routes: all clear of parts, {touching} wire-to-wire touches")
    for p in L.parts:
        for q in p["pins"]:
            q["cls"] = net_class(q["net"]) if q["net"] else None
    data = dict(
        boards=[dict(name=n, title=t, gx=gx, gy=gy) for n, t, gx, gy in BOARDS],
        geom=dict(ncol=NCOL, rowy=ROWY, bw=BW, bh=BH, px=PX, py=PY, railcols=rail_cols()),
        parts=L.parts, wires=L.wires, sim=simdev,
        nets={n: net_class(n) for n in sorted(set(L.net_of.values()))},
    )
    (HERE / "layout.json").write_text(json.dumps(data, separators=(",", ":")))
    kinds = defaultdict(int)
    for w in L.wires:
        kinds[w["kind"]] += 1
    print("wires:", dict(kinds), " total length %.1f m" % (sum(w["len"] + 16 for w in L.wires) / 1000))
    return L


if __name__ == "__main__":
    main()
