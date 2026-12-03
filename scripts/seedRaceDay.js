// Chạy thủ công trong cmd: set DEMO_PASSWORD=<mật khẩu thử>
// Sau đó: node scripts/seedRaceDay.js
// Chỉ dùng .env dev; chạy lại sẽ dừng, không đặt lại kết quả đang tập demo.
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const { hashPassword, PASSWORD_MIN_LENGTH } = require('../src/backend/services/password');
const { staffRoles } = require('../src/backend/services/staffPolicy');
const { STATION_KINDS } = require('../src/lib/stationKinds.cjs');
const sourceModels = [
  require('../src/backend/models/User'), require('../src/backend/models/Event'),
  require('../src/backend/models/EventAccount'), require('../src/backend/models/Station'),
  require('../src/backend/models/EventCategory'), require('../src/backend/models/Booking'),
  require('../src/backend/models/Registration'),
];
const SLUG = 'race-day-dev';
const OWNER_EMAIL = 'race-day.owner@example.com';

function assertDevUri(uri) {
  const refusal = () => { throw new Error('Chỉ cho phép host 127.0.0.1 hoặc localhost và DB runfurther_dev.'); };
  // Không dùng includes: userinfo, hậu tố host và seed list có thể che một máy khác.
  if (typeof uri !== 'string' || /\s/.test(uri) ||
      !/^mongodb:\/\/(?:[^@/?#]+@)?(?:127\.0\.0\.1|localhost)(?::[0-9]+)?\/runfurther_dev(?:\?[^#]*)?$/.test(uri)) refusal();
  let parsed;
  try { parsed = new URL(uri); } catch { refusal(); }
  // Chỉ nhận các tùy chọn kết nối dev, không cho tùy chọn ghi đè đích DB.
  const allowed = new Set(['replicaset', 'authsource', 'authmechanism', 'directconnection', 'retrywrites', 'w']);
  for (const key of parsed.searchParams.keys()) if (!allowed.has(key.toLowerCase())) refusal();
}

async function seedRaceDay({ uri, password } = {}) {
  assertDevUri(uri);
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`Cần DEMO_PASSWORD dài ít nhất ${PASSWORD_MIN_LENGTH} ký tự.`);
  }
  // Kết nối riêng giúp không bao giờ ghi nhầm vào kết nối mặc định của tiến trình gọi.
  const connection = mongoose.createConnection(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await connection.asPromise();
    const models = Object.fromEntries(sourceModels.map(model =>
      [model.modelName, connection.model(model.modelName, model.schema)]));
    const { User, Event, EventAccount, Station, EventCategory, Booking, Registration } = models;
    await Promise.all(Object.values(models).map(model => model.init()));
    const passwordHash = await hashPassword(password);
    const now = new Date();
    const day = 86400000;
    const session = await connection.startSession();
    try {
      return await session.withTransaction(async () => {
        if (await Event.exists({ slug: SLUG }).session(session) ||
            await User.exists({ email: OWNER_EMAIL }).session(session)) {
          throw new Error('Dữ liệu ngày đua đã có; không ghi đè.');
        }
        const [owner] = await User.create([{ email: OWNER_EMAIL, fullName: 'Chủ giải ngày đua thử',
          systemRole: 'ORGANIZER', passwordHash }], { session });
        const [event] = await Event.create([{ slug: SLUG, name: 'Ngày đua thử RunFurther', createdBy: owner._id,
          status: 'REGISTRATION_CLOSED', dateInfo: { registrationStart: new Date(+now - 7 * day),
            registrationEnd: new Date(+now - day), raceDate: now },
          location: { city: 'Huế', venue: 'Công viên · dữ liệu thử' } }], { session });
        const stations = {};
        const kilometers = { TIMING: 0, WATER_STATION: 5, MEDICAL: 10, CHECKPOINT: 8, MARSHAL: 3, VOLUNTEER: 0 };
        for (const [kind, identity] of Object.entries(STATION_KINDS)) {
          [stations[kind]] = await Station.create([{ eventId: event._id, kind, km: kilometers[kind],
            name: `${identity.label} · km ${kilometers[kind]}` }], { session });
        }
        const accounts = [];
        for (const role of staffRoles) {
          const station = stations[role];
          const [account] = await EventAccount.create([{ eventId: event._id,
            userId: role === 'EVENT_ADMIN' ? owner._id : null, employeeName: `Nhân sự thử ${role}`,
            accountType: role, loginCode: `RD-${randomUUID()}`, createdBy: owner._id,
            assignment: station ? { stationId: station._id, locationName: station.name, km: station.km }
              : { locationName: 'Khu xuất phát' } }], { session });
          accounts.push(account);
        }
        const categories = await EventCategory.create([10, 21].map(distance => ({ eventId: event._id,
          code: `${distance}K`, name: `${distance}K`, distance, price: 0, quotaTotal: 20, quotaSold: 20,
          rules: { cutOffTimeMinutes: distance === 10 ? 120 : 240 } })), { session, ordered: true });
        const checkin = accounts.find(account => account.accountType === 'CHECKIN');
        const bibNumbers = [];
        for (let i = 0; i < 40; i += 1) {
          const category = categories[Math.floor(i / 20)];
          const number = String(i + 1).padStart(4, '0');
          const runnerProfile = { fullName: `Người chạy thử ${number}`, email: `race-day.runner.${number}@example.com`,
            phone: '0900000000', birthday: '1996-01-01', gender: i % 2 ? 'Nữ' : 'Nam' };
          const [runner] = await User.create([{ ...runnerProfile, passwordHash }], { session });
          const [booking] = await Booking.create([{ orderCode: `RD-${randomUUID()}`, userId: runner._id,
            eventId: event._id, categoryId: category._id, runnerInfo: runnerProfile,
            price: 0, totalAmount: 0, finalAmount: 0, status: 'PAID', expiresAt: now }], { session });
          const bibNumber = `${category.code}-${number}`;
          await Registration.create([{ userId: runner._id, eventId: event._id, categoryId: category._id,
            bibNumber, qrToken: randomUUID(), status: 'CHECKED_IN', runnerProfile,
            payment: { bookingId: booking._id, paidAmount: 0, paymentMethod: 'VIETQR' },
            logistics: { hasCheckedIn: true, checkedInAt: now, checkedInBy: checkin._id, wave: i % 20 < 10 ? 'A' : 'B' } }], { session });
          bibNumbers.push(bibNumber);
        }
        // Để trống súng và kết quả để người thử thực hiện trọn luồng qua API thật.
        return { eventId: String(event._id), slug: event.slug, ownerEmail: OWNER_EMAIL,
          staff: accounts.map(account => ({ role: account.accountType, loginCode: account.loginCode,
            locationName: account.assignment.locationName, km: account.assignment.km })),
          categories: categories.map(category => ({ categoryId: String(category._id), code: category.code, waves: ['A', 'B'] })), bibNumbers };
      });
    } finally { await session.endSession(); }
  } finally { await connection.close(); }
}

if (require.main === module) {
  require('dotenv').config();
  seedRaceDay({ uri: process.env.MONGODB_URI, password: process.env.DEMO_PASSWORD })
    .then(result => console.log(JSON.stringify(result, null, 2)))
    .catch(error => {
      // Không in lỗi driver vì có thể chứa chuỗi kết nối và mật khẩu.
      console.error(error.message.startsWith('Chỉ cho phép') || error.message.startsWith('Cần DEMO_PASSWORD') ||
        error.message.startsWith('Dữ liệu ngày đua đã có') ? error.message : 'Không thể tạo dữ liệu ngày đua thử; không in chi tiết kết nối.');
      process.exitCode = 1;
    });
}

module.exports = { assertDevUri, seedRaceDay };
