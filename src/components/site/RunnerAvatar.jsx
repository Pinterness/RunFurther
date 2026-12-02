'use client';
// Avatar dùng chung cho mọi nơi hiện người dùng (P29). Có `src` (ảnh tự tải trên Cloudinary hoặc hình có sẵn trong
// public/avatars) thì hiện ảnh; không có ảnh, hay ảnh tải lỗi, thì quay về chữ viết tắt trên màu avatarTheme như trước.
// Trợ năng: avatar thường đứng cạnh tên người, nên mặc định ẩn khỏi trình đọc màn hình để tên không bị đọc hai lần.
// Chỉ khi avatar đứng một mình (không có tên bên cạnh) mới truyền `standalone`, khi đó nó được đọc là
// "Ảnh đại diện của {tên}".
import { useEffect, useState } from 'react';

const THEMES = ['forest', 'clay', 'ocean', 'plum'];

/**
 * @param {{ name?: string, theme?: string, src?: string | null, large?: boolean, standalone?: boolean, label?: string }} props
 *   `name`: họ tên để lấy chữ viết tắt và nhãn; `theme`: màu nền khi không có ảnh; `src`: avatarUrl từ API;
 *   `large`: cỡ lớn ở trang hồ sơ; `standalone`: avatar đứng một mình, cần được đọc lên; `label`: nhãn thay cho
 *   "Ảnh đại diện của {tên}" (ví dụ ảnh đang xem trước, chưa lưu).
 */
export default function RunnerAvatar({ name = '', theme = 'forest', src = null, large = false, standalone = false, label: customLabel }) {
  const [failed, setFailed] = useState(false);
  // Đổi ảnh (src mới) thì thử tải lại, kể cả khi ảnh trước đó từng lỗi.
  useEffect(() => { setFailed(false); }, [src]);
  const initials = (name || '').trim().split(/\s+/).filter(Boolean).slice(-2).map(part => Array.from(part)[0]).join('').toUpperCase() || 'RF';
  const safeTheme = THEMES.includes(theme) ? theme : 'forest';
  const label = customLabel || 'Ảnh đại diện của ' + (name || 'người chạy');
  const photo = Boolean(src) && !failed;
  const a11y = standalone ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' };
  return <span className={`runner-avatar avatar-${safeTheme}${large ? ' avatar-large' : ''}${photo ? ' has-photo' : ''}`} {...a11y}>
    {photo
      // width/height cố định để trang không nhảy khi ảnh tải xong; ảnh 256px vuông do Cloudinary cắt sẵn.
      ? <img src={src} alt="" width={256} height={256} loading="lazy" decoding="async" referrerPolicy="no-referrer" draggable={false} onError={() => setFailed(true)} />
      : <><span className="avatar-orbit" /><span className="avatar-monogram">{initials}</span>{large && <span className="avatar-caption">RUN / YOUR WAY</span>}</>}
  </span>;
}
