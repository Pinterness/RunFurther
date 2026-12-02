// P31 · Bộ lọc giải chạy: nhóm cự ly có dung sai, giá theo đúng cự ly, tháng theo giờ Việt Nam, tham số query an toàn.
// Chạy trên app Express thật và MongoDB replica set trong bộ nhớ (tests/helpers), không đụng database thật.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'isolated-event-filters-secret';

const { app } = require('../src/backend/server');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const Organization = require('../src/backend/models/Organization');
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_event_filters' });
const { createUser, request } = harness;

before(harness.start);
after(harness.stop);

const DAY = 86400000;
let seq = 0, owner, org;

// Mỗi test dựng bộ giải riêng: xóa sạch giải và cự ly trước, để tổng số giải đếm được là của chính test đó.
beforeEach(async () => {
  await Promise.all([Event.deleteMany({}), EventCategory.deleteMany({})]);
  owner ||= await createUser();
  org ||= await Organization.create({ name: 'BTC lọc', slug: 'btc-loc', ownerId: owner.id });
});

/**
 * Tạo một giải công khai kèm các cự ly.
 * @param {string} name Tên giải.
 * @param {Array<[number, number]>} categories Danh sách [cự ly km, giá].
 * @param {object} [extra] Trường ghi đè của Event (status, dateInfo, location).
 */
async function race(name, categories, extra = {}) {
  seq += 1;
  const event = await Event.create({
    slug: 'giai-loc-' + seq, name, createdBy: owner.id, organizerId: org._id, status: 'REGISTRATION_OPEN',
    dateInfo: { registrationStart: new Date(Date.now() - DAY), registrationEnd: new Date(Date.now() + 10 * DAY), raceDate: new Date(Date.now() + 20 * DAY) },
    location: { city: 'Huế', venue: 'Công viên' }, ...extra,
  });
  for (const [index, [distance, price]] of categories.entries()) {
    await EventCategory.create({ eventId: event._id, code: 'C' + seq + '-' + index, name: distance + ' km', distance, price, quotaTotal: 100 });
  }
  return event;
}
const names = async query => {
  const response = await request('/events?' + query);
  assert.equal(response.status, 200, query + ' → ' + JSON.stringify(response.body));
  return response.body.events.map(event => event.name).sort();
};
const rejected = async query => {
  const response = await request('/events?' + query);
  assert.equal(response.status, 400, query + ' → ' + response.status);
  return response.body;
};

describe('Task 1 · Nhóm cự ly có dung sai và không để lọt khoảng nào', () => {
  it('cự ly lẻ và cự ly lạ vào đúng nhóm', async () => {
    await race('Ba ky', [[3, 0]]);
    await race('Half chuan', [[21.0975, 300000]]);
    await race('Hai lam', [[25, 300000]]);
    await race('Full chuan', [[42.195, 500000]]);
    await race('Bon ba', [[43, 500000]]);
    await race('Nam muoi', [[50, 900000]]);
    assert.deepEqual(await names('distance=5k'), ['Ba ky']);
    assert.deepEqual(await names('distance=half'), ['Half chuan']);
    assert.deepEqual(await names('distance=other'), ['Hai lam']);
    assert.deepEqual(await names('distance=full'), ['Bon ba', 'Full chuan']);
    assert.deepEqual(await names('distance=ultra'), ['Nam muoi']);
  });

  it('link cũ ?distance=21 (số) vẫn ra các giải nhóm Half, kể cả 21,0975 km', async () => {
    await race('Half chuan', [[21.0975, 300000]]);
    await race('Hai mot', [[21, 300000]]);
    await race('Muoi', [[10, 0]]);
    assert.deepEqual(await names('distance=21'), ['Hai mot', 'Half chuan']);
  });

  it('L3 · hai kiểu lọc cự ly mâu thuẫn thì báo 400 thay vì lặng lẽ bỏ một kiểu', async () => {
    await race('Nam', [[5, 0]]);
    const body = await rejected('distance=5&distanceMin=42&distanceMax=50');
    assert.equal(body.code, 'INVALID_QUERY');
    await rejected('distance=half&distanceMin=0');
  });

  it('khoảng số cũ (link ?range=ultra = từ 50 km) vẫn giữ đúng nghĩa cũ', async () => {
    await race('Bon lam', [[45, 0]]);
    await race('Nam muoi', [[50, 0]]);
    assert.deepEqual(await names('distanceMin=50'), ['Nam muoi']);
  });
});

