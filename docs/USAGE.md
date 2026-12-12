# Usage: programming, semester workflow and the Arduino programmer

> **Uno variant (not built):** an Arduino Uno can replace U4, U5 and U8 as the memory.
> Program: `uno_memory/uno_memory.ino`. Wiring: "Alternative" in `NETLIST.md`. The EEPROM workflow
> below is for the AT28C256 build, which is the one on the real board.

| File | What it is |
|---|---|
| `NETLIST.md` | Main circuit, 25 ICs, pin by pin, for Proteus and the real build |
| `roster.csv` | Sample class, `roll,pin` (2-digit roll, 4-digit PIN). Every PIN in it is fake. Put a real class in `<name>.private.csv`, which git ignores. |
| `make_roms.py` | Turns the roster into EEPROM images and the Uno roster table, and self-tests them |
| `uno_memory/uno_memory.ino` | **Uno variant:** Arduino Uno program that acts as U4 + U5 + U8 (attendance kept in its EEPROM, CSV over USB) |
| `eeprom_tool/eeprom_tool.ino` | Arduino sketch: EEPROM programmer and reader |
| `eeprom_host.py` | PC side: program, verify, clear, and read attendance into a CSV |
| `../guide/attendance-guide.html` | **Interactive 3D build guide**: every part and wire hole by hole on 7 breadboards, live simulation, shopping list. Open in a browser (works offline). Rebuild with `python3 guide/build.py` |
| `BOM.xlsx` | Shopping list: quantities, shop prices and product links (checked 17 Nov 2026) |
| `sim/run_tests.py` | Logic-level simulation of the Proteus netlist: `python3 sim/run_tests.py --add-stage3 --key-next` |
| `sim/test_uno_core.c`, `sim/test_uno_firmware.cpp` | Uno variant checks: Uno logic = ROM tables at every address; the Uno program with modelled 74HC165/595 chips. Full system: `python3 sim/run_tests.py sim/design_stage3.sdf --key-next --uno` |

## Semester workflow with the Uno variant

```
1. Write myclass.private.csv  python3 make_roms.py myclass.private.csv
                              (writes the gitignored uno_memory/roster_table.private.h, which the sketch uses)
2. Upload                     Arduino IDE: open uno_memory/uno_memory.ino, board "Arduino Uno", Upload
3. During the semester        set the lecture DIP each class, students mark themselves
4. Any time                   USB to a laptop, Serial Monitor at 115200 baud, type CSV
                              (CLEAR nn clears one lecture, CLEAR ALL everything)
```

## Semester workflow (original AT28C256 build)

```
1. Write myclass.private.csv  python3 make_roms.py myclass.private.csv   (images go to the gitignored private/)
2. Program the state machine  python3 eeprom_host.py PORT unlock          (each new chip, once)
                              python3 eeprom_host.py PORT write private/fsm_lo.bin   -> label "U4"
                              python3 eeprom_host.py PORT write private/fsm_hi.bin   -> label "U5"
3. Blank attendance chip      python3 eeprom_host.py PORT unlock
                              python3 eeprom_host.py PORT clear              -> label "U8"
4. During the semester        set the lecture DIP each class, students mark themselves
5. Any time                   pull U8 from its ZIF socket (power OFF first) and run:
                              python3 eeprom_host.py PORT csv attendance.csv
```

`PORT` is `/dev/ttyUSB0` or `/dev/ttyACM0` on Linux, or `COM3` etc. on Windows. Install pyserial with
`pip install pyserial`. Upload `eeprom_tool.ino` with the Arduino IDE first.

Changing the class (adding a student, changing a PIN) means rerunning step 1 and reprogramming U4 and U5.
The attendance chip doesn't need to change.

The CSV has one row per roll and one column per lecture held (`P` / `A`), plus totals and percentages.

## Arduino programmer board

Parts: Arduino Uno or Nano, 2× **74HC595**, one **28-pin ZIF socket**, a 10 kΩ resistor and a breadboard.

| Arduino | Goes to |
|---|---|
| D2, D3, D4, D5, D6, D7, D8, D9 | EEPROM I/O0…I/O7 (pins 11, 12, 13, 15, 16, 17, 18, 19) |
| D10 | RCLK (pin 12) of **both** 595s |
| D11 | SER (pin 14) of 595 #1 |
| D13 | SRCLK (pin 11) of **both** 595s |
| A0 | EEPROM /WE (pin 27), plus 10 kΩ from A0 to 5 V |
| 5V / GND | EEPROM VCC (28) / GND (14), both 595s VCC (16) / GND (8) |

| 74HC595 | Connections |
|---|---|
| Both | /SRCLR (10) → 5 V, /OE (13) → GND |
| #1 | QH' (9) → SER (14) of #2 |
| #1 Q0…Q7 (15, 1, 2, 3, 4, 5, 6, 7) | EEPROM A0…A7 (pins 10, 9, 8, 7, 6, 5, 4, 3) |
| #2 Q0…Q6 (15, 1, 2, 3, 4, 5, 6) | EEPROM A8…A14 (pins 25, 24, 21, 23, 2, 26, 1) |
| #2 Q7 (7) | EEPROM /OE (pin 22) |
| EEPROM /CE (pin 20) | GND |

## Things to check on real chips

- **AT28C256 Software Data Protection:** some chips (especially refurbished ones) come with write protection on.
  If `write` fails, run `unlock` first.
- **Test every EEPROM** with `write` + verify before putting it in the circuit.
- The attendance chip keeps its data with the power off. Always switch the attendance circuit off before pulling U8.
