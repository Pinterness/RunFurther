export const MOTION_PREFERENCE = 'rf_reduce_motion';
export const MOTION_CHANGE_EVENT = 'rf-motion-preference';

export function getReducedMotionPreference() {
  return localStorage.getItem(MOTION_PREFERENCE) === 'true';
}

export function saveMotionPreference(reduced) {
  localStorage.setItem(MOTION_PREFERENCE, String(reduced));
  window.dispatchEvent(new Event(MOTION_CHANGE_EVENT));
}
