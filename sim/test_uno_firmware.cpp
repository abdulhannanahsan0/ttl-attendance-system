// PC test of uno_memory.ino itself, with the 2 x 74HC165 and 2 x 74HC595 modelled on its pins.
// Checks the wiring order of every shifted bit, the EEPROM attendance, and the USB commands.
//   g++ -std=c++17 -Imock_arduino -I../uno_memory test_uno_firmware.cpp -o /tmp/f && /tmp/f
#include "Arduino.h"
#include "EEPROM.h"
#include "../uno_memory/uno_memory.ino"
#include <random>
#include <vector>

MockEEPROM EEPROM;
MockSerial Serial;
Reg PORTB, PORTC;
void (*isr0)() = nullptr;

// ---- circuit side ----
uint16_t S = 0;          // S0-S9
uint8_t DB = 0, REV = 0, LEC = 0;
uint8_t r1 = 0, r2 = 0;  // 165 #1, #2 shift registers, bit0 = A ... bit7 = H
uint16_t sreg = 0, latch = 0;  // 595 chain: bit0 = #1 QA ... bit15 = #2 QH
uint8_t lastB = 0, lastC = 0;

uint8_t par1() { return (LEC & 0x7F) | REV << 7; }
uint8_t par2() { return (DB & 0xF) | (S >> 8 & 3) << 4; }

void hw_changed() {
  uint8_t b = PORTB.v, c = PORTC.v;
  bool clk_rise = (b & 0x20) && !(lastB & 0x20);
  bool rclk_rise = (c & 0x01) && !(lastC & 0x01);
  bool load = !(c & 0x02);
  if (load) { r1 = par1(); r2 = par2(); }
  if (clk_rise) {
    if (!load) { uint8_t ser1 = r2 >> 7; r2 = r2 << 1; r1 = r1 << 1 | ser1; }
    sreg = sreg << 1 | (b >> 3 & 1);
  }
  if (rclk_rise) latch = sreg;
  lastB = b; lastC = c;
}
uint8_t pinb_now() { return (S >> 5 & 0x07) | (r1 >> 7) << 4 | (PORTB.v & 0x28); }
uint8_t pind_now() { return (S & 0x1F) << 3; }

int fails = 0;
void check(const char *name, bool ok) { printf("  [%s] %s\n", ok ? "PASS" : "FAIL", name); fails += !ok; }

// Independent attendance address, written from the U8 wiring (not from memcore.h)
int bitno(int lec, int roll) {
  if ((lec & 15) > 9 || (roll & 15) > 9 || (roll >> 4) > 9) return -1;
  return ((lec >> 4) * 10 + (lec & 15)) * 100 + (roll >> 4) * 10 + (roll & 15);
}
bool eebit(int b) { return b >= 0 && (EEPROM.mem[b >> 3] >> (b & 7) & 1); }

int main() {
  // ROM tables to compare against
  std::vector<uint8_t> lo(32768), hi(32768);
  FILE *f = fopen("../fsm_lo.bin", "rb"); fread(lo.data(), 1, 32768, f); fclose(f);
  f = fopen("../fsm_hi.bin", "rb"); fread(hi.data(), 1, 32768, f); fclose(f);

  printf("Start-up\n");
  setup();
  bool fmt = true;
  for (int i = 0; i < 1000; i++) fmt &= EEPROM.mem[i] == 0;
  check("new chip (all 0xFF) is formatted to absent", fmt);
  check("595 outputs enabled (A2 low) after setup", !(PORTC.v & 0x04));
  long w0 = EEPROM.writes;
  setup();
  check("second power-up does not reformat", EEPROM.writes == w0);

  printf("Inputs -> outputs (bit order through the shift registers)\n");
  std::mt19937 rng(1);
  int bad = 0;
  for (int i = 0; i < 200000; i++) {
    S = rng() & 0x3FF; DB = rng() & 15; REV = rng() & 1; LEC = rng() & 0x7F;
    if (i % 3 == 0) { int b = rng() % 8000; EEPROM.mem[b >> 3] |= 1 << (b & 7); }
    service();
    uint32_t a = REV << 14 | S << 4 | DB;
    uint16_t want = lo[a] | (hi[a] & 7) << 8 | eebit(bitno(LEC, S & 0xFF)) << 11;
    if (latch != want) { if (bad < 5) printf("    S=%03X DB=%X REV=%d LEC=%02X: got %04X want %04X\n",
                                              S, DB, REV, LEC, latch, want); bad++; }
  }
  check("200,000 random inputs: F0-F10 and AD0 match ROM tables + EEPROM", bad == 0);
  for (int i = 0; i < 1000; i++) EEPROM.mem[i] = 0;

  printf("Marking (WE_N pulse)\n");
  S = 0x321; LEC = 0x05; REV = 0; DB = 15;   // roll 21, lecture 05
  service();
  check("before: AD0 = 0", !(latch >> 11 & 1));
  isr0(); service();
  check("after WE_N: bit set for lecture 05, roll 21", eebit(bitno(0x05, 0x21)));
  check("after WE_N: AD0 = 1", latch >> 11 & 1);
  int set = 0; for (int i = 0; i < 1000; i++) set += __builtin_popcount(EEPROM.mem[i]);
  check("exactly one bit set", set == 1);
  LEC = 0x06; service();
  check("other lecture reads absent", !(latch >> 11 & 1));
  LEC = 0x0A; isr0(); service();
  set = 0; for (int i = 0; i < 1000; i++) set += __builtin_popcount(EEPROM.mem[i]);
  check("non-BCD lecture 0A: write ignored", set == 1);
  LEC = 0x79; S = 0x360; isr0(); service();
  check("lecture 79, roll 60 (top corner) stored", eebit(bitno(0x79, 0x60)) && (latch >> 11 & 1));

  printf("USB commands\n");
  Serial.out.clear(); Serial.in = "csv\n"; loop();
  std::string o = Serial.out;
  check("CSV header lists the enrolled rolls", o.rfind("lecture,01,06,07,", 0) == 0);
  check("CSV row for lecture 05 has roll 21 present", o.find("\n05,") != std::string::npos);
  check("CSV row for lecture 79 present", o.find("\n79,") != std::string::npos);
  check("CSV ends with END", o.find("END\n") != std::string::npos);
  printf("%s", o.c_str());
  Serial.out.clear(); Serial.in = "CLEAR 05\n"; loop();
  check("CLEAR 05 clears only lecture 05", !eebit(bitno(0x05, 0x21)) && eebit(bitno(0x79, 0x60)));
  Serial.in = "CLEAR ALL\n"; loop();
  check("CLEAR ALL clears everything", !eebit(bitno(0x79, 0x60)));
  Serial.out.clear(); Serial.in = "CLEAR 85\nHELP\n"; loop();
  check("bad lecture and HELP answered", Serial.out.find("00-79") != std::string::npos &&
                                         Serial.out.find("Commands") != std::string::npos);

  printf(fails ? "\nFAIL: %d\n" : "\nAll firmware checks passed\n", fails);
  return fails != 0;
}
