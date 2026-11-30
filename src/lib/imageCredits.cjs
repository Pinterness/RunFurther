// Nguồn ảnh bìa của các giải trong bộ dữ liệu mẫu (file ở scripts/demo-assets/<slug>.webp, do
// scripts/seedDemoPlatform.js tải lên qua API của chủ giải). Ảnh Creative Commons bắt buộc ghi tác giả, giấy phép,
// đường dẫn tới ảnh gốc và nói rõ đã chỉnh sửa; trang /nguon-anh đọc đúng danh sách này. Ảnh tạo bằng AI phải ghi rõ là
// ảnh minh họa (điều khoản Figma AI cấm làm người xem tưởng ảnh AI là ảnh chụp).

const CHANGES = 'Đã cắt khung 16:9 và nén WebP.';
const CC_BY_2 = { license: 'CC BY 2.0', licenseUrl: 'https://creativecommons.org/licenses/by/2.0/' };
const CC_BY_4 = { license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' };
const CC_BY_SA_4 = { license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' };
const AI = { license: 'Ảnh minh họa tạo bằng AI (Figma AI)', licenseUrl: null, author: null, source: null };

const DEMO_BANNERS = Object.freeze([
  { slug: 'demo-dem-pho-10k-2026', title: "Saigon at Blue Hour", event: 'Đêm Phố 10K 2026', subject: 'Sông Sài Gòn lúc chạng vạng', author: 'Radek Kucharski', ...CC_BY_2,
    source: 'https://commons.wikimedia.org/wiki/File:Saigon_at_Blue_Hour.jpg', changes: CHANGES },
  { slug: 'demo-nhip-cau-truong-tien-21k', title: "Hue Bridge", event: 'Nhịp Cầu Trường Tiền 21K', subject: 'Cầu Trường Tiền, Huế', author: 'watchsmart', ...CC_BY_2,
    source: 'https://commons.wikimedia.org/wiki/File:Hue_Bridge.jpg', changes: CHANGES },
  { slug: 'demo-suong-som-ha-noi-10k-2027', title: "Tây Hồ, Hanoi, Vietnam (7069104023)", event: 'Sương Sớm Hà Nội Run 2027', subject: 'Hồ Tây, Hà Nội', author: 'David McKelvey', ...CC_BY_2,
    source: 'https://commons.wikimedia.org/wiki/File:T%C3%A2y_H%E1%BB%93,_Hanoi,_Vietnam_(7069104023).jpg', changes: CHANGES },
  { slug: 'demo-bien-xanh-quy-nhon-10k', title: "Ky Co beach, Quy Nhon city, Binh Dinh province, Vietnam", event: 'Biển Xanh Quy Nhơn 10K', subject: 'Bãi Kỳ Co, Quy Nhơn', author: 'Lê Hồ Bắc', ...CC_BY_SA_4,
    source: 'https://commons.wikimedia.org/wiki/File:Ky_Co_beach,_Quy_Nhon_city,_Binh_Dinh_province,_Vietnam.jpg',
    changes: 'Đã cắt khung 16:9 (bỏ dòng chữ trên ảnh gốc) và nén WebP; bản chỉnh sửa theo cùng giấy phép CC BY-SA 4.0.' },
  { slug: 'demo-rung-thong-da-lat-trail-2027', event: 'Rừng Thông Đà Lạt Trail 2027', subject: 'Người chạy trail trong rừng thông', ...AI, changes: CHANGES },
  { slug: 'demo-bo-ho-xuan-2027', title: "Hanoi, Vietnam, Sunset at Hoan Kiem Lake", event: 'Bờ Hồ Xuân 2027', subject: 'Hoàng hôn hồ Hoàn Kiếm, Hà Nội', author: 'Vyacheslav Argenberg', ...CC_BY_4,
    source: 'https://commons.wikimedia.org/wiki/File:Hanoi,_Vietnam,_Sunset_at_Hoan_Kiem_Lake.jpg', changes: CHANGES },
  { slug: 'demo-gio-bien-vung-tau-10k', title: "Ảnh đẹp Vũng Tàu - Biển bãi sau - Gần Hòn Bà", event: 'Gió Biển Vũng Tàu 10K', subject: 'Bãi Sau gần Hòn Bà, Vũng Tàu', author: 'Willyvu', ...CC_BY_SA_4,
    source: 'https://commons.wikimedia.org/wiki/File:%E1%BA%A2nh_%C4%91%E1%BA%B9p_V%C5%A9ng_T%C3%A0u_-_Bi%E1%BB%83n_b%C3%A3i_sau_-_G%E1%BA%A7n_H%C3%B2n_B%C3%A0.jpg',
    changes: 'Đã cắt khung 16:9 và nén WebP; bản chỉnh sửa theo cùng giấy phép CC BY-SA 4.0.' },
  { slug: 'demo-can-gio-rung-ngap-man-half', event: 'Cần Giờ Rừng Ngập Mặn Half Marathon', subject: 'Đường chạy giữa rừng ngập mặn', ...AI, changes: CHANGES },
]);

/** Dòng ghi nguồn ngắn đặt ngay dưới ảnh bìa, hoặc null nếu ảnh không thuộc danh sách. */
function bannerCaption(slug) {
  const item = DEMO_BANNERS.find(entry => entry.slug === slug);
  if (!item) return null;
  return item.author ? `Ảnh: ${item.author}, ${item.license}` : 'Ảnh minh họa tạo bằng AI';
}

module.exports = { DEMO_BANNERS, bannerCaption };
