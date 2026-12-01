'use client';

import { ArrowRight, CalendarCheck, MapPin, Navigation, Phone } from 'lucide-react';
import '../profile.css';
import '../bento.css';
import { clinicNow, openStatus } from '@/lib/profile-extras';
import type { PublicProfile } from '../public-profile';
import { Brand, LangSwitch, formatRange, useLocale, whatsappHref } from '../public-ui';
import { themeVars } from '@/lib/themes';

const copy = {
  ar: { back: 'البروفايل', title: 'الوصول للعيادة', mapTitle: 'خريطة موقع العيادة', noMap: 'العنوان غير متاح على الخريطة — استخدم زر الاتجاهات.', go: 'وصّلني', book: 'احجز', call: 'اتصال', fee: 'الكشف', today: 'النهارده', insurance: 'التأمين', closed: 'إجازة', open: 'مفتوح', shut: 'مغلق', language: 'اللغة', mapNote: 'الخريطة من Google Maps وبتفتح لما تدخل الصفحة دي بس.' },
  en: { back: 'Profile', title: 'Getting there', mapTitle: 'Clinic location map', noMap: 'No address on the map — use Directions.', go: 'Directions', book: 'Book', call: 'Call', fee: 'Consultation', today: 'Today', insurance: 'Insurance', closed: 'Closed', open: 'Open', shut: 'Closed', language: 'Language', mapNote: 'The map is served by Google Maps and only loads on this page.' },
};

export default function DirectionsClient({ token, profile }: { token: string; profile: PublicProfile }) {
  const [locale, changeLocale] = useLocale();
  const t = copy[locale];
  const ex = profile.extras;
  const name = locale === 'en' ? (profile.doctorNameEn || profile.doctorNameAr) : profile.doctorNameAr;
  const address = profile.clinicAddress.trim();
  const now = clinicNow();
  const hasHours = ex.hours.some((item) => item.open);
  const status = hasHours ? openStatus(ex.hours, now) : null;
  const today = ex.hours.find((item) => item.day === now.day);
  // Navigation: the doctor's own Maps link is exact; otherwise ask Google Maps to route to the written address.
  const navigate = profile.mapsUrl || (address ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}` : '');
  const mapEmbed = address ? `https://www.google.com/maps?q=${encodeURIComponent(address)}&output=embed&hl=${locale}` : '';
  const booking = ex.bookingUrl || (hasHours ? `/c/${token}/book` : profile.whatsapp ? whatsappHref(profile.whatsapp) : '');
  const call = ex.bookingPhone || profile.phone;

  return <main className="doctor-profile-page bento" dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale} style={themeVars(ex.theme)}>
    <header className="doctor-profile-top"><a className="b-back" href={`/c/${token}`}><ArrowRight size={16}/>{t.back}</a><LangSwitch locale={locale} onChange={changeLocale} label={t.language}/></header>
    <div className="b-page b-directions">
      <h1 className="sr-only">{t.title}</h1>
      {address && <div className="b-address-chip"><MapPin size={16}/><span dir="auto">{address}</span></div>}
      <div className="b-map">
        {mapEmbed
          ? <iframe title={t.mapTitle} src={mapEmbed} loading="lazy" referrerPolicy="no-referrer" allowFullScreen/>
          : <div className="b-map-empty">{t.noMap}</div>}
      </div>
      <section className="b-tile b-dir-info">
        <div className="b-mini">
          <span className="b-mini-avatar">{profile.portraitData ? <img src={profile.portraitData} alt=""/> : name.replace(/^\s*(د|Dr)\.?\/?\s*/i, '').charAt(0)}</span>
          <div style={{ flex: 1, minWidth: 0 }}><b>{name}</b><small>{profile.specialty}</small></div>
          {status && <span className={`b-open${status.open ? ' is-open' : ''}`} style={{ marginTop: 0 }}><i/>{status.open ? t.open : t.shut}</span>}
        </div>
        <div className="b-stats" style={{ marginTop: 10 }}>
          {ex.fees.consultation && <div className="b-stat"><small>{t.fee}</small><b dir="auto">{ex.fees.consultation}</b></div>}
          {hasHours && <div className="b-stat"><small>{t.today}</small><b><bdi>{today?.open ? formatRange(today.from, today.to, locale) : t.closed}</bdi></b></div>}
          {ex.insurance[0] && <div className="b-stat"><small>{t.insurance}</small><b dir="auto">{ex.insurance[0]}</b></div>}
        </div>
        <div className="b-row" style={{ marginTop: 10 }}>
          {navigate && <a className="b-btn b-btn-lime" href={navigate} target="_blank" rel="noreferrer"><Navigation size={17}/>{t.go}</a>}
          {booking && <a className="b-btn b-btn-ghost" href={booking} {...(booking.startsWith('https://') ? { target: '_blank', rel: 'noreferrer' } : {})}><CalendarCheck size={17}/>{t.book}</a>}
          {call && <a className="b-btn b-btn-ghost" style={{ flex: '0 0 50px', padding: 0 }} href={`tel:${call}`} aria-label={t.call}><Phone size={17}/></a>}
        </div>
      </section>
      {mapEmbed && <p className="b-note b-dir-note" style={{ justifyContent: 'center' }}>{t.mapNote}</p>}
      <div className="b-brand-row" style={{ display: 'flex', justifyContent: 'center', marginTop: 6 }}><Brand/></div>
    </div>
  </main>;
}
