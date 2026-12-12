# Password-Protected Attendance System: Proteus Netlist (v3.1, 25 ICs)

**Features:** 2-digit roll number + unique 4-digit PIN · semester attendance grid (lecture × roll) in
an EEPROM that the Arduino reads into a CSV (an unbuilt variant uses an Arduino Uno as the memory, see
"Alternative" below) · review mode · live present count · 3-strike lockout ·
digit echo (blank during the PIN) · 2-digit roll display.

## How it works

1. **Entry:** a student presses CLR, types a 2-digit roll number, then a 4-digit PIN, then ENTER.
2. **Checking the entry:** U4/U5 (EEPROMs) and the U6/U7 register form a **ROM state machine**. Every
   key press moves it one step. After two digits of an enrolled roll, DS2/DS3 show the roll (an unknown
   roll leaves them blank). Only that roll's PIN then reaches ACCEPT. In ACCEPT, `S0-S7` = the roll
   number in BCD and `S10` = 1.
3. **Marking:** the attendance chip U8 is addressed by (lecture DIP, roll). On ENTER, if accepted and not
   already marked, it writes `01` there. Green LED, count +1.
4. **Review:** MODE = review. The state machine steps through the enrolled rolls and stops on each one
   marked present in the lecture set on the DIP. **Press any digit key** to go on to the next present roll.

### Changes in v3.1 (found by simulating the real Proteus netlist, see `sim/`)

| Change | Why |
|---|---|
| New `fsm_lo.bin` / `fsm_hi.bin` (rerun `make_roms.py`) | The 2nd roll digit used to vanish on key release. Now the roll appears on DS2/DS3. |
| U2 pin 4 (RESET): `REVIEW_N` → **VCC** | Digit keys now step review mode one roll per press. |
| U15:B pins 12, 13: `NEXT_N` → **VCC**. S14 NEXT and its 10 kΩ removed | A ~150 ms tap on NEXT ran the 20 Hz scanner about 3 steps and skipped adjacent present students. |
| C3 (CLR power-on cap): 10 µF → **2.2 µF** | With 10 µF, a digit typed within ~110 ms of releasing CLR was lost. |
| U10 pins 1 and 13 (/CLR): `CLR_N` → **VCC** | CLR after a YELLOW made a glitch on `GREEN_N` that added 1 to the count. |
| **Real build only:** MODE switch is a 3-pin SPDT. Middle pin = `REVIEW`, ends = VCC and GND. U14 pins 12, 13 = `REVIEW`, pin 11 = `REVIEW_N` | Breadboard-friendly DPDT switches are hard to find. The spare NAND in U14 makes the inverse instead. Proteus can keep the DPDT. |
| **Real build only:** U4/U5 pin 27 (/WE) → VCC, 330 Ω per display segment, buzzer through BC547 with 1 kΩ, 100 nF at every chip | Parts Proteus does not need. All are in `guide/` and `BOM.xlsx`. |

## Alternative: Arduino Uno as the memory (replaces U4, U5, U8)

This variant was written in case the AT28C256 could not be bought in Pakistan. The built board uses the
AT28C256s; this variant is verified on a PC but has not been built. An Arduino Uno (ATmega328P-PU) stands in
for the two state-machine ROMs and the attendance memory. It returns exactly the ROM-image bytes at all
32,768 addresses (verified on a PC), using a compressed table lookup in software. The keypad, state register
U6/U7, result flip-flops, count, lockout, review scan clock and displays are 74LS logic, exactly as below.
The Uno answers the questions the three memory chips answered:

| Was | The Uno does | Same as before? |
|---|---|---|
| U4 + U5: next state `F0-F10` from `DB0-DB3`, `S0-S9`, `REVIEW` | Looks up the same table (`uno_memory/roster_table.h`, made by `make_roms.py`) | Identical at all 32,768 addresses (`sim/test_uno_core.c`) |
| U8: `AD0` = present at (lecture DIP, roll `S0-S7`); written on `WE_N` | Keeps attendance in its **EEPROM**: 80 lectures × 100 rolls = 1,000 bytes. **Kept with the power off.** | Same answers; the 42 checks in `sim/run_tests.py --uno` pass with the Uno answering up to 20 ms late (the real program answers in about 0.1 ms) |
| Arduino + ZIF socket to read U8 into a CSV | Plug the Uno into a laptop, type `CSV` in the Serial Monitor (115200 baud) | |

