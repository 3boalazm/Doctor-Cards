// Append-only audit log for administrative operations. Every meaningful mutation
// (create, update, publish, suspend, revoke, distribute, print, login, user management,
// import, claim) is recorded with the actor, a stable action code, and the target card.
import type { Actor } from './consent';

export type AuditEntry = {
  id: string;
  at: string;
  actorId: string | null;
  actorName: string;
  action: string;
  cardId: string | null;
  cardSerial: string | null;
  details: string;
};

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  ADMIN_LOGIN: 'تسجيل دخول إداري',
  ADMIN_LOGIN_FAILED: 'محاولة دخول فاشلة',
  CARD_CREATED: 'إنشاء كارت',
  CARD_UPDATED: 'تعديل بيانات الطبيب',
  CARDS_IMPORTED: 'استيراد كروت من ملف',
  BLANK_CARDS_CREATED: 'توليد كروت فارغة',
  CARD_CLAIMED: 'تفعيل الكارت من الطبيب',
  CLAIM_FAILED: 'محاولة تفعيل فاشلة',
  CLAIM_PIN_RESET: 'إعادة توليد كود التفعيل',
  DOCTOR_ACCESS_GRANTED: 'إصدار كود تعديل للطبيب',
  DOCTOR_ACCESS_REVOKED: 'سحب صلاحية تعديل الطبيب',
  DOCTOR_LOGIN: 'دخول الطبيب لتعديل بياناته',
  DOCTOR_LOGIN_FAILED: 'كود تعديل خاطئ',
  DOCTOR_UPDATED: 'الطبيب عدّل بياناته',
  CARD_SUSPENDED: 'إيقاف الكارت',
  CARD_REACTIVATED: 'إعادة تفعيل الكارت',
  CARD_REVOKED: 'إلغاء الكارت نهائيًا',
  CARD_DELETED: 'حذف الكارت نهائيًا',
  BOOKING_REQUESTED: 'طلب حجز من مريض',
  PROFILE_PUBLISHED: 'نشر البروفايل',
  PROFILE_UNPUBLISHED: 'إلغاء نشر البروفايل',
  PROFILE_DRAFTED: 'نقل البروفايل إلى مسودة',
  CARD_DISTRIBUTED: 'تسجيل التسليم',
  CARD_UNDISTRIBUTED: 'إلغاء تسجيل التسليم',
  PRINT_STATUS: 'تحديث حالة الطباعة',
  PRINT_JOB: 'تسجيل بدء طباعة (بانتظار التأكيد)',
  PRINT_CONFIRMED: 'تأكيد اكتمال الطباعة',
  CONSENT_GRANTED: 'موافقة جديدة',
  CONSENT_WITHDRAWN: 'سحب موافقة',
  ADMIN_CREATED: 'إضافة مستخدم إداري',
  ADMIN_DISABLED: 'إيقاف مستخدم إداري',
  ADMIN_ENABLED: 'إعادة تفعيل مستخدم إداري',
  EXPORT_CSV: 'تصدير CSV',
  RETENTION_RUN: 'تنظيف سجلات المسح',
  RETENTION_DRY_RUN: 'فحص تجريبي لتنظيف سجلات المسح',
  RETENTION_FAILED: 'فشل تنظيف سجلات المسح',
};

export function auditActor(actor: Actor) {
  return actor ? { id: actor.id, name: actor.name } : { id: null, name: 'النظام / الطبيب' };
}
