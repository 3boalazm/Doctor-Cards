'use client';

import { ChevronDown } from 'lucide-react';
import { defaultHours, fullWeek, type ProfileExtras, type WorkingDay } from '@/lib/profile-extras';
import HoursEditor from '@/components/hours-editor';
import { DEFAULT_THEME, PROFILE_THEMES, type ThemeId } from '@/lib/themes';

// The doctor-facing profile fields, shared by card activation (claim) and later self-editing.
// List fields are edited one item per line and split server-side (sanitizeExtras).

export type BasicFields = { doctorNameAr: string; doctorNameEn: string; specialty: string; phone: string; whatsapp: string; email: string; clinicAddress: string; mapsUrl: string; website: string; bio: string };
export type ExtrasFields = { workplaces: string; bookingUrl: string; bookingPhone: string; hours: WorkingDay[]; hoursNote: string; services: string; credentials: string; fees: { consultation: string; followUp: string }; insurance: string; theme: ThemeId };

export const emptyBasic: BasicFields = { doctorNameAr: '', doctorNameEn: '', specialty: '', phone: '', whatsapp: '', email: '', clinicAddress: '', mapsUrl: '', website: '', bio: '' };
export const emptyExtrasFields = (): ExtrasFields => ({ workplaces: '', bookingUrl: '', bookingPhone: '', hours: defaultHours(), hoursNote: '', services: '', credentials: '', fees: { consultation: '', followUp: '' }, insurance: '', theme: DEFAULT_THEME });
export const extrasToFields = (extras: ProfileExtras): ExtrasFields => ({
  workplaces: extras.workplaces.join('\n'), bookingUrl: extras.bookingUrl, bookingPhone: extras.bookingPhone,
  hours: extras.hours.length ? fullWeek(extras.hours) : defaultHours(), hoursNote: extras.hoursNote,
  services: extras.services.join('\n'), credentials: extras.credentials.join('\n'), fees: { ...extras.fees }, insurance: extras.insurance.join('\n'), theme: extras.theme,
});

type Props = { locale: 'ar' | 'en'; form: BasicFields; onForm: (patch: Partial<BasicFields>) => void; extras: ExtrasFields; onExtras: (next: ExtrasFields) => void; moreOpen?: boolean };

