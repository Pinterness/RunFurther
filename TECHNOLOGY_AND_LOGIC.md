# Công nghệ và thuật toán / logic đã dùng trong cuộc trao đổi

Cập nhật: 18/11/2026. Tài liệu tổng hợp phần đã triển khai và kiểm chứng trong mã nguồn; không xem toàn bộ thư viện được cài là tính năng đã hoàn thành.

## SePay tự động đối soát — 18/11/2026

- Tích hợp `POST /api/payments/webhooks/sepay/:connectionId`. `SEPAY_CONNECTIONS` là allowlist phía server, mặc định rỗng: mỗi kết nối khóa riêng, ngân hàng/tài khoản/VA riêng và chỉ có một phạm vi `TOPUP` hoặc `BOOKING` gắn với một eventId. Chưa cấu hình thì thanh toán thủ công vẫn hoạt động.
- HMAC-SHA256 dùng bytes JSON gốc và timestamp ký, so sánh hằng thời gian, cửa sổ 5 phút. Kiểm tra payload có giới hạn kích thước, mã tham chiếu, chiều tiền vào, tài khoản nhận, ngân hàng, mã đơn, số tiền nguyên VND và thời điểm giao dịch theo UTC+7. Probe ký hợp lệ với id 0 không tác động số dư.
- Durable inbox `SepayReceipt` giữ chứng cứ trước khi xử lý; unique connection/id + fingerprint phát hiện replay có dữ liệu khác. Unique bankReference/receipt đã APPLIED cùng MongoDB transaction bảo vệ ví, ledger, vé, RunPoints và quota trước webhook lặp hoặc duyệt tay đồng thời. Job 30 giây tiếp tục receipt RECEIVED bị gián đoạn; chưa tự tải các giao dịch chưa nhận từ SePay API.
- TOPUP đúng snapshot và còn hạn tại thời điểm chuyển tiền được tự cộng ví. BOOKING đúng giải tự cấp vé mà không cần người mua bấm xác nhận chuyển khoản. Đơn vé dùng chuyển khoản có kết nối tự động tạo PaymentRequest ngay khi giữ chỗ; webhook cũng xử lý được đơn cũ chưa có PaymentRequest.
- Giữ chỗ vé vẫn 10 phút. Nếu tiền vào đúng hạn nhưng webhook chậm, hệ thống có thể lấy lại quota đã được trả chỉ khi còn chỗ, trong cùng transaction. Tiền chuyển sau hạn, giải đã hủy/kết thúc/ẩn/ngừng, hết chỗ, sai tiền/mã hoặc ví khóa được lưu REVIEW để đối soát; không cấp vé vượt quota.
- Super Admin xem/retry receipt TOPUP; chủ giải xem/retry receipt BOOKING của mình. UI có bảng giao dịch cần kiểm tra, trạng thái trống/lỗi/tải, phân trang và nút kiểm tra lại không bỏ qua điều kiện nghiệp vụ. Không lưu raw payload, số dư ngân hàng hoặc thông tin người gửi không cần thiết.
- Cấu hình ban đầu bằng `.env.sepay.local` tạo qua `npm run sepay:env`, đưa biến JSON vào Render, giữ khóa khỏi Git/Vercel. Chưa có OAuth tự kết nối chủ giải, hoàn/rút tiền hoặc quyết toán tiền vé thanh toán bằng ví. Xem [SEPAY_SETUP.md](SEPAY_SETUP.md) để điền form, kiểm thử sandbox riêng và triển khai Live.
- Lỗi cấu hình lúc khởi động chỉ rõ vị trí/trường và cách sửa, ví dụ `SEPAY_CONNECTIONS[0].secret` yêu cầu 32–256 ký tự. Thông báo không chứa giá trị đầu vào, kể cả khóa bị dán nhầm vào trường khác hoặc JSON lỗi; `subAccount: ""` vẫn hợp lệ khi dùng tài khoản chính.
- Build trên mã vừa pull phát hiện Next.js 16.4.3 có cảnh báo bảo mật. Đã nâng bản vá cùng nhánh lên 16.4.6, cập nhật lockfile bằng npm 11.21.0; không bỏ qua kiểm tra bảo mật của Next.js.


## Độ tuổi, quốc tịch và select — 15/10/2026

