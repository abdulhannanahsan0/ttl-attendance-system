// PC test: the Uno's next_state() must equal fsm_lo.bin/fsm_hi.bin at all 32,768 ROM addresses,
// and every (lecture 00-79, roll 00-99) must get its own attendance bit inside 1,000 bytes.
//   gcc -O2 test_uno_core.c -o /tmp/t && /tmp/t ../fsm_lo.bin ../fsm_hi.bin
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../uno_memory/memcore.h"

int main(int argc, char **argv) {
  if (argc < 3) { fprintf(stderr, "usage: %s fsm_lo.bin fsm_hi.bin\n", argv[0]); return 2; }
  static uint8_t lo[32768], hi[32768];
  FILE *f = fopen(argv[1], "rb"); if (!f || fread(lo, 1, 32768, f) != 32768) return 2; fclose(f);
  f = fopen(argv[2], "rb"); if (!f || fread(hi, 1, 32768, f) != 32768) return 2; fclose(f);
  long bad = 0;
  for (uint32_t a = 0; a < 32768; a++) {
    uint16_t want = lo[a] | (hi[a] & 7) << 8;
    uint16_t got = next_state(a >> 14, a >> 4 & 0x3FF, a & 0xF);
    if (got != want) { if (bad < 10) printf("addr %04X: rom %03X uno %03X\n", a, want, got); bad++; }
  }
  printf("ROM table: %ld of 32768 addresses differ\n", bad);

  static uint8_t used[ATT_BYTES * 8];
  long dup = 0, out = 0, valid = 0, invalid_ok = 0;
  for (int lec = 0; lec < 128; lec++)
    for (int roll = 0; roll < 256; roll++) {
      int16_t b = att_bit(lec, roll);
      int lecok = (lec & 0xF) <= 9, rollok = (roll & 0xF) <= 9 && (roll >> 4) <= 9;
      if (!(lecok && rollok)) { invalid_ok += (b == -1); continue; }
      valid++;
      if (b < 0 || b >= ATT_BYTES * 8) { out++; continue; }
      if (used[b]++) dup++;
    }
  printf("Attendance: %ld valid (lecture, roll) pairs, %ld duplicates, %ld out of range, "
         "%ld/%ld invalid pairs rejected\n", valid, dup, out, invalid_ok, 128L * 256 - valid);
  int ok = bad == 0 && dup == 0 && out == 0 && valid == 8000 && invalid_ok == 128L * 256 - valid;
  printf(ok ? "PASS\n" : "FAIL\n");
  return ok ? 0 : 1;
}
