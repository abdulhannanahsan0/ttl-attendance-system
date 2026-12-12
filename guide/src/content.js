/* Static content: what each chip is, what each signal means, the shopping list, the walkthrough. */
window.CONTENT = (function () {
  const TI = 'https://www.ti.com/lit/ds/symlink/';
  const TYPES = {
    '74LS147': { name: '10-to-4 priority encoder', ds: 'https://www.ti.com/lit/ds/sdls053b/sdls053b.pdf',
      what: 'Turns "which key is down" into a 4-bit number. Its inputs and outputs are active low: a pressed key is a 0, and the number comes out inverted. If two keys are down, the higher one wins.' },
    'NE555': { name: 'Timer', ds: TI + 'ne555.pdf',
      what: 'A comparator pair with a latch. Wired one way it cleans up a slow or bouncy signal (Schmitt trigger). Wired another way it oscillates.' },
    '74LS175': { name: 'Quad D flip-flop', ds: TI + 'sn74ls175.pdf',
      what: 'Four 1-bit memories with a shared clock. On each rising clock edge every Q copies its D. /CLR low forces all Q to 0. Each bit also has an inverted output /Q.' },
    '74LS273': { name: 'Octal D flip-flop', ds: TI + 'sn74ls273.pdf',
      what: 'Eight 1-bit memories with a shared clock and a shared clear. On the rising clock edge, Q0-Q7 copy D0-D7.' },
    'AT28C256': { name: '32 KB EEPROM', ds: 'https://ww1.microchip.com/downloads/en/DeviceDoc/doc0006.pdf',
      what: 'A memory of 32,768 bytes that keeps its contents without power. You give it a 15-bit address and it shows the byte stored there on its 8 data pins.' },
    '74LS123': { name: 'Dual one-shot (monostable)', ds: TI + 'sn74ls123.pdf',
      what: 'Two pulse makers. A trigger edge makes Q go high for a fixed time set by a resistor and a capacitor, then it falls back by itself.' },
    '74LS74': { name: 'Dual D flip-flop', ds: TI + 'sn74ls74a.pdf',
      what: 'Two 1-bit memories, each with its own clock, an active-low preset (/PRE forces Q = 1) and an active-low clear (/CLR forces Q = 0).' },
    '74LS00': { name: 'Quad 2-input NAND', ds: TI + 'sn74ls00.pdf',
      what: 'Four gates. Each output is LOW only when both inputs are HIGH.' },
    '74LS10': { name: 'Triple 3-input NAND', ds: TI + 'sn74ls10.pdf',
      what: 'Three gates. Each output is LOW only when all three inputs are HIGH.' },
    '74LS20': { name: 'Dual 4-input NAND', ds: TI + 'sn74ls20.pdf',
      what: 'Two gates. Each output is LOW only when all four inputs are HIGH.' },
    '74LS14': { name: 'Hex Schmitt inverter', ds: TI + 'sn74ls14.pdf',
      what: 'Six inverters: output is the opposite of the input. The Schmitt input tolerates slow signals such as a capacitor charging.' },
    '74LS47': { name: 'BCD to 7-segment decoder', ds: TI + 'sn74ls47.pdf',
      what: 'Takes a 4-bit number and pulls low the segments that draw that digit on a common-anode display. /BI low blanks the display.' },
    '74LS90': { name: 'Decade counter', ds: TI + 'sn74ls90.pdf',
      what: 'Counts 0 to 9 on falling clock edges, then wraps to 0. Both R0 pins high reset it to 0.' },
  };
  const ROLES = {
    U1: 'Reads keys 1-9 and gives the digit as a 4-bit code. Key 0 is not connected: with no key seen, the code is already 0.',
    U2: 'Debounces the keypad. All ten keys pull KEYNODE low through diodes. This 555 turns that into one clean signal, KEYS: high while any digit key is held.',
    U3: 'Key buffer. When a key goes down (KEYS rises) it stores the digit. Its inverted outputs give the digit as true BCD on DB0-DB3.',
    U4: 'State machine ROM, low byte. Address = mode + current state + digit typed. Data = bits 0-7 of the next state.',
    U5: 'State machine ROM, high bits. Same address as U4. Data = bits 8, 9, 10 of the next state.',
    U6: 'State register, bits 0-7. When a key is released (FSM_CLK rises) it loads the next state from U4.',
    U7: 'State register, bits 8-10. S8 = "hide the echo", S9 = "show the roll", S10 = "accepted".',
    U8: 'The attendance chip. Address = lecture number (from the DIP switch) + roll number (from the state). Bit 0 of the byte is 1 if that student was marked in that lecture.',
    U9: 'Write timing. One-shot A makes a 4.5 µs window that turns the memory outputs off. One-shot B makes the 1 µs write pulse inside it.',
    U10: 'Remembers the result when ENTER is pressed. OKQ = "roll and PIN were right". SAMEQ = "already marked this lecture".',
    U11: 'DONE (set when ENTER is released, blocks a second ENTER until CLR) and LOCKED (set after 3 wrong tries, cleared by UNLOCK).',
    U12: 'Decides the result light: GREEN = done, OK and not marked before. YELLOW = done, OK, already marked. RED = done and not OK.',
    U13: 'Lockout and buzzer logic: resets the wrong-try counter after a correct entry, sets LOCKED at 3 wrong tries, drives the buzzer.',
    U14: 'Makes the state machine clock (FSM_CLK) from the key signal and the review scanner, and inverts REVIEW.',
    U15: 'Gate A lets ENTER through only in entry mode, when not done and not locked. Gate B stops the review scan on a present student.',
    U16: 'Six inverters: KEYS, ENTER, ENTER-allowed, COUNT RESET, and CLR (twice).',
    U17: 'Drives DS1, the echo display. Shows the roll digit being typed. Blank during the PIN.',
    U18: 'Drives DS2, the tens digit of the roll number.',
    U19: 'Drives DS3, the units digit of the roll number.',
    U20: 'Present count, units digit. Counts once each time GREEN turns on.',
    U21: 'Present count, tens digit. Counts when the units digit wraps from 9 to 0.',
    U22: 'Drives DS4, the tens digit of the present count.',
    U23: 'Drives DS5, the units digit of the present count.',
    U24: 'Wrong-try counter. Counts each RED. At 3 the system locks.',
    U25: 'Review scanner. In review mode it oscillates at about 21 Hz and steps through the roll numbers.',
  };
  const NETS = {
    VCC: '+5 V supply', GND: 'Ground (0 V)',
    KEYNODE: 'All digit keys joined through diodes. Low while any digit key is held.',
    KEYS: 'Clean "a digit key is held" signal from U2', KEYS_N: 'Inverse of KEYS',
    FSM_CLK: 'State machine clock. Rises when a key is released (or on each scan pulse in review).',
    FX: 'Intermediate clock signal', SGN: 'Gated scan pulses (inverted)', ADV: 'Review: keep scanning (low = stop here)',
    SCAN_OSC: 'Review scan oscillator output, about 21 Hz',
    CLR_RC: 'CLR button with power-on reset capacitor', CLR: 'Clear, active high', CLR_N: 'Clear, active low. Resets the key buffer, the state and DONE.',
    ENTER_N: 'ENTER button, low when pressed', ENTER: 'ENTER, high when pressed',
    ENT_G_N: 'ENTER accepted (active low)', ENT_G: 'ENTER accepted. Rising edge captures the result.',
    REVIEW: 'MODE switch. High = review mode.', REVIEW_N: 'Inverse of REVIEW',
    UNLOCK_N: 'UNLOCK button, low when pressed', CNTRST_RC: 'COUNT RESET button', COUNT_RST: 'Resets the present count',
    AD0: 'Attendance bit read from U8. 1 = this roll is already marked in this lecture.',
    WR_ACT: 'Write window (4.5 µs). Turns U8 outputs off.', WR_ACT_N: 'Inverse of WR_ACT', WE_N: 'Write pulse to U8 (1 µs, active low)',
    OKQ: 'Entry was correct', OKQ_N: 'Entry was wrong', SAMEQ: 'Already marked', SAMEQ_N: 'Not marked before',
    DONE: 'ENTER has been handled. Blocks another ENTER until CLR.', DONE_N: 'Inverse of DONE',
    GREEN_N: 'Marked present (low = green LED on)', YEL_N: 'Already marked (low = yellow LED on)', RED_N: 'Wrong roll or PIN (low = red LED on)',
    LOCKED: 'System locked', LOCKED_N: 'Low = LOCKED LED on, ENTER blocked', LOCK_SET_N: 'Low when the wrong-try count reaches 3',
    WQA: 'Wrong-try count, bit 0', WQB: 'Wrong-try count, bit 1', WRESET: 'Resets the wrong-try count', OKD_N: 'Low after a correct entry',
    BUZZ: 'Buzzer drive', BUZ_B: 'Buzzer transistor base', BUZ_C: 'Buzzer transistor collector',
    S8_N: 'Low = blank the echo display', S8: 'State bit 8: echo off', S9: 'State bit 9: roll display on', S10: 'State bit 10: ACCEPT',
    OSC_T: 'Scan oscillator timing capacitor', OSC_DC: 'Scan oscillator discharge', OSC_CV: '555 control voltage (filter cap only)', KEY_CV: '555 control voltage (filter cap only)',
    T1_C: 'One-shot A timing capacitor', T1_RC: 'One-shot A timing R and C', T2_C: 'One-shot B timing capacitor', T2_RC: 'One-shot B timing R and C',
  };
  function netInfo(n) {
    if (NETS[n]) return NETS[n];
    let m;
    if ((m = /^K(\d)$/.exec(n))) return 'Key ' + m[1] + '. Low while pressed.';
    if ((m = /^KA(\d)_N$/.exec(n))) return 'Key code bit ' + m[1] + ' from the encoder (inverted)';
    if ((m = /^DB(\d)$/.exec(n))) return 'Stored digit, bit ' + m[1] + ' (value ' + (1 << m[1]) + ')';
    if ((m = /^S(\d+)$/.exec(n))) return 'State bit ' + m[1] + (+m[1] < 4 ? '. Roll units digit when a roll is shown.' : +m[1] < 8 ? '. Roll tens digit when a roll is shown.' : '');
    if ((m = /^F(\d+)$/.exec(n))) return 'Next-state bit ' + m[1] + ' from the ROM';
    if ((m = /^LEC(\d)$/.exec(n))) return 'Lecture number bit ' + m[1] + ' from the DIP switch' + (+m[1] < 4 ? ' (units)' : ' (tens)');
    if ((m = /^AD(\d)$/.exec(n))) return 'Attendance chip data bit ' + m[1] + ', held low by a resistor';
    if ((m = /^CNT_([UT])(\d)$/.exec(n))) return 'Present count, ' + (m[1] === 'U' ? 'units' : 'tens') + ' digit, bit ' + m[2];
    if ((m = /^(U\d+)_([a-g])$/.exec(n))) return 'Segment ' + m[2] + ' drive from ' + m[1] + ' (low = lit)';
    if ((m = /^(DS\d)_([a-g])$/.exec(n))) return 'Segment ' + m[2] + ' of ' + m[1] + ', after its 330 Ω resistor';
    if ((m = /^(D\d+)_A$/.exec(n))) return 'LED anode, after its 1 kΩ resistor';
    return '';
  }
  // Colours are the wire actually in stock: plain white and black, plus banded telecom pairs.
  // band = second colour, share = how much of the length the band takes.
  const CLASSES = [
    { id: 'vcc', label: '+5 V', color: '#f1f3f5', wire: 'White (plain)' },
    { id: 'gnd', label: 'Ground', color: '#23272e', wire: 'Black (plain)' },
    { id: 'key', label: 'Keys and digit', color: '#ecc70f', band: '#3d9be9', share: 0.22, wire: 'Yellow with blue bands' },
    { id: 'state', label: 'State S0-S10', color: '#4263eb', band: '#6f8f1f', share: 0.4, wire: 'Blue with green bands' },
    { id: 'next', label: 'Next state F0-F10', color: '#1f9d3a', band: '#8cc63f', share: 0.25, wire: 'Green with lime bands' },
    { id: 'ctrl', label: 'Clocks and control', color: '#e6d51c', band: '#23a02f', share: 0.38, wire: 'Yellow with green bands' },
    { id: 'result', label: 'Memory and results', color: '#fb7a14', band: '#f2c81b', share: 0.35, wire: 'Orange/yellow (both strands)' },
    { id: 'disp', label: 'Displays and count', color: '#f1f3f5', band: '#7d858d', share: 0.42, wire: 'White with grey bands' },
  ];
  CLASSES.forEach(c => { const p = c.band && Math.round((1 - c.share) * 100); c.bg = c.band ? `linear-gradient(90deg, ${c.color} ${p}%, ${c.band} ${p}%)` : c.color; });
  const PASSIVE = {
    res: { name: 'Resistor' }, cap: { name: 'Ceramic capacitor' }, ecap: { name: 'Electrolytic capacitor', note: 'Polarised. The long leg is +. The stripe marks the − leg, which goes in the ground rail.' },
    diode: { name: 'Signal diode', ds: 'https://www.vishay.com/docs/81857/1n4148.pdf', note: 'Polarised. The black band is the cathode (K) and points at the key.' },
    led: { name: 'LED', note: 'Polarised. Long leg (anode) in the top half, short leg in the bottom half.' },
    button: { name: 'Tactile push button', note: 'Fit it across the centre gap. If a key acts as if it is always pressed, the button is turned 90°.' },
    seg7: { name: '7-segment display, common anode, 0.56 inch', note: 'Decimal point at the bottom right. Pin 1 is bottom left.' },
    dip: { name: '8-way DIP switch', note: 'Sets the lecture number in BCD. Switches 1-4 = units (1, 2, 4, 8). Switches 5-7 = tens (1, 2, 4).' },
    slide: { name: 'Slide switch (MODE)', note: 'Middle pin is the signal. One side is entry, the other is review.' },
    npn: { name: 'NPN transistor', ds: 'https://www.onsemi.com/pdf/datasheet/bc546-d.pdf', note: 'Flat face towards you, legs down: collector, base, emitter from left to right.' },
    buzzer: { name: 'Active buzzer, 5 V', note: 'Polarised. The + mark goes to the +5 V side.' },
    power: { name: '5 V power input', note: 'Check the polarity with a multimeter before connecting. Reversed power destroys the chips.' },
  };
  // price guesses in PKR (low, high) per unit. Rough: from online listings seen Nov 2026 and typical shop prices. Confirm at the counter.
  const PRICE = {
    '74LS147': [100, 160], 'NE555': [20, 40], '74LS175': [80, 130], '74LS273': [100, 160], 'AT28C256': [600, 1200],
    '74LS123': [80, 130], '74LS74': [50, 90], '74LS00': [50, 80], '74LS10': [50, 90], '74LS20': [50, 90], '74LS14': [60, 90],
    '74LS47': [70, 110], '74LS90': [60, 110],
  };
  const TOUR = [
    { title: 'Power on', body: 'When power arrives, the capacitor on the CLR button is empty, so CLR is active for a moment. That clears the key buffer (U3), the state (U6, U7) and DONE. Everything starts from state 000.',
      focus: { parts: ['S10', 'C3', 'R12', 'U16', 'U3', 'U6', 'U7'], nets: ['CLR_RC', 'CLR', 'CLR_N'] }, run: [['mode', 0], ['lecture', 1], ['tap', 'CLR_RC', 250]] },
    { title: 'A key goes down', body: 'Hold key 0. The key pulls its line low. Through its diode it also pulls KEYNODE low. The 555 (U2) answers with a clean KEYS = high, and that rising edge makes U3 store the digit. The echo display shows it.',
      focus: { parts: ['S0', 'D10', 'U1', 'U2', 'U3', 'U17', 'DS1'], nets: ['K0', 'KEYNODE', 'KEYS', 'DB0', 'DB1', 'DB2', 'DB3'] }, run: [['down', 'K0']] },
    { title: 'The key is released', body: 'Let go. KEYS falls, so FSM_CLK rises. On that edge the state registers (U6, U7) load whatever the ROMs are showing: the next state for "state 000 + digit 0". One key, one step.',
      focus: { parts: ['U14', 'U16', 'U4', 'U5', 'U6', 'U7'], nets: ['KEYS', 'KEYS_N', 'FSM_CLK', 'F0', 'F1', 'F2', 'S0', 'S1', 'S2'] }, run: [['up', 'K0']] },
    { title: 'Second digit: the roll appears', body: 'Type 1. Roll 01 is on the class list, so the ROM sends the machine to state 301. Bit S9 turns the roll displays on, and bits S0-S7 hold the roll number itself. An unknown roll would go to the dead state 1FF and show nothing.',
      focus: { parts: ['U4', 'U5', 'U6', 'U7', 'U18', 'U19', 'DS2', 'DS3'], nets: ['S9', 'S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'] }, run: [['tap', 'K1']] },
    { title: 'The PIN', body: 'Type 3, 9, 8, 6 (the sample PIN for roll 01; every PIN in roster.csv is fake). S8 is high now, so the echo display stays blank. Each correct digit moves one state forward. One wrong digit drops to the dead state until CLR. After the 4th correct digit the state is 701: S10 = accepted.',
      focus: { parts: ['U4', 'U5', 'U6', 'U7', 'U17'], nets: ['S8', 'S8_N', 'S10', 'S9'] }, run: [['tap', 'K3'], ['tap', 'K9'], ['tap', 'K8'], ['tap', 'K6']] },
    { title: 'ENTER: capture the result', body: 'Press and hold ENTER. U10 takes two snapshots: OKQ = S10 (was the entry right?) and SAMEQ = AD0 (is this roll already marked in this lecture?). The attendance chip U8 is being read at address "lecture, roll" all the time.',
      focus: { parts: ['S11', 'U16', 'U15', 'U10', 'U8'], nets: ['ENTER_N', 'ENTER', 'ENT_G_N', 'ENT_G', 'S10', 'AD0', 'OKQ', 'SAMEQ'] }, run: [['down', 'ENTER_N']] },
    { title: 'Release ENTER: green, write, count', body: 'On release, DONE is set. U12 sees DONE + OK + not marked and turns the green LED on. The falling GREEN line fires the one-shots (U9): outputs off for 4.5 µs, write pulse 1 µs, and the resistors on the data pins put 0000 0001 into the chip. The same edge adds 1 to the present count.',
      focus: { parts: ['U11', 'U12', 'U9', 'U8', 'U20', 'U23', 'DS5', 'D11'], nets: ['DONE', 'GREEN_N', 'WR_ACT', 'WE_N', 'AD0', 'CNT_U0'] }, run: [['up', 'ENTER_N']] },
    { title: 'Same student again: yellow', body: 'CLR, then 01 3986 ENTER again. This time AD0 reads 1, so SAMEQ = 1 and U12 lights yellow. GREEN never goes low, so nothing is written and the count stays the same.',
      focus: { parts: ['U8', 'U10', 'U12', 'D12'], nets: ['AD0', 'SAMEQ', 'YEL_N', 'GREEN_N'] }, run: [['tap', 'CLR_RC', 250], ['type', '013986'], ['tap', 'ENTER_N']] },
    { title: 'Wrong PIN: red, then locked', body: 'A wrong PIN never reaches the accept state, so OKQ = 0 and U12 lights red. Each red clocks the wrong-try counter U24. At 3, U13 sets LOCKED and gate U15 ignores ENTER. Watch it happen three times.',
      focus: { parts: ['U12', 'U24', 'U13', 'U11', 'U15', 'D13', 'D14'], nets: ['RED_N', 'WQA', 'WQB', 'LOCK_SET_N', 'LOCKED_N'] },
      run: [['tap', 'CLR_RC', 250], ['type', '064444'], ['tap', 'ENTER_N'], ['tap', 'CLR_RC', 250], ['type', '064444'], ['tap', 'ENTER_N'], ['tap', 'CLR_RC', 250], ['type', '064444'], ['tap', 'ENTER_N']] },
    { title: 'UNLOCK', body: 'The teacher presses UNLOCK. It clears LOCKED and resets the wrong-try counter.',
      focus: { parts: ['S12', 'U11', 'U13', 'U24', 'D14'], nets: ['UNLOCK_N', 'WRESET', 'LOCKED_N'] }, run: [['tap', 'UNLOCK_N', 250], ['tap', 'CLR_RC', 250]] },
    { title: 'Review mode', body: 'Flip MODE to review. U25 starts ticking and the ROM now ignores the keys and steps through the class list. When the roll on display is marked present (AD0 = 1), gate U15:B stops the scan. Tap any digit key to move to the next present student.',
      focus: { parts: ['SW1', 'U25', 'U14', 'U15', 'U8', 'U4', 'U5', 'DS2', 'DS3'], nets: ['REVIEW', 'SCAN_OSC', 'ADV', 'SGN', 'FSM_CLK', 'AD0'] }, run: [['mode', 1]] },
    { title: 'Back to entry', body: 'Flip MODE back and press CLR. That is the whole machine: keys, a ROM that walks through states, one memory chip, and a handful of gates that decide what to do on ENTER.',
      focus: { parts: [], nets: [] }, run: [['mode', 0], ['tap', 'CLR_RC', 250]] },
  ];
  // items the layout does not contain (tools, supply, the Arduino programmer, spares)
  const EXTRAS = [
    { g: 'Boards and power', item: 'Breadboard, 830 tie-point (MB-102)', qty: 7, price: [250, 350], note: 'Same brand for all 7 so they clip together. One more as a spare is handy.' },
    { g: 'Boards and power', item: '5 V 2 A regulated adapter', qty: 1, price: [350, 600], note: 'A good phone charger works. Check it gives 4.9-5.2 V. The circuit draws under 1 A.' },
    { g: 'Boards and power', item: 'DC jack to screw-terminal adapter (or a USB breakout)', qty: 1, price: [30, 80], note: 'To get the adapter\'s + and − onto two wires.' },
    { g: 'Wire', item: 'Single-core (solid) hookup wire, 22 AWG / 0.6 mm, or telecom pairs', qty: null, price: null, note: 'See the wire section below for metres per colour. Plain white, plain black and the banded strands.' },
    { g: 'Wire', item: 'Pre-formed U-shape jumper kit, 140 pieces', qty: 1, price: [250, 450], note: 'For the short power jumpers. Saves a lot of cutting.' },
    { g: 'Tools', item: 'Wire stripper (0.6 mm notch) or a sharp cutter', qty: 1, price: [400, 900], note: '' },
    { g: 'Tools', item: 'Small flush cutter and long-nose pliers', qty: 1, price: [300, 700], note: 'Pliers bend the right angles and seat wires.' },
    { g: 'Tools', item: 'Digital multimeter with continuity beeper', qty: 1, price: [900, 1800], note: 'For checking 5 V, polarity, and that a wire really connects.' },
    { g: 'Tools', item: 'IC extractor or a small flat screwdriver', qty: 1, price: [50, 150], note: 'To lift chips without bending pins.' },
    { g: 'Tools', item: 'Masking tape and a fine marker', qty: 1, price: [80, 150], note: 'Label each board A-G and each chip U1-U25.' },
    { g: 'EEPROM programmer', item: 'Arduino Uno or Nano (clone) with USB cable', qty: 1, price: [900, 1800], note: 'Only for writing the ROMs and reading attendance. Not part of the circuit.' },
    { g: 'EEPROM programmer', item: '74HC595 shift register', qty: 2, price: [40, 70], note: '', ds: TI + 'sn74hc595.pdf' },
    { g: 'EEPROM programmer', item: '28-pin ZIF socket (wide)', qty: 1, price: [150, 250], note: 'A second one on board D for U8 is optional but kind to the chip.' },
    { g: 'EEPROM programmer', item: 'Breadboard, 830 tie-point', qty: 1, price: [250, 350], note: 'Separate board for the programmer.' },
    { g: 'EEPROM programmer', item: 'Jumper wires, male to male, 20 cm', qty: 40, price: [3, 5], note: 'Flexible jumpers are fine here.' },
  ];
  const SPARES = { ic: 1, res: 5, cap: 3, ecap: 1, diode: 5, led: 1, button: 2, seg7: 1 };
  return { TYPES, ROLES, netInfo, CLASSES, PASSIVE, PRICE, TOUR, EXTRAS, SPARES };
})();