describe('Task 1 · Cự ly, giá khớp trên cùng một cự ly; tháng theo giờ Việt Nam', () => {
  it('"Half + Miễn phí" không ra giải có 21K tính phí mà 3K miễn phí', async () => {
    await race('Half tinh phi', [[21, 400000], [3, 0]]);
    await race('Half mien phi', [[21, 0]]);
    assert.deepEqual(await names('distance=half&price=free'), ['Half mien phi']);
  });

  it('các mức giá chia đúng ranh giới', async () => {
    await race('Mien phi', [[5, 0]]);
    await race('Hai tram chin', [[5, 299000]]);
    await race('Ba tram', [[5, 300000]]);
    await race('Bay tram', [[5, 700000]]);
    await race('Bay tram mot', [[5, 701000]]);
    assert.deepEqual(await names('price=free'), ['Mien phi']);
    assert.deepEqual(await names('price=under300'), ['Hai tram chin']);
    assert.deepEqual(await names('price=300to700'), ['Ba tram', 'Bay tram']);
    assert.deepEqual(await names('price=over700'), ['Bay tram mot']);
  });

  it('lọc tháng theo giờ Việt Nam: 05:00 sáng 01-03 giờ VN thuộc tháng 3', async () => {
    const at = iso => ({ dateInfo: { registrationStart: new Date('2026-01-01T00:00:00Z'), registrationEnd: new Date('2027-02-01T00:00:00Z'), raceDate: new Date(iso) } });
    await race('Sang mung mot', [[5, 0]], at('2027-02-28T22:00:00Z'));
    await race('Cuoi thang hai', [[5, 0]], at('2027-02-28T16:00:00Z'));
    await race('Rang sang thang tu', [[5, 0]], at('2027-03-31T18:00:00Z'));
    assert.deepEqual(await names('month=2027-03'), ['Sang mung mot']);
    assert.deepEqual(await names('month=2027-02'), ['Cuoi thang hai']);
  });
});

describe('Task 1 · Tham số query chỉ nhận giá trị trong danh sách', () => {
  it('toán tử, giá trị lạ trả 400; tham số lặp thì lấy giá trị đầu', async () => {
    await race('Half', [[21, 0]]);
    await race('Nam', [[5, 0]]);
    for (const query of ['distance[$gt]=0', 'distance=marathon', 'price=cheap', 'price[$ne]=free', 'month=2027-13', 'month=2027-3']) {
      assert.equal((await rejected(query)).code, 'INVALID_QUERY', query);
    }
    assert.deepEqual(await names('distance=half&distance=5k'), ['Half']);
  });
});

