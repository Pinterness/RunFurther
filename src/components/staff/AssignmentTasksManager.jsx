'use client';
import { useEffect, useState } from 'react';
import { staffRoleNames } from './StaffPortal';
import AssignmentTasksField from './AssignmentTasksField';
import { tasksFromText } from '../../lib/staffTasks.cjs';

function AssignmentForm({ row, request }) {
  const [text, setText] = useState((row.assignment?.tasks || []).join('\n')), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState('');
  async function save(e) {
    e.preventDefault(); setBusy(true); setNotice(''); setError('');
    try { await request(`/assignments/${row.id}/tasks`, { method: 'PUT', body: JSON.stringify({ tasks: tasksFromText(text) }) }); setNotice('Đã lưu việc được giao. Người trực nhận danh sách khi phiên được làm mới.'); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <form className="staff-panel" aria-label={'Giao việc cho ' + row.employeeName} onSubmit={save}>
    <h3>{row.employeeName}</h3><p>{staffRoleNames[row.accountType]} · {row.assignment?.locationName || 'Chưa có vị trí'}</p>
    <AssignmentTasksField value={text} onChange={setText} disabled={busy} /><button disabled={busy}>Lưu việc được giao</button>
    {notice && <p role="status">{notice}</p>}{error && <p role="alert">{error}</p>}
  </form>;
}
export default function AssignmentTasksManager({ request }) {
  const [rows, setRows] = useState(null), [error, setError] = useState(''), [version, setVersion] = useState(0);
  useEffect(() => {
    const abort = new AbortController(); setError('');
    request('/assignments', { signal: abort.signal }).then(result => { if (!abort.signal.aborted) setRows(result.assignments); }).catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, [request, version]);
  return <section aria-label="Giao việc cho nhân sự"><h2>Việc được giao cho đội ngũ</h2><p>Chủ giải và Quản lý nhân sự nhập hướng dẫn ngắn cho từng người trực.</p><button onClick={() => { setRows(null); setVersion(n => n + 1); }}>Làm mới phân công</button>
    {error ? <p role="alert">{error}</p> : !rows ? <p role="status">Đang đọc phân công…</p> : rows.length ? rows.map(row => <AssignmentForm key={`${version}:${row.id}`} row={row} request={request} />) : <p>Chưa có nhân sự đang hoạt động.</p>}
  </section>;
}
