'use client';

import { FormEvent, useState } from 'react';
import { Check, Copy, KeyRound, PencilLine, ShieldCheck, Stethoscope } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import { CONSENT_TEXT, CONSENT_TEXT_VERSION } from '@/lib/consent';
import DoctorFields, { emptyBasic, emptyExtrasFields, type BasicFields, type ExtrasFields } from './doctor-fields';

type ClaimProfile = { state?: 'ACTIVE' | 'UNCLAIMED'; doctorNameAr: string; doctorNameEn: string; specialty: string; phone: string; whatsapp: string; email: string; clinicAddress: string; mapsUrl: string; website: string; bio: string; portraitData?: string | null };
export default function ClaimForm({ token, serial, locale, onClaimed }: { token: string; serial: string; locale: 'ar' | 'en'; onClaimed: Dispatch<SetStateAction<ClaimProfile | null>> }) {
  const [form, setForm] = useState<BasicFields>(emptyBasic); const [consentProfile, setConsentProfile] = useState(false);
  const [extras, setExtras] = useState<ExtrasFields>(emptyExtrasFields);
  const [claimPin, setClaimPin] = useState(''); const [error, setError] = useState(''); const [saving, setSaving] = useState(false);
  const [editCode, setEditCode] = useState(''); const [copied, setCopied] = useState(false);
  const en = locale === 'en';
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const response = await fetch(`/api/cards/${token}/claim`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, consentProfile, extras, claimPin }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not claim this card.');
      if (typeof result.editCode === 'string') setEditCode(result.editCode); else await showProfile();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'حدث خطأ غير متوقع.'); }
    finally { setSaving(false); }
  };
  const showProfile = async () => {
    const profileResponse = await fetch(`/api/cards/${token}`, { cache: 'no-store' });
    if (!profileResponse.ok) { setError(en ? 'The card is active but the profile could not be loaded. Refresh the page.' : 'الكارت اتفعّل بس البروفايل ما اتحمّلش. حدّث الصفحة.'); return; }
    onClaimed(await profileResponse.json());
  };
  const copyCode = async () => { try { await navigator.clipboard.writeText(editCode); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* the code stays visible to write down */ } };
  const top = <header className="doctor-profile-top"><div className="profile-brand-lockup"><span className="brand-mark"><Stethoscope size={16}/></span><b>DOCTOR<span>CARDS</span></b></div><span className="claim-serial">{serial}</span></header>;

  if (editCode) return <main className="doctor-profile-page" dir={en ? 'ltr' : 'rtl'} lang={locale}>{top}<section className="claim-card claim-done">
    <span className="claim-kicker"><i/> {en ? 'CARD ACTIVATED' : 'تم التفعيل'}</span>
    <h1>{en ? 'Your card is live' : 'كارتك اتفعّل'}</h1>
    <p>{en ? 'This is your personal edit code. Keep it somewhere safe: you need it to update your profile later from any device. This device is already signed in.' : 'ده كود التعديل الخاص بيك. احتفظ بيه في مكان آمن، هتحتاجه عشان تعدّل بياناتك بعدين من أي جهاز. الجهاز ده مسجّل دخول بالفعل.'}</p>
    <div className="edit-code-box"><KeyRound size={18}/><b dir="ltr">{editCode}</b><button type="button" onClick={() => void copyCode()} aria-label={en ? 'Copy code' : 'نسخ الكود'}>{copied ? <Check size={16}/> : <Copy size={16}/>}<span>{copied ? (en ? 'Copied' : 'اتنسخ') : (en ? 'Copy' : 'نسخ')}</span></button></div>
    {error && <div className="claim-error" role="alert">{error}</div>}
    <div className="claim-done-actions"><a className="claim-secondary" href={`/c/${token}/edit`}><PencilLine size={16}/>{en ? 'Edit my details' : 'تعديل بياناتي'}</a><button type="button" className="claim-submit" onClick={() => void showProfile()}><Check size={17}/>{en ? 'View my profile' : 'عرض البروفايل'}</button></div>
  </section></main>;

  return <main className="doctor-profile-page" dir={en ? 'ltr' : 'rtl'} lang={locale}>{top}<section className="claim-card"><span className="claim-kicker"><i/> {en ? 'UNCLAIMED CARD' : 'كارت غير مفعّل'}</span><h1>{en ? 'Claim your doctor card' : 'فعّل كارتك التعريفي'}</h1><p>{en ? 'Add your public details and the activation PIN printed on your card. Your profile is published only after you confirm consent.' : 'أكمل بياناتك وكود التفعيل المطبوع على الكارت. البروفايل مش هيتنشر إلا بعد تأكيد موافقتك.'}</p><form onSubmit={submit} className="claim-form">
    <DoctorFields locale={locale} form={form} onForm={(patch) => setForm({ ...form, ...patch })} extras={extras} onExtras={setExtras}/>
    <label className="claim-field claim-pin-field"><span>{en ? 'Activation PIN *' : 'كود التفعيل *'}</span><input inputMode="numeric" pattern="[0-9]*" maxLength={6} autoComplete="off" required value={claimPin} onChange={(event) => setClaimPin(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" dir="ltr"/><small className="claim-hint">{en ? 'Printed on your card or handed to you at delivery. Required to prove this card reached you.' : 'الكود المطبوع على الكارت أو المستلم معه — مطلوب للتأكد إن الكارت وصلك أنت فعلًا.'}</small></label>
    <label className="claim-consent"><input type="checkbox" required checked={consentProfile} onChange={(event) => setConsentProfile(event.target.checked)}/><ShieldCheck size={16}/><span>{CONSENT_TEXT.PROFILE} <small className="claim-hint">v{CONSENT_TEXT_VERSION}</small></span></label>
    {error && <div className="claim-error" role="alert">{error}</div>}
    <button className="claim-submit" disabled={saving}>{saving ? (en ? 'Saving...' : 'جارٍ التفعيل...') : <><Check size={17}/>{en ? 'Claim and publish card' : 'تفعيل الكارت ونشر البروفايل'}</>}</button>
  </form></section></main>;
}