- Tuổi tính tròn theo lịch Việt Nam: dưới 7 tuổi bị chặn; từ 7 đến hết 50 tuổi dùng luồng thông thường; từ 51 tuổi trở lên cần tích **Tôi xác nhận ngày sinh này chính xác**. Đây là xác nhận dữ liệu do người dùng nhập. Quy tắc áp dụng ở đăng ký tài khoản, sửa ngày sinh trong hồ sơ, đặt vé và nhận BIB.
- `BirthdayField` dùng chung cho form hồ sơ và checkout. Date picker giới hạn ngày muộn nhất là ngày đủ 7 tuổi hiện tại, kết hợp giới hạn tuổi cự ly vào ngày thi đấu. Ngày sinh bắt buộc trên form; API đăng ký tài khoản/đặt vé/nhận BIB chặn thiếu ngày sinh. PATCH hồ sơ chỉ cập nhật trường khác vẫn tương thích dữ liệu cũ; khi gửi trường ngày sinh thì không được xóa rỗng.
- Xác nhận truyền qua `confirmedBirthday` phải khớp chính xác với ngày sinh trong cùng request. Đổi ngày sinh xóa xác nhận trên giao diện; API kiểm tra lại. Cờ xác nhận không lưu vào hồ sơ/vé và không được tái sử dụng để tự xác nhận lần sau.
- Quốc tịch chuyển sang `NationalitySelect`: 249 quốc gia/vùng lãnh thổ, Việt Nam ở đầu, phần còn lại xếp theo tên tiếng Việt. Danh sách tĩnh nằm tại `src/data/countries.json`; frontend và API dùng chung `nationalities.cjs`. API chỉ nhận tên/mã/alias có trong danh sách và lưu tên chuẩn. Tên cũ hợp lệ được nhận diện; giá trị cũ không khớp hiện yêu cầu chọn lại, không âm thầm đổi thành Việt Nam.
- Dữ liệu lấy từ [i18n-iso-countries](https://github.com/michaelwittig/node-i18n-iso-countries), snapshot tiếng Việt và ISO codes ngày 15/10/2026; bỏ mã XK không thuộc ISO 3166-1. Giấy phép MIT được giữ tại `src/data/countries.LICENSE`. Không tải danh sách qua mạng lúc người dùng mở form, không thêm dependency runtime.
- Select giữ phần tử HTML gốc để hỗ trợ bàn phím và bộ chọn trên điện thoại; CSS thống nhất viền bo nhẹ, khoảng trống mũi tên, hover/focus/disabled và chế độ giảm chuyển động. Mũi tên avatar là SVG 20×20, xoay quanh tâm; nút avatar không áp dụng hiệu ứng dịch/thu nhỏ khi nhấn.
- Kiểm chứng: 84/84 test backend đạt; build production Next 16.3.8 đạt; Chrome `test:runner-ui`, `test:wallet-ui`, `test:event-media-ui` đạt ở 1440/768/390/360px. Kiểm tra tọa độ tâm SVG khi nhấn/mở/đóng sai lệch dưới 0,5px; kiểm tra xác nhận tuổi và tự bỏ dấu tích khi đổi ngày sinh. Test dùng DB riêng/API fixtures.

## Quốc tịch và giới hạn ngày sinh — 13/10/2026 (quy tắc mới ở mục 15/10 phía trên)

- Form đăng ký giải có trường **Quốc tịch** hiển thị, điền từ hồ sơ; giá trị người chạy chọn được lưu vào booking và vé. Từ 15/10 dùng danh sách chọn cố định thay cho ô nhập tự do.
- `src/lib/runnerValidation.cjs` dùng chung giữa React và Express: ngày sinh dạng YYYY-MM-DD, phải là ngày có thật, không trước 01/01/1900, theo lịch Việt Nam (`Asia/Ho_Chi_Minh`). Từ 15/10 bắt buộc nhập trên form và áp dụng tuổi 7–50/xác nhận trên 50 như mục mới.
- Khi đăng ký giải, tuổi tối thiểu tính vào ngày thi đấu của cự ly; ngày vừa đủ tuổi hợp lệ, nhỏ hơn một ngày bị chặn. Giới hạn trong date picker đổi theo cự ly; cutoff ngày nhuận được kẹp về ngày cuối tháng tương ứng. API danh sách cự ly trả thêm `event.dateInfo.raceDate` để giao diện tính cùng mốc với server.
- API đặt vé kiểm tra ngày sinh ngay cả khi cự ly không có `minAge`; ngày tương lai, trước 1900, ngày không tồn tại và quốc tịch sai kiểu/quá dài trả 400. Giao dịch thất bại không giữ suất, không cấp vé; dữ liệu người dùng hiện có không bị sửa hàng loạt.
- Kiểm thử bổ sung tại `tests/runner-validation.test.js`, `tests/backend.test.js` và `scripts/checkRunnerFlows.js`: ngày nhuận, đổi ngày ở UTC+7, tuổi biên, quota rollback, lưu quốc tịch lên vé, chặn submit ngày sai và giữ hành vi hồ sơ/đăng ký tài khoản.
- Kết quả: 81/81 kiểm thử đạt; build production Next 16.3.8 đạt; kiểm tra Chrome ở 1440/768/390/360px đạt, dùng API fixtures và DB riêng, không ghi dữ liệu production.

## Tài khoản nhận tiền: tắt, bật lại và thay thế — 12/10/2026

- `bankTransferEnabled` lưu riêng với `bankAccountInfo` trên `PlatformSetting` (nạp ví) và `Event` (tiền vé). Tắt chỉ đổi trạng thái: số tài khoản vẫn lưu nhưng phần nhập/xem trước QR được thu lại và API thanh toán không trả tài khoản/QR cho người mua. Dữ liệu cũ chưa có cờ vẫn hoạt động nếu tài khoản hợp lệ; giải mới chưa có tài khoản mặc định tắt, không cần migration.
- Nút **Tắt nạp ví / Tắt chuyển khoản**, **Bật chuyển khoản** và **Xóa tài khoản nhận** lưu ngay đối với cấu hình đang tồn tại. Xóa làm trống tài khoản hiện tại và tắt chuyển khoản; có thể nhập tài khoản khác rồi bật. Khi tạo giải mới, thao tác ngân hàng vẫn là bản nháp đến khi bấm tạo giải. Không bật được khi chưa có tài khoản hợp lệ.
- Dùng chung `BankFields` và `bankSettingsPatch` để hai vai trò có cùng hành vi. Người mua không nhận `bankSnapshot` thô. Tài khoản trong đơn cũ được so sánh BIN/số tài khoản/tên với tài khoản đang bật; khác nhau hoặc đang tắt thì ẩn hướng dẫn cũ, không tự đổi nơi nhận của đơn đã tạo. Bật lại cùng tài khoản sẽ khôi phục hướng dẫn cho đơn còn hiệu lực; tài khoản mới chỉ dùng cho đơn mới.
- Snapshot trong DB, lệnh thanh toán, vé, số dư và ledger được giữ nguyên. Chủ giải vẫn đối soát yêu cầu tiền vé đã gửi; Super Admin vẫn đối soát lệnh nạp cũ khi đã nhận tiền, kể cả sau khi xóa tài khoản hiện tại. Lịch sử đổi tài khoản nạp ví ghi cả trạng thái bật/tắt. Super Admin không được sửa ngân hàng của giải; chủ giải chỉ sửa giải của mình.
- Checkout kiểm tra lại mỗi 5 giây; trang ví mỗi 15 giây khi có lệnh đang chờ chưa hết hạn. Giao diện đang mở cập nhật theo lần polling tiếp theo hoặc tải lại trang, chưa dùng đẩy realtime. Nút gửi đối soát tiền vé bị khóa khi QR không còn khả dụng; ví vẫn dùng được.
- Giới hạn 3 lệnh nạp chờ tính cho tài khoản đang nhận tiền, tránh để ba lệnh không còn thanh toán được chặn tạo lệnh mới sau khi thay tài khoản.
- Kiểm thử: `npm test` dùng DB MongoMemoryReplSet riêng; `test:wallet-ui` và `test:event-media-ui` dùng API fixtures để kiểm tra tắt/bật/xóa/thêm, tải lại, ẩn QR và bố cục 1440/768/390/360px. Không thay đổi ngân hàng hay giao dịch production trong lúc kiểm thử.
- Kết quả 12/10: 76/76 test đạt; build production Next 16.3.8 đạt; hai kịch bản Chrome đạt, gồm ẩn QR trên checkout đang mở khi trạng thái thay đổi. Build được chạy trong thư mục kiểm chứng riêng để không ảnh hưởng dev server đang dùng.

## Cấu hình Vercel / Render — 08/10/2026

- Chẩn đoán `Failed to fetch` sau deploy: API Render `/health` và danh sách giải trả 200; request/preflight từ `https://run-further.vercel.app` bị 403 `ORIGIN_NOT_ALLOWED` vì allowlist đang dùng `https://runfurther.vercel.app`. Đây là sai domain cấu hình CORS, không phải API mất dữ liệu. Đã sửa CLIENT_ORIGIN trong file private `.env.render.local`; Environment trên Render cần đổi cùng giá trị rồi lưu/redeploy. API đúng là `https://runfurther.onrender.com/api`. Giữ so khớp origin chính xác, không mở wildcard Vercel.
- Xử lý log Render `Missing script: "build"`: service API chỉ cần cài dependency (`npm ci --omit=dev`) và chạy `npm start`. Build Command trong dashboard phải được sửa trực tiếp nếu tạo service thủ công; biến môi trường và `render.yaml` chưa gắn Blueprint không ghi đè setting đó.
- Vá dependency cho lần deploy: Next từ 16.3.4 lên 16.3.6, sau đó lên bản vá 16.3.8 khi audit cập nhật cảnh báo; sharp từ 0.35.4 lên 0.35.5; overrides đặt proxy-addr ≥2.0.8, source-map-js ≥1.2.2 và brace-expansion ≥5.0.12. Các cảnh báo thuộc nodemon/chokidar/braces chỉ dùng khi phát triển được ghi riêng; không chạy audit fix --force để hạ nodemon về bản cũ.
- Sửa lỗi cài đặt cloud `EUSAGE / Missing @emnapi/runtime, @emnapi/core from lock file`: đã tái hiện bằng npm 11.21.0 trong thư mục sạch, trong khi npm 11.6.2 bỏ sót lỗi này. Tái tạo lockfile bằng npm 11.21.0 để ghi đủ runtime 1.11.3 của sharp và core/runtime 1.11.1 được bundle trong Tailwind oxide; không thêm dependency giả vào package.json và không bỏ kiểm tra npm ci. NEXT_PUBLIC_API_URL không gây ra lỗi ở bước cài dependency.
- Kiểm chứng bản sửa lockfile: cài sạch với npm 11.21.0 trên Windows; dry-run nhánh dependency Linux x64 cho npm 11.6.2/11.21.0 và cấu hình `--include=dev`/`--omit=dev` đạt. Build Next 16.3.8 với cấu hình Vercel và API HTTPS giả lập đạt; kiểm tra browser đăng nhập/tài khoản/thông báo đạt, không ghi dữ liệu thật. Audit production tại lần kiểm tra này còn 0 cảnh báo. Đây là kiểm tra local; kết quả deploy cloud phải đối chiếu commit mới trong dashboard.
- Kiến trúc: Next.js trên Vercel, Express trên Render, MongoDB Atlas hiện có. Không migrate/xóa/seed dữ liệu khi cấu hình host. Hướng dẫn thao tác và toàn bộ ENV nằm trong [DEPLOYMENT.md](DEPLOYMENT.md).
- `vercel.json` chọn Next.js và `npm run build:web`; `render.yaml` khai báo Web Service Node/Free, `npm ci --omit=dev`, `npm start`, health check `/health`. `engines.node=24.x` giữ cùng major Node giữa local và hai host.
- `src/lib/apiConfig.mjs` chuẩn hóa URL origin hoặc `/api`, bỏ dấu `/` cuối và từ chối URL kèm credentials/query/hash. Các màn tài khoản, vé, đăng nhập nhân sự, tra cứu, thông báo, trang chủ và ảnh đều dùng `API_BASE_URL` từ `NEXT_PUBLIC_API_URL`. `next.config.mjs` chặn build Vercel nếu thiếu URL hoặc dùng localhost/HTTP. Đổi NEXT_PUBLIC phải build/redeploy.
- Backend bind `0.0.0.0` trên PORT của Render; database pool tối đa 10, timeout chọn server 15 giây. `/health` trả 200 khi kết nối Mongoose sẵn sàng, 503 khi chưa sẵn sàng. Quyền và transaction giữ nguyên.
- CORS so khớp origin đầy đủ, hỗ trợ nhiều origin phân cách bằng dấu phẩy; không cho wildcard Vercel. Server/CLI không gửi Origin vẫn được gọi API và vẫn phải xác thực ở endpoint riêng tư. CORS không phải cơ chế phân quyền. Cho phép preflight Authorization, Content-Type, Idempotency-Key, x-login-code; không dùng cookie cross-site.
- `TRUST_PROXY_HOPS=1` dành cho đường truy cập trực tiếp qua proxy Render; local mặc định 0. Không tin tùy ý địa chỉ đầu tiên trong X-Forwarded-For. Rate limit vẫn nằm trong một process, phù hợp một instance nhỏ; cần kho dùng chung khi scale nhiều instance.
- `readApiJson` chuyển phản hồi HTML lúc host khởi động/lỗi gateway thành thông báo có thể thử lại, không đưa HTML host vào UI và không tự gửi lại POST thanh toán/đơn. Error boundary dùng `retry()` đúng API Next đang cài để tải lại route server khi lỗi.
- `npm run deploy:env -- --api-url ... --web-url ...` chuẩn bị `.env.vercel.local` chỉ chứa API URL và `.env.render.local` chứa URI Atlas cũ + JWT secret mới 48 byte ngẫu nhiên, các biến backend. File private đã gitignore; không in secret ra terminal, không ghi đè secret cũ, không kết nối DB. Hai URL vẫn cần thay khi chưa có project thật.
- SUPPORT_AI_PROVIDER=guide để không gọi nhà cung cấp AI tính phí; khóa/model không đưa vào frontend. Ảnh trong MongoDB không mất khi Render restart. Có giới hạn thực tế về uptime, băng thông, database backup; Vercel Hobby chỉ dành cho phi thương mại, không tự coi đủ điều kiện bán vé thật trên gói miễn phí.
- Kiểm chứng: 74 test backend/cấu hình đạt; build local và build dùng HTTPS API giả lập đạt; `scripts/checkDeploymentUI.js` chạy preview production, kiểm tra đăng nhập/tài khoản/thông báo dùng host mới, lỗi cold start và không retry write. Chưa kiểm chứng URL cloud thực tế vì chưa có dịch vụ/URL để kết nối.

## Dọn dữ liệu demo và nối luồng tình nguyện viên — 07/10/2026

- Đã đối chiếu dữ liệu với seed và kiểm tra toàn bộ collection trước khi dọn. Xóa đúng 3 giải mẫu Hue Heritage Run 2025, Dalat Ultra Trail 2024, HCMC Night Run 10K 2024; 10 cự ly, 9 mã/phân công nhân sự demo và đơn vị VNG Marathon Series gắn với chúng. Đây là ngoại lệ dọn fixture theo yêu cầu, không thay đổi chính sách chỉ ẩn/ngừng giải thật.
- Giữ nguyên cả 5 tài khoản User (kể cả tài khoản được seed), mật khẩu/quyền hiện có, Cantho Heritage và đơn vị thật, 3 đơn tình nguyện viên, vé, booking, ví, RunPoints, ledger và yêu cầu thanh toán. Các bộ đếm vé trong 3 giải demo không có vé/booking/giao dịch tương ứng; không suy luận dữ liệu demo chỉ từ ngày chạy đã qua.
- Script `scripts/cleanupLegacyDemo.js` mặc định dry-run, chỉ nhận diện ID/slug/tên/đơn vị và giá trị đã kiểm tra của snapshot legacy này. `--apply` sao lưu BSON Extended JSON vào `.cache/demo-cleanup-*/backup.ejson`, xác minh bản sao trước khi xóa, chạy transaction snapshot/majority, so sánh SHA-256 của mọi bản ghi được giữ lại. Bất kỳ tham chiếu từ dữ liệu khác vào tập sắp xóa hoặc thay đổi fingerprint đều chặn thao tác. Không dùng script này để tự động xóa mọi giải cùng tên. Bản sao lưu có thông tin nội bộ, đã nằm trong đường dẫn gitignore.
- Đơn TNV đã được backend lưu MongoDB qua `VolunteerApplication.create`; lỗi cũ là thiếu giao diện xử lý cho chủ giải và thiếu phản hồi cho người gửi. Kiểm tra thực tế thấy 3 đơn `PENDING` của Cantho Heritage, trong đó đơn mới nhất gửi lúc 02:07 ngày 07/10/2026 (UTC+7). Các đơn này được giữ nguyên, không tự động duyệt.
- Chủ giải vào **Ban tổ chức → Chọn giải → Tình nguyện viên**: lọc chờ duyệt/đã duyệt/từ chối, phân trang 50 đơn, xem thông tin đăng ký, chọn vị trí và lời nhắn khi duyệt; từ chối lưu lý do. API `/admin/events/:eventId/volunteers` và `/:applicationId/review` kiểm tra creator cùng phân công EVENT_ADMIN còn hoạt động. Super Admin, chủ giải khác và runner không thể truy cập. API cũ của STAFF_MANAGER vẫn giữ phạm vi đúng giải. Giải bị ẩn/ngừng cho chủ giải xem đơn nhưng chặn duyệt.
- Duyệt đơn dùng MongoDB transaction, chỉ chuyển từ `PENDING`, kiểm tra role được phép, tạo đúng một EventAccount kể cả yêu cầu lặp; mã mới dùng `crypto.randomBytes(8)` → 16 ký tự hex. Không thể xin quyền EVENT_ADMIN/STAFF_MANAGER qua đơn TNV.
- Người đăng ký đã đăng nhập xem **Tài khoản → Tình nguyện viên** (`GET /staff/volunteers/me`, 20 đơn/trang). Chỉ lọc theo userId từ token, không nhận userId/email do client cung cấp. Sau khi duyệt hiển thị lời nhắn, vai trò và mã đang hoạt động từ EventAccount; mã đã đổi/khóa hoặc giải bị ẩn/ngừng không được trả lại từ bản sao cũ của đơn.
- Chuông lấy thông báo đơn chờ cho đúng chủ giải và trạng thái xét duyệt cho người gửi, dùng cơ chế NotificationReceipt hiện có. Mở chuông tải dữ liệu mới; nền kiểm tra mỗi 60 giây. Sau gửi/duyệt ở cùng trình duyệt có sự kiện `rf-notifications` để làm mới. Link có `#volunteers` mở đúng tab kể cả đang ở ngay trang đó.
- Form TNV dùng dialog chung, chỉ báo thành công khi API lưu xong và trả mã đơn; không tự đóng sau 2,5 giây. Người gửi không đăng nhập vẫn có mã đối chiếu nhưng không tự gắn vào tài khoản tạo sau đó; giao diện nói rõ ban tổ chức phải liên hệ thủ công. Chưa tự gửi email/SMS và chưa có realtime push.
- Trang chi tiết giải bỏ lời quảng bá mẫu về áo 2025, chip timing, ảnh nhận diện BIB và hàng nghìn người tham gia; thay bằng địa điểm và lịch đăng ký từ API. Race-kit/quyền lợi chưa có trường nội dung riêng trong Event nên không bịa dữ liệu cho từng giải.
- Kiểm tra hồi quy: `npm test` (69 kiểm tra), `npm run test:volunteer-ui` (API ghi dùng fixtures), `npm run test:event-calendar`, `npm run test:organizer-ui`, `npm run test:platform-ui`, `npm run build:web`. Kiểm tra API chạy thật chỉ đọc, xác nhận chủ giải nhận đủ 3 đơn và 3 thông báo chờ.

## Lịch giải trang chủ — cập nhật 06/10/2026

- Lịch dùng dữ liệu API/MongoDB, không có danh sách tên giải viết sẵn trong component. Trước đây `/events?limit=3` lấy ba ngày chạy cũ nhất, khiến giải mới nằm ngoài ba kết quả không xuất hiện.
- Trang chủ dùng `/events?upcoming=true&limit=20&page=...`: chỉ lấy giải công khai chưa qua ngày chạy, loại COMPLETED, DRAFT, CANCELLED và giải bị ẩn/ngừng trước khi phân trang; sắp xếp ngày chạy rồi ID để thứ tự ổn định. Danh sách `/events` mặc định vẫn cho xem giải cũ.
- Nút Xem thêm giải nối trang tiếp theo, hiển thị số đã tải/tổng số từ API. Tải thêm lỗi giữ các thẻ đã tải và cho thử lại đúng trang, không thay bằng dữ liệu mẫu. Dãy chấm điều hướng chỉ hiện tối đa 5 chấm quanh thẻ hiện tại để không tràn điện thoại.
- Một giải sắp tới chỉ hiển thị một thẻ; không nhân bản dữ liệu để tạo chuyển động. Từ hai giải trở lên giữ tự chuyển 2 giây/lần.
- Nội dung giới thiệu, gợi ý 5/10/21/42 km, hướng dẫn và FAQ hiện là nội dung biên tập trong mã; cảnh 3D, đường chạy và race kit là minh họa. Chưa có CMS quản trị các nội dung này. Tên giải, ảnh do chủ giải tải lên, địa điểm, lịch, cự ly và giá trên thẻ lấy từ dữ liệu giải; ảnh thiếu dùng ảnh dự phòng.
- Kiểm thử: trường hợp ba giải cũ che giải mới và bộ lọc/phân trang nằm trong `tests/backend.test.js`; `npm run test:event-calendar` kiểm tra giải thứ tư, tải 22 giải, thử lại, mobile, trạng thái một giải và không có giải.

## 1. Các công nghệ

| Công nghệ | Cách sử dụng trong dự án |
| --- | --- |
| JavaScript, Node.js | Ngôn ngữ và môi trường chạy backend, script seed/kiểm tra và kiểm thử. |
| Next.js 16, App Router | Router theo thư mục, layout site/staff, trang động theo slug/eventId, build frontend. Đọc tài liệu đi kèm phiên bản cài trong node_modules/next/dist/docs trước khi sửa. |
| React 19 | Form có state, component dùng lại, effect tải API, trạng thái loading/error/empty; use(params) cho tham số route bất đồng bộ. |
| Tailwind CSS 4, @tailwindcss/postcss, PostCSS | Biên dịch utility CSS. globals.css dùng import Tailwind và tham chiếu tailwind.config.js; sửa lỗi mất CSS trước đó. |
| CSS thuần, media queries | Design token, bố cục responsive, hover/focus/active, keyframes, offset-path, reduced motion. Thiết kế kem – xanh rừng – cam. |
| HTML dialog | Hộp thoại với focus trong modal, Escape, trả focus và khóa cuộn nền. |
| Express 4 | REST API, middleware xác thực/phân quyền, xử lý lỗi. |
| MongoDB, Mongoose 8 | Schema, enum, validation, tham chiếu document, index, truy vấn và transaction. Backend yêu cầu replica set hoặc sharded cluster. |
| bcryptjs | Băm mật khẩu tài khoản; đăng ký dùng cost 12. Không lưu mật khẩu dạng rõ. |
| jsonwebtoken | Bearer JWT xác thực tài khoản; mặc định hạn 7 ngày nếu không đổi cấu hình. API kiểm tra lại tài khoản đang hoạt động. |
| node:crypto | Sinh token QR và mã đăng nhập nhân sự bằng nguồn ngẫu nhiên mật mã. |
| qrcode | Tạo ảnh PNG QR ở trình duyệt từ token vé. Không gửi token vé sang dịch vụ tạo QR bên ngoài. |
| Helmet, CORS, dotenv | Header HTTP, cấu hình origin và biến môi trường. |
| nodemon | Khởi động lại backend khi file thay đổi; npm run dev là backend, dev:web là Next. |
| node:test, node:assert | Kiểm thử tích hợp backend và các bất biến nghiệp vụ. |
| mongodb-memory-server | Replica set MongoDB tạm cho kiểm thử; không dùng DB thật từ .env để ghi dữ liệu test. |
| Playwright, Chrome headless | Kiểm thử luồng UI, bàn phím, viewport, trạng thái lỗi, screenshot. Các script UI giả lập API để không tạo giao dịch trên DB thật. |

Framer Motion và lucide-react có trong dependency của dự án. Các tương tác mới ở landing, avatar và khu vực ban tổ chức chủ yếu dùng CSS và React; không có mô hình AI hoặc thuật toán học máy trong các phần này.

## 2. Đăng nhập và phân quyền theo sự kiện

Tách **danh tính** (User) khỏi **phân công** (EventAccount). EVENT_ADMIN không phải quyền quản lý tất cả sự kiện.

Điều kiện quản lý một giải:

```
User đang hoạt động
AND JWT hợp lệ
AND User.systemRole != SUPER_ADMIN
AND Event.createdBy == User.id
AND EventAccount.eventId == Event.id
AND EventAccount.userId == User.id
AND EventAccount.accountType == EVENT_ADMIN
AND EventAccount.status == ACTIVE
```

- Đây là RBAC theo sự kiện kết hợp kiểm tra quyền sở hữu tài nguyên.
- createdBy lấy từ người dùng đã xác thực; bỏ qua createdBy do client gửi. Trường được đánh dấu immutable và không nằm trong danh sách trường cập nhật.
- Tạo giải DRAFT và cấp EVENT_ADMIN cho người tạo trong cùng transaction.
- Trước khi tạo đơn vị/giải, người dùng phải được SUPER_ADMIN duyệt OrganizerApplication. Tạo giải còn đòi hỏi sở hữu tổ chức đang hoạt động, chưa hết hạn. SUPER_ADMIN không được tạo hay vận hành giải.
- GET danh sách quản lý chỉ trả các giải vừa do mình tạo vừa còn phân công quản lý. Tài khoản mới nhận danh sách rỗng và phải gửi đơn xin quyền tổ chức trước.
- CHECKIN, RACE_KIT, STAFF_MANAGER... được kiểm tra theo cặp người dùng/mã nhân sự và eventId, rồi kiểm tra loại thao tác.
- Mã nhân sự EVENT_ADMIN không được đăng nhập hay gọi API nhân sự: quản lý dùng tài khoản cá nhân bên ngoài.
- Mã nhân sự mới dùng 8 byte ngẫu nhiên, hiển thị dạng 16 ký tự hex; không dùng PIN ngắn dễ đoán.
- Khóa phân công vô hiệu hóa truy cập; đổi mã vô hiệu hóa mã cũ. Nếu phân công gắn User bị khóa, mã đó cũng bị từ chối.
- Tạo/sửa phân công nhân sự không cho tự cấp EVENT_ADMIN. Khi sửa nhân sự/cự ly/VĐV luôn truy vấn cả ID tài nguyên lẫn eventId từ URL.
- Không dựa vào ẩn nút UI để bảo mật: API kiểm tra quyền độc lập.

**Dữ liệu cũ:** giải không có createdBy không tự được gán chủ từ một vai trò hoặc từ tổ chức. Không ai được vận hành giải cho đến khi xác minh người tạo; SUPER_ADMIN chỉ có quyền kiểm duyệt. Script setLegacyEventCreator.js mặc định dry-run; --apply chỉ dùng sau khi đối chiếu lịch sử. Script chỉ bổ sung cho giải chưa có chủ, không chuyển quyền sở hữu đã xác lập. Chưa chạy script này trên DB thật.

## 3. Giữ chỗ và chống bán vượt số suất

- Booking có trạng thái HOLD → PAID, hoặc HOLD → EXPIRED/CANCELLED.
- Giữ chỗ 10 phút; cập nhật quota bằng điều kiện ở DB và transaction để các yêu cầu đồng thời không bán vượt quotaTotal.
- Các bất biến: quotaHold và quotaSold không âm; tổng chỗ giữ và vé đã bán không vượt quotaTotal.
- Hết hạn: tìm HOLD đã quá expiresAt theo lô tối đa 500; chuyển trạng thái có điều kiện và giảm quotaHold trong cùng transaction.
- Việc cleanup lặp lại không trả quota hai lần; backend chạy định kỳ 30 giây và các API liên quan có kiểm tra hết hạn.
- Cập nhật cự ly không cho giảm quota dưới số đã giữ + đã bán.
- Mở đăng ký từ trạng thái khác phải có ít nhất một cự ly với số suất dương.

Đây là cập nhật nguyên tử có điều kiện và transaction; không phải khóa bằng biến JavaScript trong một tiến trình.

## 4. Thanh toán, ví và chống xử lý trùng

- Thanh toán ví kiểm tra số dư, ghi ledger, đổi quota, cấp vé và cập nhật booking trong transaction.
- Idempotency: khóa giao dịch và trạng thái đã hoàn tất giúp request lặp không trừ tiền/cấp vé lại.
- Unique index hỗ trợ phát hiện trùng booking, BIB trong sự kiện và tham chiếu giao dịch.
- Nếu số dư/điểm không đủ hoặc một bước thất bại, transaction rollback toàn bộ thay đổi.
- Tiền dùng số nguyên VNĐ và kiểm tra Number.isSafeInteger ở các đầu vào liên quan.
- Chuyển khoản/VietQR và nạp ví tạo yêu cầu chờ duyệt. Chỉ cộng tiền/cấp vé sau khi đối soát được xác nhận; chưa có webhook ngân hàng tự động. Nạp ví dùng mã chuyển khoản riêng (mục 20).
- RunPoints: 1 điểm giảm 1.000đ; số điểm sử dụng bị giới hạn theo số dư và tối đa 50% tổng tiền. Điểm thưởng là floor(số tiền cuối / 50.000).
- Không tin walletId do client cung cấp để chọn ví của người khác.

## 5. Marketplace và chuyển nhượng BIB

- Kiểm tra chủ vé, trạng thái CONFIRMED, chưa check-in/chưa phát kit, giải chưa diễn ra và cho phép chuyển nhượng.
- Giá BIB không vượt floor(giá đã trả × 1,1).
- Đăng tin đổi vé sang PENDING_TRANSFER; hủy tin trả về CONFIRMED.
- Mua: trừ ví người mua, cộng ví người bán, chuyển chủ vé, thay hồ sơ người chạy và đổi QR token trong cùng transaction.
- Tranh chấp đồng thời chỉ có một giao dịch mua thành công; request lặp của người mua đã hoàn tất không trả tiền lần nữa.
- UI kiểm tra phiên qua /auth/me trước khi mở form mua/đăng tin. Khách hoặc phiên hết hạn thấy yêu cầu đăng nhập ngay.
- Hỗ trợ tìm kiếm, loại tin và phân trang. Phần đồ chạy bộ chưa có hệ thống vận chuyển/ký quỹ/tranh chấp.

## 6. Hồ sơ người chạy và vé

- Tạo User và RunnerProfile cùng transaction; ngày sinh sai, size áo sai hoặc liên hệ khẩn cấp thiếu một nửa làm thao tác thất bại.
- Ngày sinh kiểm tra định dạng YYYY-MM-DD, ngày có thật, không ở tương lai và năm từ 1900.
- Chỉ cho cập nhật các trường trong danh sách cho phép; không nhận email/vai trò/quyền từ form chỉnh hồ sơ.
- Chuẩn hóa enum giới tính giữa model và form; 2XL được thể hiện là XXL cho luồng mua vé.
- Lưu hồ sơ gốc và snapshot người chạy trên từng vé riêng nhau. Sửa hồ sơ không làm đổi vé đã cấp.
- Avatar lấy chữ đầu của tối đa hai từ cuối trong tên; bốn bảng màu được kiểm tra theo enum. Chưa có upload ảnh avatar.
- QR token sinh ngẫu nhiên; ảnh QR tạo tại client. Vé bị hủy/đang chuyển nhượng không hiển thị QR sử dụng.
- Sự kiện rf-auth đồng bộ header khi hồ sơ/phiên đăng nhập thay đổi.
- next chỉ nhận đường dẫn nội bộ cùng origin, tránh chuyển người dùng sang website ngoài sau đăng nhập.

## 7. Kết quả và thành tích

- Chip time chuyển về tổng số giây để so sánh.
- Kết quả sắp xếp tăng dần theo chip time; _id là tiêu chí phụ khi bằng nhau. Hạng hiện là thứ tự 1,2,3..., chưa áp dụng đồng hạng.
- Bộ lọc cự ly/giới tính xác định nhóm xếp hạng; tìm theo tên/BIB sau khi xếp hạng để không làm thay đổi hạng.
- Thành tích chỉ tính giải có kết quả hợp lệ; không coi việc mua vé là hoàn thành giải.
- Personal best là thời gian nhỏ nhất cho từng cự ly.
- Bảng kết quả hiện sắp xếp trong bộ nhớ ứng dụng; cần chuyển sang aggregation/phân trang DB khi quy mô kết quả lớn.

## 8. Tương tác giao diện

- CSS Grid/Flexbox và breakpoint cho desktop/tablet/mobile; kiểm tra không tràn ngang ở nhiều chiều rộng.
- Hover/focus/active trên nút và liên kết; CSS keyframes + offset-path cho hình người chạy quanh đường đua.
- Tab cự ly có điều khiển bàn phím và aria; hover không tự thay đổi lựa chọn.
- prefers-reduced-motion vô hiệu hóa animation theo thiết lập người dùng.
- IntersectionObserver phục vụ hiệu ứng xuất hiện theo cuộn ở landing.
- AbortController hủy request không còn cần để hạn chế kết quả cũ ghi đè dữ liệu mới.
- API có các trạng thái loading/error/empty riêng; không chèn vé hoặc số liệu giả để lấp khoảng trống.
- Modal dùng HTML dialog, không tự dựng focus trap bằng thuật toán riêng.

## 9. Kiểm thử và giới hạn hiện tại

- Backend kiểm thử transaction, cạnh tranh đồng thời bằng Promise.all, rollback, idempotency, phân quyền chéo sự kiện, tài khoản bị khóa và dữ liệu sai.
- UI kiểm thử bằng API fixtures; đây không phải kiểm thử end-to-end với ngân hàng/DB sản xuất.
- Màn ban tổ chức: tạo đơn vị, tạo/sửa giải, tạo/sửa cự ly, xem VĐV, phân công/khóa/đổi mã nhân sự.
- Các màn nghiệp vụ nhân sự đang có: check-in và phát race-kit. Chưa có màn riêng cho mọi vai trò như y tế, trạm nước, checkpoint, timing.
- Đã có UI đối soát thủ công cho chủ giải và Super Admin. Chưa có đối soát ngân hàng tự động, email xác minh/quên mật khẩu, tự động gửi vé, timing thiết bị, chứng nhận PDF và mạng xã hội người chạy.
- Rate limit hiện dùng bộ nhớ một tiến trình; khi triển khai nhiều instance cần kho dùng chung.
- JWT trình duyệt hiện lưu localStorage; cơ chế cookie HttpOnly/CSRF và xoay refresh token chưa triển khai.
- Thư viện không đồng nghĩa đã được kiểm toán bảo mật toàn diện. Danh sách này ghi lại giải pháp đã làm và các giới hạn thực tế.

## 10. Hai người chạy tương tác (lịch sử phiên bản SVG)

Mục này ghi lại bản cũ; HeroRunners hiện không được gắn vào landing. Trải nghiệm hiện tại ở mục 15.
- Minh họa SVG dựng trực tiếp trong mã nguồn, không thêm thư viện animation hoặc video.
- Tách các nhóm thân, đùi, cẳng chân, cánh tay, cẳng tay và tóc. CSS transform-origin đặt tại các khớp để xoay theo chu kỳ.
- Keyframes của hai chân/tay lệch nửa chu kỳ; thân nhún và bóng đổ thay đổi theo nhịp. Hai nhân vật có chu kỳ riêng 0,72 và 0,8 giây.
- React quản lý trạng thái hover và giữ chuyển động riêng cho từng người; CSS animation-play-state chạy/dừng mà không cần setInterval hay render lại từng frame.
- Pointer events phân biệt chuột/bút với cảm ứng để tránh hover bị giữ trên điện thoại.
- prefers-reduced-motion giữ minh họa tĩnh; Enter/Space/Escape hỗ trợ bàn phím.
- Playwright kiểm tra ma trận transform thật sự thay đổi khi chạy, người còn lại không bị kích hoạt, chạm lần hai dừng được và phần minh họa không chồng lên nội dung hero.

- Sửa khớp háng: khung chậu riêng có hai điểm gắn đùi. Đùi và cẳng chân dùng tọa độ cục bộ, xoay tại gốc của khớp; chuyển động hông truyền xuống cả chuỗi chân. Đổi chiều gập gối để tránh gập ngược. Kiểm thử lấy 21 mẫu trong chu kỳ, đối chiếu vị trí khớp bằng ma trận SVG và kiểm tra góc gập gối.

## 11. Hiệu ứng cuộn và sương
- useLandingMotion dùng IntersectionObserver để kích hoạt reveal một lần, ngừng theo dõi node đã hiện. MutationObserver đăng ký thêm thẻ sự kiện sau khi API trả dữ liệu.
- CSS custom properties chọn hướng trượt, độ blur và độ trễ theo thứ tự; opacity/transform/filter tạo hiệu ứng mờ thành rõ.
- Scroll listener thụ động và requestAnimationFrame gộp cập nhật tiến độ sương tối đa một lần mỗi frame, không setState khi cuộn. Tiến độ được giới hạn trong [0,1].
- matchMedia theo dõi reduced motion trực tiếp; cleanup observer/listener/frame khi unmount. Focus bàn phím bỏ hiệu ứng che nội dung để tránh điều khiển vô hình.
- Kiểm thử bao gồm tải API muộn, reveal khối carousel, tan sương theo scroll, focus, đổi reduced motion và hiển thị khi tắt JavaScript.


## 12. Quyền tổ chức, kiểm duyệt và đối soát (quy tắc đã chốt)

- SUPER_ADMIN dùng /admin: duyệt/từ chối quyền tổ chức, ẩn/ngừng/khôi phục giải, cấu hình tài khoản nhận và duyệt nạp ví. Không tạo/sửa giải, cự ly, nhân sự, kết quả; không xem danh sách vận động viên hoặc duyệt tiền vé.
- Người dùng đăng nhập cá nhân → gửi OrganizerApplication → PENDING → Super Admin APPROVED/REJECTED, bắt buộc lý do. Đơn bị từ chối có thể bổ sung gửi lại. Không suy ra quyền tổ chức từ systemRole cũ hoặc trường client gửi.
- Đơn được duyệt cho phép tạo đơn vị và giải; mỗi giải tự cấp EVENT_ADMIN cho người tạo, không cấp quyền trên giải người khác.
- Event.moderation tách khỏi status nghiệp vụ: ACTIVE/HIDDEN/SUSPENDED. Cả HIDDEN và SUSPENDED đều ẩn khỏi danh sách công khai và chặn giao dịch/vận hành mới. Không có API xóa giải.
- Mỗi quyết định ghi EventModeration (người duyệt, lý do, thời điểm) trong cùng transaction với cập nhật trạng thái. Vé, booking, ledger và phân công được giữ nguyên.
- Chủ giải vẫn đọc dữ liệu của mình để đối soát; không tự khôi phục giải. Có thể từ chối yêu cầu thanh toán đang chờ, nhưng không duyệt cấp vé mới khi giải bị kiểm duyệt. Hoàn tiền vẫn là quy trình thủ công.
- lockOperationalEvent tăng activityRevision trong transaction của đặt vé, xác nhận tiền, chuyển BIB, cập nhật cự ly/giải/nhân sự/kết quả và check-in/kit. Cùng ghi vào Event với kiểm duyệt để MongoDB phát hiện xung đột và retry, tránh thanh toán dựa trên trạng thái cũ.
- GET/POST /api/admin/events/:eventId/payments[/paymentId/review] chỉ dành chủ giải, truy vấn PaymentRequest thông qua Booking.eventId. /api/admin/payments chỉ dành TOPUP của Super Admin. Kiểm tra phạm vi trước xử lý idempotency.
- Dữ liệu cũ không tự được duyệt quyền tổ chức. Chủ giải đã có quyền vẫn quản lý giải cũ; muốn tạo thêm đơn vị/giải phải gửi đơn và được duyệt. Seed mới có đơn được duyệt mẫu, không chạy seed trên DB hiện có.

## 13. Vòng xoay và thông báo

- EventCarousel: chỉ số tuần hoàn modulo, CSS perspective/translate/scale/rotateY để tạo vòng xoay; React quản lý slide hiện tại. Timer 2 giây dừng khi hover, focus bàn phím, tab ẩn, người dùng dừng hoặc prefers-reduced-motion. Bấm điều khiển bằng chuột rồi đưa chuột ra ngoài sẽ tiếp tục tự chuyển, không bị giữ bởi focus của lần bấm. Nút Bật tự chuyển cho phép tiếp tục bằng bàn phím.
- Điều khiển bằng nút, phím trái/phải, chấm chọn và vuốt cảm ứng; ngưỡng vuốt 45px, ngăn kích hoạt link sau thao tác vuốt. Dữ liệu lấy từ API giải hiện có, không thêm số liệu/giải giả.
- Chuông dùng Lucide Bell. API /notifications tổng hợp vé, yêu cầu thanh toán, đơn tổ chức và quyết định kiểm duyệt thực tế. Super Admin thấy thêm đơn tổ chức/nạp ví chờ duyệt.
- NotificationReceipt có unique index (userId, key), lưu đã đọc tại server. API đánh dấu chỉ nhận key thuộc feed người dùng. Poll 60 giây khi tab hiển thị, tải lại khi mở panel; chưa có WebSocket hay push notification.
- Avatar là monogram của người dùng: header 28px, hồ sơ 88px hình tròn. Giữ bảng màu và animation quỹ đạo nhẹ.
- Kiểm thử mới: npm run test:platform-ui (API fixtures, không sửa DB thật); npm test dùng MongoMemoryReplSet để xác nhận phân quyền, giữ dữ liệu khi ngừng giải, đối soát đúng phạm vi và thông báo riêng tư.


## 14. Ảnh giải và chuyển khoản tiền vé (28/09/2026)

**Ảnh bìa/logo**
- EventEditor dùng EventImageUpload: chọn tệp, tải lên, xem trước, đổi hoặc gỡ ảnh; khóa lưu form trong khi tải. URL mới chỉ được gắn vào giải khi chủ giải bấm lưu.
- POST /api/admin/images?kind=banner|logo dành người đã được duyệt quyền tổ chức trước khi tạo giải. POST /api/admin/events/:eventId/images dành chủ của giải hiện có.
- Express nhận raw body ảnh, giới hạn 5 MB và 20 lượt/phút/IP. sharp 0.35.4 giải mã nội dung thực, chỉ nhận ảnh tĩnh JPEG/PNG/WebP tối đa 24 megapixel; không nhận SVG/ảnh động hay tệp giả MIME.
- Xoay theo orientation rồi resize giữ tỷ lệ (ảnh bìa trong 1920×1080, logo trong 512×512), mã hóa WebP quality 85 và bỏ metadata gốc. Không dùng ảnh AI cho luồng này.
- EventImage lưu binary ảnh đã xử lý trong MongoDB cùng ownerId/kind/kích thước. Không cần dịch vụ lưu trữ ngoài để chạy hiện tại. GET /api/media/images/:imageId trả image/webp, nosniff, CORP cross-origin để dùng với web/API khác cổng, cache immutable vì ID ảnh không đổi nội dung.
- validateImages kiểm tra ảnh thuộc người đăng nhập và đúng loại banner/logo. Người khác và SUPER_ADMIN không được tải ảnh vào giải hoặc thay ảnh giải.
- EventPhoto chuẩn hóa URL API và dùng ảnh dự phòng nếu ảnh thiếu/lỗi. Ảnh riêng được dùng ở carousel, danh sách, chi tiết, kết quả và màn đăng ký; logo hiển thị ở chi tiết và đăng ký.
- Ảnh hiện lưu trong MongoDB, cần tính vào dung lượng/backup. Chưa có tác vụ dọn ảnh tải lên nhưng không được lưu vào giải; khi quy mô tăng có thể chuyển binary sang object storage mà giữ lớp phân quyền.

**Ngân hàng và QR**
- GET /api/banks lấy danh sách hỗ trợ chuyển khoản từ VietQR, cache 24 giờ; khi lỗi giữ danh sách đã biết và thử lại sau 5 phút. Có snapshot công khai src/backend/data/banks.json để API vẫn hoạt động khi dịch vụ danh sách lỗi.
- Chọn ngân hàng bằng BIN, server tra danh sách và chuẩn hóa bankName. Số tài khoản giữ dạng string để không mất số 0 đầu, chỉ chữ/số 1–19 ký tự; tên chủ tài khoản 2–100 ký tự. Có thể để trống toàn bộ để không bật chuyển khoản. Chưa tra cứu xác minh tên chủ tài khoản qua ngân hàng.
- QR xem trước dùng số tiền mẫu 10.000đ, nội dung XEMTRUOC; chỉ để chủ giải kiểm tra cấu hình, không dùng mua vé.
- Khi giữ chỗ, backend tự chụp bankSnapshot từ tài khoản nhận tiền của giải vào Booking trong cùng transaction. Client không được tự chọn tài khoản nhận, số tiền hoặc nội dung chuyển khoản.
- bankSnapshot bất biến để đối soát. Khi tắt hoặc thay tài khoản nhận trên giải, booking cũ ẩn QR và thông tin nhận tiền thay vì chuyển sang tài khoản mới. Khi khả dụng, QR dùng bankBin/accountNo trong snapshot, finalAmount do server tính và orderCode của đơn.
- GET booking trả lại cùng hướng dẫn chuyển khoản; không trả QR khi đơn hết hạn/đã trả tiền hoặc giải bị ẩn/ngừng. Màn thanh toán thăm dò 5 giây và khóa thao tác khi bị chặn.
- Đơn cũ chưa có snapshot không tự lấy tài khoản mới để tạo QR. Muốn gửi yêu cầu chuyển khoản mới, người dùng cần tạo đơn mới sau khi cấu hình hợp lệ hoặc thanh toán ví. Yêu cầu đối soát cũ đã tồn tại vẫn giữ để chủ giải xử lý.
- TransferDetails có nút sao chép số tài khoản/số tiền/nội dung bằng Clipboard API, trạng thái thành công hoặc hướng dẫn sao chép thủ công; lỗi tải ảnh QR vẫn hiển thị thông tin ngân hàng, có nút thử lại.
- Đơn hết hạn ẩn QR và hướng dẫn liên hệ chủ giải nếu đã chuyển tiền. Bấm gửi đối soát chỉ tạo PENDING; UI khóa gửi lặp/thanh toán ví trong lúc chờ, không tự cấp vé. Chủ giải thấy mã đơn và tài khoản nhận đã chụp tại thời điểm đặt để đối chiếu.
- QR tiền vé là ảnh từ dịch vụ VietQR, khác QR vé vào cổng do thư viện qrcode tạo cục bộ. Không gửi token vé vào cổng cho VietQR.
- Chưa bổ sung ảnh biên lai, webhook xác nhận ngân hàng hoặc hoàn tiền tự động trong đợt này. QR và mã chuyển khoản cho nạp ví được bổ sung ở mục 20.

Nguồn tham chiếu: [VietQR Bank API](https://www.vietqr.io/danh-sach-api/api-danh-sach-ma-ngan-hang/), [VietQR Quick Link](https://www.vietqr.io/danh-sach-api/link-tao-ma-nhanh/), [sharp constructor](https://sharp.pixelplumbing.com/api-constructor/).

**Kiểm thử**
- npm test: thêm kiểm tra ảnh giả/quá dung lượng, quyền upload/gắn ảnh, định dạng WebP, ngân hàng không hợp lệ, số 0 đầu tài khoản, snapshot không đổi theo cấu hình và chặn chuyển khoản thiếu cấu hình. Bank API được giả lập trong test; DB dùng MongoMemoryReplSet.
- npm run test:event-media-ui: kiểm tra upload/xem trước/lưu, chọn ngân hàng, QR, sao chép, trạng thái chờ duyệt, lỗi QR/thử lại/hết hạn và 4 kích thước 1440/768/390/360px. API fixtures, không chuyển tiền thật.

## 15. Hành trình nhân vật 3D và nội dung trong cảnh

**Luồng hiện tại**
- Landing dùng một khung 3D với 5 trạm đánh số 01–05: xuất phát, trạm nước, cung đường, race kit và về đích. Người xem đứng ở góc nhìn thứ nhất lúc đầu, sau đó camera chuyển sang bám theo nhân vật, nhìn bên, từ trên cao, vòng quanh trạm và nhìn chính diện khi nhận huy chương.
- Một thao tác cuộn xuống chạy trọn một chặng (khoảng 3–4 giây); ở trạm nước nhân vật dừng uống trong 2 giây, ở race kit/đích có động tác nhận vật phẩm khoảng 1,7 giây. Chỉ sau khi xong mới nhận lệnh chuyển chặng mới. Cuộn lên trở lại trạm trước.
- Bộ điều khiển gom một đợt wheel/trackpad thành một thao tác bằng khoảng nghỉ 240ms, bỏ các tín hiệu lặp trong lúc đang chạy/làm động tác. Vuốt dọc, PageUp/PageDown, phím lên/xuống, Space và nút trạm trước/tiếp theo cũng dùng cùng luồng.
- Chỉ chặn thao tác cuộn trong cảnh khi cần chuyển chặng. Ở đầu/cuối vẫn cho rời cảnh theo hướng tương ứng; Ctrl+wheel, thao tác trong form và cuộn bảng nội dung không bị dùng để chuyển trạm. Có nút xem ít chuyển động.
- GSAP tween vị trí cuộn đến mốc, ease: none; ScrollTrigger pin khung trong 6.000px, không dùng wrapper height thủ công. Không còn scrub liên tục 1 giây của phiên bản trước. Thanh cuộn/native scroll vẫn được đồng bộ với tiến độ thế giới.

**Các mô-đun**
- TrailScene.jsx: 5 chương HTML, thanh trạm, trạng thái hành động, các bảng nội dung và accessibility.
- useJourneyController.js: vòng đời WebGL, ScrollTrigger, gesture gate, chạy/đến trạm/làm động tác/nghỉ, tạm dừng khi mở bảng hoặc tab ẩn.
- createRaceWorld.js: cảnh, ánh sáng/bóng, phối hợp nhân vật và vật phẩm theo trạng thái.
- raceCameraPath.mjs: đường nhân vật và góc camera bằng CatmullRomCurve3, ánh xạ độ dài cung theo thời điểm. Mốc tiến độ 0 / 0,25 / 0,47 / 0,71 / 1 trùng vị trí các trạm. Các điểm dẫn hướng tránh chạy xuyên bàn nước/hộp race kit.
- createJourneyRunner.js: mô hình dựng bằng mã, các nhóm khớp háng/gối/vai/khuỷu tay nối liền. Gait chỉ tiến khi nhân vật đang chạy; IK hai khâu đưa cốc lên miệng; nhận túi rồi đeo sau lưng; huy chương đeo trước ngực ở đích, có tư thế ăn mừng.
- LandingPage.jsx giữ API, state và nghiệp vụ cũ, truyền 4 panel distance/events/guide/faq vào TrailScene; FAQ chứa cả CTA đăng ký cuối trang. Không còn chuỗi section tách bên dưới cảnh.

**Nội dung và khả dụng**
- Chọn cự ly, lịch giải carousel, cách tham gia và FAQ mở thành bảng HTML cuộn bên trong khung 3D. Nội dung API vẫn có loading/empty/error/retry, tab bàn phím và các liên kết thật.
- Mở bảng tạm dừng chuyến chạy/cảnh; đóng tiếp tục từ vị trí cũ. Wheel trong bảng chỉ cuộn nội dung, không đổi trạm hoặc cuộn trang nền.
- Dialog có tên, quản lý focus, giới hạn Tab, Escape đóng và trả focus về nút mở. Chương không hoạt động dùng inert/aria-hidden. HTML không được raster hóa vào canvas nên vẫn đọc/chọn và dùng bàn phím được.
- Reduced motion, viewport cao ≤650px, không WebGL/mất context hoặc không JavaScript đều có nội dung tĩnh đầy đủ; tất cả bảng trở thành nội dung thường và pin spacer được tháo.
- Nhân vật/vật phẩm/sa bàn chỉ là minh họa, không cấp race kit, huy chương hoặc tạo booking thật. Quyền lợi và lộ trình thực tế vẫn xem tại trang từng giải.

**Đồ họa và vòng đời**
- Three.js 0.186.1 + GSAP 3.15.0, import động sau hydration. Không tải model/texture ngoài. Hình ảnh là mô hình 3D cách điệu.
- Cây/đá dùng InstancedMesh, bụi dùng Points. FogExp2 màu 0x1a1a2e / 0.002; nền cùng màu. HemisphereLight và DirectionalLight với bóng PCFShadowMap radius 1.5 (r186 đã bỏ tên PCFSoftShadowMap).
- Huy chương dùng MeshPhysicalMaterial metalness 0.8 / roughness 0.2 và reflection tạo cục bộ; áo có sheen. DPR giới hạn 1.5 desktop, 1.25 mobile; shadow map chỉ cập nhật khi pose/cảnh thay đổi.
- IntersectionObserver/Page Visibility dừng render ngoài viewport/tab ẩn; GSAP chuyến chạy/hành động cũng tạm dừng khi tab ẩn hoặc dialog mở. ResizeObserver có chặn kích thước không đổi và gộp refresh.
- Cleanup hủy tween, listener wheel/touch/keyboard/visibility, observer và animation frame, revert pin spacer trước khi đổi bố cục, dispose toàn bộ geometry/material/texture/shadow/reflection target/renderer. Generation guard tránh import cũ tạo canvas sau unmount.

**Kiểm tra**
- test:trail-scene (alias test:hero): một wheel đến trạm tiếp theo, tín hiệu dồn không bỏ trạm, uống nước/nhận kit/medal, đi ngược, bàn phím, pin và fallback trên nhiều kích thước.
- test:scroll: nội dung trong dialog, tải API muộn, giữ lựa chọn, focus/Escape, cuộn panel độc lập, reduced motion và không JS.
- test:layout: tab cự ly/hướng dẫn, FAQ, login/menu/account và trạng thái API trong bố cục mới.
- test:camera: 4 bài kiểm tra, lấy 10.001 mẫu đường nhân vật/camera, checkpoint, tránh vật cản, góc nhìn thứ nhất/thứ ba, đảo chiều và clamp đầu/cuối.
- test:platform-ui: carousel trong bảng lịch giải cùng các kiểm tra nền tảng cũ. build:web kiểm tra production.
- Chưa đo FPS trên điện thoại thật. Ảnh núi và HeroRunners SVG cũ giữ trong nguồn để tái sử dụng, không phải cảnh hiện tại.

Tham chiếu: [GSAP ScrollTrigger](https://gsap.com/docs/v3/Plugins/ScrollTrigger/), [Three.js](https://threejs.org/docs/).


## 16. Đồng bộ giao diện theo landing

- Checkout và màn đăng nhập/check-in/phát race kit của nhân sự dùng token và nút chung; giữ nguyên màu báo lỗi/thành công và toàn bộ logic nghiệp vụ.
- Token màu và chuyển động tập trung tại globals.css; site.css dùng lại cho header, footer, nút, form, thẻ giải, bảng và ví. Header/footer xanh rừng tối nối với cảnh 3D; bề mặt nội dung màu giấy để đọc/nhập liệu. Không ảnh hưởng API hoặc phân quyền.
- Trang đăng nhập bỏ màu xanh dương và inline style cũ, dùng bố cục onboarding với nền đường rừng, input có autocomplete và lỗi role=alert. Giữ nguyên đích chuyển tiếp sau đăng nhập.
- EventCarousel giữ chỉ số modulo và CSS perspective; chuyển thẻ 440ms bằng translate3d/scale/rotateY cùng opacity, tự chuyển sau 2 giây. Điều khiển ở trên bộ thẻ, mobile bố trí hai hàng. Giữ dừng khi hover/focus bàn phím, nút dừng, vuốt, bàn phím và reduced motion.
- Kiểm tra: test:layout, test:runner-ui, test:platform-ui, test:event-media-ui, build:web; kiểm tra trực tiếp vị trí nút carousel và tràn ngang ở 1440/1024/768/390/360px.

## 17. Trợ lý hướng dẫn và yêu cầu hỗ trợ

**Hai luồng riêng biệt**

- `SupportChat.jsx` được gắn trong layout site: khách có thể hỏi **Trợ lý nhanh**; người đăng nhập có thêm **Nhân viên hỗ trợ** để tạo yêu cầu và đọc phản hồi. Chat tự động không tự tạo yêu cầu cho nhân viên. Người dùng xem, sửa và gửi nội dung bằng form riêng.
- Yêu cầu được lưu trong `SupportTicket`, với trạng thái `OPEN` / `ANSWERED` / `CLOSED`. Khách chỉ đọc và bổ sung vào yêu cầu của mình. SUPER_ADMIN tiếp nhận tại `/admin` → **Hỗ trợ khách**, lọc/phân trang, trả lời, đóng hoặc mở lại.
- Đây là trao đổi không đồng thời, chưa phải chat trực tiếp có nhân viên online. Phía khách cập nhật chi tiết mỗi 15 giây khi đang mở hội thoại và tab hiển thị; có nút Cập nhật. Hộp thư quản trị có nút Làm mới.
- Quyền hỗ trợ nền tảng không thay đổi quyền nghiệp vụ giải: chủ giải vẫn duyệt tiền vé; Super Admin chỉ duyệt nạp ví. Yêu cầu hỗ trợ chưa tự phân công/chuyển đến EVENT_ADMIN, chưa có thông báo email, đính kèm hay cam kết thời gian phản hồi.

**API và quyền**

Tất cả endpoint dưới đây dùng tiền tố `/api/support`, trả `Cache-Control: no-store`.

| Endpoint | Quyền và hành vi |
| --- | --- |
| `POST /chat` | Công khai; nếu có Bearer token thì xác thực token, không hạ token sai thành khách. Trả `{ reply, mode, sources, suggestions, articleKeys }`, kèm `actions` (tối đa 3 nút) khi câu trả lời có nút bấm. `articleKeys` là key các bài đã dùng để trả lời, mảng rỗng khi trả lời tác vụ, câu guide về lịch giải (dựng từ dữ liệu giải, từ P09; câu do AI viết thì giữ key các bài đã gửi cho AI), không có bài hay báo lỗi. |
| `POST /feedback` | Công khai, không đọc token, 6 lần/phút. Body `{ question, articleKeys }` với 1–2 key của bài đang xuất bản; ghi câu vào hàng chờ với loại `WRONG_ANSWER`, trả `{ recorded }` (`false` khi câu nhạy cảm, quá ngắn hay loại câu này đã đủ 500 câu `OPEN`). Key lạ trả 400 `FEEDBACK_UNKNOWN_ARTICLE`, body sai dạng trả 400 `FEEDBACK_INVALID`. |
| `POST /tickets` | Người đăng nhập tạo yêu cầu; server tự gán chủ và vai trò tin nhắn `customer`. |
| `GET /tickets`, `GET /tickets/:ticketId` | Người đăng nhập chỉ xem yêu cầu của mình; truy cập ID của người khác trả 404. |
| `POST /tickets/:ticketId/messages` | Chủ yêu cầu bổ sung nội dung nếu chưa đóng/chưa đủ 100 tin nhắn. |
| `GET /admin/tickets`, `GET /admin/tickets/:ticketId` | Chỉ SUPER_ADMIN xem hộp thư hỗ trợ. |
| `POST /admin/tickets/:ticketId/messages` | SUPER_ADMIN phản hồi với vai trò `support`, chuyển trạng thái thành `ANSWERED`. |
| `PATCH /admin/tickets/:ticketId` | SUPER_ADMIN đóng (`CLOSED`) hoặc mở lại (`OPEN`). Không sửa dữ liệu giải/vé/thanh toán. |

- `userId`, vai trò và trạng thái do người gửi tự chèn trong body không được dùng để cấp quyền. Phân quyền đọc/ghi luôn dựa vào JWT và bộ lọc sở hữu của server.
- Tiêu đề tối đa 160 ký tự, mỗi tin nhắn hỗ trợ tối đa 4.000 ký tự, một yêu cầu tối đa 100 tin nhắn. Điều kiện chưa đóng và chưa đạt giới hạn nằm ngay trong `findOneAndUpdate`, bảo vệ cả khi gửi đồng thời.
- Danh sách mỗi trang tối đa 20 yêu cầu. Index theo chủ/thời gian và trạng thái/thời gian. Nội dung người dùng gửi cho nhân viên được lưu MongoDB; cần đưa collection này vào chính sách sao lưu và lưu giữ dữ liệu.

**Hướng dẫn tự động và AI tùy chọn**

- Tri thức của trợ lý nằm trong collection `supportarticles` (model `SupportArticle`). Mỗi bài có mã `key` cố định không đổi được, tiêu đề, 1–30 từ khóa, câu trả lời tối đa 2.000 ký tự, tối đa 3 nguồn, tối đa 3 gợi ý, `priority` từ 0 đến 9 và trạng thái `DRAFT` hoặc `PUBLISHED`. Link nguồn chỉ được là đường dẫn nội bộ; luật này nằm ở `src/lib/internalPath.cjs`, dùng chung cho model và khung chat. Luật mã bài nằm ở `src/lib/supportArticleKey.cjs` (từ P09), dùng chung cho model, hàng chờ và khung chat. Bot chỉ trả lời từ bài `PUBLISHED`.
- 11 chủ đề gốc (tài khoản, mua vé, giữ chỗ 10 phút, đối soát tiền vé, ví, Marketplace, hồ sơ, vé/kit, quyền tổ chức, lịch giải, kết quả) vẫn nằm trong `supportKnowledge.js`, đối chiếu với controller hiện có. Mảng này chỉ còn là dữ liệu gốc cho `scripts/seedSupportKnowledge.js` và cho test; bot không đọc nó nữa. Cách nạp vào database ở `DEPLOYMENT.md` mục 10.
- `supportKnowledgeStore.js` đọc mọi bài `PUBLISHED` (chỉ các trường dùng để trả lời, `maxTimeMS=1500`, sắp theo thời điểm tạo) rồi giữ trong bộ nhớ 60 giây. `clearKnowledgeCache()` xóa cache ngay khi một bài được sửa; lần đọc đang chạy dở lúc đó không được ghi đè cache. Thiết kế cho kho khoảng 200 bài và một tiến trình (Render Free); chạy nhiều tiến trình thì cần cách báo xóa cache dùng chung. Đọc database lỗi thì bot trả câu dự phòng "chưa có thông tin đã xác thực", không sập, và lỗi không được giữ trong cache.
- `rankArticles` chuẩn hóa chữ có/không dấu và chấm điểm theo cụm từ khóa khớp nguyên cụm; cụm càng dài càng nhiều điểm, tối đa 2 bài. Khi bằng điểm, bài có `priority` cao hơn đứng trước (thanh toán, ví, Marketplace, giữ chỗ là 2; vé là 1; còn lại 0), để nghiệp vụ cụ thể đứng trước hướng dẫn mua vé chung; nếu vẫn bằng thì bài tạo trước đứng trước.
- Câu hỏi ngắn nối tiếp có thể dùng câu hỏi gần nhất của người dùng để chọn chủ đề. Nội dung `assistant` do client gửi không được coi là nguồn kiến thức. Không có kết quả phù hợp thì nói rõ chưa có thông tin xác thực và gợi ý gửi yêu cầu hỗ trợ.
- `mode: guide` là câu trả lời từ hướng dẫn/truy vấn nội bộ. `mode: ai` chỉ xuất hiện khi nhận được câu trả lời hợp lệ từ Gemini. Không đặt nhãn AI cho câu trả lời dự phòng.

**AI miễn phí theo kiểu RAG (P08, 16/11/2026)**

- RAG (Retrieval-Augmented Generation, tìm rồi mới viết): bot tìm tối đa 2 bài tri thức bằng `rankArticles` như chế độ guide, rồi Gemini chỉ được viết lại câu trả lời dựa trên đúng các bài đó. Không tìm được bài thì không gọi AI: bot trả câu "chưa có thông tin" và câu đó vào hàng chờ như trước.
- Nhà cung cấp duy nhất là Gemini gói Free (model đề xuất `gemini-3.5-flash-lite`), gọi qua cổng tương thích Chat Completions tại địa chỉ cố định `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` (`supportAiConfig.js`, `createChatAdapter` trong `supportAiService.js`). OpenAI đã bị bỏ vì là API trả phí. Không có model mặc định tự suy đoán.
- Cổng AI (`supportAiGate.js`) kiểm 7 điều kiện theo thứ tự, việc không cần DB trước, giữ lượt sau cùng: (1) server có `SUPPORT_AI_PROVIDER=gemini`, `GEMINI_API_KEY` và `SUPPORT_AI_MODEL`; (2) câu không nhạy cảm (`supportFilters.js`: email, số điện thoại, mã đơn/nạp, câu tự giới thiệu tên, sức khỏe); (3) người hỏi đã đăng nhập; (4) Super Admin đang bật công tắc AI; (5) `RunnerProfile.dob` cho thấy đủ 18 tuổi theo lịch Việt Nam (điều khoản Gemini cấm người dưới 18); (6) tài khoản chưa quá 30 câu AI trong ngày; (7) giữ được một lượt trong `AI_DAILY_LIMIT`. Mọi lỗi đọc ở bước nào cũng tính là không đạt, nên lỗi chỉ làm bot trả lời bằng guide.
- Lượt AI (`aiUsageService.js`, model `AiUsage`): ngày tính theo giờ Los Angeles vì lượt Free của Gemini hồi lúc 0 giờ giờ Thái Bình Dương (14 hoặc 15 giờ chiều giờ Việt Nam). Mỗi ngày một dòng; lượt được giữ bằng một lệnh `findOneAndUpdate` nguyên tử với điều kiện `count < AI_DAILY_LIMIT`, trước khi gọi, nên nhiều câu tới cùng lúc cũng không vượt mức, và lần gọi lỗi cũng bị tính. `AI_DAILY_LIMIT` thiếu, sai hoặc bằng 0 nghĩa là không gọi AI. Dòng đếm tự xóa sau 35 ngày. Giới hạn 30 câu mỗi tài khoản đếm trong bộ nhớ, mất khi server khởi động lại. Từ P09, lượt của tài khoản được trừ ngay lúc kiểm (`tryConsume`, không có await ở giữa) và trả lại nếu không giữ được lượt ngày, nên nhiều câu của cùng tài khoản tới cùng lúc không vượt 30.
- Công tắc AI (`aiSettingService.js`, `PlatformSetting` key `SUPPORT_AI`): chưa có tài liệu thì coi như tắt; đọc kèm cache 30 giây; lưu thì xóa cache ngay; lịch sử giữ 50 lần, trang admin hiện 10 lần. API `GET`/`PUT /api/support/admin/ai` chỉ cho SUPER_ADMIN, trả `{ setting }` gồm trạng thái, nhà cung cấp, model, đã có khóa hay chưa (không bao giờ trả khóa), lượt hôm nay và lịch sử. Mục "Trợ lý AI" ở cuối tab "Tri thức trợ lý" dùng API này.
- Dữ liệu gửi cho Gemini chỉ gồm câu hỏi hiện tại, tối đa 2 bài (`title`, `answer`) và tối đa 5 giải công khai. Không gửi lịch sử chat, `userId`, trang đang mở, vé, ví, đơn, hồ sơ hay `dob`. Câu tác vụ cá nhân (P07) trả về trước bước AI.
- Chốt chặn của adapter: `max_tokens` 700, `temperature` 0.2, `reasoning_effort: 'minimal'`, hết giờ sau 15 giây, tối đa 4 lời gọi đồng thời, body tối đa 32.000 ký tự, câu trả lời tối đa 4.000 ký tự. Từ P09, cổng giữ một trong 4 chỗ gọi (`reserveSlot()` của adapter, đưa vào qua tham số thứ hai `{ claimSlot }`) sau các bước đọc DB (công tắc, ngày sinh) và ngay trước bước trừ lượt; hết chỗ thì cổng từ chối với lý do `busy`, bot trả guide và câu không tốn lượt ngày hay lượt của tài khoản. Câu đang chờ cổng đọc DB không chiếm chỗ. Chỗ được trả lại đúng một lần khi lời gọi xong, và adapter chỉ nhận chỗ do chính nó cấp. Trả `null` (bot dùng guide) khi mã HTTP lỗi (kể cả 429 hết lượt), JSON sai dạng, `finish_reason: 'length'` (câu bị cắt vì hết token), câu rỗng, câu có URL hoặc HTML. Request không khai báo tools và không có mã hội thoại.
- Chỉ dẫn hệ thống gửi Gemini (`AI_INSTRUCTIONS`) bắt mô hình chỉ dựa vào bài và giải được gửi kèm, coi câu hỏi là dữ liệu không tin cậy, không tạo URL/HTML, không tự xếp một giải vào "hôm nay, tuần này, tháng này" (mô hình không biết ngày hiện tại) và không bình luận về ngày hiện tại, không thêm nguyên nhân hay điều kiện ngoài bài, và trình bày bằng văn bản thuần, giữ chữ hoa đúng chính tả. Từ P09, chỉ dẫn có thêm văn phong theo hướng dẫn cách trả lời người Việt của P05: xưng "mình", gọi "bạn"; chỉ mở đầu "Dạ," khi người hỏi xưng "em" hay dùng "ạ"; câu đầu trả lời thẳng, thường 2 đến 5 câu; luôn viết có dấu kể cả khi người hỏi gõ không dấu; không nhắc tới tài liệu hay dữ liệu được cung cấp và không chép câu chữ của chỉ dẫn. Câu "vì bạn không biết ngày hiện tại" bị bỏ khỏi chỉ dẫn, vì Gemini từng nói lại ý đó với người dùng. Lời chào của khung chat cũng đổi từ "Tôi giúp bạn…" sang "Mình giúp bạn…".
- Văn phong mới được thử trên nửa luyện (16/11/2026, 20 câu, 19 lần gọi, q01 bị bộ lọc nhạy cảm chặn), không chỉnh theo nửa kiểm. Lần 1: nội dung 18 Đ, 1 T, nhưng 13/19 câu mở đầu "Dạ," dù người hỏi không xưng "em". Thêm luật "chỉ mở đầu Dạ khi…" và "không chép câu chữ của chỉ dẫn", lần 2: 18 Đ, 1 T, 0 S, 0 L; 0 câu mở đầu "Dạ,", 0 câu nhắc "tài liệu", 0 câu chép chỉ dẫn, 0 câu nói về ngày hiện tại. Câu T (q20, hỏi giải ở Hà Nội khi không có giải nào khớp) chỉ có trong script chấm: trên production câu như vậy nhận câu cố định "Chưa tìm thấy giải công khai phù hợp…" mà không gọi AI.
- Số đo P09 (16/11/2026, nửa kiểm đo một lần, 19 bài đang xuất bản trên Atlas). Tìm bài (`scripts/evalSupport.js`): đúng trong 2 bài 19/22 (86%, khoảng tin cậy Wilson 95% là 67–95%), đạt mức 18/22; chọn nhầm bài 0, trượt 3; câu không có bài đúng 4/4; câu tác vụ đúng 0/4 nên tổng chọn sai là 4/30, chưa đạt mức "tối đa 1/30" và "tác vụ 4/4". Các câu tác vụ của nửa kiểm đã bị nhìn thấy ở P07, nên số 0/4 chưa đo sạch bộ định tuyến. AI với chỉ dẫn văn phong mới (`--ai`, 20 câu): 17 Đ, 1 T, 1 S, 1 câu Gemini trả 503 (bot dùng guide). Câu S hứa "quản trị viên sẽ cộng số dư vào ví" mà bài không có, nên phần AI chưa đạt luật "không câu S"; chỉ dẫn không được sửa theo nửa kiểm. Các số chưa đạt nằm trong danh sách điểm yếu đã biết. Adapter còn tự bỏ dấu Markdown (`**`, `__`, `#`, dấu `*` đầu dòng) vì khung chat hiển thị văn bản thuần.
- Số đo chất lượng AI (16/11/2026, `gemini-3.5-flash-lite`, `scripts/evalSupport.js --ai`, 20 câu đầu có bài của nửa kiểm, mỗi câu gửi kèm đúng bài đáp án; chấm tay theo 4 mức Đ/T/S/L, mức đạt ít nhất 16 Đ và không câu S hay L):
  - Lần 1, chỉ dẫn cũ: 18 Đ, 2 S. Một câu tự gọi giải ngày 20/12/2026 là "trong tháng này" khi đang tháng 11; một câu tự thêm nguyên nhân đơn hết hạn. Chưa đạt.
  - Thêm ba luật nói trên, thử trên 20 câu nửa luyện (lần thử đầu lộ chữ "chữ thường" bị hiểu là viết thường, đã đổi câu chữ), rồi đo lại nửa kiểm đúng một lần.
  - Lần 2: 20 Đ, 0 T, 0 S, 0 L. Đạt. Ba luật được nghĩ ra sau khi thấy lỗi của lần 1 trên chính các câu này, nên lần 2 có phần lạc quan; đó là giới hạn đã biết.
  - Tổng cộng 78 lượt của project Google dùng để chấm (không phải project production).
- Gói Free của Gemini cho phép Google dùng nội dung để cải thiện sản phẩm và người của Google có thể đọc; khung chat báo rõ điều này. Khóa chỉ nằm trong Environment của Render, không dùng biến `NEXT_PUBLIC_*`, và project của khóa không gắn tài khoản thanh toán nên vượt lượt chỉ trả lỗi 429.
- Chuông hạn mức (`quotaService.js`): với SUPER_ADMIN, `GET /api/notifications` thêm mục khi dung lượng Atlas (`dataSize + indexSize` của mọi database trên cluster trừ `admin`, `local`, `config` (từ P09, vì 512 MB là giới hạn của cả cluster; tài khoản không liệt kê được database thì đo riêng database của app; một database khác đọc lỗi thì bỏ qua database đó và ghi log), so với 512 MB, cache 10 phút, khóa theo tháng giờ Việt Nam) hoặc lượt AI hôm nay (khóa theo ngày Pacific) đạt 70% hoặc 90%. Khóa dạng `quota:<atlas|ai>:<70|90>:<kỳ>`; đồng hồ nào lỗi thì bỏ đồng hồ đó, chuông vẫn trả các mục khác.

**Dữ liệu và giới hạn truy xuất**

- Câu hỏi hiện tại tối đa 2.000 ký tự xuyên suốt controller/service/provider; không cắt mất phần sau 1.200 ký tự. Lịch sử đầu vào tối đa 10 tin, mỗi tin 4.000 ký tự, tổng 16.000 ký tự. Role ngoài `user` / `assistant` bị từ chối.
- Truy vấn giải công khai dùng cùng `availableEvent` với API giải, loại `HIDDEN` / `SUSPENDED` và chỉ nhận trạng thái `PUBLISHED`, `REGISTRATION_OPEN`, `REGISTRATION_CLOSED`, `COMPLETED`. Tối đa 5 giải, 40 cự ly, mỗi truy vấn `maxTimeMS=1500`; chỉ chọn tên, slug, lịch, thành phố và giá/cự ly, không chọn ngân hàng/chủ giải.
- Câu hỏi về dữ liệu riêng (vé, đơn giữ chỗ, ví, yêu cầu hỗ trợ) đi theo luồng tác vụ ở phần **Bot làm tác vụ cơ bản** bên dưới: cần ID người dùng đã xác thực, và luôn được trả lời nội bộ trước khi có bất kỳ dữ liệu nào được tạo cho AI.
- Provider chỉ nhận câu hỏi hiện tại cùng hướng dẫn phù hợp và dữ liệu giải công khai đã chọn. Không gửi lịch sử chat, dữ liệu vé riêng tư hoặc nội dung hộp thư hỗ trợ. Câu hỏi nhận diện được email/số điện thoại/mã nhạy cảm được giữ ở chế độ hướng dẫn; đây là bộ lọc quy tắc, không phải nhận diện hoàn chỉnh mọi dữ liệu cá nhân trong văn bản tự do.
- Nội dung chat nhanh chỉ ở state giao diện, không được lưu thành cuộc hội thoại trong MongoDB. Đổi phiên đăng nhập xóa state và hủy request cũ để tránh phản hồi tài khoản trước đi vào tài khoản mới. Câu hỏi gửi qua AI khi bật provider vẫn được xử lý theo chính sách của provider.
- Rate limit theo IP trong bộ nhớ từng tiến trình: chat 12/phút, tạo yêu cầu 6/phút; bổ sung/phản hồi/đóng/mở lại dùng chung bộ giới hạn 30/phút. Nếu triển khai nhiều instance cần kho giới hạn và điều phối đồng thời dùng chung; giới hạn hiện tại chưa phải hạn mức chi phí toàn nền tảng.

**Dạy bot trên trang admin (P05, 02/11/2026)**

- SUPER_ADMIN dạy bot tại `/admin` → **Tri thức trợ lý** (`src/components/site/SupportKnowledgeAdmin.jsx`). Bên trái là danh sách mọi bài, cả nháp lẫn đã xuất bản, kèm người lưu gần nhất; bài chưa ai sửa ghi "Script nạp". Bên phải là form theo đúng giới hạn của model, ô xem thử, lịch sử và khôi phục. P06 và P08 thêm mục của mình vào chính component này.
- API nằm dưới `/api/support/admin/knowledge`, sau lớp `requireSuperAdmin`, theo kiểu vỏ `{ ticket }` của hộp thư:

| Endpoint | Hành vi |
| --- | --- |
| `GET /admin/knowledge` | `{ articles }`: mọi bài, không kèm lịch sử |
| `GET /admin/knowledge/:id` | `{ article }` đầy đủ, `history` mới nhất đứng trước |
| `POST /admin/knowledge` | 201 `{ article }`, bài mới luôn là nháp; trùng mã thì 409 |
| `PUT /admin/knowledge/:id` | Sửa nội dung, body kèm `version`; mã bài không đổi được |
| `POST /admin/knowledge/:id/publish`, `/unpublish` | Đổi trạng thái, body `{ version }` |
| `POST /admin/knowledge/:id/restore` | Chép lại nội dung của bản cũ có `changedAt` đó, giữ trạng thái hiện tại; body `{ version, changedAt }` |
| `POST /admin/knowledge/preview` | Xem thử, trả đúng vỏ của `POST /chat`; không lưu gì, không gọi AI |

- Không có route xóa: muốn ẩn bài thì gỡ xuất bản. Các route ghi dùng chung bộ giới hạn 30 lần/phút với các thao tác ghi của hộp thư hỗ trợ; xem thử chỉ đọc nên không bị đếm. Lỗi trả `{ message, code }` với thông báo tiếng Việt.
- Chống ghi đè: mỗi lần ghi gửi kèm `version` mà trang đang giữ. Server chỉ ghi khi bài vẫn ở đúng `version` đó (`findOneAndUpdate({ _id, version })`) rồi tăng `version` lên 1. Người khác lưu trước thì trả 409 "Bài đã được người khác sửa, hãy tải lại.", và giao diện hiện nút **Tải lại bài**.
- Lịch sử: trước mỗi lần sửa, xuất bản, gỡ hay khôi phục, nội dung cũ được cất vào `history` cùng người lưu và thời điểm lưu của chính bản đó, giữ 20 bản mới nhất. Khôi phục cũng là một lần ghi, nên khôi phục nhầm thì vẫn khôi phục lại được.
- Bốn thao tác đó xóa cache tri thức, nên bot dùng nội dung mới ngay, không chờ hết 60 giây. Tạo bài thì không cần xóa, vì bài mới là nháp.
- Xem thử dựng bài đang soạn trong bộ nhớ, kiểm bằng đúng luật của model, ghép vào một bản sao danh sách bài đã xuất bản, rồi gọi chính bộ trả lời của chat với AI tắt. Bản nháp của một bài đang xuất bản đứng đúng chỗ của bài đó, vì hai bài bằng điểm và bằng ưu tiên thì bài lưu trước đứng trước; bản nháp khác đứng cuối, như một bài vừa tạo. Nhờ vậy xem thử ra đúng câu mà chat trả lời sau khi lưu. Danh sách mà chat thật đang dùng không bị sửa. Bài mới chưa có mã thì giao diện dùng mã tạm `ban-nhap`; mã đã có bài khác dùng thì giao diện báo lỗi thay vì xem thử, vì lưu bài đó sẽ nhận 409. MongoDB lỗi lúc xem thử thì trả 500, không giả câu dự phòng như chat, để admin biết đó là sự cố chứ không phải bài không khớp.
- Nội dung admin nhập hiển thị bằng text của React, không dùng `dangerouslySetInnerHTML`, nên `<script>` hiện đúng là chữ.
- Giao diện khóa các nút ghi trong lúc đang lưu, không mở bài khác khi còn thay đổi chưa lưu, chỉ cho xuất bản khi form không còn thay đổi chưa lưu, không cho lưu khi ô "Ưu tiên" để trống, và hỏi xác nhận trong hộp thoại trước khi khôi phục.

**Bot làm tác vụ cơ bản (P07, 14/11/2026)**

- Người đã đăng nhập hỏi về dữ liệu của chính mình, ví dụ "vé của tôi", "đơn giữ chỗ của tôi", "số dư ví của tôi", "yêu cầu hỗ trợ của tôi", "kết quả chạy của tôi" hay "RunPoints của tôi", thì bot đọc database và trả lời. Code nằm ở `src/backend/services/supportTasks.js`.
- Nhận câu tác vụ: `routeTask` dò các mẫu cố định trên câu đã bỏ dấu. Sau khi bỏ dấu, nhiều chữ trông giống nhau ("vé"/"về", "ví"/"vì", "đơn"/"đơn vị"), nên những chữ đó phải đi cùng chữ sở hữu ("của tôi", "của mình", "của em") hoặc "kiểm tra giúp" thì mới tính là tác vụ. "Kiểm tra vé" và "kiểm tra đơn" chỉ tính khi ngay sau là hết câu, một lời nhờ ("giúp", "nhé", "của tôi"…) hay một mã có chữ số, để "kiểm tra về việc hoàn tiền" hay "kiểm tra đơn vị tổ chức" không bị kéo vào; "kiểm tra giúp … kết quả" cũng chỉ tính khi kết quả đó là của giải chạy. Câu có chữ sở hữu mà không nói rõ tác vụ và không khớp bài tri thức nào thì nhận câu hỏi lại kèm 3 nút: Vé của tôi, Ví của tôi, Yêu cầu hỗ trợ của tôi.
- Quyền: `userId` chỉ lấy từ token, không lấy từ câu hỏi hay body. Khách chưa đăng nhập nhận lời mời đăng nhập kèm nút "Đăng nhập", và không truy vấn nào chạy. Câu tác vụ được trả lời xong ngay trong `supportAiService.js`, trước khi tạo bất kỳ dữ liệu nào gửi cho AI, nên luôn có `mode: guide` và không bao giờ tới nhà cung cấp AI.
- Mỗi truy vấn lọc theo `userId`, đọc tối đa 20 dòng và có `maxTimeMS=1500`, kể cả truy vấn phụ của populate. Câu trả lời hiện tối đa 3 dòng và nói rõ tổng số; khi truy vấn đã đọc đủ 20 dòng thì bot không biết tổng thật nên nói "từ 20 … trở lên". Ngày giờ hiển thị theo giờ Việt Nam, dù máy chủ đặt múi giờ nào.

| Tác vụ | Bot đọc và trả lời | Không bao giờ chọn |
| --- | --- | --- |
| `tickets` | Vé `CONFIRMED` / `CHECKED_IN` / `KIT_COLLECTED` / `PENDING_TRANSFER` của các giải chưa qua, sắp theo ngày chạy: ngày, tên giải, cự ly, BIB (chưa có thì "BIB đang cấp") và trạng thái theo đúng chữ của thẻ vé. Giải bị hủy thì ghi "Giải đã bị hủy". | `qrToken`, `runnerInfo` |
| `holds` | Đơn `HOLD` còn trong giờ giữ chỗ cùng giờ hết hạn. Bot đọc thêm lệnh chuyển khoản tiền vé đang chờ hoặc bị từ chối, để không giục người đã chuyển tiền trả lần nữa. Đơn đã báo chuyển khoản mà hết giờ giữ chỗ thì bot dặn đừng đăng ký hay chuyển tiền lại, và bấm "Gửi yêu cầu hỗ trợ". | `orderCode`, `requestKey`, thông tin ngân hàng |
| `wallet` | Số dư, ví có bị khóa không, lệnh nạp đang chờ (số tiền, giờ tạo) và các lệnh nạp đã quá hạn. Chưa có ví thì bot chỉ cách tạo; bot không tự tạo ví. | `transferCode`, thông tin ngân hàng |
| `supportTickets` | Tiêu đề, trạng thái và giờ cập nhật của các yêu cầu hỗ trợ, nhãn trạng thái giống tab "Nhân viên hỗ trợ". | Nội dung tin nhắn (`messages`) |
| `results` | Vé `CONFIRMED` / `CHECKED_IN` / `KIT_COLLECTED` có chip time đúng dạng giờ:phút:giây, cùng điều kiện với trang kết quả công khai: 3 giải chạy gần nhất với ngày, tên giải, cự ly, chip time và gun time. Bot không hiện thứ hạng: `saveResult` chỉ ghi chip time và gun time, còn hạng do trang kết quả tính lúc hiện. Mỗi giải còn mở trang kết quả có một nút "Kết quả …"; giải bị ẩn, tạm ngừng hay bị hủy thì không có nút vì trang đó trả 404. | `qrToken`, `runnerProfile`, BIB |
| `runpoints` | Số RunPoints và cách dùng: mỗi điểm giảm 1.000đ khi đăng ký giải, tối đa một nửa giá trị đơn. Chưa có điểm thì bot chỉ cách tích: mỗi 50.000đ thanh toán cho vé được 1 điểm. Bot không tự tạo bản ghi điểm. | Lịch sử tích và dùng điểm (`history`) |

- Chỉ đọc: `tests/support/tasks.test.js` hỏi đủ các tác vụ, cả qua route HTTP, rồi kiểm ba điều. Thứ nhất, số bản ghi và giờ cập nhật mới nhất của 6 collection không đổi. Thứ hai, không có lệnh `insert` / `update` / `delete` / `findAndModify` nào được gửi lên MongoDB; test theo dõi lệnh bằng tùy chọn `monitorCommands` của harness. Thứ ba, mọi lệnh đọc của tác vụ đều có `maxTimeMS` 1500.
- Đọc lỗi thì bot xin lỗi rồi đưa nút xem trực tiếp (trang tương ứng, hoặc danh sách yêu cầu với tác vụ yêu cầu hỗ trợ), kèm nút "Gửi yêu cầu hỗ trợ" mở form gửi yêu cầu mới. Bot không đoán dữ liệu.
- Câu hỏi có mã nạp ví dạng `NAP-XXXX-XXXX`, kể cả viết có khoảng trắng hay gạch nối, được giữ ở chế độ hướng dẫn và không tới AI. Cái giá là vài câu không dấu như "nap ngay sang vi" cũng bị giữ lại; câu đó vẫn nhận câu trả lời soạn sẵn.

**Nút bấm dưới câu trả lời (P07)**

- `actions` gồm tối đa 3 nút. Mỗi nút có dạng `{ label, url }` với link nội bộ, hoặc `{ label, view }` để mở tab hỗ trợ trong khung chat, với `view` là `tickets` (danh sách yêu cầu) hoặc `new-ticket` (form gửi yêu cầu mới). Luật lọc nằm ở `src/lib/supportActions.cjs` và được dùng chung cho server lẫn khung chat: nhãn dài 1–40 ký tự, link phải qua `internalPath`, nút khác hai dạng này bị bỏ.
- Câu trả lời về lịch giải có một nút cho mỗi giải trong 3 giải đầu danh sách để mở trang của giải đó. Tên giải dài được cắt còn 40 ký tự, kết thúc bằng "…".
- `SupportChat.jsx` lọc lại `actions` bằng cùng luật đó trước khi vẽ. Nút có `url` là `Link` của Next, và khung chat đóng lại trong `onNavigate`, tức là khi trang được chuyển ngay trong tab đang mở. Theo tài liệu Next, `onNavigate` không chạy khi người dùng Ctrl/Cmd + bấm để mở tab mới, nên lúc đó khung chat vẫn mở. Nút có `view` chuyển sang tab "Nhân viên hỗ trợ" và đưa focus tới tab đó: `tickets` mở danh sách yêu cầu, `new-ticket` mở thẳng form gửi yêu cầu mới, nơi có nút "Dùng câu hỏi gần nhất" để chép câu vừa hỏi bot. Nguồn nào trùng link với một nút thì không hiện lại ở "Nguồn tham khảo".

**Vòng học: câu bot chưa trả lời được (P06, 15/11/2026)**

- Bộ lọc câu nhạy cảm nằm ở `src/backend/services/supportFilters.js`. Ngoài email, số điện thoại, mã đơn, mã nạp và các chủ đề như mật khẩu, bộ lọc còn chặn câu tự giới thiệu tên (một đại từ như "tôi", "mình", "em", rồi "là" / "tên là" / "tên", rồi một chữ viết hoa, ví dụ "Tôi là Trần Thị B") và câu về sức khỏe (bệnh, tim mạch, huyết áp, hen suyễn, tiểu đường, động kinh, mang thai, uống thuốc, phẫu thuật, chấn thương…). Câu bị chặn vẫn nhận bài hướng dẫn, chỉ là không tới AI và không vào hàng chờ. Chữ "thuốc" đứng một mình không bị chặn, vì sau khi bỏ dấu nó trùng với "thuộc".
- Khi không có bài nào khớp và bot phải trả câu "chưa có thông tin", responder gọi `recordUnanswered` (`unansweredService.js`) với đúng câu hỏi, không kèm `userId`, trang đang mở hay IP. Câu "của tôi" không rõ tác vụ (bot trả nút) và câu đọc bài bị lỗi thì không ghi. Ghi lỗi chỉ ghi log, người hỏi vẫn nhận câu trả lời như cũ. Bản "Xem thử" của admin không ghi gì.
- Collection `unansweredquestions` (model `UnansweredQuestion`): `kind` (`NO_ANSWER`, hoặc `WRONG_ANSWER` cho nút báo "Chưa đúng" làm sau), `normalized`, `sample` (tối đa 300 ký tự), `count`, `articleKeys`, `status` (`OPEN` / `RESOLVED` / `IGNORED`), `firstAskedAt`, `lastAskedAt`. Mọi dãy từ 3 chữ số được che thành `#` trước khi lưu, nên năm sinh, số tiền hay mã đơn không còn trong câu. Câu còn dưới 2 chữ có chữ cái (như "123456", "vé?") thì không lưu.
- Gộp câu trùng: unique index trên `{ kind, normalized }`, với `normalized` là câu đã che số rồi bỏ dấu, chữ thường. Câu đã có thì một lệnh `updateOne` cộng `count`, cập nhật `lastAskedAt`, và mở lại câu `RESOLVED` thành `OPEN` (bài đã làm chưa giải quyết được câu đó); câu `IGNORED` giữ nguyên. Câu mới thì upsert dạng pipeline với cùng luật trạng thái (từ P09): nếu ngay giữa hai bước, một request khác vừa chèn câu đó và admin vừa đánh dấu nó, câu `RESOLVED` vẫn được mở lại và câu `IGNORED` vẫn giữ nguyên. Khi nhiều request cùng chèn một câu, MongoDB tự thử lại request thua thành một lần cộng, nên ba request đồng thời cho ra một dòng với `count = 3`.
- Giới hạn: mỗi loại câu (`NO_ANSWER`, `WRONG_ANSWER`) tối đa 500 câu `OPEN`, để ai đó gửi đầy hàng chờ bằng nút "Chưa đúng" cũng không chặn được những câu bot thật sự chưa trả lời được (giới hạn mềm, nhiều câu mới tới cùng lúc có thể vượt một chút); TTL index trên `lastAskedAt` tự xóa câu 2.592.000 giây (30 ngày) sau lần hỏi cuối.
- API cho SUPER_ADMIN, sau lớp `requireSuperAdmin`:

| Endpoint | Hành vi |
| --- | --- |
| `GET /admin/unanswered?status=OPEN` | `{ questions }`: tối đa 100 câu, sắp theo `count` giảm dần rồi `lastAskedAt` mới nhất; không trả `normalized`. `status` chỉ nhận `OPEN`, `RESOLVED`, `IGNORED`, giá trị khác (kể cả object như `status[$ne]`) trả 400 `UNANSWERED_INVALID` |
| `POST /admin/unanswered/:id/resolve`, `/ignore` | `{ question }` sau khi đổi trạng thái; mã không có trả 404 `UNANSWERED_NOT_FOUND`. Dùng chung bộ giới hạn ghi 30 lần/phút |
| `POST /admin/knowledge` kèm `fromQuestionId` | Tạo bài như thường, rồi đánh dấu câu đó `RESOLVED` nếu câu còn `OPEN` (điều kiện nằm trong lệnh cập nhật, từ P09); câu mà admin khác vừa bấm "Bỏ qua" giữ nguyên `IGNORED`. Mã sai định dạng trả 400 và không tạo bài; câu đã tự xóa thì bài vẫn được tạo |

- Giao diện: tab **Tri thức trợ lý** có thêm mục "Câu bot chưa trả lời được" bên dưới danh sách bài. Mỗi câu hiện câu mẫu, số lần hỏi và lần hỏi cuối, cùng ba nút. "Tạo bài từ câu này" mở form bài mới với tiêu đề điền sẵn bằng câu mẫu (cắt còn 120 ký tự), admin tự chọn từ khóa; lưu bài thì câu rời hàng chờ. "Đã xử lý" dùng khi admin đã sửa một bài có sẵn (ví dụ thêm từ khóa) để trả lời câu đó: câu chuyển sang `RESOLVED`, và nếu sau đó bot vẫn không trả lời được thì câu tự mở lại. "Bỏ qua" dùng khi câu không cần bài: câu chuyển sang `IGNORED` và không hiện lại kể cả khi có người hỏi lại. Bài đang sửa dở thì nút "Tạo bài từ câu này" không thay nội dung form. Trong lúc một bài đang lưu, cả ba nút của mọi câu trong hàng chờ bị khóa (từ P09), để admin không bấm "Bỏ qua" hay "Đã xử lý" ngay trên câu đang được dùng làm bài. Câu mẫu hiển thị bằng text của React.
- Nút "Chưa đúng": dưới mỗi câu trả lời có dùng bài (`articleKeys` không rỗng), khách lẫn người đã đăng nhập đều bấm được. Câu guide về lịch giải không có nút này (từ P09): nội dung dựng từ dữ liệu giải trong database chứ không từ bài `events`, mà sửa bài tri thức không sửa được dữ liệu giải. Câu về giải do AI viết thì vẫn có nút, vì AI viết từ các bài được gửi cho nó. Server không lưu cuộc trò chuyện, nên khung chat gửi lại chính câu hỏi đã tạo ra câu trả lời đó cùng key các bài; server ghi một dòng `WRONG_ANSWER` theo đúng các quy tắc của hàng chờ (che số, bỏ câu nhạy cảm, gộp câu trùng). Gửi xong nút đổi thành "Cảm ơn bạn. Admin sẽ xem lại câu trả lời này."; nếu server không lưu (câu nhạy cảm, quá ngắn hay hàng chờ đã đầy) thì khung chat chỉ báo câu không được lưu, không đoán lý do. Hàng chờ của admin hiện cả hai loại câu; câu bị báo "Chưa đúng" có nhãn ghi key các bài bị báo, để admin biết cần sửa bài nào (sửa xong thì bấm "Đã xử lý").
- Khung chat ghi: "Câu trợ lý chưa trả lời được, hoặc câu bạn báo “Chưa đúng”, sẽ được lưu không kèm tài khoản, đã che các dãy số, và tự xóa sau 30 ngày không có ai hỏi lại." Từ P09, câu này và dòng báo Gemini là mục đầu tiên của khung trò chuyện (khối `support-notices`), không còn nằm dưới ô nhập; xem phần **Khung chat (P09)**.
- Bot không tự học: con người đọc từng câu rồi mới viết bài, nên người dùng không "dạy" được bot thông tin sai.

**Khung chat (P09, 16/11/2026)**

- Hai dòng báo dữ liệu (Gemini và hàng chờ) đứng đầu khung trò chuyện, trước lời chào. Chỉ khối tin nhắn (`support-log`) là vùng `role="log"` có `aria-live`, nên trình đọc màn hình đọc tin nhắn mới mà không đọc dòng báo hay câu gợi ý như một tin nhắn. Mở khung chat còn trống thì khung không tự cuộn xuống cuối, nên dòng báo nằm trong tầm nhìn trước câu hỏi đầu tiên; câu đến sau đẩy dòng báo cuộn lên. Trước đó hai dòng báo nằm cố định dưới ô nhập, cỡ chữ 8px, và trên màn 400 × 667 phần trò chuyện chỉ cao 109px; nay là 200px (đo bằng `test:support-chat`, script đòi ít nhất 180px).
- Mỗi câu trả lời mang nhãn theo `mode`: "Trợ lý AI" hoặc "Hướng dẫn tự động" (câu trả lời tác vụ có nút luôn là guide); dòng chế độ phía trên đổi theo câu trả lời gần nhất. Lúc chờ có chữ "Đang tìm câu trả lời…" và nút gửi bị khóa; API lỗi (503 kèm JSON, hay 500 kèm trang HTML như lúc Render khởi động lại) thì hiện câu báo và nút "Thử lại", gửi lại đúng câu và lịch sử cũ.
- Bàn phím: Tab đi theo thứ tự đọc (nút của câu trả lời, nguồn, câu gợi ý, ô nhập, nút gửi); Enter trên nút dẫn trang thì sang trang đó và khung chat đóng; Enter trên nút tab hỗ trợ thì focus nằm ở tab. Câu gợi ý và nút "Thử lại" biến mất ngay khi gửi, nên bấm bằng Enter hay Space (sự kiện click có `detail` bằng 0) thì focus về ô nhập; bấm chuột hay chạm thì không, để bàn phím ảo của điện thoại không bật lên. Bấm câu gợi ý không xóa chữ đang gõ dở trong ô nhập.

**Kiểm tra**

- P09 (16/11/2026): `npm run test:support` đạt 195/195, `npm test` 84/84 (cả trên bản sạch không `.env`, `TZ=UTC`, như CI). Test mới: hàng chờ (câu bị đánh dấu ngay giữa hai bước ghi, câu bắt đầu bằng "$", tạo bài từ câu đã bỏ qua), câu trả lời lịch giải không có `articleKeys`, câu thứ 5 khi AI đang bận không tốn lượt (hai vòng), nhiều câu cùng lúc không vượt 30 câu mỗi tài khoản, đồng hồ Atlas cộng mọi database, chỉ dẫn văn phong. `npm run test:support-chat` kiểm thêm khung chat ở 400 × 667 bằng bàn phím (lỗi 500, nhãn chế độ, thứ tự Tab, focus sau câu gợi ý và "Thử lại", Enter trên nút), dòng báo ở đầu khung trò chuyện và lời chào xưng "mình"; `npm run test:support-knowledge-ui` kiểm nút hàng chờ bị khóa khi đang lưu bài.
- P06 (15/11/2026): `npm run test:support` đạt 134/134. `tests/support/feedback.test.js` kiểm `articleKeys` trong câu trả lời chat, kiểm dữ liệu của nút "Chưa đúng", khách gửi được, câu nhạy cảm không lưu, key lạ bị 400 và lần thứ 7 trong một phút bị 429. `tests/support/sensitive.test.js` kiểm hai luật mới; `tests/support/unanswered.test.js` kiểm che số, không lưu người hỏi, câu nhạy cảm và câu quá ngắn không lưu, cắt 300 ký tự, ba request đồng thời ra `count = 3`, TTL, giới hạn 500, mở lại `RESOLVED`; `tests/support/unanswered-admin.test.js` đi trọn vòng qua HTTP: hỏi qua `/chat`, tạo bài từ câu đó, xuất bản, hỏi lại thì bot trả lời được. `npm run test:support-knowledge-ui` và `npm run test:support-chat` kiểm thêm hàng chờ trên trang admin và dòng báo trong khung chat.
- `npm run test:support`: đạt 63/63 tại lần cập nhật P05, gồm `tests/support.test.js`, `tests/support-service.test.js` và `tests/support/*.test.js`. Riêng `tests/support/knowledge-admin.test.js` kiểm quyền, vỏ JSON, hai lần lưu cùng lúc (một bên nhận 409), lịch sử 20 bản, xuất bản và gỡ, khôi phục, và xem thử không ghi gì, không gọi AI kể cả khi AI đang bật.
- `npm run test:support-knowledge-ui`: kịch bản Chrome với API giả cho tab Tri thức trợ lý; cần web đang chạy. API giả theo đúng vỏ JSON của các route trên và cũng trả 409 khi `version` lệch.
- Adapter Gemini (`tests/support-service.test.js`, viết lại ở P08 khi bỏ OpenAI) được kiểm: chỉ gọi khi đủ nhà cung cấp `gemini`, khóa và model; đúng địa chỉ cố định và vỏ Chat Completions (`choices[0].message.content`); lỗi HTTP kể cả 429, JSON sai dạng, câu quá dài, `finish_reason: 'length'`, câu có URL hay HTML và quá giờ đều trả về guide; tối đa 4 lời gọi đồng thời; câu đủ 2.000 ký tự gửi nguyên vẹn; dữ liệu nhạy cảm ở cuối câu không tới AI; chỉ dẫn hệ thống và việc bỏ dấu Markdown. Test không gọi API AI hay giao dịch thật; câu trả lời thật của Gemini chỉ được chấm tay bằng `scripts/evalSupport.js --ai`.
- P07 (14/11/2026): `npm run test:support` đạt 102/102. `npm run test:support-chat` (kịch bản Chrome với API giả, cần web đang chạy) kiểm thêm các nút: chỉ nút nội bộ và nút tab hỗ trợ được hiện; bấm nút tab thì về danh sách yêu cầu và focus nằm ở tab; nguồn trùng nút bị ẩn; bấm nút dẫn trang thì sang đúng trang và khung chat đóng.
- `npm run test:support-ui`: kịch bản Chrome/API fixtures cho hộp thư hỗ trợ; cần web đang chạy. Kết quả kiểm tra giao diện được xác nhận riêng khi chạy lệnh này, không suy ra từ kiểm tra backend.

Tham chiếu adapter: [Gemini OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai), [Gemini thinking](https://ai.google.dev/gemini-api/docs/thinking), [Gemini rate limits](https://ai.google.dev/gemini-api/docs/rate-limits).

## 18. Sửa nhân vật, khớp và khoảng cách thao tác

**Nhân vật hiện tại** (`createJourneyRunner.js`)

- Sửa chiều tam giác/normal của áo để bề mặt hướng ra ngoài; phần thân không còn nhìn xuyên ở góc sau. Vai có tiết diện riêng, quần và đai eo che gốc chân khi gập háng.
- Tay/chân dùng `THREE.SkinnedMesh` với bề mặt liền, `Bone` và trọng số chuyển dần qua khớp. Mỗi chi có hai xương điều khiển; khuỷu/gối không còn là chỗ nối giữa hai khối rời. Skeleton được đưa vào danh sách tài nguyên cần `dispose`, cùng geometry/material.
- Chân dùng inverse kinematics hai khâu: tính đích bàn chân theo pha tiếp đất/thu chân, giải vị trí gối bằng định luật cosin, rồi đặt quaternion hông/gối/cổ chân. Pha tiếp đất chiếm 42% chu kỳ; hai chân lệch nửa chu kỳ. Tính thêm độ cao đế giày và đổi đích về hệ tọa độ thân để tránh xuyên mặt đường khi người nghiêng.
- Tay dùng IK hai khâu và nội suy quaternion (`slerp`) để đưa cốc gần miệng và giữ túi khi nhận kit. Hạ vị trí cốc từ vùng mắt xuống miệng.
- Quai balo là dải hình học chạy theo `CatmullRomCurve3`: từ mép trên túi, qua vai, xuống ngực và về mép dưới túi. Quai, khóa ngực và balo cùng thuộc thân, không bị tay kéo lệch khi chạy. Dây huy chương cũng là một dải liên tục quanh cổ.
- Giữ API `group/update`, hướng tiến `-Z`, quyền đặt vị trí/quay nhân vật ở `createRaceWorld`, camera/ScrollTrigger và chế độ ít chuyển động như trước. Đây vẫn là nhân vật cách điệu dựng bằng mã, chưa phải model người thật hay animation motion capture.

**Khoảng cách giao diện**

- Nhóm hành động quản lý giải căn giữa theo chiều cao, có `gap:12px` và cho phép xuống dòng. Cách lưới nhập ngân hàng hoặc nội dung thẻ giải 20px.
- Khoảng cách trên của liên kết thẻ chỉ áp dụng cho con trực tiếp, tránh đẩy riêng nút “Lịch sử” xuống dưới. Trang lỗi có nhóm nút Thử lại/Quay về cách nhau 20px; nút thử lại trong thông báo có dòng riêng.
- Nút trong dialog được xuống dòng khi thiếu chiều ngang. Tách tên CSS hội thoại/huy hiệu/danh sách của hộp thư quản trị khỏi widget để tránh làm tràn nút phân trang hoặc đổi kích thước tin nhắn.
- Chat giới hạn lịch sử gửi lên đúng 10 tin/16.000 ký tự; danh sách yêu cầu của người dùng có phân trang và hủy request danh sách cũ khi đổi trang/đóng bảng.

**Kiểm chứng lần sửa này**

- `npm run test:character`: 3 kiểm tra đạt; chiều mặt áo, 361 mẫu bước chạy, đế giày sát mặt đường, chuyển động liên tục và giữ transform của cảnh.
- `npm run test:character-visual`: dựng sáu tư thế từ trước/bên/sau, ảnh tại `artifacts/runner-review-*.png`; đã xem trực tiếp để kiểm tra khớp, áo/quần, cốc và quai.
- `npm run test:camera`: 4/4; `npm run test:trail-scene`: đi đủ 5 trạm, hành động, quay lại, responsive, giảm chuyển động và dọn WebGL.
- Đo bằng Chrome/API fixtures ở 1440/768/390/360px: form ngân hàng cách hàng nút 20px, nút quản lý giải cách nhau 12px và cùng trục giữa; nút Thử lại/Quay về cách 20px.
- `npm run test:support-ui`, `npm run test:support-chat`, `npm run test:support` (17/17), `npm test` (34/34) và `npm run build:web` đều đạt. Không gửi yêu cầu hỗ trợ, gọi AI hay giao dịch thật trong các kiểm tra.

**Hướng nâng cấp điện ảnh**

“4D” được hiểu ở đây là trải nghiệm 3D có chuyển động theo thời gian và tương tác. Bản thử dùng model GLB và môi trường điện ảnh đã được triển khai ở mục 19. Hướng nâng cấp tiếp theo là tài sản vận động viên chuyên dụng với các clip Drink/ReceiveKit/Celebrate được dựng riêng; bản thử hiện tại kết hợp clip chạy với IK cho động tác tại trạm.

Tham chiếu: [Three.js SkinnedMesh](https://threejs.org/docs/pages/SkinnedMesh.html), [Animation System](https://threejs.org/manual/pages/animation-system.html), [GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html).

## 19. Bản thử trải nghiệm điện ảnh (“4D”)

**Phạm vi đã triển khai**

- Trang chủ tự dùng phiên bản mới khi có WebGL và người dùng cho phép chuyển động. Giữ 5 trạm 01–05, camera từ góc thứ nhất sang bám theo/nhìn bên/trên cao, các bảng nội dung HTML và nút ít chuyển động.
- `createCinematicRunner.js` tải model local bằng `GLTFLoader`, dùng `AnimationMixer` hòa trộn Idle_Neutral/Run. Nhân vật có da liền và bộ xương, áo cam, quần xanh rừng và giày theo bảng màu RunFurther. Model vẫn cách điệu, không phải người thật hay motion capture.
- Nguồn: **Casual Character / Casual2 của Quaternius**, CC0, thuộc Ultimate Modular Men. Model chuẩn bị sẵn ở `public/assets/models/runner-casual.glb`; dung lượng 901.768 byte, không có texture/URL phụ thuộc bên ngoài. Giấy phép, nguồn và SHA-256 ở `runner-casual.LICENSE.md` trong cùng thư mục.
- `scripts/prepareRunnerAsset.mjs` tái tạo file từ nguồn có kiểm tra hash: giữ Idle, Idle_Neutral, Interact, Run, Walk, Wave; loại dữ liệu animation không dùng. Không thay mesh, trọng số da, keyframe giữ lại hoặc bind matrices. Runtime hiện dùng Idle_Neutral và Run; không trình bày các clip còn lại như động tác đã tích hợp.

**Rig, động tác và phụ kiện**

- Model được giữ nguyên transform của armature gốc; một nhóm bọc chuẩn hóa chiều cao 1,8m, bàn chân ở y≈0 và hướng nhìn từ +Z sang -Z. Root ngoài vẫn do đường camera/hành trình sở hữu.
- Clip chạy lấy pha từ `gait` hiện có; mixer có trọng số chuyển dần khi chạy/dừng. Đây là hành trình minh họa có khoảng cách/thời gian rút gọn, chưa phải mô phỏng tốc độ chạy hoặc chống trượt chân theo quãng đường vật lý.
- Sau khi đánh giá clip, IK hai khâu điều chỉnh tay để uống nước, nhận kit và giơ tay về đích. Mỗi frame khôi phục pose nền trước khi áp dụng IK, tránh tích lũy sai góc. Tư thế nắm tay lấy từ clip Run cho cốc/túi.
- `createRunnerAccessories.js` tạo bảng số 01, cốc, túi kit, balo và huy chương. Socket cốc/túi thuộc WristR/WristL; balo/bảng số/huy chương thuộc Chest. Ma trận socket đổi từ hệ mét của nhân vật về hệ xương có scale riêng. Quai balo liên tục qua vai và quay về túi; vị trí bảng số được căn lại để không xuyên áo.

**Cảnh và camera**

- `createCinematicAtmosphere.js`: shader bầu trời bình minh, mặt trời/ánh sáng chân trời, ba lớp núi liên tục, rừng thông instanced ở xa, sương thấp bên đường và bụi nhỏ. Fog/background cùng màu `#b8bda7`, density `.0065`.
- Rừng gần dùng hình cành phân tầng; đường và mặt đất có texture nhiễu tạo tại chỗ với UV theo đường để tăng chi tiết. Không tải thêm HDR, ảnh nền hay mô hình cảnh từ bên ngoài.
- Ánh sáng bán cầu và nắng ấm, phản xạ môi trường nhẹ, shadow bias nhỏ hơn. Camera chuyển êm về FOV 50 ở trạm cận cảnh rồi trở về 58 khi chạy; không thay đường spline hay vị trí trạm.
- DPR giới hạn 1,25 trên mobile / 1,5 desktop. Số cây, sương và bụi xa giảm trên mobile; không thêm bloom/DOF toàn màn hình. Bóng của nhân vật đứng nghỉ cập nhật tối đa 8 lần/giây; khi chuyển động vẫn cập nhật theo pose.

**Tải và vòng đời**

- Nhân vật tạo bằng mã là dự phòng trong lúc tải hoặc khi model thiếu/lỗi. Lỗi model không làm mất canvas, nội dung, thao tác cuộn hay các trạm. Timeout tải 10 giây, giới hạn file 3 MiB; chỉ tải tài sản local.
- Rời trang, mất WebGL hoặc bật ít chuyển động: abort fetch, dừng/uncache mixer, dispose tài nguyên độc nhất và đóng ImageBitmap nếu có. Nếu parse hoàn thành sau khi đã dọn cảnh, kết quả được dispose ngay và không gắn vào cảnh cũ.
- Cập nhật shadow map ngay khi thay model. Loader không tự tạo vòng render riêng; dùng RAF của hành trình, cùng cơ chế dừng khi tab ẩn hoặc mở bảng nội dung.
- Khi ScrollTrigger đo lại pin sau resize, giữ tiến trình trong hành trình và bỏ qua cập nhật tạm thời trong lúc đo. Nhờ đó không nhảy về trạm 01, mất vật phẩm hoặc lệch khỏi mốc nhận huy chương khi đổi kích thước màn hình.

**Kiểm tra và cách xem**

- Mở `/`, cuộn một lần hoặc chọn trạm để xem nhân vật mới. Nút **Xem ít chuyển động** dùng giao diện tĩnh như trước.
- `npm run test:cinematic`: kiểm tra model, skin/clip, 180 mẫu chạy, phụ kiện theo xương, giữ root, fallback và dispose kết quả tải muộn.
- `npm run test:cinematic-visual`: ảnh sáu tư thế từ trước/bên/sau tại `artifacts/cinematic-runner-*.png`.
- `npm run test:cinematic-ui`: kiểm tra GLB thực, các trạm, mobile, reduced motion, lỗi model và rời trang khi đang tải; lưu ảnh `artifacts/cinematic-*.png`.
- Kiểm tra hồi quy dùng `test:camera`, `test:character`, `test:trail-scene` và `build:web`. Test trình duyệt dùng API fixtures, không ghi dữ liệu người dùng hay thanh toán.
- Kết quả 01/10/2026: 13/13 kiểm tra model/nhân vật/camera đạt; `test:cinematic-ui`, `test:trail-scene` và `build:web` đạt. Đã xem ảnh sáu tư thế từ ba phía và ảnh về đích 360px để xác nhận quai balo, bảng số và huy chương. Chưa đo FPS trên điện thoại vật lý.

Nguồn model: [Quaternius](https://quaternius.com/packs/ultimatemodularcharacters.html), [model và giấy phép](https://poly.pizza/m/kZ3DmIoGip). Tham chiếu kỹ thuật: [GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html), [AnimationAction](https://threejs.org/docs/pages/AnimationAction.html), [ScrollTrigger refresh](https://gsap.com/docs/v3/Plugins/ScrollTrigger/refresh()/).

## 20. Nạp ví bằng mã chuyển khoản (05/10/2026)

**Luồng**

- Người dùng nhập số tiền ở /account/wallet. `POST /api/wallet/topup` tạo `PaymentRequest` loại TOPUP, trạng thái PENDING, kèm `transferCode` (`NAP` + 8 ký tự từ bảng 32 ký tự không có 0/O/1/I, sinh bằng `crypto.randomInt`), `bankSnapshot` (tài khoản nhận tại lúc tạo, bất biến) và `expiresAt` (24 giờ).
- Hướng dẫn chuyển khoản dùng lại `paymentInstructions` (VietQR Quick Link, `addInfo` = mã) và `TransferDetails` biến thể `topup`. Danh sách lệnh của người dùng trả kèm `transfer`, nên tải lại trang vẫn mở lại được hướng dẫn. Trang ví tự cập nhật mỗi 15 giây khi còn lệnh chờ có mã chưa hết hạn và tab đang hiển thị.
- Super Admin cấu hình tài khoản nhận ở /admin → Nạp ví (`PlatformSetting` key `WALLET_TOPUP`, lưu người đổi và 50 thay đổi gần nhất). Tắt nạp ví giữ tài khoản; nút xóa riêng làm trống tài khoản và tắt. Form không hiện khi tải cấu hình lỗi, để tránh lưu nhầm form trống.
- Super Admin tìm mã trong sao kê (ô tìm chuẩn hóa chữ hoa, bỏ khoảng trắng và dấu gạch), nhập mã giao dịch ngân hàng và số tiền thực nhận. Số tiền phải bằng số tiền của lệnh; lệch thì từ chối và hoàn tiền thủ công.

**Bất biến**

- Cộng ví qua `changeBalance` trong `transaction()`, khóa idempotency `TOPUP-<paymentId>`; duyệt đồng thời hoặc gửi lại chỉ cộng một lần.
- `transferCode` và `bankReference` có unique index một phần; một giao dịch ngân hàng không thể cấp tiền cho hai lệnh.
- Không thêm trạng thái mới: hết hạn là cờ tính từ `expiresAt`; lệnh quá hạn vẫn duyệt được vì tiền có thể về muộn.
- Mỗi người tối đa 3 lệnh chờ chưa hết hạn với tài khoản nhận hiện tại (giới hạn mềm); ví không ACTIVE không tạo được lệnh; Super Admin không tự duyệt lệnh của mình.
- Lệnh tạo trước tính năng này (không mã/snapshot/hạn) vẫn hiển thị và duyệt như cũ, không cần migration.
- Lỗi nghiệp vụ trả `{ message, code }` với mã ổn định trong `src/backend/lib/errorCodes.js`; error handler tách ra `src/backend/middlewares/errorHandler.js`.

**Thiết kế mã**

- `services/topupService.js` giữ luật nghiệp vụ (sinh mã, đọc tài khoản nhận, trình bày hướng dẫn, tạo lệnh, duyệt). Controller chỉ xử lý HTTP.
- Duyệt thanh toán theo loại dùng Strategy (`APPROVERS = { BOOKING, TOPUP }`) thay cho if/else trong một hàm dài.
- Frontend dùng `useApiQuery` (bỏ phản hồi cũ, không `setState` đồng bộ trong effect), `formatVnd`/`formatDateTime` và nhãn trong `src/lib/payments.js`.

**Kiểm thử**

- `npm test` chạy `tests/topup/*.test.js` (mỗi khu vực một file, dùng chung `tests/helpers/`), `tests/error-handler.test.js` và `tests/format.test.mjs`. Phạm vi: model, sinh mã, cấu hình tài khoản nhận, tạo lệnh, giới hạn, va chạm mã, đua cùng key, rate limit, danh sách, duyệt/từ chối, đồng thời, tái dùng mã giao dịch, tự duyệt, lệnh quá hạn/cũ, thông báo. DB dùng MongoMemoryReplSet.
- `npm run test:wallet-ui`: Chrome + API fixtures cho ví (tạm đóng, API cũ, tạo lệnh, bấm đúp gửi đúng 1 lần, tải lại, quá hạn, lệnh cũ, lỗi API, chưa đăng nhập) và tab Nạp ví của admin (lưu/tắt tài khoản nhận, tìm mã kiểu sao kê, lệch số tiền, duyệt); 1440/768/390/360px.

**Giới hạn**

- Đối soát vẫn thủ công; chưa có webhook SePay/Casso, hoàn tiền tự động hay ảnh biên lai.
- Rate limit và giới hạn 3 lệnh là bảo vệ trong một tiến trình; nhiều instance cần kho dùng chung.
- Hàng đợi admin hiển thị 100 lệnh mới nhất theo bộ lọc; lệnh cũ hơn tìm bằng mã.

## UX/UI — đợt sửa Unslop 19/11/2026

Nhánh `fix/unslop-ui-polish`, tiếp nối báo cáo trong `UX_UI_AUDIT_UNSLOP.md`. Áp dụng hướng của [Unslop / Damir Sokolovsky](https://github.com/heydamir/unslop), CC BY 4.0, giữ nhận diện và trải nghiệm 3D.

**Công nghệ và cách xử lý**

- React giữ trạng thái panel; `HTMLDialogElement.showModal()` đưa bảng nội dung lên top layer và khóa tương tác với nền. Chế độ tĩnh dùng `div`, nên nội dung vẫn đọc được khi không có WebGL/reduced motion.
- Điều hướng Tab/Shift+Tab bao quanh danh sách control đang hiển thị và không inert; Escape do native `cancel` xử lý. Cleanup đóng dialog, trả scroll lock và focus sau khi React cập nhật DOM; bỏ requestAnimationFrame khôi phục focus gây tranh chấp khi nhấn Escape liên tiếp.
- CSS `:has(dialog:modal)` ẩn widget hỗ trợ khi có modal. Escape của chat chỉ có hiệu lực khi không còn modal. Hội thoại giữ nguyên khi bảng khác mở; không phát sinh request thanh toán hay thay đổi trạng thái tài khoản.
- Responsive: control tối thiểu 44px, nhãn hành trình 13–14px, metadata 12px; CSS Grid xếp checkout 2 → 1 cột tại 800px và nhóm trường nhập 2 → 1 cột tại 480px. Chat tận dụng chiều cao màn hình dưới 720px để thông báo dữ liệu vẫn đọc được.
- Thẻ giải đọc `dateInfo.raceDate`; `Intl.DateTimeFormat` thông qua `toLocaleDateString` dùng locale `vi-VN`, múi giờ `Asia/Ho_Chi_Minh`. Ngày thiếu/sai có nhãn riêng, không dùng ngày hiện tại làm dữ liệu dự phòng.
- Token màu/bo góc dùng chung; giá tiền có tương phản cao trên nền giấy. Lucide dùng cho thao tác hero, ngày/địa điểm và trạng thái checkout. Giá, RunPoints, giữ chỗ, SePay, role và quy tắc ngày sinh/quốc tịch giữ nguyên.

**Kiểm tra trong môi trường riêng**

`scripts/uiPolishFixtures.cjs` chỉ chứa dữ liệu mô phỏng. `scripts/uiPolishSsr.cjs` dùng riêng cho preview test, chặn ghi API và fetch ngoài; không preload script này ở dev/production đang phục vụ người dùng. `scripts/checkUiPolish.js` còn chặn request ngoài trong browser và kiểm tra modal/chat, Tab/Escape/focus, kích thước điều khiển, ngày giải, nhãn form, responsive và reduced motion ở 1440/1024/768/390/360px.

Chuẩn bị một checkout sạch không có `.env` thật, cài dependency theo `CONTRIBUTING.md`, rồi chạy (PowerShell):

```powershell
$env:NEXT_PUBLIC_API_URL='https://runfurther-deployment-check.example/api'
npm run build:web
node --require ./scripts/uiPolishSsr.cjs node_modules/next/dist/bin/next start --port 3103
# Ở terminal khác, cùng checkout:
$env:WEB_TEST_URL='http://localhost:3103'
npm run test:ui-polish
```

Ảnh được lưu vào `artifacts/ui-polish/` và không commit dữ liệu test vào ứng dụng. Các bộ hồi quy liên quan: `test:event-calendar`, `test:support-chat`, `test:trail-scene`, `test:runner-ui`, `test:layout`; tất cả dùng API fixture. Không thay kiểm thử thanh toán thật. Chưa xác nhận trên iOS/Safari và bàn phím ảo thiết bị thật.

**Phần cần làm tiếp:** U06 — dịch vụ ảnh/Pasta Party đang có giá cố định. Đề xuất cấu hình dịch vụ theo từng chủ giải, lưu giá tại thời điểm tạo đơn và chỉ bán mục đang bật; không thay nghiệp vụ này trong nhánh sửa giao diện.

## Tiếp tục nhánh giao diện sau khi kiểm tra GitHub — 27/11/2026

Đã fetch GitHub và đồng bộ `origin/main` tại `d42871e` vào `fix/unslop-ui-polish` bằng merge commit `e45b13e`, không có xung đột. Bản main này gồm các sửa lỗi truy vấn giải của trợ lý (#13–#16) và Mongoose 8.24.11 (#17). PR giao diện #12 được cập nhật trên cùng nhánh.

Đợt này tiếp tục phần trình bày tài khoản/vé, đăng nhập/đăng ký và icon lịch giải; không đổi hợp đồng API, giá, phân quyền hay environment. Chi tiết thiết kế trong `UI_DESIGN.md`. Ảnh [tài khoản mobile](docs/ux/unslop-2026-11-27/account-mobile.png) dùng dữ liệu fixture.

Kiểm tra bản kết hợp trong checkout riêng không có `.env` thật, cài đúng lockfile bằng npm 11.21.0:

- Backend: 111/111 đạt, dùng MongoDB tạm.
- Trợ lý: 220/220 đạt, bao gồm các kiểm thử câu hỏi giải mới từ main.
- Camera/nhân vật/cinematic: 13/13 đạt.
- Production build thành công; `npm audit --omit=dev --audit-level=high` báo 0 lỗ hổng tại thời điểm chạy.
- UI polish đạt ở 1440/1024/768/390/360px, không page error hoặc tràn ngang. Bổ sung kiểm tra tài khoản, vùng bấm, mở vé/Escape/trả focus, chuyển sang form hồ sơ. Các request browser/SSR được mô phỏng, không ghi dữ liệu thật.
- `checkRunnerFlows.js` đạt: đăng nhập, đăng ký, lưu hồ sơ/avatar, QR vé, marketplace, tự điền checkout và reduced motion. `checkEventCalendar.js` đạt: tải/phân trang 22 giải, retry, điều khiển mobile, vòng lặp, một giải và trạng thái rỗng.

Giới hạn: chưa kiểm chứng Safari/iOS hoặc bàn phím ảo trên thiết bị thật. Các mục nghiệp vụ U06 và rà soát đầy đủ giao diện quản trị vẫn là phần việc riêng.

## Kiểm tra phần quản trị — 27/11/2026

Nhãn trạng thái được tập trung tại `src/lib/statusLabels.js` và dùng cho vé, chỉnh sửa giải, kiểm duyệt và danh sách người chạy. Chỉ đổi cách hiển thị; không đổi API, thanh toán hay phân quyền.

Production build đạt. Các bộ Playwright dùng API fixture đã đạt: hỗ trợ khách (retry, phản hồi, đóng/mở), tri thức trợ lý (nháp/xuất bản, xung đột phiên bản, lịch sử, công tắc AI), chủ giải (tạo giải/cự ly/nhân sự, bảng người chạy cuộn bằng bàn phím), quản trị nền tảng (duyệt quyền, kiểm duyệt và lịch sử). Cập nhật selector kiểm thử cũ để phân biệt thông báo lưu với trạng thái ngân hàng và bảng nạp ví với bảng SePay. Không kiểm thử trên dữ liệu thật; chưa xác nhận Safari/iOS thiết bị thật.

## Tìm kiếm giải không dấu và xếp hạng

Nhánh `fix/event-search-filters`: tìm kiếm mọi từ khóa trên tên giải, thành phố và địa điểm, không phân biệt hoa/thường hay dấu tiếng Việt (kể cả đ/Đ). Regex được escape để ký tự người dùng không trở thành biểu thức thực thi. Điểm phù hợp ưu tiên tên chính xác, cụm từ trong tên, thành phố, địa điểm rồi các từ thành phần. MongoDB xếp hạng trước phân trang, dùng ngày chạy và `_id` để phá hòa ổn định. Không tải toàn bộ giải về browser để sắp xếp.

Bộ lọc cự ly dùng khoảng nửa kín [min,max), nên 21,1 và 42,195 km được chọn đúng nhóm. API vẫn hỗ trợ `distance` chính xác cho client cũ. Form chỉ gửi khi xác nhận hoặc Enter; không thay danh sách theo từng phím gõ. URL giữ từ khóa/bộ lọc/thứ tự cho phân trang và chia sẻ.

Tìm kiếm regex không dấu chạy trực tiếp trên dữ liệu hiện có, không yêu cầu migration. Đây vẫn là phép quét tập giải công khai phù hợp bộ lọc; nếu dữ liệu tăng lớn cần đo latency và chuyển sang chỉ mục tìm kiếm chuyên dụng. Không coi sắp xếp là thay thế debounce hay chỉ mục.

Kiểm chứng: 112 test backend, 220 test trợ lý và 13 test cảnh chạy đạt; production build thành công. `scripts/checkEventSearchUI.js` đạt ở 1440/768/390/360px: gõ không điều hướng, gửi giữ URL/bộ lọc, radio cự ly, xóa bộ lọc và không tràn ngang. Dùng API fixture/MongoDB tạm, không thay dữ liệu thật.


## Favicon theo theme — 01/12/2026

Nhánh `feat/runner-favicon` dựa trên GitHub main `d503ea1`. `src/app/icon.svg` là nguồn vector chỉnh sửa được, bám theo mẫu người chạy đã chọn. CSS media `prefers-color-scheme: dark` làm nền sticker trong suốt; màu người luôn trắng. Next.js file-based metadata tự gắn icon cho cả hai root layout site/staff, không thêm JS phía client hoặc cấu hình metadata trùng lặp.

`src/app/favicon.ico` có các kích thước 16/32/48px dự phòng; `src/app/apple-icon.png` 180px cho biểu tượng màn hình chính. Sinh lại cả hai từ SVG bằng `node scripts/buildFavicon.cjs` (sharp đã có sẵn). Các raster fallback giữ nền tối cố định. Không đổi dependency, biến môi trường hoặc API.

Kiểm chứng: build production thành công; Chromium kiểm thẻ SVG/ICO/Apple ở `/login` và cổng nhân sự, màu nền SVG sáng/tối, mã HTTP và kích thước từng ảnh. Xem trực quan tại 16/32/48/64px. Không truy cập DB thật; CI sẽ kiểm tra hồi quy theo workflow của main.


## Cổng tình nguyện viên và nhân sự — 30/11/2026

Nhánh `feat/volunteer-staff-workflow` bắt đầu từ GitHub main `ee95fa1` (gồm các bản vá chat, trạng thái giải và giờ Việt Nam). PR audit thanh toán #23 vẫn độc lập. Phạm vi đã thống nhất: đăng ký/duyệt/phân công, điểm danh và phát race kit; các vai trò tiếp nước, y tế, điều phối, tính giờ, trạm kiểm soát xem phân công, không tự có quyền thao tác vé.

- Đơn đăng ký lưu DB, validate email/điện thoại, có hạn chế tần suất. Dùng khóa event trong transaction để chống hai đơn đang chờ/đã duyệt của cùng người (userId hoặc email chuẩn hóa), kể cả gửi đồng thời. Không nhận đơn cho giải chưa mở, đã qua ngày chạy, đã hủy/kết thúc hoặc bị kiểm duyệt. Khách vẫn được đăng ký nhưng ban tổ chức phải liên hệ trực tiếp; không tự nhận quyền sở hữu đơn theo email.
- Chủ giải hoặc STAFF_MANAGER đúng giải duyệt/từ chối; từ chối cần lý do. Duyệt tạo tài khoản nhân sự với vai trò không quản trị, mã ngẫu nhiên và điểm tập trung/ca trực. Không tạo phân công đang hoạt động thứ hai cho cùng tài khoản. Lượt duyệt lặp không tạo mã/tài khoản mới. Không duyệt tài khoản đã khóa hoặc Super Admin.
- Chủ giải sửa vai trò/vị trí, khóa/mở hoặc đổi mã trong mục Nhân sự. Tài khoản ứng viên đọc vai trò/vị trí/mã hiện tại từ EventAccount thay vì bản sao cũ. Mã bị khóa, giải hủy/kết thúc/ẩn thì không hiển thị mã. Chuông có thông báo cập nhật/thu hồi phân công, không chứa mã truy cập.
- `GET /api/staff/events/:eventId/session` xác thực PIN hoặc tài khoản cá nhân, trả phân công hiện tại và trạng thái vận hành, không trả mã PIN. Cổng `/events/:slug/staff` có trang phân công chung; chỉ CHECKIN/STAFF_MANAGER/chủ giải thấy điểm danh, chỉ RACE_KIT/STAFF_MANAGER/chủ giải thấy phát kit. Quản lý nhân sự duyệt đơn ngay trong cổng này. Kiểm tra lại phiên lúc focus và mỗi 60 giây khi tab đang mở; từng API vẫn xác thực quyền trên server.
- Bộ quét tải `jsqr@1.4.0` khi dùng; `getUserMedia` xin camera sau, có đổi camera/tắt camera, đọc ảnh JPG/PNG/WebP tối đa 8 MB trên thiết bị, không upload ảnh. Không phụ thuộc BarcodeDetector. Dừng track/timer khi đọc được mã, đóng modal, đổi trang hoặc ẩn tab; stream về muộn sau khi đóng cũng bị dừng. Camera cần HTTPS/quyền trình duyệt; nhập BIB và chọn ảnh là phương án thay thế.
- QR chỉ được nhận như token vé `RF-...`, không mở URL từ QR. API `search?mode=qr` so khớp token chính xác trong giải, không tìm gần đúng. Tìm tên/BIB bằng tay trả tối đa 20 kết quả có thứ tự và cờ hasMore; người dùng chọn đúng vé, không tự lấy kết quả đầu tiên khi trùng tên.
- Quét chỉ tra cứu; nhân sự xác nhận trước khi ghi. Check-in và cấp kit giữ transaction, khóa event và kiểm lại phân công trước khi ghi; trả kết quả idempotent nếu đã xử lý, không ghi lại size áo hoặc người xử lý. Lưu `logistics.checkedInBy` / `raceKitIssuedBy` tham chiếu EventAccount, giữ timestamp. Không thao tác vé hủy/đang chuyển nhượng hoặc giải hủy/kết thúc. Phản hồi nghiệp vụ chỉ chứa thông tin cần cho quầy, không chứa payment/qrToken.
- Không cần biến môi trường mới hoặc migration phá dữ liệu. Vé cũ có trường người thao tác null; lịch sử 5 người gần đây trên giao diện là lịch sử trong phiên, dữ liệu điểm danh/kit chính thức vẫn lưu DB. Chưa triển khai đo giờ điện tử, ghi nhận qua trạm, hồ sơ y tế hoặc đồng bộ offline.

Kiểm chứng được thực hiện với MongoDB tạm, API fixture và video camera giả lập chứa QR thật. Chưa thay thế bước kiểm tra camera vật lý trên iOS/Android qua HTTPS sau triển khai.

Kết quả: 136 test backend, 220 trợ lý, 177 chat/cộng đồng và 13 cảnh chạy đạt (546 test); build production thành công. Sau bổ sung kiểm tra kiểu registrationId, chạy lại 46 test trong `backend.test.js` đều đạt. `checkStaffPortalUI`, `checkVolunteerUI`, `checkOrganizerFlows` đạt, gồm duyệt bằng mã STAFF_MANAGER và sửa phân công từ tài khoản chủ giải; viewport 360/390/768/1440 không tràn ngang. `npm audit --omit=dev --audit-level=high` báo 0 lỗ hổng. Không thử camera vật lý hoặc ghi vào database thật.

## Rà soát thanh toán, nghiệp vụ và hiệu năng — 28/11/2026

Phạm vi: main `4144702` (gồm cộng đồng/chat realtime), nhánh `fix/payment-business-audit`. Kiểm tra mã và chạy test bằng MongoDB tạm/API fixture; không gọi webhook thật, không chuyển tiền, không truy vấn database production. Kết quả không chứng nhận ngân hàng/SePay/Render production đã cấu hình và vận hành đúng.

### Kết luận nghiệp vụ

- Nạp ví: snapshot tài khoản nhận, mã lệnh, HMAC raw body, đúng luồng/tài khoản/số tiền/thời điểm; ledger và idempotency trong transaction. Duyệt tay nạp ví yêu cầu số thực nhận, không tự duyệt lệnh mình.
- Tiền vé: chủ giải đúng event mới duyệt; Super Admin không duyệt vé. SePay đối soát tự động, duplicate/đua với ví không cấp vé hai lần. Webhook đến chậm chỉ lấy lại suất còn trống nếu thời điểm trả tiền hợp lệ; các trường hợp khác vào REVIEW.
- Marketplace: debit/credit/đổi chủ và QR trong transaction; không bán vượt 110%, không chuyển vé đã check-in/nhận kit. Không có cơ chế escrow/hoàn trả hàng cho GEAR; thao tác mua hiện chuyển tiền ngay.
- Chưa thể coi toàn bộ nghiệp vụ tiền đã hoàn thiện. Các điểm cần xử lý trước khi mở rộng vận hành thật:
  1. Duyệt vé thủ công (`approveBookingPayment`, `PaymentReview`) chỉ có mã giao dịch, chưa bắt buộc số tiền thực nhận như nạp ví. Bổ sung nhập số thực nhận không điền sẵn, kiểm tra khớp và lưu chứng từ.
  2. Mua vé bằng ví ghi DEBIT của người mua và vé; chưa thấy sổ phải trả/quyết toán hoặc payout cho chủ giải. Cần chốt cách trả chủ giải và phí trước khi triển khai, không tự credit thêm ví chủ giải vì có thể tạo sai dòng tiền.
  3. Chưa có hoàn tiền/rút tiền tự động; đơn quá hạn, sai tiền, trả hai lần phải đối soát/hoàn thủ công. Cần trạng thái xử lý và chứng từ hoàn tiền để tránh bỏ sót.
  4. `buyListing` kiểm hồ sơ người nhận nhưng chưa truyền `category.rules.minAge` và ngày chạy như mua vé mới; cần thống nhất áp dụng điều kiện cự ly khi chuyển BIB.
  5. Gói ảnh/Pasta Party và giá vẫn cố định, chưa cấu hình theo giải (U06).
  6. RunPoints được kiểm/trừ lúc hoàn tất, không giữ trước lúc tạo đơn. Nhiều đơn dùng cùng điểm có thể khiến giao dịch ngân hàng hợp lệ phải REVIEW. Cần chốt giữ điểm hoặc bỏ sử dụng điểm cho chuyển khoản trước khi đổi quy tắc.

### Đã vá và tối ưu trong nhánh

- Giải CANCELLED/COMPLETED: ẩn QR của đơn HOLD, báo paymentBlocked và chặn tạo yêu cầu xác nhận chuyển khoản. Trước đó cấp vé đã chặn nhưng hướng dẫn trả tiền vẫn có thể hiện.
- Dọn HOLD hết hạn ở request chỉ quét đúng giải (tạo đơn), đúng user (danh sách), đúng đơn + user (xem/xác nhận); job nền giữ quét toàn cục. Không cache số dư/quota hoặc bỏ transaction để tăng tốc.
- Danh sách giải: chọn đúng 5 trường category cần dùng, bỏ truy vấn category khi không có giải; nhóm bằng Map một lần thay vì filter toàn bộ category cho từng giải. Bước ghép giảm từ O(E×C) xuống O(E+C).
- Chuyển BIB: dùng document đã khóa từ `lockOperationalEvent` để kiểm trạng thái/ngày, bỏ 1 lần đọc Event trong mỗi lượt tạo/mua tin BIB. Vẫn giữ khóa transaction chống đổi trạng thái giải đồng thời.

### Việc tối ưu tiếp cần đo

- Tìm kiếm regex không dấu vẫn quét dữ liệu; sort trong facet chưa tận dụng chỉ mục cho nhánh không tìm kiếm. Đo explain/latency với dữ liệu đại diện rồi tách truy vấn thường và xây chỉ mục phù hợp.
- Danh sách đối soát vé lấy toàn bộ bookingIds của giải và giới hạn 100 payment; khi nhiều đơn cần cursor/pagination và lọc ở DB, không bỏ đơn cũ khỏi màn vận hành.
- Ảnh local `event-trail.png` khoảng 1,79 MiB, `runner-avatar.png` 1,32 MiB; kiểm kê chỗ thực sự dùng trước khi xóa hoặc chuyển định dạng. Không coi file chưa thấy import là vô dụng: còn đường dẫn lưu trong dữ liệu.
- Thông báo poll 60s có bỏ qua tab ẩn; checkout poll 5s. Cần đo số request và thời gian API p50/p95, Web Vitals trên production. Chưa có số đo trước/sau thực địa, nên không khẳng định web nhanh hơn một tỷ lệ cụ thể.
- Bài trợ lý seed còn mô tả thanh toán chỉ duyệt thủ công và đơn hết hạn không cấp vé; cần sửa nội dung đã xuất bản qua luồng tri thức để phản ánh SePay và webhook đến chậm. Không ghi đè bài người quản trị đã chỉnh trong DB.

### Kết quả kiểm chứng

- Đạt 114 test backend, 220 test trợ lý, 167 test chat/cộng đồng và 13 test cảnh chạy. Production build thành công. `npm audit --omit=dev --audit-level=high` báo 0 lỗ hổng tại thời điểm kiểm tra.
- Playwright đạt `checkWalletTopupUI`, `checkRunnerFlows`, `checkEventMediaUI`, `checkVolunteerUI`: nạp ví/SePay giả lập, hồ sơ/đăng ký/mua vé/marketplace, bật/tắt/xóa tài khoản nhận, QR lỗi/thử lại/hết hạn, duyệt/từ chối tình nguyện viên và theo dõi kết quả. Các script có kiểm viewport mobile/desktop; không có lỗi runtime trong phạm vi kiểm thử.
- Sửa selector `checkEventMediaUI` còn trỏ nhãn checkout cũ. Test tình nguyện viên chạy cùng preload `scripts/uiPolishSsr.cjs` để cả lượt đọc API phía Node dùng fixture; không phụ thuộc API local/production. Checkout build cô lập được loại file route `[username]` cũ đã bị xóa trên main để tránh xung đột với `[handle]`.


