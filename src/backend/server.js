require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const mongoose = require("mongoose");
const authRoutes = require("./routes/authRoutes");
const eventRoutes = require("./routes/eventRoutes");
const bookingRoutes = require("./routes/bookingRoutes");
const registrationRoutes = require("./routes/registrationRoutes");
const walletRoutes = require("./routes/walletRoutes");
const staffRoutes = require("./routes/staffRoutes");
const adminRoutes = require("./routes/adminRoutes");
const marketplaceRoutes = require("./routes/marketplaceRoutes");
const organizationRoutes = require("./routes/organizationRoutes");
const { readHttpConfig, corsOptions, validateStartup } = require('./config/deployment');

const app = express();
const PORT = Number(process.env.PORT) || 5000;
const MONGODB_URI = process.env.MONGODB_URI;
const httpConfig = readHttpConfig();

app.set('trust proxy', httpConfig.trustProxy);
app.disable('x-powered-by');
app.use(helmet());
app.use(cors(corsOptions(httpConfig)));
// HMAC verification must see the original bytes, before express.json consumes the stream.
app.use('/api/payments/webhooks/sepay', require('./controllers/sepayController').webhookRouter);
// Nhập kết quả hàng loạt (P25) gửi tới 2.000 dòng, khoảng 150 KB, vượt giới hạn 100 KB mặc định. Chỉ nới cho đúng
// đường này; body đã đọc ở đây thì express.json() bên dưới bỏ qua. Mọi API khác giữ 100 KB.
app.use(/^\/api\/admin\/events\/[^/]+\/results\/bulk$/, express.json({ limit: '512kb' }));
app.use(require('./middlewares/contentImageBody').usualJson);
app.use(express.urlencoded({ extended: true }));
const rateLimit = require('./middlewares/rateLimit');
app.use('/api/auth', rateLimit(30));
// Các trạm chung IP vẫn có trần bảo vệ; API ngày đua đếm chặt hơn theo tài khoản sau xác thực.
// Đường đăng nhập và bộ chặn nhập sai PIN giữ giới hạn riêng như cũ.
app.use('/api/staff', rateLimit(3000));
app.use('/api/registrations/lookup', rateLimit(30));
app.use('/api/wallet/topup', rateLimit(Number(process.env.WALLET_TOPUP_RATE_LIMIT) || 10));

app.use("/api/auth", authRoutes);
app.use("/api/events", eventRoutes);
app.use("/api/bookings", bookingRoutes);
app.use("/api/registrations", registrationRoutes);
app.use("/api/wallet", walletRoutes);
app.use("/api/staff", staffRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/marketplace", marketplaceRoutes);
app.use("/api/organizations", organizationRoutes);
app.use("/api/notifications", require("./routes/notificationRoutes"));
app.use("/api/support", require("./routes/supportRoutes"));
app.use("/api/community", require("./routes/communityRoutes"));
app.use("/api/chat", require("./routes/chatRoutes"));
app.use("/api/posts", require("./routes/postRoutes"));
app.use("/api/withdrawals", require("./routes/withdrawalRoutes"));
app.get('/api/media/images/:imageId', require('./controllers/imageController').read);
app.get('/api/banks', async (_req, res, next) => {
  try { res.json({ banks: await require('./services/bankService').listBanks() }); } catch (error) { next(error); }
});

app.get("/health", (_req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.set('Cache-Control', 'no-store').status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'unavailable' });
});

app.use((req, res) => {
  res
    .status(404)
    .json({ message: `Route not found: ${req.method} ${req.originalUrl}` });
});

app.use(require('./middlewares/errorHandler').errorHandler);

async function startServer() {
  validateStartup();
  await mongoose.connect(MONGODB_URI, { maxPoolSize: 10, serverSelectionTimeoutMS: 15000 });
  const topology = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!topology.setName && topology.msg !== 'isdbgrid') throw new Error('MongoDB replica set or sharded cluster is required for transactions.');
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  // P27: index unique cũ của báo cáo bài chặn báo cáo bình luận; gỡ một lần, các lần khởi động sau không làm gì.
  await require('./models/PostReport').dropLegacyIndexes();
  // P23: bộ đếm BIB đổi khóa từ cự ly sang tiền tố mã; gỡ index cũ nếu DB còn.
  await require('./models/BibCounter').dropLegacyIndexes();
  const { runPaymentMaintenance } = require('./services/paymentMaintenance');
  let cleaning = false;
  const clean = async () => {
    if (cleaning) return;
    cleaning = true;
    try { await runPaymentMaintenance(); } finally { cleaning = false; }
  };
  await clean();
  const expiryTimer = setInterval(clean, 30000);
  expiryTimer.unref();
  let cleaningImages = false;
  const imageTimer = setInterval(async () => {
    if (cleaningImages) return;
    cleaningImages = true;
    try { await require('./services/contentImages').cleanupImages(); }
    catch (error) { console.error('Image maintenance failed:', error.message); }
    finally { cleaningImages = false; }
  }, 60_000);
  imageTimer.unref();

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running on port ${PORT}`);
  });
  // Tin nhắn tức thì (P14): Socket.IO dùng chung cổng với API. Render gửi SIGTERM khi deploy: đóng socket trước để
  // client biết ngay và quay về polling, chờ tối đa 5 giây rồi thoát.
  const realtime = require('./realtime').attachRealtime(server);
  process.once('SIGTERM', () => {
    const exit = () => process.exit(0);
    setTimeout(exit, 5000).unref();
    realtime.close().then(exit, exit);
  });
  return server;
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error("Unable to start server:", error.message);
    process.exit(1);
  });
}

module.exports = { app, startServer };
