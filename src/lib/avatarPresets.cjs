// Bộ ảnh đại diện có sẵn (P29): hình minh họa SVG về chạy bộ nằm trong public/avatars/<id>.svg. Chọn một chạm, không
// tải ảnh lên đâu cả, nên không tốn credit Cloudinary và hợp với người không muốn dùng ảnh mặt thật.
// Server dùng danh sách này làm danh sách trắng cho PUT /api/auth/me/avatar/preset; giao diện dùng để vẽ ô chọn.
// Mã đã phát hành thì không đổi tên, vì DB lưu mã chứ không lưu đường dẫn.

const AVATAR_PRESETS = Object.freeze([
  { id: 'giay-chay', label: 'Đôi giày chạy' },
  { id: 'dong-ho', label: 'Đồng hồ bấm giờ' },
  { id: 'huy-chuong', label: 'Huy chương về đích' },
  { id: 'cao-chay', label: 'Cáo chạy trail' },
  { id: 'meo-chay', label: 'Mèo chạy bộ' },
  { id: 'rua-ve-dich', label: 'Rùa kiên trì' },
  { id: 'tho-tang-toc', label: 'Thỏ tăng tốc' },
  { id: 'chai-nuoc', label: 'Bình nước tiếp sức' },
  { id: 'vach-dich', label: 'Vạch đích' },
  { id: 'nui-trail', label: 'Đỉnh núi trail' },
  { id: 'binh-minh', label: 'Chạy lúc bình minh' },
  { id: 'so-bib', label: 'Số BIB may mắn' },
].map(Object.freeze));

const PRESET_IDS = new Set(AVATAR_PRESETS.map(preset => preset.id));

/** Có phải mã hình có sẵn hợp lệ không (chỉ chuỗi nằm đúng trong danh sách). */
function isAvatarPreset(id) {
  return typeof id === 'string' && PRESET_IDS.has(id);
}

/** Đường dẫn tương đối của hình có sẵn, phục vụ từ thư mục public của trang web. */
function presetUrl(id) {
  return isAvatarPreset(id) ? `/avatars/${id}.svg` : null;
}

module.exports = { AVATAR_PRESETS, isAvatarPreset, presetUrl };
