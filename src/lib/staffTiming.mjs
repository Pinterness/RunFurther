const active = row => !row.undoneAt && !row.supersededBy;
export function utcToVietnamTime(value) {
  return new Date(Date.parse(value) + 7 * 3600000).toISOString().slice(0, -1).replace(/\.000$/, '');
}
export function vietnamTimeToUtc(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?$/.test(value)) return null;
  const milliseconds = Date.parse(`${value}+07:00`);
  if (!Number.isFinite(milliseconds) || utcToVietnamTime(new Date(milliseconds).toISOString()).slice(0, 19) !== value.slice(0, 19)) return null;
  return new Date(milliseconds).toISOString();
}
export const timingRows = rows => [...rows].sort((a, b) => b.seq - a.seq).slice(0, 20);
export const waitingFinishes = (rows, categoryId, wave) => rows.filter(row => active(row) && !row.bibNumber && row.categoryId === categoryId && row.wave === wave).sort((a, b) => a.seq - b.seq);
export const assignBibCommand = (row, bib) => ({ path: `/finish/${row._id}/assign-bib`, body: { bibNumber: bib.trim().toUpperCase(), expectedRevision: row.revision } });
export function bibAssignmentTarget(waiting, selectedId, captured) {
  if (captured) return waiting.some(row => row._id === captured._id && row.revision === captured.revision) ? captured : null;
  return waiting.find(row => row._id === (selectedId || waiting[0]?._id)) || null;
}
export function mergeTimingRows(current, incoming) {
  const rows = new Map(current.map(row => [row._id, row]));
  for (const row of incoming) if (!rows.has(row._id) || rows.get(row._id).revision <= row.revision) rows.set(row._id, row);
  return [...rows.values()];
}
export const canUndoFinish = (row, now) => active(row) && Number.isFinite(Date.parse(row.receivedAt)) && now <= Date.parse(row.receivedAt) + 60000;
export const timingGun = (guns, categoryId, wave) => guns.find(row => row.categoryId === categoryId && row.wave === wave) || guns.find(row => row.categoryId === categoryId && row.wave === '');
export function elapsedTime(gun, now) {
  if (!gun) return '—:——:——';
  const seconds = Math.max(0, Math.floor((now - Date.parse(gun.startedAt)) / 1000));
  return [Math.floor(seconds / 3600), String(Math.floor(seconds / 60) % 60).padStart(2, '0'), String(seconds % 60).padStart(2, '0')].join(':');
}
