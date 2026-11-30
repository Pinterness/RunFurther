// Kiểm giao diện bài đăng cộng đồng (P21) trên web đang chạy (npm run dev:web). Mọi API là dữ liệu giả qua page.route,
// nên không cần backend hay database. Chạy: node scripts/checkPostsUI.js (WEB_TEST_URL để đổi cổng).
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const base = process.env.WEB_TEST_URL || 'http://localhost:3000';

const XSS = '<img src=x onerror="window.__postXss=1">';
const author = (handle, displayName) => ({ handle, displayName, avatarTheme: 'ocean' });
const ME = author('nguoi-chay-thu', 'Người Chạy Thử');
const LAN = author('lan-chay-sang', 'Lan Chạy Sáng');
let seq = 0;
const makePost = (who, text, extra = {}) => ({
  id: String(++seq).padStart(24, '0'), text, createdAt: new Date(Date.now() - seq * 60000).toISOString(),
  likeCount: 0, likedByMe: false, mine: who.handle === ME.handle, author: who, ...extra,
});

(async () => {
  const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    // Trạng thái của API giả.
    const state = {
      role: 'RUNNER',
      profile: { handle: ME.handle, bio: '', showClub: false, showResults: false, consentVersion: 'profile-v1', consentAt: '2026-11-16T03:00:00.000Z' },
      posts: [makePost(LAN, XSS), ...Array.from({ length: 24 }, (_, i) => makePost(i % 2 ? LAN : ME, `Nhật ký chạy số ${i + 1}`))],
      failNextPost: null,
      meStatus: 200, eligible: true, slowUntil: 0, gone: new Set(), adminConflict: null, feedExpired: false,
      reports: [],
      adminReports: [],
    };
    const calls = [];
    const visible = () => state.posts.filter(p => !p.hidden);

    await page.route('**/api/**', async route => {
      const request = route.request(), url = new URL(request.url()), path = url.pathname.replace(/^\/api/, ''), method = request.method();
      const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
      if (method === 'OPTIONS') return reply({});
      calls.push(`${method} ${path}`);
      if (path === '/auth/me') return reply({ user: { _id: 'u1', fullName: ME.displayName, email: 'runner@test.local', systemRole: state.role, avatarTheme: 'forest' }, profile: {} });
      if (path === '/community/me') {
        if (state.meStatus !== 200) return reply({ message: 'Máy chủ đang khởi động.' }, state.meStatus);
        return reply({ profile: state.profile, eligible: state.eligible, consentText: { version: 'profile-v1', text: 'x' }, results: null });
      }
      if (path === '/chat/me') return reply({ eligible: true, consent: false });
      if (path === '/notifications') return reply({ notifications: [] });
      if (path === '/community/profiles' && state.feedExpired) return reply({ message: 'Phiên đăng nhập đã hết hạn.' }, 401);
      if (path === '/community/profiles' ) return reply({ profiles: [{ ...LAN, bio: '', memberSince: '2026-01', canMessage: false }], page: 1, hasMore: false });
      if (path === `/community/profiles/${LAN.handle}`) return reply({ ...LAN, bio: 'Chạy sáng ven hồ', memberSince: '2026-01', canMessage: false });
      if (path === '/posts' && method === 'GET') {
        // Chụp danh sách lúc nhận request rồi mới chờ, như server dựng phản hồi trước khi bài mới được lưu.
        const snapshot = visible().slice();
        // Mọi request trang đầu trong khoảng chậm đều chậm (dev chạy effect hai lần nên có hai request).
        if (Date.now() < state.slowUntil) await new Promise(resolve => setTimeout(resolve, state.slowUntil - Date.now()));
        const start = Number(url.searchParams.get('cursor') || 0);
        const items = snapshot.slice(start, start + 20);
        return reply({ posts: items, nextCursor: start + 20 < snapshot.length ? String(start + 20) : null });
      }
      if (path === '/posts' && method === 'POST') {
        if (state.failNextPost) { const failure = state.failNextPost; state.failNextPost = null; return reply(failure, failure.status); }
        const created = makePost(ME, request.postDataJSON().text.trim());
        created.createdAt = new Date().toISOString();
        state.posts.unshift(created);
        return reply({ post: created }, 201);
      }
      const by = /^\/posts\/by\/([^/]+)$/.exec(path);
      if (by) return reply({ posts: visible().filter(p => p.author.handle === decodeURIComponent(by[1])).slice(0, 20), nextCursor: null });
      const like = /^\/posts\/([0-9]+)\/like$/.exec(path);
      if (like && state.gone.has(like[1])) return reply({ message: 'Không tìm thấy bài viết.', code: 'POST_NOT_FOUND' }, 404);
      if (like) {
        const found = state.posts.find(p => p.id === like[1]);
        const liked = method === 'PUT';
        if (liked !== found.likedByMe) { found.likedByMe = liked; found.likeCount += liked ? 1 : -1; }
        // Bỏ thích bài không còn thấy được: server chỉ trả { liked: false } (soát chuyên gia 30-11).
        if (!liked && state.bareUnlike) return reply({ liked: false });
        return reply({ liked, likeCount: found.likeCount });
      }
      const reportMatch = /^\/posts\/([0-9]+)\/report$/.exec(path);
      if (reportMatch) { state.reports.push({ id: reportMatch[1], ...request.postDataJSON() }); return reply({ report: { id: 'r' + state.reports.length, status: 'OPEN', reason: request.postDataJSON().reason } }, 201); }
      const one = /^\/posts\/([0-9]+)$/.exec(path);
      if (one && method === 'DELETE') { state.posts = state.posts.filter(p => p.id !== one[1]); return route.fulfill({ status: 204 }); }
      if (path === '/posts/admin/reports') return reply({ reports: state.adminReports.filter(r => r.status === url.searchParams.get('status')) });
      const resolve = /^\/posts\/admin\/reports\/([^/]+)\/resolve$/.exec(path);
      if (resolve && state.adminConflict === resolve[1]) {
        state.adminReports.find(r => r.id === resolve[1]).status = 'HIDDEN';
        return reply({ message: 'Báo cáo này đã được xử lý.', code: 'POST_REPORT_HANDLED' }, 409);
      }
      if (resolve) {
        const found = state.adminReports.find(r => r.id === resolve[1]);
        const action = request.postDataJSON().action;
        found.status = { DISMISS: 'DISMISSED', HIDE: 'HIDDEN', LOCK: 'LOCKED' }[action];
        if (action !== 'DISMISS') found.post.hidden = true;
        if (action === 'LOCK') found.reported.locked = true;
        return reply({ report: { id: found.id, status: found.status } });
      }
      const unlockMatch = /^\/posts\/admin\/reports\/([^/]+)\/unlock$/.exec(path);
      if (unlockMatch) { state.adminReports.find(r => r.id === unlockMatch[1]).reported.locked = false; return route.fulfill({ status: 204 }); }
      if (path === '/admin/platform/applications') return reply({ applications: [] });
      return reply({ message: 'Không có dữ liệu giả cho ' + path }, 404);
    });

    // Khách chưa đăng nhập bị chuyển tới /login và giữ đường quay lại.
    await page.goto(base + '/community');
    await page.waitForURL(/\/login\?next=%2Fcommunity/);
    await page.evaluate(() => localStorage.setItem('rf_token', 'posts-fixture-only'));

    // Bảng tin là tab mặc định; 20 bài đầu, "Xem thêm" tải đủ 25; HTML trong bài chỉ là chữ.
    await page.goto(base + '/community');
    await expect(page.getByRole('tab', { name: 'Bảng tin' })).toHaveAttribute('aria-selected', 'true');
    const feed = page.getByRole('feed');
    await expect(feed.getByRole('article')).toHaveCount(20);
    await expect(feed.getByText(XSS)).toBeVisible();
    assert.equal(await page.locator('img[src="x"]').count(), 0);
    await page.getByRole('button', { name: 'Xem thêm bài' }).click();
    await expect(feed.getByRole('article')).toHaveCount(25);
    await expect(page.getByRole('button', { name: 'Xem thêm bài' })).toHaveCount(0);

    // Viết bài: đếm ký tự, nút Đăng khóa khi rỗng, bài mới lên đầu bảng tin.
    const box = page.getByLabel('Viết bài cho cộng đồng');
    const submit = page.getByRole('button', { name: 'Đăng bài' });
    await expect(submit).toBeDisabled();
    await box.fill('Sáng nay chạy 10 km quanh hồ Tây');
    await expect(page.getByText('32/500')).toBeVisible();
    await submit.click();
    await expect(feed.getByRole('article').first()).toContainText('Sáng nay chạy 10 km quanh hồ Tây');
    await expect(box).toHaveValue('');
    await expect(box).toBeFocused();

    // Hết lượt trong ngày: hiện câu của server trong vùng báo lỗi, giữ nguyên chữ đang viết.
    state.failNextPost = { status: 429, message: 'Bạn đã đăng 20 bài hôm nay. Bạn quay lại vào ngày mai nhé.', code: 'POST_DAILY_LIMIT' };
    await box.fill('Bài thứ 21');
    await submit.click();
    await expect(page.locator('.post-composer').getByRole('alert')).toContainText('20 bài hôm nay');
    await expect(box).toHaveValue('Bài thứ 21');
    await box.fill('');

    // Thích rồi bỏ thích trên một bài của người khác.
    const lanCard = feed.getByRole('article').filter({ has: page.getByText('Nhật ký chạy số 2', { exact: true }) });
    const likeButton = lanCard.getByRole('button', { name: /Thích/ });
    await likeButton.click();
    await expect(likeButton).toHaveAttribute('aria-pressed', 'true');
    await expect(likeButton).toContainText('1');
    state.bareUnlike = true;
    await likeButton.click();
    await expect(likeButton).toHaveAttribute('aria-pressed', 'false');
    await expect(likeButton).toContainText('Thích · 0');
    state.bareUnlike = false;

    // Báo cáo bài của người khác: chọn lý do mới gửi được; bài của mình không có nút Báo cáo.
    await lanCard.getByRole('button', { name: 'Báo cáo' }).click();
    const sendReport = lanCard.getByRole('button', { name: 'Gửi báo cáo' });
    await expect(sendReport).toBeDisabled();
    await lanCard.getByLabel('Lừa đảo, đòi chuyển tiền').check();
    await sendReport.click();
    await expect(lanCard.getByRole('status')).toContainText('Đã gửi báo cáo');
    assert.equal(state.reports.at(-1).reason, 'SCAM');
    const myCard = feed.getByRole('article').filter({ hasText: 'Sáng nay chạy 10 km quanh hồ Tây' });
    await expect(myCard.getByRole('button', { name: 'Báo cáo' })).toHaveCount(0);

    // Xóa bài của mình có bước xác nhận.
    await myCard.getByRole('button', { name: 'Xóa' }).click();
    await myCard.getByRole('button', { name: 'Giữ lại' }).click();
    await expect(myCard).toBeVisible();
    await myCard.getByRole('button', { name: 'Xóa' }).click();
    await myCard.getByRole('button', { name: 'Xóa bài' }).click();
    await expect(feed.getByText('Sáng nay chạy 10 km quanh hồ Tây')).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: 'Đã xóa bài' })).toBeVisible();
    assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'BODY', 'xóa bài xong focus không được rơi về đầu trang');

    // Tab "Người chạy" giữ trên đường dẫn và hiện danh sách hồ sơ.
    await page.getByRole('tab', { name: 'Người chạy' }).click();
    await expect(page).toHaveURL(/\?tab=nguoi-chay/);
    await expect(page.getByRole('link', { name: /Lan Chạy Sáng/ })).toHaveAttribute('href', '/community/lan-chay-sang');

    // Trang hồ sơ có mục "Bài viết" chỉ gồm bài của người đó.
    await page.goto(base + '/community/' + LAN.handle);
    const section = page.getByRole('region', { name: 'Bài viết' });
    await expect(section.getByRole('article').first()).toBeVisible();
    assert.ok((await section.getByRole('article').allTextContents()).every(text => text.includes(LAN.displayName)));

    // Bài đã bị xóa hay ẩn ở nơi khác: thích trả 404 thì thẻ bài biến khỏi bảng tin.
    await page.goto(base + '/community');
    const doomed = feed.getByRole('article').filter({ has: page.getByText('Nhật ký chạy số 4', { exact: true }) });
    state.gone.add(state.posts.find(p => p.text === 'Nhật ký chạy số 4').id);
    await doomed.getByRole('button', { name: /Thích/ }).click();
    await expect(doomed).toHaveCount(0);

    // Đăng bài khi bảng tin còn đang tải trang đầu: bài vừa đăng không bị danh sách cũ đè mất.
    state.slowUntil = Date.now() + 4000;
    await page.goto(base + '/community');
    await page.getByLabel('Viết bài cho cộng đồng').fill('Đăng lúc bảng tin chưa tải xong');
    await page.getByRole('button', { name: 'Đăng bài' }).click();
    await expect(page.getByRole('feed').getByRole('article')).toHaveCount(21);
    await expect(page.getByRole('feed').getByText('Đăng lúc bảng tin chưa tải xong')).toBeVisible();

    // Tab dùng được bằng phím mũi tên; chỉ tab đang chọn nằm trong thứ tự Tab.
    const feedTab = page.getByRole('tab', { name: 'Bảng tin' }), peopleTab = page.getByRole('tab', { name: 'Người chạy' });
    await expect(feedTab).toHaveAttribute('tabindex', '0');
    await expect(peopleTab).toHaveAttribute('tabindex', '-1');
    await feedTab.focus();
    await page.keyboard.press('ArrowRight');
    const followingTab = page.getByRole('tab', { name: 'Đang theo dõi' });
    await expect(followingTab).toHaveAttribute('aria-selected', 'true');
    await expect(followingTab).toBeFocused();
    await page.keyboard.press('End');
    await expect(peopleTab).toHaveAttribute('aria-selected', 'true');
    await expect(peopleTab).toBeFocused();
    await page.keyboard.press('Home');
    await expect(feedTab).toHaveAttribute('aria-selected', 'true');

    // Hết phiên ở tab Người chạy: đăng nhập xong quay lại đúng tab.
    state.feedExpired = true;
    await page.goto(base + '/community?tab=nguoi-chay');
    await page.waitForURL(/\/login\?next=%2Fcommunity%3Ftab%3Dnguoi-chay/);
    state.feedExpired = false;
    await page.evaluate(() => localStorage.setItem('rf_token', 'posts-fixture-only'));

    // Máy chủ lỗi khi hỏi hồ sơ: không báo nhầm là chưa bật hồ sơ, có nút Thử lại.
    state.meStatus = 503;
    await page.goto(base + '/community');
    const retry = page.getByRole('alert').filter({ hasText: 'Máy chủ đang khởi động' }).getByRole('button', { name: 'Thử lại' });
    await expect(retry).toBeVisible();
    await expect(page.getByRole('link', { name: 'Bật hồ sơ cộng đồng' })).toHaveCount(0);
    state.meStatus = 200;
    await retry.click();
    await expect(page.getByLabel('Viết bài cho cộng đồng')).toBeVisible();

    // Chưa đủ 16 tuổi: giải thích về tuổi, không mời bật hồ sơ.
    state.profile = null; state.eligible = false;
    await page.goto(base + '/community');
    await expect(page.locator('.post-invite')).toContainText('đủ 16 tuổi');
    await expect(page.getByRole('link', { name: 'Bật hồ sơ cộng đồng' })).toHaveCount(0);
    state.eligible = true;

    // Chưa bật hồ sơ: không có ô viết bài, có lời mời bật hồ sơ.
    state.profile = null;
    await page.goto(base + '/community');
    await expect(page.getByLabel('Viết bài cho cộng đồng')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Bật hồ sơ cộng đồng' })).toHaveAttribute('href', '/account#community');
    await expect(page.locator('.post-invite')).not.toContainText('báo cáo');

    // 390px: không cuộn ngang.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + '/community');
    await expect(page.getByRole('feed').getByRole('article').first()).toBeVisible();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), '/community cuộn ngang ở 390px');
    await page.setViewportSize({ width: 1280, height: 900 });

    // Super Admin: /admin có đường tới hai trang kiểm duyệt; /admin/posts ẩn bài, khóa có xác nhận, bỏ khóa.
    state.role = 'SUPER_ADMIN';
    const report = (id, text) => ({
      id, reason: 'SCAM', note: 'Đòi chuyển khoản trước', status: 'OPEN', createdAt: new Date().toISOString(), handledAt: null,
      post: { id: '9', text, postedAt: new Date().toISOString(), hidden: false, deleted: false },
      reporter: { ...ME, handle: ME.handle }, reported: { ...LAN, locked: false },
    });
    state.adminReports = [report('r-hide', 'Bán vé giá rẻ, chuyển khoản trước'), report('r-lock', 'Nhắn riêng mình bán vé')];
    await page.goto(base + '/admin');
    await expect(page.getByRole('link', { name: 'Báo cáo bài đăng' })).toHaveAttribute('href', '/admin/posts');
    await expect(page.getByRole('link', { name: 'Báo cáo tin nhắn' })).toHaveAttribute('href', '/admin/messages');
    await page.goto(base + '/admin/posts');
    const hideItem = page.getByRole('listitem').filter({ hasText: 'Bán vé giá rẻ' });
    await hideItem.getByRole('button', { name: 'Ẩn bài' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Đã ẩn bài' })).toBeVisible();
    const lockItem = page.getByRole('listitem').filter({ hasText: 'Nhắn riêng mình bán vé' });
    await lockItem.getByRole('button', { name: 'Khóa người đăng' }).click();
    await lockItem.getByRole('button', { name: 'Xác nhận khóa' }).click();
    // Báo cáo đã được admin khác xử lý: báo lỗi và tải lại hàng chờ, báo cáo cũ không còn nút bấm.
    state.adminReports.push(report('r-taken', 'Bài admin khác đã xử lý'));
    state.adminConflict = 'r-taken';
    await page.getByRole('tab', { name: 'Đã bỏ qua' }).click();
    await page.getByRole('tab', { name: 'Đang chờ' }).click();
    await page.getByRole('listitem').filter({ hasText: 'Bài admin khác đã xử lý' }).getByRole('button', { name: 'Bỏ qua' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'đã được xử lý' })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Bài admin khác đã xử lý' })).toHaveCount(0);
    await page.getByRole('tab', { name: 'Đã khóa' }).click();
    await page.getByRole('listitem').filter({ hasText: 'Nhắn riêng mình bán vé' }).getByRole('button', { name: 'Bỏ khóa' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Đã bỏ khóa' })).toBeVisible();
    state.role = 'RUNNER';
    await page.goto(base + '/admin/posts');
    await expect(page.getByRole('alert').filter({ hasText: 'chỉ dành cho Super Admin' })).toBeVisible();

    assert.deepEqual(errors, []);
    console.log('PASS: khách chuyển tới /login; bảng tin mặc định, 20 bài rồi "Xem thêm bài"; HTML trong bài chỉ là chữ; viết bài có đếm ký tự, bài mới lên đầu; lỗi hết lượt giữ chữ đang viết; thích và bỏ thích; báo cáo cần chọn lý do; bài của mình không có nút Báo cáo, xóa có xác nhận; tab Người chạy giữ trên URL; hồ sơ có mục Bài viết; chưa bật hồ sơ thì có lời mời; 390px không cuộn ngang; /admin có link hai trang kiểm duyệt; /admin/posts ẩn bài, khóa có xác nhận, bỏ khóa; người thường bị chặn (API giả).');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
