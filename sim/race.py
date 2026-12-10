"""Same student 3 times with flip-flop delay skew (fast U10, slow U11)."""
import sys, itertools
import logicsim
sys.argv = [sys.argv[0], "design_stage3.sdf", "--key-next"] + (["--fix"] if "--fix" in sys.argv else [])
import run_tests as R
fix = "--fix" in sys.argv
if fix:   # proposed: U10 /CLR pins (1, 13) to VCC, so CLR clears only DONE
    def ov(parts, pin_net):
        pin_net[("U10:A", "R")] = pin_net[("U10:B", "R")] = "+5V"
    R.ADD_STAGE3 = True; R.stage3_overlay = ov
bad = 0
for a, b, d in itertools.product((15, 20, 30), (15, 20, 30), (15, 20, 30)):
    logicsim.FF_DELAY.update({"U10:A": a, "U10:B": b, "U11:A": d})
    t = R.Rig(); r, p = R.ROSTER[0]
    seq = []
    for _ in range(3):
        t.entry(r, p); seq.append((t.lit()[0], t.disp()["count"]))
    t.entry(*R.ROSTER[5]); seq.append((t.lit()[0], t.disp()["count"]))
    ok = seq == [("GREEN", "01"), ("YELLOW", "01"), ("YELLOW", "01"), ("GREEN", "02")]
    bad += not ok
    if not ok: print(f"OKQ {a}ns SAMEQ {b}ns DONE {d}ns -> {seq}  wrong-try count={t.c.n('WQA')+2*t.c.n('WQB')}")
print(("FIXED design: " if fix else "current design: ") + f"{27-bad}/27 delay combinations correct")
