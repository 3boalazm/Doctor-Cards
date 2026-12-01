'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CalendarCheck, Download, MessageCircle, Phone, Plane } from 'lucide-react';
import '../profile.css';
import '../bento.css';
import { bookingSlots } from '@/lib/booking';
import type { PublicProfile } from '../public-profile';
import { Brand, DAYS, LangSwitch, formatDate, formatTime, useLocale, whatsappHref, type Locale } from '../public-ui';
import { renderTicketPng, type TicketData } from './ticket-image';
import { themeVars } from '@/lib/themes';

const copy = {
  ar: { back: 'البروفايل', title: 'احجز موعد', pickDay: 'اختار اليوم', pickTime: 'اختار الميعاد', name: 'اسم المريض', phone: 'رقم الموبايل', note: 'ملاحظة للعيادة (اختياري)', consent: 'أوافق إن اسمي ورقمي يوصلوا للعيادة عشان يأكدوا الحجز. بياناتي بتتمسح تلقائيًا بعد 60 يوم من الميعاد.', submit: 'أكّد طلب الحجز', sending: 'جارٍ الإرسال...', noSlots: 'مفيش مواعيد متاحة الأيام الجاية — كلّم العيادة.', today: 'النهارده', tomorrow: 'بكرة', ticketTitle: 'تذكرتك جاهزة', ticketHint: 'ده طلب حجز — العيادة هتكلمك تأكد الميعاد. احفظ التذكرة وابعتها للدكتور.', save: 'احفظ التذكرة صورة', sendDoctor: 'ابعتها للدكتور واتساب', callClinic: 'اتصل بالعيادة', another: 'حجز تاني', previous: 'عندك تذكرة محفوظة', showPrevious: 'افتح التذكرة', language: 'اللغة', error: 'تعذر إرسال الطلب. حاول تاني.', errName: 'اكتب اسم المريض.', errPhone: 'اكتب رقم موبايل صحيح.', errSlot: 'اختار يوم وميعاد.', errConsent: 'لازم توافق على مشاركة بياناتك مع العيادة.', doctor: 'الطبيب', from: 'من', to: 'إلى', day: 'اليوم', time: 'الميعاد', fee: 'الكشف', followUp: 'الإعادة', insurance: 'التأمين', clinicPhone: 'تليفون العيادة', clinic: 'العيادة', saved: 'اتحفظت التذكرة', waMessage: (b: TicketData, phone: string, note: string) => `طلب حجز ${b.code}\nالاسم: ${b.patientName}\nالموبايل: ${phone}\nالميعاد: ${b.dateLabel} — ${b.timeLabel}${note ? `\nملاحظة: ${note}` : ''}\n(من صفحة Doctor Cards)` },
  en: { back: 'Profile', title: 'Book an appointment', pickDay: 'Pick a day', pickTime: 'Pick a time', name: 'Patient name', phone: 'Mobile number', note: 'Note for the clinic (optional)', consent: 'I agree to share my name and number with the clinic so they can confirm. They are deleted automatically 60 days after the appointment.', submit: 'Confirm booking request', sending: 'Sending...', noSlots: 'No open times in the coming days — call the clinic.', today: 'Today', tomorrow: 'Tomorrow', ticketTitle: 'Your ticket is ready', ticketHint: 'This is a booking request — the clinic will call to confirm. Save the ticket and send it to the doctor.', save: 'Save ticket as image', sendDoctor: 'Send to doctor on WhatsApp', callClinic: 'Call the clinic', another: 'Another booking', previous: 'You have a saved ticket', showPrevious: 'Open ticket', language: 'Language', error: 'Couldn’t send the request. Try again.', errName: 'Enter the patient’s name.', errPhone: 'Enter a valid mobile number.', errSlot: 'Pick a day and a time.', errConsent: 'You need to agree to share your details with the clinic.', doctor: 'Doctor', from: 'From', to: 'To', day: 'Day', time: 'Time', fee: 'Consultation', followUp: 'Follow-up', insurance: 'Insurance', clinicPhone: 'Clinic phone', clinic: 'Clinic', saved: 'Ticket saved', waMessage: (b: TicketData, phone: string, note: string) => `Booking request ${b.code}\nName: ${b.patientName}\nMobile: ${phone}\nTime: ${b.dateLabel} — ${b.timeLabel}${note ? `\nNote: ${note}` : ''}\n(from Doctor Cards)` },
};

