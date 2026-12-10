#!/usr/bin/env python3
"""Functional test of the attendance system on the netlist Proteus produced.

  python3 run_tests.py                              # your Proteus design as captured (Stage 1+2)
  python3 run_tests.py --add-stage3 --key-next      # plus Stage 3 and the v3.1 changes from NETLIST.md
  python3 run_tests.py other.sdf                    # a newer capture (%TEMP%\\LISA*.SDF)
  python3 run_tests.py design_stage3.sdf --key-next --uno   # Arduino Uno as the memory
"""
import csv
import sys
from pathlib import Path

from logicsim import Circuit, MS, SEG

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
args = [a for a in sys.argv[1:] if not a.startswith("--")]
SDF = args[0] if args else str(HERE / "design_stage2.sdf")
ADD_STAGE3 = "--add-stage3" in sys.argv
KEY_NEXT = "--key-next" in sys.argv      # proposed: any digit key steps review, no NEXT button
UNO = "--uno" in sys.argv                # Arduino Uno replaces U4, U5, U8 (uno_model.py)

ROSTER = [(r["roll"], r["pin"]) for r in csv.DictReader(open(ROOT / "roster.csv"))]
LO, HI = (ROOT / "fsm_lo.bin").read_bytes(), (ROOT / "fsm_hi.bin").read_bytes()

KEYBTN = {f"BUTTON#{2 * i + 1:04X}": i for i in range(10)}


def find_button(c, net):
    for b in c.parts_of("RTSWITCH"):
        if net in (c.net(b, "1"), c.net(b, "2")):
            return b
    return None


def display(c, ref):
    lit = "".join(s for s in "abcdefg" if c.v(ref, "Q" + s.upper()) == 0)
    if not lit:
        return " "
    for d, segs in SEG.items():
        if set(segs) == set(lit):
            return str(d)
    return {"cdefg": "6", "abcfg": "9"}.get(lit, "?")


class Rig:
    def __init__(self, lecture=1, review=False, ram=None):
        self.c = Circuit(SDF, LO, HI, lecture=lecture, review=review, ram_init=ram, overlay=overlay)
        c = self.c
        self.key = {i: find_button(c, f"K{i}") for i in range(10)}
        self.btn = {n: find_button(c, net) for n, net in
                    [("CLR", "CLR_RC"), ("ENTER", "ENTER_N"), ("UNLOCK", "UNLOCK_N"),
                     ("COUNT_RST", "CNTRST_RC"), ("NEXT", "NEXT_N")]}
        c.wait(300 * MS)                     # power-on reset

    def press(self, name):
        # CLR and UNLOCK have a 10 uF power-on cap: they stay active ~110 ms after release
        slow = name in ("CLR", "UNLOCK", "COUNT_RST")
        self.c.press(self.btn[name], after=(250 if slow else 60) * MS)

    def type(self, digits):
        for d in digits:
            self.c.press(self.key[int(d)])

    def entry(self, roll, pin, enter=True):
        self.press("CLR")
        self.type(roll + pin)
        if enter:
            self.press("ENTER")

    def leds(self):
        n = self.c.n
        return {"GREEN": n("GREEN_N") == 0, "YELLOW": n("YEL_N") == 0, "RED": n("RED_N") == 0,
                "LOCKED": n("LOCKED_N") == 0}

    def lit(self):
        return [k for k, v in self.leds().items() if v]

    def disp(self):
        c = self.c
        out = {"echo": display(c, "U17"), "roll": display(c, "U18") + display(c, "U19")}
        if "U22" in c.parts:
            out["count"] = display(c, "U22") + display(c, "U23")
        return out

    def state(self):
        c = self.c
        return sum(c.n(f"S{i}") << i for i in range(11))


def overlay(parts, pin_net):
    if ADD_STAGE3:
        stage3_overlay(parts, pin_net)
    if UNO:
        import uno_model
        uno_model.uno_overlay(parts, pin_net)


