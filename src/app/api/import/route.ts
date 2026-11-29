import { NextResponse } from 'next/server';
import { actorOf, getSession } from '@/lib/auth';
import { importCards } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_ROWS = 100;
const HEADER_MAP: Record<string, keyof ImportedRow> = {
  doctor_name_ar: 'doctorNameAr', name_ar: 'doctorNameAr', 'الاسم بالعربي': 'doctorNameAr', 'اسم الطبيب': 'doctorNameAr',
  doctor_name_en: 'doctorNameEn', name_en: 'doctorNameEn', 'الاسم بالإنجليزي': 'doctorNameEn',
  specialty: 'specialty', 'التخصص': 'specialty',
  phone: 'phone', 'الهاتف': 'phone', 'رقم الهاتف': 'phone',
  whatsapp: 'whatsapp', 'واتساب': 'whatsapp',
  email: 'email', 'البريد': 'email', 'البريد الإلكتروني': 'email',
  clinic_address: 'clinicAddress', 'العنوان': 'clinicAddress', 'عنوان العيادة': 'clinicAddress',
  website: 'website', 'الموقع': 'website',
  maps_url: 'mapsUrl', 'الخريطة': 'mapsUrl',
  bio: 'bio', 'نبذة': 'bio',
};
type ImportedRow = { doctorNameAr: string; doctorNameEn: string; specialty: string; phone: string; whatsapp: string; email: string; clinicAddress: string; website: string; mapsUrl: string; bio: string };

/** Minimal RFC-4180-ish CSV parser: quoted fields, escaped quotes, CRLF/LF endings. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let current: string[] = []; let field = ''; let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; } else inQuotes = false;
      } else field += char;
      continue;
    }
    if (char === '"') { inQuotes = true; continue; }
    if (char === ',') { current.push(field); field = ''; continue; }
    if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      current.push(field); field = '';
      if (current.some((cell) => cell.trim() !== '')) rows.push(current);
      current = [];
      continue;
    }
    field += char;
  }
  current.push(field);
  if (current.some((cell) => cell.trim() !== '')) rows.push(current);
  return rows;
}

const cell = (value: string | undefined, max: number) => (value ?? '').trim().slice(0, max);
const safeUrl = (value: string) => { if (!value.trim()) return ''; try { const url = new URL(value); return url.protocol === 'https:' ? url.toString() : ''; } catch { return ''; } };

/**
 * Bulk import of doctors from CSV. Every imported card is created as an UNPUBLISHED DRAFT
 * with no consent attestation — an admin must review, record consent, and publish each card.
 */
export async function POST(request: Request) {
  const session = await getSession(request);
  if (!session) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  const body = await request.json().catch(() => null);
  const csv = typeof body?.csv === 'string' ? body.csv : '';
  if (!csv.trim()) return NextResponse.json({ error: 'ملف CSV فارغ.' }, { status: 400 });
  if (csv.length > 512 * 1024) return NextResponse.json({ error: 'الملف أكبر من الحد المسموح (512KB).' }, { status: 413 });

  const table = parseCsv(csv.replace(/^﻿/, ''));
  if (table.length < 2) return NextResponse.json({ error: 'الملف يحتاج صف عناوين وصف بيانات واحد على الأقل.' }, { status: 400 });
  const headers = table[0].map((header) => HEADER_MAP[header.trim().toLowerCase()] ?? HEADER_MAP[header.trim()] ?? null);
  const nameIndex = headers.indexOf('doctorNameAr');
  if (nameIndex === -1) return NextResponse.json({ error: 'عمود الاسم بالعربي (doctor_name_ar) مطلوب في صف العناوين.' }, { status: 400 });

  const errors: { row: number; reason: string }[] = [];
  const rows: ImportedRow[] = [];
  for (let index = 1; index < table.length && rows.length < MAX_ROWS; index += 1) {
    const record = table[index];
    const get = (key: keyof ImportedRow) => {
      const at = headers.indexOf(key);
      return at === -1 ? '' : (record[at] ?? '');
    };
    const doctorNameAr = cell(get('doctorNameAr'), 100);
    if (!doctorNameAr) { errors.push({ row: index + 1, reason: 'الاسم بالعربي مفقود' }); continue; }
    rows.push({
      doctorNameAr,
      doctorNameEn: cell(get('doctorNameEn'), 100),
      specialty: cell(get('specialty'), 100),
      phone: cell(get('phone'), 40),
      whatsapp: cell(get('whatsapp'), 40),
      email: cell(get('email'), 160),
      clinicAddress: cell(get('clinicAddress'), 200),
      website: safeUrl(cell(get('website'), 200)),
      mapsUrl: safeUrl(cell(get('mapsUrl'), 300)),
      bio: cell(get('bio'), 500),
    });
  }
  if (!rows.length) return NextResponse.json({ error: 'لا توجد صفوف صالحة للاستيراد.', errors }, { status: 400 });
  const created = await importCards(rows, actorOf(session));
  return NextResponse.json({ created: created.length, serials: created.map((card) => card.serial), errors, skipped: Math.max(0, table.length - 1 - rows.length) }, { status: 201 });
}
