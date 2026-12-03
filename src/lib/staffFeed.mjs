export function upsertStaffRows(current, incoming) {
  const rows = new Map(current.map(row => [row._id, row]));
  for (const row of incoming) rows.set(row._id, row);
  return [...rows.values()];
}

export async function readStaffFeed(request, path, field, since = null) {
  let cursor = since ? { since } : {}, rows = [], last;
  const seen = new Set();
  do {
    const query = new URLSearchParams(cursor).toString();
    last = await request(path + (query ? `?${query}` : ''));
    if (!Array.isArray(last[field]) || !last.nextSince || (last.hasMore && !last.nextId)) throw Error('Dữ liệu thăm dò không đúng hợp đồng.');
    rows = upsertStaffRows(rows, last[field]);
    cursor = { since: last.nextSince, afterId: last.nextId };
    if (last.hasMore) {
      const key = JSON.stringify(cursor);
      if (seen.has(key)) throw Error('Mốc phân trang bị lặp. Vui lòng thử lại.');
      seen.add(key);
    }
  } while (last.hasMore);
  return { rows, since: last.nextSince };
}
