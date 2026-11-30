import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { loadPublicProfile } from '../public-profile';
import DirectionsClient from './directions-client';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'الوصول للعيادة | Doctor Cards', robots: { index: false, follow: false } };

export default async function DirectionsPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const profile = await loadPublicProfile(token);
  if (!profile) notFound();
  return <DirectionsClient token={token} profile={profile}/>;
}
