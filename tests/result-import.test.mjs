// Đọc bảng kết quả ban tổ chức dán vào ô nhập hàng loạt (P25 task 7): copy từ Excel (tab) hoặc mở file CSV
// (dấu phẩy, hoặc chấm phẩy với Excel cài tiếng Việt). Cột theo thứ tự: BIB, Chip time, Gun time, Trạng thái.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseResultTable, RESULT_IMPORT_LIMIT } from '../src/lib/resultImport.js';

describe('parseResultTable', () => {
  it('đọc dữ liệu copy từ Excel (phân cách tab), nhớ số dòng gốc của từng dòng', () => {
    const { rows, lines } = parseResultTable('21K-0001\t1:52:07\t1:53:10\tFINISHED\n21K-0002\t\t\tDNF');
    assert.deepEqual(rows, [
      { bib: '21K-0001', chipTime: '1:52:07', gunTime: '1:53:10', status: 'FINISHED' },
      { bib: '21K-0002', chipTime: '', gunTime: '', status: 'DNF' },
    ]);
    assert.deepEqual(lines, [1, 2]);
  });

  it('bỏ dòng tiêu đề và dòng trống, số dòng vẫn đếm theo ô dán', () => {
    const { rows, lines } = parseResultTable('BIB,Chip time,Gun time,Trạng thái\n\n21K-0001,1:52:07,,\r\n   \n5K-0003,0:25:00');
    assert.deepEqual(rows.map(row => row.bib), ['21K-0001', '5K-0003']);
    assert.deepEqual(lines, [3, 5]);
    assert.deepEqual(rows[1], { bib: '5K-0003', chipTime: '0:25:00', gunTime: '', status: '' });
  });

  it('nhận chấm phẩy (CSV từ Excel tiếng Việt) và bỏ ngoặc kép bao ô', () => {
    const { rows } = parseResultTable('"21K-0001";"1:52:07";"1:53:10";"FINISHED"');
    assert.deepEqual(rows, [{ bib: '21K-0001', chipTime: '1:52:07', gunTime: '1:53:10', status: 'FINISHED' }]);
  });

  it('DNF hay DNS ghi ngay ở cột chip time thì hiểu là trạng thái', () => {
    const { rows } = parseResultTable('21K-0001\tDNF\n21K-0002\tdns\t\t');
    assert.deepEqual(rows, [
      { bib: '21K-0001', chipTime: '', gunTime: '', status: 'DNF' },
      { bib: '21K-0002', chipTime: '', gunTime: '', status: 'DNS' },
    ]);
  });

  it('DNF ghi ở cả cột chip time lẫn cột trạng thái vẫn là DNF', () => {
    assert.deepEqual(parseResultTable('21K-0002\tDNF\t\tDNF').rows, [{ bib: '21K-0002', chipTime: '', gunTime: '', status: 'DNF' }]);
    // Hai cột mâu thuẫn thì giữ nguyên để API báo lỗi, không tự đoán.
    assert.deepEqual(parseResultTable('21K-0002\tDNF\t\tFINISHED').rows, [{ bib: '21K-0002', chipTime: 'DNF', gunTime: '', status: 'FINISHED' }]);
  });

  // Thêm sau vòng chuyên gia soát (03-12).
  it('dòng tiêu đề viết kiểu khác (Số BIB, Số áo) vẫn được bỏ qua', () => {
    assert.deepEqual(parseResultTable('Số BIB\tChip time\n21K-0001\t1:52:07').lines, [2]);
    assert.deepEqual(parseResultTable('Số áo;Thành tích\n21K-0001;1:52:07').lines, [2]);
  });

  it('BIB có chữ BIB (ví dụ BIB-0001) ở dòng đầu là dữ liệu, không bị coi là tiêu đề', () => {
    assert.deepEqual(parseResultTable('BIB-0001\t1:52:07\nBIB-0002\tDNF').rows.map(row => row.bib), ['BIB-0001', 'BIB-0002']);
  });

  it('ô dán trống thì không có dòng nào', () => {
    assert.deepEqual(parseResultTable('  \n\n'), { rows: [], lines: [] });
  });

  it('giới hạn mỗi lần nhập khớp với API (2.000 dòng)', () => {
    assert.equal(RESULT_IMPORT_LIMIT, 2000);
  });
});
