'use client';
import Link from 'next/link';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { staffAssignmentDestination } from '../../lib/staffNavigation.mjs';
import { canCheckin, canIssueKit, staffRoleNames, useStaff } from './StaffPortal';
import VolunteerApplications from '../site/VolunteerApplications';
import AssignmentTasksManager from './AssignmentTasksManager';
export default function StaffAssignment() {
  const session = useStaff(), router = useRouter();
  const { staff, event, base, request, operational } = session;
  const destination = staffAssignmentDestination(session);
  useEffect(() => { if (destination) router.replace(base + destination); }, [base, destination, router]);
  if (destination) return <p role="status">Đang mở màn trạm theo phân công hiện tại...</p>;
  return <>
    <section className="staff-panel"><h2>Phân công của tôi</h2><dl className="staff-assignment"><div><dt>Công việc</dt><dd>{staffRoleNames[staff.accountType]}</dd></div><div><dt>Điểm tập trung / ca trực</dt><dd>{staff.assignment.locationName || 'Chưa có địa điểm hoặc ca trực. Liên hệ ban tổ chức để nhận hướng dẫn.'}{typeof staff.assignment.km === 'number' && ` · km ${staff.assignment.km.toLocaleString('vi-VN')}`}</dd></div><div><dt>Ngày diễn ra</dt><dd>{new Date(event.dateInfo.raceDate).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</dd></div></dl>
      {staff.assignmentNote && <p className="notice">Lời nhắn của ban tổ chức: {staff.assignmentNote}</p>}
      <div className="staff-actions">{operational && canCheckin(staff.accountType) && <Link className="button-primary" href={base + '/checkin'}>Mở quầy điểm danh</Link>}{operational && canIssueKit(staff.accountType) && <Link className="button-primary" href={base + '/race-kit'}>Mở quầy race kit</Link>}</div>
      {!canCheckin(staff.accountType) && !canIssueKit(staff.accountType) && <p>Thực hiện công việc tại vị trí được phân công và liên hệ ban tổ chức khi cần hỗ trợ. Vai trò này không cấp quyền điểm danh hay phát kit.</p>}
    </section>
    {operational && ['EVENT_ADMIN', 'STAFF_MANAGER'].includes(staff.accountType) && <VolunteerApplications manage endpoint="/volunteers" request={request} />}
    {operational && ['EVENT_ADMIN', 'STAFF_MANAGER'].includes(staff.accountType) && <AssignmentTasksManager request={request} />}
  </>;
}
