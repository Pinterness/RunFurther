const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'isolated-event-content-secret';

const { app } = require('../src/backend/server');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const EventAccount = require('../src/backend/models/EventAccount');
const Organization = require('../src/backend/models/Organization');
const OrganizerApplication = require('../src/backend/models/OrganizerApplication');
const Booking = require('../src/backend/models/Booking');
const { createBackendHarness } = require('./helpers/backendHarness');
const { component, nodes, text } = require('./helpers/eventContentUI.cjs');

const harness = createBackendHarness({ app, dbName: 'runfurther_event_content' });
const { createUser, request } = harness;
before(harness.start);
after(harness.stop);

const DAY = 86400000;
let sequence = 0;
const runnerInfo = { fullName: 'Người chạy P28', email: 'p28@test.local', phone: '0900000000', birthday: '1995-04-12', nationality: 'Việt Nam' };
const addon = { code: 'photoPackage', name: 'Gói ảnh theo giải', price: 230000, enabled: true };
const content = () => ({
  description: 'Chạy dọc sông Hương.\nCùng nhau về đích.',
  schedule: [{ time: '05:30', label: 'Xuất phát cự ly 21 km' }],
  kitPickup: { place: 'Nhà thi đấu Huế', from: '2030-03-01T01:00:00.000Z', to: '2030-03-01T10:00:00.000Z', note: 'Mang giấy tờ.\nNhận trước ngày đua.' },
  benefits: ['Áo chạy', 'Huy chương hoàn thành'],
  addons: [{ ...addon }],
});

function eventInput(extra = {}) {
  return {
    slug: 'giai-p28-' + (++sequence), name: 'Giải thử P28', status: 'REGISTRATION_OPEN',
    dateInfo: { registrationStart: new Date(Date.now() - DAY), registrationEnd: new Date(Date.now() + DAY), raceDate: new Date(Date.now() + 30 * DAY) },
    location: { city: 'Huế', venue: 'Bờ sông Hương' }, ...extra,
  };
}

async function openEvent(extra = {}) {
  const owner = await createUser();
  const org = await Organization.create({ name: 'BTC P28', slug: 'btc-p28-' + (++sequence), ownerId: owner.id });
  await OrganizerApplication.create({ userId: owner.id, organizationName: org.name, phone: '0900000000', description: 'Tổ chức giải thử', status: 'APPROVED' });
  const event = await Event.create(eventInput({ createdBy: owner.id, organizerId: org._id, ...extra }));
  const category = await EventCategory.create({ eventId: event._id, code: '21K', name: 'Bán marathon', distance: 21, price: 100000, quotaTotal: 50 });
  await EventAccount.create({ eventId: event._id, userId: owner.id, employeeName: 'Chủ giải P28', accountType: 'EVENT_ADMIN', loginCode: 'OWNERP28' + (++sequence), createdBy: owner.id });
  return { owner, org, event, category };
}

const hold = (runner, fixture, extra = {}) => request('/bookings/hold', {
  method: 'POST', as: runner,
  body: { eventId: fixture.event._id, categoryId: fixture.category._id, runnerInfo, paymentMethod: 'WALLET', ...extra },
});

