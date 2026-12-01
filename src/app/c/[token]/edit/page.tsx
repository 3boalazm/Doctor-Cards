import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getAdminCard } from '@/lib/store';
import EditClient from './edit-client';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'تعديل بيانات الكارت | Doctor Cards', robots: { index: false, follow: false } };

export default async function DoctorEditPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // Only existing, activated cards have an edit page; nothing about the card is rendered before the doctor signs in.
  const card = await getAdminCard(token);
  if (!card || card.status === 'UNCLAIMED' || card.status === 'REVOKED') notFound();
  return <EditClient token={token}/>;
}
