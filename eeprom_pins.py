#!/usr/bin/env python3
"""Meter test of the 595 wiring. TAKE THE EEPROM OUT.   python3 eeprom_pins.py /dev/ttyACM0
Type the voltage you read on each socket pin (4.98, 0.06, 60m). Readings go to pins_log.txt."""
import sys, time
import serial
from eeprom_test import AP, A595

LINES = [(f"A{k}", AP[k], A595[k], 1 << k) for k in range(15)] + [("/OE", 22, "#2 pin 7", 0x8000)]


def volts(text):
    t = text.strip().lower().replace(",", ".").replace(" ", "")
    if t.endswith("v"):
        t = t[:-1]
    v = float(t[:-1]) / 1000 if t.endswith("m") else float(t)
    if not -1 <= v <= 6:
        raise ValueError
    return v


def ask(prompt):
    while True:
        try:
            return volts(input(prompt))
        except ValueError:
            print("   Type volts like 4.98, or millivolts like 60m")


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    s = serial.Serial(sys.argv[1], 115200, timeout=4, exclusive=True)
    time.sleep(2)
    s.reset_input_buffer()
    log = open("pins_log.txt", "w", buffering=1)
    bad = []

    def hold(v):
        s.write(b"A" + v.to_bytes(2, "big"))
        if s.read(1) != b"K":
            sys.exit("No reply from the Uno: upload eeprom_tool again.")

    def measure(stage, line, high):
        name, pin, src, _ = line
        v = ask(f"  socket pin {pin:>2} ({name}) should be {'5 V' if high else '0 V'}: ")
        ok = v >= 4.0 if high else abs(v) <= 0.2
        log.write(f"{stage} {name} pin {pin} from {src}: {v:.3f} {'ok' if ok else 'BAD'}\n")
        if not ok:
            print(f"   BAD: check EEPROM {pin} <-> 595 {src}")
            bad.append(f"{stage}: {name}, EEPROM {pin} <-> 595 {src}, read {v:.2f} V")

    input("EEPROM out, black probe on socket pin 14. Press Enter...")
    print("\nPart 1: all lines LOW")
    hold(0)
    for line in LINES:
        measure("low", line, False)
    print("\nPart 2: one line HIGH at a time")
    for line in LINES:
        hold(line[3])
        measure("high", line, True)
    hold(0x8000)
    end = "Check these wires:\n  " + "\n  ".join(bad) if bad else "All 16 lines are right."
    log.write(end + "\n")
    print("\n" + end)


if __name__ == "__main__":
    main()
