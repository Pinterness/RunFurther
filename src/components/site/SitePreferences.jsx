'use client';

import { useEffect, useState } from 'react';
import { MOTION_CHANGE_EVENT, saveMotionPreference, getReducedMotionPreference } from '../../lib/sitePreferences';

export function SitePreferenceEffects() {
  useEffect(() => {
    const update = () => document.documentElement.toggleAttribute('data-rf-reduce-motion', getReducedMotionPreference());
    update();
    window.addEventListener(MOTION_CHANGE_EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(MOTION_CHANGE_EVENT, update);
      window.removeEventListener('storage', update);
      document.documentElement.removeAttribute('data-rf-reduce-motion');
    };
  }, []);
  return null;
}

export default function SitePreferences() {
  const [lessMotion, setLessMotion] = useState(null);
  useEffect(() => { setLessMotion(getReducedMotionPreference()); }, []);

  return <label className="community-check">
    <input type="checkbox" checked={lessMotion === true} disabled={lessMotion === null} onChange={event => {
      setLessMotion(event.target.checked);
      saveMotionPreference(event.target.checked);
    }} />
    <span>Giảm chuyển động<small>Áp dụng cho hiệu ứng giao diện trên trình duyệt này.</small></span>
  </label>;
}
