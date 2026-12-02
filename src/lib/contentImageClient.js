export const CONTENT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const CONTENT_IMAGE_BYTES = 2 * 1024 * 1024;

export function encodeContentImage(file) {
  if (!file) return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Không đọc được ảnh đã chọn.'));
    reader.readAsDataURL(file);
  });
}
