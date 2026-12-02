export const distanceRanges = {
  short: { label: 'Dưới 10 km', distanceMin: 0, distanceMax: 10 },
  medium: { label: '10 – dưới 21 km', distanceMin: 10, distanceMax: 21 },
  half: { label: '21 – dưới 42 km', distanceMin: 21, distanceMax: 42 },
  marathon: { label: '42 – dưới 50 km', distanceMin: 42, distanceMax: 50 },
  ultra: { label: 'Từ 50 km', distanceMin: 50 },
};

export function exactDistance(range) {
  if (typeof range !== 'string' || !/^exact:\d+(?:\.\d+)?$/.test(range)) return null;
  const distance = Number(range.slice('exact:'.length));
  return Number.isFinite(distance) ? distance : null;
}
