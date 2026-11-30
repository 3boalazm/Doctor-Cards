import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const client = await readFile(new URL('../src/app/c/[token]/profile-client.tsx', import.meta.url), 'utf8');
const page = await readFile(new URL('../src/app/c/[token]/page.tsx', import.meta.url), 'utf8');
const css = await readFile(new URL('../src/app/c/[token]/profile.css', import.meta.url), 'utf8');
// Locale persistence lives in the shared public UI helpers (profile, directions and booking pages).
const shared = await readFile(new URL('../src/app/c/[token]/public-ui.tsx', import.meta.url), 'utf8');
for (const feature of ['localStorage', 'doctor-card-locale', 'wa.me']) assert.ok(shared.includes(feature), `public UI helpers missing ${feature}`);
for (const page of ['directions/page.tsx', 'book/page.tsx']) {
  const source = await readFile(new URL(`../src/app/c/[token]/${page}`, import.meta.url), 'utf8');
  assert.ok(source.includes('index: false') && source.includes('notFound()'), `${page} must be noindex and 404 for unpublished cards`);
  assert.ok(source.includes('loadPublicProfile'), `${page} must load public fields server-side without counting a scan`);
}
for (const feature of ['navigator.share', '/api/cards/${token}/vcf', 'profile.portraitData', 'tel:', 'whatsappHref', 'mailto:', 'profile.mapsUrl', 'profile.website', '/c/${token}/book', '/c/${token}/directions']) assert.ok(client.includes(feature), `public profile missing ${feature}`);
assert.ok(page.includes('index: false') && page.includes('openGraph'), 'profile metadata must be noindex with Open Graph metadata');
assert.ok(css.includes('@media(max-width:460px)'), 'profile layout must be optimized for a 460px max viewport');
assert.ok(client.includes('doctor-profile-error') && client.includes('profile-loading-state'), 'profile must include proper error and loading states');
console.log('Public profile tests passed');
