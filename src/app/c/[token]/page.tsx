import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPublicCardSnapshot, getUnclaimedCard } from '@/lib/store';
import ProfileClient from './profile-client';

export const dynamic = 'force-dynamic';
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  // Same visibility rules as the public API: never expose an unpublished/draft name in the HTML shell.
  const unclaimed = await getUnclaimedCard(token);
  if (unclaimed) return { title: 'تفعيل الكارت | Doctor Cards', robots: { index: false, follow: false } };
  const card = await getPublicCardSnapshot(token);
  if (!card) return { title: 'Profile unavailable | Doctor Cards', robots: { index: false, follow: false } };
  const name = [card.doctorNameAr, card.doctorNameEn].filter(Boolean).join(' · ');
  const title = `${name} | Doctor Cards`;
  const description = [card.specialty, 'Doctor contact profile'].filter(Boolean).join(' · ');
  return { title, description, robots: { index: false, follow: false, googleBot: { index: false, follow: false } }, openGraph: { title, description, type: 'profile' } };
}

export default async function PublicProfilePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // Enforce visibility server-side: unpublished drafts and revoked/suspended cards get a real 404, not a client-side error behind a 200.
  const [unclaimed, published] = await Promise.all([getUnclaimedCard(token), getPublicCardSnapshot(token)]);
  if (!unclaimed && !published) notFound();
  return <ProfileClient token={token}/>;
}