describe('Task 2 · Mặc định: giải sắp chạy trước, giải đã xong ẩn đi', () => {
  const when = (raceOffsetDays, status = 'REGISTRATION_OPEN') => ({ status, dateInfo: {
    registrationStart: new Date(Date.now() + (raceOffsetDays - 40) * DAY), registrationEnd: new Date(Date.now() + (raceOffsetDays - 5) * DAY), raceDate: new Date(Date.now() + raceOffsetDays * DAY) } });
  async function season() {
    await race('Xa nhat', [[5, 0]], when(60));
    await race('Gan nhat', [[5, 0]], when(3));
    await race('Da xong hom qua', [[5, 0]], when(-1, 'REGISTRATION_CLOSED'));
    await race('Ket thuc thang truoc', [[5, 0]], when(-30, 'COMPLETED'));
  }
  const ordered = async query => {
    const response = await request('/events?' + query);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.events.map(event => event.name);
  };

  it('L1 · không từ khóa: chỉ giải chưa diễn ra, ngày chạy gần nhất trước', async () => {
    await season();
    assert.deepEqual(await ordered(''), ['Gan nhat', 'Xa nhat']);
    // Form cũ luôn gửi sort=relevance; không có từ khóa thì "phù hợp nhất" vô nghĩa, phải sắp như mặc định.
    assert.deepEqual(await ordered('sort=relevance'), ['Gan nhat', 'Xa nhat']);
  });

  it('bật "hiện cả giải đã kết thúc": giải đã xong xếp cuối, mới xong trước', async () => {
    await season();
    assert.deepEqual(await ordered('finished=include'), ['Gan nhat', 'Xa nhat', 'Da xong hom qua', 'Ket thuc thang truoc']);
    assert.equal((await request('/events?finished=yes')).status, 400);
  });

  it('có từ khóa thì vẫn tìm ra giải đã kết thúc (để xem kết quả)', async () => {
    await season();
    assert.deepEqual(await ordered('search=' + encodeURIComponent('ket thuc')), ['Ket thuc thang truoc']);
  });
});

describe('Task 3 · Thành phố: chuẩn hóa tên khi lọc và danh sách để chọn', () => {
  const at = city => ({ location: { city, venue: 'Trung tâm' } });

  it('L4 · HCM, TPHCM, Sài Gòn, gõ không dấu đều ra giải ở "TP. Hồ Chí Minh"', async () => {
    await race('Dem Sai Gon', [[5, 0]], at('TP. Hồ Chí Minh'));
    await race('Ho Guom', [[5, 0]], at('Hà Nội'));
    for (const city of ['HCM', 'TPHCM', 'tp hcm', 'Sài Gòn', 'saigon', 'Ho Chi Minh', 'Thành phố Hồ Chí Minh']) {
      assert.deepEqual(await names('city=' + encodeURIComponent(city)), ['Dem Sai Gon'], city);
    }
    assert.deepEqual(await names('city=' + encodeURIComponent('HN')), ['Ho Guom']);
    assert.equal((await rejected('city[$ne]=x')).code, 'INVALID_QUERY');
  });

  it('danh sách thành phố gộp cách viết khác nhau, đếm số giải đang hiện', async () => {
    await race('Mot', [[5, 0]], at('TP. Hồ Chí Minh'));
    await race('Hai', [[5, 0]], at('Hồ Chí Minh'));
    await race('Ba', [[5, 0]], at('Huế'));
    await race('Da xong', [[5, 0]], { ...at('Huế'), status: 'COMPLETED', dateInfo: { registrationStart: new Date(Date.now() - 40 * DAY), registrationEnd: new Date(Date.now() - 20 * DAY), raceDate: new Date(Date.now() - 10 * DAY) } });
    await race('Nhap', [[5, 0]], { ...at('Đà Lạt'), status: 'DRAFT' });
    const response = await request('/events/cities');
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.deepEqual(response.body.cities.map(city => [city.name, city.count]), [['TP. Hồ Chí Minh', 2], ['Huế', 1]]);
    const all = await request('/events/cities?finished=include');
    assert.deepEqual(all.body.cities.map(city => [city.name, city.count]), [['Huế', 2], ['TP. Hồ Chí Minh', 2]]);
  });
});

