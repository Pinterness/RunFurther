const { eventAddons } = require('../../lib/eventAddons.cjs');
const { assert } = require('../lib/errors');

function selectAddons(event, selection) {
  let codes;
  if (Array.isArray(selection)) {
    // Chấp nhận mã hoặc object có mã; tên và giá client gửi không tham gia tính tiền.
    codes = selection.map(item => typeof item === 'string' ? item : item?.code);
  } else {
    assert(selection !== null && typeof selection === 'object', 400, 'Danh sách dịch vụ thêm không hợp lệ.');
    const entries = Object.entries(selection);
    assert(entries.every(([, value]) => typeof value === 'boolean'), 400, 'Lựa chọn dịch vụ phải là bật hoặc tắt.');
    // Giữ tương thích với client cũ gửi { photoPackage: true, pastaParty: false }.
    codes = entries.filter(([, selected]) => selected).map(([code]) => code);
  }
  assert(codes.length <= 6 && codes.every(code => typeof code === 'string' && code.length > 0)
    && new Set(codes).size === codes.length, 400, 'Chọn tối đa 6 dịch vụ khác mã nhau.');
  const offers = new Map(eventAddons(event).filter(item => item.enabled === true).map(item => [item.code, item]));
  return codes.map(code => {
    const offer = offers.get(code);
    assert(offer, 409, 'Dịch vụ đã ngừng bán hoặc không thuộc giải này. Tải lại trang để chọn dịch vụ đang bán.', 'ADDON_UNAVAILABLE');
    assert(Number.isSafeInteger(offer.price) && offer.price >= 0, 400, 'Giá dịch vụ thêm phải là số nguyên đồng không âm.');
    return { code: offer.code, name: offer.name, price: offer.price };
  });
}

module.exports = { selectAddons };
