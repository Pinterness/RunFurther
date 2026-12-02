const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
process.env.JWT_SECRET = 'isolated-test-secret-not-for-production';
// The top-up rate limiter is keyed by IP and every request in this suite comes from 127.0.0.1.
process.env.WALLET_TOPUP_RATE_LIMIT = '1000';
const { app } = require('../src/backend/server');
const User = require('../src/backend/models/User');
const Event = require('../src/backend/models/Event');
const Category = require('../src/backend/models/EventCategory');
const Booking = require('../src/backend/models/Booking');
const Wallet = require('../src/backend/models/Wallet');
const Points = require('../src/backend/models/RunPoints');
const Ledger = require('../src/backend/models/Ledger');
const Registration = require('../src/backend/models/Registration');
const EventAccount = require('../src/backend/models/EventAccount');
const Payment = require('../src/backend/models/PaymentRequest');
const Volunteer = require('../src/backend/models/VolunteerApplication');
const Listing = require('../src/backend/models/MarketplaceListing');
const RunnerProfile = require('../src/backend/models/RunnerProfile');
const Organization = require('../src/backend/models/Organization');
const Application = require('../src/backend/models/OrganizerApplication');
const PlatformSetting = require('../src/backend/models/PlatformSetting');
const { expireBookings } = require('../src/backend/services/bookingService');
let repl, server, base, seq = 0;
const nativeFetch = global.fetch;
before(async () => {
  global.fetch = (input, options) => String(input) === 'https://api.vietqr.io/v2/banks'
    ? Promise.resolve(Response.json({ code: '00', data: require('../src/backend/data/banks.json').banks.map(bank => ({ ...bank, transferSupported: 1 })) }))
    : nativeFetch(input, options);
  repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(repl.getUri('runfurther_test'));
  await Promise.all(Object.values(mongoose.models).map(m => m.init()));
  // Wallet top-ups need a receiving account; tests/topup/create-topup.test.js covers the closed state.
  await PlatformSetting.create({ key: 'WALLET_TOPUP', bankAccountInfo: { bankBin: '970422', bankName: 'MBBank', accountNo: '0123456789', accountName: 'CONG TY RUNFURTHER' } });
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api';
});
after(async () => {
  global.fetch = nativeFetch;
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  if (repl) await repl.stop();
});
async function user(role = 'RUNNER', balance = 2000000) {
  const u = await User.create({ fullName: 'Test runner', email: 'user' + (++seq) + '@test.local', passwordHash: 'unused-test-hash', systemRole: role });
  await Wallet.create({ userId: u._id, balance, currency: 'VND' });
  await Points.create({ userId: u._id, balance: 0 });
  return { ...u.toObject(), token: jwt.sign({ sub: String(u._id) }, process.env.JWT_SECRET) };
}
async function fixture(quota = 10) {
  const u = await user(), owner = await user();
  const org = await Organization.create({ name: 'Fixture org', slug: 'fixture-org-' + (++seq), ownerId: owner._id });
  await Application.create({ userId: owner._id, organizationName: 'Fixture org', phone: '0900000000', description: 'Test', status: 'APPROVED' });
  const event = await Event.create({ slug: 'test-' + (++seq), name: 'Test race', createdBy: owner._id, organizerId: org._id, status: 'REGISTRATION_OPEN',
    dateInfo: { registrationStart: new Date(Date.now() - 86400000), registrationEnd: new Date(Date.now() + 86400000), raceDate: new Date(Date.now() + 2 * 86400000) },
    location: { city: 'Hue', venue: 'Park' }, bankAccountInfo: { bankBin: '970422', bankName: 'MBBank', accountNo: '123456789', accountName: 'TEST ORGANIZER' } });
  const category = await Category.create({ eventId: event._id, code: '21K', name: 'Half', distance: 21, price: 100000, quotaTotal: quota });
  await EventAccount.create({ eventId: event._id, userId: owner._id, employeeName: 'Owner', accountType: 'EVENT_ADMIN', loginCode: 'OWNER' + (++seq), createdBy: owner._id });
  return { u, owner, org, event, category };
}
async function api(path, method = 'GET', body, u, extra = {}) {
  const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(u ? { Authorization: 'Bearer ' + u.token } : {}), ...extra }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, ...(await response.json()) };
}
function holdBody(f) { return { eventId: f.event._id, categoryId: f.category._id, runnerInfo: { fullName: 'Runner', email: 'runner@test.local', phone: '0900000000', birthday: '1995-04-12', nationality: 'Việt Nam' } }; }
test('Volunteer application validates contacts, serializes duplicates and keeps the current assignment', async () => {
  const f = await fixture(), path = '/staff/events/' + f.event._id;
  const payload = { applicant: { fullName: 'Volunteer', email: 'worker@test.local', phone: '0900000000' }, desiredRole: 'CHECKPOINT' };
  assert.equal((await api(path + '/volunteers/apply', 'POST', { ...payload, applicant: { ...payload.applicant, email: 'bad' } }, f.u)).status, 400);
  const results = await Promise.all([api(path + '/volunteers/apply', 'POST', payload, f.u), api(path + '/volunteers/apply', 'POST', { ...payload, applicant: { ...payload.applicant, email: 'other@test.local' } }, f.u)]);
  assert.deepEqual(results.map(x => x.status).sort(), [201,409]);
  const application = results.find(x => x.status === 201).application;
  const review = '/admin/events/' + f.event._id + '/volunteers/' + application._id + '/review';
  assert.equal((await api(review, 'POST', { status: 'REJECTED' }, f.owner)).status, 400);
  const approved = await api(review, 'POST', { status: 'APPROVED', assignedRole: 'CHECKIN', locationName: 'Gate A / 5 AM' }, f.owner);
  assert.equal(approved.status, 200, JSON.stringify(approved));
  assert.equal((await api(path + '/volunteers/apply', 'POST', payload, f.u)).status, 409);
  const update = '/admin/events/' + f.event._id + '/staff/' + approved.application.eventAccountId;
  assert.equal((await api(update, 'PATCH', { accountType: 'RACE_KIT', locationName: 'Gate B / 6 AM' }, f.owner)).status, 200);
  const mine = (await api('/staff/volunteers/me', 'GET', null, f.u)).applications[0];
  assert.equal(mine.assignedRole, 'RACE_KIT'); assert.equal(mine.assignment.locationName, 'Gate B / 6 AM');
  await api(update, 'PATCH', { status: 'INACTIVE' }, f.owner);
  assert.equal((await api('/staff/volunteers/me', 'GET', null, f.u)).applications[0].loginCode, null);
});

test('Staff session respects event scope, role changes, code rotation and closure', async () => {
  const f = await fixture(), other = await fixture();
  const account = await EventAccount.create({ eventId: f.event._id, userId: f.u._id, employeeName: 'Water', accountType: 'WATER_STATION', loginCode: 'WATERTEST', assignment: { locationName: 'KM5' }, createdBy: f.owner._id });
  const path = '/staff/events/' + f.event._id, headers = { 'x-login-code': account.loginCode };
  const session = await api(path + '/session', 'GET', null, null, headers);
  assert.equal(session.status, 200); assert.equal(session.staff.assignment.locationName, 'KM5'); assert.equal(session.staff.loginCode, undefined);
  assert.equal((await api(path + '/search?q=runner', 'GET', null, null, headers)).status, 403);
  assert.equal((await api('/staff/events/' + other.event._id + '/session', 'GET', null, null, headers)).status, 401);
  const update = '/admin/events/' + f.event._id + '/staff/' + account._id;
  await api(update, 'PATCH', { rotateCode: true }, f.owner);
  assert.equal((await api(path + '/session', 'GET', null, null, headers)).status, 401);
  assert.equal((await api(path + '/session', 'GET', null, f.u)).status, 200);
  await Event.updateOne({ _id: f.event._id }, { status: 'COMPLETED' });
  assert.equal((await api(path + '/session', 'GET', null, f.u)).operational, false);
  assert.equal((await api('/staff/volunteers/me', 'GET', null, f.u)).total, 0);
  const current = await EventAccount.findById(account._id);
  assert.equal((await api(path + '/login', 'POST', { loginCode: current.loginCode })).status, 409);
});

test('QR lookup is exact; check-in and kit are idempotent and retain their operators', async () => {
  const f = await fixture(), ticket = (await paid(f)).registration;
  const staff = await EventAccount.create({ eventId: f.event._id, employeeName: 'Desk', accountType: 'STAFF_MANAGER', loginCode: 'DESKQR', createdBy: f.owner._id });
  const path = '/staff/events/' + f.event._id, headers = { 'x-login-code': staff.loginCode };
  const result = await api(path + '/search?mode=qr&q=' + ticket.qrToken, 'GET', null, null, headers);
  assert.equal(result.runners.length, 1); assert.equal(result.runners[0].qrToken, undefined); assert.equal(result.runners[0].payment, undefined);
  assert.equal((await api(path + '/search?mode=qr&q=Runner', 'GET', null, null, headers)).runners.length, 0);
  assert.equal((await api(path + '/checkin', 'POST', { registrationId: { $ne: null } }, null, headers)).status, 400);
  assert.equal((await api(path + '/race-kit', 'POST', { qrToken: ticket.qrToken, issuedShirtSize: 'bad' }, null, headers)).status, 400);
  const checks = await Promise.all([1,2].map(() => api(path + '/checkin', 'POST', { qrToken: ticket.qrToken }, null, headers)));
  assert.ok(checks.every(x => x.status === 200)); assert.equal(checks.filter(x => x.alreadyCheckedIn).length, 1);
  const issued = await api(path + '/race-kit', 'POST', { qrToken: ticket.qrToken, issuedShirtSize: 'XL' }, null, headers);
  assert.equal(issued.status, 200); assert.equal(issued.registration.qrToken, undefined); assert.equal(issued.registration.payment, undefined);
  await api(path + '/race-kit', 'POST', { qrToken: ticket.qrToken, issuedShirtSize: 'S' }, null, headers);
  const saved = await Registration.findById(ticket._id);
  assert.equal(String(saved.logistics.checkedInBy), String(staff._id)); assert.equal(String(saved.logistics.raceKitIssuedBy), String(staff._id));
  assert.equal(saved.logistics.issuedShirtSize, 'XL'); assert.equal(saved.logistics.hasCheckedIn, true);
  await Event.updateOne({ _id: f.event._id }, { status: 'COMPLETED' });
  assert.equal((await api(path + '/checkin', 'POST', { qrToken: ticket.qrToken }, null, headers)).status, 409);
});

