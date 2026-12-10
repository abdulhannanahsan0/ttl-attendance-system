#pragma once
#include <stdint.h>
struct MockEEPROM {
  uint8_t mem[1024]; long writes = 0;
  MockEEPROM() { for (auto &b : mem) b = 0xFF; }          // a new ATmega reads 0xFF
  uint8_t read(int a) { return mem[a]; }
  void update(int a, uint8_t v) { if (mem[a] != v) { mem[a] = v; writes++; } }
};
extern MockEEPROM EEPROM;
