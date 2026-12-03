// Cột và tên file CSV mà trang ban tổ chức tải về (P25 task 4). Dữ liệu vào là đúng dạng API task 2 và 3 trả.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { exportFileName, runnersCsv, revenueCsv } from '../src/lib/organizerExport.js';

const lines = csv => csv.replace(/^﻿/, '').split('\r\n');

describe('exportFileName', () => {
  it('ghép đường dẫn giải, loại file và ngày theo giờ Việt Nam', () => {
    // 18:30 giờ UTC ngày 3-12 đã là 01:30 sáng 4-12 ở Việt Nam.
    assert.equal(exportFileName('hue-marathon-2027', 'nguoi-chay', new Date('2026-12-03T18:30:00Z')), 'hue-marathon-2027-nguoi-chay-2026-12-04.csv');
    assert.equal(exportFileName('hue-marathon-2027', 'doanh-thu', new Date('2026-12-03T10:00:00Z')), 'hue-marathon-2027-doanh-thu-2026-12-03.csv');
  });
});

describe('runnersCsv', () => {
  const row = {
    bibNumber: '21K-0001', fullName: 'Nguyễn Thị Ánh', category: 'Bán marathon', distance: 21, gender: 'Nữ', shirtSize: 'S',
    phone: '0912345678', status: 'KIT_COLLECTED', checkedIn: true, kitCollected: true, resultStatus: 'FINISHED', chipTime: '1:52:07', gunTime: '1:53:10',
  };

  it('dòng tiêu đề tiếng Việt, trạng thái và hậu cần viết thành chữ, SĐT giữ số 0 đầu', () => {
    const [header, first] = lines(runnersCsv([row]));
    assert.equal(header, '"BIB","Họ tên","Cự ly","Km","Giới tính","Size áo","SĐT","Trạng thái vé","Check-in","Nhận kit","Kết quả","Chip time","Gun time"');
    assert.equal(first, '"21K-0001","Nguyễn Thị Ánh","Bán marathon","21","Nữ","S","=""0912345678""","Đã nhận race-kit","Có","Có","Về đích","1:52:07","1:53:10"');
  });

  it('vé chưa có kết quả và chưa check-in để ô giờ trống, hậu cần ghi "Chưa"', () => {
    const [, first] = lines(runnersCsv([{ ...row, checkedIn: false, kitCollected: false, resultStatus: null, chipTime: null, gunTime: null }]));
    assert.match(first, /"Chưa","Chưa","","",""$/);
  });

  it('DNF và DNS ghi rõ nghĩa trong cột Kết quả', () => {
    const [, dnf, dns] = lines(runnersCsv([{ ...row, resultStatus: 'DNF', chipTime: null, gunTime: null }, { ...row, resultStatus: 'DNS', chipTime: null, gunTime: null }]));
    assert.match(dnf, /"DNF \(bỏ cuộc\)","",""$/);
    assert.match(dns, /"DNS \(không xuất phát\)","",""$/);
  });

  it('tên người chạy kiểu công thức không chạy được trong Excel', () => {
    const [, first] = lines(runnersCsv([{ ...row, fullName: '=HYPERLINK("http://x.test")' }]));
    assert.ok(first.includes('"\'=HYPERLINK(""http://x.test"")"'));
  });
});

describe('revenueCsv', () => {
  const report = {
    categories: [
      { categoryId: 'a', code: '21K', name: 'Bán marathon', distance: 21, paidCount: 3, grossAmount: 1650000, pointsDiscount: 20000, collectedAmount: 1630000, cancelledCount: 1, refundedAmount: 500000 },
      { categoryId: 'b', code: null, name: null, distance: null, paidCount: 1, grossAmount: 100000, pointsDiscount: 0, collectedAmount: 100000, cancelledCount: 0, refundedAmount: 0 },
      // Khoản hoàn mà đơn gốc không còn: API không biết cự ly nên categoryId là null.
      { categoryId: null, code: null, name: null, distance: null, paidCount: 0, grossAmount: 0, pointsDiscount: 0, collectedAmount: 0, cancelledCount: 1, refundedAmount: 100000 },
    ],
    totals: { paidCount: 4, grossAmount: 1750000, pointsDiscount: 20000, collectedAmount: 1730000, cancelledCount: 2, refundedAmount: 600000 },
  };

  it('mỗi cự ly một dòng, số tiền là số để Excel cộng được, cuối file có dòng tổng', () => {
    const [header, half, missing, unknown, total] = lines(revenueCsv(report));
    assert.equal(header, '"Mã cự ly","Cự ly","Km","Vé đã bán","Tổng tiền (đ)","Giảm bằng RunPoints (đ)","Thực thu (đ)","Vé đã hủy","Đã hoàn vào ví (đ)"');
    assert.equal(half, '"21K","Bán marathon","21","3","1650000","20000","1630000","1","500000"');
    assert.equal(missing, '"","Cự ly đã xóa","","1","100000","0","100000","0","0"');
    assert.equal(unknown, '"","Không rõ cự ly (thiếu đơn gốc)","","0","0","0","0","1","100000"');
    assert.equal(total, '"","Tổng cộng","","4","1750000","20000","1730000","2","600000"');
  });
});
