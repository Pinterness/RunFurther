import { cache } from 'react';
import { API_BASE_URL, readApiJson } from './apiUrl';
import { notFound } from 'next/navigation';

const apiUrl = API_BASE_URL;
export async function getEventPage(query = {}) {
  const response = await fetch(apiUrl + '/events?' + new URLSearchParams(query), { cache: 'no-store' });
  if (!response.ok) throw new Error('Không tải được danh sách giải chạy.');
  return response.json();
}
export async function getEvents() { return (await getEventPage()).events; }
// Thành phố đang có giải công khai kèm số giải, cho ô chọn thành phố của bộ lọc. Lỗi thì trả rỗng để trang vẫn hiện.
export async function getEventCities(query = {}) {
  try {
    const response = await fetch(apiUrl + '/events/cities?' + new URLSearchParams(query), { cache: 'no-store' });
    if (!response.ok) return [];
    return (await response.json()).cities || [];
  } catch {
    return [];
  }
}
// Trang giải gọi getEvent hai lần trong một request (generateMetadata và trang). cache của React gộp thành một lần gọi
// API cho mỗi request, theo hướng dẫn "Memoizing data requests" trong tài liệu metadata của Next.
export const getEvent = cache(async function getEvent(slug) {
  const response = await fetch(apiUrl + '/events/' + encodeURIComponent(slug), { cache: 'no-store' });
  if (response.status === 404) notFound();
  if (!response.ok) throw new Error('Không tải được thông tin giải chạy.');
  return (await readApiJson(response)).event;
});
export async function getResults(slug, query = {}) {
  const response = await fetch(apiUrl + '/events/' + encodeURIComponent(slug) + '/results?' + new URLSearchParams(query), { cache: 'no-store' });
  if (!response.ok) throw new Error('Không tải được kết quả giải chạy.');
  return response.json();
}