test('Tra cứu ở trạm che số điện thoại, không quét được danh bạ và đóng khi giải dừng', async () => {
  const f = await fixture(), ticket = (await paid(f)).registration;
  const desk = await EventAccount.create({ eventId: f.event._id, employeeName: 'Desk', accountType: 'CHECKIN', loginCode: 'DESKPRIV' + (++seq), createdBy: f.owner._id });
  const path = '/staff/events/' + f.event._id, headers = { 'x-login-code': desk.loginCode };
  const find = q => api(path + '/search?q=' + encodeURIComponent(q), 'GET', null, null, headers);
  // Chuỗi quá ngắn ("09") từng trả 20 người kèm số điện thoại mỗi lần.
  assert.equal((await find('09')).status, 400);
  // Số điện thoại chỉ tra theo số cuối; đầu số chung như "0900" không được trả về cả giải.
  assert.equal((await find('0900')).runners.length, 0);
  const byPhone = await find('0000');
  assert.equal(byPhone.runners.length, 1);
  assert.notEqual(byPhone.runners[0].runnerProfile.phone, '0900000000');
  assert.match(byPhone.runners[0].runnerProfile.phone, /^09•+00$/);
  // Email không còn là cách dò xem một người có đăng ký giải hay không.
  assert.equal((await find('runner@test.local')).runners.length, 0);
  // BIB phải khớp đủ cả mã; một phần BIB không liệt kê được người khác.
  assert.equal((await find(ticket.bibNumber.toLowerCase())).runners.length, 1);
  assert.equal((await find(ticket.bibNumber.slice(0, -3))).runners.length, 0);
  assert.equal((await find('Runn')).runners.length, 1);
  const byQr = await api(path + '/search?mode=qr&q=' + ticket.qrToken, 'GET', null, null, headers);
  assert.match(byQr.runners[0].runnerProfile.phone, /^09•+00$/);
  // Giải kết thúc hoặc bị hủy thì PIN cũ không đọc được người chạy nữa.
  for (const status of ['COMPLETED', 'CANCELLED']) {
    await Event.updateOne({ _id: f.event._id }, { status });
    assert.equal((await find('Runner')).status, 409, status);
  }
});

test('Nhập sai PIN nhiều lần ở route nghiệp vụ bị khóa tạm theo từng giải', async () => {
  const f = await fixture(), other = await fixture();
  const desk = await EventAccount.create({ eventId: other.event._id, employeeName: 'Desk', accountType: 'CHECKIN', loginCode: 'DESKOK' + (++seq), createdBy: other.owner._id });
  const path = '/staff/events/' + f.event._id + '/search?q=Runner';
  for (let i = 0; i < 20; i++) assert.equal((await api(path, 'GET', null, null, { 'x-login-code': 'WRONG' + i })).status, 401);
  assert.equal((await api(path, 'GET', null, null, { 'x-login-code': 'WRONG-NEXT' })).status, 429);
  // Khóa chỉ áp cho giải đang bị dò; trạm của giải khác dùng chung mạng vẫn làm việc bình thường.
  assert.equal((await api('/staff/events/' + other.event._id + '/search?q=Runner', 'GET', null, null, { 'x-login-code': desk.loginCode })).status, 200);
});

test('Signup persists runner details; profile edits are private and cannot elevate roles', async () => {
  const profile = { gender: 'Nữ', birthday: '1997-08-12', nationality: 'Việt Nam', club: 'Morning runners', shirtSize: 'XXL', emergencyContact: 'Người thân', emergencyPhone: '0900000001' };
  const created = await api('/auth/register', 'POST', { email: 'profile@test.local', password: 'long-test-password', fullName: 'Runner Profile', phone: '0900000000', profile, systemRole: 'SUPER_ADMIN' });
  assert.equal(created.status, 201, JSON.stringify(created));
  assert.equal(created.user.systemRole, 'RUNNER');
  const owner = { token: created.token };
  const me = await api('/auth/me', 'GET', null, owner);
  assert.deepEqual(me.profile, profile);
  assert.equal(me.user.passwordHash, undefined);
  const changed = await api('/auth/me', 'PATCH', { fullName: 'Runner Updated', avatarTheme: 'ocean', email: 'hijacked@test.local', systemRole: 'SUPER_ADMIN', profile: { club: 'New club' } }, owner);
  assert.equal(changed.status, 200, JSON.stringify(changed));
  assert.equal(changed.user.fullName, 'Runner Updated');
  assert.equal(changed.user.avatarTheme, 'ocean');
  assert.equal(changed.user.email, 'profile@test.local');
  assert.equal(changed.user.systemRole, 'RUNNER');
  assert.equal(changed.profile.club, 'New club');
  assert.equal(changed.profile.birthday, profile.birthday);
  assert.equal(changed.profile.emergencyPhone, profile.emergencyPhone);
  assert.equal((await api('/auth/me', 'PATCH', { fullName: 'Anonymous' })).status, 401);
  const other = await user();
  await api('/auth/me', 'PATCH', { userId: created.user.id, profile: { club: 'Other club' } }, other);
  assert.equal((await api('/auth/me', 'GET', null, owner)).profile.club, 'New club');
});
test('Invalid runner details roll back account creation and profile updates', async () => {
  for (const [suffix, profile] of [['date', { birthday: '2025-02-30' }], ['old-date', { birthday: '1899-12-31' }], ['country', { nationality: ['Việt Nam'] }], ['country-length', { nationality: 'x'.repeat(81) }], ['shirt', { shirtSize: 'INVALID' }], ['contact', { emergencyContact: 'Name only' }]]) {
    const email = suffix + '@invalid-profile.local';
    const response = await api('/auth/register', 'POST', { email, password: 'long-test-password', fullName: 'Invalid profile', profile });
    assert.equal(response.status, 400, JSON.stringify(response));
    assert.equal(await User.countDocuments({ email }), 0);
  }
  const owner = await user();
  const response = await api('/auth/me', 'PATCH', { fullName: 'Should roll back', profile: { birthday: '2999-01-01' } }, owner);
  assert.equal(response.status, 400);
  assert.equal((await User.findById(owner._id)).fullName, 'Test runner');
  assert.equal(await RunnerProfile.countDocuments({ userId: owner._id }), 0);
});
test('Legacy accounts can create a runner profile and use it to purchase a ticket', async () => {
  const f = await fixture();
  const original = await api('/auth/me', 'GET', null, f.u);
  assert.equal(original.profile.shirtSize, 'M');
  const saved = await api('/auth/me', 'PATCH', { phone: '0900011222', profile: { birthday: '1995-04-12', gender: 'Nam', shirtSize: 'XL', emergencyContact: 'Family', emergencyPhone: '0900011223' } }, f.u);
  assert.equal(saved.status, 200, JSON.stringify(saved));
  const runnerInfo = { ...saved.profile, fullName: saved.user.fullName, email: saved.user.email, phone: saved.user.phone };
  const booking = await hold(f, { runnerInfo });
  const payment = await api('/bookings/' + booking._id + '/confirm', 'POST', { paymentMethod: 'WALLET' }, f.u);
  assert.equal(payment.status, 200);
  const tickets = await api('/registrations/me', 'GET', null, f.u);
  assert.equal(tickets.registrations.length, 1);
  assert.equal(tickets.registrations[0].runnerProfile.birthday, '1995-04-12');
  assert.equal(tickets.registrations[0].runnerProfile.emergencyPhone, '0900011223');
  assert.equal(tickets.registrations[0].logistics.shirtSize, 'XL');
  assert.ok(tickets.registrations[0].qrToken);
});
// u: người giữ chỗ; mỗi tài khoản chỉ giữ một đơn mỗi giải (P23), nên đơn thứ hai trong cùng giải dùng người khác.
async function hold(f, extra = {}, u = f.u) {
  const r = await api('/bookings/hold', 'POST', { ...holdBody(f), ...extra }, u);
  assert.equal(r.status, 201, JSON.stringify(r)); return r.booking;
}
async function paid(f, u = f.u) {
  const b = await hold(f, {}, u);
  const r = await api('/bookings/' + b._id + '/confirm', 'POST', { paymentMethod: 'WALLET' }, u);
  assert.equal(r.status, 200, JSON.stringify(r)); return r;
}

test('Checkout validates birthday/nationality even without an age rule and preserves them on the ticket', async () => {
  const f = await fixture();
  for (const details of [{ birthday: '2999-01-01' }, { birthday: '1899-12-31' }, { birthday: '2025-02-30' }, { birthday: false }, { nationality: {} }, { nationality: 'x'.repeat(81) }]) {
    const response = await api('/bookings/hold', 'POST', { ...holdBody(f), runnerInfo: { ...holdBody(f).runnerInfo, ...details } }, f.u);
    assert.equal(response.status, 400, JSON.stringify(response));
  }
  assert.equal((await Category.findById(f.category._id)).quotaHold, 0);
  assert.equal(await Booking.countDocuments({ eventId: f.event._id }), 0);
  const booking = await hold(f, { runnerInfo: { ...holdBody(f).runnerInfo, birthday: '2000-02-29', nationality: '  Nhật Bản  ' } });
  assert.equal(booking.runnerInfo.nationality, 'Nhật Bản');
  const payment = await api('/bookings/' + booking._id + '/confirm', 'POST', { paymentMethod: 'WALLET' }, f.u);
  assert.equal(payment.status, 200);
  assert.equal(payment.registration.runnerProfile.birthday, '2000-02-29');
  assert.equal(payment.registration.runnerProfile.nationality, 'Nhật Bản');
});

