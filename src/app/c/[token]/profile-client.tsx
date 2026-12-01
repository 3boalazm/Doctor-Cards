'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ArrowUpLeft, AtSign, CalendarCheck, Check, Clock3, ContactRound, Copy, Globe2, GraduationCap, Hospital, Link2, MapPin, MessageCircle, Navigation, Phone, QrCode, Share2, ShieldCheck, Stethoscope, X } from 'lucide-react';
import './profile.css';
import './bento.css';
import ClaimForm from './claim-form';
import { useDialog } from '@/components/use-dialog';
import { DAY_ORDER, clinicNow, emptyExtras, openStatus, type ProfileExtras } from '@/lib/profile-extras';
import { Brand, DAYS, LangSwitch, formatRange, formatTime, useLocale, whatsappHref, type Locale } from './public-ui';
import { themeVars } from '@/lib/themes';

type Profile = { state?: 'ACTIVE' | 'UNCLAIMED'; serial?: string; doctorNameAr: string; doctorNameEn: string; specialty: string; phone: string; whatsapp: string; email: string; clinicAddress: string; mapsUrl: string; website: string; bio: string; portraitData?: string | null; extras?: Partial<ProfileExtras> };
const copy = {
  ar: { profile: 'الملف التعريفي', book: 'احجز موعد', save: 'حفظ جهة الاتصال', call: 'اتصال', whatsapp: 'واتساب', email: 'إيميل', website: 'الموقع', phoneLabel: 'رقم الهاتف', bookingPhoneLabel: 'رقم الحجز / السكرتارية', emailLabel: 'البريد الإلكتروني', addressLabel: 'عنوان العيادة', websiteLabel: 'الموقع الإلكتروني', bio: 'نبذة', details: 'بيانات التواصل', copyValue: 'نسخ', copied: 'تم النسخ', linkCopied: 'تم نسخ الرابط', contactNav: 'وسائل التواصل', disclaimer: 'معلومات التواصل منشورة بموافقة صاحب البروفايل', loading: 'جارٍ تحميل البروفايل...', missing: 'الصفحة غير متاحة', missingHint: 'قد يكون الرابط غير صحيح أو تم إيقاف هذه البطاقة.', powered: 'ملف رقمي للطبيب', doctorEdit: 'أنت الدكتور؟ عدّل بياناتك', language: 'اللغة', hours: 'مواعيد العمل', openNow: 'مفتوح الآن', closedNow: 'مغلق الآن', closes: 'يقفل', opens: 'يفتح', today: 'النهارده', tomorrow: 'بكرة', dayOff: 'إجازة', services: 'التخصصات والخدمات', credentials: 'المؤهلات العلمية', workplaces: 'جهات العمل', consultation: 'الكشف', followUp: 'الإعادة', currency: 'جنيه', insurance: 'التأمين', insuranceAll: 'شركات التأمين المتعاقد معها', moreCompanies: (n: number) => `+ ${n} شركات`, feeNote: 'الأسعار قابلة للتغيير — تأكد عند الحجز', directions: 'الاتجاهات', shareTitle: 'شارك البروفايل', shareHint: 'خلي اللي جنبك يصوّر الكود من شاشتك', copyLink: 'نسخ الرابط', shareVia: 'مشاركة', close: 'إغلاق', available: 'متاح', bookMessage: (name: string) => `مرحبًا، أرغب في حجز موعد مع ${name}` },
  en: { profile: 'Doctor profile', book: 'Book appointment', save: 'Save contact', call: 'Call', whatsapp: 'WhatsApp', email: 'Email', website: 'Website', phoneLabel: 'Phone', bookingPhoneLabel: 'Booking / secretary', emailLabel: 'Email', addressLabel: 'Clinic address', websiteLabel: 'Website', bio: 'About', details: 'Contact details', copyValue: 'Copy', copied: 'Copied', linkCopied: 'Link copied', contactNav: 'Contact methods', disclaimer: 'Contact information is published with the profile owner’s consent.', loading: 'Loading profile...', missing: 'Profile unavailable', missingHint: 'This link may be invalid or the card has been suspended.', powered: 'Digital doctor profile', doctorEdit: 'Are you the doctor? Edit your details', language: 'Language', hours: 'Working hours', openNow: 'Open now', closedNow: 'Closed now', closes: 'closes', opens: 'opens', today: 'Today', tomorrow: 'tomorrow', dayOff: 'Closed', services: 'Specialties & services', credentials: 'Credentials', workplaces: 'Workplaces', consultation: 'Consultation', followUp: 'Follow-up', currency: 'EGP', insurance: 'Insurance', insuranceAll: 'Accepted insurance', moreCompanies: (n: number) => `+ ${n} more`, feeNote: 'Fees may change — confirm when booking', directions: 'Directions', shareTitle: 'Share profile', shareHint: 'Let the person next to you scan this from your screen', copyLink: 'Copy link', shareVia: 'Share', close: 'Close', available: 'Available', bookMessage: (name: string) => `Hello, I'd like to book an appointment with ${name}` },
};
type Copy = (typeof copy)[Locale];

