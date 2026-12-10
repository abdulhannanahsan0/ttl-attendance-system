// Minimal Arduino API for compiling uno_memory.ino on a PC, with a 74HC165/74HC595 model on the pins.
#pragma once
#include <stdint.h>
#include <string>
#include <cstdio>
#include <cctype>
#include <cstdlib>
#define _BV(b) (1 << (b))
#define INPUT 0
#define OUTPUT 1
#define LOW 0
#define HIGH 1
#define FALLING 2
#define A0 14
#define A1 15
#define A2 16
void hw_changed();                       // chip model reacts to pin changes
struct Reg {
  uint8_t v = 0;
  Reg &operator|=(int m) { v |= m; hw_changed(); return *this; }
  Reg &operator&=(int m) { v &= m; hw_changed(); return *this; }
  operator uint8_t() const { return v; }
};
extern Reg PORTB, PORTC;
uint8_t pinb_now(); uint8_t pind_now();
#define PINB (pinb_now())
#define PIND (pind_now())
inline void delayMicroseconds(int) {}
inline void pinMode(int, int) {}
inline void digitalWrite(int pin, int v) {
  Reg *r = pin >= 14 ? &PORTC : &PORTB; int bit = pin >= 14 ? pin - 14 : pin - 8;
  if (pin < 8) return;
  if (v) *r |= 1 << bit; else *r &= ~(1 << bit);
}
inline int digitalPinToInterrupt(int p) { return p == 2 ? 0 : -1; }
extern void (*isr0)();
inline void attachInterrupt(int, void (*f)(), int) { isr0 = f; }
inline bool isDigit(char c) { return isdigit((unsigned char)c); }
struct __FlashStringHelper;
#define F(s) (reinterpret_cast<const __FlashStringHelper *>(s))
class String {
 public:
  std::string s;
  String(const char *c = "") : s(c) {}
  String(const std::string &x) : s(x) {}
  void trim() { size_t a = s.find_first_not_of(" \t"), b = s.find_last_not_of(" \t");
                s = a == std::string::npos ? "" : s.substr(a, b - a + 1); }
  void toUpperCase() { for (auto &c : s) c = toupper(c); }
  bool startsWith(const char *p) const { return s.rfind(p, 0) == 0; }
  unsigned length() const { return s.size(); }
  String substring(unsigned a) const { return String(s.substr(a)); }
  long toInt() const { return atol(s.c_str()); }
  char operator[](unsigned i) const { return i < s.size() ? s[i] : 0; }
  String &operator+=(char c) { s += c; return *this; }
  bool operator==(const char *o) const { return s == o; }
};
struct MockSerial {
  std::string in, out;
  void begin(long) {}
  int available() { return in.size(); }
  int read() { int c = in[0]; in.erase(0, 1); return c; }
  void print(const __FlashStringHelper *f) { out += reinterpret_cast<const char *>(f); }
  void print(char c) { out += c; }
  void print(int n) { out += std::to_string(n); }
  void print(unsigned n) { out += std::to_string(n); }
  void println(const __FlashStringHelper *f) { print(f); out += "\n"; }
  void println(int n) { print(n); out += "\n"; }
  void println(unsigned n) { print(n); out += "\n"; }
  void println(long n) { out += std::to_string(n) + "\n"; }
};
extern MockSerial Serial;
