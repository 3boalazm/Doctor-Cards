/**
 * Patient booking requests. A booking is a REQUEST for a slot inside the doctor's published working hours — the
 * clinic confirms it (WhatsApp/phone). Pure functions, no Next.js imports, so tests load this file with Node.
 */
import { CLINIC_TIME_ZONE, type WorkingDay } from './profile-extras.ts';

export type Booking = {
  id: string; code: string; cardId: string;
  patientName: string; patientPhone: string;
  /** Clinic-local date "YYYY-MM-DD" and time "HH:MM". */
  date: string; time: string; note: string; createdAt: string;
};
export type BookingInput = Pick<Booking, 'patientName' | 'patientPhone' | 'date' | 'time' | 'note'>;
export type BookingDay = { date: string; day: number; slots: string[] };

export const BOOKING_DAYS_AHEAD = 14;
export const SLOT_MINUTES = 30;
/** Booking requests (patient names and phones) are deleted this many days after the appointment date. */
export const BOOKING_RETENTION_DAYS = 60;

const pad = (n: number) => String(n).padStart(2, '0');
const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const toTime = (minutes: number) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;

/** Clinic-local calendar date and minutes for an instant. */
export function clinicDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: CLINIC_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const iso = `${get('year')}-${get('month')}-${get('day')}`;
  return { iso, day: new Date(`${iso}T12:00:00Z`).getUTCDay(), minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}
export const addDays = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

/** Bookable slots for the next `days` days, inside working hours; today's past slots are skipped. Overnight shifts end at midnight. */
export function bookingSlots(hours: WorkingDay[], now = new Date(), days = BOOKING_DAYS_AHEAD, step = SLOT_MINUTES): BookingDay[] {
  const today = clinicDate(now);
  const out: BookingDay[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const date = addDays(today.iso, offset);
    const day = new Date(`${date}T12:00:00Z`).getUTCDay();
    const entry = hours.find((item) => item.day === day && item.open);
    if (!entry) continue;
    const from = toMinutes(entry.from);
    let to = toMinutes(entry.to);
    if (to <= from) to = 24 * 60; // overnight shift: book until midnight on this date
    const slots: string[] = [];
    for (let m = from; m + step <= to; m += step) {
      if (offset === 0 && m <= today.minutes + 15) continue; // not in the past / not in the next 15 minutes
      slots.push(toTime(m));
    }
    if (slots.length) out.push({ date, day, slots });
  }
  return out;
}

const clean = (value: unknown, max: number) => (typeof value === 'string' ? value : '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** Arabic-Indic and Persian digits → ASCII. */
const asciiDigits = (value: string) => value.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

export type BookingValidation = { ok: true; value: BookingInput } | { ok: false; error: string };
/** Validates untrusted input against the doctor's current working hours. */
export function validateBooking(input: unknown, hours: WorkingDay[], now = new Date()): BookingValidation {
  const source = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const patientName = clean(source.patientName, 60);
  const patientPhone = asciiDigits(clean(source.patientPhone, 24)).replace(/[^\d+]/g, '');
  const date = clean(source.date, 10);
  const time = clean(source.time, 5);
  const note = clean(source.note, 140);
  if (patientName.length < 2) return { ok: false, error: 'اكتب اسم المريض.' };
  if (!/^\+?\d{8,15}$/.test(patientPhone)) return { ok: false, error: 'اكتب رقم موبايل صحيح.' };
  if (source.consent !== true) return { ok: false, error: 'لازم توافق على مشاركة بياناتك مع العيادة.' };
  const day = bookingSlots(hours, now).find((item) => item.date === date);
  if (!day || !day.slots.includes(time)) return { ok: false, error: 'الميعاد ده مش متاح — اختار ميعاد تاني.' };
  return { ok: true, value: { patientName, patientPhone, date, time, note } };
}

/** Appointment dates strictly before this clinic-local date are expired. */
export const bookingRetentionCutoff = (now = new Date()) => addDays(clinicDate(now).iso, -BOOKING_RETENTION_DAYS);

/** Short, unambiguous reference shown on the ticket (no 0/O/1/I). */
export function bookingCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(5)); // Web Crypto: works on the server and in the browser
  return `BK-${Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')}`;
}
