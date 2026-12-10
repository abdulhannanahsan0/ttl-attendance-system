"""Randomized session: random key timing, wrong PINs, repeats, lockouts. Checks every LED result,
the present count and the attendance chip against a reference model."""
import random, sys
SEED = int(sys.argv[1]) if len(sys.argv) > 1 else 7
import os
sys.argv = [sys.argv[0], os.environ.get("SDF", "design_stage2.sdf"), "--add-stage3", "--key-next"]
import run_tests as R
from logicsim import MS
orig = R.stage3_overlay
def ov(parts, pin_net):
    orig(parts, pin_net); parts["C3"]["value"] = "2.2uF"
R.stage3_overlay = ov
rnd = random.Random(SEED)
t = R.Rig()
def tap(btn, slow=False):
    t.c.press(btn, hold=rnd.randint(40, 250) * MS, after=rnd.randint(30 if not slow else 40, 200) * MS)
marked, count, wrong, locked, errors = set(), 0, 0, False, 0
for step in range(60):
    roll, pin = rnd.choice(R.ROSTER)
    kind = rnd.choices(["ok", "badpin", "unknown"], [6, 3, 1])[0]
    if kind == "badpin":
        k = rnd.randrange(4); pin = pin[:k] + str((int(pin[k]) + 1) % 10) + pin[k + 1:]
    if kind == "unknown":
        roll = rnd.choice([f"{n:02d}" for n in range(100) if f"{n:02d}" not in dict(R.ROSTER)])
    if locked and rnd.random() < 0.5:
        tap(t.btn["UNLOCK"]); locked = False; wrong = 0
    tap(t.btn["CLR"], slow=True)
    for d in roll + pin:
        tap(t.key[int(d)])
    for _ in range(rnd.choice([1, 1, 2])):        # sometimes a double ENTER
        tap(t.btn["ENTER"])
    if locked:
        want = ["LOCKED"]
    elif kind == "ok":
        want = ["YELLOW"] if roll in marked else ["GREEN"]
        if roll not in marked: count += 1
        marked.add(roll); wrong = 0
    else:
        wrong += 1
        want = ["RED", "LOCKED"] if wrong >= 3 else ["RED"]
        locked = wrong >= 3
    got = t.lit()
    cnt = t.disp()["count"]
    chip = {r for r, _ in R.ROSTER if t.c.ram[R.lec_addr(1, r)] & 1}
    bad = got != want or cnt != f"{count:02d}" or chip != marked
    errors += bad
    if bad:
        print(f"step {step}: {kind} {roll}/{pin} want {want} count {count:02d} got {got} {cnt} chip {sorted(chip)}")
print(f"stress: {60 - errors}/60 entries matched (marked {len(marked)}, count {count:02d}, writes {len(t.c.writes)})")
if t.c.contention: print("contention:", t.c.contention[:2])
sys.exit(1 if errors else 0)