test('Checkout enforces the age cutoff at the race date, including the exact birthday', async () => {
  const f = await fixture();
  const { birthdayBounds } = require('../src/lib/runnerValidation.cjs');
  await Category.updateOne({ _id: f.category._id }, { 'rules.minAge': 18 });
  const cutoff = birthdayBounds({ raceDate: f.event.dateInfo.raceDate, minAge: 18 }).max;
  const younger = new Date(cutoff + 'T00:00:00Z'); younger.setUTCDate(younger.getUTCDate() + 1);
  for (const birthday of ['', younger.toISOString().slice(0, 10)]) {
    assert.equal((await api('/bookings/hold', 'POST', { ...holdBody(f), runnerInfo: { ...holdBody(f).runnerInfo, birthday } }, f.u)).status, 400);
  }
  assert.equal((await Category.findById(f.category._id)).quotaHold, 0);
  assert.equal((await api('/events/' + f.event.slug + '/categories')).event.dateInfo.raceDate, f.event.dateInfo.raceDate.toISOString());
  assert.equal((await hold(f, { runnerInfo: { ...holdBody(f).runnerInfo, birthday: cutoff } })).runnerInfo.birthday, cutoff);
});

test('Age limits and country choices apply to signup, profile editing and checkout; older runners must confirm the exact date', async () => {
  const f = await fixture();
  const { birthdayBounds } = require('../src/lib/runnerValidation.cjs');
  const underSeven = new Date(birthdayBounds().max + 'T00:00:00Z'); underSeven.setUTCDate(underSeven.getUTCDate() + 1);
  const older = '1960-01-15';
  for (const details of [{ birthday: underSeven.toISOString().slice(0, 10) }, { birthday: '' }, { birthday: older }, { birthday: older, confirmedBirthday: true }, { birthday: older, confirmedBirthday: '1961-01-15' }, { birthday: '1995-04-12', nationality: 'Atlantis' }]) {
    const profile = { ...holdBody(f).runnerInfo, ...details };
    const held = await api('/bookings/hold', 'POST', { ...holdBody(f), runnerInfo: profile }, f.u);
    assert.equal(held.status, 400, JSON.stringify(held));
    const edited = await api('/auth/me', 'PATCH', { fullName: 'Must roll back', profile }, f.u);
    assert.equal(edited.status, 400, JSON.stringify(edited));
    assert.equal((await User.findById(f.u._id)).fullName, 'Test runner');
  }
  assert.equal((await Category.findById(f.category._id)).quotaHold, 0);
  const profile = { birthday: older, confirmedBirthday: older, nationality: 'JPN' };
  const saved = await api('/auth/me', 'PATCH', { profile }, f.u);
  assert.equal(saved.status, 200, JSON.stringify(saved));
  assert.equal(saved.profile.nationality, 'Nhật Bản');
  assert.equal(saved.profile.confirmedBirthday, undefined);
  const held = await hold(f, { runnerInfo: { ...holdBody(f).runnerInfo, ...profile } });
  assert.equal(held.runnerInfo.birthday, older);
  assert.equal(held.runnerInfo.confirmedBirthday, undefined);
  const signup = { email: 'senior-registration@test.local', fullName: 'Senior Runner', password: 'test-password-long', profile: { birthday: older, nationality: 'Việt Nam' } };
  assert.equal((await api('/auth/register', 'POST', signup)).status, 400);
  const created = await api('/auth/register', 'POST', { ...signup, profile: { ...signup.profile, confirmedBirthday: older } });
  assert.equal(created.status, 201, JSON.stringify(created));
});

test('Invalid birth dates on BIB transfers cannot change ownership or debit the buyer', async () => {
  const f = await fixture(), ticket = await paid(f), buyer = await user();
  const listing = await api('/marketplace', 'POST', { listingType: 'BIB_TRANSFER', registrationId: ticket.registration._id, title: 'Birthday validation', price: 100000 }, f.u);
  const result = await api('/marketplace/' + listing.listing._id + '/buy', 'POST', { newRunnerProfile: { fullName: 'Buyer', email: buyer.email, phone: '0900000000', birthday: '2999-01-01' } }, buyer);
  assert.equal(result.status, 400);
  assert.equal(String((await Registration.findById(ticket.registration._id)).userId), String(f.u._id));
  assert.equal((await Wallet.findOne({ userId: buyer._id })).balance, 2000000);
  assert.equal((await Listing.findById(listing.listing._id)).status, 'ACTIVE');
});

test('Staff APIs reject anonymous, wrong-role and cross-event access', async () => {
  const f = await fixture();
  const prefix = '/staff/events/' + f.event._id;
  assert.equal((await api(prefix + '/search?q=test')).status, 401);
  assert.equal((await api(prefix + '/checkin', 'POST', { bibNumber: 'X' })).status, 401);
  assert.equal((await api(prefix + '/volunteers', 'GET', null, f.u)).status, 403);
  await EventAccount.create({ eventId: f.event._id, employeeName: 'Kit', accountType: 'RACE_KIT', loginCode: '123456', createdBy: f.u._id });
  assert.equal((await api(prefix + '/checkin', 'POST', { bibNumber: 'X' }, null, { 'x-login-code': '123456' })).status, 403);
  const other = await fixture();
  assert.equal((await api('/staff/events/' + other.event._id + '/search?q=test', 'GET', null, null, { 'x-login-code': '123456' })).status, 401);
});
test('Concurrent holds cannot oversell and invalid bookings roll quota back', async () => {
  const f = await fixture(1);
  const results = await Promise.all(Array.from({ length: 5 }, () => api('/bookings/hold', 'POST', holdBody(f), f.u)));
  assert.equal(results.filter(r => r.status === 201).length, 1);
  assert.equal((await Category.findById(f.category._id)).quotaHold, 1);
  const g = await fixture();
  assert.equal((await api('/bookings/hold', 'POST', { ...holdBody(g), runnerInfo: { ...holdBody(g).runnerInfo, shirtSize: 'INVALID' } }, g.u)).status, 400);
  assert.equal((await Category.findById(g.category._id)).quotaHold, 0);
  assert.equal((await api('/bookings/hold', 'POST', { ...holdBody(g), categoryId: f.category._id }, g.u)).status, 409);
});
test('Closed events reject holds', async () => {
  const f = await fixture();
  await Event.updateOne({ _id: f.event._id }, { status: 'REGISTRATION_CLOSED' });
  assert.equal((await api('/bookings/hold', 'POST', holdBody(f), f.u)).status, 409);
});
test('Expiry returns quota exactly once under concurrent workers', async () => {
  const f = await fixture(), b = await hold(f);
  await Booking.updateOne({ _id: b._id }, { expiresAt: new Date(Date.now() - 1000) });
  await Promise.all([expireBookings(), expireBookings(), expireBookings()]);
  assert.equal((await Category.findById(f.category._id)).quotaHold, 0);
  assert.equal((await Booking.findById(b._id)).status, 'EXPIRED');
});
test('Wallet confirmation is idempotent and cannot debit a supplied foreign wallet', async () => {
  const f = await fixture(), victim = await user(), b = await hold(f);
  const wallet = await Wallet.findOne({ userId: victim._id });
  const results = await Promise.all(Array.from({ length: 3 }, () => api('/bookings/' + b._id + '/confirm', 'POST', { paymentMethod: 'WALLET', walletId: wallet._id }, f.u)));
  assert.ok(results.every(r => r.status === 200), JSON.stringify(results));
  assert.equal(await Registration.countDocuments({ 'payment.bookingId': b._id }), 1);
  assert.equal((await Wallet.findOne({ userId: f.u._id })).balance, 1900000);
  assert.equal((await Wallet.findById(wallet._id)).balance, 2000000);
  assert.equal(await Ledger.countDocuments({ idempotencyKey: 'BOOKING-' + b._id }), 1);
});
test('Insufficient funds and points roll back the complete payment', async () => {
  const f = await fixture();
  await Points.updateOne({ userId: f.u._id }, { balance: 50 });
  const b = await hold(f, { usePoints: true });
  await Points.updateOne({ userId: f.u._id }, { balance: 0 });
  const r = await api('/bookings/' + b._id + '/confirm', 'POST', { paymentMethod: 'WALLET' }, f.u);
  assert.equal(r.status, 409);
  assert.equal((await Wallet.findOne({ userId: f.u._id })).balance, 2000000);
  assert.equal((await Booking.findById(b._id)).status, 'HOLD');
  assert.equal(await Ledger.countDocuments({ idempotencyKey: 'BOOKING-' + b._id }), 0);
  await Wallet.updateOne({ userId: f.u._id }, { balance: 0 });
  assert.equal((await api('/bookings/' + b._id + '/confirm', 'POST', { paymentMethod: 'WALLET' }, f.u)).status, 409);
});
test('VietQR requires admin reconciliation; one bank reference cannot approve twice', async () => {
  const f = await fixture(), b = await hold(f), admin = await user('SUPER_ADMIN');
  const pending = await api('/bookings/' + b._id + '/confirm', 'POST', { paymentMethod: 'VIETQR' }, f.u);
  assert.equal(pending.status, 202);
  assert.equal(await Registration.countDocuments({ 'payment.bookingId': b._id }), 0);
  const path = '/admin/events/' + f.event._id + '/payments/' + pending.paymentRequest._id + '/review';
  assert.equal((await api(path, 'POST', { status: 'APPROVED', bankReference: 'BANK-1' }, f.u)).status, 403);
  assert.equal((await api(path, 'POST', { status: 'APPROVED', bankReference: 'BANK-1' }, f.owner)).status, 200);
  assert.equal((await api(path, 'POST', { status: 'APPROVED', bankReference: 'BANK-1' }, f.owner)).status, 200);
  const top = await api('/wallet/topup', 'POST', { amount: 10000 }, f.u, { 'Idempotency-Key': 'test-topup-1' });
  assert.equal(top.status, 202);
  assert.equal((await api('/admin/payments/' + top.paymentRequest._id + '/review', 'POST', { status: 'APPROVED', bankReference: 'BANK-1', receivedAmount: 10000 }, admin)).status, 409);
  assert.equal((await Wallet.findOne({ userId: f.u._id })).balance, 2000000);
});
test('Top-ups credit only after approval and retries do not duplicate credit', async () => {
  const u = await user(), admin = await user('SUPER_ADMIN');
  const create = () => api('/wallet/topup', 'POST', { amount: 50000 }, u, { 'Idempotency-Key': 'topup-test-2' });
  const p = await create();
  assert.equal((await create()).paymentRequest._id, p.paymentRequest._id);
  assert.equal((await Wallet.findOne({ userId: u._id })).balance, 2000000);
  const review = () => api('/admin/payments/' + p.paymentRequest._id + '/review', 'POST', { status: 'APPROVED', bankReference: 'BANK-2', receivedAmount: 50000 }, admin);
  await Promise.all([review(), review()]);
  assert.equal((await Wallet.findOne({ userId: u._id })).balance, 2050000);
});
test('Marketplace sale pays seller, rotates QR, and has exactly one concurrent buyer', async () => {
  const f = await fixture(), p = await paid(f), a = await user(), b = await user();
  const listing = await api('/marketplace', 'POST', { listingType: 'BIB_TRANSFER', registrationId: p.registration._id, title: 'Transfer', price: 100000 }, f.u);
  assert.equal(listing.status, 201);
  const buy = u => api('/marketplace/' + listing.listing._id + '/buy', 'POST', { newRunnerProfile: { fullName: 'Buyer', email: u.email, phone: '0900000000', birthday: '1995-04-12' } }, u);
  const results = await Promise.all([buy(a), buy(b)]);
  assert.equal(results.filter(r => r.status === 200).length, 1);
  const reg = await Registration.findById(p.registration._id);
  assert.notEqual(reg.qrToken, p.registration.qrToken);
  assert.equal((await Wallet.findOne({ userId: f.u._id })).balance, 2000000);
  assert.equal(await Ledger.countDocuments({ referenceId: listing.listing._id }), 2);
  assert.equal((await api('/marketplace/' + listing.listing._id, 'DELETE', null, f.u)).status, 409);
});
test('Unfunded marketplace purchase leaves ownership, QR and listing unchanged', async () => {
  const f = await fixture(), p = await paid(f), buyer = await user('RUNNER', 0);
  const l = await api('/marketplace', 'POST', { listingType: 'BIB_TRANSFER', registrationId: p.registration._id, title: 'Transfer', price: 100000 }, f.u);
  const r = await api('/marketplace/' + l.listing._id + '/buy', 'POST', { newRunnerProfile: { fullName: 'Buyer', email: buyer.email, phone: '0900000000', birthday: '1995-04-12' } }, buyer);
  assert.equal(r.status, 409);
  const reg = await Registration.findById(p.registration._id);
  assert.equal(String(reg.userId), String(f.u._id)); assert.equal(reg.qrToken, p.registration.qrToken);
  assert.equal((await Listing.findById(l.listing._id)).status, 'ACTIVE');
});
test('Volunteer review prevents role escalation and duplicate staff accounts', async () => {
  const f = await fixture(), admin = f.owner;
  const a = await api('/staff/events/' + f.event._id + '/volunteers/apply', 'POST', { applicant: { fullName: 'Volunteer', email: 'v@test.local', phone: '0900000000' } }, f.u);
  assert.equal(a.status, 201);
  const path = '/staff/events/' + f.event._id + '/volunteers/' + a.application._id + '/review';
  assert.equal((await api(path, 'POST', { status: 'APPROVED', assignedRole: 'EVENT_ADMIN' }, admin)).status, 400);
  const results = await Promise.all([api(path, 'POST', { status: 'APPROVED', assignedRole: 'RACE_KIT' }, admin), api(path, 'POST', { status: 'APPROVED', assignedRole: 'RACE_KIT' }, admin)]);
  assert.ok(results.every(r => r.status === 200), JSON.stringify(results));
  assert.equal(results[0].loginCode, results[1].loginCode);
  assert.equal(await EventAccount.countDocuments({ eventId: f.event._id, accountType: 'RACE_KIT' }), 1);
});