describe('Task 4 · Lọc theo trạng thái đăng ký, khớp đúng nhãn trên thẻ giải', () => {
  const plan = (status, start, end, raceAt) => ({ status, dateInfo: {
    registrationStart: new Date(Date.now() + start * DAY), registrationEnd: new Date(Date.now() + end * DAY), raceDate: new Date(Date.now() + raceAt * DAY) } });
  async function everyPhase() {
    await race('Dang mo', [[5, 0]], plan('REGISTRATION_OPEN', -1, 10, 20));
    // Giống giải Cần Thơ trên DB dev: DB vẫn ghi đang mở nhưng đã quá hạn đăng ký.
    await race('Mo nhung qua han', [[5, 0]], plan('REGISTRATION_OPEN', -40, -5, 20));
    await race('Mo nhung chua toi gio', [[5, 0]], plan('REGISTRATION_OPEN', 5, 10, 20));
    await race('Cong bo sap mo', [[5, 0]], plan('PUBLISHED', 5, 10, 20));
    await race('Cong bo chua mo', [[5, 0]], plan('PUBLISHED', -5, 5, 20));
    await race('Da dong', [[5, 0]], plan('REGISTRATION_CLOSED', -20, -2, 3));
    await race('Da ket thuc', [[5, 0]], plan('COMPLETED', -40, -10, -3));
    await race('Qua ngay chua doi trang thai', [[5, 0]], plan('REGISTRATION_OPEN', -40, -5, -1));
  }

  it('L6 · mỗi giai đoạn ra đúng các giải mà thẻ đang ghi giai đoạn đó', async () => {
    const { registrationPhase } = await import('../src/lib/eventPhase.js');
    await everyPhase();
    const all = (await request('/events?finished=include&limit=100')).body.events;
    for (const phase of ['open', 'upcoming', 'closed', 'finished']) {
      const expected = all.filter(event => registrationPhase(event).key === phase).map(event => event.name).sort();
      assert.ok(expected.length > 0, 'bộ dữ liệu phải có giải ở giai đoạn ' + phase);
      assert.deepEqual(await names('phase=' + phase), expected, phase);
    }
    assert.deepEqual(await names('phase=closed'), ['Da dong', 'Mo nhung qua han']);
  });

  it('lọc giai đoạn chạy trước phân trang: tổng và số thẻ đúng', async () => {
    await everyPhase();
    const response = await request('/events?phase=upcoming&limit=1');
    assert.equal(response.body.pagination.total, 2);
    assert.equal(response.body.events.length, 1);
    assert.equal((await rejected('phase=soon')).code, 'INVALID_QUERY');
    // Có từ khóa thì điều kiện giai đoạn không được bị điều kiện tìm kiếm ghi đè.
    assert.deepEqual(await names('phase=closed&search=mo'), ['Mo nhung qua han']);
  });
});

describe('Task 5 · Thẻ giải theo bộ lọc: giá và cự ly khớp, nhãn cự ly đồng nhất', () => {
  const card = async (query, name) => {
    const response = await request('/events?' + query);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.events.find(event => event.name === name);
  };

  it('L5 · lọc Half thì "Giá từ" chỉ tính trên cự ly Half, thẻ biết cự ly nào khớp', async () => {
    await race('Can Tho', [[5, 250000], [10, 350000], [21, 500000]]);
    const half = await card('distance=half', 'Can Tho');
    assert.equal(half.price, 500000);
    assert.deepEqual(half.matchedCategories, ['21K']);
    const plain = await card('', 'Can Tho');
    assert.equal(plain.price, 250000);
    assert.equal(plain.matchedCategories, undefined);
  });

  it('lọc giá thì cự ly khớp là cự ly có mức giá đó', async () => {
    await race('Hai muc gia', [[5, 0], [21, 400000]]);
    const free = await card('price=free', 'Hai muc gia');
    assert.deepEqual(free.matchedCategories, ['5K']);
    assert.equal(free.price, 0);
  });

  it('L7 · nhãn cự ly sinh từ quãng đường, không theo mã ban tổ chức gõ', async () => {
    const event = await race('Ma lon xon', [[10, 0], [21.0975, 0], [5, 0], [42.195, 0], [3.5, 0]]);
    await EventCategory.updateMany({ eventId: event._id }, [{ $set: { code: { $concat: [{ $toString: '$distance' }, 'KM'] } } }]);
    assert.deepEqual((await card('', 'Ma lon xon')).categories, ['3,5K', '5K', '10K', '21K', '42K']);
  });
});

