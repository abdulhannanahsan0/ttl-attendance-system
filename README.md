# TTL Attendance System

[![Simulation tests](https://github.com/abdulhannanahsan0/ttl-attendance-system/actions/workflows/test.yml/badge.svg)](https://github.com/abdulhannanahsan0/ttl-attendance-system/actions/workflows/test.yml)

A PIN-protected classroom attendance machine, designed for the Digital Logic Design course at NUST (November–December 2026). Students type a 2-digit roll number and a 4-digit PIN. A ROM-based state machine checks the entry, and a semester of attendance is kept in non-volatile memory.

The design has 25 ICs: 20 74LS chips, two 555 timers and three AT28C256 EEPROMs (two hold the state machine's next-state table, one holds the attendance grid). It was checked in simulation before it was wired, then built on breadboards and demonstrated working in December 2026.

<img src="docs/img/board-powered.jpg" alt="The finished attendance system on four breadboards, powered, with the roll and present-count displays lit" width="100%">

The finished board, powered. Top row, left to right: the last key pressed, the roll number, the present count. The keypad is the row of ten coloured buttons; the red DIP switch selects the lecture.

## Demo

<img src="docs/img/demo.gif" alt="A student types a roll number and PIN on the keypad; the roll appears on the displays" width="360">

A student types a roll number and a PIN; the roll is echoed on the displays and the present count goes up. [Full 67-second clip (MP4, no sound)](docs/img/demo.mp4)

## Photos

| | |
|---|---|
| <img src="docs/img/board-top.jpg" alt="The board unpowered, top view" width="100%"> | <img src="docs/img/board-scale.jpg" alt="The board next to a ruler for scale" width="100%"> |
| Top view, unpowered. The three AT28C256s are the large 28-pin chips: two on the left (next-state table), one on the right beside the DIP switch (attendance grid). | With a millimetre ruler for scale. |

<img src="docs/guide-3d.png" alt="Render from the interactive 3D build guide: 25 chips on 7 breadboards" width="100%">

A render from the interactive 3D build guide, which places every chip and wire hole by hole (652 wiring steps on 7 breadboards; the real board is laid out more compactly). The guide also runs a live logic simulation of the circuit.

## Arduino Uno variant

When it looked as if the AT28C256 could not be bought in Pakistan, I also wrote a variant in which an Arduino Uno stands in for the two state-machine ROMs and the attendance memory (the instructor allowed a microcontroller as memory but not as logic). The Uno returns exactly the ROM-image bytes at all 32,768 addresses, using a compressed table lookup, and reads the address lines and drives the data lines through 2 × 74HC165 and 2 × 74HC595. The rest of the circuit is unchanged.

The board in the photos uses the AT28C256s. The Uno variant is verified on a PC (see [Verification](#verification)) and compiles for the Uno, but it has not been built. Its wiring is in [NETLIST.md](NETLIST.md#alternative-arduino-uno-as-the-memory-replaces-u4-u5-u8).

## What it does

- Roll and PIN login on a 10-key keypad, with the roll echoed on two displays once it's recognised.
- A semester grid of 80 lectures × 100 rolls, one bit each, kept with the power off.
- A student already marked in a lecture gets a yellow light and isn't counted twice.
- After three wrong PINs the keypad locks and a buzzer sounds.
- A two-digit present count (74LS90 + 74LS47).
- Review mode steps through every student marked present in the selected lecture.
- Attendance comes out as CSV over USB: one row per roll, one column per lecture, with totals.

## Architecture

```mermaid
flowchart LR
    K[10-key keypad] --> ENC[74LS147 encoder<br/>+ 555 debounce]
    ENC --> KB[74LS175<br/>key buffer]
    KB --> ROM[(Next-state table<br/>2 × AT28C256, or the Uno variant)]
    ST[74LS273 + 74LS175<br/>11-bit state register] --> ROM
    ROM --> ST
    ST -- roll S0–S7 --> MEM[(Attendance grid<br/>lecture × roll)]
    DIP[Lecture DIP] --> MEM
    ST --> CTL[Control logic<br/>74LS74 / 00 / 10 / 20]
    MEM --> CTL
    CTL --> OUT[LEDs · buzzer · lockout]
    CTL --> CNT[74LS90 present count<br/>→ 74LS47 → 7-seg]
    ST --> DSP[Roll echo displays]
    MEM -. USB CSV .-> PC[Laptop]
```

It's a Moore machine whose next-state function is a memory lookup. The address is the key code, the 11-bit current state and the mode bit, and the data is the next state. `make_roms.py` builds the table from `roster.csv`, so changing the class means reprogramming the memory, not rewiring the board. It self-tests every transition before writing the images.

Checking a 4-digit PIN with comparators would take a register and a 74LS85 cascade per digit, plus a way to select each roll's PIN. The lookup table does all of that at once, and it grows with the class without adding chips. The first comparator-based design needed 42 ICs.

Capacity: PIN entry has 255 states, and students whose PINs share leading digits share states. The sample class of 30 uses 90. `make_roms.py` refuses a roster that needs more than 255 and estimates the limit at about 63 students.

## Verification

| Layer | Test | Result |
|---|---|---|
| ROM images | `make_roms.py` self-test: every roll and PIN path, every wrong path | pass |
| Gate-level system | `sim/run_tests.py`: an event-driven simulator fed with the Proteus netlist itself (`.sdf`), with 74LS timing, 555 clocks and one-shots | 42/42 |
| Uno lookup | `sim/test_uno_core.c`: the Uno's answer equals the ROM image | 32,768/32,768 addresses; 8,000 attendance slots, no collisions |
| Uno firmware | `sim/test_uno_firmware.cpp`: the real `.ino` built on a PC against a mock Arduino, with the shift registers modelled on its pins | pass |
| Uno firmware on AVR | `arduino-cli compile --fqbn arduino:avr:uno` | 7,722 B flash, 236 B RAM |
| 3D guide | `guide/test_sim.js`: the browser simulator on the same scenarios | 20/20 |
| Breadboard layout | `guide/gen_layout.py`: places and routes every wire, re-extracts the netlist from the holes, and reruns the 42 checks | 455 wires, no shorts, no opens |

CI runs every row on each push, and also fails if the committed layout or ROM images differ from what the scripts produce.

## Repository layout

```
├── NETLIST.md            the circuit pin by pin, all 25 ICs, plus the Uno variant wiring
├── make_roms.py          roster.csv → fsm_lo.bin, fsm_hi.bin, uno_memory/roster_table.h
├── roster.csv            sample class; every PIN is fake (tools/make_fake_roster.py)
├── uno_memory/           Uno variant: the Uno that stands in for the ROMs and attendance memory (CSV over USB)
├── eeprom_tool/          Arduino sketch: AT28C256 programmer and reader
├── eeprom_host.py        PC side: program, verify, unlock, export attendance CSV
├── eeprom_pins.py,       bench checks for the AT28C256 programmer wiring
│   eeprom_test.py
├── sim/                  gate-level simulator, Proteus netlists, C/C++ firmware tests
├── docs/img/            photos and demo clip of the built board
├── guide/                interactive 3D build guide (Three.js), layout generator and router
├── docs/USAGE.md         semester workflow and programmer wiring
└── BOM.xlsx              parts list with local shop prices
```

## Getting started

```bash
git clone https://github.com/abdulhannanahsan0/ttl-attendance-system
cd ttl-attendance-system
pip install -r requirements.txt        # pyserial, only for the scripts that talk to an Arduino

python3 make_roms.py                   # build the tables from roster.csv (self-tests every transition)
python3 sim/run_tests.py sim/design_stage3.sdf --key-next --uno
xdg-open guide/attendance-guide.html   # 3D build guide, works offline
```

The PINs in `roster.csv` are fake and published on purpose. For a real class, put the roster in a file ending in `.private.csv` and run `python3 make_roms.py myclass.private.csv`. The images and the Uno table it writes are gitignored, and the Uno sketch picks up the private table automatically. [docs/USAGE.md](docs/USAGE.md) covers programming, the semester workflow and the programmer wiring.

## Bugs found in simulation

Running the Proteus netlist through the timing simulator found five bugs before anything was wired:

| Symptom | Cause | Fix |
|---|---|---|
| 2nd roll digit vanished on key release | The state after the 2nd digit did not carry the roll | Roll-complete state now encodes the roll (`0x3RR`) |
| A NEXT tap skipped students in review | A ~150 ms press ran the 20 Hz scanner ~3 steps | Any digit key now steps review; NEXT button removed |
| First digit after CLR sometimes lost | 10 µF power-on cap held reset ~110 ms | 2.2 µF |
| Count went up on CLR after a rejected entry | Glitch on `GREEN_N` from the asynchronous clear | /CLR tied high on the result flip-flops |
| SPICE "Gmin stepping failed" | A 555 astable has no DC operating point | Mode switch saved in a defined position |

## Still to do
- Build the Uno variant on hardware
- A KiCad PCB

## Tools and credits

Designed for EE-221 Digital Logic Design at NUST by Abdul Hannan and Abdul Rehman ([@abd-952007](https://github.com/abd-952007)). Schematic capture and SPICE in Proteus. The simulators, the layout router and the 3D guide are Python, C++ and JavaScript written for this project; three.js is bundled under its own licence (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).

## License

MIT. See [LICENSE](LICENSE).
