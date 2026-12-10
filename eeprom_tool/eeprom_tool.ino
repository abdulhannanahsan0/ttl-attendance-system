// EEPROM programmer / reader for the DLD attendance system
// Target chip: AT28C256 (32K x 8 parallel EEPROM) in a 28-pin ZIF socket.
// Board: Arduino Uno or Nano (ATmega328P). Driven from the PC by eeprom_host.py.
//
// Wiring (see README.md for the full table):
//   D2..D9  -> EEPROM I/O0..I/O7
//   D10     -> RCLK (pin 12) of both 74HC595
//   D11     -> SER  (pin 14) of 74HC595 #1   (#1 QH' pin 9 -> #2 SER pin 14)
//   D13     -> SRCLK (pin 11) of both 74HC595
//   595 #1 Q0..Q7 -> A0..A7
//   595 #2 Q0..Q6 -> A8..A14,  595 #2 Q7 -> EEPROM /OE
//   A0      -> EEPROM /WE  (plus a 10k pull-up to 5V so it stays high during reset)
//   EEPROM /CE -> GND
//
// Serial protocol (115200 baud, binary):
//   'I'                          -> "EEPROMTOOL 1\n"
//   'R' addrH addrL lenH lenL    -> len raw bytes
//   'W' addrH addrL len data...  -> writes one page (len <= 64, must not cross a 64-byte page),
//                                   replies 'K' when verified or 'E' on failure
//   'A' addrH addrL              -> holds the address lines (bit 15 = /OE level) for meter tests, replies 'K'
//   'U'                          -> disables Software Data Protection, replies 'K'

#include <SPI.h>

static const uint8_t PAGE_SIZE = 64;

static inline void latchPulse() {
  PORTB |= _BV(2);   // D10 high
  PORTB &= ~_BV(2);  // D10 low
}

// Puts an address on A0-A14. outputEnable = true pulls the EEPROM's /OE low.
static inline void setAddress(uint16_t addr, bool outputEnable) {
  uint8_t hi = (addr >> 8) & 0x7F;
  if (!outputEnable) hi |= 0x80;  // 595 #2 Q7 drives /OE (high = outputs off)
  SPI.transfer(hi);
  SPI.transfer(addr & 0xFF);
  latchPulse();
}

static inline void dataInput() {
  DDRD &= ~0xFC;  // D2..D7
  DDRB &= ~0x03;  // D8, D9
  PORTD &= ~0xFC; // no pull-ups
  PORTB &= ~0x03;
}

static inline void dataOutput() {
  DDRD |= 0xFC;
  DDRB |= 0x03;
}

static inline void putData(uint8_t b) {
  PORTD = (PORTD & 0x03) | (uint8_t)(b << 2);   // keep D0/D1 (serial) untouched
  PORTB = (PORTB & ~0x03) | (b >> 6);
}

static inline uint8_t getData() {
  return (PIND >> 2) | ((PINB & 0x03) << 6);
}

static uint8_t readByte(uint16_t addr) {
  dataInput();
  setAddress(addr, true);
  delayMicroseconds(1);  // tACC is 150 ns, this is plenty
  return getData();
}

// Loads one byte into the EEPROM's page buffer. Does not wait for the write to finish.
static void loadByte(uint16_t addr, uint8_t b) {
  setAddress(addr, false);  // /OE high before we drive the bus
  dataOutput();
  putData(b);
  PORTC &= ~_BV(0);         // /WE low
  __asm__ __volatile__("nop\n\tnop\n\tnop\n\tnop\n\t");  // >= 250 ns (min 100 ns)
  PORTC |= _BV(0);          // /WE high: byte latched
}

// Data polling: wait until the last byte written reads back correctly.
static bool waitWriteDone(uint16_t addr, uint8_t expected) {
  dataInput();
  unsigned long start = millis();
  while (millis() - start < 25) {
    setAddress(addr, false);
    setAddress(addr, true);
    delayMicroseconds(1);
    if (getData() == expected) return true;
  }
  return false;
}

static void disableSDP() {
  loadByte(0x5555, 0xAA);
  loadByte(0x2AAA, 0x55);
  loadByte(0x5555, 0x80);
  loadByte(0x5555, 0xAA);
  loadByte(0x2AAA, 0x55);
  loadByte(0x5555, 0x20);
  dataInput();
  delay(15);
}

static bool readExactly(uint8_t *buf, size_t n) {
  return Serial.readBytes(buf, n) == n;
}

void setup() {
  PORTC |= _BV(0);  // /WE high before it becomes an output
  DDRC |= _BV(0);
  dataInput();

  SPI.begin();      // D10/D11/D13 become outputs
  SPI.beginTransaction(SPISettings(4000000, MSBFIRST, SPI_MODE0));
  PORTB &= ~_BV(2);
  setAddress(0, false);  // idle: /OE high

  Serial.begin(115200);
  Serial.setTimeout(2000);
}

void loop() {
  if (!Serial.available()) return;
  uint8_t cmd = Serial.read();
  uint8_t hdr[4];

  switch (cmd) {
    case 'I':
      Serial.print(F("EEPROMTOOL 1\n"));
      break;

    case 'R': {
      if (!readExactly(hdr, 4)) break;
      uint16_t addr = (uint16_t)hdr[0] << 8 | hdr[1];
      uint16_t len = (uint16_t)hdr[2] << 8 | hdr[3];
      for (uint16_t i = 0; i < len; i++) Serial.write(readByte((addr + i) & 0x7FFF));
      setAddress(0, false);
      break;
    }

    case 'W': {
      uint8_t buf[PAGE_SIZE];
      if (!readExactly(hdr, 3)) break;
      uint16_t addr = ((uint16_t)hdr[0] << 8 | hdr[1]) & 0x7FFF;
      uint8_t len = hdr[2];
      if (len == 0 || len > PAGE_SIZE || (addr % PAGE_SIZE) + len > PAGE_SIZE) {
        Serial.write('E');
        break;
      }
      if (!readExactly(buf, len)) { Serial.write('E'); break; }

      for (uint8_t i = 0; i < len; i++) loadByte(addr + i, buf[i]);  // whole page within 150 us per byte
      bool ok = waitWriteDone(addr + len - 1, buf[len - 1]);
      for (uint8_t i = 0; ok && i < len; i++) ok = readByte(addr + i) == buf[i];
      setAddress(0, false);
      Serial.write(ok ? 'K' : 'E');
      break;
    }

    case 'A': {
      if (!readExactly(hdr, 2)) break;
      uint16_t v = (uint16_t)hdr[0] << 8 | hdr[1];
      dataInput();
      setAddress(v & 0x7FFF, !(v & 0x8000));
      Serial.write('K');
      break;
    }

    case 'U':
      disableSDP();
      setAddress(0, false);
      Serial.write('K');
      break;

    default:
      break;  // ignore noise
  }
}