test('Volunteer requests persist, reach only their owner, and deliver private review results with current credentials', async () => {
  const f = await fixture(), other = await fixture(), moderator = await user('SUPER_ADMIN');
  const payload = { applicant: { fullName: 'Persisted Volunteer', email: f.u.email, phone: '0900000000' }, desiredRole: 'CHECKIN' };
  const submitted = await api('/staff/events/' + f.event._id + '/volunteers/apply', 'POST', payload, f.u);
  assert.equal(submitted.status, 201);
  const id = submitted.application._id, list = '/admin/events/' + f.event._id + '/volunteers';
  assert.equal((await Volunteer.findById(id)).status, 'PENDING');
  assert.equal((await api('/staff/events/' + f.event._id + '/volunteers/apply', 'POST', payload, f.u)).status, 409);
  assert.equal((await api(list)).status, 401);
  for (const outsider of [f.u, other.owner, moderator]) {
    assert.equal((await api(list, 'GET', null, outsider)).status, 403);
    assert.equal((await api(list + '/' + id + '/review', 'POST', { status: 'APPROVED' }, outsider)).status, 403);
  }
  const listed = await api(list + '?status=PENDING', 'GET', null, f.owner);
  assert.equal(listed.total, 1); assert.equal(listed.applications[0]._id, id);
  assert.equal((await api(list + '?status=INVALID', 'GET', null, f.owner)).status, 400);
  assert.equal((await api(list + '?page=0', 'GET', null, f.owner)).status, 400);
  assert.equal((await api('/admin/events/' + other.event._id + '/volunteers/' + id + '/review', 'POST', { status: 'APPROVED' }, other.owner)).status, 404);
  const ownerFeed = await api('/notifications', 'GET', null, f.owner);
  const alert = ownerFeed.notifications.find(item => item.key === 'volunteer-review:' + id);
  assert.equal(alert.href, '/organizer/events/' + f.event._id + '#volunteers');
  for (const outsider of [other.owner, moderator]) assert.ok(!(await api('/notifications', 'GET', null, outsider)).notifications.some(item => item.key === alert.key));
  assert.equal((await api('/staff/volunteers/me')).status, 401);
  assert.equal((await api('/staff/volunteers/me', 'GET', null, other.u)).total, 0);
  const own = await api('/staff/volunteers/me', 'GET', null, f.u);
  assert.equal(own.applications[0]._id, id); assert.equal(own.applications[0].loginCode, null);
  assert.equal(own.applications[0].applicant, undefined);
  const reviewed = await api(list + '/' + id + '/review', 'POST', { status: 'APPROVED', assignedRole: 'RACE_KIT', reviewNote: 'Meet at gate A' }, f.owner);
  assert.equal(reviewed.status, 200); assert.match(reviewed.loginCode, /^[0-9A-F]{16}$/);
  const mine = (await api('/staff/volunteers/me', 'GET', null, f.u)).applications[0];
  assert.equal(mine.status, 'APPROVED'); assert.equal(mine.reviewNote, 'Meet at gate A'); assert.equal(mine.loginCode, reviewed.loginCode);
  const newAlert = (await api('/notifications', 'GET', null, f.u)).notifications.find(item => item.key === 'volunteer:' + id + ':APPROVED');
  assert.equal(newAlert.href, '/account#volunteers'); assert.equal(newAlert.read, false);
  await api('/notifications/read', 'POST', { keys: [newAlert.key] }, f.u);
  assert.equal((await api('/notifications', 'GET', null, f.u)).notifications.find(item => item.key === newAlert.key).read, true);
  assert.ok(!(await api('/notifications', 'GET', null, f.owner)).notifications.some(item => item.key === alert.key));
  await EventAccount.updateOne({ _id: reviewed.application.eventAccountId }, { loginCode: 'ROTATEDCURRENTCODE' });
  assert.equal((await api('/staff/volunteers/me', 'GET', null, f.u)).applications[0].loginCode, 'ROTATEDCURRENTCODE');
  assert.equal((await api(list + '/' + id + '/review', 'POST', { status: 'APPROVED' }, f.owner)).loginCode, 'ROTATEDCURRENTCODE');
  await EventAccount.updateOne({ _id: reviewed.application.eventAccountId }, { status: 'INACTIVE' });
  assert.equal((await api('/staff/volunteers/me', 'GET', null, f.u)).applications[0].loginCode, null);
  assert.equal((await api(list + '/' + id + '/review', 'POST', { status: 'REJECTED' }, f.owner)).status, 409);
});

