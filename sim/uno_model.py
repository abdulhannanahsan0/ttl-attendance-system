"""Arduino Uno as the memory (replaces U4, U5, U8) for logicsim.

The Uno polls its inputs, so every answer arrives after a delay. UNO_LATENCY_MS sets it
(default 0.5 ms; the real loop takes about 0.1 ms, longer while it writes the EEPROM).
Logic is the ROM tables themselves: sim/test_uno_core.c proves the Uno code equals them at
every address, and test_uno_firmware.cpp checks the shift-register bit order.
"""
import os

import logicsim
from logicsim import MS

LAT = float(os.environ.get("UNO_LATENCY_MS", "0.5")) * MS


def bcd_ok(a):
    return (a & 0xF) <= 9 and (a >> 4 & 0xF) <= 9 and (a >> 8 & 0xF) <= 9


def m_uno_fsm(c, p):            # on U4; also drives U5's D0-D2 (F8-F10)
    def answer():
        a = sum(c.v(p, f"A{i}") << i for i in range(15))
        nxt = c.rom["U4"][a] | (c.rom["U5"][a] & 7) << 8
        for i in range(8):
            c.drive("U4", f"D{i}", nxt >> i & 1, 0)
        for i in range(3):
            c.drive("U5", f"D{i}", nxt >> (8 + i) & 1, 0)
    c.on(p, [f"A{i}" for i in range(15)], lambda: c.schedule(c.t + LAT, answer))
    c.schedule(LAT, answer)


def m_uno_att(c, p):            # on U8: AD0 = present(lecture, roll); WE_N falling edge marks
    def addr():
        return sum(c.v(p, f"A{i}") << i for i in range(15))

    def answer():
        a = addr()
        c.drive(p, "D0", (c.ram[a] & 1) if bcd_ok(a) else 0, 0)

    def mark():
        a = addr()
        if bcd_ok(a):
            c.ram[a] |= 1
            c.writes.append((c.t, a, 1))
        answer()
    logicsim.edge_detector(c, p, "$WE$", False, lambda: c.schedule(c.t + LAT, mark))
    c.on(p, [f"A{i}" for i in range(15)], lambda: c.schedule(c.t + LAT, answer))
    c.schedule(LAT, answer)


logicsim.MODELS["UNO_FSM"] = m_uno_fsm
logicsim.MODELS["UNO_ATT"] = m_uno_att


def uno_overlay(parts, pin_net):
    parts["U4"]["type"] = "UNO_FSM"
    parts["U5"]["type"] = "UNO_NONE"     # its outputs are driven by the U4 model
    parts["U8"]["type"] = "UNO_ATT"