describe('Task 4 · Chủ giải nhập nội dung bằng form dùng chung', () => {
  function editor(event, failure) {
    let payload;
    const render = component('src/components/site/EventEditor.jsx', { './EventImageUpload': () => null, './BankFields': () => null, '../../lib/statusLabels': { eventStatuses: { DRAFT: 'Bản nháp' } } });
    const props = { event, organizations: [{ _id: 'org', name: 'BTC' }], onSave: async value => { if (failure) return { error: failure }; payload = value; return { event: value }; } };
    const tree = () => render(props);
    const field = name => { const node = nodes(tree(), n => n.props?.name === name)[0]; assert.ok(node, 'Chưa có ô ' + name); return node; };
    const fill = (name, value) => field(name).props.onChange({ target: { name, value } });
    const click = label => { const button = nodes(tree(), n => n.type === 'button' && text(n) === label)[0]; assert.ok(button, 'Chưa có nút ' + label); button.props.onClick(); };
    return { tree, field, fill, click, submit: async () => { await tree().props.onSubmit({ preventDefault() {} }); return payload; } };
  }
  it('G1 · lỗi phía form gắn đúng ô, giữ gợi ý và chặn gửi', async () => {
    const ui = editor(eventInput(content()));
    ui.fill('description', '<b>Sai</b>');
    assert.equal(await ui.submit(), undefined);
    const input = ui.field('description');
    assert.equal(input.props['aria-invalid'], true);
    assert.equal(input.props['aria-describedby'], 'description-limit error-description');
    assert.ok(nodes(ui.tree(), n => n.props?.id === 'error-description' && n.props?.role === 'alert').length);
  });
  it('G1 · lỗi API chỉ đúng ô con trong lịch trình', async () => {
    const ui = editor(eventInput(content()), { field: 'schedule.0.label', message: 'Nhãn lịch trình không hợp lệ.' });
    await ui.submit();
    assert.equal(ui.field('schedule-label-0').props['aria-invalid'], true);
    assert.ok(nodes(ui.tree(), n => n.props?.id === 'error-schedule-0-label' && text(n) === 'Nhãn lịch trình không hợp lệ.').length);
  });
  for (const [key, firstName, remove, add] of [['schedule', 'schedule-time-', 'Xóa mốc ', 'Thêm mốc lịch trình'], ['benefits', 'benefit-', 'Xóa quyền lợi ', 'Thêm quyền lợi'], ['addons', 'addon-code-', 'Xóa dịch vụ ', 'Thêm dịch vụ']]) it('G2 · xóa ' + key + ' giữ khóa và chuyển focus kế tiếp, trước, nút thêm', () => {
    const fixture = content();
    fixture[key] = key === 'benefits' ? ['Một', 'Hai', 'Ba'] : [0, 1, 2].map(i => ({ ...fixture[key][0], code: 'goi' + i }));
    const ui = editor(eventInput(fixture));
    const rows = () => nodes(ui.tree(), n => n.props?.className === (key === 'addons' ? 'event-addon-editor' : 'event-content-row') && nodes(n, child => child.props?.name?.startsWith(firstName)).length);
    const before = rows().map(n => n.key);
    let focused;
    const form = ui.tree();
    assert.ok(form.props.ref, 'Form phải có điểm giữ focus sau xóa dòng');
    form.props.ref.current = { querySelector: selector => ({ focus: () => { focused = selector; } }) };
    ui.click(remove + '2');
    assert.deepEqual(rows().map(n => n.key), [before[0], before[2]], 'Khóa của dòng còn lại phải ổn định');
    assert.equal(focused, `[name="${firstName}1"]`);
    ui.click(remove + '2'); ui.tree();
    assert.equal(focused, `[name="${firstName}0"]`);
    ui.click(remove + '1'); ui.tree();
    assert.equal(focused, `[data-add-row="${key}"]`);
    assert.ok(nodes(ui.tree(), n => n.props?.['data-add-row'] === key && text(n) === add).length);
  });
  it('T1 · form giới hạn giá dịch vụ ở 50 triệu đồng', () => {
    assert.equal(editor().field('addon-price-0').props.max, 50000000);
  });
  it('T2 · form giới hạn và đếm ký tự cho từng ô nội dung', () => {
    const ui = editor(eventInput(content()));
    for (const [name, limit] of [['schedule-label-0', 120], ['kitPlace', 200], ['kitNote', 1000], ['addon-name-0', 80], ['addon-code-0', 40]]) {
      assert.equal(ui.field(name).props.maxLength, limit, name);
      assert.ok(text(ui.tree()).includes('/' + limit + ' ký tự'), name + ' cần dòng đếm');
    }
    assert.doesNotThrow(() => new RegExp(ui.field('addon-code-0').props.pattern, 'v'), 'Mẫu mã dịch vụ phải hợp lệ với chuẩn pattern của trình duyệt');
  });
  it('D2 · đổi giờ thi đấu nhắc kiểm lịch trình, đổi ngày cùng giờ không nhắc', () => {
    const fixture = eventInput(content());
    fixture.dateInfo.raceDate = new Date('2030-03-03T05:30:00');
    const ui = editor(fixture);
    ui.fill('raceDate', '2030-03-04T05:30');
    assert.equal(nodes(ui.tree(), n => n.props?.role === 'status').length, 0);
    ui.fill('raceDate', '2030-03-04T06:30');
    assert.ok(nodes(ui.tree(), n => n.props?.role === 'status').some(n => text(n) === 'Giờ thi đấu đã đổi từ 05:30 sang 06:30. Kiểm lại các mốc xuất phát trong lịch trình.'));
  });
  it('form tạo mới gửi mô tả xuống dòng, lịch trình thêm xóa, kit, quyền lợi và giá dịch vụ đã tắt', async () => {
    const ui = editor();
    for (const [name, value] of Object.entries({ name: 'Giải thử', slug: 'giai-thu', raceDate: '2030-03-03T05:30', registrationStart: '2030-01-01T08:00', registrationEnd: '2030-02-28T08:00', description: content().description, kitPlace: 'Nhà thi đấu Huế', kitFrom: '2030-03-01T08:00', kitTo: '2030-03-01T17:00', kitNote: 'Mang giấy tờ' })) ui.fill(name, value);
    ui.click('Thêm mốc lịch trình'); ui.fill('schedule-time-0', '05:30'); ui.fill('schedule-label-0', 'Xuất phát');
    ui.click('Thêm mốc lịch trình'); ui.click('Xóa mốc 2');
    ui.click('Thêm quyền lợi'); ui.fill('benefit-0', 'Huy chương');
    ui.fill('addon-price-0', '230000');
    ui.field('addon-enabled-0').props.onChange({ target: { checked: false } });
    const payload = await ui.submit();
    assert.equal(payload.description, content().description);
    assert.deepEqual(JSON.parse(JSON.stringify(payload.schedule)), [{ time: '05:30', label: 'Xuất phát' }]);
    assert.equal(payload.kitPickup.place, 'Nhà thi đấu Huế');
    assert.equal(payload.kitPickup.note, 'Mang giấy tờ');
    assert.ok(payload.kitPickup.from.endsWith('Z'));
    assert.deepEqual(JSON.parse(JSON.stringify(payload.benefits)), ['Huy chương']);
    assert.equal(payload.addons[0].price, 230000); assert.equal(payload.addons[0].enabled, false);
    assert.equal(Object.hasOwn(payload, 'startTime'), false);
    assert.ok(nodes(ui.tree(), n => n.props?.role === 'status').some(n => text(n) === 'Đã lưu thông tin sự kiện.'));
  });
  it('form sửa giữ nội dung cũ, cho xóa hết và gửi mảng rỗng rõ ràng', async () => {
    const ui = editor(eventInput({ ...content() }));
    assert.equal(ui.field('description').props.value, content().description);
    assert.equal(ui.field('addon-price-0').props.value, 230000);
    ui.fill('description', ''); ui.click('Xóa mốc 1'); ui.click('Xóa quyền lợi 1'); ui.click('Xóa quyền lợi 1'); ui.click('Xóa dịch vụ 1');
    const payload = await ui.submit();
    assert.equal(payload.description, '');
    for (const key of ['schedule', 'benefits', 'addons']) assert.equal(payload[key].length, 0, key);
  });
  it('form chặn thêm dòng khi đã đủ 20 mốc, 15 quyền lợi, 6 dịch vụ và giới hạn độ dài nhập', () => {
    const ui = editor(eventInput({ description: '', schedule: Array.from({ length: 20 }, () => ({ time: '05:00', label: 'Mốc' })), benefits: Array(15).fill('Quyền lợi'), addons: Array.from({ length: 6 }, (_, i) => ({ ...addon, code: 'goi-' + i })) }));
    for (const label of ['Thêm mốc lịch trình', 'Thêm quyền lợi', 'Thêm dịch vụ']) assert.equal(nodes(ui.tree(), n => n.type === 'button' && text(n) === label)[0].props.disabled, true);
    assert.equal(ui.field('description').props.maxLength, 5000);
    assert.equal(ui.field('benefit-0').props.maxLength, 120);
  });
});