def stage3_overlay(parts, pin_net):
    """Stage 3 exactly as NETLIST.md describes it, added to a Stage 2 netlist."""
    if "U20" in parts:
        return

    def add(ref, typ, value, pins):
        parts[ref] = {"type": typ, "value": value, "props": ""}
        for pin, net in pins.items():
            pin_net[(ref, pin)] = net
    for ref, cka, q in (("U20", "GREEN_N", "CNT_U"), ("U21", "CNT_U3", "CNT_T")):
        add(ref, "74LS90", "", {"CKA": cka, "CKB": q + "0", "R0(1)": "COUNT_RST", "R0(2)": "COUNT_RST",
                                "R9(1)": "GND", "R9(2)": "GND", **{f"Q{i}": f"{q}{i}" for i in range(4)}})
    for ref, q in (("U22", "CNT_T"), ("U23", "CNT_U")):
        add(ref, "74LS47", "", {**{x: f"{q}{i}" for i, x in enumerate("ABCD")}, "BI/RBO": "+5V",
                                "LT": "+5V", "RBI": "+5V", **{"Q" + s: f"{ref}_{s}" for s in "ABCDEFG"}})
    # U15:B: ADV = NAND(AD0, S9, NEXT_N, NEXT_N); unhook the unconnected output net
    for pin in "ABCDY":
        pin_net.pop(("U15:B", pin), None)
    add("U15:B", "74LS20", "", {"A": "AD0", "B": "S9", "C": "NEXT_N", "D": "NEXT_N", "Y": "ADV"})
    add("BUTTON#S13", "RTSWITCH", "", {"1": "CNTRST_RC", "2": "GND"})
    add("R_S13", "RES", "10k", {"1": "+5V", "2": "CNTRST_RC"})
    add("C_S13", "CAPACITOR", "10uF", {"1": "CNTRST_RC", "2": "GND"})
    if KEY_NEXT:                       # all v3.1 changes
        parts["C3"]["value"] = "2.2uF"
        pin_net[("U15:B", "C")] = pin_net[("U15:B", "D")] = "+5V"
        pin_net[("U2", "R")] = "+5V"
    else:
        add("BUTTON#S14", "RTSWITCH", "", {"1": "NEXT_N", "2": "GND"})
        add("R_S14", "RES", "10k", {"1": "+5V", "2": "NEXT_N"})
    parts["C4"]["value"] = "470nF"


results = []


def check(name, cond, detail=""):
    results.append((name, bool(cond)))
    print(f"  [{'PASS' if cond else 'FAIL'}] {name}" + (f"   ({detail})" if detail else ""))


