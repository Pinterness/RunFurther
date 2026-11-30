// Kiểm giao diện bình luận, theo dõi, tab "Đang theo dõi" và diễn đàn theo giải (P27) trên web đang chạy
// (npm run dev:web). Mọi request từ trình duyệt là dữ liệu giả qua page.route. Riêng trang giải được dựng ở server nên cần
// API thật ở máy (npm run dev:api) để lấy một giải; không có API thì bỏ qua phần diễn đàn và báo rõ.
// Chạy: node scripts/checkCommunityFollowUI.js
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const base = process.env.WEB_TEST_URL || 'http://localhost:3000';
const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';

const ME = { handle: 'nguoi-chay-thu', displayName: 'Người Chạy Thử', avatarTheme: 'forest' };
const LAN = { handle: 'lan-chay-sang', displayName: 'Lan Chạy Sáng', avatarTheme: 'ocean' };
let seq = 0;
const id = () => String(++seq).padStart(24, '0');
const makePost = (who, text, extra = {}) => ({ id: id(), text, createdAt: new Date(Date.now() - seq * 60000).toISOString(), likeCount: 0, commentCount: 0, likedByMe: false, mine: who === ME, author: who, ...extra });
const makeComment = (who, text) => ({ id: id(), text, createdAt: new Date().toISOString(), mine: who === ME, author: who });