test('Volunteer queues paginate; hidden events allow owner inspection but block approval; guest requests remain unclaimed', async () => {
  const f = await fixture();
  const applications = await Volunteer.insertMany(Array.from({ length: 51 }, (_, index) => ({ eventId: f.event._id, userId: f.u._id, applicant: { fullName: 'Volunteer ' + index, email: 'page' + index + '@test.local', phone: '0900000000' }, desiredRole: 'CHECKIN' })));
  const list = '/admin/events/' + f.event._id + '/volunteers';
  const first = await api(list + '?status=PENDING', 'GET', null, f.owner), second = await api(list + '?status=PENDING&page=2', 'GET', null, f.owner);
  assert.equal(first.total, 51); assert.equal(first.applications.length, 50); assert.equal(second.applications.length, 1);
  assert.equal(new Set([...first.applications, ...second.applications].map(item => item._id)).size, 51);
  const mine = await api('/staff/volunteers/me?page=3', 'GET', null, f.u);
  assert.equal(mine.applications.length, 11);
  await Event.updateOne({ _id: f.event._id }, { 'moderation.state': 'HIDDEN' });
  assert.equal((await api(list, 'GET', null, f.owner)).status, 200);
  assert.equal((await api(list + '/' + applications[0]._id + '/review', 'POST', { status: 'APPROVED' }, f.owner)).status, 409);
  await Event.updateOne({ _id: f.event._id }, { 'moderation.state': 'ACTIVE' });
  const rejected = await api(list + '/' + applications[0]._id + '/review', 'POST', { status: 'REJECTED', reviewNote: 'Team is full' }, f.owner);
  assert.equal(rejected.status, 200); assert.equal(rejected.application.eventAccountId, null);
  const guest = await api('/staff/events/' + f.event._id + '/volunteers/apply', 'POST', { applicant: { fullName: 'Guest', email: f.owner.email, phone: '0900000000' } });
  assert.equal(guest.status, 201); assert.equal(guest.application.userId, null);
  assert.equal((await api('/staff/volunteers/me', 'GET', null, f.owner)).total, 0);
  await EventAccount.updateOne({ eventId: f.event._id, userId: f.owner._id }, { status: 'INACTIVE' });
  assert.equal((await api(list, 'GET', null, f.owner)).status, 403);
  assert.ok(!(await api('/notifications', 'GET', null, f.owner)).notifications.some(item => item.key.startsWith('volunteer-review:')));
});
test('Banned users cannot reuse tokens, malformed IDs return 400', async () => {
  const u = await user();
  assert.equal((await api('/bookings/not-an-id', 'GET', null, u)).status, 400);
  await User.updateOne({ _id: u._id }, { status: 'BANNED' });
  assert.equal((await api('/wallet', 'GET', null, u)).status, 401);
});
test('Check-in and kit issuance preserve each other; cancelled tickets are rejected', async () => {
  const f = await fixture(), p = await paid(f), admin = f.owner;
  const path = '/staff/events/' + f.event._id;
  const results = await Promise.all([
    api(path + '/checkin', 'POST', { registrationId: p.registration._id }, admin),
    api(path + '/race-kit', 'POST', { registrationId: p.registration._id }, admin),
  ]);
  assert.ok(results.every(r => r.status === 200));
  const reg = await Registration.findById(p.registration._id);
  assert.equal(reg.logistics.hasCheckedIn, true); assert.equal(reg.logistics.raceKitIssued, true);
  await Registration.updateOne({ _id: reg._id }, { status: 'CANCELLED' });
  assert.equal((await api(path + '/checkin', 'POST', { registrationId: reg._id }, admin)).status, 404);
});
test('Achievements count verified results, not purchased tickets', async () => {
  const f = await fixture(), p = await paid(f);
  let r = await api('/registrations/achievements/me', 'GET', null, f.u);
  assert.equal(r.achievements.completedRaces, 0);
  const admin = f.owner;
  assert.equal((await api('/admin/events/' + f.event._id + '/registrations/' + p.registration._id + '/result', 'PUT', { chipTime: '01:30:00' }, admin)).status, 200);
  r = await api('/registrations/achievements/me', 'GET', null, f.u);
  assert.equal(r.achievements.completedRaces, 1);
  assert.equal(r.achievements.totalKm, 21);
});


 test('Admin event/category APIs enforce scope and quota invariants', async () => {
  const f = await fixture(), admin = f.owner;
  assert.equal((await api('/admin/events/' + f.event._id, 'PATCH', { name: 'Unauthorized' }, f.u)).status, 403);
  assert.equal((await api('/admin/events/' + f.event._id, 'PATCH', { name: 'Updated race' }, admin)).status, 200);
  await hold(f);
  assert.equal((await api('/admin/events/' + f.event._id + '/categories/' + f.category._id, 'PATCH', { quotaTotal: 0 }, admin)).status, 409);
  assert.equal((await Category.findById(f.category._id)).quotaTotal, 10);
  const created = await api('/admin/events', 'POST', { organizerId: f.org._id, slug: 'managed-' + (++seq), name: 'Managed race', dateInfo: f.event.dateInfo, location: f.event.location }, admin);
  assert.equal(created.status, 201, JSON.stringify(created));
  assert.equal(created.event.status, 'DRAFT');
  assert.equal((await api('/events/' + created.event.slug)).status, 404);
 });
 test('Homepage calendar excludes old or non-public races before pagination and keeps later events reachable', async () => {
  const f = await fixture(), prefix = 'Calendar ' + (++seq) + ' ';
  const day = 86400000, now = Date.now();
  await Event.findByIdAndUpdate(f.event._id, { name: prefix + 'Current open race' });
  const makeEvent = (suffix, raceOffset, status = 'REGISTRATION_OPEN', state = 'ACTIVE') => Event.create({
    name: prefix + suffix, slug: 'calendar-' + seq + '-' + suffix.toLowerCase().replaceAll(' ', '-'),
    status, createdBy: f.owner._id, organizerId: f.org._id, moderation: { state },
    location: { city: 'Can Tho', venue: 'Park' },
    dateInfo: { raceDate: new Date(now + raceOffset * day), registrationStart: new Date(now + (raceOffset - 10) * day), registrationEnd: new Date(now + (raceOffset - 1) * day) },
  });
  await Promise.all(['old-one', 'old-two', 'old-three'].map((suffix, i) => makeEvent(suffix, -20 + i)));
  await Promise.all([
    makeEvent('Upcoming published', 3, 'PUBLISHED'), makeEvent('Upcoming closed', 4, 'REGISTRATION_CLOSED'),
    makeEvent('Next race', 5), makeEvent('Last race', 6),
    makeEvent('Hidden race', 1, 'REGISTRATION_OPEN', 'HIDDEN'),
    makeEvent('Suspended race', 1, 'REGISTRATION_OPEN', 'SUSPENDED'),
    makeEvent('Draft race', 1, 'DRAFT'), makeEvent('Cancelled race', 1, 'CANCELLED'),
    makeEvent('Completed race', 1, 'COMPLETED'),
  ]);
  const path = '/events?search=' + encodeURIComponent(prefix);
  // Không lọc thì DB có đủ giải cũ; từ P31 giải đã qua xếp sau giải sắp chạy nên lấy cả danh sách để thấy chúng.
  const oldList = await api(path + '&finished=include&limit=20');
  assert.ok(oldList.events.some(event => new Date(event.dateInfo.raceDate).getTime() < now));
  const first = await api(path + '&upcoming=true&limit=3');
  assert.equal(first.status, 200); assert.equal(first.pagination.total, 5); assert.equal(first.pagination.totalPages, 2);
  assert.equal(first.events[0]._id, String(f.event._id)); assert.equal(first.events[0].price, 100000);
  assert.deepEqual(first.events.map(event => event.status), ['REGISTRATION_OPEN', 'PUBLISHED', 'REGISTRATION_CLOSED']);
  const second = await api(path + '&upcoming=true&limit=3&page=2');
  assert.equal(second.events.length, 2);
  assert.equal(new Set([...first.events, ...second.events].map(event => event._id)).size, 5);
  assert.equal((await api(path + '&upcoming=invalid')).status, 400);
 });
 test('Public events expose real quotas and results without runner contacts', async () => {
  const f = await fixture(), p = await paid(f), admin = f.owner;
  // Use a unique name so this test does not depend on the number/order of earlier fixtures.
  await Event.updateOne({ _id: f.event._id }, { name: 'Quota check ' + f.event.slug });
  const events = await api('/events?search=' + encodeURIComponent('Quota check ' + f.event.slug) + '&distance=21');
  assert.equal(events.status, 200);
  const event = events.events.find(e => e._id === String(f.event._id));
  assert.equal(event.price, 100000); assert.equal(event.quota, 1);
  await api('/admin/events/' + f.event._id + '/registrations/' + p.registration._id + '/result', 'PUT', { chipTime: '01:25:00' }, admin);
  const results = await api('/events/' + f.event.slug + '/results');
  assert.equal(results.results.length, 1); assert.equal(results.results[0].rank, 1);
  assert.equal(results.results[0].email, undefined); assert.equal(results.results[0].qrToken, undefined);
  assert.equal((await api('/events?search=%5B')).status, 200);
 });
 test('Expired and cancelled bookings cannot be approved or debit wallets', async () => {
  const f = await fixture(), b = await hold(f), admin = await user('SUPER_ADMIN');
  const pending = await api('/bookings/' + b._id + '/confirm', 'POST', {}, f.u);
  await Booking.updateOne({ _id: b._id }, { expiresAt: new Date(Date.now() - 1000) });
  const review = await api('/admin/events/' + f.event._id + '/payments/' + pending.paymentRequest._id + '/review', 'POST', { status: 'APPROVED', bankReference: 'LATE-BANK' }, f.owner);
  assert.equal(review.status, 409);
  assert.equal((await Payment.findById(pending.paymentRequest._id)).status, 'PENDING');
  assert.equal(await Registration.countDocuments({ 'payment.bookingId': b._id }), 0);
  assert.equal((await Category.findById(f.category._id)).quotaHold, 0);
 });
 test('Free races stay free and invalid payment/top-up requests are rejected', async () => {
  const f = await fixture(); await Category.updateOne({ _id: f.category._id }, { price: 0 });
  const p = await paid(f); assert.equal(p.booking.finalAmount, 0); assert.equal(p.pointsAwarded, 0);
  assert.equal((await Wallet.findOne({ userId: f.u._id })).balance, 2000000);
  assert.equal((await api('/wallet/topup', 'POST', { amount: '50000' }, f.u, { 'Idempotency-Key': 'bad-amount' })).status, 400);
  assert.equal((await api('/registrations/lookup?query[x]=1')).status, 400);
 });

test('BIB index upgrades coexist with legacy non-unique and earlier unique indexes', async () => {
  const connection = await mongoose.createConnection(repl.getUri('legacy_indexes_test'), { autoIndex: false }).asPromise();
  try {
    for (const unique of [false, true]) {
      const model = connection.model('LegacyRegistration' + unique, Registration.schema.clone());
      await model.createCollection();
      await model.collection.createIndex({ eventId: 1, bibNumber: 1 }, unique
        ? { unique: true, partialFilterExpression: { bibNumber: { $type: 'string' } } }
        : {});
      const eventId = new mongoose.Types.ObjectId();
      const original = { eventId, bibNumber: '21K-001', qrToken: 'original', payment: { bookingId: new mongoose.Types.ObjectId() } };
      await model.collection.insertOne(original);
      await model.createIndexes();
      await model.createIndexes();
      const indexes = await model.collection.indexes();
      assert.ok(indexes.some(index => index.name === 'eventId_1_bibNumber_1'));
      assert.ok(indexes.some(index => index.name === 'unique_bib_per_event' && index.unique));
      assert.equal(await model.collection.countDocuments(), 1);
      await assert.rejects(model.collection.insertOne({ eventId, bibNumber: '21K-001', qrToken: 'duplicate-bib', payment: { bookingId: new mongoose.Types.ObjectId() } }), error => error.code === 11000 && error.keyPattern.bibNumber === 1);
      await model.collection.insertOne({ eventId: new mongoose.Types.ObjectId(), bibNumber: '21K-001', qrToken: 'other-event', payment: { bookingId: new mongoose.Types.ObjectId() } });
      assert.equal(await model.collection.countDocuments(), 2);
    }
  } finally { await connection.close(); }
});

