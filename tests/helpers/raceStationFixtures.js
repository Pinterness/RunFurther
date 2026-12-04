const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const Event = require('../../src/backend/models/Event');
const EventAccount = require('../../src/backend/models/EventAccount');
const Station = require('../../src/backend/models/Station');
const EventCategory = require('../../src/backend/models/EventCategory');
const Registration = require('../../src/backend/models/Registration');
let seq = 0;
function fixtures(harness) {
  const { request, createUser } = harness;
  async function race() {
    const owner = await createUser();
    const event = await Event.create({ slug: 'tram-ngay-dua-' + (++seq), name: 'Ngày đua thử', createdBy: owner.id, status: 'REGISTRATION_CLOSED', location: { city: 'Huế', venue: 'Công viên' },
      dateInfo: { registrationStart: new Date(Date.now() - 86400000), registrationEnd: new Date(Date.now() - 3600000), raceDate: new Date() } });
    await EventAccount.create({ eventId: event._id, userId: owner.id, employeeName: 'Chủ giải', accountType: 'EVENT_ADMIN', loginCode: 'OWNER' + (++seq), createdBy: owner.id });
    return { owner, event, path: '/staff/events/' + event._id, admin: '/admin/events/' + event._id };
  }
  async function actor(f, role = 'WATER_STATION', { km = 5, user = null, station = null } = {}) {
    if (require('../../src/lib/stationKinds.cjs').isStationRole(role)) station ||= await Station.create({ eventId: f.event._id, name: 'Trạm ' + (++seq), kind: role, km });
    const account = await EventAccount.create({ eventId: f.event._id, userId: user?.id, employeeName: 'Người trực ' + (++seq), accountType: role, loginCode: 'STATION' + seq, createdBy: f.owner.id,
      assignment: station ? { stationId: station._id, locationName: station.name, km } : {} });
    return { account, station, auth: user ? { as: user } : { headers: { 'x-login-code': account.loginCode } } };
  }
  const report = (f, who, body) => request(f.path + '/reports', { method: 'POST', ...who.auth, body: { clientId: randomUUID(), ...body } });
  async function ticket(f, change = {}) {
    f.category ||= await EventCategory.create({ eventId: f.event._id, code: '21K', name: '21K', distance: 21, quotaTotal: 100 });
    return Registration.create({ eventId: f.event._id, categoryId: f.category._id, userId: f.owner.id, bibNumber: 'BIB-' + (++seq), qrToken: randomUUID(),
      runnerProfile: { fullName: 'Người chạy', email: f.owner.email, phone: '0900000000', birthday: '1990-01-01' }, payment: { bookingId: new mongoose.Types.ObjectId(), paidAmount: 0 }, logistics: { hasCheckedIn: true }, ...change });
  }
  return { race, actor, report, ticket };
}
module.exports = { fixtures };