(async () => {
  const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    const lanPost = makePost(LAN, 'Ai chạy dài chủ nhật ở hồ Tây?', { commentCount: 1 });
    const state = {
      posts: [lanPost, makePost(ME, 'Bài của chính mình')],
      comments: { [lanPost.id]: [makeComment(LAN, 'Mình xuất phát 5 giờ')] },
      following: false, followers: 3,
      followingPosts: [],
      forum: [], forumPosted: null,
      commentReports: [],
      slowComment: 0, followProfileMissing: false, deletes: 0, slowDelete: 0, followStateFail: 0, bareUnfollow: false,
    };

    await page.route('**/api/**', async route => {
      const request = route.request(), url = new URL(request.url()), path = url.pathname.replace(/^\/api/, ''), method = request.method();
      const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
      if (method === 'OPTIONS') return reply({});
      if (path === '/auth/me') return reply({ user: { _id: 'u1', fullName: ME.displayName, email: 'me@test.local', systemRole: 'RUNNER' }, profile: {} });
      if (path === '/community/me') return reply({ profile: { handle: ME.handle }, eligible: true, consentText: { version: 'profile-v1', text: 'x' }, results: null });
      if (path === '/chat/me') return reply({ eligible: true, consent: false });
      if (path === '/notifications') return reply({ notifications: [] });
      if (path === `/community/profiles/${LAN.handle}`) return reply({ ...LAN, bio: '', memberSince: '2026-01', canMessage: false });
      if (path === `/community/profiles/${ME.handle}`) return reply({ ...ME, bio: '', memberSince: '2026-01', canMessage: false });
      if (path === '/posts' && method === 'GET') {
        if (url.searchParams.get('feed') === 'following') return reply({ posts: state.followingPosts, nextCursor: null });
        if (url.searchParams.get('eventId')) return reply({ posts: state.forum, nextCursor: null });
        return reply({ posts: state.posts, nextCursor: null });
      }
      if (path === '/posts' && method === 'POST') {
        const body = request.postDataJSON();
        const created = makePost(ME, body.text);
        if (body.eventId) { state.forumPosted = body; state.forum.unshift({ ...created, registered: false }); }
        return reply({ post: created }, 201);
      }
      if (/^\/posts\/by\//.test(path)) return reply({ posts: state.posts.filter(p => p.author.handle === decodeURIComponent(path.split('/').pop())), nextCursor: null });
      const like = /^\/posts\/([0-9]+)\/like$/.exec(path);
      if (like) {
        const found = state.posts.find(p => p.id === like[1]);
        const liked = method === 'PUT';
        if (liked !== found.likedByMe) { found.likedByMe = liked; found.likeCount += liked ? 1 : -1; }
        return reply({ liked, likeCount: found.likeCount });
      }
      const follows = /^\/posts\/follows\/([^/]+)$/.exec(path);
      if (follows && method === 'PUT' && state.followProfileMissing) {
        return reply({ message: 'Bạn cần bật hồ sơ cộng đồng trong tab Cộng đồng trước khi đăng bài.', code: 'POST_PROFILE_REQUIRED' }, 403);
      }
      if (follows && method === 'GET' && state.followStateFail) { state.followStateFail -= 1; return reply({ message: 'Lỗi máy chủ.' }, 500); }
      if (follows && method === 'DELETE' && state.bareUnfollow) { state.following = false; state.followers -= 1; return reply({ following: false }); }
      if (follows) {
        if (method === 'PUT' && !state.following) { state.following = true; state.followers += 1; }
        if (method === 'DELETE' && state.following) { state.following = false; state.followers -= 1; }
        return reply({ following: state.following, followers: state.followers, followingCount: 2 });
      }
      const comments = /^\/posts\/([0-9]+)\/comments$/.exec(path);
      if (comments && method === 'GET') return reply({ comments: state.comments[comments[1]] ?? [], nextCursor: null });
      if (comments && method === 'POST') {
        if (state.slowComment) { const ms = state.slowComment; state.slowComment = 0; await new Promise(resolve => setTimeout(resolve, ms)); }
        const created = makeComment(ME, request.postDataJSON().text.trim());
        (state.comments[comments[1]] ||= []).push(created);
        return reply({ comment: created }, 201);
      }
      const oneComment = /^\/posts\/([0-9]+)\/comments\/([0-9]+)$/.exec(path);
      if (oneComment && method === 'DELETE') { state.deletes += 1; if (state.slowDelete) await new Promise(resolve => setTimeout(resolve, state.slowDelete)); state.comments[oneComment[1]] = state.comments[oneComment[1]].filter(c => c.id !== oneComment[2]); return route.fulfill({ status: 204 }); }
      const commentReport = /^\/posts\/([0-9]+)\/comments\/([0-9]+)\/report$/.exec(path);
      if (commentReport) { state.commentReports.push({ commentId: commentReport[2], ...request.postDataJSON() }); return reply({ report: { id: 'r1', status: 'OPEN', reason: 'SPAM' } }, 201); }
      return reply({ message: 'Không có dữ liệu giả cho ' + path }, 404);
    });

    await page.goto(base + '/login');
    await page.evaluate(() => localStorage.setItem('rf_token', 'follow-fixture-only'));

    // Bình luận: mở danh sách, viết bình luận, xóa bình luận của mình, báo cáo bình luận của người khác.
    await page.goto(base + '/community');
    const card = page.getByRole('feed').getByRole('article').filter({ hasText: 'Ai chạy dài chủ nhật' });
    const toggle = card.getByRole('button', { name: /Bình luận \(1\)/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(card.getByText('Mình xuất phát 5 giờ')).toBeVisible();
    const box = card.getByLabel('Viết bình luận');
    await box.fill('Cho mình đi cùng với');
    await card.getByRole('button', { name: 'Gửi bình luận' }).click();
    await expect(card.getByText('Cho mình đi cùng với')).toBeVisible();
    await expect(box).toHaveValue('');
    await expect(box).toBeFocused();
    await expect(card.getByText('0/300')).toBeVisible();
    await expect(card.getByRole('button', { name: /Bình luận \(2\)/ })).toBeVisible();
    const myComment = card.getByRole('listitem').filter({ hasText: 'Cho mình đi cùng với' });
    await myComment.getByRole('button', { name: 'Xóa bình luận' }).click();
    await myComment.getByRole('button', { name: 'Giữ lại' }).click();
    await expect(myComment.getByRole('button', { name: 'Xóa bình luận' })).toBeFocused();
    state.slowDelete = 800;
    const before = state.deletes;
    await myComment.getByRole('button', { name: 'Xóa bình luận' }).click();
    await myComment.getByRole('button', { name: 'Xác nhận xóa' }).dblclick();
    await expect(card.getByText('Cho mình đi cùng với')).toHaveCount(0);
    assert.equal(state.deletes - before, 1, 'bấm đúp chỉ được gửi một lệnh xóa');
    state.slowDelete = 0;
    const lanComment = card.getByRole('listitem').filter({ hasText: 'Mình xuất phát 5 giờ' });
    await expect(lanComment.getByRole('button', { name: 'Xóa bình luận' })).toHaveCount(0);
    await lanComment.getByRole('button', { name: 'Báo cáo bình luận' }).click();
    await lanComment.getByLabel('Tin rác, quảng cáo').check();
    await lanComment.getByRole('button', { name: 'Gửi báo cáo' }).click();
    await expect(lanComment.getByRole('status')).toContainText('Đã gửi báo cáo');
    assert.equal(state.commentReports.at(-1).reason, 'SPAM');

    // Gửi bình luận chậm mà bấm Thích trong lúc chờ: bình luận về sau không được ghi đè lượt thích vừa bấm.
    state.slowComment = 2000;
    await card.getByLabel('Viết bình luận').fill('Bình luận gửi chậm');
    await card.getByRole('button', { name: 'Gửi bình luận' }).click();
    const likeButton = card.getByRole('button', { name: /Thích/ });
    await likeButton.click();
    await expect(likeButton).toHaveAttribute('aria-pressed', 'true');
    await expect(card.getByText('Bình luận gửi chậm')).toBeVisible();
    await expect(likeButton).toHaveAttribute('aria-pressed', 'true');
    await expect(card.getByRole('button', { name: /Bình luận \(2\)/ })).toBeVisible();

    // Tab "Đang theo dõi": chưa theo dõi ai thì có câu hướng dẫn; tab giữ trên đường dẫn.
    await page.getByRole('tab', { name: 'Đang theo dõi' }).click();
    await expect(page).toHaveURL(/\?tab=dang-theo-doi/);
    await expect(page.getByText('Bạn chưa theo dõi ai', { exact: false })).toBeVisible();
    state.followingPosts = [makePost(LAN, 'Bài của người mình theo dõi')];
    await page.goto(base + '/community?tab=dang-theo-doi');
    await expect(page.getByRole('tab', { name: 'Đang theo dõi' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('feed').getByText('Bài của người mình theo dõi')).toBeVisible();

    // Theo dõi trên trang hồ sơ: nút đổi trạng thái và số người theo dõi; hồ sơ của chính mình không có nút.
    await page.goto(base + '/community/' + LAN.handle);
    const followButton = page.getByRole('button', { name: 'Theo dõi', exact: true });
    await expect(page.getByText('3 người theo dõi')).toBeVisible();
    await followButton.click();
    const following = page.getByRole('button', { name: 'Đang theo dõi', exact: true });
    await expect(following).toBeVisible();
    assert.equal(await following.getAttribute('aria-pressed'), null, 'nhãn đã đổi theo trạng thái thì không dùng aria-pressed');
    await expect(page.getByText('4 người theo dõi')).toBeVisible();
    // Server không trả số đếm khi bỏ theo dõi (hồ sơ không còn xem được): giao diện tự trừ, không hiện "undefined".
    state.bareUnfollow = true;
    await following.click();
    await expect(page.getByRole('button', { name: 'Theo dõi', exact: true })).toBeVisible();
    await expect(page.getByText('3 người theo dõi')).toBeVisible();
    await expect(page.getByText('undefined')).toHaveCount(0);
    state.bareUnfollow = false;
    // Tải trạng thái theo dõi lỗi: có nút Thử lại.
    // Hai lần: chế độ dev chạy effect hai lần, nên phải lỗi cả hai lượt gọi đầu.
    state.followStateFail = 2;
    await page.goto(base + '/community/' + LAN.handle);
    await page.getByRole('alert').filter({ hasText: 'Lỗi máy chủ' }).getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByRole('button', { name: 'Theo dõi', exact: true })).toBeVisible();
    // Chưa bật hồ sơ mà bấm Theo dõi: câu nói về theo dõi (không phải đăng bài) kèm link bật hồ sơ.
    state.followProfileMissing = true;
    await page.goto(base + '/community/' + LAN.handle);
    await page.getByRole('button', { name: 'Theo dõi', exact: true }).click();
    const followError = page.getByRole('alert').filter({ hasText: 'theo dõi' });
    await expect(followError).toContainText('bật hồ sơ cộng đồng để theo dõi');
    await expect(followError.getByRole('link', { name: 'Bật hồ sơ cộng đồng' })).toHaveAttribute('href', '/account#community');
    state.followProfileMissing = false;
    await page.goto(base + '/community/' + ME.handle);
    await expect(page.getByText('người theo dõi', { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: /^(Theo dõi|Đang theo dõi)$/ })).toHaveCount(0);

    // Diễn đàn trên trang giải: cần API thật ở máy để dựng trang giải.
    const events = await fetch(apiBase + '/events?upcoming=true&limit=1').then(r => r.json()).then(d => d.events ?? []).catch(() => null);
    if (!events?.length) {
      console.log('BỎ QUA phần diễn đàn: không gọi được API ở ' + apiBase + ' hoặc không có giải sắp diễn ra (chạy npm run dev:api).');
    } else {
      const event = events[0];
      state.forum = [makePost(LAN, 'Ai ở Huế đi chung xe tới vạch xuất phát?', { registered: true })];
      await page.goto(base + '/events/' + event.slug, { waitUntil: 'networkidle' });
      const forum = page.getByRole('region', { name: 'Thảo luận' });
      await expect(forum.getByText('Ai ở Huế đi chung xe')).toBeVisible();
      await expect(forum.getByText('Đã đăng ký', { exact: true })).toBeVisible();
      await forum.getByLabel('Viết bài thảo luận về giải này').fill('Mình chạy 10K, ai chung nhóm pace 6 không?');
      await forum.getByRole('button', { name: 'Đăng bài' }).click();
      await expect(forum.getByText('Mình chạy 10K, ai chung nhóm pace 6 không?')).toBeVisible();
      assert.equal(state.forumPosted.eventId, String(event._id));
      // Khách chưa đăng nhập: không gọi API diễn đàn, có lời mời đăng nhập.
      const guest = await browser.newPage();
      await guest.goto(base + '/events/' + event.slug, { waitUntil: 'networkidle' });
      await expect(guest.getByRole('region', { name: 'Thảo luận' }).getByRole('link', { name: 'Đăng nhập' })).toBeVisible();
      await guest.close();
    }

    // 390px: không cuộn ngang khi mở bình luận.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + '/community');
    await page.getByRole('feed').getByRole('article').first().getByRole('button', { name: /Bình luận/ }).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), '/community cuộn ngang ở 390px');

    assert.deepEqual(errors, []);
    console.log('PASS: bình luận mở/đóng, viết, xóa của mình, báo cáo của người khác; tab Đang theo dõi giữ trên URL, có câu hướng dẫn khi rỗng; nút Theo dõi đổi trạng thái và số người theo dõi, hồ sơ của mình không có nút; diễn đàn trên trang giải có nhãn Đã đăng ký, đăng bài gửi đúng eventId, khách thấy lời mời đăng nhập; 390px không cuộn ngang (API giả, trang giải từ API ở máy).');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