Program: `uno_memory/uno_memory.ino` (upload with the Arduino IDE, board "Arduino Uno"). After changing
`roster.csv`, run `python3 make_roms.py` and upload again.

Uno pins: 18 usable (D0/D1 stay free for USB), so two **74HC165** read 16 slow inputs and two **74HC595**
drive the 12 outputs. New refs: U26, U27 = 74HC165; U28, U29 = 74HC595.

### Uno pins

| Uno pin | Net | | Uno pin | Net |
|---|---|---|---|---|
| D2 | `WE_N` (U9 pin 12) | | D11 | U28 pin 14 (SER) |
| D3, D4, D5, D6, D7 | `S0`, `S1`, `S2`, `S3`, `S4` | | D12 | U26 pin 9 (QH) |
| D8, D9, D10 | `S5`, `S6`, `S7` | | D13 | `SCLK`: U26/U27 pin 2 and U28/U29 pin 11 |
| A0 | `RCLK`: U28/U29 pin 12 | | A1 | `SHLD`: U26/U27 pin 1 |
| A2 | `SR_OE_N`: U28/U29 pin 13, and **10 kΩ to VCC** | | A3, A4, A5 | NC (spare) |
| 5V | `VCC` (circuit 5 V rail) | | GND (any) | `GND` |
| D0, D1 | NC (USB) | | VIN, 3.3V, AREF | NC |

Power the Uno from the circuit: its **5V pin to the 5 V rail**, GND to GND. Plugging in USB for the CSV is
fine while the adapter is on. Don't run the whole circuit from the laptop's USB.

### U26, U27: 74HC165 (inputs)

| Pin | 1 SH/LD | 2 CLK | 15 CLK INH | 10 SER | 9 QH | 11 A | 12 B | 13 C | 14 D | 3 E | 4 F | 5 G | 6 H | 7 /QH | 16 / 8 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| U26 | SHLD | SCLK | GND | U27 pin 9 | Uno D12 | LEC0 | LEC1 | LEC2 | LEC3 | LEC4 | LEC5 | LEC6 | REVIEW | NC | VCC / GND |
| U27 | SHLD | SCLK | GND | GND | U26 pin 10 | DB0 | DB1 | DB2 | DB3 | S8 | S9 | GND | GND | NC | VCC / GND |

### U28, U29: 74HC595 (outputs)

| Pin | 14 SER | 11 SRCLK | 12 RCLK | 13 /OE | 10 /SRCLR | 15 QA | 1 QB | 2 QC | 3 QD | 4 QE | 5 QF | 6 QG | 7 QH | 9 QH' | 16 / 8 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| U28 | Uno D11 | SCLK | RCLK | SR_OE_N | VCC | F0 | F1 | F2 | F3 | F4 | F5 | F6 | F7 | U29 pin 14 | VCC / GND |
| U29 | U28 pin 9 | SCLK | RCLK | SR_OE_N | VCC | F8 | F9 | F10 | AD0 | NC | NC | NC | NC | NC | VCC / GND |

### What else changes

| Change | Why |
|---|---|
| U4, U5, U8 and the ZIF socket removed | The Uno replaces them |
| `F0-F10` now come from U28/U29 (they still go to U6/U7 D inputs as before) | |
| `AD0` now comes from U29 QD. Keep its 10 kΩ pull-up. Remove the 10 kΩ pull-downs on `AD1-AD7` | `AD1-AD7` were only U8's unused data pins |
| `WR_ACT` (U9 pin 13) no longer goes anywhere outside U9 | It was only U8's /OE. U9 still makes `WE_N` |
| Lecture DIP: unchanged, `LEC0-LEC6` go to U26 instead of U8 (keep the 10 kΩ pull-downs) | |
| **10 kΩ pull-up to VCC on each of `S0-S9`, `DB0-DB3`, `WE_N`** (15 resistors) | A 74LS "1" can be as low as 2.7 V; the Uno needs 3.0 V and the 74HC165 3.5 V. The pull-up lifts a 74LS high to about 5 V and costs nothing when the output is low (0.5 mA) |
| 100 nF across VCC–GND at U26, U27, U28, U29 | Like every other chip |

