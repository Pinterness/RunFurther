const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const sharp = require('sharp');

process.env.JWT_SECRET = 'isolated-shared-chat-media-test-secret';

const { app } = require('../../src/backend/server');
const Conversation = require('../../src/backend/models/Conversation');
const { pairKeyOf } = Conversation;
const Post = require('../../src/backend/models/Post');
const Block = require('../../src/backend/models/Block');
const ContentImage = require('../../src/backend/models/ContentImage');
const { cleanupImages } = require('../../src/backend/services/contentImages');
const { createBackendHarness } = require('../helpers/backendHarness');
const { createChatFixtures } = require('../helpers/chatFixtures');

const harness = createBackendHarness({ app, dbName: 'runfurther_shared_chat_media' });
const { request } = harness;
const { member } = createChatFixtures(harness);
before(harness.start);
after(harness.stop);

async function gear(seller, imageData) {
  return request('/marketplace', { method: 'POST', as: seller, body: {
    listingType: 'GEAR', title: 'Đai chạy bộ', price: 100000, imageData,
  } });
}

const open = (as, target) => request('/chat/target?' + new URLSearchParams(target), { as });
const invite = (as, target) => request('/chat/invites', { method: 'POST', as, body: {
  ...target, text: 'Chào bạn', clientMessageId: randomUUID(),
} });

async function allowMarketplace(...users) {
  for (const as of users) {
    const result = await request('/chat/me/consent', { method: 'PUT', as, body: { consentVersion: 'chat-v2' } });
    assert.equal(result.status, 200);
    assert.equal(result.body.marketplaceConsent, true);
  }
}

test('Community and Marketplace reuse the same conversation in both directions', async () => {
  for (const firstSource of ['community', 'marketplace']) {
    const buyer = await member(), seller = await member();
    if (firstSource === 'marketplace') await allowMarketplace(buyer, seller);
    const listed = await gear(seller);
    assert.equal(listed.status, 201, JSON.stringify(listed.body));
    const product = { listingId: listed.body.listing._id };
    const community = { handle: seller.handle };
    const given = firstSource === 'community' ? community : product;
    const later = firstSource === 'community' ? product : community;
    assert.deepEqual((await open(buyer, given)).body, { conversationId: null });
    const initial = await invite(buyer, given);
    assert.equal(initial.status, 201, JSON.stringify(initial.body));
    const id = initial.body.conversation.id;
    assert.deepEqual((await open(buyer, later)).body, { conversationId: id });
    const repeated = await invite(buyer, later);
    assert.equal(repeated.status, 409);
    assert.equal(repeated.body.conversationId, id);
    assert.equal(await Conversation.countDocuments({ pairKey: pairKeyOf(buyer.id, seller.id) }), 1);

    await Block.create({ blockerId: seller.id, blockedId: buyer.id });
    assert.equal((await open(buyer, product)).status, 404);
    assert.equal((await invite(buyer, product)).status, 404);
  }
});

test('Marketplace chat works for a seller without a public community profile', async () => {
  const buyer = await member(), seller = await member({ profile: false });
  const { body } = await gear(seller);
  const blockedByConsent = await open(buyer, { listingId: body.listing._id });
  assert.equal(blockedByConsent.status, 403);
  assert.equal(blockedByConsent.body.code, 'CHAT_CONSENT_REQUIRED');
  await allowMarketplace(buyer, seller);
  const product = { listingId: body.listing._id };
  assert.equal((await open(seller, product)).status, 404, 'no chat with oneself');
  assert.equal((await invite(buyer, product)).status, 201);
  await request('/marketplace/' + product.listingId, { method: 'DELETE', as: seller });
  assert.equal((await open(buyer, product)).status, 404, 'no entry from a cancelled listing');
});