async function ownedEvent() {
  const owner = await user();
  await Application.create({ userId: owner._id, organizationName: 'Org', phone: '0900000000', description: 'Test', status: 'APPROVED' });
  const org = await Organization.create({ name: 'Test organizer', slug: 'org-' + (++seq), ownerId: owner._id });
  const dateInfo = { registrationStart: new Date(Date.now() - 86400000), registrationEnd: new Date(Date.now() + 86400000), raceDate: new Date(Date.now() + 2 * 86400000) };
  const result = await api('/admin/events', 'POST', { organizerId: org._id, slug: 'owned-' + (++seq), name: 'Owned event', dateInfo, location: { city: 'Hue', venue: 'Park' }, createdBy: new mongoose.Types.ObjectId() }, owner);
  assert.equal(result.status, 201, JSON.stringify(result));
  return { owner, event: result.event, org };
}

test('Organizer approval is required before creation and only Super Admin can review', async () => {
  const applicant = await user(), moderator = await user('SUPER_ADMIN');
  const orgBody = { name: 'Approval test', slug: 'approval-' + (++seq) };
  assert.equal((await api('/organizations', 'POST', orgBody, applicant)).status, 403);
  assert.equal((await api('/admin/events', 'POST', {}, applicant)).status, 403);
  const application = await api('/admin/organizer-access', 'POST', { organizationName: 'Approval test', phone: '0900000000', description: 'Running events', status: 'APPROVED' }, applicant);
  assert.equal(application.status, 201);
  assert.equal(application.application.status, 'PENDING');
  const path = '/admin/platform/applications/' + application.application._id + '/review';
  assert.equal((await api(path, 'POST', { status: 'APPROVED', reason: 'Self approval' }, applicant)).status, 403);
  assert.equal((await api(path, 'POST', { status: 'APPROVED', reason: ' ' }, moderator)).status, 400);
  assert.equal((await api('/organizations', 'POST', orgBody, applicant)).status, 403);
  const results = await Promise.all(['APPROVED', 'APPROVED'].map(status => api(path, 'POST', { status, reason: 'Verified organizer' }, moderator)));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.equal((await api('/organizations', 'POST', orgBody, applicant)).status, 201);
  assert.equal((await Application.findById(application.application._id)).reviews.length, 1);
  assert.equal((await api('/organizations', 'POST', { ...orgBody, slug: orgBody.slug + '-super' }, moderator)).status, 403);
  assert.equal((await api('/admin/events', 'POST', {}, moderator)).status, 403);
});

test('Moderation preserves records, blocks commerce and operations, and records every reason', async () => {
  const f = await fixture(), ticket = await paid(f), holder = await user(), held = await hold(f, {}, holder), moderator = await user('SUPER_ADMIN');
  const listing = await api('/marketplace', 'POST', { listingType: 'BIB_TRANSFER', registrationId: ticket.registration._id, title: 'Moderated transfer', price: 100000 }, f.u);
  const path = '/admin/platform/events/' + f.event._id;
  assert.equal((await api(path + '/moderation', 'POST', { action: 'SUSPENDED', reason: 'Test rule violation' }, f.owner)).status, 403);
  assert.equal((await api(path + '/moderation', 'POST', { action: 'SUSPENDED' }, moderator)).status, 400);
  for (const action of ['HIDDEN', 'SUSPENDED']) {
    assert.equal((await api(path + '/moderation', 'POST', { action, reason: 'Test rule violation' }, moderator)).status, 200);
    for (const suffix of ['', '/categories', '/results']) assert.equal((await api('/events/' + f.event.slug + suffix)).status, 404);
    assert.equal((await api('/events?search=' + f.event.slug)).events.length, 0);
    assert.equal((await api('/organizations/' + f.org.slug)).events.length, 0);
    assert.equal((await api('/marketplace?eventId=' + f.event._id)).listings.length, 0);
    assert.equal((await api('/bookings/hold', 'POST', holdBody(f), await user())).status, 409);
    assert.equal((await api('/bookings/' + held._id + '/confirm', 'POST', { paymentMethod: 'WALLET' }, holder)).status, 409);
    assert.equal((await api('/bookings/' + held._id + '/confirm', 'POST', { paymentMethod: 'VIETQR' }, holder)).status, 409);
    const blocked = await api('/bookings/' + held._id, 'GET', null, holder);
    assert.equal(blocked.paymentBlocked, true);
    assert.equal(blocked.vietQrUrl, null);
    assert.equal((await api('/admin/events/' + f.event._id, 'PATCH', { moderation: { state: 'ACTIVE' }, status: 'REGISTRATION_OPEN' }, f.owner)).status, 409);
    assert.equal((await api('/staff/events/' + f.event._id + '/search?q=test', 'GET', null, f.owner)).status, 409);
    const buyer = await user();
    assert.equal((await api('/marketplace/' + listing.listing._id + '/buy', 'POST', { newRunnerProfile: { fullName: 'Buyer', email: buyer.email, phone: '0900000000' } }, buyer)).status, 409);
  }
  assert.equal((await api('/admin/events/' + f.event._id, 'GET', null, f.owner)).status, 200);
  assert.equal((await api('/admin/events/' + f.event._id, 'DELETE', null, moderator)).status, 404);
  assert.equal(await Registration.countDocuments({ _id: ticket.registration._id }), 1);
  assert.equal((await Booking.findById(held._id)).status, 'HOLD');
  assert.equal((await Wallet.findOne({ userId: f.u._id })).balance, 1900000);
  for (const suffix of ['', '/staff', '/registrations', '/payments']) assert.equal((await api('/admin/events/' + f.event._id + suffix, 'GET', null, moderator)).status, 403);
  assert.equal((await api('/staff/events/' + f.event._id + '/search?q=test', 'GET', null, moderator)).status, 403);
  const overview = await api('/admin/platform/events', 'GET', null, moderator);
  assert.equal(overview.events.find(e => e._id === String(f.event._id)).bankAccountInfo, undefined);
  assert.equal((await api(path + '/moderation', 'POST', { action: 'ACTIVE', reason: 'Violation resolved' }, moderator)).status, 200);
  assert.equal((await api(path + '/history', 'GET', null, moderator)).history.length, 3);
  assert.equal((await api('/events/' + f.event.slug)).status, 200);
  assert.equal((await api('/bookings/' + held._id + '/confirm', 'POST', { paymentMethod: 'WALLET' }, holder)).status, 200);
});

test('Ticket payments belong to the event owner; Super Admin only reviews wallet top-ups', async () => {
  const f = await fixture(), other = await fixture(), b = await hold(f), moderator = await user('SUPER_ADMIN');
  const pending = await api('/bookings/' + b._id + '/confirm', 'POST', { paymentMethod: 'VIETQR' }, f.u);
  const id = pending.paymentRequest._id, body = { status: 'APPROVED', bankReference: 'SCOPE-BANK' };
  assert.equal((await api('/admin/payments/' + id + '/review', 'POST', body, moderator)).status, 403);
  assert.equal((await api('/admin/events/' + other.event._id + '/payments/' + id + '/review', 'POST', body, other.owner)).status, 403);
  assert.equal((await api('/admin/events/' + f.event._id + '/payments/' + id + '/review', 'POST', body, moderator)).status, 403);
  const top = await api('/wallet/topup', 'POST', { amount: 10000 }, f.u, { 'Idempotency-Key': 'scope-topup' });
  assert.equal((await api('/admin/events/' + f.event._id + '/payments/' + top.paymentRequest._id + '/review', 'POST', body, f.owner)).status, 403);
  assert.ok((await api('/admin/payments', 'GET', null, moderator)).payments.every(p => p.kind === 'TOPUP'));
  assert.deepEqual((await api('/admin/events/' + f.event._id + '/payments', 'GET', null, f.owner)).payments.map(p => p._id), [id]);
  assert.equal((await api('/admin/events/' + f.event._id + '/payments/' + id + '/review', 'POST', body, f.owner)).status, 200);
});

test('Notifications use actual user records and read state cannot cross accounts', async () => {
  const f = await fixture(), other = await user(); await paid(f);
  const notifications = (await api('/notifications', 'GET', null, f.u)).notifications;
  assert.ok(notifications.some(n => n.key.startsWith('ticket:') && !n.read));
  assert.deepEqual((await api('/notifications', 'GET', null, other)).notifications, []);
  const keys = notifications.map(n => n.key);
  await api('/notifications/read', 'POST', { keys, userId: f.u._id }, other);
  assert.ok((await api('/notifications', 'GET', null, f.u)).notifications.every(n => !n.read));
  await api('/notifications/read', 'POST', { keys }, f.u);
  assert.ok((await api('/notifications', 'GET', null, f.u)).notifications.every(n => n.read));
  assert.equal((await api('/notifications')).status, 401);
});

test('Event image upload decodes real images, enforces ownership and serves safe WebP', async () => {
  const f = await fixture(), other = await fixture(), moderator = await user('SUPER_ADMIN');
  const sharp = require('sharp');
  const png = await sharp({ create: { width: 64, height: 32, channels: 4, background: '#447755' } }).png().toBuffer();
  const upload = (who, bytes = png, contentType = 'image/png', endpoint = '/admin/events/' + f.event._id + '/images?kind=banner') => fetch(base + endpoint, { method: 'POST', headers: { ...(who ? { Authorization: 'Bearer ' + who.token } : {}), 'Content-Type': contentType }, body: bytes });
  assert.equal((await upload(null)).status, 401);
  assert.equal((await upload(other.owner)).status, 403);
  assert.equal((await upload(moderator)).status, 403);
  assert.equal((await upload(f.owner, Buffer.from('<svg/>'))).status, 400);
  assert.equal((await upload(f.owner, Buffer.alloc(5 * 1024 * 1024 + 1))).status, 413);
  const response = await upload(f.owner);
  assert.equal(response.status, 201);
  const image = await response.json();
  assert.match(image.url, /^\/api\/media\/images\/[a-f0-9]{24}$/);
  const result = await fetch(base.replace(/\/api$/, '') + image.url);
  assert.equal(result.headers.get('content-type'), 'image/webp');
  assert.equal(result.headers.get('cross-origin-resource-policy'), 'cross-origin');
  assert.equal((await sharp(Buffer.from(await result.arrayBuffer())).metadata()).width, 64);
  assert.equal((await api('/admin/events/' + other.event._id, 'PATCH', { bannerUrl: image.url }, other.owner)).status, 403);
  assert.equal((await api('/admin/events/' + f.event._id, 'PATCH', { logoUrl: image.url }, f.owner)).status, 403);
  assert.equal((await api('/admin/events/' + f.event._id, 'PATCH', { bannerUrl: image.url }, f.owner)).status, 200);
  assert.equal((await api('/events/' + f.event.slug + '/categories')).event.bannerUrl, image.url);
  assert.equal((await api('/events/' + f.event.slug)).event.bannerUrl, image.url);
  assert.equal((await api('/admin/events/' + f.event._id, 'PATCH', { bannerUrl: 'javascript:alert(1)' }, f.owner)).status, 403);
  assert.equal((await api('/admin/events/' + f.event._id, 'PATCH', { bannerUrl: '' }, f.owner)).status, 200);
  assert.equal((await upload(f.owner, png, 'image/png', '/admin/images?kind=logo')).status, 201);
  assert.equal((await upload(f.u, png, 'image/png', '/admin/images?kind=logo')).status, 403);
});

