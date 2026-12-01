// Booking requests: slot generation inside working hours, validation of untrusted input, ticket codes.
import assert from 'node:assert/strict';
import { bookingSlots, validateBooking, bookingCode, clinicDate, bookingRetentionCutoff, BOOKING_RETENTION_DAYS } from '../src/lib/booking.ts';

// Monday 2026-11-30 09:00 Cairo (UTC+2) = 07:00Z
const monday9am = new Date('2026-11-30T07:00:00Z');
assert.deepEqual(clinicDate(monday9am), { iso: '2026-11-30', day: 1, minutes: 9 * 60 });
const hours = [
  { day: 1, open: true, from: '18:00', to: '20:00' },   // Monday evening
  { day: 2, open: true, from: '22:00', to: '01:00' },   // Tuesday overnight shift
  { day: 3, open: false, from: '10:00', to: '18:00' },  // Wednesday closed
];
const days = bookingSlots(hours, monday9am, 7);
assert.deepEqual(days.map((d) => d.date), ['2026-11-30', '2026-12-01'], 'only open days within the window');
assert.deepEqual(days[0].slots, ['18:00', '18:30', '19:00', '19:30'], '30-minute slots, last one ends at closing');
assert.deepEqual(days[1].slots, ['22:00', '22:30', '23:00', '23:30'], 'overnight shift books until midnight on that date');

// Past slots today are skipped (and nothing in the next 15 minutes).
const monday1810 = new Date('2026-11-30T16:10:00Z');
assert.deepEqual(bookingSlots(hours, monday1810, 1)[0].slots, ['18:30', '19:00', '19:30']);
assert.deepEqual(bookingSlots(hours, new Date('2026-11-30T17:50:00Z'), 1), [], 'a day with no remaining slot is dropped');
assert.equal(bookingSlots(hours, monday9am, 14).length, 4, 'two weeks of Mon+Tue');
assert.deepEqual(bookingSlots([], monday9am), [], 'no hours → no slots');

// Validation
const good = { patientName: '  أحمد   علي ', patientPhone: '٠١٠ ١٢٣٤ ٥٦٧٨', date: '2026-11-30', time: '18:30', note: 'كشف\nأول مرة', consent: true };
const ok = validateBooking(good, hours, monday9am);
assert.ok(ok.ok, JSON.stringify(ok));
assert.deepEqual(ok.value, { patientName: 'أحمد علي', patientPhone: '01012345678', date: '2026-11-30', time: '18:30', note: 'كشف أول مرة' }, 'normalised name, Arabic digits, single-line note');
const bad = (patch, why) => { const r = validateBooking({ ...good, ...patch }, hours, monday9am); assert.equal(r.ok, false, why); return r.error; };
bad({ patientName: 'a' }, 'name too short');
bad({ patientPhone: '123' }, 'phone too short');
bad({ patientPhone: '0101234567890123456' }, 'phone too long');
bad({ consent: 'yes' }, 'consent must be literally true');
bad({ time: '18:15' }, 'not a slot boundary');
bad({ time: '20:00' }, 'closing time is not bookable');
bad({ date: '2026-12-02' }, 'closed day');
bad({ date: '2026-11-29' }, 'past day');
bad({ date: '2027-01-30' }, 'beyond the booking window');
assert.equal(validateBooking(null, hours, monday9am).ok, false);
assert.equal(validateBooking({ ...good, patientName: 'x'.repeat(200) }, hours, monday9am).value.patientName.length, 60, 'name bounded');

// Codes
const codes = new Set(Array.from({ length: 500 }, () => bookingCode()));
assert.ok(codes.size > 495, 'codes are random');
for (const code of codes) assert.match(code, /^BK-[A-HJ-NP-Z2-9]{5}$/, 'no ambiguous characters');

// Retention cutoff: appointments strictly before (clinic today − 60 days) are expired.
assert.equal(BOOKING_RETENTION_DAYS, 60);
assert.equal(bookingRetentionCutoff(monday9am), '2026-10-01');
assert.equal(bookingRetentionCutoff(new Date('2026-11-30T23:30:00Z')), '2026-10-02', 'uses the Cairo date (already Dec 1 there)');

console.log('Booking tests passed: slots (overnight, past, closed, window), validation, codes, retention cutoff');
