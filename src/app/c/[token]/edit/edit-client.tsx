'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink, ImagePlus, KeyRound, LogOut, ShieldCheck, Trash2 } from 'lucide-react';
import { CONSENT_TEXT, CONSENT_TEXT_VERSION } from '@/lib/consent';
import { resizePortrait } from '@/lib/resize-portrait';
import type { ProfileExtras } from '@/lib/profile-extras';
import DoctorFields, { emptyBasic, emptyExtrasFields, extrasToFields, type BasicFields, type ExtrasFields } from '../doctor-fields';
import { Brand, LangSwitch, useLocale } from '../public-ui';
import '../profile.css';

type Editable = BasicFields & { serial: string; extras: ProfileExtras; portraitData: string | null; consentProfile: boolean; consentPhoto: boolean; profileStatus: 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED' };
const pick = (card: Editable): BasicFields => ({ doctorNameAr: card.doctorNameAr, doctorNameEn: card.doctorNameEn, specialty: card.specialty, phone: card.phone, whatsapp: card.whatsapp, email: card.email, clinicAddress: card.clinicAddress, mapsUrl: card.mapsUrl, website: card.website, bio: card.bio });

const copy = {
  ar: { kicker: 'تعديل بيانات الكارت', loginTitle: 'ادخل لتعديل بياناتك', loginHint: 'اكتب كود التعديل اللي وصلك من إدارة Doctor Cards أو اللي ظهر لك وقت تفعيل الكارت.', code: 'كود التعديل', codeHint: '8 حروف وأرقام، مثال: K7QM-3XPT', linkTitle: 'كود التعديل جاهز', linkHint: 'الكود اتحط تلقائيًا من الرابط. اضغط تأكيد الدخول وابدأ عدّل بياناتك.', confirm: 'تأكيد الدخول', enter: 'دخول', entering: 'جارٍ الدخول...', title: 'بياناتك', hint: 'أي تعديل بتحفظه بيظهر فورًا على صفحتك.', published: 'الصفحة منشورة', unpublished: 'الصفحة مخفية حاليًا — كلّم الإدارة لو عاوز تنشرها', draft: 'الصفحة هتتنشر أول ما تحفظ بموافقتك', photo: 'الصورة الشخصية', photoAdd: 'إضافة صورة', photoChange: 'تغيير الصورة', photoRemove: 'إزالة', save: 'حفظ التعديلات', saving: 'جارٍ الحفظ...', saved: 'اتحفظ — التعديلات ظهرت على صفحتك.', view: 'عرض صفحتي', logout: 'خروج', loading: 'جارٍ التحميل...', expired: 'انتهت الجلسة أو اتغيّر كود التعديل. ادخل تاني.' },
  en: { kicker: 'Edit card details', loginTitle: 'Sign in to edit your details', loginHint: 'Enter the edit code you received from Doctor Cards, or the one shown when you activated your card.', code: 'Edit code', codeHint: '8 letters and digits, e.g. K7QM-3XPT', linkTitle: 'Your edit code is ready', linkHint: 'The code was filled in from your link. Confirm to start editing your details.', confirm: 'Confirm sign-in', enter: 'Sign in', entering: 'Signing in...', title: 'Your details', hint: 'Every change you save shows on your page immediately.', published: 'Your page is live', unpublished: 'Your page is hidden — contact Doctor Cards to publish it', draft: 'Your page goes live as soon as you save with consent', photo: 'Profile photo', photoAdd: 'Add photo', photoChange: 'Change photo', photoRemove: 'Remove', save: 'Save changes', saving: 'Saving...', saved: 'Saved — the changes are live on your page.', view: 'View my page', logout: 'Sign out', loading: 'Loading...', expired: 'Your session ended or the edit code changed. Sign in again.' },
};

export default function EditClient({ token }: { token: string }) {
  const [locale, setLocale] = useLocale();
  const t = copy[locale]; const en = locale === 'en';
  const [phase, setPhase] = useState<'loading' | 'login' | 'edit'>('loading');
  const [code, setCode] = useState(''); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [busy, setBusy] = useState(false);
  const [fromLink, setFromLink] = useState(false);
  const [card, setCard] = useState<Editable | null>(null);
  const [form, setForm] = useState<BasicFields>(emptyBasic); const [extras, setExtras] = useState<ExtrasFields>(emptyExtrasFields);
  const [portrait, setPortrait] = useState<string | null>(null); const [consentPhoto, setConsentPhoto] = useState(false); const [consentProfile, setConsentProfile] = useState(false);

  const fill = (data: Editable) => {
    setCard(data); setForm(pick(data)); setExtras(extrasToFields(data.extras));
    setPortrait(data.portraitData); setConsentPhoto(data.consentPhoto); setConsentProfile(data.consentProfile);
  };
  const load = useCallback(async () => {
    const response = await fetch(`/api/cards/${token}/doctor`, { cache: 'no-store' });
    const data = await response.json().catch(() => null); // always drain the body, also for 401
    if (response.ok && data) { fill(data); setPhase('edit'); } else setPhase('login');
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  // Admin links carry the code in the fragment (#code=XXXX-XXXX): browsers never send it to the server, so it stays
  // out of request logs. It only pre-fills the form — signing in still takes the doctor's tap — and is then removed
  // from the address bar so it does not linger in history or screenshots.
  useEffect(() => {
    const match = /(?:^#|&)code=([A-Za-z0-9-]{8,12})/.exec(window.location.hash);
    if (!match) return;
    const raw = match[1].toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (raw.length === 8) { setCode(`${raw.slice(0, 4)}-${raw.slice(4)}`); setFromLink(true); }
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, []);

  const signIn = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const response = await fetch(`/api/cards/${token}/doctor`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'تعذر الدخول.');
      setCode(''); setFromLink(false); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'حدث خطأ غير متوقع.'); }
    finally { setBusy(false); }
  };
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(`/api/cards/${token}/doctor`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, extras, consentProfile, consentPhoto: Boolean(portrait) && consentPhoto, portraitData: portrait }) });
      const result = await response.json().catch(() => ({}));
      if (response.status === 401) { setPhase('login'); setError(t.expired); return; }
      if (!response.ok) throw new Error(result.error || 'تعذر الحفظ.');
      fill(result); setNotice(t.saved);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'حدث خطأ غير متوقع.'); }
    finally { setBusy(false); }
  };
  const pickPhoto = async (file?: File) => {
    if (!file) return; setError('');
    try { setPortrait(await resizePortrait(file)); setConsentPhoto(true); } catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر قراءة الصورة.'); }
  };
  const signOut = async () => { await fetch(`/api/cards/${token}/doctor`, { method: 'DELETE' }).then((response) => response.json()).catch(() => null); setCard(null); setNotice(''); setError(''); setPhase('login'); };

  const top = <header className="doctor-profile-top"><Brand/><LangSwitch locale={locale} onChange={setLocale} label={en ? 'Language' : 'اللغة'}/></header>;
  if (phase === 'loading') return <main className="doctor-profile-page" dir={en ? 'ltr' : 'rtl'} lang={locale}>{top}<p className="claim-hint" role="status">{t.loading}</p></main>;

  if (phase === 'login' || !card) return <main className="doctor-profile-page" dir={en ? 'ltr' : 'rtl'} lang={locale}>{top}<section className="claim-card">
    <span className="claim-kicker"><i/> {t.kicker}</span><h1>{fromLink ? t.linkTitle : t.loginTitle}</h1><p>{fromLink ? t.linkHint : t.loginHint}</p>
    <form className="claim-form" onSubmit={signIn}>
      <label className="claim-field claim-pin-field"><span>{t.code}</span><input dir="ltr" autoComplete="off" autoCapitalize="characters" spellCheck={false} required maxLength={12} value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="XXXX-XXXX"/><small className="claim-hint">{t.codeHint}</small></label>
      {error && <div className="claim-error" role="alert">{error}</div>}
      <button className="claim-submit" disabled={busy}>{busy ? t.entering : <><KeyRound size={17}/>{fromLink ? t.confirm : t.enter}</>}</button>
    </form>
  </section></main>;

  const status = card.profileStatus === 'PUBLISHED' ? t.published : card.profileStatus === 'UNPUBLISHED' ? t.unpublished : t.draft;
  return <main className="doctor-profile-page" dir={en ? 'ltr' : 'rtl'} lang={locale}>{top}<section className="claim-card doctor-edit">
    <span className="claim-kicker"><i/> {t.kicker} · <span dir="ltr">{card.serial}</span></span><h1>{t.title}</h1><p>{t.hint}</p>
    <p className={`edit-status ${card.profileStatus.toLowerCase()}`}>{status}</p>
    <form className="claim-form" onSubmit={save}>
      <DoctorFields locale={locale} form={form} onForm={(patch) => setForm({ ...form, ...patch })} extras={extras} onExtras={setExtras} moreOpen/>
      <div className="claim-field"><span>{t.photo}</span><div className="edit-photo">
        {portrait ? <img src={portrait} alt="" width={64} height={64}/> : <span className="edit-photo-empty"><ImagePlus size={20}/></span>}
        <label className="claim-secondary"><ImagePlus size={15}/>{portrait ? t.photoChange : t.photoAdd}<input type="file" accept="image/*" hidden onChange={(event) => { void pickPhoto(event.target.files?.[0]); event.target.value = ''; }}/></label>
        {portrait && <button type="button" className="claim-secondary" onClick={() => { setPortrait(null); setConsentPhoto(false); }}><Trash2 size={15}/>{t.photoRemove}</button>}
      </div></div>
      {portrait && <label className="claim-consent"><input type="checkbox" checked={consentPhoto} onChange={(event) => setConsentPhoto(event.target.checked)}/><ShieldCheck size={16}/><span>{CONSENT_TEXT.PHOTO}</span></label>}
      <label className="claim-consent"><input type="checkbox" checked={consentProfile} onChange={(event) => setConsentProfile(event.target.checked)}/><ShieldCheck size={16}/><span>{CONSENT_TEXT.PROFILE} <small className="claim-hint">v{CONSENT_TEXT_VERSION}</small></span></label>
      {error && <div className="claim-error" role="alert">{error}</div>}
      {notice && <div className="claim-success" role="status">{notice}</div>}
      <button className="claim-submit" disabled={busy}>{busy ? t.saving : <><Check size={17}/>{t.save}</>}</button>
      <div className="claim-done-actions"><a className="claim-secondary" href={`/c/${token}`} target="_blank" rel="noreferrer"><ExternalLink size={15}/>{t.view}</a><button type="button" className="claim-secondary" onClick={() => void signOut()}><LogOut size={15}/>{t.logout}</button></div>
    </form>
  </section></main>;
}
