// Phím cho một nhóm tab ARIA (role="tablist"): ← và → sang tab bên cạnh (đi vòng), Home và End về tab đầu hay cuối.
// Tab mới được chọn và nhận focus. Mỗi nút tab cần data-tab bằng khóa của nó; chỉ tab đang chọn có tabIndex 0.
/**
 * @param {KeyboardEvent} event Sự kiện keydown trên phần tử tablist.
 * @param {string[]} keys Khóa các tab theo thứ tự hiện.
 * @param {string} current Khóa tab đang chọn.
 * @param {(key: string) => void} select Hàm chọn tab.
 */
export function handleTabKeys(event, keys, current, select) {
  const index = keys.indexOf(current);
  const target = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: keys.length - 1 }[event.key];
  if (target === undefined) return;
  event.preventDefault();
  const next = keys[(target + keys.length) % keys.length];
  select(next);
  event.currentTarget.querySelector(`[data-tab="${next}"]`)?.focus();
}
