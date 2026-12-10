#!/usr/bin/env python3
"""PC side of the Arduino EEPROM tool (eeprom_tool.ino) for the DLD attendance system.

Needs pyserial:  pip install pyserial

Commands:
  python3 eeprom_host.py PORT unlock                  turn off Software Data Protection (do once per new chip)
  python3 eeprom_host.py PORT write fsm_lo.bin        program a chip and verify it
  python3 eeprom_host.py PORT read dump.bin           save a chip to a file
  python3 eeprom_host.py PORT clear                   erase the attendance chip (new semester)
  python3 eeprom_host.py PORT clear-lecture 23        erase one lecture (01-79) on the attendance chip
  python3 eeprom_host.py PORT unmark 23 06            remove one roll's mark from one lecture
  python3 eeprom_host.py PORT csv attendance.csv      read the attendance chip into a spreadsheet
                                                      (uses roster.csv for the list of rolls)

PORT is e.g. /dev/ttyUSB0, /dev/ttyACM0 (Linux) or COM3 (Windows).

Attendance chip layout (U8):
  address = lecture tens (A12-A14) | lecture units (A8-A11) | roll tens (A4-A7) | roll units (A0-A3)
  bit D0 of the byte = 1 if that roll was marked present in that lecture.
"""
import argparse
import csv
import sys
import time

try:
    import serial
except ImportError:
    sys.exit("pyserial is missing: pip install pyserial")

SIZE = 32768
PAGE = 64
CHUNK = 256


class Tool:
    def __init__(self, port: str):
        self.s = serial.Serial(port, 115200, timeout=5)
        time.sleep(2.0)  # the Uno resets when the port opens
        self.s.reset_input_buffer()
        self.s.write(b"I")
        line = self.s.readline()
        if not line.startswith(b"EEPROMTOOL"):
            sys.exit(f"no EEPROM tool on {port} (got {line!r}). Is eeprom_tool.ino uploaded?")

    def read(self, addr: int = 0, length: int = SIZE) -> bytes:
        out = bytearray()
        while len(out) < length:
            n = min(CHUNK, length - len(out))
            a = addr + len(out)
            self.s.write(b"R" + a.to_bytes(2, "big") + n.to_bytes(2, "big"))
            data = self.s.read(n)
            if len(data) != n:
                sys.exit(f"read timed out at 0x{a:04X}")
            out += data
            progress("reading", len(out), length)
        return bytes(out)

    def write_page(self, addr: int, data: bytes) -> None:
        self.s.write(b"W" + addr.to_bytes(2, "big") + bytes([len(data)]) + data)
        reply = self.s.read(1)
        if reply != b"K":
            sys.exit(f"\nwrite failed at 0x{addr:04X} (reply {reply!r}). "
                     "Try 'unlock' first, and check the /WE and /OE wiring.")

    def unlock(self) -> None:
        self.s.write(b"U")
        if self.s.read(1) != b"K":
            sys.exit("unlock failed")


def progress(what: str, done: int, total: int) -> None:
    print(f"\r{what}: {done * 100 // total:3d}%", end="" if done < total else "\n", flush=True)


def program(tool: Tool, image: bytes) -> None:
    if len(image) != SIZE:
        sys.exit(f"image must be {SIZE} bytes, got {len(image)}")
    current = tool.read()
    pages = [p for p in range(0, SIZE, PAGE) if current[p:p + PAGE] != image[p:p + PAGE]]
    print(f"{len(pages)} of {SIZE // PAGE} pages need writing")
    for i, p in enumerate(pages, 1):
        tool.write_page(p, image[p:p + PAGE])
        progress("writing", i, len(pages))
    if tool.read() != image:
        sys.exit("verify FAILED")
    print("verify OK")


def grid_addr(lecture: int, roll: int) -> int:
    """U8 address of (lecture, roll): BCD lecture on A8-A14, BCD roll on A0-A7."""
    lt, lu, rt, ru = lecture // 10, lecture % 10, roll // 10, roll % 10
    return lt << 12 | lu << 8 | rt << 4 | ru


def check_lecture(lecture: int) -> int:
    if not 1 <= lecture <= 79:
        sys.exit("lecture must be 01-79")
    return lecture


def clear_range(tool: Tool, start: int, length: int) -> None:
    """Write zeros over [start, start+length), touching only pages that are not already zero."""
    current = tool.read(start, length)
    for off in range(0, length, PAGE):
        n = min(PAGE - (start + off) % PAGE, length - off)
        if any(current[off:off + n]):
            tool.write_page(start + off, bytes(n))
    if any(tool.read(start, length)):
        sys.exit("verify FAILED: some bytes are still set")


def attendance_csv(tool: Tool, out_path: str, roster_path: str) -> None:
    with open(roster_path, newline="") as f:
        rolls = sorted(int(r["roll"]) for r in csv.DictReader(f))
    chip = tool.read()

    present = {(lec, r) for lec in range(1, 80) for r in rolls if chip[grid_addr(lec, r)] & 1}
    lectures = sorted({lec for lec, _ in present})
    if not lectures:
        print("no attendance recorded yet")

    with open(out_path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["roll"] + [f"L{lec:02d}" for lec in lectures] + ["present", "percent"])
        for r in rolls:
            marks = ["P" if (lec, r) in present else "A" for lec in lectures]
            count = marks.count("P")
            pct = f"{100 * count / len(lectures):.0f}%" if lectures else ""
            w.writerow([f"{r:02d}"] + marks + [count, pct])
        w.writerow(["total"] + [sum((lec, r) in present for r in rolls) for lec in lectures])
    print(f"wrote {out_path}: {len(rolls)} students x {len(lectures)} lectures")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("port")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("unlock")
    sub.add_parser("write").add_argument("image")
    sub.add_parser("read").add_argument("out")
    sub.add_parser("clear")
    sub.add_parser("clear-lecture").add_argument("lecture", type=int)
    u = sub.add_parser("unmark")
    u.add_argument("lecture", type=int)
    u.add_argument("roll", type=int)
    c = sub.add_parser("csv")
    c.add_argument("out")
    c.add_argument("--roster", default="roster.csv")
    args = ap.parse_args()

    tool = Tool(args.port)
    if args.cmd == "unlock":
        tool.unlock()
        print("Software Data Protection disabled")
    elif args.cmd == "write":
        with open(args.image, "rb") as f:
            program(tool, f.read())
    elif args.cmd == "read":
        with open(args.out, "wb") as f:
            f.write(tool.read())
        print(f"saved {args.out}")
    elif args.cmd == "clear":
        program(tool, bytes(SIZE))
    elif args.cmd == "clear-lecture":
        lec = check_lecture(args.lecture)
        start = grid_addr(lec, 0)
        marked = sum(b & 1 for b in tool.read(start, 256))
        clear_range(tool, start, 256)
        print(f"lecture {lec:02d} cleared ({marked} marks removed)")
    elif args.cmd == "unmark":
        lec = check_lecture(args.lecture)
        if not 0 <= args.roll <= 99:
            sys.exit("roll must be 00-99")
        a = grid_addr(lec, args.roll)
        was = tool.read(a, 1)[0] & 1
        clear_range(tool, a, 1)
        print(f"roll {args.roll:02d}, lecture {lec:02d}: " + ("mark removed" if was else "was not marked"))
    elif args.cmd == "csv":
        attendance_csv(tool, args.out, args.roster)


if __name__ == "__main__":
    main()