test('notification receipts and unread chat are independent and point to the exact thread', async () => {
  const sender = await member(), receiver = await member(), outsider = await member();
  const first = await invite(sender, { handle: receiver.handle });
  assert.equal(first.status, 201);
  const id = first.body.conversation.id;
  const notices = async as => (await request('/notifications', { as })).body.notifications.filter(item => item.key.startsWith('chat:'));
  assert.deepEqual(await notices(outsider), []);
  assert.deepEqual(await notices(sender), []);
  const [pending] = await notices(receiver);
  assert.equal(pending.title, 'Lời mời nhắn tin');
  assert.equal(pending.href, '/messages?c=' + id);
  assert.equal(pending.read, false);
  assert.ok(!JSON.stringify(pending).includes(first.body.message.text));
  const mark = await request('/notifications/read', { as: receiver, method: 'POST', body: { keys: [pending.key] } });
  assert.equal(mark.status, 200);
  assert.equal((await notices(receiver))[0].read, true);
  assert.equal((await request('/chat/unread', { as: receiver })).body.count, 1);

  assert.equal((await request('/chat/conversations/' + id + '/accept', { as: receiver, method: 'POST' })).status, 200);
  await request('/chat/conversations/' + id + '/read', { as: receiver, method: 'POST', body: { upToSeq: 1 } });
  assert.deepEqual(await notices(receiver), []);
  const next = await request('/chat/conversations/' + id + '/messages', { as: sender, method: 'POST',
    body: { text: 'Tin tiếp theo', clientMessageId: randomUUID() },
  });
  assert.equal(next.status, 201);
  const [message] = await notices(receiver);
  assert.equal(message.title, 'Tin nhắn mới');
  assert.equal(message.href, pending.href);
  assert.notEqual(message.key, pending.key);
  assert.equal(message.read, false);
});

test('images are normalized, kept private for posts, and queued for deletion when removed', async t => {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  Object.assign(process.env, {
    CLOUDINARY_CLOUD_NAME: 'fixture-media', CLOUDINARY_API_KEY: 'fake-image-key', CLOUDINARY_API_SECRET: 'fake-image-secret',
  });
  t.after(() => {
    for (const [name, value] of Object.entries({ CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET })) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  const native = global.fetch;
  const destroyed = [];
  t.mock.method(global, 'fetch', async (input, init) => {
    const url = new URL(input);
    if (url.hostname !== 'api.cloudinary.com') return native(input, init);
    if (url.pathname.endsWith('/destroy')) {
      destroyed.push(init.body.get('public_id'));
      return Response.json({ result: 'ok' });
    }
    assert.ok(url.pathname.endsWith('/upload'));
    const normalized = await sharp(Buffer.from(await init.body.get('file').arrayBuffer())).metadata();
    assert.equal(normalized.format, 'webp');
    assert.equal(normalized.width, 1440);
    return Response.json({
      public_id: init.body.get('public_id'), type: init.body.get('type'), format: 'webp', version: 100,
    });
  });
  const owner = await member();
  const data = (await sharp({ create: { width: 1600, height: 10, channels: 3, background: 'red' } }).png().toBuffer()).toString('base64');
  const bad = await request('/posts', { method: 'POST', as: owner, body: { text: 'bad', imageData: Buffer.from('<svg/>').toString('base64') } });
  assert.equal(bad.status, 400);
  const posted = await request('/posts', { method: 'POST', as: owner, body: { text: 'Ảnh chạy bộ', imageData: data } });
  assert.equal(posted.status, 201, JSON.stringify(posted.body));
  const postId = posted.body.post.id;
  const url = new URL(posted.body.post.imageUrl);
  assert.equal(url.pathname, '/v1_1/fixture-media/image/download');
  assert.equal(url.searchParams.get('type'), 'authenticated');
  assert.ok(Number(url.searchParams.get('expires_at')) > Math.floor(Date.now() / 1000));
  const storedId = (await Post.findById(postId)).image.publicId;
  assert.equal((await ContentImage.findOne({ publicId: storedId })).cleanupAt, null);
  assert.equal((await request('/posts')).status, 401);
  assert.equal((await request('/posts/' + postId, { method: 'DELETE', as: owner })).status, 204);
  assert.ok((await ContentImage.findOne({ publicId: storedId })).cleanupAt);

  const listing = await gear(owner, data);
  assert.equal(listing.status, 201, JSON.stringify(listing.body));
  assert.match(listing.body.listing.imageUrl, /^https:\/\/res\.cloudinary\.com\/fixture-media\/image\/upload\//);
  assert.equal(listing.body.listing.image, undefined, 'public API omits stored metadata');
  assert.match((await request('/marketplace?listingType=GEAR')).body.listings[0].imageUrl, /\.webp$/);
  assert.equal((await request('/marketplace/' + listing.body.listing._id, { method: 'DELETE', as: owner })).status, 200);
  await cleanupImages();
  assert.equal(destroyed.length, 2);
  assert.ok(destroyed.includes(storedId));
  assert.equal(await ContentImage.countDocuments(), 0);
});