describe('P28 · Sửa lỗi đã xác nhận', () => {
  it('G4 · CSS khổ hẹp cho ảnh bìa cao theo tên giải và dải ngày giờ', () => {
    const css = require('postcss').parse(require('node:fs').readFileSync('src/components/site/event-content.css', 'utf8'));
    const rules = {};
    css.walkAtRules('media', media => {
      if (!/max-width:\s*600px/.test(media.params)) return;
      media.walkRules(rule => { rules[rule.selector] = Object.fromEntries(rule.nodes.filter(node => node.type === 'decl').map(node => [node.prop, node.value])); });
    });
    assert.equal(rules['.event-cover']?.height, 'auto', 'Ảnh bìa khổ hẹp phải cao theo nội dung');
    assert.equal(rules['.event-cover-content']?.position, 'relative', 'Tên và dải giờ phải nằm trong luồng nội dung');
    assert.equal(rules['.event-cover > img']?.position, 'absolute', 'Ảnh nền không đẩy nội dung khỏi bìa');
  });
  it('G3 · dịch vụ ngừng bán có alert tại nhóm, nhận focus và giữ thông tin người chạy', async () => {
    const event = eventInput({ _id: 'event', ...content() });
    const category = { _id: 'category', name: '21K', price: 100000 };
    const render = component('src/app/(site)/events/[eventSlug]/register/page.jsx', {
      'next/navigation': { useRouter: () => ({}) }, 'next/link': () => null,
      '../../../../../lib/apiUrl': { API_BASE_URL: '/api', readApiJson: response => response.json() },
      '../../../../../lib/clientApi': { api: async () => ({ user: { fullName: 'Tên đã nhập', email: 'runner@test.local', phone: '0901234567' }, profile: { birthday: '1995-04-12', gender: 'Nam', nationality: 'Việt Nam', shirtSize: 'M', club: '', emergencyContact: '', emergencyPhone: '' } }) },
      '../../../../../lib/bookingGroups': {}, '../../../../../lib/eventPhase': { registrationPhase: () => ({ open: true }) },
      '../../../../../components/site/EventPhoto': () => null, '../../../../../components/site/TransferDetails': () => null,
      '../../../../../components/site/BirthdayField': () => null, '../../../../../components/site/NationalitySelect': () => null,
      '../../../../../lib/format': { formatPrice: String },
    }, { window: {}, localStorage: { getItem: () => 'token' }, fetch: async url => ({ ok: !url.endsWith('/hold'), status: url.endsWith('/hold') ? 409 : 200, json: async () => url.endsWith('/hold') ? { code: 'ADDON_UNAVAILABLE', message: 'Dịch vụ đã ngừng bán hoặc không thuộc giải này.' } : url.endsWith('/wallet') ? { runPoints: { balance: 0 } } : { event, categories: [category] } }) });
    const tree = () => render({ params: { eventSlug: event.slug }, searchParams: {} });
    tree(); await new Promise(resolve => setImmediate(resolve));
    let page = tree();
    const group = nodes(page, n => n.props?.className === 'checkout-addons')[0];
    let focused = false;
    if (group.props.ref) group.props.ref.current = { focus: () => { focused = true; } };
    await nodes(page, n => n.type === 'form')[0].props.onSubmit({ preventDefault() {} });
    page = tree();
    const updated = nodes(page, n => n.props?.className === 'checkout-addons')[0];
    assert.ok(nodes(updated, n => n.props?.role === 'alert' && text(n) === 'Một dịch vụ không còn được bán. Bỏ chọn dịch vụ đó để tiếp tục.').length, 'Nhóm dịch vụ phải có alert 409');
    assert.equal(focused, true, 'Nhóm dịch vụ phải nhận focus');
    assert.equal(nodes(page, n => n.props?.id === 'checkout-name')[0].props.value, 'Tên đã nhập');
    assert.equal(nodes(page, n => n.props?.id === 'checkout-phone')[0].props.value, '0901234567');
  });
  for (const [patch, field] of [[{ description: '<b>Sai</b>' }, 'description'], [{ schedule: [{ time: '05:30', label: 'Đúng' }, { time: '06:00', label: '' }] }, 'schedule.1.label'], [{ addons: [{ ...addon, price: -1 }] }, 'addons.0.price']]) it('G1 · API trả đường dẫn ô lỗi ' + field, async () => {
    const fixture = await openEvent();
    const response = await request('/admin/events/' + fixture.event._id, { method: 'PATCH', as: fixture.owner, body: patch });
    assert.equal(response.status, 400);
    assert.equal(response.body.field, field);
  });
  for (const [path, value] of [['addons.0.price', -1], ['addons.0.price', 1.5], ['addons.0.price', 50000001], ['addons.0.enabled', 'false'], ['addons.0.code', 'sai mã'], ['addons.0.name', 'a'.repeat(81)], ['schedule.0.label', 'a'.repeat(121)], ['kitPickup.place', 'a'.repeat(201)], ['kitPickup.note', 'a'.repeat(1001)]]) {
    it('D3 · sửa trường con ' + path + ' không lọt dữ liệu sai ' + String(value).slice(0, 12), async () => {
      const fixture = await openEvent(content());
      await assert.rejects(Event.findOneAndUpdate({ _id: fixture.event._id }, { $set: { [path]: value } }, { runValidators: true }), /Validation|Cast/);
    });
  }
  for (const patch of [{ price: '230000' }, { enabled: 'false' }]) it('D3 · tạo giải không ép kiểu ' + Object.keys(patch)[0], async () => {
    await assert.rejects(Event.create(eventInput({ addons: [{ ...addon, ...patch }] })), /Validation|Cast/);
  });
  it('D1 · xóa kit và các nội dung vẫn lưu rõ ràng để seed không điền lại', async () => {
    const fixture = await openEvent(content());
    const patch = { description: '', schedule: [], benefits: [], addons: [], kitPickup: {} };
    const response = await request('/admin/events/' + fixture.event._id, { method: 'PATCH', as: fixture.owner, body: patch });
    assert.equal(response.status, 200);
    const raw = await Event.collection.findOne({ _id: fixture.event._id });
    for (const [key, value] of Object.entries(patch)) assert.deepEqual(raw[key], value, key + ' đã xóa phải còn trong DB');
    assert.deepEqual(Object.keys(content()).filter(key => raw[key] === undefined), []);
  });
  for (const [label, patch] of [
    ['nhãn lịch trình', { schedule: [{ time: '05:30', label: 'a'.repeat(121) }] }],
    ['địa chỉ kit', { kitPickup: { place: 'a'.repeat(201) } }],
    ['ghi chú kit', { kitPickup: { note: 'a'.repeat(1001) } }],
    ['tên dịch vụ', { addons: [{ ...addon, name: 'a'.repeat(81) }] }],
    ['mã dịch vụ dài', { addons: [{ ...addon, code: 'a'.repeat(41) }] }],
    ['mã dịch vụ có khoảng trắng', { addons: [{ ...addon, code: 'anh dep' }] }],
  ]) it('T2 · API và model từ chối ' + label + ' sai giới hạn', async () => {
    const fixture = await openEvent();
    const response = await request('/admin/events/' + fixture.event._id, { method: 'PATCH', as: fixture.owner, body: patch });
    assert.equal(response.status, 400, label + ' phải trả 400, thực tế ' + response.status);
    await assert.rejects(Event.create(eventInput(patch)), /Validation/);
  });
  it('T1 · từ chối giá dịch vụ trên 50 triệu và nhận đúng trần', async () => {
    await assert.rejects(Event.create(eventInput({ addons: [{ ...addon, price: 50000001 }] })), /Validation/);
    await Event.create(eventInput({ addons: [{ ...addon, price: 50000000 }] }));
    const fixture = await openEvent();
    const response = await request('/admin/events/' + fixture.event._id, { method: 'PATCH', as: fixture.owner, body: { addons: [{ ...addon, price: 50000001 }] } });
    assert.equal(response.status, 400);
  });
  it('T1 · tổng tiền quá trần VietQR bị chặn trước khi giữ suất', async () => {
    const fixture = await openEvent({ bankAccountInfo: { bankBin: '970436', bankName: 'VCB', accountNo: '123456', accountName: 'BTC P28' } });
    await EventCategory.updateOne({ _id: fixture.category._id }, { price: 10000000000000 });
    const response = await hold(await createUser(), fixture, { paymentMethod: 'VIETQR' });
    assert.equal(response.status, 400, 'Tổng tiền vượt trần phải trả 400, thực tế ' + response.status);
    assert.equal(response.body.message, 'Tổng tiền vượt giới hạn thanh toán chuyển khoản. Vui lòng liên hệ ban tổ chức.');
    assert.equal((await EventCategory.findById(fixture.category._id)).quotaHold, 0);
    assert.equal(await Booking.countDocuments({ eventId: fixture.event._id }), 0);
  });
});

