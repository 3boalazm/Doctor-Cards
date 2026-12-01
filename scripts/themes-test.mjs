// Profile accent themes: every theme stays readable (WCAG AA) wherever bento.css uses it, and input is whitelisted.
import assert from 'node:assert/strict';
import { PROFILE_THEMES, DEFAULT_THEME, isThemeId, getTheme, themeVars } from '../src/lib/themes.ts';
import { sanitizeExtras, emptyExtras } from '../src/lib/profile-extras.ts';

const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

assert.ok(PROFILE_THEMES.length >= 8, 'many themes to choose from');
assert.equal(new Set(PROFILE_THEMES.map((t) => t.id)).size, PROFILE_THEMES.length, 'unique ids');
for (const theme of PROFILE_THEMES) {
  assert.ok(contrast(theme.fill, '#0c0d10') >= 7, `${theme.id}: dark ink on the accent fill (hero, buttons)`);
  assert.ok(contrast(theme.fill, '#17191e') >= 4.5, `${theme.id}: accent text on dark tiles`);
  assert.ok(contrast(theme.fill, '#1f2228') >= 4.5, `${theme.id}: accent text on dark inner tiles`);
  assert.ok(contrast(theme.deep, '#ffffff') >= 4.5, `${theme.id}: deep accent on light tiles`);
  assert.ok(contrast(theme.deep, '#f3f4ef') >= 4.5, `${theme.id}: deep accent on light inner tiles`);
  assert.ok(theme.ar && theme.en, `${theme.id}: labelled in both languages`);
}
assert.equal(DEFAULT_THEME, 'lime');
assert.ok(isThemeId('violet')); assert.equal(isThemeId('red; background:url(x)'), false); assert.equal(isThemeId(undefined), false);
assert.equal(getTheme('nope').id, 'lime');
assert.deepEqual(themeVars('sky'), { '--b-lime': '#7dd3fc', '--b-lime-soft': 'rgba(125,211,252,0.16)', '--b-lime-deep': '#0369a1' });

assert.equal(emptyExtras().theme, 'lime');
assert.equal(sanitizeExtras({ theme: 'pink' }).theme, 'pink');
assert.equal(sanitizeExtras({ theme: 'javascript:alert(1)' }).theme, 'lime', 'unknown values fall back to the default');
assert.equal(sanitizeExtras({}).theme, 'lime', 'older profiles get the default');

console.log(`Theme tests passed: ${PROFILE_THEMES.length} themes meet AA contrast, input is whitelisted`);
