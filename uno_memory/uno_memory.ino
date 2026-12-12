// Arduino Uno (ATmega328P-PU) as the memory of the DLD attendance system.
// It replaces U4 + U5 (state-machine ROMs) and U8 (attendance chip). All other logic is unchanged.
//
//   ROM part : reads DB0-DB3, S0-S9, REVIEW and outputs the next state F0-F10, same as fsm_lo/hi.bin
//   U8 part  : outputs AD0 = 1 if (lecture DIP, roll S0-S7) is marked present; on each WE_N pulse
//              it marks that student. Kept in the Uno's EEPROM, so it survives power-off.
//   USB      : 115200 baud. Type CSV, CLEAR nn, CLEAR ALL or HELP in the Serial Monitor.
//
// Wiring (see NETLIST.md, "Arduino Uno memory"):
//   D2  <- WE_N                    D3-D7 <- S0-S4     D8-D10 <- S5-S7
//   D11 -> 74HC595 #1 SER (pin 14)  D12 <- 74HC165 #1 QH (pin 9)
//   D13 -> clock: 595 SRCLK (pin 11, both) and 165 CLK (pin 2, both)
//   A0  -> 595 RCLK (pin 12, both)  A1 -> 165 SH/LD (pin 1, both)
//   A2  -> 595 /OE (pin 13, both), with a 10 kOhm pull-up to 5 V (outputs off until the Uno is ready)
//   74HC165 #1: A-G = LEC0-LEC6, H = REVIEW, SER (pin 10) <- 165 #2 QH (pin 9)
//   74HC165 #2: A-D = DB0-DB3, E = S8, F = S9, G, H, SER = GND
//   74HC595 #1: QA-QH = F0-F7, QH' (pin 9) -> 595 #2 SER
//   74HC595 #2: QA = F8, QB = F9, QC = F10, QD = AD0
//
// Roster: run "python3 make_roms.py myclass.private.csv" (writes the gitignored roster_table.private.h), then upload again.

#include <EEPROM.h>
#include <avr/pgmspace.h>
#include "memcore.h"

// Port bits used by the fast shift routines
#define SER_HI   (PORTB |= _BV(3))   // D11
#define SER_LO   (PORTB &= ~_BV(3))
#define QH_IN    (PINB & _BV(4))     // D12
#define CLK_HI   (PORTB |= _BV(5))   // D13
#define CLK_LO   (PORTB &= ~_BV(5))
#define RCLK_HI  (PORTC |= _BV(0))   // A0
#define RCLK_LO  (PORTC &= ~_BV(0))
#define LOAD_HI  (PORTC |= _BV(1))   // A1
#define LOAD_LO  (PORTC &= ~_BV(1))
#define OE_PIN   A2

volatile bool writePending = false;
uint16_t lastOut = 0xFFFF;

struct Inputs { uint16_t state10; uint8_t digit, review, lec, roll; };

void onWrite() { writePending = true; }   // WE_N falling edge (1 us pulse; the flag is latched in hardware)

Inputs readInputs() {
  Inputs in;
  // S0-S4 on PD3-PD7, S5-S7 on PB0-PB2
  uint8_t s07 = (PIND >> 3) | (PINB & 0x07) << 5;
  // 74HC165 chain: load, then 16 bits, first bit = 165 #1 H
  LOAD_LO; delayMicroseconds(1); LOAD_HI;
  uint16_t w = 0;
  for (uint8_t i = 0; i < 16; i++) {
    w = w << 1 | (QH_IN ? 1 : 0);
    CLK_HI; CLK_LO;
  }
  in.review = w >> 15 & 1;
  in.lec = w >> 8 & 0x7F;
  in.digit = w & 0x0F;
  in.state10 = s07 | (uint16_t)(w >> 4 & 0x03) << 8;
  in.roll = s07;
  return in;
}

bool present(uint8_t lec, uint8_t roll) {
  int16_t b = att_bit(lec, roll);
  return b >= 0 && (EEPROM.read(b >> 3) >> (b & 7) & 1);
}

void writeOutputs(uint16_t out) {
  if (out == lastOut) return;
  for (int8_t i = 15; i >= 0; i--) {         // bit 15 first: it ends up on 595 #2 QH
    if (out >> i & 1) SER_HI; else SER_LO;
    CLK_HI; CLK_LO;
  }
  RCLK_HI; RCLK_LO;
  lastOut = out;
}