describe('Task 5 · Người chạy xem đủ thông tin và giờ xuất phát Việt Nam', () => {
  async function publicPage(extra = {}) {
    const React = require('react');
    const event = eventInput({ ...extra, categories: [], dateInfo: { registrationStart: '2029-01-01T00:00:00Z', registrationEnd: '2030-03-01T00:00:00Z', raceDate: '2030-03-02T22:30:00Z' } });
    const render = component('src/app/(site)/events/[eventSlug]/page.jsx', {
      'next/link': ({ children, ...props }) => React.createElement('a', props, children),
      '../../../../lib/events': { getEvent: async () => event },
      '../../../../components/events/VolunteerModal': () => null,
      '../../../../components/site/EventPhoto': () => null,
      '../../../../components/site/posts/EventForum': () => null,
      '../../../../lib/eventPhase': { registrationPhase: () => ({ open: true, key: 'open' }) },
      '../../../../lib/seo': {}, '../../../../lib/apiUrl': {},
    });
    return render({ params: Promise.resolve({ eventSlug: event.slug }) });
  }
  it('hiện mô tả chữ thuần, lịch trình, kit mở bản đồ bằng địa chỉ, quyền lợi và giờ cạnh ngày', async () => {
    const tree = await publicPage({ ...content(), description: 'Dòng một.\n<script>alert(1)</script>' });
    for (const id of ['introduction', 'race-schedule', 'kit-pickup', 'benefits']) assert.ok(nodes(tree, n => n.props?.id === id).length, 'Chưa có mục ' + id);
    const meta = nodes(tree, n => n.props?.className === 'event-cover-meta')[0];
    assert.ok(text(meta).includes('05:30'), 'Giờ xuất phát phải là 05:30 Việt Nam từ raceDate');
    assert.ok(text(tree).includes('Xuất phát cự ly 21 km'));
    const map = nodes(tree, n => n.type === 'a' && n.props?.href?.startsWith('https://www.google.com/maps/search/'))[0];
    assert.ok(map); assert.equal(new URL(map.props.href).searchParams.get('query'), content().kitPickup.place);
    const html = require('react-dom/server').renderToStaticMarkup(tree);
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'Mô tả phải được React escape');
    assert.equal(nodes(tree, n => n.props?.dangerouslySetInnerHTML || n.type === 'iframe').length, 0);
  });
  it('giải cũ ẩn hết mục trống, giữ đăng ký và chính sách cũ, không để link lịch trình rỗng', async () => {
    const tree = await publicPage();
    for (const id of ['introduction', 'race-schedule', 'kit-pickup', 'benefits']) assert.equal(nodes(tree, n => n.props?.id === id).length, 0);
    assert.equal(nodes(tree, n => n.props?.href === '#race-schedule').length, 0);
    assert.ok(text(tree).includes('Chính sách hủy vé')); assert.ok(text(tree).includes('Đăng ký – giữ chỗ 10 phút'));
    assert.equal(text(tree).includes('Thông tin chi tiết về race-kit'), false, 'Mục trống phải ẩn hẳn');
  });
  it('kit chỉ có ghi chú hoặc thời gian vẫn hiện, không tạo bản đồ khi thiếu địa chỉ', async () => {
    const tree = await publicPage({ kitPickup: { note: 'Mang giấy tờ', from: '2030-03-01T01:00:00Z' } });
    assert.ok(nodes(tree, n => n.props?.id === 'kit-pickup').length);
    assert.ok(text(tree).includes('Mang giấy tờ'));
    assert.equal(nodes(tree, n => n.type === 'a' && n.props?.href?.includes('google.com/maps')).length, 0);
  });
});

