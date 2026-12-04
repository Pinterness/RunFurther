'use client';
import { useStaff } from './StaffPortal';
import styles from './StationShell.module.css';
export default function AssignedTasks() {
  const { staff } = useStaff(), tasks = staff.assignment?.tasks || [];
  if (!tasks.length || staff.accountType === 'VOLUNTEER') return null;
  return <section className={styles.panel} aria-label="Việc được giao"><h3>Việc được giao</h3><ol>{tasks.map((task, index) => <li key={index}>{task}</li>)}</ol></section>;
}