export default function DoctorFields({ locale, form, onForm, extras, onExtras, moreOpen = false }: Props) {
  const en = locale === 'en';
  const field = (key: Exclude<keyof BasicFields, 'bio'>, label: string, placeholder: string, required = false, type = 'text') => <label className="claim-field"><span>{label}</span><input type={type} required={required} value={form[key]} onChange={(event) => onForm({ [key]: event.target.value })} placeholder={placeholder}/></label>;
  const area = (key: 'workplaces' | 'services' | 'credentials' | 'insurance', label: string, hint: string, placeholder: string) => <label className="claim-field"><span>{label}</span><textarea rows={2} value={extras[key]} onChange={(event) => onExtras({ ...extras, [key]: event.target.value })} placeholder={placeholder}/><small className="claim-hint">{hint}</small></label>;
  return <>
    <div className="claim-fields">{field('doctorNameAr', en ? 'Name in Arabic *' : 'اسم الدكتور بالعربي *', en ? 'Dr. Ahmed...' : 'د. أحمد محمود', true)}{field('doctorNameEn', en ? 'Name in English' : 'الاسم بالإنجليزي', 'Dr. Ahmed Mahmoud')}{field('specialty', en ? 'Specialty' : 'التخصص', en ? 'Cardiology' : 'التخصص')}{field('phone', en ? 'Phone' : 'رقم الهاتف', '+20 10 0000 0000', false, 'tel')}{field('whatsapp', 'WhatsApp', '+20 10 0000 0000', false, 'tel')}{field('email', en ? 'Email' : 'البريد الإلكتروني', 'doctor@example.com', false, 'email')}{field('clinicAddress', en ? 'Clinic address' : 'عنوان العيادة', en ? 'City, area' : 'المدينة، المنطقة')}{field('mapsUrl', 'Google Maps URL', 'https://maps.app.goo.gl/...')}{field('website', en ? 'Website' : 'الموقع الإلكتروني', 'https://example.com')}</div>
    <label className="claim-field"><span>{en ? 'Short bio' : 'نبذة قصيرة'}</span><textarea maxLength={500} rows={3} value={form.bio} onChange={(event) => onForm({ bio: event.target.value })}/></label>
    <fieldset className="theme-picker"><legend>{en ? 'Your page colour' : 'لون صفحتك'}<small className="claim-hint">{en ? 'Used on your profile, booking and directions pages' : 'بيتطبق على البروفايل وصفحة الحجز والاتجاهات'}</small></legend>
      <div className="theme-swatches">{PROFILE_THEMES.map((theme) => <label key={theme.id} className="theme-swatch" style={{ '--sw': theme.fill, '--sw-deep': theme.deep } as React.CSSProperties}>
        <input type="radio" name="profile-theme" value={theme.id} checked={extras.theme === theme.id} onChange={() => onExtras({ ...extras, theme: theme.id })}/>
        <span className="theme-dot" aria-hidden="true"/><span className="theme-name">{en ? theme.en : theme.ar}</span>
      </label>)}</div>
    </fieldset>
    <details className="claim-more" open={moreOpen || undefined}><summary><span>{en ? 'Booking, hours & credentials' : 'الحجز والمواعيد والمؤهلات'}<small>{en ? 'Optional — makes your page far more useful' : 'اختياري — بيخلي صفحتك وسيلة حجز فعلية'}</small></span><ChevronDown size={18}/></summary><div className="claim-more-body">
      {area('workplaces', en ? 'Hospital / workplace' : 'المستشفى أو جهة العمل', en ? 'One per line · up to 5' : 'جهة في كل سطر · حتى 5', en ? 'Kasr Al Ainy Hospital' : 'مستشفى القصر العيني')}
      <div className="claim-fields"><label className="claim-field"><span>{en ? 'Online booking link' : 'رابط الحجز الإلكتروني'}</span><input type="url" value={extras.bookingUrl} onChange={(event) => onExtras({ ...extras, bookingUrl: event.target.value })} placeholder="https://..."/></label><label className="claim-field"><span>{en ? 'Secretary / booking phone' : 'رقم السكرتارية / الحجز'}</span><input type="tel" value={extras.bookingPhone} onChange={(event) => onExtras({ ...extras, bookingPhone: event.target.value })} placeholder="+20 10 0000 0000"/></label></div>
      <div className="claim-fields"><label className="claim-field"><span>{en ? 'Consultation fee' : 'سعر الكشف'}</span><input maxLength={40} value={extras.fees.consultation} onChange={(event) => onExtras({ ...extras, fees: { ...extras.fees, consultation: event.target.value } })} placeholder={en ? 'EGP 500' : '500 ج.م'}/></label><label className="claim-field"><span>{en ? 'Follow-up fee' : 'سعر الإعادة'}</span><input maxLength={40} value={extras.fees.followUp} onChange={(event) => onExtras({ ...extras, fees: { ...extras.fees, followUp: event.target.value } })} placeholder={en ? 'EGP 250' : '250 ج.م'}/></label></div>
      {area('insurance', en ? 'Accepted insurance' : 'شركات التأمين والتعاقدات', en ? 'One per line · up to 20' : 'شركة في كل سطر · حتى 20', en ? 'AXA' : 'مصر للتأمين')}
      <div className="claim-field"><span>{en ? 'Working hours' : 'مواعيد العمل'}</span><HoursEditor locale={locale} value={extras.hours} onChange={(hours) => onExtras({ ...extras, hours })}/></div>
      <label className="claim-field"><span>{en ? 'Hours note' : 'ملاحظة على المواعيد'}</span><input maxLength={140} value={extras.hoursNote} onChange={(event) => onExtras({ ...extras, hoursNote: event.target.value })} placeholder={en ? 'By appointment only' : 'الكشف بالحجز المسبق'}/></label>
      {area('services', en ? 'Subspecialties & services' : 'التخصصات الدقيقة والخدمات', en ? 'One per line · up to 16' : 'خدمة في كل سطر · حتى 16', en ? 'Cardiac catheterization' : 'قسطرة قلبية')}
      {area('credentials', en ? 'Professional credentials' : 'المؤهلات العلمية', en ? 'One per line · accredited qualifications only' : 'مؤهل في كل سطر · المؤهلات الموثّقة والمعتمدة فقط', en ? 'MD Cardiology — Cairo University' : 'دكتوراه أمراض القلب — جامعة القاهرة')}
    </div></details>
  </>;
}
