#!/usr/bin/env python3
"""Finds wiring faults in the EEPROM programmer.   python3 eeprom_test.py /dev/ttyACM0
Needs the chip fitted. Writes a few test bytes and puts the old ones back."""
import sys, time
from collections import Counter

AP = [10, 9, 8, 7, 6, 5, 4, 3, 25, 24, 21, 23, 2, 26, 1]             # EEPROM pin of A0..A14
A595 = ["#1 pin 15"] + [f"#1 pin {i}" for i in range(1, 8)] + ["#2 pin 15"] + [f"#2 pin {i}" for i in range(1, 7)]
DP = [11, 12, 13, 15, 16, 17, 18, 19]                                # EEPROM pin of I/O0..I/O7


class Port:
    def __init__(self, port):
        import serial
        self.s = serial.Serial(port, 115200, timeout=4, exclusive=True)
        time.sleep(2)
        self.s.reset_input_buffer()
        self.s.write(b"I")
        if not self.s.readline().startswith(b"EEPROMTOOL"):
            sys.exit("The Uno does not answer: upload eeprom_tool first.")

    def rd(self, a, n=1):
        self.s.write(b"R" + a.to_bytes(2, "big") + n.to_bytes(2, "big"))
        d = self.s.read(n)
        if len(d) != n:
            sys.exit("The Uno stopped answering during a read. Power dip or loose USB.")
        return d

    def wr(self, a, v):
        self.s.write(b"W" + a.to_bytes(2, "big") + bytes([1, v]))
        r = self.s.read(1)
        time.sleep(.02)
        return r

    def unlock(self):
        self.s.write(b"U")
        self.s.read(1)


def test(p):
    """Returns a list of result lines; the last one starts with RESULT."""
    out = []
    dump = lambda: b"".join(p.rd(a, 256) for a in range(0, 32768, 256))
    a, b = dump(), dump()
    unstable = sum(x != y for x, y in zip(a, b))
    out.append(f"read twice: {unstable} bytes changed; most common: " + ", ".join(f"{v:02X} x{n}" for v, n in Counter(a).most_common(4)))
    out.append("first bytes: " + a[:16].hex(" "))
    T = [0] + [1 << k for k in range(15)]
    old = {t: a[t] for t in T}
    p.unlock()
    # is anything driving the bus? a floating bus repeats whatever the Uno drove last, at any address
    echo = 0
    for v in (0x55, 0xAA, 0x0F, 0xF0):
        p.wr(0, v)
        echo += p.rd(0x40)[0] == v
    if echo >= 3:
        return out + ["RESULT: the chip is not driving its outputs (the wires just hold the last value). Check 28 = 5 V, 14 = GND, "
                      "20 = GND, 22 goes to 595 #2 pin 7 and drops low on reads, chip not reversed. If all good, the chip is dead."]
    # data lines, at one address
    got = {}
    for k in range(8):
        for v in (1 << k, 0xFF ^ (1 << k)):
            p.wr(0, v)
            got[v] = p.rd(0)[0]
    out.append("data: " + " ".join(f"{v:02X}>{g:02X}" for v, g in got.items()))
    if len(set(got.values())) == 1:
        g = got[1]
        return out + [f"RESULT: the chip can be read but never changes (always {g:02X}). Check 27 (/WE) to Uno A0 and the 10k to 5V, "
                      "22 (/OE) is high when idle, and all the address wires (the unlock needs them)."]
    bad = [k for k in range(8) if not (got[1 << k] >> k & 1) or got[0xFF ^ (1 << k)] >> k & 1]
    cross = [k for k in range(8) if k not in bad and (got[1 << k] != 1 << k or got[0xFF ^ (1 << k)] != 0xFF ^ (1 << k))]
    if bad:
        return out + ["RESULT: data fault on " + ", ".join(f"I/O{k} (EEPROM {DP[k]}, Uno D{k + 2})" for k in bad)]
    if cross and len(cross) > 1:
        return out + ["RESULT: data wires shorted to each other, near " + ", ".join(f"I/O{k} (EEPROM {DP[k]}, Uno D{k + 2})" for k in cross)]
    # address lines: a different marker at 0 and at every single-bit address
    faults, seen = [], {}
    for k in range(15):
        p.wr(0, 0x11)
        p.wr(1 << k, 0xEE)
        if p.rd(0)[0] != 0x11:
            faults.append(f"A{k} (EEPROM {AP[k]}, 595 {A595[k]}) has no effect")
    for i, t in enumerate(T):
        p.wr(t, 0x20 + i)
    for i, t in enumerate(T):
        seen[t] = p.rd(t)[0]
    if not faults:
        for i, t in enumerate(T[1:], 1):
            if seen[t] != 0x20 + i:
                j = seen[t] - 0x20
                faults.append(f"A{i - 1} (EEPROM {AP[i - 1]}) clashes with " + (f"A{j - 1} (EEPROM {AP[j - 1]})" if 1 <= j <= 15 else f"something, read {seen[t]:02X}"))
    for t in T:
        p.wr(t, old[t])
    if faults:
        return out + ["RESULT: address fault: " + "; ".join(faults)]
    return out + ["RESULT: no fault found. Swapped address or data wires would not show here, "
                  "but a chip written and read on the same wiring would also 'verify OK': check the wire order by eye."]


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    print("\n".join(test(Port(sys.argv[1]))))
