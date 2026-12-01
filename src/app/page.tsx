'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { resizePortrait } from '@/lib/resize-portrait';
import { defaultHours, fullWeek, type ProfileExtras } from '@/lib/profile-extras';
import { CONSENT_TEXT_VERSION } from '@/lib/consent';
import { DEFAULT_THEME } from '@/lib/themes';
import { AUDIT_ACTION_LABELS } from '@/lib/audit';
import HoursEditor from '@/components/hours-editor';
import MedicalLineArt from '@/components/medical-line-art';
import { useDialog } from '@/components/use-dialog';
import './admin-theme.css';
import { Activity, ArrowDownLeft, ArrowLeft, ArrowUpRight, BadgeCheck, Ban, BarChart3, Check, ChevronLeft, ChevronRight, CircleHelp, Copy, CreditCard, Download, ExternalLink, FileOutput, Filter, Globe2, ImagePlus, KeyRound, LayoutDashboard, Plus, Pause, Pencil, Play, Printer, QrCode, Search, Send, ShieldCheck, ScrollText, Stethoscope, Trash2, Upload, UserPen, UserX, Users, X } from 'lucide-react';

type Card = {
  id: string; doctorNameAr: string; doctorNameEn: string; specialty: string; phone: string; whatsapp: string; email: string;
  clinicAddress: string; mapsUrl: string; website: string; bio: string; serial: string; token: string;
  edition: 'STANDARD' | 'LIMITED' | 'DEMO'; status: 'UNCLAIMED' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  profileStatus: 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED'; printStatus: 'NOT_PRINTED' | 'READY_FOR_PRINT' | 'PRINTED';
  distributionStatus: 'NOT_DISTRIBUTED' | 'DISTRIBUTED'; consentProfile: boolean; consentPhoto: boolean; hasClaimPin: boolean; hasDoctorAccess: boolean;
  portraitData: string | null; hasPortrait: boolean; createdAt: string; scans?: number; extras?: ProfileExtras;
};
type FormValues = Omit<Card, 'id' | 'serial' | 'token' | 'status' | 'distributionStatus' | 'profileStatus' | 'printStatus' | 'hasClaimPin' | 'hasDoctorAccess' | 'hasPortrait' | 'createdAt' | 'scans' | 'extras'> & { extras: ExtrasForm };
// List sections are edited as one-item-per-line text; the API splits and sanitizes them.
type ExtrasForm = Omit<ProfileExtras, 'workplaces' | 'credentials' | 'services' | 'insurance'> & { workplaces: string; credentials: string; services: string; insurance: string };
const toExtrasForm = (extras?: ProfileExtras): ExtrasForm => ({ workplaces: (extras?.workplaces ?? []).join('\n'), bookingUrl: extras?.bookingUrl ?? '', bookingPhone: extras?.bookingPhone ?? '', hours: extras?.hours?.length ? fullWeek(extras.hours) : defaultHours(), hoursNote: extras?.hoursNote ?? '', credentials: (extras?.credentials ?? []).join('\n'), services: (extras?.services ?? []).join('\n'), fees: { consultation: extras?.fees?.consultation ?? '', followUp: extras?.fees?.followUp ?? '' }, insurance: (extras?.insurance ?? []).join('\n'), theme: extras?.theme ?? DEFAULT_THEME });
const blank: FormValues = { doctorNameAr: '', doctorNameEn: '', specialty: '', phone: '', whatsapp: '', email: '', clinicAddress: '', mapsUrl: '', website: '', bio: '', edition: 'STANDARD', consentProfile: false, consentPhoto: false, portraitData: null, extras: toExtrasForm() };
const editionName = { STANDARD: 'Standard', LIMITED: 'Limited', DEMO: 'نسخة تجريبية' };
const profileStatusName = { DRAFT: 'مسودة', PUBLISHED: 'منشور', UNPUBLISHED: 'غير منشور' };
const printStatusName = { NOT_PRINTED: 'لم تُطبع', READY_FOR_PRINT: 'جاهزة للطباعة', PRINTED: 'مطبوعة' };
const PAGE_SIZE = 12;
type AdminIdentity = { name: string; username: string; role: 'OWNER' | 'OPERATOR' };
type AuditEntry = { id: string; at: string; actorName: string; action: string; cardSerial: string | null; details: string };
type Analytics = { totalCards: number; unclaimedCards: number; activeCards: number; suspendedCards: number; revokedCards: number; publishedCards: number; distributedCards: number; totalScans: number; scansThisMonth: number; monthly: { month: string; count: number }[]; topCards: { serial: string; name: string; scans: number }[] };
type TeamMember = { id: string; username: string; displayName: string; role: 'OWNER' | 'OPERATOR'; createdAt: string; disabledAt: string | null };
type RetentionStatus = { unavailable?: false; lastRunAt: string | null; lastRunDeleted: number | null; lastFailureAt: string | null; lastFailureKind: 'failed' | 'stuck' | null; stale: boolean; staleAfterHours: number } | { unavailable: true; stale: true };
type StatusInfo = { persistence: 'postgres' | 'local-json' | 'missing'; nodeEnv: string; cronConfigured: boolean; retention?: RetentionStatus | null };
const formatWhen = (iso: string) => new Date(iso).toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' });
/** Retention health for the overview banner: null when healthy (or not applicable), otherwise the warning to show. */
function retentionWarning(info: StatusInfo | null): { title: string; text: string } | null {
  if (!info || info.persistence !== 'postgres' || !info.retention) return null;
  if (info.retention.unavailable) return { title: 'تعذر قراءة حالة حذف سجلات المسح', text: 'لم يتمكن الخادم من قراءة سجل تشغيلات الحذف من قاعدة البيانات. راجع سجلات Vercel.' };
  const { lastRunAt, lastFailureAt, lastFailureKind, stale, staleAfterHours } = info.retention;
  if (!info.cronConfigured) return { title: 'حذف سجلات المسح المجدول لا يعمل', text: `CRON_SECRET غير مضبوط في بيئة الإنتاج، فيُرفض التشغيل اليومي ولا تُحذف سجلات المسح الأقدم من 60 يومًا.${lastRunAt ? ` آخر تشغيل ناجح: ${formatWhen(lastRunAt)}.` : ' لم يُسجَّل أي تشغيل ناجح بعد.'}` };
  if (lastFailureAt && (!lastRunAt || lastFailureAt > lastRunAt)) return { title: 'فشل آخر تشغيل لحذف سجلات المسح', text: `${lastFailureKind === 'stuck' ? 'تشغيل بدأ ولم يُسجَّل انتهاؤه' : 'آخر محاولة فاشلة'}: ${formatWhen(lastFailureAt)}. راجع سجل النشاط وسجلات Vercel.` };
  if (stale) return { title: 'حذف سجلات المسح متأخر', text: lastRunAt ? `آخر تشغيل ناجح منذ أكثر من ${staleAfterHours} ساعة (${formatWhen(lastRunAt)}). تحقق من Vercel → Cron Jobs.` : 'لم يُسجَّل أي تشغيل ناجح بعد. تحقق من Vercel → Cron Jobs بعد أول موعد مجدول (03:00 UTC).' };
  return null;
}

