const TRIAGE = { GREEN: 'Xanh', YELLOW: 'Vàng', RED: 'Đỏ' };
const PROBLEMS = {
  CARDIAC_ARREST: 'Ngừng tim – cần ép tim (CPR) / máy sốc tim (AED)',
  CRAMP: 'Chuột rút', HEAT: 'Say nắng / sốc nhiệt', INJURY: 'Chấn thương', FAINT: 'Ngất', OTHER: 'Khác',
};
const OUTCOMES = { CONTINUE: 'Cho chạy tiếp', STOP: 'Dừng cuộc đua (DNF)', HOSPITAL: 'Chuyển viện' };
function ambulanceTap(armedUntil, now) {
  return armedUntil > now ? { send: true, armedUntil: 0 } : { send: false, armedUntil: now + 3000 };
}
module.exports = { TRIAGE, PROBLEMS, OUTCOMES, ambulanceTap };