### Using it

- **Power on:** the 595 outputs stay off (10 kΩ on `SR_OE_N`) until the Uno is ready, under 0.1 s. Press
  CLR once before the first student. The very first power-up of a new Uno formats its EEPROM (3 s).
- **Export:** connect USB, open the Serial Monitor at 115200 baud, type `CSV`. Opening the port restarts
  the Uno (about 1 s, attendance is kept): don't type on the keypad during that second.
- **Commands:** `CSV` (one row per lecture with anyone present), `CLEAR nn` (one lecture), `CLEAR ALL`.
- **Lecture DIP:** units switches must make 0–9 (lectures 00–79). A units value above 9 is ignored.
- **Class size:** up to about 60 students (the state machine has 255 PIN states, about 4 per student);
  roll numbers can be anything from 00 to 99.


## Drawing it in Proteus (net-label method)

1. Place each IC (Pick Devices, P).
2. Give each pin a short wire and name it with the **Wire Label** tool (LBL), using the net in the tables.
   Wires with the same label are connected.
3. `VCC` / `GND`: POWER and GROUND terminals. 74LS parts have hidden power pins.
4. Build and test **one module at a time**, in order.

| Real part | In Proteus use | Notes |
|---|---|---|
| AT28C256 (U4, U5) | **27256 / 27C256** EPROM | Image File = `fsm_lo.bin` (U4), `fsm_hi.bin` (U5) |
| AT28C256 (U8) | **62256** SRAM (32K×8) | Writable in simulation. Its starting contents may not be all zero. |
| 7-segment, common anode | **7SEG-COM-ANODE** | Common pin to VCC |
| Buttons / DIP / MODE | **BUTTON** / **DIPSW_8** / **SW-DPDT** | |

Memory chips are listed **by pin name**, because the 27256, 62256 and AT28C256 use different pin numbers
for some signals. The AT28C256 pin numbers for the real build are in brackets.

---

## Signal glossary

| Net | Meaning |
|---|---|
| `K0`…`K9` | Digit keys, active low |
| `KEYNODE` | Diode-OR of all digit keys, RC-filtered |
| `KEYS` / `KEYS_N` | Debounced "digit key held" and its inverse |
| `KA0_N`…`KA3_N` | 74LS147 output (active-low BCD) |
| `DB0`…`DB3` | Typed digit in BCD |
| `F0`…`F10` | ROM output = next state |
| `S0`…`S10` | Current state. `S0-S7` = roll (BCD) when `S9` = 1 |
| `S8_N` | Low while typing the PIN, in DEAD, or in ACCEPT/REVIEW. Blanks the echo display. |
| `S9` | Roll display on (roll typed, ACCEPT, or REVIEW) |
| `S10` | ACCEPT in entry mode (allowed to mark) |
| `FSM_CLK` | Register clock: key release (entry) or scan pulse (review) |
| `AD0`…`AD7` | Attendance chip data. `AD0` = 1 means present |
| `LEC0`…`LEC6` | Lecture number, BCD 01–79 (`LEC0-3` units, `LEC4-6` tens) |
| `ENTER`, `ENTER_N`, `ENT_G`, `ENT_G_N` | ENTER button and "ENTER accepted" |
| `OKQ`, `SAMEQ`, `DONE` (+ `_N`) | Result flip-flops |
| `GREEN_N`, `YEL_N`, `RED_N` | Results, active low: marked / already marked / wrong |
| `WR_ACT`, `WR_ACT_N`, `WE_N` | Write window and write pulse |
| `CLR`, `CLR_N`, `CLR_RC` | Clear (button + power-on reset) |
| `UNLOCK_N`, `COUNT_RST`, `CNTRST_RC` | Teacher buttons |
| `WQA`, `WQB`, `WRESET`, `OKD_N`, `LOCK_SET_N`, `LOCKED`, `LOCKED_N` | Lockout |
| `REVIEW`, `REVIEW_N` | Mode switch (high = review) |
| `SCAN_OSC`, `ADV`, `SGN`, `FX` | Review scanning |
| `CNT_U0-3`, `CNT_T0-3` | Present count |
| `BUZZ` | Buzzer drive |