/** A fee typed as plain digits ("1500") gets a big number + currency; free text ("500 ج.م", "350–500") is shown as is. */
const feeParts = (value: string) => /^\d[\d,.]*$/.test(value.trim()) ? { amount: value.trim(), unit: true } : { amount: value.trim(), unit: false };

export default function ProfileClient({ token }: { token: string }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [missing, setMissing] = useState(false);
  const [locale, changeLocale] = useLocale();
  const [notice, setNotice] = useState('');
  const [copiedKey, setCopiedKey] = useState('');
  const [, setTick] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [qrData, setQrData] = useState('');
  useEffect(() => {
    if (!sheetOpen) return;
    if (!qrData) void import('qrcode').then(({ default: QR }) => QR.toDataURL(location.href, { margin: 1, width: 520, errorCorrectionLevel: 'M', color: { dark: '#0c0d10', light: '#ffffff' } })).then(setQrData).catch(() => { /* QR is a convenience; link actions still work */ });
  }, [sheetOpen, qrData]);
  // Share sheet: focus moves in, Tab is trapped, Escape closes, focus returns to the share button.
  const sheetRef = useDialog<HTMLDivElement>(sheetOpen, () => setSheetOpen(false));
  useEffect(() => { const id = window.setInterval(() => setTick((value) => value + 1), 60_000); return () => window.clearInterval(id); }, []); // keeps "open now" current
  useEffect(() => {
    let alive = true;
    void fetch(`/api/cards/${token}`, { cache: 'no-store' }).then(async (response) => {
      if (!response.ok) throw new Error('missing');
      return await response.json() as Profile;
    }).then((data) => { if (alive) setProfile(data); }).catch(() => { if (alive) setMissing(true); });
    return () => { alive = false; };
  }, [token]);
  const t: Copy = copy[locale];
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  const flash = (message: string) => { setNotice(message); window.setTimeout(() => setNotice(''), 2200); };
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title: profile?.doctorNameAr || 'Doctor Cards', url: location.href });
      else { await navigator.clipboard.writeText(location.href); flash(t.linkCopied); }
    } catch { /* user canceled native share */ }
  };
  const copyLink = async () => { try { await navigator.clipboard.writeText(location.href); flash(t.linkCopied); } catch { /* clipboard blocked */ } };
  const copyValue = async (key: string, value: string) => {
    try { await navigator.clipboard.writeText(value); setCopiedKey(key); flash(t.copied); window.setTimeout(() => setCopiedKey(''), 1600); } catch { /* clipboard blocked */ }
  };
  const langSwitch = <LangSwitch locale={locale} onChange={changeLocale} label={t.language}/>;

  if (profile?.state === 'UNCLAIMED') return <ClaimForm token={token} serial={profile.serial || ''} locale={locale} onClaimed={setProfile}/>;
  if (missing) return <main className="doctor-profile-page bento" dir={dir} lang={locale}><header className="doctor-profile-top"><Brand/>{langSwitch}</header><section className="doctor-profile-error"><div className="error-code">404</div><h1>{t.missing}</h1><p>{t.missingHint}</p><Brand/></section></main>;
  if (!profile) return <main className="doctor-profile-page bento" dir={dir} lang={locale}><div className="profile-loading-state" role="status"><span className="brand-mark"><Stethoscope size={20}/></span><b>{t.loading}</b></div></main>;

  const displayName = locale === 'en' ? (profile.doctorNameEn || profile.doctorNameAr) : profile.doctorNameAr;
  const altName = locale === 'en' ? (profile.doctorNameEn ? profile.doctorNameAr : '') : profile.doctorNameEn;
  const portrait = profile.portraitData || null;
  const waHref = profile.whatsapp ? whatsappHref(profile.whatsapp) : '';
  const ex: ProfileExtras = { ...emptyExtras(), ...profile.extras };
  const hasHours = ex.hours.some((item) => item.open);
  // Booking priority: the doctor's own booking system → our booking page (needs working hours) → WhatsApp message → secretary phone.
  const booking = ex.bookingUrl ? ex.bookingUrl
    : hasHours ? `/c/${token}/book`
    : profile.whatsapp ? whatsappHref(profile.whatsapp, t.bookMessage(profile.doctorNameAr))
    : ex.bookingPhone ? `tel:${ex.bookingPhone}` : '';
  const now = clinicNow();
  const status = hasHours ? openStatus(ex.hours, now) : null;
  const statusText = !status ? '' : status.open
    ? `${t.openNow}${status.closesAt ? ` · ${t.closes} ${formatTime(status.closesAt, locale)}` : ''}`
    : `${t.closedNow}${status.next ? ` · ${t.opens} ${status.next.day === now.day ? t.today : status.next.day === (now.day + 1) % 7 ? t.tomorrow : DAYS[locale][status.next.day]} ${formatTime(status.next.from, locale)}` : ''}`;
  const week = DAY_ORDER.map((day) => ex.hours.find((item) => item.day === day) ?? { day, open: false, from: '', to: '' });
  const today = week.find((item) => item.day === now.day);
  const quick = [
    profile.phone && { key: 'call', label: t.call, href: `tel:${profile.phone}`, icon: <Phone/> },
    profile.whatsapp && { key: 'whatsapp', label: t.whatsapp, href: waHref, icon: <MessageCircle/> },
    profile.email && { key: 'email', label: t.email, href: `mailto:${profile.email}`, icon: <AtSign/> },
    profile.website && { key: 'website', label: t.website, href: profile.website, icon: <Globe2/> },
  ].filter(Boolean) as { key: string; label: string; href: string; icon: ReactNode }[];
  const details = [
    profile.phone && { key: 'phone', label: t.phoneLabel, value: profile.phone, href: `tel:${profile.phone}`, icon: <Phone/> },
    ex.bookingPhone && ex.bookingPhone !== profile.phone && { key: 'booking', label: t.bookingPhoneLabel, value: ex.bookingPhone, href: `tel:${ex.bookingPhone}`, icon: <CalendarCheck/> },
    profile.whatsapp && profile.whatsapp !== profile.phone && { key: 'wa', label: t.whatsapp, value: profile.whatsapp, href: waHref, icon: <MessageCircle/> },
    profile.email && { key: 'mail', label: t.emailLabel, value: profile.email, href: `mailto:${profile.email}`, icon: <AtSign/> },
    profile.clinicAddress && { key: 'address', label: t.addressLabel, value: profile.clinicAddress, href: profile.mapsUrl || '', icon: <MapPin/> },
    profile.website && { key: 'site', label: t.websiteLabel, value: profile.website.replace(/^https?:\/\//, '').replace(/\/$/, ''), href: profile.website, icon: <Globe2/> },
  ].filter(Boolean) as { key: string; label: string; value: string; href: string; icon: ReactNode }[];
  const external = (href: string) => href.startsWith('https://') ? { target: '_blank', rel: 'noreferrer' } : {};
  const consultation = ex.fees.consultation ? feeParts(ex.fees.consultation) : null;
  const place = profile.clinicAddress || '';
  const [placeMain, ...placeRest] = place.split(/[،,]/).map((part) => part.trim()).filter(Boolean);
  const showPlaceTile = Boolean(place || profile.mapsUrl);

  return <main className="doctor-profile-page bento has-dock" dir={dir} lang={locale} style={themeVars(ex.theme)}>
    <header className="doctor-profile-top"><Brand/>{langSwitch}</header>

    <div className="b-grid">
      <section className={`b-tile b-hero${portrait ? ' has-photo' : ''}`}>
        {portrait && <img className="b-portrait" src={portrait} alt={displayName}/>}
        <span className="b-kicker">{t.profile}</span>
        <h1 className="b-name">{displayName}</h1>
        {altName && <p className="b-alt"><bdi>{altName}</bdi></p>}
        <p className="b-sub">{[profile.specialty, ex.workplaces[0]].filter(Boolean).join(' · ')}</p>
        {status && <span className={`b-open${status.open ? ' is-open' : ''}`}><i/>{statusText}</span>}
        {/* Desktop: the main actions live in the hero instead of the floating dock (bento.css swaps them). */}
        <div className="b-hero-cta">
          {booking
            ? <a className="b-hero-book" href={booking} {...external(booking)}><CalendarCheck size={18}/><span>{t.book}</span></a>
            : <a className="b-hero-book" href={`/api/cards/${token}/vcf`}><ContactRound size={18}/><span>{t.save}</span></a>}
          {booking && <a className="b-hero-icon" href={`/api/cards/${token}/vcf`} aria-label={t.save} title={t.save}><ContactRound size={18}/></a>}
          <button type="button" className="b-hero-icon" onClick={() => setSheetOpen(true)} aria-label={t.shareTitle} title={t.shareTitle} aria-haspopup="dialog"><QrCode size={18}/></button>
        </div>
        <Stethoscope className="b-hero-mark" aria-hidden="true"/>
      </section>

      {consultation && <section className="b-tile b-fee" aria-label={t.consultation}>
        <small>{t.consultation}</small>
        <b className="b-big" dir="auto">{consultation.amount}</b>
        <small>{consultation.unit ? t.currency : ''}{ex.fees.followUp ? `${consultation.unit ? ' · ' : ''}${t.followUp} ${ex.fees.followUp}` : ''}</small>
      </section>}

      {hasHours && <section className="b-tile b-today" aria-label={t.hours}>
        <small>{t.today}</small>
        <div className="b-bars" aria-hidden="true">{week.map((item) => <span key={item.day} className={`${item.open ? 'is-on' : ''}${item.day === now.day ? ' is-today' : ''}`}/>)}</div>
        <b><bdi>{today?.open ? formatRange(today.from, today.to, locale) : t.dayOff}</bdi></b>
      </section>}

      {showPlaceTile && <a className="b-tile b-place" href={`/c/${token}/directions`}>
        <MapPin className="b-tile-icon" aria-hidden="true"/>
        <b dir="auto">{placeMain || t.addressLabel}</b>
        <small dir="auto">{placeRest.join('، ') || t.directions}</small>
        <span className="b-go"><Navigation size={14}/>{t.directions}</span>
      </a>}

      {ex.insurance.length > 0 && <section className="b-tile b-ins" aria-label={t.insuranceAll}>
        <ShieldCheck className="b-tile-icon" aria-hidden="true"/>
        <b dir="auto">{ex.insurance[0]}</b>
        <small>{ex.insurance.length > 1 ? t.moreCompanies(ex.insurance.length - 1) : t.insurance}</small>
      </section>}

      {quick.length > 0 && <nav className="b-tile b-wide b-actions" aria-label={t.contactNav}>
        {quick.map((item) => <a key={item.key} className="b-action" href={item.href} {...external(item.href)}><span className="b-action-icon">{item.icon}</span><span>{item.label}</span></a>)}
      </nav>}
    </div>

    {/* One column on phones; two or three balanced columns on wider screens (bento.css). */}
    <div className="b-more">

      {ex.services.length > 0 && <section className="b-tile b-wide"><h2>{t.services}</h2>
        <ul className="b-chips">{ex.services.map((item) => <li key={item} dir="auto">{item}</li>)}</ul>
      </section>}

      {hasHours && <section className="b-tile b-wide"><h2>{t.hours}</h2>
        <ul className="b-week">{week.map((item) => <li key={item.day} className={`${item.day === now.day ? 'is-today' : ''}${item.open ? '' : ' is-off'}`}>
          <span>{DAYS[locale][item.day]}</span>
          <span dir="ltr">{item.open ? <bdi>{formatTime(item.from, locale)} – {formatTime(item.to, locale)}</bdi> : <bdi>{t.dayOff}</bdi>}</span>
        </li>)}</ul>
        {ex.hoursNote && <p className="b-note" dir="auto"><Clock3 size={14}/>{ex.hoursNote}</p>}
      </section>}

      {(ex.insurance.length > 1 || ex.fees.consultation) && <section className="b-tile b-wide">
        {ex.insurance.length > 1 && <><h2>{t.insuranceAll}</h2><ul className="b-chips">{ex.insurance.map((item) => <li key={item} dir="auto"><ShieldCheck size={13}/>{item}</li>)}</ul></>}
        {ex.fees.consultation && <p className="b-note">{t.feeNote}</p>}
      </section>}

      {profile.bio && <section className="b-tile b-wide"><h2>{t.bio}</h2><p className="b-bio" dir="auto">{profile.bio}</p></section>}

      {ex.credentials.length > 0 && <section className="b-tile b-wide"><h2>{t.credentials}</h2>
        <ul className="b-list">{ex.credentials.map((item) => <li key={item}><GraduationCap size={16}/><span dir="auto">{item}</span></li>)}</ul>
      </section>}

      {ex.workplaces.length > 1 && <section className="b-tile b-wide"><h2>{t.workplaces}</h2>
        <ul className="b-list">{ex.workplaces.map((item) => <li key={item}><Hospital size={16}/><span dir="auto">{item}</span></li>)}</ul>
      </section>}

      {details.length > 0 && <section className="b-tile b-wide"><h2>{t.details}</h2>
        <ul className="b-rows">{details.map((row) => <li key={row.key}>
          {row.href
            ? <a className="b-row-main" href={row.href} {...external(row.href)}><span className="b-row-icon">{row.icon}</span><span className="b-row-text"><small>{row.label}</small><b dir="auto">{row.value}</b></span></a>
            : <div className="b-row-main"><span className="b-row-icon">{row.icon}</span><span className="b-row-text"><small>{row.label}</small><b dir="auto">{row.value}</b></span></div>}
          <button type="button" className={`b-copy${copiedKey === row.key ? ' is-done' : ''}`} onClick={() => void copyValue(row.key, row.value)} aria-label={`${t.copyValue} ${row.label}`}>{copiedKey === row.key ? <Check size={16}/> : <Copy size={16}/>}</button>
        </li>)}</ul>
      </section>}

    </div>
    <footer className="b-footer"><span>{t.powered}</span><span>{t.disclaimer}</span><a className="b-doctor-edit" href={`/c/${token}/edit`}>{t.doctorEdit}</a></footer>

    <div className="b-dock">
      {booking
        ? <a className="b-dock-main" href={booking} {...external(booking)}><CalendarCheck size={19}/><span>{t.book}</span>{booking.startsWith('/') && <ArrowUpLeft size={16} className="b-dock-arrow"/>}</a>
        : <a className="b-dock-main" href={`/api/cards/${token}/vcf`}><ContactRound size={19}/><span>{t.save}</span></a>}
      {booking && <a className="b-dock-icon" href={`/api/cards/${token}/vcf`} aria-label={t.save} title={t.save}><ContactRound size={19}/></a>}
      <button type="button" className="b-dock-icon" onClick={() => setSheetOpen(true)} aria-label={t.shareTitle} title={t.shareTitle} aria-haspopup="dialog"><QrCode size={19}/></button>
    </div>

    {sheetOpen && <div className="profile-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSheetOpen(false); }}>
      <div ref={sheetRef} className="profile-sheet" role="dialog" aria-modal="true" aria-labelledby="share-sheet-title">
        <button type="button" className="sheet-close" onClick={() => setSheetOpen(false)} aria-label={t.close}><X size={18}/></button>
        <h2 id="share-sheet-title">{t.shareTitle}</h2>
        <p>{t.shareHint}</p>
        <div className="sheet-qr">{qrData ? <img src={qrData} alt={`QR · ${displayName}`}/> : <span className="sheet-qr-loading"/>}</div>
        <b className="sheet-name">{displayName}</b>
        <div className="sheet-actions">
          <button type="button" className="sheet-primary" onClick={() => void share()}><Share2 size={17}/>{t.shareVia}</button>
          <button type="button" className="sheet-secondary" onClick={() => void copyLink()}><Link2 size={17}/>{t.copyLink}</button>
        </div>
      </div>
    </div>}
    {notice && <div role="status" className="profile-share-toast">{notice}</div>}
  </main>;
}
