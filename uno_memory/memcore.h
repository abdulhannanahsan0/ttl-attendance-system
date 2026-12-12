// Core logic of the Arduino Uno memory: it answers exactly what U4/U5 (state-machine ROMs) and
// U8 (attendance chip) answered. Plain C so the same code is tested on a PC (sim/test_uno_core.c)
// against fsm_lo.bin / fsm_hi.bin for every one of the 32,768 ROM addresses.
#pragma once
#include <stdint.h>

#ifndef PROGMEM                      // PC build: no flash attribute, plain reads
#define PROGMEM
#define pgm_read_word(p) (*(const uint16_t *)(p))
#define pgm_read_byte(p) (*(const uint8_t *)(p))
#endif

/* A real class's table (make_roms.py <name>.private.csv) is gitignored and wins
   over the sample table, which holds fake PINs. */
#ifdef __has_include
#  if __has_include("roster_table.private.h")
#    include "roster_table.private.h"
#  else
#    include "roster_table.h"
#  endif
#else
#  include "roster_table.h"
#endif

#define ST_START 0x000
#define ST_DEAD  0x1FF

static uint16_t review_code(uint8_t roll) { return 0x300 | (uint16_t)(roll / 10) << 4 | (roll % 10); }

// Next state (F0-F10) for ROM address: review = A14, state10 = S0-S9 (A4-A13), digit = DB0-DB3 (A0-A3).
static uint16_t next_state(uint8_t review, uint16_t state10, uint8_t digit) {
  state10 &= 0x3FF;
  digit &= 0xF;
  if (!review) {
    if (state10 == ST_START && digit >= 10) return ST_START;   // stray clock after CLR
    if (digit >= 10) return ST_DEAD;
    // TRANS is sorted by (state, digit): binary search
    int lo = 0, hi = N_TRANS - 1;
    uint16_t key = state10 << 4 | digit;
    while (lo <= hi) {
      int mid = (lo + hi) / 2;
      uint16_t k = pgm_read_word(&TRANS[mid][0]) << 4 | pgm_read_word(&TRANS[mid][1]);
      if (k == key) return pgm_read_word(&TRANS[mid][2]);
      if (k < key) lo = mid + 1; else hi = mid - 1;
    }
    return ST_DEAD;
  }
  // Review: step to the next enrolled roll after the one shown, wrapping; else the first roll.
  uint8_t first = pgm_read_byte(&ROLLS[0]);
  if (state10 >> 8 != 3) return review_code(first);
  uint8_t t = state10 >> 4 & 0xF, u = state10 & 0xF;
  if (t > 9 || u > 9) return review_code(first);
  uint8_t shown = t * 10 + u;
  for (uint8_t i = 0; i < N_ROLLS; i++) {
    if (pgm_read_byte(&ROLLS[i]) == shown)
      return review_code(pgm_read_byte(&ROLLS[(i + 1) % N_ROLLS]));
  }
  return review_code(first);
}

// Attendance bit number for (lecture DIP LEC0-LEC6, roll S0-S7), both BCD.
// Lectures 00-79 x rolls 00-99 = 8,000 bits = 1,000 bytes of the Uno's 1,024-byte EEPROM.
// Returns -1 for a non-BCD lecture or roll (reads as absent, writes ignored).
static int16_t att_bit(uint8_t lec7, uint8_t roll8) {
  uint8_t lu = lec7 & 0xF, lt = lec7 >> 4 & 0x7, ru = roll8 & 0xF, rt = roll8 >> 4;
  if (lu > 9 || ru > 9 || rt > 9) return -1;
  return (int16_t)(lt * 10 + lu) * 100 + rt * 10 + ru;
}

#define ATT_BYTES 1000
#define MAGIC_ADDR 1020              // 4 bytes: marks the EEPROM as formatted for this project
static const uint8_t MAGIC[4] = {'D', 'L', 'D', 1};