---

## Module 1: Keypad and debounce

| Ref | Part | Connections |
|---|---|---|
| S0…S9 | BUTTON | `K0`…`K9` to GND |
| R1…R10 | 10 kΩ | `K0`…`K9` to VCC |
| D1…D10 | 1N4148 | Anode to `KEYNODE`, cathode to `K0`…`K9` |
| R11 | 47 kΩ | `KEYNODE` to VCC |
| C1 | 220 nF | `KEYNODE` to GND |
| C2 | 10 nF | U2 pin 5 to GND |

### U1: 74LS147

| Pin | 11 | 12 | 13 | 1 | 2 | 3 | 4 | 5 | 10 | 9 | 7 | 6 | 14 | 15 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Name | I1 | I2 | I3 | I4 | I5 | I6 | I7 | I8 | I9 | /A0 | /A1 | /A2 | /A3 | NC |
| Net | K1 | K2 | K3 | K4 | K5 | K6 | K7 | K8 | K9 | KA0_N | KA1_N | KA2_N | KA3_N | NC |

Key 0 is not wired to the encoder. With no input active the encoder outputs 0, and the diodes still detect the press.

### U2: NE555 (Schmitt debouncer)

| Pin | 1 GND | 2 TRIG | 3 OUT | 4 RESET | 5 CV | 6 THR | 7 DIS | 8 VCC |
|---|---|---|---|---|---|---|---|---|
| Net | GND | KEYNODE | **KEYS** | **VCC** | C2 | KEYNODE | NC | VCC |

### U3: 74LS175 (key buffer)

| Pin | Name | Net |
|---|---|---|
| 1 | /CLR | CLR_N |
| 9 | CLK | KEYS |
| 4 / 5 / 12 / 13 | D0 / D1 / D2 / D3 | KA0_N / KA1_N / KA2_N / KA3_N |
| 3 / 6 / 11 / 14 | /Q0 / /Q1 / /Q2 / /Q3 | DB0 / DB1 / DB2 / DB3 |
| 2, 7, 10, 15 | Q0–Q3 | NC |

---

## Module 2: ROM state machine

### U4: FSM_LO and U5: FSM_HI (AT28C256)

| Pin name [AT28C256 pin] | U4 net | U5 net |
|---|---|---|
| A0 [10] / A1 [9] / A2 [8] / A3 [7] | DB0 / DB1 / DB2 / DB3 | same |
| A4 [6] / A5 [5] / A6 [4] / A7 [3] | S0 / S1 / S2 / S3 | same |
| A8 [25] / A9 [24] / A10 [21] / A11 [23] | S4 / S5 / S6 / S7 | same |
| A12 [2] / A13 [26] | S8 / S9 | same |
| A14 [1] | REVIEW | same |
| /CE [20], /OE [22] | GND | GND |
| /WE [27] (27256: VPP) | VCC | VCC |
| D0…D7 [11, 12, 13, 15, 16, 17, 18, 19] | F0 … F7 | D0 = F8, D1 = F9, D2 = F10, D3–D7 NC |
| Image File (Proteus) | `fsm_lo.bin` | `fsm_hi.bin` |

### U6: 74LS273 (state bits 0–7)

| Pin | Name | Net | | Pin | Name | Net |
|---|---|---|---|---|---|---|
| 1 | /CLR | CLR_N | | 11 | CLK | FSM_CLK |
| 3 | D0 | F0 | | 2 | Q0 | S0 |
| 4 | D1 | F1 | | 5 | Q1 | S1 |
| 7 | D2 | F2 | | 6 | Q2 | S2 |
| 8 | D3 | F3 | | 9 | Q3 | S3 |
| 13 | D4 | F4 | | 12 | Q4 | S4 |
| 14 | D5 | F5 | | 15 | Q5 | S5 |
| 17 | D6 | F6 | | 16 | Q6 | S6 |
| 18 | D7 | F7 | | 19 | Q7 | S7 |