// One pass: inputs -> outputs. Takes about 0.1 ms; called continuously.
void service() {
  Inputs in = readInputs();
  if (writePending) {
    writePending = false;
    int16_t b = att_bit(in.lec, in.roll);
    if (b >= 0) EEPROM.update(b >> 3, EEPROM.read(b >> 3) | 1 << (b & 7));
  }
  uint16_t out = next_state(in.review, in.state10, in.digit) | (present(in.lec, in.roll) ? 1 << 11 : 0);
  writeOutputs(out);
}

void formatIfNew() {
  bool ok = true;
  for (uint8_t i = 0; i < 4; i++) ok &= EEPROM.read(MAGIC_ADDR + i) == MAGIC[i];
  if (ok) return;
  for (uint16_t i = 0; i < ATT_BYTES; i++) EEPROM.update(i, 0);   // a new chip reads 0xFF: all present
  for (uint8_t i = 0; i < 4; i++) EEPROM.update(MAGIC_ADDR + i, MAGIC[i]);
}

void clearLecture(int lec) {             // lec 0-79, or -1 for all
  for (uint8_t l = 0; l < 80; l++) {
    if (lec >= 0 && l != lec) continue;
    for (uint8_t r = 0; r < 100; r++) {
      int16_t b = (int16_t)l * 100 + r;
      uint8_t v = EEPROM.read(b >> 3);
      if (v & 1 << (b & 7)) EEPROM.update(b >> 3, v & ~(1 << (b & 7)));
    }
    service();
  }
}

void printCSV() {
  // Header: lecture, then each enrolled roll, then the count. Only lectures with someone present.
  Serial.print(F("lecture"));
  for (uint8_t i = 0; i < N_ROLLS; i++) {
    uint8_t r = pgm_read_byte(&ROLLS[i]);
    Serial.print(','); if (r < 10) Serial.print('0'); Serial.print(r);
  }
  Serial.println(F(",present"));
  for (uint8_t l = 0; l < 80; l++) {
    uint8_t n = 0;
    for (uint8_t i = 0; i < N_ROLLS; i++) {
      int16_t b = (int16_t)l * 100 + pgm_read_byte(&ROLLS[i]);
      n += EEPROM.read(b >> 3) >> (b & 7) & 1;
    }
    if (!n) continue;
    if (l < 10) Serial.print('0');
    Serial.print(l);
    for (uint8_t i = 0; i < N_ROLLS; i++) {
      int16_t b = (int16_t)l * 100 + pgm_read_byte(&ROLLS[i]);
      Serial.print(EEPROM.read(b >> 3) >> (b & 7) & 1 ? F(",1") : F(",0"));
    }
    Serial.print(','); Serial.println(n);
    service();                           // keep answering the circuit between lines
  }
  Serial.println(F("END"));
}

void command(String s) {
  s.trim(); s.toUpperCase();
  if (s == "CSV") printCSV();
  else if (s == "CLEAR ALL") { clearLecture(-1); Serial.println(F("All attendance cleared.")); }
  else if (s.startsWith("CLEAR ") && s.length() <= 8 && isDigit(s[6])) {
    int l = s.substring(6).toInt();
    if (l >= 0 && l < 80) { clearLecture(l); Serial.print(F("Lecture cleared: ")); Serial.println(l); }
    else Serial.println(F("Lecture must be 00-79."));
  }
  else Serial.println(F("Commands: CSV | CLEAR nn (one lecture) | CLEAR ALL | HELP"));
}

void setup() {
  pinMode(OE_PIN, OUTPUT); digitalWrite(OE_PIN, HIGH);        // 595 outputs off while starting
  for (uint8_t p = 3; p <= 10; p++) pinMode(p, INPUT);        // S0-S7
  pinMode(2, INPUT);                                          // WE_N
  pinMode(11, OUTPUT); pinMode(13, OUTPUT); pinMode(12, INPUT);
  pinMode(A0, OUTPUT); pinMode(A1, OUTPUT);
  digitalWrite(13, LOW); digitalWrite(A0, LOW); digitalWrite(A1, HIGH);
  Serial.begin(115200);
  formatIfNew();
  attachInterrupt(digitalPinToInterrupt(2), onWrite, FALLING);
  service();                                                  // valid data in the 595s first
  digitalWrite(OE_PIN, LOW);                                  // then drive the circuit
  Serial.println(F("DLD attendance memory ready. Commands: CSV | CLEAR nn | CLEAR ALL | HELP"));
}

String line;
void loop() {
  service();
  while (Serial.available()) {
    char ch = Serial.read();
    if (ch == '\n' || ch == '\r') { if (line.length()) command(line); line = ""; }
    else if (line.length() < 20) line += ch;
  }
}