describe('Task 7 · Script giao diện phát hiện tràn ngang và tương phản kém', () => {
  function script() {
    const source = require('node:fs').readFileSync(require.resolve('../scripts/checkEventContentUI.js'), 'utf8');
    assert.ok(source.includes('if (require.main === module)'), 'Script chưa tách điểm chạy trình duyệt để kiểm helper an toàn');
    return require('../scripts/checkEventContentUI.js');
  }
  function fakePage({ overflow = false, ratio = 5.36 } = {}) {
    const widths = [], screenshots = [];
    return { widths, screenshots,
      setViewportSize: async ({ width }) => { widths.push(width); },
      evaluate: async () => overflow,
      locator: () => ({ evaluateAll: async () => [{ text: 'Mô tả giải', ratio, minimum: 4.5 }] }),
      screenshot: async options => { screenshots.push(options); },
    };
  }
  it('kiểm bốn khổ và chụp ảnh 1440px, 390px vào đúng thư mục p28', async t => {
    // Số đo giả chỉ kiểm nhánh kiểm tra; không in ra như kết quả từ trình duyệt thật.
    t.mock.method(console, 'log', () => {});
    const check = script(), page = fakePage();
    await check.checkViewports(page, 'noi-dung', 'label');
    assert.deepEqual(page.widths, [1440, 768, 390, 360, 1440]);
    assert.deepEqual(page.screenshots.map(item => item.path), [1440, 390].map(width => require('node:path').join('.codex-scratch', 'p28', `noi-dung-${width}.png`)));
    assert.ok(page.screenshots.every(item => item.fullPage && item.animations === 'disabled'));
  });
  it('tràn ngang hoặc tương phản dưới 4,5:1 phải làm script thất bại', async () => {
    const check = script();
    await assert.rejects(check.checkViewports(fakePage({ overflow: true }), 'form', 'label'), /tràn ngang/);
    await assert.rejects(check.checkContrast(fakePage({ ratio: 4.49 }), 'label'), /Tương phản/);
  });
});

describe('Task 1 · Nội dung giải có giới hạn và giữ tương thích giải cũ', () => {
  for (const [label, patch, field] of [
    ['mô tả quá 5.000 ký tự', { description: 'a'.repeat(5001) }, 'description'],
    ['mô tả chứa HTML', { description: '<script>alert(1)</script>' }, 'description'],
    ['mô tả chứa chú thích HTML', { description: '<!-- ghi chú -->' }, 'description'],
    ['lịch trình quá 20 mục', { schedule: Array.from({ length: 21 }, () => ({ time: '05:30', label: 'Xuất phát' })) }, 'schedule'],
    ['giờ lịch trình không hợp lệ', { schedule: [{ time: '25:00', label: 'Xuất phát' }] }, 'schedule'],
    ['lịch trình thiếu nhãn', { schedule: [{ time: '05:30', label: '' }] }, 'schedule'],
    ['nơi nhận kit chứa HTML', { kitPickup: { place: '<img src=x onerror=alert(1)>' } }, 'kitPickup'],
    ['thời gian nhận kit đảo ngược', { kitPickup: { from: '2030-03-02T10:00:00Z', to: '2030-03-01T10:00:00Z' } }, 'kitPickup'],
    ['quyền lợi quá 15 mục', { benefits: Array(16).fill('Huy chương') }, 'benefits'],
    ['một quyền lợi quá 120 ký tự', { benefits: ['a'.repeat(121)] }, 'benefits'],
    ['dịch vụ thêm quá 6 gói', { addons: Array.from({ length: 7 }, (_, i) => ({ ...addon, code: 'goi-' + i })) }, 'addons'],
    ['dịch vụ thêm trùng mã', { addons: [{ ...addon }, { ...addon }] }, 'addons'],
    ['giá dịch vụ âm', { addons: [{ ...addon, price: -1 }] }, 'addons'],
    ['giá dịch vụ lẻ đồng', { addons: [{ ...addon, price: 1.5 }] }, 'addons'],
    ['giá dịch vụ vượt số nguyên an toàn', { addons: [{ ...addon, price: Number.MAX_SAFE_INTEGER + 1 }] }, 'addons'],
  ]) {
    it('từ chối ' + label, async () => {
      await assert.rejects(new Event(eventInput(patch)).validate(), error => error.name === 'ValidationError' && Object.keys(error.errors).some(key => key.startsWith(field)), label + ' phải bị từ chối');
    });
  }

  it('lưu đủ nội dung ở giới hạn, giữ xuống dòng và giờ dự kiến chỉ nằm trong raceDate', async () => {
    const input = eventInput({ ...content(), description: 'a'.repeat(4998) + '\nb',
      schedule: Array.from({ length: 20 }, () => ({ time: '05:30', label: 'Xuất phát' })),
      benefits: Array(15).fill('a'.repeat(120)),
      addons: Array.from({ length: 6 }, (_, i) => ({ ...addon, code: 'goi-' + i })),
    });
    const event = await Event.create(input);
    const saved = await Event.findById(event._id).lean();
    assert.equal(saved.description, input.description);
    assert.equal(saved.schedule.length, 20);
    assert.equal(saved.benefits.length, 15);
    assert.equal(saved.addons.length, 6);
    assert.equal(saved.kitPickup.note, input.kitPickup.note);
    assert.equal(saved.dateInfo.raceDate.toISOString(), input.dateInfo.raceDate.toISOString());
    assert.equal(Event.schema.path('startTime'), undefined);
  });

  it('giải cũ thực sự thiếu addons vẫn mua hai gói đúng 150.000đ và 100.000đ', async () => {
    const fixture = await openEvent();
    const raw = await Event.collection.findOne({ _id: fixture.event._id });
    assert.equal(Object.hasOwn(raw, 'addons'), false, 'không tự lưu mảng rỗng cho giải thiếu addons');
    const response = await hold(await createUser(), fixture, { addons: { photoPackage: true, pastaParty: true } });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.booking.totalAmount, 350000);
  });

  it('lưu addons rỗng là không bán gói nào, khác với giải thiếu trường', async () => {
    const event = await Event.create(eventInput({ addons: [] }));
    const loaded = await Event.findById(event._id);
    loaded.name = 'Giải không bán gói thêm';
    await loaded.save();
    const raw = await Event.collection.findOne({ _id: event._id });
    assert.deepEqual(raw.addons, []);
  });
});

