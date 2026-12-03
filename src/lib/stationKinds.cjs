// Dùng cùng mã loại ở hai luồng phân công để không gắn nhầm người sang trạm khác việc.
const STATION_KINDS = {
  WATER_STATION: { label: 'Tiếp nước', letter: 'N', button: '#0A4D8C', foreground: '#FFFFFF', text: '#0A4D8C', background: '#E8F4FD' },
  MEDICAL: { label: 'Y tế', letter: 'Y', button: '#A51C1C', foreground: '#FFFFFF', text: '#C62828', background: '#FFFFFF' },
  TIMING: { label: 'Tính giờ', letter: 'G', button: '#FFD000', foreground: '#111111', text: '#FFD000', background: '#121212' },
  CHECKPOINT: { label: 'Trạm kiểm soát', letter: 'K', button: '#005F52', foreground: '#FFFFFF', text: '#005F52', background: '#FFFFFF' },
  MARSHAL: { label: 'Điều phối đường chạy', letter: 'Đ', button: '#FF7A1A', foreground: '#111111', text: '#A33A00', background: '#FFFFFF' },
  VOLUNTEER: { label: 'Hỗ trợ chung', letter: 'H', button: '#5B3FB5', foreground: '#FFFFFF', text: '#5B3FB5', background: '#FFFFFF' },
};
const isStationRole = role => Object.hasOwn(STATION_KINDS, role);
module.exports = { STATION_KINDS, isStationRole };
