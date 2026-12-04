# Đưa RunFurther lên Vercel + Render

> **SePay (18/11/2026):** xem [SEPAY_SETUP.md](SEPAY_SETUP.md). Webhook chỉ bật sau khi cấu hình biến server `SEPAY_CONNECTIONS` trên Render; không thêm khóa vào Vercel. Tạo cấu hình riêng bằng `npm run sepay:env`. Test mode phải dùng backend/database/khóa riêng với Live.

Cấu hình được chuẩn bị ngày 08/10/2026. Frontend Next.js chạy trên Vercel; Express chạy trên Render; dữ liệu giữ tại MongoDB Atlas đang dùng. Chưa tạo dịch vụ hoặc publish website trong các tài khoản cloud của bạn.

## 1. Chọn cách sử dụng gói miễn phí

- **Vercel Hobby** chỉ dành cho cá nhân/phi thương mại. RunFurther thử nghiệm có thể dùng cấu hình này; hoạt động bán vé thương mại cần gói phù hợp, không mặc định được phép chạy Hobby chỉ vì ít người truy cập. [Quy định Hobby](https://vercel.com/docs/plans/hobby).
- **Render Free** ngủ sau 15 phút không có truy cập; lần mở tiếp theo mất khoảng một phút khởi động. Render không khuyến nghị Free cho production. Hạn mức theo workspace gồm 750 giờ Free/tháng và giới hạn tài nguyên/băng thông; có thể bị tạm ngừng khi vượt hạn mức. Không dùng dịch vụ ping liên tục để né cơ chế ngủ. [Giới hạn Free](https://render.com/docs/free).
- Atlas đang dùng là database cloud: dùng **đúng URI và tên database hiện tại** để giữ tài khoản, vé và Cantho Heritage. Không chạy seed khi deploy. Ảnh giải đã lưu MongoDB, không cần persistent disk Render. Atlas Free không có backup tự động tích hợp; cần sao lưu bằng mongodump/mongorestore (mục 9) và theo dõi dung lượng cả ảnh. [Atlas Free](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/).

## 2. Các file môi trường đã chuẩn bị

Hai file riêng tư đã được tạo tại máy đang làm việc, **không đưa vào Git**:

- `.env.render.local`: có MONGODB_URI sao chép từ `.env` hiện tại và JWT_SECRET mới tạo ngẫu nhiên; chưa thay đổi mật khẩu tài khoản hoặc dữ liệu.
- `.env.vercel.local`: chỉ có NEXT_PUBLIC_API_URL, không chứa bí mật.

Thay **YOUR-API / your-api** và **YOUR-WEB / your-web** bằng hostname thực tế do hai dịch vụ cấp. Các hostname mẫu không phải địa chỉ đã triển khai. Khi nhập từng biến vào dashboard, lấy giá trị bên trong dấu ngoặc kép, không dán tên biến/dấu `=` vào ô Value. Khi import nguyên file `.env`, giữ nguyên định dạng file.

Nếu dựng lại trên máy khác chưa có hai file này, sau khi có URL chạy:

```powershell
npm run deploy:env -- --api-url https://TEN-API-THAT.onrender.com --web-url https://TEN-WEB-THAT.vercel.app
```

Script không kết nối/ghi database, không in bí mật; từ chối ghi đè file đã có để tránh vô tình đổi JWT. Khi đổi tên miền, sửa URL trong các file sẵn có và dashboard. JWT mới chỉ dùng trên Render; token local cũ không đăng nhập được trên host mới, nhưng email/mật khẩu tài khoản giữ nguyên.

## 3. Render — backend

Code cấu hình phải có trên nhánh GitHub mà bạn chọn deploy. Trong Render: **New → Web Service → Git Provider → Pinterness/RunFurther**. Chọn repository đã kết nối qua GitHub để có auto-deploy.

Nếu thay đổi mới còn ở máy local, kiểm tra rồi commit/push trước khi import dịch vụ:

```powershell
git status --short
git add .
git diff --cached --stat
git commit -m "Configure Vercel and Render deployment"
git push origin main
```

Danh sách staged không được có `.env`, `.env.render.local` hay `.env.vercel.local`; các file này đã được `.gitignore` loại trừ. Mẫu trong `deployment/*.env.example` chỉ chứa placeholder nên có thể commit.

| Setting | Giá trị |
| --- | --- |
| Name | `runfurther-api` hoặc tên còn trống |
| Branch | `main` |
| Root Directory | Để trống — dùng gốc repo, không chọn `src/backend` |
| Language / Runtime | Node |
| Region | Singapore, ưu tiên gần Atlas/người dùng |
| Build Command | `npm ci --omit=dev` |
| Start Command | `npm start` |
| Instance Type | Free cho bản thử nghiệm |
| Health Check Path | `/health` |

Thêm các biến dưới đây hoặc import `.env.render.local`:

```dotenv
NODE_ENV=production
NODE_VERSION=24.x
MONGODB_URI=<giá trị thật trong .env.render.local>
CLIENT_ORIGIN=https://TEN-WEB-THAT.vercel.app
JWT_SECRET=<giá trị đã sinh trong .env.render.local>
JWT_EXPIRES_IN=7d
TRUST_PROXY_HOPS=1
SUPPORT_AI_PROVIDER=guide
WALLET_TOPUP_RATE_LIMIT=10
```

**Bật AI cho trợ lý (việc C10, chỉ người giữ tài khoản Render làm được).** Chỉ làm sau khi bộ chấm 20 câu AI đạt ít nhất 16/20. Đổi và thêm bốn biến:

```dotenv
SUPPORT_AI_PROVIDER=gemini
SUPPORT_AI_MODEL=gemini-3.5-flash-lite
GEMINI_API_KEY=<khóa tạo trong Google AI Studio, project KHÔNG gắn tài khoản thanh toán>
AI_DAILY_LIMIT=<khoảng một nửa số lượt mỗi ngày của model, xem trong AI Studio>
```

Khóa được gửi riêng cho người giữ Render, không dán vào nhóm chat và không commit. Lộ khóa thì xóa khóa trong AI Studio rồi tạo khóa mới. Đặt đủ biến vẫn chưa bật AI: Super Admin còn phải bật công tắc "Trợ lý AI" trong `/admin` → **Tri thức trợ lý**. Lượt ngày của Gemini hồi lúc 0 giờ giờ Thái Bình Dương (14 hoặc 15 giờ chiều giờ Việt Nam); app tự dừng ở `AI_DAILY_LIMIT` và trả lời bằng hướng dẫn.

Không nhập dấu `< >`; chúng chỉ đánh dấu giá trị cần sao chép. Render tự cấp `PORT`, backend đã bind `0.0.0.0:$PORT`. Không chạy `npm run dev`, `next build` hay `npm run seed` trên service backend. [Cấu hình Web Service](https://render.com/docs/web-services), [Node version](https://render.com/docs/node-version).

**Nếu log báo `Missing script: "build"`:** vào chính service Render → **Settings → Build & Deploy**, sửa Build Command thành **chỉ** `npm ci --omit=dev`, Start Command thành `npm start`; bỏ `npm run build` khỏi cả Build và Pre-Deploy Command. Root Directory để trống. Lưu rồi chọn **Manual Deploy → Clear build cache & deploy**. Biến môi trường không sửa được lỗi lệnh build. Thêm `render.yaml` vào repo không tự thay settings của service được tạo thủ công; file này được áp dụng qua Blueprint. [Các lệnh triển khai và clear cache](https://render.com/docs/deploys).

Log `npm fund` chỉ mang tính thông tin; dòng cảnh báo vulnerabilities cần xử lý riêng nhưng không phải nguyên nhân của lỗi thiếu script. Lockfile đã cập nhật Next 16.4.3, express 4.22.3, body-parser 1.20.9, qs 6.17.1, sharp 0.35.5, proxy-addr 2.0.8, source-map-js 1.2.2 và brace-expansion 5.0.12. Ngày 31/10/2026, cả `npm audit --omit=dev` lẫn `npm audit` toàn bộ đều báo 0 cảnh báo. Dùng lockfile đã commit với `npm ci`. Khi cần vá lỗ hổng mới, chạy `npm audit fix` không kèm `--force`, vì `--force` cho phép đổi gói sang bản major khác, kể cả hạ về bản cũ, và có thể làm hỏng code.

Nếu chưa có URL Vercel, giữ hostname dự kiến trong CLIENT_ORIGIN để backend khởi động, rồi **bắt buộc thay đúng URL sau bước 4**. `/health` và các request từ server không có Origin vẫn hoạt động; trình duyệt chưa được phép gọi API từ hostname khác.

Trong Render service chọn **Connect → Outbound**, sao chép **tất cả dải IP** được liệt kê. Trong Atlas → **Network Access / IP Access List**, thêm các dải này. Giữ IP máy của bạn nếu còn quản trị local. Không cần thêm IP Vercel vào Atlas vì frontend chỉ gọi Render. [Outbound IP của Render](https://render.com/docs/outbound-ip-addresses).

Atlas Database Access phải có database user dùng trong URI và quyền trên database ứng dụng (ví dụ readWrite, gồm tạo index); không nhầm với tài khoản đăng nhập website hoặc tài khoản đăng nhập Atlas. Giữ nguyên URI hiện tại nếu đang hoạt động; không tự thay phần tên database bằng `test`.

Deploy và mở `https://TEN-API-THAT.onrender.com/health`: cần HTTP 200 và `{"status":"ok"}`. Kiểm tra tiếp `/api/events?upcoming=true`; phải thấy Cantho Heritage. Nếu lần đầu build không kết nối Atlas do chưa thêm IP, thêm IP rồi Manual Deploy lại.

Có thể dùng **New → Blueprint** với `render.yaml` thay cho nhập tay. Blueprint hỏi MONGODB_URI, CLIENT_ORIGIN và tự sinh JWT_SECRET bằng `generateValue`; không ghi đè JWT đã dùng sau khi người dùng bắt đầu đăng nhập. [Blueprint secrets](https://render.com/docs/blueprint-spec#generating-random-secrets).

## 4. Vercel — frontend

Trong Vercel: **Add New → Project → Import Git Repository → Pinterness/RunFurther**.

| Setting | Giá trị |
| --- | --- |
| Framework Preset | Next.js (không chọn Express) |
| Root Directory | Gốc repository |
| Node.js Version | 24.x |
| Install Command | `npm ci --include=dev` |
| Build Command | `npm run build:web` |
| Output Directory | `.next` / mặc định Next.js |

`vercel.json` đã khai báo các lệnh. Không đặt Start Command là `npm start` trên Vercel: script đó phục vụ backend Render. [Project configuration](https://vercel.com/docs/project-configuration), [Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions).

**Nếu log báo `EUSAGE`, `Missing: @emnapi/runtime` hoặc `@emnapi/core from lock file`:** đây là lỗi lockfile thiếu dependency, xảy ra trước bước build nên không liên quan NEXT_PUBLIC_API_URL. Đã tái hiện bằng npm 11.21.0, dù npm 11.6.2 trên máy local cài thành công. Lockfile sửa bằng npm 11.21.0 ghi đủ runtime của sharp và các dependency được bundle trong Tailwind oxide. Giữ `npm ci --include=dev`, chọn deployment chứa commit sửa lockfile mới nhất trên `main`; redeploy một deployment cũ không lấy bản sửa mới. Không dùng `--force` hoặc bỏ kiểm tra lockfile để né lỗi. [Cơ chế npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci/).

Trong **Settings → Environment Variables**, chọn **Production**:

```dotenv
NEXT_PUBLIC_API_URL=https://TEN-API-THAT.onrender.com/api
```

Đây là biến duy nhất frontend cần. **Không đưa MONGODB_URI, JWT_SECRET, GEMINI_API_KEY lên Vercel/NEXT_PUBLIC.** NODE_ENV do Vercel/Next quản lý. API URL cần HTTPS và `/api`; code chuẩn hóa dấu `/` cuối, tự thêm `/api` nếu chỉ nhập origin. Build trên Vercel từ chối thiếu biến hoặc trỏ localhost.

Deploy xong sao chép **Production Domain** chính xác (không đoán theo project name), cập nhật CLIENT_ORIGIN trên Render. Ví dụ nếu URL thật là `https://runfurther-abc.vercel.app`, đây chính là giá trị CLIENT_ORIGIN, không có `/api` hay đường dẫn trang.

Domain đã đối chiếu cho lần triển khai này: frontend **`https://run-further.vercel.app`** (có dấu gạch ngang), API **`https://runfurther.onrender.com/api`** (không có dấu gạch ngang). Trên Render đặt `CLIENT_ORIGIN=https://run-further.vercel.app` rồi lưu/redeploy; trên Vercel đặt `NEXT_PUBLIC_API_URL=https://runfurther.onrender.com/api`. Sai khác `runfurther.vercel.app` và `run-further.vercel.app` là hai origin riêng: đã xác nhận backend khỏe nhưng trả `403 ORIGIN_NOT_ALLOWED` cho domain thật khi allowlist dùng tên thiếu dấu gạch. Sửa file `.env.render.local` trên máy không tự cập nhật Environment của service Render đang chạy.

Biến NEXT_PUBLIC được gắn vào JavaScript lúc build. Sau mỗi lần đổi NEXT_PUBLIC_API_URL phải **Redeploy Vercel**, không chỉ Save. [Next environment variables](https://nextjs.org/docs/app/guides/environment-variables).

Preview deployment có hostname khác production: mặc định không cho phép truy cập database thật qua CORS. Khi thật sự cần, dùng backend/DB thử nghiệm và env Preview riêng. Hoặc thêm đúng hostname được tin cậy vào CLIENT_ORIGIN, phân cách bằng dấu phẩy; không dùng `*` hoặc `*.vercel.app`. Preview dùng production API vẫn có khả năng ghi dữ liệu thật khi có xác thực; CORS không thay thế quyền truy cập.

## 5. Các biến không cần cho bản miễn phí

- `PORT`: Render cấp tự động.
- `SEED_MONGODB_URI`: chỉ phục vụ seed ở database dev rỗng, không thêm trên host.
- `SUPPORT_AI_MODEL`, `GEMINI_API_KEY`, `AI_DAILY_LIMIT`: không cần khi `SUPPORT_AI_PROVIDER=guide`; khi đó chat hỗ trợ chỉ dùng bài tri thức và dữ liệu ứng dụng. Chỉ dùng gói Free của Gemini; không dùng API trả phí và không gắn tài khoản thanh toán vào project của khóa, nên vượt lượt chỉ làm API trả lỗi 429 chứ không phát sinh tiền.
- Thông tin tài khoản ngân hàng nhận vé/nạp ví: cài trong chức năng chủ giải/Super Admin; không dùng ENV thay cho dữ liệu đã cấu hình trong database.

## 6. Kiểm tra trước khi mời người dùng

1. Mở website bằng cửa sổ riêng tư; tab Network gọi API HTTPS của Render, không gọi localhost. Không có CORS/mixed-content.
2. Đăng nhập tài khoản sẵn có, xem hồ sơ, vé và Cantho Heritage. Chuông, đơn tình nguyện viên và ảnh tải từ dữ liệu hiện tại.
3. Kiểm tra tải ảnh bằng tài khoản chủ giải; restart Render rồi ảnh vẫn còn vì lưu Atlas.
4. Kiểm thử mua/đối soát bằng dữ liệu thử nghiệm trong môi trường riêng; không bấm duyệt một giao dịch thật chỉ để kiểm thử. Xác nhận tài khoản nhận tiền và mã chuyển khoản trước khi mở bán.
5. Thay mật khẩu nếu tài khoản vẫn dùng mật khẩu công khai từ seed. Dự án chưa có xác minh email/quên mật khẩu; xác định cách hỗ trợ người dùng bị mất quyền truy cập trước khi mở rộng.
6. Sao lưu dữ liệu, theo dõi log, quota Atlas, usage Render/Vercel. Không bảo đảm dịch vụ miễn phí luôn sẵn sàng lúc check-in hoặc giờ mở bán.

Không có công việc nền chạy khi Render Free đang ngủ. Đơn giữ chỗ vẫn có expiresAt trong database; API kiểm tra hạn khi xử lý và thu hồi các chỗ hết hạn khi khởi động/nhận nghiệp vụ. Tiền vé hiện do chủ giải đối soát thủ công, không tự nhận biết tiền vào ngân hàng; chưa có hoàn tiền tự động.

## 7. Chẩn đoán nhanh

| Triệu chứng | Kiểm tra |
| --- | --- |
| `npm error Missing script: "build"` | Settings → Build & Deploy: Build = `npm ci --omit=dev`, Start = `npm start`, Pre-Deploy trống; không build Next trên service API |
| `npm ci` báo `Missing @emnapi/runtime` / `@emnapi/core from lock file` | Deploy commit có lockfile đã sửa bằng npm 11.21.0; giữ lệnh npm ci, kiểm tra Source commit trong deployment, không sửa ENV để xử lý lỗi dependency |
| Render `MongooseServerSelectionError` / không thấy port | URI, mật khẩu database, IP allowlist; backend chỉ mở cổng sau khi DB/index sẵn sàng |
| `/health` trả 503 | Database đang mất kết nối; xem Render logs/Atlas, không coi deploy là khỏe |
| Trình duyệt báo CORS | CLIENT_ORIGIN phải khớp origin đang mở, kể cả preview/custom domain; không kèm `/api` |
| Frontend vẫn gọi localhost hoặc API cũ | NEXT_PUBLIC_API_URL chưa đặt đúng trước build; sửa Production env rồi Redeploy |
| API trả trang HTML hoặc chờ lâu | Có thể Render đang khởi động; chờ rồi thử lại. Code không tự retry thao tác ghi để tránh đơn/giao dịch lặp |
| Lên host mất tài khoản/không thấy giải | Đang dùng sai database trong URI; không seed lại |
| Một người bị 429 kéo theo nhiều người | Kiểm tra đường proxy và TRUST_PROXY_HOPS; cấu hình hiện tại là một hop tin cậy, không đặt `true` bừa bãi khi đổi hạ tầng |

## 8. Kiểm chứng cấu hình trong repo

`npm test` có các kiểm tra CORS/preflight, phạm vi origin, IP qua proxy, tách bí mật ENV, URL production và phản hồi HTML khi máy chủ khởi động. `npm run build:web` kiểm tra build frontend. Để kiểm tra browser với hostname HTTPS giả lập (không deploy), build với NEXT_PUBLIC_API_URL=`https://runfurther-deployment-check.example/api`, rồi chạy `node scripts/checkDeploymentUI.js`; script tự mở/tắt preview tại port 3101, mọi request API được mock, không ghi DB thật. Sau đó build lại bình thường để dùng production preview local.

## 9. Sao lưu, khôi phục và database dev

Atlas Free không tự sao lưu. Nhóm sao lưu bằng MongoDB Database Tools (`mongodump`, `mongorestore`), miễn phí, không dùng gói sao lưu trả phí của Atlas. Bản dump và database dev là bản sao dữ liệu thật, có dữ liệu cá nhân (CCCD, tiền sử bệnh trong `runnerprofiles`), nên chỉ để trên máy, ngoài repo; không commit, không gửi qua chat.

### 9.1 Chuẩn bị một lần

1. Cài MongoDB Community Server (msi, để mặc định chạy thành dịch vụ `MongoDB`) và MongoDB Database Tools (msi). Thêm `C:\Program Files\MongoDB\Tools\100\bin` vào Path của tài khoản Windows.
2. Bật replica set, vì app dùng transaction và `src/backend/server.js` từ chối khởi động nếu MongoDB không phải replica set. Mở Notepad bằng quyền admin, sửa `C:\Program Files\MongoDB\Server\8.2\bin\mongod.cfg` (đổi `8.2` theo bản đã cài), thay dòng `#replication:` bằng:

   ```yaml
   replication:
     replSetName: rs0
   ```

   Rồi trong cmd mở bằng quyền admin:

   ```bat
   net stop MongoDB
   net start MongoDB
   ```

3. Khởi tạo replica set một lần bằng mongosh. Compass có sẵn mongosh: kết nối `mongodb://127.0.0.1:27017/?directConnection=true`, mở MongoDB shell rồi chạy:

   ```js
   rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: '127.0.0.1:27017' }] })
   ```

   Ghi `127.0.0.1` chứ không dùng tên máy, vì `mongod` chỉ nghe ở `127.0.0.1`. Các database khác trên máy vẫn giữ nguyên và vẫn kết nối được bằng chuỗi cũ.

4. Hai file môi trường, đều bị `.gitignore` loại trừ:

   - `.env`: `MONGODB_URI=mongodb://127.0.0.1:27017/runfurther_dev?replicaSet=rs0`. App và mọi script chạy ở máy dùng database dev.
   - `.env.atlas.local`: một dòng `MONGODB_URI=<chuỗi Atlas>`. Chỉ dùng khi sao lưu hoặc migration.

### 9.2 Sao lưu Atlas

Chạy trong cmd tại thư mục repo, đổi ngày ở cuối lệnh. Lệnh chỉ đọc Atlas:

```bat
for /f "tokens=1,* delims==" %a in ('findstr /b /c:"MONGODB_URI=" .env.atlas.local') do @mongodump --uri="%b" --db=test --out=D:\backup\runfurther\2026-10-31
```

`for /f` lấy phần sau dấu `=` đầu tiên của dòng `MONGODB_URI=` làm `%b`. Dấu `@` để cmd không in lại lệnh, vì lệnh chứa chuỗi kết nối. Trong file `.bat` thì viết `%%a`, `%%b`. Dữ liệu app nằm trong database `test`: chuỗi Atlas không ghi tên database nên driver dùng tên mặc định. Log in dòng `done dumping test.<collection> (N documents)` cho từng collection; ghi lại tổng số document để so ở bước khôi phục.

Sao lưu trước mỗi lần chạy migration hoặc script ghi trên Atlas.

### 9.3 Khôi phục thử và làm mới database dev

Lệnh ghi vào MongoDB trên máy, không đụng Atlas:

```bat
mongorestore --uri="mongodb://127.0.0.1:27017/?replicaSet=rs0" --nsInclude="test.*" --nsFrom="test.*" --nsTo="runfurther_dev.*" --drop D:\backup\runfurther\2026-10-31
```

Database `test` trong bản dump được khôi phục thành `runfurther_dev`. `--drop` xóa rồi ghi lại những collection có trong bản dump, nên dữ liệu thử trong các collection đó sẽ mất. Collection chỉ có ở database dev vẫn còn; muốn bản dev giống hệt Atlas thì xóa database `runfurther_dev` trong Compass trước khi khôi phục. Kết quả đúng là `N document(s) restored successfully. 0 document(s) failed to restore.`, với N bằng tổng số document lúc sao lưu. Lần kiểm chứng ngày 31/10/2026: 20 collection, 83 document; số document và số index của từng collection trong bản khôi phục khớp Atlas.

### 9.4 Chạy script trên Atlas khi thật sự cần

Script dùng `dotenv` không ghi đè biến đã có, nên nạp `.env.atlas.local` trước bằng `--env-file`:

```bat
node --env-file=.env.atlas.local scripts/checkData.js
```

Thiếu `--env-file=.env.atlas.local` thì lệnh chạy trên database dev. Sao lưu (mục 9.2) trước mọi lệnh ghi trên Atlas. `npm run deploy:env` đọc thẳng `.env`, nên giờ báo `A local MongoDB URI cannot be reached from Render`: đây là rào chắn đúng; chuỗi cho Render lấy trong `.env.atlas.local`.

### 9.5 Khôi phục Atlas khi mất dữ liệu

Chỉ làm khi dữ liệu Atlas bị mất hoặc hỏng và cả nhóm đã thống nhất. Sao lưu tình trạng hiện tại ra một thư mục khác trước (mục 9.2), rồi chạy:

```bat
for /f "tokens=1,* delims==" %a in ('findstr /b /c:"MONGODB_URI=" .env.atlas.local') do @mongorestore --uri="%b" --nsInclude="test.*" --drop D:\backup\runfurther\2026-10-31
```

Lệnh này ghi đè dữ liệu của web thật bằng bản sao lưu; mọi thay đổi sau ngày sao lưu sẽ mất. Quy trình khôi phục mới được chạy thử trên database dev, chưa chạy trên Atlas.

## 10. Nạp tri thức trợ lý

Trợ lý trả lời từ các bài `PUBLISHED` trong collection `supportarticles`. Nếu kho trống, bot trả câu "chưa có thông tin đã xác thực" cho mọi câu hỏi, nên 11 chủ đề gốc phải được nạp **trước khi** gộp code đọc tri thức từ database. Việc nạp làm tay bằng `scripts/seedSupportKnowledge.js`, không chạy khi deploy.

- Mặc định script chỉ chạy thử. Nó in `mode: "DRY_RUN"`, tên `database`, các `hosts` (không kèm user hay mật khẩu), các bài sẽ được tạo (`created`) và các bài đã có (`skipped`). Lần chạy thử không ghi gì, kể cả collection hay index.
- Có `--apply` thì script mới ghi, và chỉ tạo bài có `key` chưa tồn tại. Bài đã có không bao giờ bị ghi đè, kể cả `updatedAt`, nên bài admin đã sửa vẫn giữ nguyên. Chạy lại bao nhiêu lần cũng an toàn.

Thứ tự lần nạp đầu tiên:

1. Nạp trên database dev. Lần `--apply` đầu tạo 11 bài; chạy lại thì cả 11 bài nằm trong `skipped`.

   ```bat
   node scripts/seedSupportKnowledge.js
   node scripts/seedSupportKnowledge.js --apply
   ```

2. Sao lưu Atlas theo mục 9.2.
3. Chạy thử trên Atlas. Kiểm `database` là `test` và có 11 bài trong `created`:

   ```bat
   node --env-file=.env.atlas.local scripts/seedSupportKnowledge.js
   ```

4. Đúng database thì chạy thật:

   ```bat
   node --env-file=.env.atlas.local scripts/seedSupportKnowledge.js --apply
   ```

5. Gộp pull request. Khi Render deploy xong, hỏi bot "giữ chỗ bao lâu" trên web thật; câu trả lời phải là nội dung của bài `hold` (giữ chỗ 10 phút).

### Ảnh người dùng trên Cloudinary

Render dùng chung `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` và `CLOUDINARY_API_SECRET` cho avatar, ảnh bài cộng đồng và ảnh sản phẩm. Cấu hình ở backend. MongoDB giữ mã ảnh và trạng thái dọn dẹp. Dev dùng tiền tố `dev/`; không bật `NODE_ENV=production` cho API dev nối cùng Cloudinary.

Mỗi bài cộng đồng hoặc tin đồ chạy bộ có thể kèm một ảnh JPEG, PNG hoặc WebP tối đa 2 MB. API đọc lại ảnh, xoay theo hướng chụp và nén thành WebP không chứa EXIF trước khi lưu. Ảnh cộng đồng dùng Cloudinary authenticated và link 30 phút cấp sau khi kiểm quyền xem bài. Ảnh Marketplace được phục vụ công khai như chính tin đăng. Upload thật nên được thử bằng một tài khoản test, gồm tạo và xóa bài, tạo và hủy tin, sau đó kiểm ảnh đã được dọn ở Cloudinary.
