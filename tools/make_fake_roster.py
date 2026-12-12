#!/usr/bin/env python3
"""Write roster.csv with FAKE PINs for the public demo.

The roll numbers are only slots on the attendance grid. The PINs come from a fixed seed, so
they are reproducible and belong to nobody. Never flash these PINs onto a machine that a class
really uses: write your own roster.csv (it is safe to keep it out of git) and rerun make_roms.py.
    python3 tools/make_fake_roster.py && python3 make_roms.py
"""
import csv
import random
from pathlib import Path

ROLLS = ["01", "06", "07", "08", "13", "14", "15", "16", "19", "21", "27", "29", "32", "33", "36",
         "37", "38", "39", "40", "42", "44", "46", "47", "51", "52", "55", "56", "58", "59", "60"]

rng = random.Random("ttl-attendance-system FAKE roster")
pins = rng.sample(range(10000), len(ROLLS))
out = Path(__file__).resolve().parent.parent / "roster.csv"
with open(out, "w", newline="") as f:
    w = csv.writer(f, lineterminator="\n")
    w.writerow(["roll", "pin"])
    for roll, pin in zip(ROLLS, pins):
        w.writerow([roll, f"{pin:04d}"])
print(f"wrote {out.name}: {len(ROLLS)} students with FAKE PINs; roll 01 -> {pins[0]:04d}")
