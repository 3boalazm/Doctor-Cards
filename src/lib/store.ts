import { databaseUrl, pgQuery, pgTransaction } from './db';
import { createPgStore } from './store-pg';
import * as json from './store-json';
import { PERSISTENCE_NOT_CONFIGURED, resolvePersistence } from './persistence-mode';

export type { DoctorCard, ListedCard, AdminSummary, PrintJob, AnalyticsSummary, MonthlyScans, ProfileStatus, PrintStatus, CardStatus, ClaimResult } from './store-json';
/** 'postgres' | 'local-json' (dev/tests only) | 'missing' (a Vercel deployment without a DB — store calls throw). */
export const persistenceMode = resolvePersistence(databaseUrl(), process.env.VERCEL_ENV);
// DC_SKIP_RUNTIME_SCHEMA=1 → tables are managed by `npm run db:migrate` and the runtime role needs no DDL rights.
const pg = persistenceMode === 'postgres' ? createPgStore(pgQuery, { manageSchema: process.env.DC_SKIP_RUNTIME_SCHEMA !== '1', transaction: pgTransaction }) : null;
// Fail loudly rather than silently writing to the JSON file on a serverless deployment. The error is thrown
// lazily (per call), so builds and module loading still succeed; only actual data access fails.
const refuse = new Proxy({}, { get: () => async () => { throw new Error(PERSISTENCE_NOT_CONFIGURED); } }) as typeof json;
const impl = pg ?? (persistenceMode === 'missing' ? refuse : json);
export const listCards = (...a: Parameters<typeof json.listCards>) => impl.listCards(...a);
export const getAdminCard = (...a: Parameters<typeof json.getAdminCard>) => impl.getAdminCard(...a);
export const createCard = (...a: Parameters<typeof json.createCard>) => impl.createCard(...a);
export const createBlankCards = (...a: Parameters<typeof json.createBlankCards>) => impl.createBlankCards(...a);
export const regenerateClaimPin = (...a: Parameters<typeof json.regenerateClaimPin>) => impl.regenerateClaimPin(...a);
export const getUnclaimedCard = (...a: Parameters<typeof json.getUnclaimedCard>) => impl.getUnclaimedCard(...a);
export const claimUnclaimedCard = (...a: Parameters<typeof json.claimUnclaimedCard>) => impl.claimUnclaimedCard(...a);
export const updateCard = (...a: Parameters<typeof json.updateCard>) => impl.updateCard(...a);
export const updateCardDetails = (...a: Parameters<typeof json.updateCardDetails>) => impl.updateCardDetails(...a);
export const setCardStatus = (...a: Parameters<typeof json.setCardStatus>) => impl.setCardStatus(...a);
export const revokeCard = (...a: Parameters<typeof json.revokeCard>) => impl.revokeCard(...a);
export const createBooking = (...a: Parameters<typeof json.createBooking>) => impl.createBooking(...a);
export const listBookings = (...a: Parameters<typeof json.listBookings>) => impl.listBookings(...a);
export const deleteCard = (...a: Parameters<typeof json.deleteCard>) => impl.deleteCard(...a);
export const grantDoctorAccess = (...a: Parameters<typeof json.grantDoctorAccess>) => impl.grantDoctorAccess(...a);
export const revokeDoctorAccess = (...a: Parameters<typeof json.revokeDoctorAccess>) => impl.revokeDoctorAccess(...a);
export const doctorLogin = (...a: Parameters<typeof json.doctorLogin>) => impl.doctorLogin(...a);
export const getDoctorCard = (...a: Parameters<typeof json.getDoctorCard>) => impl.getDoctorCard(...a);
export const setProfileStatus =(...a: Parameters<typeof json.setProfileStatus>) => impl.setProfileStatus(...a);
export const setPrintStatus = (...a: Parameters<typeof json.setPrintStatus>) => impl.setPrintStatus(...a);
export const setDistributionStatus = (...a: Parameters<typeof json.setDistributionStatus>) => impl.setDistributionStatus(...a);
export const getCardForPrint = (...a: Parameters<typeof json.getCardForPrint>) => impl.getCardForPrint(...a);
export const recordScan = (...a: Parameters<typeof json.recordScan>) => impl.recordScan(...a);
export const getPublicCardSnapshot = (...a: Parameters<typeof json.getPublicCardSnapshot>) => impl.getPublicCardSnapshot(...a);
export const cleanupExpiredScans = (...a: Parameters<typeof json.cleanupExpiredScans>) => impl.cleanupExpiredScans(...a);
export const countExpiredBookings = (...a: Parameters<typeof json.countExpiredBookings>) => impl.countExpiredBookings(...a);
export const cleanupExpiredBookings = (...a: Parameters<typeof json.cleanupExpiredBookings>) => impl.cleanupExpiredBookings(...a);
export const countExpiredScans = (...a: Parameters<typeof json.countExpiredScans>) => impl.countExpiredScans(...a);
export const startRetentionRun = (...a: Parameters<typeof json.startRetentionRun>) => impl.startRetentionRun(...a);
export const finishRetentionRun = (...a: Parameters<typeof json.finishRetentionRun>) => impl.finishRetentionRun(...a);
export const retentionOverview = (...a: Parameters<typeof json.retentionOverview>) => impl.retentionOverview(...a);
export const countAdmins =(...a: Parameters<typeof json.countAdmins>) => impl.countAdmins(...a);
export const listAdmins = (...a: Parameters<typeof json.listAdmins>) => impl.listAdmins(...a);
export const findAdminByUsername = (...a: Parameters<typeof json.findAdminByUsername>) => impl.findAdminByUsername(...a);
export const createAdmin = (...a: Parameters<typeof json.createAdmin>) => impl.createAdmin(...a);
export const setAdminDisabled = (...a: Parameters<typeof json.setAdminDisabled>) => impl.setAdminDisabled(...a);
export const verifyAdminCredentials = (...a: Parameters<typeof json.verifyAdminCredentials>) => impl.verifyAdminCredentials(...a);
export const recordAdminLogin = (...a: Parameters<typeof json.recordAdminLogin>) => impl.recordAdminLogin(...a);
export const listAudit = (...a: Parameters<typeof json.listAudit>) => impl.listAudit(...a);
export const lastAudit = (...a: Parameters<typeof json.lastAudit>) => impl.lastAudit(...a);
export const listConsents = (...a: Parameters<typeof json.listConsents>) => impl.listConsents(...a);
export const recordAudit = (...a: Parameters<typeof json.recordAudit>) => impl.recordAudit(...a);
export const recordPrintJob = (...a: Parameters<typeof json.recordPrintJob>) => impl.recordPrintJob(...a);
export const confirmPrintJob = (...a: Parameters<typeof json.confirmPrintJob>) => impl.confirmPrintJob(...a);
export const isAdminActive = (...a: Parameters<typeof json.isAdminActive>) => impl.isAdminActive(...a);
export const importCards = (...a: Parameters<typeof json.importCards>) => impl.importCards(...a);
export const getAnalytics = (...a: Parameters<typeof json.getAnalytics>) => impl.getAnalytics(...a);
/** True when runtime persistence is PostgreSQL (vs the local JSON dev file). */
export const usingPostgres = Boolean(pg);
