import type { Metadata } from 'next';
import { DM_Sans, IBM_Plex_Sans_Arabic, Noto_Kufi_Arabic } from 'next/font/google';
import './globals.css';

// Self-hosted at build time by next/font: no browser request goes to Google (patient privacy, no render-blocking
// third-party CSS). The stylesheets reference the families through these CSS variables.
const dmSans = DM_Sans({ subsets: ['latin'], weight: ['400', '500', '600', '700'], display: 'swap', variable: '--font-dm-sans' });
const plexArabic = IBM_Plex_Sans_Arabic({ subsets: ['arabic'], weight: ['400', '500', '600', '700'], display: 'swap', variable: '--font-plex-arabic' });
// Display face for the public profile (names, big numbers).
const kufi = Noto_Kufi_Arabic({ subsets: ['arabic'], weight: ['600', '800'], display: 'swap', variable: '--font-kufi', preload: false });

export const metadata: Metadata = {
  title: 'Doctor Cards | لوحة الكروت',
  description: 'إدارة بروفايلات وكروت QR للأطباء',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ar" dir="rtl" className={`${dmSans.variable} ${plexArabic.variable} ${kufi.variable}`}><body>{children}</body></html>;
}
