'use client';
import { useEffect, useId, useRef } from 'react';
import { tasksFromText, validTasks, TASKS_ERROR } from '../../lib/staffTasks.cjs';
export default function AssignmentTasksField({ value, onChange, disabled = false }) {
  const fieldId = useId();
  const input = useRef(null);
  useEffect(() => { input.current?.setCustomValidity(validTasks(tasksFromText(value)) ? '' : TASKS_ERROR); }, [value]);
  return <div className="field-wide"><label htmlFor={`${fieldId}-0`}>Việc được giao (mỗi dòng một việc)</label><textarea id={`${fieldId}-0`} ref={input} rows={5} maxLength={5000} disabled={disabled} value={value} onChange={e => onChange(e.target.value)} /><small>Tối đa 20 dòng, mỗi dòng 200 ký tự. Người trực chỉ xem danh sách, không đánh dấu hoàn thành.</small></div>;
}