### U7: 74LS175 (state bits 8–10)

| Pin | Name | Net |
|---|---|---|
| 1 | /CLR | CLR_N |
| 9 | CLK | FSM_CLK |
| 4 / 5 / 12 / 13 | D0 / D1 / D2 / D3 | F8 / F9 / F10 / GND |
| 2 / 3 | Q0 / /Q0 | S8 / S8_N |
| 7 | Q1 | S9 |
| 10 | Q2 | S10 |
| 6, 11, 14, 15 | | NC |

`S10` is not fed back to the ROM. It only marks an entry-mode ACCEPT. Review states show a roll
(`S9` = 1) but have `S10` = 0, so pressing ENTER after review can never mark anyone.

---

## Module 3: Attendance memory (semester grid)

### U8: ATTEND (AT28C256 in a 28-pin ZIF socket, 62256 in Proteus)

| Pin name [AT28C256 pin] | Net |
|---|---|
| A0…A3 [10, 9, 8, 7] | S0…S3 (roll units) |
| A4…A7 [6, 5, 4, 3] | S4…S7 (roll tens) |
| A8, A9, A10, A11 [25, 24, 21, 23] | LEC0, LEC1, LEC2, LEC3 (lecture units) |
| A12, A13, A14 [2, 26, 1] | LEC4, LEC5, LEC6 (lecture tens, 0–7) |
| /CE [20] | GND |
| /OE [22] | WR_ACT |
| /WE [27] | WE_N |
| D0 [11] | AD0, and 10 kΩ **pull-up** to VCC |
| D1…D7 [12, 13, 15–19] | each 10 kΩ **pull-down** to GND (no other connection) |

When writing, `/OE` goes high and the chip's outputs switch off. The resistors then hold the data lines at
`0000 0001`, which is the byte that gets written. No bus driver chip is needed.

### Lecture DIP (DIPSW_8, 7 switches used)

Switch n is between **VCC** and `LECn`, and each `LECn` has a 10 kΩ pull-down to GND. **ON = 1.**
They connect only to U8's address pins, which draw almost no current, so 10 kΩ pull-downs are fine.

| Switch | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 |
|---|---|---|---|---|---|---|---|---|
| Net | LEC0 | LEC1 | LEC2 | LEC3 | LEC4 | LEC5 | LEC6 | unused |
| Weight | units 1 | units 2 | units 4 | units 8 | tens 1 | tens 2 | tens 4 | |

Example: lecture **23** = tens 2, units 3 → switches 1, 2 and 6 ON. Lectures 01–79.

### U9: 74LS123 (write timing)

| Pin | Name | Net |
|---|---|---|
| 1 | /1A | GREEN_N |
| 2 | 1B | VCC |
| 3 | /1CLR | CLR_N |
| 13 | 1Q | WR_ACT |
| 4 | /1Q | WR_ACT_N |
| 14 / 15 | 1Cext / 1Rext | 1 nF between 14–15, 10 kΩ from 15 to VCC (≈ 4.5 µs window) |
| 9 | /2A | WR_ACT_N |
| 10 | 2B | VCC |
| 11 | /2CLR | CLR_N |
| 12 | /2Q | WE_N |
| 5 | 2Q | NC |
| 6 / 7 | 2Cext / 2Rext | 220 pF between 6–7, 10 kΩ from 7 to VCC (≈ 1 µs write pulse) |

---

## Module 4: Control logic

### U10: 74LS74 (OKQ, SAMEQ)

| Pin | 1 /1CLR | 2 1D | 3 1CLK | 4 /1PRE | 5 1Q | 6 /1Q | 13 /2CLR | 12 2D | 11 2CLK | 10 /2PRE | 9 2Q | 8 /2Q |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Net | **VCC** | S10 | ENT_G | VCC | OKQ | OKQ_N | **VCC** | AD0 | ENT_G | VCC | SAMEQ | SAMEQ_N |

CLR clears only `DONE` (U11). If CLR also cleared `OKQ`/`SAMEQ`, whichever flip-flop cleared first could
make a short glitch on `GREEN_N`, which counts a student again. Every ENTER loads OKQ and SAMEQ
before DONE is set, so they never need clearing.