export default function Home() {
  const [cards, setCards] = useState<Card[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | Card['status']>('ALL');
  const [editionFilter, setEditionFilter] = useState<'ALL' | Card['edition']>('ALL');
  const [distributionFilter, setDistributionFilter] = useState<'ALL' | Card['distributionStatus']>('ALL');
  const [page, setPage] = useState(0);
  const [view, setView] = useState<'overview' | 'analytics' | 'activity' | 'team'>('overview');
  const [open, setOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState(0);
  const [publishOnSave, setPublishOnSave] = useState(false);
  const [publishChoice, setPublishChoice] = useState<'publish' | 'draft'>('publish');
  const [editSnapshot, setEditSnapshot] = useState<Card | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importResult, setImportResult] = useState<{ created: number; serials: string[]; errors: { row: number; reason: string }[] } | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [pinsModal, setPinsModal] = useState<{ title: string; entries: { serial: string; pin: string }[] } | null>(null);
  const [accessModal, setAccessModal] = useState<{ serial: string; code: string; link: string; name: string } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkCount, setBulkCount] = useState(8);
  const [editing, setEditing] = useState<Card | null>(null);
  const [form, setForm] = useState<FormValues>(blank);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [noticeKind, setNoticeKind] = useState<'success' | 'error'>('success');
  const notify = (message: string, kind: 'success' | 'error' = 'success') => { setNotice(message); setNoticeKind(kind); window.setTimeout(() => setNotice(''), 4000); };
  const [qr, setQr] = useState<{ data: string; svg: string; url: string; name: string; serial: string } | null>(null);
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [admin, setAdmin] = useState<AdminIdentity | null>(null);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [statusInfo, setStatusInfo] = useState<StatusInfo | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [teamForm, setTeamForm] = useState({ username: '', displayName: '', password: '', role: 'OPERATOR' as 'OWNER' | 'OPERATOR' });
  const [teamError, setTeamError] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const bulkDialog = useDialog<HTMLFormElement>(bulkOpen, () => setBulkOpen(false));
  const importDialog = useDialog<HTMLDivElement>(importOpen, () => setImportOpen(false));
  const pinsDialog = useDialog<HTMLDivElement>(Boolean(pinsModal), () => setPinsModal(null));
  const accessDialog = useDialog<HTMLDivElement>(Boolean(accessModal), () => setAccessModal(null));
  const wizardDialog = useDialog<HTMLFormElement>(open, () => setOpen(false));
  const qrDialog = useDialog<HTMLDivElement>(Boolean(qr), () => setQr(null));
  // Card popup: the table row stays simple; every action lives here with its label.
  const [panelToken, setPanelToken] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const panelCard = panelToken ? cards.find((card) => card.token === panelToken) ?? null : null;
  const openPanel = (card: Card) => { setDeleteOpen(false); setDeleteText(''); setPanelToken(card.token); };
  const closePanel = () => { setPanelToken(null); setDeleteOpen(false); setDeleteText(''); };
  const panelDialog = useDialog<HTMLDivElement>(Boolean(panelCard), closePanel);
  // Booking requests from patients for the open card (newest first).
  const [panelBookings, setPanelBookings] = useState<{ code: string; patientName: string; patientPhone: string; date: string; time: string; note: string; createdAt: string }[] | null>(null);
  useEffect(() => {
    setPanelBookings(null);
    if (!panelToken) return;
    let alive = true;
    void fetch(`/api/cards/${panelToken}/bookings`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : [])).then((list) => { if (alive) setPanelBookings(Array.isArray(list) ? list : []); }).catch(() => { if (alive) setPanelBookings([]); });
    return () => { alive = false; };
  }, [panelToken]);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/cards', { cache: 'no-store' });
      if (response.status === 401) { setAuthenticated(false); return; }
      if (!response.ok) throw new Error('bad response');
      setCards(await response.json());
    } catch { notify('تعذر الاتصال بالخادم.', 'error'); }
    finally { setLoading(false); }
  }, []);
  const loadStatus = useCallback(async () => {
    try { const response = await fetch('/api/status', { cache: 'no-store' }); if (response.ok) setStatusInfo(await response.json()); } catch { /* banner simply stays hidden */ }
  }, []);
  useEffect(() => {
    void fetch('/api/auth').then((r) => r.json()).then((result) => {
      setAuthenticated(Boolean(result.authenticated));
      setAdmin(result.admin ?? null);
      if (result.authenticated) { void load(); void loadStatus(); } else setLoading(false);
    }).catch(() => { setAuthenticated(false); setLoading(false); });
  }, [load, loadStatus]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => { setPage(0); }, [query, statusFilter, editionFilter, distributionFilter]);

  const signIn = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError('');
    const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
    const result = await response.json().catch(() => null);
    if (!response.ok) { setError(result?.error || 'تعذر تسجيل الدخول.'); return; }
    setAuthenticated(true); setAdmin(result?.admin ?? null); setPassword(''); setLoading(true); await load(); void loadStatus();
  };
  const signOut = async () => { await fetch('/api/auth', { method: 'DELETE' }); setAuthenticated(false); setAdmin(null); setCards([]); };

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return cards.filter((card) => {
      if (statusFilter !== 'ALL' && card.status !== statusFilter) return false;
      if (editionFilter !== 'ALL' && card.edition !== editionFilter) return false;
      if (distributionFilter !== 'ALL' && card.distributionStatus !== distributionFilter) return false;
      if (!needle) return true;
      const haystack = [card.doctorNameAr, card.doctorNameEn, card.serial, card.specialty, card.phone, card.whatsapp, card.email, card.clinicAddress].join(' ').toLowerCase();
      return needle.split(/\s+/).every((part) => haystack.includes(part));
    });
  }, [cards, query, statusFilter, editionFilter, distributionFilter]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const paged = filtered.slice(currentPage * PAGE_SIZE, currentPage * PAGE_SIZE + PAGE_SIZE);
  const totalScans = cards.reduce((sum, card) => sum + (card.scans ?? 0), 0);
  const activeCount = cards.filter((card) => card.status === 'ACTIVE').length;
  const publishedCount = cards.filter((card) => card.status === 'ACTIVE' && card.profileStatus === 'PUBLISHED').length;

  const showQr = async (card: Card) => {
    const url = `${window.location.origin}/c/${card.token}`;
    const options = { width: 480, margin: 4, errorCorrectionLevel: 'Q' as const, color: { dark: '#080710', light: '#ffffff' } };
    const [data, svg] = await Promise.all([QRCode.toDataURL(url, options), QRCode.toString(url, { ...options, type: 'svg' })]);
    setQr({ data, svg, url, name: card.doctorNameAr || card.serial, serial: card.serial });
  };
  const openCreate = () => { setError(''); setEditing(null); setEditSnapshot(null); setForm(blank); setWizardStep(0); setPublishChoice('publish'); setPublishOnSave(false); setOpen(true); };
  const openEdit = async (card: Card) => {
    setEditing(card); setEditSnapshot(card); setError(''); setWizardStep(0); setPublishOnSave(card.profileStatus !== 'PUBLISHED');
    setForm({ doctorNameAr: card.doctorNameAr, doctorNameEn: card.doctorNameEn, specialty: card.specialty, phone: card.phone, whatsapp: card.whatsapp, email: card.email, clinicAddress: card.clinicAddress, mapsUrl: card.mapsUrl, website: card.website, bio: card.bio, edition: card.edition, consentProfile: card.consentProfile, consentPhoto: card.consentPhoto, portraitData: card.portraitData ?? null, extras: toExtrasForm(card.extras) });
    setOpen(true);
    // List responses strip portrait bytes; fetch the admin view to recover the stored portrait.
    try {
      const response = await fetch(`/api/cards/${card.token}?mode=admin`, { cache: 'no-store' });
      if (response.ok) { const full = await response.json(); setForm((current) => ({ ...current, portraitData: full.portraitData ?? current.portraitData })); }
    } catch { /* preview simply stays empty */ }
  };
  const submitWizard = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError(''); setSaving(true);
    try {
      const publish = editing ? undefined : (publishChoice === 'publish' && form.consentProfile);
      const response = await fetch(editing ? `/api/cards/${editing.token}` : '/api/cards', { method: editing ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, ...(publish === undefined ? {} : { publish }) }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'تعذر حفظ البيانات');
      // Optional publish step for existing drafts handled after the details save.
      if (editing && publishOnSave && form.consentProfile) {
        const publishResponse = await fetch(`/api/cards/${editing.token}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set-profile-status', profileStatus: 'PUBLISHED' }) });
        if (!publishResponse.ok) notify('تم حفظ التعديلات لكن تعذر النشر — تأكد من موافقة البروفايل.', 'error');
      }
      setForm(blank); setOpen(false); setEditing(null); setEditSnapshot(null); await load();
      notify(editing ? 'تم حفظ التعديلات والنشر حسب الحالة.' : publish ? 'اتعمل بروفايل وكارت QR منشور.' : 'اتحفظت البيانات كمسودة — انشرها من جدول الكروت عند المراجعة.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'حدث خطأ غير متوقع.'); }
    finally { setSaving(false); }
  };
  const copy = async (value: string, message = 'تم نسخ الرابط.') => { try { await navigator.clipboard.writeText(value); notify(message); } catch { notify('تعذر نسخ الرابط؛ تحقق من صلاحية الحافظة.', 'error'); } };
  const downloadQr = (format: 'png' | 'svg') => {
    if (!qr) return;
    const link = document.createElement('a');
    link.href = format === 'png' ? qr.data : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.svg)}`;
    link.download = `${qr.serial}.${format}`; link.click();
  };
  const generateBlankCards = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const response = await fetch('/api/cards/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ count: bulkCount }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'تعذر توليد الكروت.');
      setBulkOpen(false); await load();
      setPinsModal({ title: `أكواد تفعيل ${result.cards.length} كارت — احفظها الآن`, entries: result.cards.map((card: Card & { claimPin: string }) => ({ serial: card.serial, pin: card.claimPin })) });
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'حدث خطأ غير متوقع.'); }
    finally { setSaving(false); }
  };
  const resetPin = async (card: Card) => {
    if (!window.confirm(`توليد كود تفعيل جديد للكارت ${card.serial}؟ الكود القديم هيتلغى فورًا.`)) return;
    const response = await fetch(`/api/cards/${card.token}/pin`, { method: 'POST' });
    const result = await response.json().catch(() => null);
    if (!response.ok) { notify(result?.error || 'تعذر توليد الكود.', 'error'); return; }
    setPinsModal({ title: `كود التفعيل الجديد — ${result.serial}`, entries: [{ serial: result.serial, pin: result.pin }] });
    await load();
  };
  const grantDoctorAccess = async (card: Card) => {
    if (card.hasDoctorAccess && !window.confirm(`إصدار كود تعديل جديد للكارت ${card.serial}؟ الكود القديم هيتلغى والدكتور هيخرج من أي جهاز داخل بيه.`)) return;
    const response = await fetch(`/api/cards/${card.token}/doctor-access`, { method: 'POST' });
    const result = await response.json().catch(() => null);
    if (!response.ok) { notify(result?.error || 'تعذر إصدار كود التعديل.', 'error'); return; }
    // The code rides in the URL fragment, which browsers never send to the server (see edit-client.tsx).
    setAccessModal({ serial: result.serial, code: result.code, link: `${window.location.origin}/c/${card.token}/edit#code=${result.code}`, name: card.doctorNameAr });
    await load();
  };
  const revokeDoctorAccess = async (card: Card) => {
    if (!window.confirm(`سحب صلاحية التعديل من دكتور الكارت ${card.serial}؟ الكود هيبطل يشتغل فورًا.`)) return;
    const response = await fetch(`/api/cards/${card.token}/doctor-access`, { method: 'DELETE' });
    const result = await response.json().catch(() => null);
    if (!response.ok) { notify(result?.error || 'تعذر سحب الصلاحية.', 'error'); return; }
    await load(); notify('اتسحبت صلاحية التعديل من الدكتور.');
  };
  const cardAction = async (card: Card, body: Record<string, unknown>, successMessage: string) => {
    try {
      const response = await fetch(`/api/cards/${card.token}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const payload = await response.json().catch(() => null);
      if (!response.ok) { notify(payload?.error || 'تعذر تحديث الكارت.', 'error'); return; }
      await load(); notify(successMessage);
    } catch { notify('حصل خطأ أثناء تحديث الكارت.', 'error'); }
  };
  const revokeCardAction = (card: Card) => {
    if (!window.confirm(`إلغاء الكارت ${card.serial} نهائيًا؟\n\nهيختفي البروفايل من الرابط فورًا ولا يمكن التراجع. سجلات الموافقات والمسح تفضل محفوظة للتدقيق.`)) return;
    void cardAction(card, { action: 'revoke' }, 'تم إلغاء الكارت نهائيًا.');
  };
  const confirmDelete = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!panelCard) return;
    setDeleting(true);
    try {
      const response = await fetch(`/api/cards/${panelCard.token}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmSerial: deleteText }) });
      const payload = await response.json().catch(() => null);
      if (!response.ok) { notify(payload?.error || 'تعذر حذف الكارت.', 'error'); return; }
      closePanel(); await load(); notify(`اتحذف الكارت ${payload.serial} نهائيًا.`);
    } catch { notify('حصل خطأ أثناء حذف الكارت.', 'error'); }
    finally { setDeleting(false); }
  };
  const exportCsv = async () => {
    try {
      const response = await fetch('/api/export');
      if (!response.ok) { notify('تعذر تصدير البيانات.', 'error'); return; }
      const blob = await response.blob(); const url = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href = url; link.download = 'doctor-cards.csv'; link.click(); URL.revokeObjectURL(url); notify('تم تنزيل ملف CSV.');
    } catch { notify('تعذر الاتصال أثناء تصدير البيانات.', 'error'); }
  };
  const importCsv = async (file?: File) => {
    if (!file) return;
    setImportBusy(true); setImportResult(null);
    try {
      const csv = await file.text();
      const response = await fetch('/api/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv }) });
      const result = await response.json();
      if (!response.ok) { notify(result?.error || 'تعذر الاستيراد.', 'error'); return; }
      setImportResult(result);
      await load();
      notify(`اتستورد ${result.created} كارت كمسودات — راجعها وانشرها من الجدول.`);
    } catch { notify('تعذر قراءة الملف.', 'error'); }
    finally { setImportBusy(false); }
  };
  const downloadPinsCsv = () => {
    if (!pinsModal) return;
    const csv = '\uFEFF' + ['السيريال,كود التفعيل', ...pinsModal.entries.map((entry) => `${entry.serial},${entry.pin}`)].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = 'activation-pins.csv'; link.click(); URL.revokeObjectURL(url);
  };
  const toggleView = (next: typeof view) => {
    setView(next);
    if (next === 'analytics') void fetch('/api/analytics').then((r) => r.ok ? r.json() : null).then(setAnalytics).catch(() => undefined);
    if (next === 'activity') void fetch('/api/audit?limit=120').then((r) => r.ok ? r.json() : []).then(setAudit).catch(() => undefined);
    if (next === 'team') void fetch('/api/admins').then((r) => r.ok ? r.json() : []).then(setTeam).catch(() => undefined);
  };
  const createTeamMember = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setTeamError('');
    const response = await fetch('/api/admins', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(teamForm) });
    const result = await response.json().catch(() => null);
    if (!response.ok) { setTeamError(result?.error || 'تعذر إضافة المستخدم.'); return; }
    setTeamForm({ username: '', displayName: '', password: '', role: 'OPERATOR' });
    void fetch('/api/admins').then((r) => r.json()).then(setTeam);
    notify(`اتضاف المستخدم ${result.username}.`);
  };
  const toggleTeamMember = async (member: TeamMember) => {
    const response = await fetch('/api/admins', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: member.id, disabled: !member.disabledAt }) });
    const result = await response.json().catch(() => null);
    if (!response.ok) { notify(result?.error || 'تعذر تحديث المستخدم.', 'error'); return; }
    void fetch('/api/admins').then((r) => r.json()).then(setTeam);
    notify(member.disabledAt ? 'اتعاد تفعيل المستخدم.' : 'اتوقف المستخدم.');
  };
  const uploadPortrait = async (file?: File) => {
    if (!file) return;
    setError('');
    try { const portraitData = await resizePortrait(file); setForm((current) => ({ ...current, portraitData })); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر تجهيز الصورة.'); }
  };
  const setExtra = (patch: Partial<ExtrasForm>) => setForm((current) => ({ ...current, extras: { ...current.extras, ...patch } }));
  const managerInitial = (admin?.name || 'م').trim().slice(0, 1);

  const loginScreen = <main className="login-screen"><MedicalLineArt className="admin-art login-art"/><div className="login-card"><div className="brand-mark"><Stethoscope size={21}/></div><h1>Doctor Cards</h1><p>سجّل الدخول بحسابك الإداري.</p><form onSubmit={signIn}><label>اسم المستخدم<input autoFocus autoComplete="username" dir="ltr" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="admin"/></label><label>كلمة المرور<input autoComplete="current-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="أدخل كلمة المرور"/></label>{error && <div className="form-error" role="alert">{error}</div>}<button className="primary-button">دخول لوحة الإدارة</button></form><small>الدخول للمصرّح لهم فقط — كل عملية بتتسجل في سجل النشاط.</small></div></main>;
  if (authenticated === null) return loginScreen;
  if (!authenticated) return loginScreen;

  const isOwner = admin?.role === 'OWNER';
  const wizardSteps = ['الأساسية', 'التواصل والمكان', 'الخدمات والحجز', 'المراجعة والنشر'];

  return <main className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><Stethoscope size={21}/><span className="brand-dot"/></div><div><strong>DOCTOR<span>CARDS</span></strong><small>إدارة الكروت الذكية</small></div></div>
      <div className="nav-label">القائمة الرئيسية</div>
      <nav className="nav-list">
        <button className={`nav-item${view === 'overview' ? ' active' : ''}`} aria-label="نظرة عامة" title="نظرة عامة" aria-current={view === 'overview' ? 'page' : undefined} onClick={() => toggleView('overview')}><LayoutDashboard size={18}/><span>نظرة عامة</span></button>
        <button className={`nav-item${view === 'analytics' ? ' active' : ''}`} aria-label="التحليلات" title="التحليلات" aria-current={view === 'analytics' ? 'page' : undefined} onClick={() => toggleView('analytics')}><BarChart3 size={18}/><span>التحليلات</span></button>
        <button className={`nav-item${view === 'activity' ? ' active' : ''}`} aria-label="سجل النشاط" title="سجل النشاط" aria-current={view === 'activity' ? 'page' : undefined} onClick={() => toggleView('activity')}><ScrollText size={18}/><span>سجل النشاط</span></button>
        {isOwner && <button className={`nav-item${view === 'team' ? ' active' : ''}`} aria-label="المستخدمون" title="المستخدمون" aria-current={view === 'team' ? 'page' : undefined} onClick={() => toggleView('team')}><Users size={18}/><span>المستخدمون</span></button>}
      </nav>
      <div className="side-bottom">
        <div className="help-card"><div className="help-icon"><CircleHelp size={16}/></div><b>محتاج مساعدة؟</b><p>راجع دليل التشغيل وسير حياة الكارت من التوثيق.</p><a href="https://github.com/3boalazm/Doctor-Cards/blob/main/docs/audit-remediation.md" target="_blank" rel="noreferrer">افتح دليل التشغيل <ArrowLeft size={14}/></a></div>
        <div className="user-profile"><div className="user-avatar">{managerInitial}</div><div className="user-copy"><b>{admin?.name ?? 'مدير النظام'}</b><small>{admin?.role === 'OWNER' ? 'مالك · OWNER' : 'مسؤول عمليات · OPERATOR'}</small></div><button type="button" className="logout-button" onClick={() => void signOut()} title="تسجيل الخروج"><ArrowLeft size={16}/></button></div>
      </div>
    </aside>

    <section className="main-area">
      <MedicalLineArt className="admin-art"/>
      <header className="topbar"><div className="breadcrumb"><span>مساحة العمل</span><span className="crumb-sep">/</span><b>{view === 'overview' ? 'نظرة عامة' : view === 'analytics' ? 'التحليلات' : view === 'activity' ? 'سجل النشاط' : 'المستخدمون'}</b></div><div className="top-actions">{statusInfo && <span className={`environment ${statusInfo.persistence === 'postgres' ? 'env-prod' : statusInfo.persistence === 'missing' ? 'env-missing' : 'env-local'}`}><i/> {statusInfo.persistence === 'postgres' ? 'PostgreSQL متصل' : statusInfo.persistence === 'missing' ? 'قاعدة البيانات غير مضبوطة' : 'تخزين محلي — تطوير'}</span>}<div className="top-avatar">{managerInitial}</div><button type="button" className="top-logout" aria-label="خروج" onClick={() => void signOut()}><ArrowLeft size={14}/><span>خروج</span></button></div></header>

      {view === 'overview' && <div className="content">
        <div className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-line"/> مركز إدارة الكروت</div><h1>مرحبًا، {admin?.name ?? 'مدير النظام'} <span>👋</span></h1><p className="subheading">نظرة سريعة على بروفايلات الدكاترة والكروت الصادرة.</p></div><button className="primary-button" onClick={openCreate}><Plus size={18}/> إضافة دكتور</button></div>
        {statusInfo?.persistence === 'postgres'
          ? <div className="prototype-note ok"><span className="note-mark"><ShieldCheck size={16}/></span><div><b>قاعدة البيانات متصلة</b><span>البيانات تُحفظ في PostgreSQL مع سجل نشاط كامل للموافقات والطباعة والتسليم.</span></div></div>
          : statusInfo?.persistence === 'missing'
            ? <div className="prototype-note warn"><span className="note-mark"><Activity size={16}/></span><div><b>قاعدة البيانات غير مضبوطة على هذا النشر</b><span>لا يوجد POSTGRES_URL / DATABASE_URL في هذه البيئة، لذلك يرفض النظام الحفظ بدل أن يفقد البيانات في ملف مؤقت.</span></div></div>
            : <div className="prototype-note"><span className="note-mark"><Activity size={16}/></span><div><b>تخزين محلي للتطوير</b><span>البيانات على هذا الجهاز فقط. لا تدخل بيانات حقيقية (أطباء حقيقيين) قبل ضبط POSTGRES_URL / DATABASE_URL في بيئة الإنتاج.</span></div></div>}
        {(() => { const warning = retentionWarning(statusInfo); return warning && <div className="prototype-note warn" role="status"><span className="note-mark"><Activity size={16}/></span><div><b>{warning.title}</b><span>{warning.text}</span></div></div>; })()}
        <div className="stats-grid">
          <Stat icon={<Users size={18}/>} label="إجمالي الكروت" value={String(cards.length).padStart(2, '0')} hint="كل الإصدارات" tone="mint"/>
          <Stat icon={<BadgeCheck size={18}/>} label="بروفايلات منشورة" value={String(publishedCount).padStart(2, '0')} hint="متاحة عبر QR" tone="blue"/>
          <Stat icon={<Activity size={18}/>} label="مرات المسح" value={totalScans.toLocaleString('en-US')} hint="إجمالي محفوظ" tone="orange"/>
          <Stat icon={<CreditCard size={18}/>} label="نسخ تجريبية" value={String(cards.filter((card) => card.edition === 'DEMO').length).padStart(2, '0')} hint="Demo cards" tone="violet"/>
        </div>
        <div className="section-heading" id="cards"><div><h2>الأطباء والكروت</h2><p>إدارة بيانات البروفايل، معاينة QR، وحالة كل كارت.</p></div><div className="section-buttons"><button className="secondary-button" onClick={() => { setError(''); setBulkOpen(true); }}><Plus size={15}/> توليد كروت فارغة</button><button className="secondary-button" onClick={() => { setError(''); setImportResult(null); setImportOpen(true); }}><Upload size={15}/> استيراد CSV</button><button className="secondary-button" onClick={() => void exportCsv()}><Download size={16}/> تصدير CSV</button></div></div>
        <div className="table-card"><div className="table-toolbar"><div className="search-box"><Search size={17}/><input ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ابحث بالاسم أو التخصص أو الهاتف أو السيريال..."/><kbd>⌘ K</kbd></div><div className="toolbar-actions"><label className="filter-select"><Filter size={14}/><select aria-label="تصفية حسب حالة الكارت" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}><option value="ALL">كل الحالات</option><option value="UNCLAIMED">غير مفعّل</option><option value="ACTIVE">نشط</option><option value="SUSPENDED">موقوف</option><option value="REVOKED">ملغى نهائيًا</option></select></label><label className="filter-select edition-filter"><select aria-label="تصفية حسب الإصدار" value={editionFilter} onChange={(e) => setEditionFilter(e.target.value as typeof editionFilter)}><option value="ALL">كل الإصدارات</option><option value="STANDARD">Standard</option><option value="LIMITED">Limited</option><option value="DEMO">تجريبي</option></select></label><label className="filter-select"><select aria-label="تصفية حسب التوزيع" value={distributionFilter} onChange={(e) => setDistributionFilter(e.target.value as typeof distributionFilter)}><option value="ALL">كل التوزيع</option><option value="NOT_DISTRIBUTED">غير موزع</option><option value="DISTRIBUTED">تم التسليم</option></select></label></div></div>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="جدول الأطباء والكروت"><table className="cards-table"><thead><tr><th className="doctor-col">الدكتور</th><th>السيريال</th><th>الحالة</th><th>المسح</th><th><span className="sr-only">فتح الكارت</span></th></tr></thead><tbody>
            {loading ? <tr><td colSpan={5} className="empty-row">جارٍ تحميل البيانات...</td></tr> : paged.length ? paged.map((card) => <tr key={card.id} className={`card-row${card.status === 'REVOKED' ? ' row-revoked' : ''}`} onClick={() => openPanel(card)}><td><button type="button" className="row-open" data-card-open={card.token} aria-haspopup="dialog" onClick={(event) => { event.stopPropagation(); openPanel(card); }}><span className={`doctor-avatar ${card.edition.toLowerCase()}`}>{card.doctorNameAr.trim().slice(0, 1) || '—'}</span><span className="row-open-text"><b>{card.doctorNameAr || (card.status === 'UNCLAIMED' ? 'كارت غير مفعّل' : '—')}</b><small>{card.specialty || (card.status === 'UNCLAIMED' ? 'يمكن تفعيله من خلال QR' : 'تخصص غير محدد')}</small></span></button></td><td><span className="serial">{card.serial}</span></td><td><div className="row-tags"><span className={`status-tag ${card.status.toLowerCase()}`}><i/> {card.status === 'ACTIVE' ? 'نشط' : card.status === 'SUSPENDED' ? 'موقوف' : card.status === 'REVOKED' ? 'ملغى' : 'غير مفعّل'}</span><span className={`profile-tag ${card.profileStatus.toLowerCase()}`}><i/> {profileStatusName[card.profileStatus]}</span></div></td><td><span className="scan-count"><Activity size={14}/>{card.scans ?? 0}</span></td><td className="row-chevron" aria-hidden="true"><ChevronLeft size={17}/></td></tr>) : <tr><td colSpan={5}><div className="empty-state"><div className="empty-icon"><Stethoscope size={22}/></div><b>{query || statusFilter !== 'ALL' || editionFilter !== 'ALL' || distributionFilter !== 'ALL' ? 'مفيش نتائج مطابقة' : 'لسه مفيش كروت هنا'}</b><span>{query || statusFilter !== 'ALL' || editionFilter !== 'ALL' || distributionFilter !== 'ALL' ? 'غيّر البحث أو الفلاتر وجرب تاني.' : 'ابدأ بإضافة أول دكتور أو ولّد كروت فارغة.'}</span>{!query && statusFilter === 'ALL' && editionFilter === 'ALL' && distributionFilter === 'ALL' && <button className="text-button" onClick={() => { setError(''); setBulkOpen(true); }}>توليد كروت فارغة <ArrowLeft size={15}/></button>}</div></td></tr>}
          </tbody></table></div><div className="table-footer"><span>عرض <b>{paged.length}</b> من <b>{filtered.length}</b> كارت</span><div className="pagination"><button disabled={currentPage === 0} onClick={() => setPage((value) => Math.max(0, value - 1))} aria-label="السابق"><ArrowDownLeft size={14}/></button><span>{currentPage + 1} / {pageCount}</span><button disabled={currentPage >= pageCount - 1} onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))} aria-label="التالي"><ArrowUpRight size={14}/></button></div></div></div>
        <footer className="footer"><span>Doctor Cards <b>·</b> نسخة تشغيلية منقحة</span><span><ShieldCheck size={14}/> بيانات المسح: تفاصيل 60 يومًا ومجاميع شهرية — حذف مجدول عبر /api/cron/scan-retention</span></footer>
      </div>}

      {view === 'analytics' && <div className="content"><div className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-line"/> مركز التحليل</div><h1>التحليلات التشغيلية</h1><p className="subheading">أرقام المسح الشهرية وأفضل الكروت أداءً — مجمّعة، بدون تتبع هوية زوار.</p></div></div>
        {!analytics ? <div className="empty-state"><div className="empty-icon"><BarChart3 size={22}/></div><b>جارٍ تحميل التحليلات...</b></div> : <>
        <div className="stats-grid"><Stat icon={<Activity size={18}/>} label="إجمالي المسحات" value={String(analytics.totalScans)} hint="منذ التشغيل" tone="orange"/><Stat icon={<Activity size={18}/>} label="مسح هذا الشهر" value={String(analytics.scansThisMonth)} hint="الشهر الحالي (UTC)" tone="blue"/><Stat icon={<BadgeCheck size={18}/>} label="منشور ومتاح" value={String(analytics.publishedCards)} hint="بروفايل عام" tone="mint"/><Stat icon={<Send size={18}/>} label="تم تسليمه" value={String(analytics.distributedCards)} hint="كروت مستلمة" tone="violet"/></div>
        <div className="analytics-panels">
          <div className="panel"><h2>المسح الشهري (آخر 12 شهرًا)</h2><div className="month-bars">{analytics.monthly.length === 0 && <p className="muted">لا توجد بيانات بعد.</p>}{analytics.monthly.map((row) => { const max = Math.max(...analytics.monthly.map((item) => item.count), 1); return <div className="month-row" key={row.month}><span className="month-label" dir="ltr">{row.month}</span><div className="month-track"><div className="month-fill" style={{ width: `${Math.round((row.count / max) * 100)}%` }}/></div><span className="month-count">{row.count}</span></div>; })}</div></div>
          <div className="panel"><h2>الأعلى مسحًا</h2><ol className="top-cards">{analytics.topCards.length === 0 && <li className="muted">لا توجد بيانات بعد.</li>}{analytics.topCards.map((item) => <li key={item.serial}><div><b>{item.name}</b><small className="serial">{item.serial}</small></div><span className="scan-count"><Activity size={14}/>{item.scans}</span></li>)}</ol></div>
        </div>
        <div className="panel"><h2>حالات الكروت</h2><div className="status-breakdown"><span className="breakdown-item">نشط <b>{analytics.activeCards}</b></span><span className="breakdown-item">غير مفعّل <b>{analytics.unclaimedCards}</b></span><span className="breakdown-item">موقوف <b>{analytics.suspendedCards}</b></span><span className="breakdown-item">ملغى <b>{analytics.revokedCards}</b></span><span className="breakdown-item">إجمالي <b>{analytics.totalCards}</b></span></div></div></>}
      </div>}

      {view === 'activity' && <div className="content"><div className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-line"/> التدقيق</div><h1>سجل النشاط</h1><p className="subheading">من فعل ماذا ومتى — كل العمليات الإدارية وتسجيلات الطباعة والتسليم والموافقات.</p></div></div>
        <div className="panel table-card"><div className="table-wrap" tabIndex={0} role="region" aria-label="جدول سجل النشاط"><table className="audit-table"><thead><tr><th>الوقت</th><th>الفاعل</th><th>العملية</th><th>الكارت</th><th>التفاصيل</th></tr></thead><tbody>{audit.length === 0 ? <tr><td colSpan={5} className="empty-row">لا توجد عمليات مسجلة بعد.</td></tr> : audit.map((entry) => <tr key={entry.id}><td className="date-cell">{new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(entry.at))}</td><td>{entry.actorName}</td><td><span className="audit-action">{AUDIT_ACTION_LABELS[entry.action] ?? entry.action}</span></td><td><span className="serial">{entry.cardSerial ?? '—'}</span></td><td className="details-cell">{entry.details}</td></tr>)}</tbody></table></div></div>
      </div>}

      {view === 'team' && isOwner && <div className="content"><div className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-line"/> إدارة الوصول</div><h1>المستخدمون والصلاحيات</h1><p className="subheading">حسابات إدارية فردية — لا توجد كلمة مرور مشتركة. الأدوار: OWNER (كل شيء + إدارة المستخدمين) و OPERATOR (عمليات الكروت والأطباء).</p></div></div>
        <div className="team-layout">
          <form className="panel team-form" onSubmit={createTeamMember}><h2>إضافة مستخدم</h2>
            <label className="field"><span>اسم المستخدم</span><input dir="ltr" required pattern="[a-z0-9._-]{3,40}" value={teamForm.username} onChange={(e) => setTeamForm({ ...teamForm, username: e.target.value.toLowerCase() })} placeholder="operations1"/></label>
            <label className="field"><span>الاسم المعروض</span><input value={teamForm.displayName} onChange={(e) => setTeamForm({ ...teamForm, displayName: e.target.value })} placeholder="مسؤول العمليات"/></label>
            <label className="field"><span>كلمة المرور (12+ حرف)</span><input dir="ltr" required minLength={12} type="password" value={teamForm.password} onChange={(e) => setTeamForm({ ...teamForm, password: e.target.value })} placeholder="••••••••••••"/></label>
            <label className="field"><span>الدور</span><select value={teamForm.role} onChange={(e) => setTeamForm({ ...teamForm, role: e.target.value as 'OWNER' | 'OPERATOR' })}><option value="OPERATOR">OPERATOR · عمليات</option><option value="OWNER">OWNER · مالك</option></select></label>
            {teamError && <div className="form-error" role="alert">{teamError}</div>}
            <button className="primary-button"><Plus size={16}/> إضافة المستخدم</button>
          </form>
          <div className="panel team-list"><h2>المستخدمون الحاليون ({team.length})</h2>{team.map((member) => <div className={`team-row${member.disabledAt ? ' disabled' : ''}`} key={member.id}><div className="team-avatar">{(member.displayName || member.username).trim().slice(0, 1).toUpperCase()}</div><div className="team-copy"><b>{member.displayName}</b><small dir="ltr">{member.username}</small></div><span className={`role-tag ${member.role === 'OWNER' ? 'owner' : 'operator'}`}>{member.role}</span><button className="secondary-button" onClick={() => void toggleTeamMember(member)}>{member.disabledAt ? 'إعادة تفعيل' : 'إيقاف'}</button></div>)}</div>
        </div>
      </div>}
    </section>

    {bulkOpen && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setBulkOpen(false); }}><form ref={bulkDialog} role="dialog" aria-modal="true" aria-labelledby="bulk-title" className="bulk-modal" onSubmit={generateBlankCards}><button type="button" className="close-button bulk-close" onClick={() => setBulkOpen(false)} aria-label="إغلاق"><X size={18}/></button><div className="bulk-icon"><CreditCard size={22}/></div><span className="modal-kicker">BLANK CARDS</span><h2 id="bulk-title">توليد كروت غير مفعّلة</h2><p>كل كارت بياخد سيريال ورمز QR وكود تفعيل سري من 6 أرقام. الطبيب بيفعّل كارته بالمسح + الكود. الكود بيظهر مرة واحدة بعد التوليد — اطبعه على الكارت أو سلّمه معه.</p><label className="field"><span>عدد الكروت (1–250)</span><input type="number" min={1} max={250} required value={bulkCount} onChange={(e) => setBulkCount(Number(e.target.value))}/></label>{error && <div className="form-error" role="alert">{error}</div>}<div className="bulk-actions"><button type="button" className="secondary-button" onClick={() => setBulkOpen(false)}>إلغاء</button><button className="primary-button" disabled={saving}>{saving ? 'جارٍ التوليد...' : <><Plus size={16}/> توليد الكروت</>}</button></div></form></div>}

    {importOpen && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setImportOpen(false); }}><div ref={importDialog} role="dialog" aria-modal="true" aria-labelledby="import-title" className="bulk-modal"><button type="button" className="close-button bulk-close" onClick={() => setImportOpen(false)} aria-label="إغلاق"><X size={18}/></button><div className="bulk-icon"><Upload size={22}/></div><span className="modal-kicker">CSV IMPORT</span><h2 id="import-title">استيراد أطباء من CSV</h2><p>الأعمدة المعتمدة: doctor_name_ar (مطلوب)، doctor_name_en، specialty، phone، whatsapp، email، clinic_address، website، maps_url، bio. كل الكروت المستوردة تُنشأ كـ<b> مسودات غير منشورة</b> — راجعها وسجّل الموافقات وانشرها من الجدول. الحد الأقصى 100 صف، وبدون أي موافقة ضمنية على النشر.</p>
      <label className="portrait-file-button import-file-button">{importBusy ? 'جارٍ الاستيراد...' : <><Upload size={15}/> اختار ملف CSV</>}<input type="file" accept=".csv,text/csv" disabled={importBusy} onChange={(e) => { void importCsv(e.target.files?.[0]); e.currentTarget.value = ''; }}/></label>
      {importResult && <div className="import-result"><b>تم إنشاء {importResult.created} كارت كمسودات</b><small>{importResult.serials.slice(0, 8).join('، ')}{importResult.serials.length > 8 ? '…' : ''}</small>{importResult.errors.length > 0 && <small className="import-errors">{importResult.errors.length} صف اتخطى: {importResult.errors.slice(0, 5).map((item) => `صف ${item.row}: ${item.reason}`).join(' · ')}</small>}</div>}
    </div></div>}

    {pinsModal && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setPinsModal(null); }}><div ref={pinsDialog} role="dialog" aria-modal="true" aria-labelledby="pins-title" className="bulk-modal pins-modal"><button type="button" className="close-button bulk-close" onClick={() => setPinsModal(null)} aria-label="إغلاق"><X size={18}/></button><div className="bulk-icon"><KeyRound size={22}/></div><span className="modal-kicker">ACTIVATION PINS</span><h2 id="pins-title">{pinsModal.title}</h2><p>هذه الأكواد لا يمكن استرجاعها لاحقًا — اطبعها على الكروت أو سلّمها معها. أي حد عنده الكود يقدر يفعّل الكارت مرة واحدة فقط.</p>
      <div className="pin-list">{pinsModal.entries.map((entry) => <div className="pin-row" key={entry.serial} dir="ltr"><span className="serial">{entry.serial}</span><b>{entry.pin}</b><button className="icon-mini" onClick={() => void copy(entry.pin, 'اتنسخ الكود.')} aria-label="نسخ الكود"><Copy size={13}/></button></div>)}</div>
      <div className="bulk-actions"><button type="button" className="secondary-button" onClick={downloadPinsCsv}><Download size={15}/> تنزيل CSV</button><button type="button" className="primary-button" onClick={() => setPinsModal(null)}><Check size={16}/> حفظت الأكواد</button></div>
    </div></div>}

    {accessModal && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setAccessModal(null); }}><div ref={accessDialog} role="dialog" aria-modal="true" aria-labelledby="access-title" className="bulk-modal pins-modal"><button type="button" className="close-button bulk-close" onClick={() => setAccessModal(null)} aria-label="إغلاق"><X size={18}/></button><div className="bulk-icon"><UserPen size={22}/></div><span className="modal-kicker">DOCTOR EDIT ACCESS</span><h2 id="access-title">كود تعديل الدكتور — {accessModal.serial}</h2><p>ابعت الرابط للدكتور: الكود جواه، فهيفتحه ويضغط «تأكيد الدخول» بس. يقدر يعدّل بيانات الكارت ده بس، والتعديل بيظهر على صفحته فورًا. الرابط والكود مش هيظهروا تاني، ولو ضاعوا اعمل كود جديد. أي حد معاه الرابط يقدر يدخل، فابعته للدكتور نفسه بس.</p>
      <div className="pin-list"><div className="pin-row" dir="ltr"><span className="serial">{accessModal.serial}</span><b>{accessModal.code}</b><button className="icon-mini" onClick={() => void copy(accessModal.code, 'اتنسخ الكود.')} aria-label="نسخ الكود"><Copy size={13}/></button></div><div className="pin-row access-link-row" dir="ltr"><span className="access-link" title={accessModal.link}>{accessModal.link}</span><button className="icon-mini" onClick={() => void copy(accessModal.link, 'اتنسخ رابط الدخول.')} aria-label="نسخ رابط الدخول"><Copy size={13}/></button></div></div>
      <div className="bulk-actions"><button type="button" className="secondary-button" onClick={() => void copy(`رابط تعديل بيانات كارتك${accessModal.name ? ` (${accessModal.name})` : ''}:\n${accessModal.link}\n\nافتح الرابط واضغط «تأكيد الدخول». لو احتجت الكود: ${accessModal.code}`, 'اتنسخت الرسالة — ابعتها للدكتور.')}><Send size={15}/> نسخ رسالة للدكتور</button><button type="button" className="primary-button" onClick={() => setAccessModal(null)}><Check size={16}/> تمام</button></div>
    </div></div>}

    {open && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}><form ref={wizardDialog} role="dialog" aria-modal="true" aria-labelledby="wizard-title" className="modal wizard-modal" onSubmit={submitWizard}><div className="modal-head"><div><span className="modal-kicker">{editing ? `تعديل ${editing.serial}` : 'ملف جديد'}</span><h2 id="wizard-title">{editing ? 'تعديل البروفايل' : 'إضافة دكتور'}</h2></div><button type="button" className="close-button" onClick={() => setOpen(false)} aria-label="إغلاق"><X size={19}/></button></div>
      <ol className="wizard-steps">{wizardSteps.map((label, index) => <li key={label} className={`wizard-step${wizardStep === index ? ' active' : ''}${wizardStep > index ? ' done' : ''}`}><button type="button" onClick={() => setWizardStep(index)}><span className="wizard-dot">{wizardStep > index ? <Check size={12}/> : index + 1}</span><span className="wizard-label">{label}</span></button>{index < wizardSteps.length - 1 && <ChevronRight size={13} className="wizard-sep"/>}</li>)}</ol>
      <div className="form-scroll">
        {wizardStep === 0 && <>
          <div className="form-section-title">البيانات الأساسية</div><div className="form-grid"><Field label="اسم الدكتور بالعربي *" required value={form.doctorNameAr} onChange={(doctorNameAr) => setForm({ ...form, doctorNameAr })} placeholder="د. أحمد محمود"/><Field label="الاسم بالإنجليزي" value={form.doctorNameEn} onChange={(doctorNameEn) => setForm({ ...form, doctorNameEn })} placeholder="Dr. Ahmed Mahmoud"/><Field label="التخصص" value={form.specialty} onChange={(specialty) => setForm({ ...form, specialty })} placeholder="طب الأسنان"/><label className="field"><span>نوع الإصدار</span><select disabled={Boolean(editing)} value={form.edition} onChange={(e) => setForm({ ...form, edition: e.target.value as FormValues['edition'] })}><option value="STANDARD">Standard · ورقي</option><option value="LIMITED">Limited · يدوي</option><option value="DEMO">نسخة تجريبية</option></select></label></div>
          <label className="field full-field"><span>نبذة قصيرة</span><textarea rows={3} maxLength={500} value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} placeholder="نبذة مهنية مختصرة عن الدكتور..."/></label>
          <div className="form-section-title separated">الصورة الشخصية <span>اختيارية</span></div>
          <div className="portrait-upload wizard-portrait"><div className="portrait-preview">{form.portraitData ? <img src={form.portraitData} alt="معاينة صورة الدكتور"/> : <ImagePlus size={20}/>}</div><label className="portrait-file-button"><ImagePlus size={15}/>{form.portraitData ? 'تغيير الصورة' : 'رفع صورة'}<input type="file" accept="image/*" onChange={(e) => { void uploadPortrait(e.target.files?.[0]); e.currentTarget.value = ''; }}/></label><small>JPEG · حتى 512px · أقل من 150KB · لا تُنشر إلا بموافقة الخطوة الأخيرة</small></div>
        </>}
        {wizardStep === 1 && <>
          <div className="form-section-title">التواصل والمكان</div><div className="form-grid"><Field label="رقم الهاتف" value={form.phone} onChange={(phone) => setForm({ ...form, phone })} placeholder="+20 10 0000 0000"/><Field label="WhatsApp" value={form.whatsapp} onChange={(whatsapp) => setForm({ ...form, whatsapp })} placeholder="+20 10 0000 0000"/><Field label="البريد الإلكتروني" value={form.email} onChange={(email) => setForm({ ...form, email })} placeholder="doctor@example.com" type="email"/><Field label="الموقع الإلكتروني" value={form.website} onChange={(website) => setForm({ ...form, website })} placeholder="https://example.com"/><Field label="عنوان العيادة" value={form.clinicAddress} onChange={(clinicAddress) => setForm({ ...form, clinicAddress })} placeholder="المنطقة، المدينة"/><Field label="رابط Google Maps" value={form.mapsUrl} onChange={(mapsUrl) => setForm({ ...form, mapsUrl })} placeholder="https://maps.app.goo.gl/..."/></div>
        </>}
        {wizardStep === 2 && <>
          <div className="form-section-title">العمل والحجز</div><label className="field full-field"><span>المستشفى أو جهة العمل</span><textarea rows={2} value={form.extras.workplaces} onChange={(e) => setExtra({ workplaces: e.target.value })} placeholder={'مستشفى القصر العيني\nمركز النيل الطبي'}/><small className="field-hint">جهة في كل سطر · حتى 5 جهات</small></label>
          <div className="form-grid"><Field label="رابط الحجز الإلكتروني" value={form.extras.bookingUrl} onChange={(bookingUrl) => setExtra({ bookingUrl })} placeholder="https://..."/><Field label="رقم السكرتارية / الحجز" value={form.extras.bookingPhone} onChange={(bookingPhone) => setExtra({ bookingPhone })} placeholder="+20 10 0000 0000" type="tel"/></div><small className="field-hint">زر «احجز موعد» يفتح رابط الحجز، وإن لم يوجد يفتح واتساب برسالة حجز جاهزة، ثم رقم السكرتارية.</small>
          <div className="form-section-title separated">الكشف والتأمين</div><div className="form-grid"><label className="field"><span>سعر الكشف</span><input className="text-input" maxLength={40} value={form.extras.fees.consultation} onChange={(e) => setExtra({ fees: { ...form.extras.fees, consultation: e.target.value } })} placeholder="500 ج.م"/></label><label className="field"><span>سعر الإعادة / الاستشارة</span><input className="text-input" maxLength={40} value={form.extras.fees.followUp} onChange={(e) => setExtra({ fees: { ...form.extras.fees, followUp: e.target.value } })} placeholder="250 ج.م"/></label></div><label className="field full-field"><span>شركات التأمين والتعاقدات</span><textarea rows={2} value={form.extras.insurance} onChange={(e) => setExtra({ insurance: e.target.value })} placeholder={'مصر للتأمين\nأكسا'}/><small className="field-hint">شركة في كل سطر · حتى 20</small></label>
          <div className="form-section-title separated">مواعيد العمل</div><HoursEditor value={form.extras.hours} onChange={(hours) => setExtra({ hours })}/><label className="field full-field"><span>ملاحظة على المواعيد</span><input className="text-input" value={form.extras.hoursNote} maxLength={140} onChange={(e) => setExtra({ hoursNote: e.target.value })} placeholder="الكشف بالحجز المسبق"/></label>
          <div className="form-section-title separated">التخصصات والمؤهلات</div><label className="field full-field"><span>التخصصات الدقيقة والخدمات</span><textarea rows={3} value={form.extras.services} onChange={(e) => setExtra({ services: e.target.value })} placeholder={'قسطرة قلبية\nرسم قلب بالمجهود\nمتابعة مرضى الضغط'}/><small className="field-hint">خدمة في كل سطر · حتى 16</small></label><label className="field full-field"><span>المؤهلات العلمية</span><textarea rows={3} value={form.extras.credentials} onChange={(e) => setExtra({ credentials: e.target.value })} placeholder={'دكتوراه أمراض القلب — جامعة القاهرة\nزمالة الكلية الملكية للأطباء (لندن)'}/><small className="field-hint">مؤهل في كل سطر · انشر المؤهلات الموثّقة والمعتمدة فقط</small></label>
        </>}
        {wizardStep === 3 && <>
          <div className="form-section-title">المراجعة والنشر</div>
          <div className="review-grid"><div className="review-item"><small>الاسم</small><b>{form.doctorNameAr || '—'}{form.doctorNameEn && <em> · {form.doctorNameEn}</em>}</b></div><div className="review-item"><small>التخصص</small><b>{form.specialty || '—'}</b></div><div className="review-item"><small>نوع الإصدار</small><b>{editionName[form.edition]}</b></div><div className="review-item"><small>الهاتف / واتساب</small><b dir="ltr">{form.phone || '—'}{form.whatsapp && form.whatsapp !== form.phone ? ` · ${form.whatsapp}` : ''}</b></div><div className="review-item"><small>البريد</small><b dir="ltr">{form.email || '—'}</b></div><div className="review-item"><small>العيادة</small><b>{form.clinicAddress || '—'}</b></div><div className="review-item"><small>موقع / خرائط</small><b dir="ltr">{form.website || form.mapsUrl || '—'}</b></div><div className="review-item"><small>سعر الكشف / الإعادة</small><b>{form.extras.fees.consultation || '—'} / {form.extras.fees.followUp || '—'}</b></div><div className="review-item"><small>جهات العمل</small><b>{form.extras.workplaces.split('\n').filter(Boolean).join('، ') || '—'}</b></div><div className="review-item"><small>الخدمات</small><b>{form.extras.services.split('\n').filter(Boolean).length} خدمة</b></div><div className="review-item"><small>المؤهلات</small><b>{form.extras.credentials.split('\n').filter(Boolean).length} مؤهل</b></div><div className="review-item"><small>شركات التأمين</small><b>{form.extras.insurance.split('\n').filter(Boolean).length} شركة</b></div></div>
          <div className="consent-box"><ShieldCheck size={18}/><label><input type="checkbox" checked={form.consentProfile} onChange={(e) => setForm({ ...form, consentProfile: e.target.checked })}/><span>أقر بأن الدكتور وافق على نشر بيانات البروفايل أعلاه — <b>مطلوبة للنشر</b>.<small className="consent-version">تُسجَّل الموافقة بسجل تدقيق (النسخة {CONSENT_TEXT_VERSION}) مع الوقت واسم المسؤول.</small></span></label></div>
          <div className="consent-box photo-consent"><Globe2 size={17}/><label><input type="checkbox" checked={form.consentPhoto} onChange={(e) => setForm({ ...form, consentPhoto: e.target.checked, portraitData: e.target.checked ? form.portraitData : null })}/><span>موافقة نشر صورة الدكتور.<small className="consent-version">تُسجَّل وتُسحب بنفس آلية التدقيق.</small></span></label></div>
          {!editing && <fieldset className="publish-choice"><legend>خطوة النشر</legend>
            <label className={`publish-option${publishChoice === 'publish' ? ' selected' : ''}${!form.consentProfile ? ' disabled' : ''}`}><input type="radio" name="publish" disabled={!form.consentProfile} checked={publishChoice === 'publish'} onChange={() => setPublishChoice('publish')}/><span><b>نشر البروفايل الآن</b><small>الرابط يشتغل فور الحفظ ويظهر للمرضى.</small></span></label>
            <label className={`publish-option${publishChoice === 'draft' ? ' selected' : ''}`}><input type="radio" name="publish" checked={publishChoice === 'draft'} onChange={() => setPublishChoice('draft')}/><span><b>حفظ كمسودة</b><small>يراجعها مسؤول آخر وينشرها من الجدول.</small></span></label>
          </fieldset>}
          {editing && editSnapshot?.profileStatus !== 'PUBLISHED' && <label className="consent-box publish-on-save"><Globe2 size={17}/><input type="checkbox" checked={publishOnSave} disabled={!form.consentProfile} onChange={(e) => setPublishOnSave(e.target.checked)}/><span>انشر البروفايل عند الحفظ <small className="consent-version">يتطلب تأكيد موافقة النشر أعلاه.</small></span></label>}
          {editing && <div className="review-item review-status"><small>حالة النشر الحالية</small><b>{editSnapshot ? profileStatusName[editSnapshot.profileStatus] : '—'} · حالة الكارت: {editSnapshot ? (editSnapshot.status === 'REVOKED' ? 'ملغى' : editSnapshot.status) : '—'}</b></div>}
        </>}
        {error && <div className="form-error" role="alert">{error}</div>}
      </div>
      <div className="modal-foot wizard-foot">{wizardStep > 0 && <button type="button" className="secondary-button" onClick={() => setWizardStep((step) => Math.max(0, step - 1))}>السابق</button>}{wizardStep < 3 && <button type="button" className="primary-button" onClick={() => { if (wizardStep === 0 && !form.doctorNameAr.trim()) { setError('اسم الدكتور بالعربي مطلوب للمتابعة.'); return; } setError(''); setWizardStep((step) => Math.min(3, step + 1)); }}>التالي <ChevronRight size={16}/></button>}{wizardStep === 3 && <button className="primary-button" disabled={saving}>{saving ? 'جارٍ الحفظ...' : editing ? <><Check size={17}/> حفظ التعديلات</> : publishChoice === 'publish' && form.consentProfile ? <><Globe2 size={17}/> نشر البروفايل وكارت</> : <><Check size={17}/> حفظ كمسودة</>}</button>}</div>
    </form></div>}

    {panelCard && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) closePanel(); }}><div ref={panelDialog} role="dialog" aria-modal="true" aria-labelledby="card-panel-title" className="card-panel">
      <div className="card-panel-head"><span className={`doctor-avatar ${panelCard.edition.toLowerCase()}`}>{panelCard.doctorNameAr.trim().slice(0, 1) || '—'}</span><div className="card-panel-id"><h2 id="card-panel-title">{panelCard.doctorNameAr || (panelCard.status === 'UNCLAIMED' ? 'كارت غير مفعّل' : panelCard.serial)}</h2>{panelCard.doctorNameEn && <small dir="ltr">{panelCard.doctorNameEn}</small>}<span>{panelCard.specialty || (panelCard.status === 'UNCLAIMED' ? 'يمكن تفعيله من خلال QR' : 'تخصص غير محدد')}</span></div><button type="button" className="close-button" onClick={closePanel} aria-label="إغلاق"><X size={18}/></button></div>
      <div className="card-panel-tags"><span className="serial">{panelCard.serial}</span><span className={`status-tag ${panelCard.status.toLowerCase()}`}><i/> {panelCard.status === 'ACTIVE' ? 'نشط' : panelCard.status === 'SUSPENDED' ? 'موقوف' : panelCard.status === 'REVOKED' ? 'ملغى' : 'غير مفعّل'}</span><span className={`profile-tag ${panelCard.profileStatus.toLowerCase()}`}><i/> {profileStatusName[panelCard.profileStatus]}</span><span className={`print-tag ${panelCard.printStatus.toLowerCase()}`}><i/> {printStatusName[panelCard.printStatus]}</span><span className={`distribution-tag ${panelCard.distributionStatus.toLowerCase()}`}>{panelCard.distributionStatus === 'DISTRIBUTED' ? 'تم التسليم' : 'غير موزع'}</span><span className={`edition-tag ${panelCard.edition.toLowerCase()}`}><i/>{editionName[panelCard.edition]}</span></div>
      <dl className="card-panel-facts"><div><dt>مرات المسح</dt><dd>{panelCard.scans ?? 0}</dd></div><div><dt>تاريخ الإضافة</dt><dd>{new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(panelCard.createdAt))}</dd></div><div><dt>موافقة النشر</dt><dd>{panelCard.consentProfile ? 'مسجّلة' : 'غير مسجّلة'}</dd></div></dl>
      <section className="card-panel-bookings" aria-label="طلبات الحجز"><h3>طلبات الحجز {panelBookings ? <span>({panelBookings.length})</span> : null}</h3>
        {panelBookings === null ? <p className="muted">جارٍ التحميل...</p> : panelBookings.length === 0 ? <p className="muted">لا توجد طلبات حجز من المرضى بعد.</p> : <ul>{panelBookings.slice(0, 6).map((item) => <li key={item.code}>
          <div><b>{item.patientName}</b><small dir="ltr">{item.code}</small></div>
          <div className="booking-when"><span dir="ltr">{item.date} · {item.time}</span><a href={`tel:${item.patientPhone}`} dir="ltr">{item.patientPhone}</a></div>
          {item.note && <small className="booking-note">{item.note}</small>}
        </li>)}</ul>}
      </section>
      <div className="card-panel-actions" role="group" aria-label="إجراءات الكارت">
        <button type="button" className="panel-action" onClick={() => { const card = panelCard; closePanel(); void showQr(card); }}><QrCode size={16}/><span>عرض QR</span></button>
        <a className="panel-action" href={`/c/${panelCard.token}`} target="_blank" rel="noreferrer"><ExternalLink size={16}/><span>فتح البروفايل</span></a>
        <a className="panel-action" href={`/print/${panelCard.token}`} target="_blank" rel="noreferrer"><Printer size={16}/><span>معاينة الطباعة</span></a>
        <button type="button" className="panel-action" disabled={panelCard.status === 'REVOKED'} onClick={() => { const card = panelCard; closePanel(); void openEdit(card); }}><Pencil size={16}/><span>تعديل البروفايل</span></button>
        {panelCard.profileStatus === 'PUBLISHED'
          ? <button type="button" className="panel-action" disabled={panelCard.status === 'REVOKED'} onClick={() => void cardAction(panelCard, { action: 'set-profile-status', profileStatus: 'UNPUBLISHED' }, 'اتلغى نشر البروفايل.')}><Globe2 size={16}/><span>إلغاء نشر البروفايل</span></button>
          : <button type="button" className="panel-action" disabled={panelCard.status === 'REVOKED' || !panelCard.consentProfile} title={!panelCard.consentProfile ? 'يتطلب تسجيل موافقة النشر من «تعديل البروفايل»' : undefined} onClick={() => void cardAction(panelCard, { action: 'set-profile-status', profileStatus: 'PUBLISHED' }, 'اتنشر البروفايل.')}><Globe2 size={16}/><span>نشر البروفايل</span></button>}
        {panelCard.status !== 'UNCLAIMED' && panelCard.status !== 'REVOKED' && <button type="button" className="panel-action" onClick={() => void cardAction(panelCard, { action: 'toggle-status', status: panelCard.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' }, panelCard.status === 'ACTIVE' ? 'تم إيقاف الكارت.' : 'تم تفعيل الكارت.')}>{panelCard.status === 'ACTIVE' ? <Pause size={16}/> : <Play size={16}/>}<span>{panelCard.status === 'ACTIVE' ? 'إيقاف الكارت' : 'تفعيل الكارت'}</span></button>}
        <button type="button" className="panel-action" disabled={panelCard.status === 'REVOKED'} onClick={() => void cardAction(panelCard, { action: 'toggle-distribution', distributionStatus: panelCard.distributionStatus === 'DISTRIBUTED' ? 'NOT_DISTRIBUTED' : 'DISTRIBUTED' }, 'تم تحديث حالة التوزيع.')}><Send size={16}/><span>{panelCard.distributionStatus === 'DISTRIBUTED' ? 'إلغاء تسجيل التسليم' : 'تسجيل التسليم'}</span></button>
        {panelCard.status === 'UNCLAIMED' && <button type="button" className="panel-action" onClick={() => { const card = panelCard; closePanel(); void resetPin(card); }}><KeyRound size={16}/><span>إعادة توليد كود التفعيل</span></button>}
        {panelCard.status !== 'UNCLAIMED' && panelCard.status !== 'REVOKED' && <button type="button" className="panel-action" onClick={() => { const card = panelCard; closePanel(); void grantDoctorAccess(card); }}><UserPen size={16}/><span>{panelCard.hasDoctorAccess ? 'كود تعديل جديد للدكتور' : 'صلاحية تعديل للدكتور'}<small>{panelCard.hasDoctorAccess ? 'الدكتور معاه كود حاليًا — الجديد بيلغي القديم' : 'الدكتور يعدّل بيانات كارته بنفسه'}</small></span></button>}
        {panelCard.hasDoctorAccess && <button type="button" className="panel-action" onClick={() => void revokeDoctorAccess(panelCard)}><UserX size={16}/><span>سحب صلاحية تعديل الدكتور</span></button>}
        <button type="button" className="panel-action" onClick={() => void copy(`${window.location.origin}/c/${panelCard.token}`)}><Copy size={16}/><span>نسخ الرابط</span></button>
      </div>
      <div className="card-panel-danger">
        {panelCard.status !== 'REVOKED' && <button type="button" className="panel-action warn" onClick={() => revokeCardAction(panelCard)}><Ban size={16}/><span>إلغاء الكارت<small>يوقفه ويخفي البروفايل — سجلاته تفضل محفوظة</small></span></button>}
        {isOwner && (deleteOpen
          ? <form className="delete-confirm" onSubmit={confirmDelete}><p><b>الحذف نهائي ولا يمكن التراجع عنه.</b> هيتمسح الكارت وسجلات المسح وسجلات الموافقات الخاصة به، ويفضل في سجل النشاط سطر واحد بالسيريال فقط.</p><label className="field"><span>اكتب <b dir="ltr">{panelCard.serial}</b> للتأكيد</span><input dir="ltr" autoFocus autoComplete="off" value={deleteText} onChange={(e) => setDeleteText(e.target.value)} placeholder={panelCard.serial}/></label><div className="bulk-actions"><button type="button" className="secondary-button" onClick={() => setDeleteOpen(false)}>تراجع</button><button className="danger-button" disabled={deleting || deleteText.trim().toUpperCase() !== panelCard.serial.toUpperCase()}><Trash2 size={15}/> {deleting ? 'جارٍ الحذف...' : 'حذف نهائي'}</button></div></form>
          : <button type="button" className="panel-action danger" onClick={() => { setDeleteText(''); setDeleteOpen(true); }}><Trash2 size={16}/><span>حذف الكارت نهائيًا<small>يمسح الكارت وكل سجلاته — للمالك فقط</small></span></button>)}
      </div>
    </div></div>}

    {qr && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setQr(null); }}><div ref={qrDialog} role="dialog" aria-modal="true" aria-labelledby="qr-title" className="qr-modal"><button className="close-button qr-close" onClick={() => setQr(null)} aria-label="إغلاق"><X size={19}/></button><div className="qr-modal-kicker">QR CARD · {qr.serial}</div><h2 id="qr-title">{qr.name}</h2><p>امسح الكود لفتح صفحة البروفايل</p><img src={qr.data} alt={`QR code for ${qr.name}`}/><div className="qr-link" dir="ltr">{qr.url}</div><div className="qr-modal-actions"><button className="secondary-button" onClick={() => void copy(qr.url)}><Copy size={15}/> نسخ الرابط</button><button className="secondary-button" onClick={() => downloadQr('png')}><Download size={15}/> PNG</button><button className="secondary-button" onClick={() => downloadQr('svg')}><FileOutput size={15}/> SVG</button><a href={qr.url} target="_blank" rel="noreferrer" className="primary-button"><ExternalLink size={15}/> فتح الصفحة</a></div></div></div>}
    {notice && <div className={`toast ${noticeKind}`} role="status">{noticeKind === 'error' ? <X size={17}/> : <Check size={17}/>} {notice}<button onClick={() => setNotice('')} aria-label="إغلاق"><X size={14}/></button></div>}
  </main>;
}

function Stat({ icon, label, value, hint, tone }: { icon: React.ReactNode; label: string; value: string; hint: string; tone: string }) { return <div className="stat-card"><div className={`stat-icon ${tone}`}>{icon}</div><div className="stat-copy"><span>{label}</span><b>{value}</b><small>{hint}</small></div><div className="stat-decoration"/></div>; }
function Field({ label, value, onChange, placeholder, type = 'text', required = false }: { label: string; value: string; onChange: (value: string) => void; placeholder: string; type?: string; required?: boolean }) { return <label className="field"><span>{label}</span><input type={type} required={required} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}/></label>; }