describe('Soát chuyên gia P31', () => {
  const at = city => ({ location: { city, venue: 'Trung tâm' } });

  it('một giải có ngày đua lưu dạng chuỗi không làm cả danh sách lỗi 500', async () => {
    await race('Binh thuong', [[5, 0]]);
    const odd = await race('Ngay dang chuoi', [[5, 0]]);
    await Event.collection.updateOne({ _id: odd._id }, { $set: { 'dateInfo.raceDate': '2027-05-01' } });
    for (const query of ['finished=include', 'search=binh', 'upcoming=false']) {
      assert.equal((await request('/events?' + query)).status, 200, query);
    }
  });

  it('chọn đúng một thành phố trong danh sách không kéo theo thành phố có tên chứa nó', async () => {
    await race('O Vinh', [[5, 0]], at('Vinh'));
    await race('O Vinh Long', [[5, 0]], at('Vĩnh Long'));
    await race('O Hue', [[5, 0]], at('Huế'));
    await race('O Thua Thien Hue', [[5, 0]], at('Thừa Thiên Huế'));
    await race('O Quan 1', [[5, 0]], at('Quận 1'));
    await race('O Quan 10', [[5, 0]], at('Quận 10'));
    assert.deepEqual(await names('city=Vinh'), ['O Vinh']);
    assert.deepEqual(await names('city=' + encodeURIComponent('Huế')), ['O Hue']);
    assert.deepEqual(await names('city=' + encodeURIComponent('Quận 1')), ['O Quan 1']);
    // Gõ dở (không trùng hẳn tên nào) vẫn khớp ở đầu từ: "thua" ra Thừa Thiên Huế.
    assert.deepEqual(await names('city=thua'), ['O Thua Thien Hue']);
    // Số giải trong danh sách thành phố khớp tổng khi chọn thành phố đó.
    const counts = Object.fromEntries((await request('/events/cities')).body.cities.map(city => [city.name, city.count]));
    assert.equal(counts.Vinh, 1);
  });

  it('cách viết có gạch nối gộp làm một; "Thạnh Phong" không bị cắt như tiền tố "TP"; city=TP không lọc mất hết', async () => {
    await race('Vung Tau 1', [[5, 0]], at('Bà Rịa - Vũng Tàu'));
    await race('Vung Tau 2', [[5, 0]], at('Bà Rịa-Vũng Tàu'));
    await race('Thanh Phong', [[5, 0]], at('Thạnh Phong'));
    await race('Da Nang', [[5, 0]], at('Đà Nẵng'));
    assert.deepEqual(await names('city=' + encodeURIComponent('ba ria vung tau')), ['Vung Tau 1', 'Vung Tau 2']);
    assert.deepEqual(await names('city=' + encodeURIComponent('Thạnh Phong')), ['Thanh Phong']);
    assert.equal((await names('city=TP')).length, 4);
    const cities = (await request('/events/cities')).body.cities.map(city => city.name);
    assert.equal(cities.filter(name => name.startsWith('Bà Rịa')).length, 1);
  });

  it('giải dữ liệu cũ thiếu mốc đăng ký: thẻ ghi "đã đóng" thì bộ lọc "đã đóng" cũng có nó', async () => {
    const { registrationPhase } = await import('../src/lib/eventPhase.js');
    const odd = await race('Thieu moc', [[5, 0]]);
    await Event.collection.updateOne({ _id: odd._id }, { $unset: { 'dateInfo.registrationEnd': '' } });
    const card = (await request('/events?finished=include')).body.events.find(event => event.name === 'Thieu moc');
    assert.equal(registrationPhase(card).key, 'closed');
    assert.deepEqual(await names('phase=closed'), ['Thieu moc']);
  });

  it('tháng năm 0099 không bị hiểu thành 1999', async () => {
    assert.equal((await rejected('month=0099-05')).code, 'INVALID_QUERY');
  });
});