test('Event owners can disable, restore, delete and replace their bank without losing pending transfers', async () => {
  const f = await fixture(), moderator = await user('SUPER_ADMIN'), outsider = await user();
  const path = '/admin/events/' + f.event._id;
  const pendingBooking = await hold(f), second = await user(), third = await user(), reusable = await hold(f, {}, second);
  const pending = await api('/bookings/' + pendingBooking._id + '/confirm', 'POST', { paymentMethod: 'VIETQR' }, f.u);
  assert.equal(pending.status, 202);
  for (const denied of [f.u, moderator, outsider]) {
    assert.equal((await api(path, 'PATCH', { bankTransferEnabled: false }, denied)).status, 403);
  }
  const disabled = await api(path, 'PATCH', { bankTransferEnabled: false }, f.owner);
  assert.equal(disabled.status, 200);
  assert.equal(disabled.event.bankAccountInfo.accountNo, '123456789');
  assert.equal((await api(path, 'GET', null, f.owner)).event.bankTransferEnabled, false);
  assert.equal((await api('/events/' + f.event.slug)).event.bankAccountInfo, undefined);
  const hidden = await api('/bookings/' + reusable._id, 'GET', null, second);
  assert.equal(hidden.bankInfo, null);
  assert.equal(hidden.vietQrUrl, null);
  assert.equal(hidden.booking.bankSnapshot, undefined);
  assert.equal(hidden.booking.eventId.bankAccountInfo, undefined);
  assert.equal((await api('/bookings/' + reusable._id + '/confirm', 'POST', { paymentMethod: 'VIETQR' }, second)).status, 409);
  const walletOnly = await api('/bookings/hold', 'POST', holdBody(f), third);
  assert.equal(walletOnly.bankInfo, null);
  const paidFromWallet = await api('/bookings/' + walletOnly.booking._id + '/confirm', 'POST', { paymentMethod: 'WALLET' }, third);
  assert.equal(paidFromWallet.status, 200);
  assert.equal(paidFromWallet.booking.bankSnapshot, undefined);
  assert.equal((await api(path, 'PATCH', { bankTransferEnabled: true }, f.owner)).status, 200);
  assert.ok((await api('/bookings/' + reusable._id, 'GET', null, second)).vietQrUrl);
  const removed = await api(path, 'PATCH', { bankAccountInfo: {}, bankTransferEnabled: false }, f.owner);
  assert.equal(removed.event.bankAccountInfo.accountNo, '');
  assert.equal((await api(path, 'PATCH', { bankTransferEnabled: true }, f.owner)).status, 400);
  const review = await api(path + '/payments/' + pending.paymentRequest._id + '/review', 'POST', { status: 'APPROVED', bankReference: 'PAID-BEFORE-EVENT-BANK-DISABLED' }, f.owner);
  assert.equal(review.status, 200, JSON.stringify(review));
  assert.equal((await Booking.findById(pendingBooking._id)).bankSnapshot.accountNo, '123456789');
  assert.equal((await Booking.findById(pendingBooking._id)).status, 'PAID');
  const replacement = { bankBin: '970422', accountNo: '765432100', accountName: 'NEW ORGANIZER BANK' };
  assert.equal((await api(path, 'PATCH', { bankAccountInfo: replacement, bankTransferEnabled: true }, f.owner)).status, 200);
  assert.equal((await api('/bookings/' + reusable._id, 'GET', null, second)).vietQrUrl, null);
  assert.equal((await api('/bookings/hold', 'POST', holdBody(f), await user())).bankInfo.accountNo, replacement.accountNo);
});

test('Bank settings validate against the directory; checkout freezes destination and amount', async () => {
  const f = await fixture();
  const banks = await api('/banks');
  assert.ok(banks.banks.some(b => b.bin === '970422'));
  const bank = { bankBin: '970422', bankName: 'forged name', accountNo: '00123456789', accountName: 'TEST ORGANIZER' };
  for (const invalid of [{ ...bank, bankBin: '000000' }, { ...bank, accountNo: '../etc' }, { ...bank, accountName: '' }, { bankBin: '970422' }]) {
    assert.equal((await api('/admin/events/' + f.event._id, 'PATCH', { bankAccountInfo: invalid }, f.owner)).status, 400);
  }
  const saved = await api('/admin/events/' + f.event._id, 'PATCH', { bankAccountInfo: bank }, f.owner);
  assert.equal(saved.status, 200);
  assert.equal(saved.event.bankAccountInfo.bankName, 'MBBank');
  const holdResult = await api('/bookings/hold', 'POST', { ...holdBody(f), bankSnapshot: { ...bank, accountNo: 'EVIL' }, finalAmount: 1 }, f.u);
  assert.equal(holdResult.status, 201);
  const url = new URL(holdResult.vietQrUrl);
  assert.equal(url.pathname, '/image/970422-00123456789-compact2.png');
  assert.equal(url.searchParams.get('amount'), '100000');
  assert.equal(url.searchParams.get('addInfo'), holdResult.booking.orderCode);
  const pending = await api('/bookings/' + holdResult.booking._id + '/confirm', 'POST', { paymentMethod: 'VIETQR' }, f.u);
  assert.equal(pending.status, 202);
  await api('/admin/events/' + f.event._id, 'PATCH', { bankAccountInfo: { ...bank, accountNo: '999999999' } }, f.owner);
  const restored = await api('/bookings/' + holdResult.booking._id, 'GET', null, f.u);
  assert.equal(restored.bankInfo, null);
  assert.equal(restored.vietQrUrl, null);
  assert.equal(restored.transferBlocked, true);
  assert.equal((await Booking.findById(holdResult.booking._id)).bankSnapshot.accountNo, '00123456789');
  assert.equal((await api('/bookings/' + holdResult.booking._id + '/confirm', 'POST', { paymentMethod: 'VIETQR' }, f.u)).status, 409);
  const reviewList = await api('/admin/events/' + f.event._id + '/payments', 'GET', null, f.owner);
  assert.equal(reviewList.payments[0].bookingId.orderCode, holdResult.booking.orderCode);
  assert.equal(reviewList.payments[0].bookingId.bankSnapshot.accountNo, '00123456789');
  assert.equal(await Registration.countDocuments({ 'payment.bookingId': holdResult.booking._id }), 0);
});