describe('Task 2 · Ban tổ chức nhập nội dung giải qua API hiện có', () => {
  it('chủ đơn vị đã duyệt tạo được bản nháp với đủ nội dung và giữ nguyên giờ trong raceDate', async () => {
    const fixture = await openEvent();
    const input = eventInput({ ...content(), organizerId: String(fixture.org._id), startTime: '23:59' });
    const response = await request('/admin/events', { method: 'POST', as: fixture.owner, body: input });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.event.description, input.description);
    assert.deepEqual(response.body.event.schedule, input.schedule);
    assert.deepEqual(response.body.event.kitPickup, input.kitPickup);
    assert.deepEqual(response.body.event.benefits, input.benefits);
    assert.deepEqual(response.body.event.addons, input.addons);
    assert.equal(response.body.event.status, 'DRAFT');
    assert.equal(response.body.event.startTime, undefined);
    assert.equal(response.body.event.dateInfo.raceDate, input.dateInfo.raceDate.toISOString());
  });

  it('chủ giải sửa được toàn bộ nội dung, API đọc lại giữ đúng xuống dòng và giá', async () => {
    const fixture = await openEvent();
    const patch = content();
    const response = await request('/admin/events/' + fixture.event._id, { method: 'PATCH', as: fixture.owner, body: patch });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    for (const field of Object.keys(patch)) assert.deepEqual(response.body.event[field], patch[field], field);
    const read = await request('/admin/events/' + fixture.event._id, { as: fixture.owner });
    assert.equal(read.status, 200, JSON.stringify(read.body));
    for (const field of Object.keys(patch)) assert.deepEqual(read.body.event[field], patch[field], field);
  });

  it('sửa tên không xóa nội dung đã lưu và không tự biến addons thiếu thành mảng rỗng', async () => {
    for (const extra of [{}, content(), { addons: [] }]) {
      const fixture = await openEvent(extra);
      const before = await Event.findById(fixture.event._id).lean();
      const response = await request('/admin/events/' + fixture.event._id, { method: 'PATCH', as: fixture.owner, body: { name: 'Tên giải mới' } });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      const saved = await Event.findById(fixture.event._id).lean();
      for (const field of Object.keys(content())) assert.deepEqual(saved[field], before[field], field);
    }
  });

  it('chủ giải chủ động xóa nội dung và ngừng bán mọi dịch vụ bằng mảng rỗng', async () => {
    const fixture = await openEvent(content());
    const patch = { description: '', schedule: [], benefits: [], addons: [], kitPickup: {} };
    const response = await request('/admin/events/' + fixture.event._id, { method: 'PATCH', as: fixture.owner, body: patch });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const saved = await Event.findById(fixture.event._id).lean();
    for (const field of ['description', 'schedule', 'benefits', 'addons']) assert.deepEqual(saved[field], patch[field], field);
    assert.equal(saved.kitPickup?.place, undefined);
  });

  it('khách, người chạy, chủ giải khác và Super Admin không sửa được nội dung giải', async () => {
    const fixture = await openEvent(content());
    const outsider = await createUser();
    const otherOwner = (await openEvent()).owner;
    const moderator = await createUser({ role: 'SUPER_ADMIN' });
    for (const [as, status] of [[undefined, 401], [outsider, 403], [otherOwner, 403], [moderator, 403]]) {
      const response = await request('/admin/events/' + fixture.event._id, { method: 'PATCH', as, body: { description: 'Nội dung không được phép' } });
      assert.equal(response.status, status, JSON.stringify(response.body));
    }
    assert.equal((await Event.findById(fixture.event._id).lean()).description, content().description);
    assert.equal((await request('/admin/events', { method: 'POST', as: outsider, body: eventInput({ organizerId: String(fixture.org._id), ...content() }) })).status, 403);
    assert.equal((await request('/admin/events', { method: 'POST', as: otherOwner, body: eventInput({ organizerId: String(fixture.org._id), ...content() }) })).status, 403);
  });

  for (const [label, patch] of [
    ['mô tả quá dài', { description: 'a'.repeat(5001) }],
    ['mô tả HTML', { description: '<b>Chạy</b>' }],
    ['mô tả chứa chú thích HTML', { description: '<!-- ghi chú -->' }],
    ['mô tả sai kiểu', { description: 123 }],
    ['lịch trình sai kiểu', { schedule: { time: '05:30', label: 'Xuất phát' } }],
    ['lịch trình quá nhiều mục', { schedule: Array.from({ length: 21 }, () => ({ time: '05:30', label: 'Xuất phát' })) }],
    ['lịch trình sai giờ', { schedule: [{ time: '05:60', label: 'Xuất phát' }] }],
    ['nhãn lịch trình HTML', { schedule: [{ time: '05:30', label: '<img src=x>' }] }],
    ['kit sai kiểu', { kitPickup: [] }],
    ['kit sai ngày', { kitPickup: { from: 'không phải ngày' } }],
    ['kit đảo ngược thời gian', { kitPickup: { from: '2030-03-02T01:00:00Z', to: '2030-03-01T01:00:00Z' } }],
    ['ghi chú kit HTML', { kitPickup: { note: '<script>x</script>' } }],
    ['quyền lợi sai kiểu', { benefits: 'Áo chạy' }],
    ['quyền lợi quá nhiều mục', { benefits: Array(16).fill('Áo chạy') }],
    ['quyền lợi quá dài', { benefits: ['a'.repeat(121)] }],
    ['quyền lợi HTML', { benefits: ['<b>Áo chạy</b>'] }],
    ['addons null', { addons: null }],
    ['dịch vụ thêm sai kiểu', { addons: addon }],
    ['dịch vụ thêm quá nhiều gói', { addons: Array.from({ length: 7 }, (_, i) => ({ ...addon, code: 'goi-' + i })) }],
    ['dịch vụ thêm trùng mã sau khi bỏ khoảng trắng', { addons: [{ ...addon }, { ...addon, code: ' photoPackage ' }] }],
    ['giá dịch vụ thêm âm', { addons: [{ ...addon, price: -1 }] }],
    ['giá dịch vụ thêm lẻ đồng', { addons: [{ ...addon, price: 0.5 }] }],
    ['giá dịch vụ thêm dạng chuỗi', { addons: [{ ...addon, price: '230000' }] }],
    ['trạng thái bật dạng chuỗi', { addons: [{ ...addon, enabled: 'false' }] }],
    ['mã dịch vụ sai kiểu', { addons: [{ ...addon, code: 123 }] }],
    ['tên dịch vụ HTML', { addons: [{ ...addon, name: '<b>Gói ảnh</b>' }] }],
  ]) {
    it('API tạo và sửa đều từ chối ' + label + ', không lưu dở dang', async () => {
      const fixture = await openEvent(content());
      const before = await Event.findById(fixture.event._id).lean();
      const count = await Event.countDocuments();
      const create = await request('/admin/events', { method: 'POST', as: fixture.owner, body: eventInput({ organizerId: String(fixture.org._id), ...patch }) });
      assert.equal(create.status, 400, JSON.stringify(create.body));
      assert.equal(await Event.countDocuments(), count);
      const update = await request('/admin/events/' + fixture.event._id, { method: 'PATCH', as: fixture.owner, body: { name: 'Không được lưu dở dang', ...patch } });
      assert.equal(update.status, 400, JSON.stringify(update.body));
      const after = await Event.findById(fixture.event._id).lean();
      assert.equal(after.name, before.name);
      for (const field of Object.keys(content())) assert.deepEqual(after[field], before[field], field);
    });
  }
});

