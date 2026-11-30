'use client';

import { useEffect, useState } from 'react';
import { Stethoscope } from 'lucide-react';

export type Locale = 'ar' | 'en';
const LOCALE_KEY = 'doctor-card-locale';

/** Visitor language, remembered across the profile, directions and booking pages (localStorage, per device). */
export function useLocale() {
  const [locale, setLocale] = useState<Locale>('ar');
  useEffect(() => {
    try { const remembered = localStorage.getItem(LOCALE_KEY); if (remembered === 'en' || remembered === 'ar') setLocale(remembered); } catch { /* private browsing */ }
  }, []);
  const change = (value: Locale) => { setLocale(value); try { localStorage.setItem(LOCALE_KEY, value); } catch { /* private browsing */ } };
  return [locale, change] as const;
}

/** "18:30" → "6:30 م" / "6:30 PM" (Latin digits to match phone numbers). */
export function formatTime(time: string, locale: Locale) {
  const date = new Date(Date.UTC(1970, 0, 1, Number(time.slice(0, 2)), Number(time.slice(3, 5))));
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(date);
}
/** "2026-12-01" → "الثلاثاء ١ ديسمبر" style label (Latin digits). */
export function formatDate(iso: string, locale: Locale, withWeekday = true) {
  const date = new Date(`${iso}T12:00:00Z`);
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { ...(withWeekday ? { weekday: 'long' as const } : {}), day: 'numeric', month: 'long', timeZone: 'UTC' }).format(date);
}

/** "10:00"–"22:00" → "10 ص – 10 م" (minutes shown only when not :00). Render in the page direction: Arabic reads right-to-left. */
export function formatRange(from: string, to: string, locale: Locale) {
  const short = (time: string) => {
    const date = new Date(Date.UTC(1970, 0, 1, Number(time.slice(0, 2)), Number(time.slice(3, 5))));
    return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { hour: 'numeric', ...(time.endsWith(':00') ? {} : { minute: '2-digit' }), timeZone: 'UTC' }).format(date);
  };
  return `${short(from)} – ${short(to)}`;
}

export const DAYS = {
  ar: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'],
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
};

export function Brand() { return <div className="profile-brand-lockup"><span className="brand-mark"><Stethoscope size={15}/></span><b>DOCTOR<span>CARDS</span></b></div>; }

export function LangSwitch({ locale, onChange, label }: { locale: Locale; onChange: (value: Locale) => void; label: string }) {
  return <div className="profile-lang" role="group" aria-label={label}>
    <button type="button" aria-pressed={locale === 'ar'} onClick={() => onChange('ar')}>ع</button>
    <button type="button" aria-pressed={locale === 'en'} onClick={() => onChange('en')}>EN</button>
  </div>;
}

/** WhatsApp link to a phone number (digits only), optionally with a prefilled message. */
export const whatsappHref = (number: string, text?: string) => `https://wa.me/${number.replace(/\D/g, '')}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