test('Missing or legacy unsnapshotted bank info cannot submit transfers; wallet and free entry still work', async () => {
  const f = await fixture();
  await Event.updateOne({ _id: f.event._id }, { $unset: { bankAccountInfo: '' } });
  const response = await api('/bookings/hold', 'POST', holdBody(f), f.u);
  assert.equal(response.vietQrUrl, null);
  assert.equal((await api('/bookings/' + response.booking._id + '/confirm', 'POST', { paymentMethod: 'VIETQR' }, f.u)).status, 409);
  assert.equal(await Payment.countDocuments({ bookingId: response.booking._id }), 0);
  assert.equal((await api('/bookings/' + response.booking._id + '/confirm', 'POST', { paymentMethod: 'WALLET' }, f.u)).status, 200);
  await Category.updateOne({ _id: f.category._id }, { price: 0 });
  const freeRunner = await user(), free = await hold(f, {}, freeRunner);
  assert.equal((await api('/bookings/' + free._id + '/confirm', 'POST', { paymentMethod: 'VIETQR' }, freeRunner)).status, 200);
});
test('Event creator is assigned server-side; organizer lists only owned events', async () => {
  const a = await ownedEvent(), b = await ownedEvent();
  assert.equal(a.event.createdBy, String(a.owner._id));
  const mine = await api('/admin/events', 'GET', null, a.owner);
  assert.deepEqual(mine.events.map(e => e._id), [a.event._id]);
  const orgs = await api('/organizations/mine', 'GET', null, a.owner);
  assert.deepEqual(orgs.organizations.map(o => o._id), [String(a.org._id)]);
  const newcomer = await user();
  assert.deepEqual((await api('/admin/events', 'GET', null, newcomer)).events, []);
  assert.equal((await api('/admin/events', 'POST', { ...a.event, slug: 'stolen-' + (++seq), organizerId: b.org._id }, a.owner)).status, 403);
  assert.equal((await api('/admin/events', 'POST', a.event)).status, 401);
  assert.equal((await api('/admin/events/' + a.event._id, 'GET', null, a.owner)).status, 200);
  await api('/admin/events/' + a.event._id, 'PATCH', { createdBy: b.owner._id }, a.owner);
  assert.equal(String((await Event.findById(a.event._id)).createdBy), String(a.owner._id));
});
test('Forged EVENT_ADMIN assignment cannot grant ownership or cross-event access', async () => {
  const a = await ownedEvent(), b = await ownedEvent();
  await EventAccount.create({ eventId: b.event._id, userId: a.owner._id, employeeName: 'Forged admin', accountType: 'EVENT_ADMIN', loginCode: 'FORGEDADMIN', createdBy: a.owner._id });
  for (const suffix of ['', '/staff', '/registrations', '/access']) assert.equal((await api('/admin/events/' + b.event._id + suffix, 'GET', null, a.owner)).status, 403, suffix);
  assert.equal((await api('/admin/events/' + b.event._id, 'PATCH', { name: 'Hijack' }, a.owner)).status, 403);
  assert.equal((await api('/admin/events/' + b.event._id + '/categories', 'POST', { name: 'Bad' }, a.owner)).status, 403);
  assert.equal((await api('/staff/events/' + b.event._id + '/search?q=test', 'GET', null, a.owner)).status, 403);
  assert.equal((await api('/admin/events', 'GET', null, a.owner)).events.length, 1);
  const adminAccount = await EventAccount.findOne({ eventId: a.event._id, accountType: 'EVENT_ADMIN' });
  assert.equal((await api('/staff/events/' + a.event._id + '/login', 'POST', { loginCode: adminAccount.loginCode })).status, 403);
  assert.equal((await api('/staff/events/' + a.event._id + '/search?q=test', 'GET', null, null, { 'x-login-code': adminAccount.loginCode })).status, 403);
  await EventAccount.updateOne({ _id: adminAccount._id }, { status: 'INACTIVE' });
  assert.equal((await api('/admin/events/' + a.event._id, 'GET', null, a.owner)).status, 403);
  assert.equal((await api('/admin/events', 'GET', null, a.owner)).events.length, 0);
  const global = await user('SUPER_ADMIN');
  assert.equal((await api('/admin/events/' + a.event._id, 'GET', null, global)).status, 403);
});
test('Staff creation, revocation and code rotation remain scoped to one event', async () => {
  const a = await ownedEvent(), b = await ownedEvent(), worker = await user();
  const path = '/admin/events/' + a.event._id + '/staff';
  const created = await api(path, 'POST', { employeeName: 'Checkin worker', accountType: 'CHECKIN', email: worker.email, eventId: b.event._id, userId: b.owner._id }, a.owner);
  assert.equal(created.status, 201, JSON.stringify(created));
  assert.equal(created.account.eventId, a.event._id);
  assert.equal(created.account.userId, String(worker._id));
  assert.equal((await api(path, 'POST', { employeeName: 'Escalation', accountType: 'EVENT_ADMIN' }, a.owner)).status, 400);
  assert.equal((await api(path, 'POST', { employeeName: 'Other', accountType: 'CHECKIN' }, worker)).status, 403);
  const pinHeaders = { 'x-login-code': created.account.loginCode };
  // Giải nháp chưa vận hành nên trạm chưa tra được người chạy; mở giải rồi mới kiểm phạm vi PIN.
  assert.equal((await api('/staff/events/' + a.event._id + '/search?q=test', 'GET', null, null, pinHeaders)).status, 409);
  await Event.updateOne({ _id: a.event._id }, { status: 'REGISTRATION_OPEN' });
  assert.equal((await api('/staff/events/' + a.event._id + '/search?q=test', 'GET', null, null, pinHeaders)).status, 200);
  assert.equal((await api('/staff/events/' + a.event._id + '/race-kit', 'POST', { bibNumber: 'NO' }, worker)).status, 403);
  assert.equal((await api('/staff/events/' + b.event._id + '/search?q=test', 'GET', null, worker)).status, 403);
  assert.equal((await api('/staff/events/' + b.event._id + '/search?q=test', 'GET', null, null, pinHeaders)).status, 401);
  const accountPath = path + '/' + created.account._id;
  assert.equal((await api('/admin/events/' + b.event._id + '/staff/' + created.account._id, 'PATCH', { status: 'INACTIVE' }, b.owner)).status, 404);
  const rotated = await api(accountPath, 'PATCH', { rotateCode: true }, a.owner);
  assert.equal(rotated.status, 200);
  assert.notEqual(rotated.account.loginCode, created.account.loginCode);
  assert.equal((await api('/staff/events/' + a.event._id + '/search?q=test', 'GET', null, null, pinHeaders)).status, 401);
  await api(accountPath, 'PATCH', { status: 'INACTIVE' }, a.owner);
  assert.equal((await api('/staff/events/' + a.event._id + '/search?q=test', 'GET', null, worker)).status, 403);
  await api(accountPath, 'PATCH', { status: 'ACTIVE' }, a.owner);
  await User.updateOne({ _id: worker._id }, { status: 'BANNED' });
  assert.equal((await api('/staff/events/' + a.event._id + '/login', 'POST', { loginCode: rotated.account.loginCode })).status, 401);
  const list = await api(path, 'GET', null, a.owner);
  assert.equal(list.accounts.find(a => a.accountType === 'EVENT_ADMIN').loginCode, undefined);
});
test('Legacy events without recorded creator deny organizer management; opening registration needs a category', async () => {
  const legacy = await fixture();
  await EventAccount.create({ eventId: legacy.event._id, userId: legacy.u._id, employeeName: 'Legacy admin', accountType: 'EVENT_ADMIN', loginCode: 'LEGACY', createdBy: legacy.u._id });
  assert.equal((await api('/admin/events/' + legacy.event._id, 'GET', null, legacy.u)).status, 403);
  const a = await ownedEvent();
  assert.equal((await api('/admin/events/' + a.event._id, 'PATCH', { status: 'REGISTRATION_OPEN' }, a.owner)).status, 409);
  const category = await api('/admin/events/' + a.event._id + '/categories', 'POST', { code: '5K', name: '5 km', distance: 5, price: 100000, quotaTotal: 10 }, a.owner);
  assert.equal(category.status, 201);
  assert.equal((await api('/admin/events/' + a.event._id, 'PATCH', { status: 'REGISTRATION_OPEN' }, a.owner)).status, 200);
});

test('Legacy ownership recovery is dry-run by default and never overwrites an established creator', async () => {
  const f = await fixture();
  await Event.collection.updateOne({ _id: f.event._id }, { $set: { createdBy: null } });
  await EventAccount.deleteMany({ eventId: f.event._id });
  const execFile = require('node:util').promisify(require('node:child_process').execFile);
  const script = require('node:path').resolve(__dirname, '../scripts/setLegacyEventCreator.js');
  const args = [script, '--event-id', String(f.event._id), '--creator-email', f.u.email];
  const options = { env: { ...process.env, MONGODB_URI: repl.getUri('runfurther_test') }, windowsHide: true };
  const preview = await execFile(process.execPath, args, options);
  assert.match(preview.stdout, /DRY_RUN/);
  assert.equal((await Event.findById(f.event._id)).createdBy, null);
  await execFile(process.execPath, [...args, '--apply'], options);
  assert.equal(String((await Event.findById(f.event._id)).createdBy), String(f.u._id));
  assert.equal((await api('/admin/events/' + f.event._id, 'GET', null, f.u)).status, 200);
  await assert.rejects(execFile(process.execPath, [...args, '--apply'], options));
  assert.equal(await EventAccount.countDocuments({ eventId: f.event._id, accountType: 'EVENT_ADMIN' }), 1);
});

test('event search folds Vietnamese, ranks before pagination and supports distance ranges', async () => {
  const ids=[];
  try {
    for (const [slug,name,city,state,distance] of [
      ['search-can-tho','Cần Thơ Heritage','Cần Thơ','ACTIVE',21.1],
      ['search-river','Đường chạy sông Hậu','Cần Thơ','ACTIVE',42.195],
      ['search-hidden','Cần Thơ bí mật','Cần Thơ','HIDDEN',21],
      ['search-other','Giải miền núi','Đà Lạt','ACTIVE',50],
    ]) {
      const event=await Event.create({slug,name,status:'REGISTRATION_OPEN',moderation:{state},location:{city:city+' Khu kiểm thử tìm kiếm',venue:'Công viên'},dateInfo:{raceDate:'2030-05-01',registrationStart:'2029-01-01',registrationEnd:'2030-04-01'}});
      ids.push(event._id);
      await Category.create({eventId:event._id,name:'Cự ly thử',code:'TEST',distance,price:100000,quotaTotal:100});
    }
    const query=async values=>{const r=await fetch(base+'/events?'+new URLSearchParams({city:"khu kiem thu tim kiem",...values}));assert.equal(r.status,200);return r.json();};
    const a=await query({search:'can tho',limit:1});
    assert.equal(a.pagination.total,2); assert.equal(a.events[0].slug,'search-can-tho');
    const b=await query({search:'CẦN THƠ',limit:1,page:2});
    assert.equal(b.events[0].slug,'search-river');
    const c=await query({city:'can tho khu kiem thu tim kiem',distanceMin:21,distanceMax:42});
    assert.deepEqual(c.events.map(e=>e.slug),['search-can-tho']);
    const d=await query({search:'can tho heritage'}); assert.equal(d.pagination.total,1);
    const escaped=await query({search:'.*'}); assert.equal(escaped.pagination.total,0);
  } finally {await Category.deleteMany({eventId:{$in:ids}});await Event.deleteMany({_id:{$in:ids}});}
});

test('cancelled or completed event hides pending QR and rejects transfer confirmation', async () => {
  for (const status of ['CANCELLED','COMPLETED']) {
    const f=await fixture();
    const held=await api('/bookings/hold','POST',holdBody(f),f.u);
    assert.equal(held.status,201); assert.ok(held.vietQrUrl);
    await Event.updateOne({_id:f.event._id},{$set:{status}});
    const view=await api('/bookings/'+held.booking._id,'GET',null,f.u);
    assert.equal(view.status,200); assert.equal(view.paymentBlocked,true); assert.equal(view.vietQrUrl,null);
    const confirm=await api('/bookings/'+held.booking._id+'/confirm','POST',{paymentMethod:'VIETQR'},f.u);
    assert.equal(confirm.status,409);
    assert.equal(await Payment.countDocuments({bookingId:held.booking._id}),0);
    assert.equal(await Registration.countDocuments({'payment.bookingId':held.booking._id}),0);
  }
});

test('checkout releases expired holds only for its event; background sweep handles the rest', async () => {
  const a=await fixture(1),b=await fixture(1);
  const heldA=await api('/bookings/hold','POST',holdBody(a),a.u);
  const heldB=await api('/bookings/hold','POST',holdBody(b),b.u);
  await Booking.updateMany({_id:{$in:[heldA.booking._id,heldB.booking._id]}},{$set:{expiresAt:new Date(Date.now()-1000)}});
  assert.equal((await api('/bookings/hold','POST',holdBody(a),a.u)).status,201);
  assert.equal((await Booking.findById(heldA.booking._id)).status,'EXPIRED');
  assert.equal((await Booking.findById(heldB.booking._id)).status,'HOLD');
  await expireBookings();
  assert.equal((await Booking.findById(heldB.booking._id)).status,'EXPIRED');
  assert.equal((await Category.findById(b.category._id)).quotaHold,0);
});