def lec_addr(lec, roll):
    return (lec // 10) << 12 | (lec % 10) << 8 | (int(roll) // 10) << 4 | int(roll) % 10


def main():
    (r1, p1), (r2, p2), (r3, p3) = ROSTER[0], ROSTER[5], ROSTER[9]
    print(f"Design: {SDF}")
    if UNO:
        import uno_model
        print(f"Memory: Arduino Uno model, answers after {uno_model.LAT / MS:g} ms")
    print(f"Students used: {r1}/{p1}, {r2}/{p2}, {r3}/{p3}\n")

    print("Stage 1: keypad, state machine, displays")
    t = Rig()
    t.press("CLR")
    t.type(r1[0])
    check("first roll digit echoes", t.disp()["echo"] == r1[0], t.disp())
    t.c.switch[t.key[int(r1[1])]] = True
    t.c.resolve_all()
    t.c.wait(30 * MS)
    check("second roll digit echoes while held", t.disp()["echo"] == r1[1], t.disp())
    t.c.switch[t.key[int(r1[1])]] = False
    t.c.resolve_all()
    t.c.wait(60 * MS)
    check("after 2 digits the roll shows on DS2/DS3, DS1 blank", (t.disp()["echo"], t.disp()["roll"]) == (" ", r1), t.disp())
    t.type(p1[:2])
    check("echo blank during PIN", t.disp()["echo"] == " ", t.disp())
    t.type(p1[2:])
    check("roll shown after correct PIN", t.disp()["roll"] == r1, f"state={t.state():03X} {t.disp()}")
    check("S10 (accept) set", t.c.n("S10") == 1)
    t.press("CLR")
    t.type(r1 + str((int(p1[0]) + 1) % 10) + p1[1:])
    check("wrong PIN: roll display goes blank", t.disp()["roll"] == "  " and t.c.n("S10") == 0, f"state={t.state():03X}")
    t.press("CLR")
    t.type("98")
    check("unknown roll 98: roll display stays blank", t.disp()["roll"] == "  ", t.disp())
    t.press("CLR")
    t.type(r1 + p1[:1])
    check("PIN digit not echoed while held", t.disp()["echo"] == " ", t.disp())

    print("\nStage 2: marking (lecture 01)")
    t = Rig(lecture=1)
    check("power-on: no LEDs", t.lit() == [], t.lit())
    t.entry(r1, p1)
    check(f"{r1} correct PIN + ENTER -> GREEN", t.lit() == ["GREEN"], t.lit())
    a = lec_addr(1, r1)
    check("attendance chip written at (lecture 01, roll)", t.c.ram[a] & 1 == 1,
          f"writes={[(hex(x[1]), x[2]) for x in t.c.writes]}")
    check("exactly one write", len(t.c.writes) == 1, len(t.c.writes))
    wr = t.c.history["WE_N"]
    pulses = [(wr[i][0], wr[i + 1][0]) for i in range(len(wr) - 1) if wr[i][1] == 0]
    check("WE_N pulse inside WR_ACT window", pulses and all(
        any(s <= a0 and b0 <= e for (s, e) in
            [(h[0], nxt[0]) for h, nxt in zip(t.c.history["WR_ACT"], t.c.history["WR_ACT"][1:]) if h[1] == 1])
        for a0, b0 in pulses), f"WE_N low {[(x/1000, y/1000) for x, y in pulses]} us")
    t.press("ENTER")
    check("second ENTER ignored (still GREEN, no new write)", t.lit() == ["GREEN"] and len(t.c.writes) == 1)
    t.entry(r1, p1)
    check(f"{r1} again -> YELLOW (already marked)", t.lit() == ["YELLOW"], t.lit())
    check("no write on YELLOW", len(t.c.writes) == 1)
    t.entry(r2, p2)
    check(f"{r2} -> GREEN", t.lit() == ["GREEN"], t.lit())
    t.press("CLR")
    check("CLR clears LEDs and display", t.lit() == [] and t.disp()["roll"] == "  ", (t.lit(), t.disp()))
    t.c.set_lecture(2)
    t.entry(r1, p1)
    check(f"lecture 02: {r1} -> GREEN again", t.lit() == ["GREEN"], t.lit())
    check("written at lecture 02 address", t.c.ram[lec_addr(2, r1)] & 1 == 1)
    t.c.set_lecture(1)

    print("\nStage 2: wrong entries and lockout")
    bad = str((int(p3[0]) + 1) % 10) + p3[1:]
    t.entry(r3, bad)
    check("wrong PIN -> RED", t.lit() == ["RED"], t.lit())
    check("no write on RED", t.c.ram[lec_addr(1, r3)] & 1 == 0)
    t.entry(r3, bad)
    check("2nd wrong -> RED, not locked", t.lit() == ["RED"], t.lit())
    t.entry(r3, bad)
    check("3rd wrong -> RED + LOCKED", set(t.lit()) == {"RED", "LOCKED"}, t.lit())
    t.entry(r3, p3)
    check("while LOCKED a correct entry is ignored", t.lit() == ["LOCKED"] and t.c.ram[lec_addr(1, r3)] == 0,
          t.lit())
    t.press("UNLOCK")
    check("UNLOCK clears LOCKED", "LOCKED" not in t.lit(), t.lit())
    t.press("ENTER")
    check(f"after UNLOCK, ENTER marks {r3} -> GREEN", t.lit() == ["GREEN"], t.lit())
    t.entry(r3, bad)
    t.entry(r3, bad)
    t.entry(r2, p2)
    t.entry(r3, bad)
    check("a correct entry resets the wrong count (2 wrong, ok, 1 wrong: not locked)",
          "LOCKED" not in t.lit(), t.lit())
    t.entry("99", "0000")
    check("unknown roll -> RED", "RED" in t.lit(), t.lit())
    t.press("CLR")
    t.press("ENTER")
    check("ENTER with nothing typed -> RED (counts as a wrong try)", "RED" in t.lit(), t.lit())

    print("\nStage 2: buzzer")
    t = Rig()
    t.press("CLR")
    t.c.switch[t.key[3]] = True
    t.c.resolve_all()
    t.c.wait(30 * MS)
    check("buzzer on while a key is held", t.c.n("BUZZ") == 1)
    t.c.switch[t.key[3]] = False
    t.c.resolve_all()
    t.c.wait(60 * MS)
    check("buzzer off after release", t.c.n("BUZZ") == 0)

    if "U20" in t.c.parts:
        stage3()
    else:
        print("\nStage 3 parts (U20-U23, U15:B, NEXT, COUNT RESET) are not in this netlist yet: skipped.")

    if t.c.contention:
        print(f"\nWARNING: {len(t.c.contention)} bus contentions, first: {t.c.contention[0]}")
    fails = [n for n, ok in results if not ok]
    print(f"\n{len(results) - len(fails)}/{len(results)} checks passed")
    return 1 if fails else 0


def stage3():
    (r1, p1), (r2, p2) = ROSTER[0], ROSTER[5]
    print("\nStage 3: present count")
    t = Rig()
    check("count starts 00", t.disp()["count"] == " 0" or t.disp()["count"] == "00", t.disp())
    t.entry(r1, p1)
    check("count 01 after GREEN", t.disp()["count"].strip() in ("01", "1"), t.disp())
    t.entry(r1, p1)
    check("YELLOW does not count", t.disp()["count"].strip() in ("01", "1"), t.disp())
    t.entry(r2, "0000")
    check("RED does not count", t.disp()["count"].strip() in ("01", "1"), t.disp())
    n = 1
    for roll, pin in ROSTER[1:12]:
        if roll == r2:
            continue
        t.entry(roll, pin)
        n += 1
    check(f"count {n:02d} after {n} students (tens carry)", t.disp()["count"] == f"{n:02d}", t.disp())
    t.press("COUNT_RST")
    check("COUNT RESET -> 00", t.disp()["count"] in ("00", " 0"), t.disp())

    print("\nStage 3: review mode")
    rolls = [r for r, _ in ROSTER]
    # adjacent present rolls are the normal case in a full class
    present = [rolls[1], rolls[2], rolls[3], rolls[8], rolls[20]]
    ram = bytearray(32768)
    for r in present:
        ram[lec_addr(1, r)] = 1
    t = Rig(review=True, ram=ram)
    period = t.c.osc_period
    print(f"  (scan oscillator period {period * 1000:.0f} ms)")
    t.c.wait(int(period * 1e9 * (len(ROSTER) + 3)))
    seen = [t.disp()["roll"]]
    for _ in range(len(present)):
        if KEY_NEXT:
            t.c.press(t.key[0], hold=150 * MS, after=60 * MS)       # a normal tap on any digit key
        else:
            t.c.press(t.btn["NEXT"], hold=150 * MS, after=60 * MS)  # a normal tap on NEXT
        t.c.wait(int(period * 1e9 * (len(ROSTER) + 3)))
        seen.append(t.disp()["roll"])
    want = present + present[:1]
    check("review stops on every present roll in order (150 ms taps)", seen == want,
          f"stopped on {seen}, want {want}")
    t.c.set_mode("SW1", False)
    t.press("ENTER")
    check("ENTER after review can't mark", "GREEN" not in t.lit(), t.lit())
    t.press("CLR")
    t.entry(*ROSTER[4])
    check("back in entry mode, marking works", t.lit() == ["GREEN"], t.lit())


if __name__ == "__main__":
    sys.exit(main())
