// Đường dẫn quay lại sau khi đăng nhập (?next=): chỉ chấp nhận đường dẫn trong site, không thì trả fallback.
// Kiểm cả chuỗi gốc lẫn kết quả SAU KHI chuẩn hóa: "/a/..//evil.com" qua được kiểm chuỗi gốc, nhưng chuẩn hóa xong
// (bỏ "..") thành "//evil.com", mà router.push("//evil.com") là chuyển sang trang ngoài.
const BACKSLASH = String.fromCharCode(92);

export function safeNextPath(value, origin, fallback) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes(BACKSLASH)) return fallback;
  const parsed = new URL(value, origin);
  if (parsed.origin !== origin || parsed.pathname.startsWith('//')) return fallback;
  return parsed.pathname + parsed.search + parsed.hash;
}