describe('Task 3 · Dịch vụ thêm tính theo giải và giữ bản chụp trong đơn', () => {
  const defaults = [
    { code: 'photoPackage', name: 'Gói ảnh cá nhân đường chạy', price: 150000, enabled: true },
    { code: 'pastaParty', name: 'Vé tiệc Pasta Party', price: 100000, enabled: true },
  ];
  const snapshotOf = offers => offers.map(({ code, name, price }) => ({ code, name, price }));

  it('API cự ly trả hai gói mặc định chỉ khi giải thiếu trường addons', async () => {
    const fixture = await openEvent();
    const response = await request('/events/' + fixture.event.slug + '/categories');
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.deepEqual(response.body.event.addons, defaults);
    assert.equal(Object.hasOwn(await Event.collection.findOne({ _id: fixture.event._id }), 'addons'), false);
  });

  it('API cự ly giữ mảng rỗng và trả đúng giá riêng, trạng thái của từng giải', async () => {
    for (const offers of [[], [{ ...addon }, { code: 'busToStart', name: 'Xe tới điểm xuất phát', price: 50000, enabled: false }]]) {
      const fixture = await openEvent({ addons: offers });
      const response = await request('/events/' + fixture.event.slug + '/categories');
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.deepEqual(response.body.event.addons, offers);
    }
  });

  it('client gửi giá 0đ, tên giả và tổng tiền giả thì server vẫn lấy giá, tên từ giải', async () => {
    const fixture = await openEvent({ addons: [{ ...addon }] });
    const response = await hold(await createUser(), fixture, {
      addons: [{ code: addon.code, name: 'Gói miễn phí giả', price: 0 }],
      price: 0, totalAmount: 0, finalAmount: 0, pointsDiscount: 999999,
      addonSnapshot: [{ code: addon.code, name: 'Giả', price: 0 }],
    });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.booking.price, 100000);
    assert.equal(response.body.booking.totalAmount, 330000);
    assert.equal(response.body.booking.finalAmount, 330000);
    assert.equal(response.body.booking.pointsDiscount, 0);
    assert.deepEqual(response.body.booking.addonSnapshot, snapshotOf([addon]));
    assert.deepEqual((await Booking.findById(response.body.booking._id).lean()).addonSnapshot, snapshotOf([addon]));
  });

  it('payload cũ dạng cờ vẫn dùng giá riêng của giải và lưu bản chụp mới', async () => {
    const fixture = await openEvent({ addons: [{ ...addon }] });
    const response = await hold(await createUser(), fixture, { addons: { photoPackage: true, pastaParty: false } });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.booking.totalAmount, 330000);
    assert.deepEqual(response.body.booking.addonSnapshot, snapshotOf([addon]));
    assert.equal(response.body.booking.addons.photoPackage, true);
  });

  it('mua được gói có mã riêng và gói 0đ, mỗi gói chỉ tính một lần', async () => {
    const offers = [{ code: 'busToStart', name: 'Xe tới điểm xuất phát', price: 50000, enabled: true }, { code: 'engraving', name: 'Khắc tên huy chương', price: 0, enabled: true }];
    const fixture = await openEvent({ addons: offers });
    const response = await hold(await createUser(), fixture, { addons: ['busToStart', 'engraving'] });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.booking.totalAmount, 150000);
    assert.deepEqual(response.body.booking.addonSnapshot, snapshotOf(offers));
    const runner = await createUser();
    const mapped = await hold(runner, fixture, { addons: { busToStart: true, engraving: true } });
    assert.equal(mapped.status, 201, JSON.stringify(mapped.body));
    assert.deepEqual(mapped.body.booking.addonSnapshot, snapshotOf(offers));
  });

  for (const [label, offers, selected] of [
    ['gói đã tắt', [{ ...addon, enabled: false }], { photoPackage: true }],
    ['giải chủ động không bán gói nào', [], { photoPackage: true }],
    ['mã không thuộc giải', [{ ...addon }], ['busToStart']],
  ]) {
    it('không giữ suất hay tạo đơn khi chọn ' + label, async () => {
      const fixture = await openEvent({ addons: offers });
      const response = await hold(await createUser(), fixture, { addons: selected });
      assert.equal(response.status, 409, JSON.stringify(response.body));
      assert.equal(await Booking.countDocuments({ eventId: fixture.event._id }), 0);
      assert.equal((await EventCategory.findById(fixture.category._id).lean()).quotaHold, 0);
    });
  }

  for (const [label, selected] of [
    ['lựa chọn null', null], ['lựa chọn là chuỗi', 'photoPackage'],
    ['cờ mua dạng chuỗi', { photoPackage: 'true' }], ['gói lặp mã', ['photoPackage', 'photoPackage']],
    ['gói thiếu mã', [{ price: 0 }]],
  ]) {
    it('từ chối ' + label + ' thay vì bỏ qua hoặc tính nhầm', async () => {
      const fixture = await openEvent({ addons: [{ ...addon }] });
      const response = await hold(await createUser(), fixture, { addons: selected });
      assert.equal(response.status, 400, JSON.stringify(response.body));
      assert.equal(await Booking.countDocuments({ eventId: fixture.event._id }), 0);
      assert.equal((await EventCategory.findById(fixture.category._id).lean()).quotaHold, 0);
    });
  }

  it('giải không có gói vẫn đặt vé được và lưu bản chụp rỗng', async () => {
    const fixture = await openEvent({ addons: [] });
    const response = await hold(await createUser(), fixture);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.booking.totalAmount, 100000);
    assert.deepEqual(response.body.booking.addonSnapshot, []);
  });

  it('giải cũ lưu đúng bản chụp hai gói mặc định trong đơn mới', async () => {
    const fixture = await openEvent();
    for (const offer of defaults) {
      const response = await hold(await createUser(), fixture, { addons: { [offer.code]: true } });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      assert.equal(response.body.booking.totalAmount, 100000 + offer.price);
      assert.deepEqual(response.body.booking.addonSnapshot, snapshotOf([offer]));
    }
  });

  it('sửa giá, đổi tên rồi xóa dịch vụ khỏi giải vẫn thanh toán và in biên lai theo bản chụp đã mua', async () => {
    const free = { code: 'engraving', name: 'Khắc tên miễn phí', price: 0, enabled: true };
    const fixture = await openEvent({ addons: [{ ...addon }, free] });
    const runner = await createUser({ balance: 1000000 });
    const held = await hold(runner, fixture, { addons: [addon.code, free.code] });
    assert.equal(held.status, 201, JSON.stringify(held.body));
    const id = held.body.booking._id;
    const edited = await request('/admin/events/' + fixture.event._id, { method: 'PATCH', as: fixture.owner, body: { addons: [{ ...addon, name: 'Tên mới', price: 900000, enabled: false }] } });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    const paid = await request('/bookings/' + id + '/confirm', { method: 'POST', as: runner, body: { paymentMethod: 'WALLET', totalAmount: 0 } });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.equal(paid.body.booking.finalAmount, 330000);
    assert.equal((await request('/wallet', { as: runner })).body.wallet.balance, 670000);
    assert.equal((await request('/admin/events/' + fixture.event._id, { method: 'PATCH', as: fixture.owner, body: { addons: [] } })).status, 200);
    const read = await request('/bookings/' + id, { as: runner });
    assert.deepEqual(read.body.booking.addonSnapshot, snapshotOf([addon, free]));
    const receipt = await request('/wallet/receipts/booking/' + id, { as: runner });
    assert.equal(receipt.status, 200, JSON.stringify(receipt.body));
    assert.deepEqual(receipt.body.receipt.lines, [
      { label: 'Vé Bán marathon · Giải thử P28', amount: 100000 },
      { label: 'Dịch vụ thêm: Gói ảnh theo giải', amount: 230000 },
      { label: 'Dịch vụ thêm: Khắc tên miễn phí', amount: 0 },
    ]);
    assert.equal(receipt.body.receipt.total, 330000);
  });

  it('bản chụp đã lưu không bị thay khi cập nhật đơn hay sửa giá lồng bên trong', async () => {
    const fixture = await openEvent({ addons: [{ ...addon }] });
    const held = await hold(await createUser(), fixture, { addons: { photoPackage: true } });
    assert.equal(held.status, 201, JSON.stringify(held.body));
    const id = held.body.booking._id;
    await Booking.updateOne({ _id: id }, { $set: { addonSnapshot: [{ code: addon.code, name: 'Tên giả', price: 0 }] } });
    assert.deepEqual((await Booking.findById(id).lean()).addonSnapshot, snapshotOf([addon]));
    const booking = await Booking.findById(id);
    booking.addonSnapshot[0].price = 0;
    booking.addonSnapshot[0].name = 'Tên bị đổi';
    await booking.save();
    assert.deepEqual((await Booking.findById(id).lean()).addonSnapshot, snapshotOf([addon]));
  });

  it('đơn cũ thiếu bản chụp vẫn giữ đúng tổng và tên hai dịch vụ cũ trên biên lai', async () => {
    const fixture = await openEvent({ addons: [] });
    const runner = await createUser();
    const booking = await Booking.create({
      orderCode: 'RUNP28CU' + (++sequence), userId: runner.id, eventId: fixture.event._id, categoryId: fixture.category._id,
      runnerInfo, addons: { photoPackage: true, pastaParty: true }, price: 100000, totalAmount: 350000,
      finalAmount: 350000, status: 'PAID', paymentMethod: 'WALLET', expiresAt: new Date(Date.now() + 600000),
    });
    assert.equal(Object.hasOwn(await Booking.collection.findOne({ _id: booking._id }), 'addonSnapshot'), false);
    const response = await request('/wallet/receipts/booking/' + booking._id, { as: runner });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.deepEqual(response.body.receipt.lines, [
      { label: 'Vé Bán marathon · Giải thử P28', amount: 100000 },
      { label: 'Dịch vụ thêm: Gói ảnh, Pasta party', amount: 250000 },
    ]);
    assert.equal(response.body.receipt.total, 350000);
  });

  it('giảm RunPoints tính trên tổng giá server, không theo số tiền client gửi', async () => {
    const fixture = await openEvent({ addons: [{ ...addon }] });
    const runner = await createUser();
    await require('../src/backend/models/RunPoints').create({ userId: runner.id, balance: 1000 });
    const response = await hold(runner, fixture, { addons: { photoPackage: true }, usePoints: true, totalAmount: 0, pointsDiscount: 330000 });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.booking.totalAmount, 330000);
    assert.equal(response.body.booking.pointsDiscount, 165000);
    assert.equal(response.body.booking.finalAmount, 165000);
  });

  it('tổng giá vượt số nguyên an toàn bị từ chối và không giữ suất', async () => {
    const fixture = await openEvent({ addons: [{ ...addon }] });
    await EventCategory.updateOne({ _id: fixture.category._id }, { price: Number.MAX_SAFE_INTEGER });
    const response = await hold(await createUser(), fixture, { addons: { photoPackage: true } });
    assert.equal(response.status, 400, JSON.stringify(response.body));
    assert.equal((await EventCategory.findById(fixture.category._id).lean()).quotaHold, 0);
    assert.equal(await Booking.countDocuments({ eventId: fixture.event._id }), 0);
  });
});
