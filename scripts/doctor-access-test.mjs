// Doctor self-edit codes and sessions (src/lib/doctor-access.ts).
import assert from 'node:assert/strict';
import { generateEditCode, normalizeEditCode, hashEditCode, verifyEditCode, createDoctorSessionToken, parseDoctorSession, DOCTOR_COOKIE } from '../src/lib/doctor-access.ts';

const codes = new Set(Array.from({ length: 300 }, () => generateEditCode()));
assert.ok(codes.size > 295, 'codes are random');
for (const code of codes) assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/, 'XXXX-XXXX without ambiguous characters');

const code = generateEditCode();
assert.equal(normalizeEditCode(` ${code.toLowerCase().replace('-', ' ')} `), code.replace('-', ''));
assert.equal(normalizeEditCode(42), '');
const hash = hashEditCode(code);
assert.ok(!hash.includes(code.replace('-', '')), 'only a hash is stored');
assert.ok(verifyEditCode(code, hash));
assert.ok(verifyEditCode(code.toLowerCase().replace('-', ''), hash), 'typing variations still match');
assert.equal(verifyEditCode(generateEditCode(), hash), false);
assert.equal(verifyEditCode(code, null), false);
assert.equal(verifyEditCode(code.slice(0, 7), hash), false);

const request = (cookie) => new Request('http://local/x', { headers: cookie ? { cookie } : {} });
const token = createDoctorSessionToken({ token: 'tok123', cardId: 'card-1', version: 3 });
assert.ok(token);
const session = parseDoctorSession(request(`other=1; ${DOCTOR_COOKIE}=${token}`));
assert.deepEqual({ ...session, exp: undefined }, { token: 'tok123', cardId: 'card-1', version: 3, exp: undefined });
assert.equal(parseDoctorSession(request()), null);
const [v, body, sig] = token.split('.');
const forged = Buffer.from(JSON.stringify({ token: 'other-card', cardId: 'card-2', version: 3, exp: Date.now() + 1e9 })).toString('base64url');
assert.equal(parseDoctorSession(request(`${DOCTOR_COOKIE}=${v}.${forged}.${sig}`)), null, 'a tampered body is rejected');
assert.equal(parseDoctorSession(request(`${DOCTOR_COOKIE}=v1.${body}.${sig}`)), null, 'an admin-format token is not a doctor session');
assert.equal(parseDoctorSession(request(`dc_session=${token}`)), null, 'only the doctor cookie is read');

console.log('Doctor access tests passed: codes, hashing, signed sessions');