### U11: 74LS74 (DONE, LOCK)

| Pin | 1 /1CLR | 2 1D | 3 1CLK | 4 /1PRE | 5 1Q | 6 /1Q | 13 /2CLR | 12 2D | 11 2CLK | 10 /2PRE | 9 2Q | 8 /2Q |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Net | CLR_N | VCC | ENT_G_N | VCC | DONE | DONE_N | UNLOCK_N | GND | GND | LOCK_SET_N | LOCKED | LOCKED_N |

The result is captured when ENTER is pressed. `DONE` is set on release and blocks ENTER until CLR, so
ENTER bounce can't cause a double count or a double write.

### U12: 74LS10

| Gate | Inputs (pins) | Output (pin) |
|---|---|---|
| 1 | DONE (1), OKQ (2), SAMEQ_N (13) | GREEN_N (12): marked present |
| 2 | DONE (3), OKQ (4), SAMEQ (5) | YEL_N (6): already marked this lecture |
| 3 | DONE (9), OKQ_N (10), VCC (11) | RED_N (8): wrong roll or PIN |

### U13: 74LS00 (lockout, buzzer)

| Gate | Inputs (pins) | Output (pin) | Function |
|---|---|---|---|
| 1 | DONE (1), OKQ (2) | OKD_N (3) | Correct entry |
| 2 | OKD_N (4), UNLOCK_N (5) | WRESET (6) | Clear wrong-attempt count |
| 3 | WQA (9), WQB (10) | LOCK_SET_N (8) | Lock at 3 wrong attempts |
| 4 | KEYS_N (12), RED_N (13) | BUZZ (11) | Click per key, alarm on wrong entry |

### U14: 74LS00 (state-machine clock)

| Gate | Inputs (pins) | Output (pin) | Function |
|---|---|---|---|
| 1 | SCAN_OSC (1), ADV (2) | SGN (3) | Gated scan pulses (inverted) |
| 2 | KEYS_N (4), SGN (5) | FX (6) | |
| 3 | FX (9), FX (10) | FSM_CLK (8) | = KEYS_N AND SGN: rises on key release, or on a scan pulse in review |
| 4 | GND (12), GND (13) | NC (11) | spare |

### U15: 74LS20

| Gate | Inputs (pins) | Output (pin) | Function |
|---|---|---|---|
| 1 | ENTER (1), REVIEW_N (2), DONE_N (4), LOCKED_N (5) | ENT_G_N (6) | ENTER allowed |
| 2 | AD0 (9), S9 (10), VCC (12), VCC (13) | ADV (8) | Review: keep scanning unless showing a present roll |

### U16: 74LS14

| Gate | In (pin) → Out (pin) |
|---|---|
| 1 | KEYS (1) → KEYS_N (2) |
| 2 | ENTER_N (3) → ENTER (4) |
| 3 | ENT_G_N (5) → ENT_G (6) |
| 4 | CNTRST_RC (9) → COUNT_RST (8) |
| 5 | CLR_RC (11) → CLR (10) |
| 6 | CLR (13) → CLR_N (12) |

### Buttons, switches, LEDs, buzzer

| Ref | Part | Connections |
|---|---|---|
| S10 CLR | BUTTON | `CLR_RC` to GND. 10 kΩ `CLR_RC`→VCC, **2.2 µF** `CLR_RC`→GND (power-on clear) |
| S11 ENTER | BUTTON | `ENTER_N` to GND. 10 kΩ `ENTER_N`→VCC |
| S12 UNLOCK (teacher) | BUTTON | `UNLOCK_N` to GND. 10 kΩ →VCC, 10 µF →GND |
| S13 COUNT RESET (teacher) | BUTTON | `CNTRST_RC` to GND. 10 kΩ →VCC, 10 µF →GND |
| SW1 MODE | SW-DPDT | Pole 1 common = `REVIEW`: GND (entry) / VCC (review). Pole 2 common = `REVIEW_N`: VCC (entry) / GND (review) |
| LED1 green, LED2 yellow, LED3 red, LED4 red (LOCKED) | LED | Anode through **1 kΩ** to VCC. Cathodes to `GREEN_N`, `YEL_N`, `RED_N`, `LOCKED_N` |
| Q1 | BC547 | Base through 1 kΩ to `BUZZ`, emitter GND, collector to buzzer (−). Buzzer (+) to VCC |

