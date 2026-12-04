const SUPPLIES = { WATER: 'Nước', ELECTROLYTE: 'Điện giải', FRUIT: 'Chuối/trái cây', ICE: 'Đá lạnh', TOWEL: 'Khăn/bọt biển', CUP: 'Cốc' };
const LEVELS = { FULL: 'Đủ', LOW: 'Sắp hết', EMPTY: 'Hết' };
const supplySeverity = (item, level) => level === 'EMPTY' ? ['WATER', 'ICE'].includes(item) ? 'HIGH' : 'MEDIUM' : level === 'LOW' ? 'MEDIUM' : 'LOW';
module.exports = { SUPPLIES, LEVELS, supplySeverity };
