#!/usr/bin/env python3
"""Build the EEPROM images for the DLD attendance system (v3: 2-digit roll + PIN, review mode).

Input: roster.csv with columns  roll,pin
  roll = 2-digit roll number (00-99), unique
  pin  = 4-digit PIN, one per student

Outputs (all 32 KB, for AT28C256), plus uno_memory/roster_table.h for the Arduino Uno version:
  fsm_lo.bin        -> U4  state machine, next-state bits 0-7
  fsm_hi.bin        -> U5  state machine, next-state bits 8-10 on D0-D2
  attend_blank.bin  -> U8  attendance chip, all 0x00 (start of semester)

State machine
  ROM address: A0-A3 = digit typed, A4-A13 = current state S0-S9, A14 = MODE (1 = review)
  ROM data:    next state S0-S10, loaded by the register when the key is released.
  S10 is an output only (not fed back): it marks an entry-mode ACCEPT.

  State codes (11 bits, S10..S0):
    0x000            start (after CLR)                     echo on
    0x001 - 0x0FF    one roll digit typed                  echo on
    0x300 | roll     roll complete and enrolled            echo off, roll shown
    0x100 - 0x1FE    typing the PIN (1-3 digits)           echo off
    0x1FF            DEAD: no student matches, until CLR   echo off
    0x700 | roll     ACCEPT: roll + PIN correct            S10 = 1, roll shown
    0x300 | roll     REVIEW: showing this roll             S10 = 0, roll shown
  The roll-complete state and the review state are the same code, so the roll appears on
  DS2/DS3 as soon as both digits are typed (an unknown roll leaves them blank).
  'roll' is the roll number in BCD, so S0-S7 drive the display and the
  attendance chip's address directly.

  Review mode (A14 = 1) ignores the digit and steps through the enrolled rolls
  in ascending order, wrapping around.

Usage:
  python3 make_roms.py                      # sample roster.csv (fake PINs) -> tracked images
  python3 make_roms.py myclass.private.csv  # a real class -> private/*.bin and
                                            # uno_memory/roster_table.private.h, all gitignored;
                                            # the Uno sketch prefers the private header when it exists
"""
import argparse
import csv
import sys
from pathlib import Path

ROLL_LEN, PIN_LEN = 2, 4
START, DEAD = 0x000, 0x1FF
ROM_SIZE = 1 << 15


