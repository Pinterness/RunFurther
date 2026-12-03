const DEFAULT_ADDONS = [
  { code: 'photoPackage', name: 'Gói ảnh cá nhân đường chạy', price: 150000, enabled: true },
  { code: 'pastaParty', name: 'Vé tiệc Pasta Party', price: 100000, enabled: true },
];

function eventAddons(event) {
  // Chỉ thiếu trường mới là giải cũ. Mảng rỗng thể hiện quyết định không bán dịch vụ của chủ giải.
  if (event?.addons === undefined) return DEFAULT_ADDONS.map(item => ({ ...item }));
  return Array.isArray(event.addons) ? event.addons : [];
}

module.exports = { eventAddons };