type StoredTicket = TicketData & { token: string; date: string; patientPhone: string; note: string };
const TICKETS_KEY = 'doctor-card-tickets';
const readTickets = (): StoredTicket[] => { try { return JSON.parse(localStorage.getItem(TICKETS_KEY) || '[]'); } catch { return []; } };
/** Tickets live only on the patient's device (localStorage); the server keeps the request for the clinic. */
const keepTicket = (ticket: StoredTicket) => { try { localStorage.setItem(TICKETS_KEY, JSON.stringify([ticket, ...readTickets().filter((item) => item.code !== ticket.code)].slice(0, 10))); } catch { /* private browsing */ } };

export default function BookingClient({ token, profile }: { token: string; profile: PublicProfile }) {
  const [locale, changeLocale] = useLocale();
  const t = copy[locale];
  const ex = profile.extras;
  const days = useMemo(() => bookingSlots(ex.hours), [ex.hours]);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [patientName, setPatientName] = useState('');
  const [patientPhone, setPatientPhone] = useState('');
  const [note, setNote] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [ticket, setTicket] = useState<StoredTicket | null>(null);
  const [previous, setPrevious] = useState<StoredTicket | null>(null);
  const [notice, setNotice] = useState('');
  const [qr, setQr] = useState('');
  const ticketRef = useRef<HTMLDivElement>(null);
  const doctorName = locale === 'en' ? (profile.doctorNameEn || profile.doctorNameAr) : profile.doctorNameAr;
  const place = (profile.clinicAddress.split(/[،,]/)[0] || '').trim() || t.clinic;
  const clinicPhone = ex.bookingPhone || profile.phone;

  useEffect(() => { if (!date && days[0]) setDate(days[0].date); }, [days, date]);
  useEffect(() => {
    const today = new Date().toISOString().slice(0, 10);
    setPrevious(readTickets().find((item) => item.token === token && item.date >= today) ?? null);
  }, [token]);
  useEffect(() => {
    if (!ticket) return;
    void import('qrcode').then(({ default: QR }) => QR.toDataURL(ticket.profileUrl, { margin: 1, width: 240, color: { dark: '#1e1a14', light: '#fffbf2' } })).then(setQr).catch(() => setQr(''));
    ticketRef.current?.focus();
  }, [ticket]);

  const dayLabel = (iso: string, index: number) => index === 0 && iso === days[0]?.date && iso === new Date(Date.now()).toISOString().slice(0, 10) ? t.today : formatDate(iso, locale, false);
  const selectedDay = days.find((item) => item.date === date);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    if (patientName.trim().length < 2) { setError(t.errName); return; }
    if (!/^\+?\d{8,15}$/.test(patientPhone.replace(/[\s-]/g, '').replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)))) { setError(t.errPhone); return; }
    if (!date || !time) { setError(t.errSlot); return; }
    if (!consent) { setError(t.errConsent); return; }
    setSending(true);
    try {
      const response = await fetch(`/api/cards/${token}/bookings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ patientName, patientPhone, date, time, note, consent }) });
      const result = await response.json().catch(() => null);
      if (!response.ok) { setError(result?.error || t.error); return; }
      const made: StoredTicket = {
        token, code: result.code, date: result.date, patientPhone, note, locale,
        doctorName, specialty: profile.specialty, patientName: result.patientName, place,
        dateLabel: formatDate(result.date, locale), timeLabel: formatTime(result.time, locale),
        fee: ex.fees.consultation, followUp: ex.fees.followUp, insurance: ex.insurance[0] ?? '', clinicPhone,
        profileUrl: `${location.origin}/c/${token}`,
      };
      keepTicket(made); setTicket(made);
    } catch { setError(t.error); }
    finally { setSending(false); }
  };

  const saveImage = async () => {
    if (!ticket) return;
    const probe = ticketRef.current?.querySelector<HTMLElement>('.b-ticket-name');
    const fonts = { body: getComputedStyle(document.body).fontFamily, display: probe ? getComputedStyle(probe).fontFamily : getComputedStyle(document.body).fontFamily };
    const blob = await renderTicketPng({ ...ticket, locale }, fonts);
    const file = new File([blob], `ticket-${ticket.code}.png`, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: ticket.code }); return; } catch { /* fall back to download */ } }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = file.name; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    setNotice(t.saved); window.setTimeout(() => setNotice(''), 2200);
  };
  const doctorLink = (current: StoredTicket) => profile.whatsapp ? whatsappHref(profile.whatsapp, t.waMessage(current, current.patientPhone, current.note)) : '';

  const header = <header className="doctor-profile-top"><a className="b-back" href={`/c/${token}`}><ArrowRight size={16}/>{t.back}</a><LangSwitch locale={locale} onChange={changeLocale} label={t.language}/></header>;
  const mini = <section className="b-tile"><div className="b-mini">
    <span className="b-mini-avatar">{profile.portraitData ? <img src={profile.portraitData} alt=""/> : doctorName.replace(/^\s*(د|Dr)\.?\/?\s*/i, '').charAt(0)}</span>
    <div><b>{doctorName}</b><small>{profile.specialty}</small></div>
  </div></section>;

  if (ticket) return <main className="doctor-profile-page bento" dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale} style={themeVars(ex.theme)}>
    {header}
    <div className="b-page">
      <h1 className="b-name" style={{ fontSize: 24, margin: '4px 4px 0' }}>{t.ticketTitle}</h1>
      <p className="b-note" style={{ margin: '0 4px 4px' }}>{t.ticketHint}</p>
      <div className="b-ticket" ref={ticketRef} tabIndex={-1} aria-label={`${t.ticketTitle} ${ticket.code}`}>
        <div className="b-ticket-head"><b>{locale === 'ar' ? 'تذكرة حجز' : 'Visit ticket'}</b><span dir="ltr">{ticket.code}</span></div>
        <div className="b-ticket-body">
          <div className="b-ticket-label">{t.doctor}</div>
          <div className="b-ticket-name">{ticket.doctorName}</div>
          <div className="b-ticket-label" style={{ fontSize: 12 }}>{ticket.specialty}</div>
          <div className="b-ticket-route"><div><div className="b-ticket-label">{t.from}</div><b>{ticket.patientName.split(' ')[0]}</b></div><i/><Plane size={18}/><i/><div><div className="b-ticket-label">{t.to}</div><b>{ticket.place}</b></div></div>
          <div className="b-ticket-grid">
            <div><div className="b-ticket-label">{t.day}</div><b>{ticket.dateLabel}</b></div>
            <div><div className="b-ticket-label">{t.time}</div><b>{ticket.timeLabel}</b></div>
            <div><div className="b-ticket-label">{t.fee}</div><b dir="auto">{ticket.fee || '—'}</b></div>
            <div><div className="b-ticket-label">{t.followUp}</div><b dir="auto">{ticket.followUp || '—'}</b></div>
            <div><div className="b-ticket-label">{t.insurance}</div><b dir="auto">{ticket.insurance || '—'}</b></div>
            <div><div className="b-ticket-label">{t.clinicPhone}</div><b dir="ltr">{ticket.clinicPhone || '—'}</b></div>
          </div>
        </div>
        <div className="b-ticket-stub">
          {qr ? <img src={qr} alt=""/> : <span style={{ width: 84, height: 84 }}/>}
          <div><div className="b-ticket-code" dir="ltr">{ticket.code}</div><p>{t.ticketHint}</p></div>
        </div>
      </div>
      <button type="button" className="b-btn b-btn-lime" onClick={() => void saveImage()}><Download size={17}/>{t.save}</button>
      <div className="b-row">
        {doctorLink(ticket) && <a className="b-btn b-btn-light" href={doctorLink(ticket)} target="_blank" rel="noreferrer"><MessageCircle size={17}/>{t.sendDoctor}</a>}
        {clinicPhone && <a className="b-btn b-btn-ghost" href={`tel:${clinicPhone}`}><Phone size={17}/>{t.callClinic}</a>}
      </div>
      <button type="button" className="b-btn b-btn-ghost" onClick={() => { setTicket(null); setTime(''); setConsent(false); }}>{t.another}</button>
      <div className="b-brand-row" style={{ display: 'flex', justifyContent: 'center', marginTop: 6 }}><Brand/></div>
    </div>
    {notice && <div role="status" className="profile-share-toast">{notice}</div>}
  </main>;

  return <main className="doctor-profile-page bento" dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale} style={themeVars(ex.theme)}>
    {header}
    <form className="b-page b-booking" onSubmit={submit} noValidate>
      <h1 className="b-name" style={{ fontSize: 26, margin: '4px 4px 0' }}>{t.title}</h1>
      {mini}
      {previous && <section className="b-tile" style={{ flexDirection: 'row', alignItems: 'center' }}>
        <CalendarCheck className="b-tile-icon" aria-hidden="true"/>
        <div style={{ flex: 1 }}><b style={{ fontSize: 14 }}>{t.previous}</b><small style={{ display: 'block' }}>{previous.dateLabel} — {previous.timeLabel} · {previous.code}</small></div>
        <button type="button" className="b-btn b-btn-ghost" style={{ flex: 'none', minHeight: 40 }} onClick={() => setTicket(previous)}>{t.showPrevious}</button>
      </section>}
      {days.length === 0
        ? <section className="b-tile"><p className="b-note">{t.noSlots}</p>{clinicPhone && <a className="b-btn b-btn-lime" href={`tel:${clinicPhone}`}><Phone size={17}/>{t.callClinic}</a>}</section>
        : <>
          <section className="b-tile"><h2>{t.pickDay}</h2>
            <div className="b-days" role="group" aria-label={t.pickDay}>{days.map((item, index) => <button key={item.date} type="button" className="b-day" aria-pressed={item.date === date} onClick={() => { setDate(item.date); setTime(''); }}>
              <small>{DAYS[locale as Locale][item.day]}</small><b>{dayLabel(item.date, index)}</b>
            </button>)}</div>
          </section>
          <section className="b-tile"><h2>{t.pickTime}</h2>
            <div className="b-slots" role="group" aria-label={t.pickTime}>{(selectedDay?.slots ?? []).map((slot) => <button key={slot} type="button" className="b-slot" aria-pressed={slot === time} onClick={() => setTime(slot)} dir="ltr">{formatTime(slot, locale)}</button>)}</div>
          </section>
          <section className="b-tile b-book-form" style={{ gap: 12 }}>
            <label className="b-field">{t.name}<input value={patientName} onChange={(e) => setPatientName(e.target.value)} autoComplete="name" maxLength={60}/></label>
            <label className="b-field">{t.phone}<input value={patientPhone} onChange={(e) => setPatientPhone(e.target.value)} type="tel" inputMode="tel" autoComplete="tel" dir="ltr" maxLength={20} placeholder="01xxxxxxxxx"/></label>
            <label className="b-field">{t.note}<textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={140} rows={2}/></label>
            <label className="b-consent"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)}/><span>{t.consent}</span></label>
            {error && <div className="b-error" role="alert">{error}</div>}
            <button className="b-btn b-btn-lime" disabled={sending}><CalendarCheck size={17}/>{sending ? t.sending : time && selectedDay ? `${t.submit} · ${formatTime(time, locale)}` : t.submit}</button>
          </section>
        </>}
      <div className="b-brand-row" style={{ display: 'flex', justifyContent: 'center', marginTop: 6 }}><Brand/></div>
    </form>
  </main>;
}