def bcd(n: int) -> int:
    return (n // 10) << 4 | (n % 10)


def accept(roll: int) -> int:
    return 0x700 | bcd(roll)


def review(roll: int) -> int:
    return 0x300 | bcd(roll)


def shown_roll(state10: int) -> int | None:
    """Roll number shown by a 10-bit state, or None if the display is blank."""
    if state10 >> 8 != 0b11:
        return None
    hi, lo = (state10 >> 4) & 0xF, state10 & 0xF
    return hi * 10 + lo if hi <= 9 and lo <= 9 else None


def read_roster(path: str) -> list[tuple[str, str]]:
    students, seen = [], set()
    with open(path, newline="") as f:
        for line, row in enumerate(csv.DictReader(f), start=2):
            roll, pin = row["roll"].strip(), row["pin"].strip()
            if len(roll) != ROLL_LEN or not roll.isdigit():
                sys.exit(f"line {line}: roll {roll!r} must be exactly 2 digits (00-99)")
            if len(pin) != PIN_LEN or not pin.isdigit():
                sys.exit(f"line {line}: PIN {pin!r} must be exactly 4 digits")
            if roll in seen:
                sys.exit(f"line {line}: roll {roll} appears twice")
            seen.add(roll)
            students.append((roll, pin))
    if not students:
        sys.exit("roster is empty")
    return students


def build(students):
    codes = {"": START}
    next_roll, next_pin = 0x001, 0x100
    for roll, pin in students:
        seq = roll + pin
        for depth in range(1, len(seq) + 1):
            prefix = seq[:depth]
            if prefix in codes:
                continue
            if depth == len(seq):
                codes[prefix] = accept(int(roll))
            elif depth == ROLL_LEN:
                codes[prefix] = review(int(roll))
            elif depth < ROLL_LEN:
                codes[prefix] = next_roll
                next_roll += 1
            else:
                codes[prefix] = next_pin
                next_pin += 1
    if next_pin > DEAD:
        sys.exit(f"class too large: {next_pin - 0x100} PIN states, max 255 (about 63 students)")

    lo, hi = bytearray(ROM_SIZE), bytearray(ROM_SIZE)

    def put(mode, state10, digit, nxt):
        a = mode << 14 | state10 << 4 | digit
        lo[a], hi[a] = nxt & 0xFF, (nxt >> 8) & 0x07

    # Entry mode: anything off a valid path goes to DEAD.
    for s in range(1024):
        for d in range(16):
            put(0, s, d, DEAD)
    for prefix, code in codes.items():
        if len(prefix) == ROLL_LEN + PIN_LEN:
            continue
        for d in range(10):
            child = codes.get(prefix + str(d))
            if child is not None:
                put(0, code & 0x3FF, d, child)
    # After CLR the key buffer reads 15 (no key). A stray clock then must not reach DEAD.
    for d in range(10, 16):
        put(0, START, d, START)

    # Review mode: step through enrolled rolls in ascending order.
    rolls = sorted(int(r) for r, _ in students)
    following = {r: rolls[(i + 1) % len(rolls)] for i, r in enumerate(rolls)}
    for s in range(1024):
        r = shown_roll(s)
        nxt = review(following[r]) if r in following else review(rolls[0])
        for d in range(16):
            put(1, s, d, nxt)

    return lo, hi, next_pin - 0x100


def run(lo, hi, digits, mode=0, state=START):
    for ch in digits:
        a = mode << 14 | (state & 0x3FF) << 4 | int(ch)
        state = lo[a] | (hi[a] & 0x07) << 8
    return state


def self_test(lo, hi, students):
    for roll, pin in students:
        r = int(roll)
        assert run(lo, hi, roll + pin) == accept(r), f"roll {roll} not accepted"
        for i in range(PIN_LEN):
            wrong = pin[:i] + str((int(pin[i]) + 1) % 10) + pin[i + 1:]
            assert run(lo, hi, roll + wrong) >> 10 == 0, f"roll {roll}: wrong PIN accepted"
        assert run(lo, hi, roll) == review(r), f"roll {roll} not shown after 2 digits"
        assert run(lo, hi, roll + pin + "0") >> 10 == 0, "extra digit must cancel ACCEPT"
        a = 0xF  # START with key buffer = 15
        assert (hi[a] << 8 | lo[a]) == START, "stray clock after CLR leaves START"
    for bad in ("", "1", "12"):
        assert run(lo, hi, bad) >> 10 == 0, "incomplete entry accepted"
    enrolled = {r for r, _ in students}
    for n in range(100):
        if f"{n:02d}" not in enrolled:
            assert shown_roll(run(lo, hi, f"{n:02d}") & 0x3FF) is None, f"unknown roll {n:02d} shown"
    rolls = sorted(int(r) for r, _ in students)
    state = START
    for r in rolls + rolls[:1]:
        state = run(lo, hi, "0", mode=1, state=state)
        assert state == review(r), "review sequence broken"
        assert state >> 10 == 0, "review state must not allow marking"


def write_uno_header(lo, hi, students, path, source="roster.csv"):
    """Roster table for the Arduino Uno that replaces U4/U5/U8 (uno_memory/uno_memory.ino).
    Taken straight from the entry-mode ROM table, so the Uno gives the same next state."""
    rows = []
    for s in range(1024):
        for d in range(10):
            a = s << 4 | d
            nxt = lo[a] | (hi[a] & 0x07) << 8
            if nxt != DEAD:
                rows.append((s, d, nxt))
    rolls = sorted(int(r) for r, _ in students)
    out = [f"// Generated by make_roms.py from {source}. Do not edit; rerun make_roms.py instead.",
           f"// {len(students)} students, {len(rows)} entry-mode transitions.",
           "#pragma once",
           f"#define N_TRANS {len(rows)}",
           f"#define N_ROLLS {len(rolls)}",
           "// {state S0-S9, digit, next state S0-S10}; any (state, digit) not listed goes to DEAD (0x1FF)",
           "static const uint16_t TRANS[N_TRANS][3] PROGMEM = {"]
    out += [f"  {{0x{s:03X}, {d}, 0x{n:03X}}}," for s, d, n in rows]
    out += ["};", "// enrolled roll numbers in ascending order (review mode steps through these)",
            "static const uint8_t ROLLS[N_ROLLS] PROGMEM = {" + ", ".join(map(str, rolls)) + "};", ""]
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text("\n".join(out))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("roster", nargs="?", default="roster.csv")
    ap.add_argument("--out", default=None, help="folder for the .bin images (default: . or private/)")
    args = ap.parse_args()
    root = Path(__file__).resolve().parent
    private = args.roster.endswith(".private.csv")

    students = read_roster(args.roster)
    lo, hi, pin_states = build(students)
    self_test(lo, hi, students)

    out = Path(args.out) if args.out else (root / "private" if private else Path("."))
    out.mkdir(parents=True, exist_ok=True)
    (out / "fsm_lo.bin").write_bytes(lo)
    (out / "fsm_hi.bin").write_bytes(hi)
    (out / "attend_blank.bin").write_bytes(bytes(ROM_SIZE))
    hdr = root / "uno_memory" / ("roster_table.private.h" if private else "roster_table.h")
    write_uno_header(lo, hi, students, hdr, Path(args.roster).name)
    print(f"{len(students)} students, {pin_states}/255 PIN states used. Self-test passed.")
    print(f"Wrote fsm_lo.bin, fsm_hi.bin, attend_blank.bin in {out.resolve()}")
    print(f"Wrote {hdr} (Arduino Uno memory version)")


if __name__ == "__main__":
    main()
