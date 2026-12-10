<div align="center">

# TTL Attendance System

**A PIN-protected classroom attendance machine built from 25 74-series logic chips, with no CPU in the logic path.**

A ROM-based finite state machine checks a 2-digit roll number and a 4-digit PIN.<br>
A semester-long attendance grid is stored in non-volatile memory, and the logic is verified in simulation before any wire is cut.

[![Simulation tests](https://github.com/abdulhannanahsan0/ttl-attendance-system/actions/workflows/test.yml/badge.svg)](https://github.com/abdulhannanahsan0/ttl-attendance-system/actions/workflows/test.yml)
![Chips](https://img.shields.io/badge/logic-25%20×%2074LS-1f2937)
![Checks](https://img.shields.io/badge/system%20checks-42%2F42-2ea44f)
![ROM](https://img.shields.io/badge/ROM%20equivalence-32%2C768%20addresses-2ea44f)
![License](https://img.shields.io/badge/license-MIT-blue)

<img src="docs/guide-3d.png" alt="Interactive 3D build guide showing all 25 chips and 652 wiring steps on 7 breadboards" width="900">

<sub>The interactive 3D build guide places every chip and wire hole by hole on 7 breadboards and runs a live logic simulation of the circuit.</sub>

</div>

---

## Contents
- [What it does](#what-it-does)
- [Architecture](#architecture)
- [Design decisions](#design-decisions)
- [Verification](#verification)
- [Repository layout](#repository-layout)
- [Getting started](#getting-started)
- [Bugs found in simulation](#bugs-found-in-simulation)
- [Roadmap](#roadmap)

## What it does

| Feature | How it is built |
|---|---|
| **Roll + PIN login** | A student types a 2-digit roll and a 4-digit PIN on a 10-key keypad and presses ENTER. |
| **ROM state machine** | Each key press is one transition in a lookup table, so the enrolled roster lives in the ROM image rather than in wiring. |
| **Semester attendance grid** | 80 lectures × 100 rolls, one bit each, kept with the power off. |
| **Duplicate protection** | A student who is already marked present in a lecture can't be counted again. |
| **3-strike lockout** | After three wrong PINs the keypad locks and a buzzer sounds. |
| **Live present count** | Two-digit 7-segment counter (74LS90 + 74LS47). |
| **Review mode** | Steps through every student marked present in the selected lecture. |
| **CSV export** | Over USB: one row per roll, one column per lecture, with totals and percentages. |

## Architecture

```mermaid
flowchart LR
    K[10-key keypad] --> ENC[74LS147 encoder<br/>+ 555 debounce]
    ENC --> KB[74LS175<br/>key buffer]
    KB --> ROM[(Next-state ROM<br/>FSM_LO + FSM_HI)]
    ST[74LS273 + 74LS175<br/>11-bit state register] --> ROM
    ROM --> ST
    ST -- roll S0–S7 --> MEM[(Attendance memory<br/>lecture × roll)]
    DIP[Lecture DIP] --> MEM
    ST --> CTL[Control logic<br/>74LS74 / 00 / 10 / 20]
    MEM --> CTL
    CTL --> OUT[LEDs · buzzer · lockout]
    CTL --> CNT[74LS90 present count<br/>→ 74LS47 → 7-seg]
    ST --> DSP[Roll echo displays]
    MEM -. USB CSV .-> PC[Laptop]
```

The design is a **Moore machine whose next-state function is a memory lookup**. The address is the key code, the 11-bit current state and the mode bit. The data out is the next state. `make_roms.py` builds that table from `roster.csv`, so changing the class means reprogramming the ROM, not rewiring the board. It also self-tests every transition before writing the images.

## Design decisions

<details>
<summary><b>Why a ROM state machine instead of comparators?</b></summary>

Checking a 4-digit PIN with comparator chips takes a register and a 74LS85 cascade per digit, plus a way to select the PIN for each roll. A ROM does all of that in one lookup, and it scales with the class size without adding chips. The first design needed 42 ICs. This one needs 25.
</details>

<details>
<summary><b>Why an Arduino Uno appears in "v4"</b></summary>

The AT28C256 EEPROM isn't sold in Pakistan. The instructor allowed a microcontroller **as memory only, not as logic**, so in the hardware build the Uno replaces the two ROMs and the attendance chip and does nothing else. It answers from the same lookup table. A PC test confirms it matches the ROM images at **all 32,768 addresses**, and it reads and writes the 16 slow inputs and 12 outputs through 2 × 74HC165 and 2 × 74HC595. Everything else (keypad, state register, control, counting, displays) is still 74LS logic.
</details>

<details>
<summary><b>Capacity</b></summary>

The 11-bit state leaves 255 states for PIN entry, which caps the class at about 60 students (the sample roster of 30 uses 90). Attendance uses 1,000 bytes: 80 lectures × 100 rolls.
</details>

## Verification

All of the logic is tested in software before it is built:

| Layer | Test | Result |
|---|---|---|
| ROM images | `make_roms.py` self-test: every roll and PIN path, every wrong path | pass |
| Gate-level system | `sim/run_tests.py`: an event-driven logic simulator fed with **the Proteus netlist itself** (`.sdf`), with 74LS timing, 555 clocks and one-shots | **42/42** |
| Uno memory core | `sim/test_uno_core.c`: Uno lookup = ROM image | **32,768/32,768 addresses**; 8,000 valid (lecture, roll) slots, 0 collisions |
| Uno firmware | `sim/test_uno_firmware.cpp`: the real `.ino` compiled on a PC against a mock Arduino, with the shift registers modelled on its pins | pass |
| 3D guide | `guide/test_sim.js`: the browser simulator against the same scenarios | **20/20** |
| Breadboard layout | `guide/gen_layout.py`: places and routes wires, then re-extracts the netlist from the holes and runs the tests again | pass |

CI runs all of these on every push.

## Repository layout

```
├── NETLIST.md            full circuit, pin by pin, all 25 ICs (+ v4 Uno wiring)
├── make_roms.py          roster.csv → fsm_lo.bin, fsm_hi.bin, uno_memory/roster_table.h
├── roster.csv            sample class (roll, PIN)
├── uno_memory/           v4: Arduino Uno as the memory chip (attendance in EEPROM, CSV over USB)
├── eeprom_tool/          Arduino sketch: AT28C256 programmer/reader
├── eeprom_host.py        PC side: program, verify, unlock, export attendance CSV
├── sim/                  gate-level simulator, Proteus netlists, C/C++ firmware tests
├── guide/                interactive 3D build guide (Three.js), layout generator and router
├── docs/USAGE.md         semester workflow and programmer wiring
└── BOM.xlsx              parts list with local prices
```

## Getting started

```bash
git clone https://github.com/abdulhannanahsan0/ttl-attendance-system
cd ttl-attendance-system

# 1. Build ROM images from the roster (self-tests every transition)
python3 make_roms.py

# 2. Run the full system simulation
python3 sim/run_tests.py sim/design_stage3.sdf --key-next --uno

# 3. Open the 3D build guide (offline, single file)
xdg-open guide/attendance-guide.html
```

See [docs/USAGE.md](docs/USAGE.md) for programming the chips, the semester workflow and the Arduino programmer wiring.

## Bugs found in simulation

Running the actual Proteus netlist through the timing simulator turned up five bugs before hardware:

| Symptom | Cause | Fix |
|---|---|---|
| 2nd roll digit vanished on key release | The state after the 2nd digit did not carry the roll | Roll-complete state now encodes the roll (`0x3RR`) |
| A NEXT tap skipped students in review | A ~150 ms press ran the 20 Hz scanner ~3 steps | Any digit key now steps review; NEXT button removed |
| First digit after CLR sometimes lost | 10 µF power-on cap held reset ~110 ms | 2.2 µF |
| Count incremented on CLR after a rejected entry | Glitch on `GREEN_N` from async clear | /CLR tied high on the result flip-flops |
| SPICE "Gmin stepping failed" | 555 astable has no DC operating point | Mode switch saved in a defined position |

## Roadmap
- [x] Gate-level design and Proteus simulation
- [x] Simulator-verified breadboard layout and 3D guide
- [x] v4 memory on Arduino Uno with PC-side firmware tests
- [ ] Hardware build and bring-up photos
- [ ] PCB version in KiCad

## License

MIT. See [LICENSE](LICENSE).

<div align="center"><sub>Built by <a href="https://github.com/abdulhannanahsan0">Abdul Hannan</a> · Electrical Engineering, NUST</sub></div>
