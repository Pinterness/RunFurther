// Helper dựng file CSV cho ban tổ chức (P25 task 1): Excel phải đọc đúng tiếng Việt, và ô do người chạy tự nhập
// (họ tên, CLB…) không được biến thành công thức khi ban tổ chức mở file (CSV injection).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toCsv, csvCell } from '../src/lib/csv.js';

const BOM = '﻿';
const columns = [{ label: 'BIB', value: row => row.bib }, { label: 'Họ tên', value: row => row.name }];

describe('toCsv', () => {
  it('mở đầu bằng BOM UTF-8 và giữ nguyên tiếng Việt có dấu', () => {
    const csv = toCsv([{ bib: '21K-001', name: 'Nguyễn Thị Ánh' }], columns);
    assert.ok(csv.startsWith(BOM));
    assert.equal(csv, BOM + '"BIB","Họ tên"\r\n"21K-001","Nguyễn Thị Ánh"');
  });

  it('ô có dấu phẩy, ngoặc kép, xuống dòng vẫn nằm gọn trong một ô', () => {
    const csv = toCsv([{ bib: '5K-002', name: 'Trần "Bin", CLB\nHuế' }], columns);
    assert.equal(csv.split('\r\n')[1], '"5K-002","Trần ""Bin"", CLB\nHuế"');
  });

  it('giá trị rỗng, null, undefined thành ô trống; số giữ nguyên', () => {
    const csv = toCsv([{ bib: null, name: undefined }, { bib: 0, name: 150000 }], columns);
    assert.deepEqual(csv.split('\r\n').slice(1), ['"",""', '"0","150000"']);
  });

  it('không có dòng nào thì vẫn có dòng tiêu đề', () => {
    assert.equal(toCsv([], columns), BOM + '"BIB","Họ tên"');
  });
});

describe('csvCell chặn chèn công thức', () => {
  for (const text of ['=HYPERLINK("http://x.test","bấm")', '=1+1', '+84 901', '-2+3', '@SUM(A1)', '\tthụt', '\rlùi']) {
    it(`chữ bắt đầu bằng ${JSON.stringify(text[0])} được thêm dấu ' phía trước`, () => {
      assert.equal(csvCell(text), '"\'' + text.replaceAll('"', '""') + '"');
    });
  }

  it('số âm thật (kiểu number) không bị thêm dấu', () => {
    assert.equal(csvCell(-5000), '"-5000"');
  });

  it('chữ bình thường và giờ chip không bị đổi', () => {
    assert.equal(csvCell('1:52:07'), '"1:52:07"');
    assert.equal(csvCell('Lê Văn A'), '"Lê Văn A"');
  });
});

describe('cột kiểu chữ (text) giữ số 0 đầu', () => {
  const phone = [{ label: 'SĐT', value: row => row.phone, text: true }];

  it('chuỗi toàn chữ số được bọc ="..." để Excel không bỏ số 0 đầu', () => {
    assert.equal(toCsv([{ phone: '0901234567' }], phone).split('\r\n')[1], '"=""0901234567"""');
  });

  it('SĐT có dấu +, khoảng trắng, chấm, gạch ngang cũng bọc ="..." để Excel không hiện dấu \' thừa', () => {
    assert.equal(toCsv([{ phone: '+84 901 234 567' }], phone).split('\r\n')[1], '"=""+84 901 234 567"""');
    assert.equal(toCsv([{ phone: '0901.234-567' }], phone).split('\r\n')[1], '"=""0901.234-567"""');
  });

  it('chuỗi không giống SĐT thì không bọc, vẫn qua lớp chặn công thức', () => {
    assert.equal(toCsv([{ phone: '=1+1' }], phone).split('\r\n')[1], '"\'=1+1"');
    assert.equal(toCsv([{ phone: '+' }], phone).split('\r\n')[1], '"\'+"');
    assert.equal(toCsv([{ phone: 'gọi Zalo' }], phone).split('\r\n')[1], '"gọi Zalo"');
  });
});
