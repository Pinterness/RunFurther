// Luật của một kết quả chạy (P25), dùng chung cho nhập từng người (saveResult) và nhập hàng loạt.
// FINISHED: về đích, có chip time thật hoặc giờ súng. DNF/DNS/DQ không có giờ nào, không có hạng.
// Kết quả cũ không có status: có chip time hoặc giờ súng đúng dạng thì coi là FINISHED.
const RESULT_STATUSES = ['FINISHED', 'DNF', 'DNS', 'DQ'];
// Giờ:phút:giây, giờ tới 3 chữ số cho giải siêu dài. Bảng kết quả, chứng nhận và thành tích đều lọc theo dạng này.
const RESULT_TIME = '^\\d{1,3}:[0-5]\\d:[0-5]\\d$';
const TIME = new RegExp(RESULT_TIME);

const blank = value => value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/**
 * Kiểm và chuẩn hóa một kết quả do ban tổ chức gửi lên.
 * @param {{ status?: unknown, chipTime?: unknown, gunTime?: unknown }} input
 * @returns {{ value: { status: string, chipTime?: string, gunTime?: string } } | { error: string }}
 *   value là đúng object sẽ ghi vào Registration.finishResult; error là câu báo lỗi cho ban tổ chức.
 */
function parseFinishResult({ status, chipTime, gunTime } = {}) {
  const kind = blank(status) ? 'FINISHED' : typeof status === 'string' ? status.trim().toUpperCase() : null;
  if (!RESULT_STATUSES.includes(kind)) return { error: 'Trạng thái phải là FINISHED, DNF, DNS hoặc DQ.' };
  if (kind !== 'FINISHED') {
    if (!blank(chipTime) || !blank(gunTime)) return { error: `Người ${kind} không có chip time hay gun time. Xóa giờ hoặc đổi trạng thái.` };
    return { value: { status: kind } };
  }
  if (blank(chipTime) && blank(gunTime)) return { error: 'Cần chip time hoặc giờ súng có dạng giờ:phút:giây, ví dụ 1:52:07.' };
  if (!blank(chipTime) && (typeof chipTime !== 'string' || !TIME.test(chipTime.trim()))) return { error: 'Chip time phải có dạng giờ:phút:giây, ví dụ 1:52:07.' };
  // Ô giờ để trống trong Excel dán ra thành 0:00:00. Nhận vào thì người đó đứng hạng 1, nên chặn lại.
  if (!blank(chipTime) && !/[1-9]/.test(chipTime)) return { error: 'Chip time 0:00:00 không hợp lệ. Người không có giờ thì ghi DNF hoặc DNS.' };
  if (!blank(gunTime) && (typeof gunTime !== 'string' || !TIME.test(gunTime.trim()))) return { error: 'Gun time phải có dạng giờ:phút:giây, ví dụ 1:53:10.' };
  return { value: { status: 'FINISHED', ...(blank(chipTime) ? {} : { chipTime: chipTime.trim() }), ...(blank(gunTime) ? {} : { gunTime: gunTime.trim() }) } };
}

const validResultTime = value => typeof value === 'string' && TIME.test(value);
function resultStatusOf(result) {
  if (['DNF', 'DNS', 'DQ'].includes(result?.status)) return result.status;
  return validResultTime(result?.chipTime) || validResultTime(result?.gunTime) ? 'FINISHED' : null;
}
function resultTime(result) {
  if (resultStatusOf(result) !== 'FINISHED') return null;
  return validResultTime(result.chipTime) ? result.chipTime : result.gunTime;
}
function finishedResultFilter() {
  return { 'finishResult.status': { $nin: ['DNF', 'DNS', 'DQ'] }, $or: [
    { 'finishResult.chipTime': { $regex: RESULT_TIME } }, { 'finishResult.gunTime': { $regex: RESULT_TIME } },
  ] };
}
module.exports = { RESULT_STATUSES, RESULT_TIME, parseFinishResult, resultStatusOf, resultTime, validResultTime, finishedResultFilter };