---

## Module 5: Displays and counters

### 74LS47 template

| Pin | 7 / 1 / 2 / 6 | 3 /LT | 5 /RBI | 4 /BI | 13 / 12 / 11 / 10 / 9 / 15 / 14 |
|---|---|---|---|---|---|
| Net | BCD bit 0 / 1 / 2 / 3 | VCC | VCC | *see table* | a / b / c / d / e / f / g → 330 Ω → segment A–G |

| Ref | BCD input | /BI (pin 4) | Display | Shows |
|---|---|---|---|---|
| U17 | DB0–DB3 | S8_N | DS1 | Echo of each roll digit typed. Blank during the PIN and after a wrong roll digit. |
| U18 | S4–S7 | S9 | DS2 | Roll tens (after ACCEPT, and in review) |
| U19 | S0–S3 | S9 | DS3 | Roll units |
| U22 | CNT_T0–CNT_T3 | VCC | DS4 | Present count, tens |
| U23 | CNT_U0–CNT_U3 | VCC | DS5 | Present count, units |

### U20 (units), U21 (tens): 74LS90 present count

| Pin | 14 CKA | 1 CKB | 2, 3 R0 | 6, 7 R9 | 12 QA | 9 QB | 8 QC | 11 QD |
|---|---|---|---|---|---|---|---|---|
| U20 | GREEN_N | own pin 12 | COUNT_RST | GND | CNT_U0 | CNT_U1 | CNT_U2 | CNT_U3 |
| U21 | CNT_U3 | own pin 12 | COUNT_RST | GND | CNT_T0 | CNT_T1 | CNT_T2 | CNT_T3 |

### U24: 74LS90 wrong-attempt counter

| Pin | 14 CKA | 1 CKB | 2, 3 R0 | 6, 7 R9 | 12 QA | 9 QB | 8, 11 |
|---|---|---|---|---|---|---|---|
| Net | RED_N | own pin 12 | WRESET | GND | WQA | WQB | NC |

### U25: NE555 review scan oscillator (~20 Hz)

| Pin | 1 | 2, 6 | 3 | 4 | 5 | 7 | 8 |
|---|---|---|---|---|---|---|---|
| Net | GND | node T (0.47 µF to GND) | SCAN_OSC | REVIEW | 10 nF to GND | 10 kΩ to VCC, 68 kΩ to node T | VCC |

---

## Module 6: Power (real build)

| Ref | Part | Connections |
|---|---|---|
| U26 | 7805 + heatsink | 9–12 V adapter in, VCC out |
| — | 470 µF + 100 µF | Input / output to GND |
| — | 100 nF ×25 | One across VCC–GND at every IC |

---

## Test order in Proteus

1. **Modules 1 + 2:** type a roll from `roster.csv` and DS1 echoes both digits. Type the PIN (DS1 stays blank).
   After the 4th PIN digit, DS2/DS3 show the roll number. With a wrong PIN, the roll is never shown.
2. **Modules 3 + 4:** set the lecture DIP to 01 and press ENTER: green. CLR, then the same roll and PIN again: yellow.
   A wrong PIN: red. Watch `WR_ACT` and `WE_N` on a digital graph.
3. **Module 5:** the count goes up only on green. Three reds in a row light LOCKED (UNLOCK clears it).
   MODE → review stops on each roll marked present. Press any digit key to move on.

`make_roms.py` checks the ROM contents in software (every roll+PIN accepted, wrong PINs rejected,
unknown rolls never shown, review order correct, review states can't mark).

`sim/run_tests.py` simulates the whole circuit at logic level from the netlist **Proteus itself generates**
(`sim/design_stage2.sdf`, copied from `%TEMP%\LISA*.SDF` when the simulation starts), so it checks the
wiring as drawn. `--add-stage3 --key-next` adds Stage 3 exactly as written above. `sim/stress.py` runs a
random 60-entry session (random key timing, wrong PINs, double ENTER, lockouts).
