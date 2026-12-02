# Quy tắc thiết kế giao diện RunFurther

## Thanh toán SePay — 18/11/2026

- Chỉ hiển thị hướng dẫn tự động xác nhận khi API báo có connection phù hợp. Thanh toán thủ công tiếp tục dùng thông báo trung tính về xác nhận tiền, không hứa đã nhận tiền chỉ vì người mua bấm nút.
- Bảng giao dịch ngân hàng cần kiểm tra nằm trong đúng màn hình nạp ví của Super Admin hoặc đối soát tiền vé của chủ giải. Hiện số tiền, mã đơn, lý do, mã tham chiếu và giờ giao dịch; không hiện khóa HMAC hay payload kỹ thuật.
- Nút Làm mới/Kiểm tra lại/Xem thêm có trạng thái đang xử lý; có trạng thái trống và lỗi đọc được bằng screen reader. Kiểm tra lại không phải nút bỏ qua điều kiện xác nhận.

## Hướng thiết kế
Thể thao, tự nhiên, rõ ràng. Ảnh đường chạy và typography là điểm nhấn chính.
Không dùng icon trang trí ở mọi dòng, emoji thay nhãn, thẻ kính, gradient neon hay nhiều màu nhấn cùng lúc.
Trang chủ là không gian khám phá; các trang tài khoản và nghiệp vụ ưu tiên thao tác nhanh.

## Tình nguyện viên và dữ liệu thật — 07/10/2026

- Ban tổ chức có tab Tình nguyện viên trong từng giải: bộ lọc trạng thái, danh sách có khoảng cách rõ ràng, nút duyệt/từ chối và dialog xác nhận vị trí/lời nhắn. Có loading, lỗi/thử lại, trống và phân trang; không ẩn các đơn vượt giới hạn trang đầu.
- Tài khoản có tab Tình nguyện viên để xem đơn đã gửi, kết quả và lời nhắn. Mã nhân sự chỉ mở khi người dùng bấm xem, dùng mã hiện hành; không hiển thị mã cũ đã thu hồi.
- Chuông dẫn trực tiếp đến tab tương ứng ở trang tài khoản/chủ giải, kể cả khi đang ở cùng trang. Form gửi đơn hiển thị mã đã lưu và nút theo dõi, không dùng thông báo tự biến mất làm bằng chứng duy nhất.
- Dùng dialog chung hỗ trợ bàn phím, khóa cuộn nền và trả focus. Nút có khoảng cách, danh sách co giãn trên điện thoại, thông tin liên hệ dài được xuống dòng.
- Không gắn quyền lợi hoặc thống kê demo cho giải thật. Trang chi tiết dùng địa điểm/lịch do ban tổ chức cấu hình; chỉ hiển thị nội dung chưa có dữ liệu dưới dạng chưa công bố. Minh họa 3D và nội dung giới thiệu chung vẫn là tài sản thiết kế.

## Màu sắc
- Nền giấy: #f8f7f3.
- Chữ chính: #20241e; chữ phụ: #6b7166.
- Cam thương hiệu: #ee592c; hover/nhãn chữ nhỏ dùng cam đậm #cc4721 hoặc #a93819.
- Xanh rừng: #263426 cho khối nội dung tương phản; xanh rừng tối #14281f cho header/footer, nối với cảnh trang chủ.
- Header dùng chữ kem, liên kết đang chọn và CTA màu cam nhạt #ffb48d. Dropdown/thông báo dùng nền giấy và chữ tối.
- Nút chính trên nền sáng dùng cam đậm #cc4721 với chữ trắng; cam #ee592c dùng cho dấu nhấn/đường kẻ.
- Đường viền: #dfe2d7.
- Chỉ một hành động chính nổi bật trong mỗi nhóm.
- Tailwind primary đã đồng bộ bảng màu cam; không tự đặt thêm màu thương hiệu trong component mới.

## Typography và bố cục
- Font hệ thống Segoe UI / Arial hỗ trợ tiếng Việt, không cần tải font bên ngoài.
- Nội dung chính tối đa 1280px; lề desktop 48px, mobile 20–24px.
- Tiêu đề hero 42–104px theo màn hình; section 32–48px.
- Nhãn chữ hoa chỉ dùng ngắn, kích thước nhỏ. Nội dung giải thích luôn dùng câu đọc tự nhiên.
- Khoảng cách theo bội 4/8; ưu tiên khoảng trống và đường phân cách thay vì nhiều hộp có bóng.
- Bo góc 4–6px cho thành phần thương hiệu. Tránh mỗi nút một kiểu bo khác nhau.

## Điều hướng và tài khoản
- Logo luôn dẫn về /, không chuyển thẳng vào dashboard.
- Trang chủ, Giải chạy, Chuyển nhượng BIB, Tra cứu là các liên kết chính.
- Khách chỉ thấy Đăng nhập / Tham gia ngay. Không có avatar giả hoặc chuông không có chức năng.
- Người đã đăng nhập thấy chữ cái tên và menu Hồ sơ & vé, Ví & RunPoints, Đăng xuất.
- Mobile dùng menu mở/đóng bằng nút, có aria-expanded và Escape trả focus.
- Chỉ dùng biểu tượng khi có ý nghĩa: mũi tên cho điều hướng, dấu cộng cho mở FAQ, menu cho điều hướng mobile.
- Mọi icon trang trí có aria-hidden; nút chỉ có icon phải có nhãn truy cập.

## Chuyển động và tương tác
- Hover/focus: 150–240ms; reveal: 400–700ms.
- Easing: cubic-bezier(.22, 1, .36, 1).
- Nút chính dịch lên 2–3px khi hover, nhấn thu nhẹ .98; mũi tên dịch 3px.
- Ảnh thẻ giải scale tối đa 1.06; không làm thay đổi kích thước bố cục.
- Tabs cự ly và bước hướng dẫn đổi nội dung thật; CTA giữ đúng lựa chọn.
- FAQ mở từng mục; icon cộng xoay thành dấu đóng.
- Không hiệu ứng con trỏ tùy biến. Carousel được tự chuyển mỗi 2 giây theo yêu cầu sản phẩm, phải có nút dừng và tự dừng khi hover/focus bàn phím hoặc reduced motion.
- Tôn trọng prefers-reduced-motion: bỏ animation/transition và giữ nội dung hiển thị.
- Luôn có focus-visible. Tabs hỗ trợ phím mũi tên, Home/End. Menu hỗ trợ Escape.

## Nội dung và trạng thái
- Danh sách giải lấy API; không đưa giải demo hoặc số người dùng giả vào landing.
- Loading / empty / error phải có nội dung riêng. Lỗi mạng có nút thử lại và timeout.
- Ngày thi đấu đã qua không gắn nhãn đang mở đăng ký trên landing dù dữ liệu cũ còn trạng thái mở.
- Không quảng cáo phương thức thanh toán hay chức năng chưa triển khai.
- Hero hiện là cảnh 3D; chế độ dự phòng dùng public/assets/figma/event-trail.png.

## Vị trí triển khai
- src/app/globals.css: nguồn token chung (màu, bề mặt, bo góc, thời gian và easing) cho site và staff.
- src/components/site/site.css: header/footer, trang nội dung, đăng nhập và tương tác theo token chung.
- src/components/site/landing.css: bố cục landing, tab cự ly, section, FAQ và responsive.
- src/components/site/LandingPage.jsx: nội dung và tương tác landing.
- Biểu mẫu, thẻ giải, bảng kết quả, ví và tra cứu dùng nền giấy/xanh rừng/cam đất; không thêm xanh dương làm màu thương hiệu riêng. Trang đăng nhập dùng cùng bố cục hai cột với đăng ký; mobile xếp dọc.
- Dùng chuyển động 150–240ms cho nút/liên kết, 440ms cho ảnh/thẻ giải; không dùng dịch chuyển làm đổi kích thước bố cục.

## Kiểm tra trước khi bàn giao
npm run build:web
npm run test:layout (cần web đang chạy và Chrome)

Kiểm tra 1440, 1024, 768, 390, 360px; không tràn ngang; đăng nhập/đăng xuất; bàn phím; reduced motion; trạng thái lỗi API.

## Hồ sơ và marketplace

- **Quốc tịch** dùng select chung ở đăng ký, hồ sơ, mua vé và nhận BIB. Việt Nam ở đầu, các lựa chọn còn lại xếp theo tên tiếng Việt. Tên cũ không khớp danh sách phải chọn lại; không dùng lựa chọn “Khác” cho nhập tùy ý.
- Date picker chặn dưới 7 tuổi. Tuổi 7–50 tiếp tục bình thường; trên 50 hiện khối nhắc màu cát ngay dưới ngày sinh và checkbox xác nhận bắt buộc. Đổi ngày sinh xóa dấu tích; xác nhận không tự chọn sẵn khi mở lại hồ sơ. Cự ly có tuổi tối thiểu vẫn kiểm tra riêng vào ngày thi đấu.
- Select dùng nền giấy, bo góc 8px, cao ít nhất 46px, chừa 44px bên phải cho mũi tên; hover đổi viền, focus có vòng rõ ràng. Giữ bộ chọn native để hỗ trợ bàn phím/mobile và cuộn danh sách dài. Không chuyển động vị trí control khi tương tác.
- Mũi tên menu avatar dùng SVG căn giữa theo chiều dọc và xoay 180° quanh tâm. Nhấn avatar không dịch hoặc thu nhỏ cả nút; mở/đóng menu không làm mũi tên nhảy vị trí.

- `runner.css` quản lý account, đăng ký, marketplace và modal. Thành phần chung: RunnerAvatar, RunnerFields, TicketCard, Modal.
- Avatar dùng chữ viết tắt từ tên, có bốn bảng màu và đường vòng trang trí; không hiển thị ảnh người dùng giả.
- Phân biệt vé đã cấp với đơn chờ thanh toán. QR tạo cục bộ từ token vé thật; không gửi token cho dịch vụ QR bên ngoài.
- Form đăng ký chia hai bước; hồ sơ dùng lại cho mua vé, người dùng vẫn được kiểm tra/sửa trước thanh toán.
- Khách bấm đăng tin/mua phải thấy lời mời đăng nhập ngay. Kiểm tra lại phiên bằng API, không chỉ tin localStorage.
- Modal dùng dialog gốc của trình duyệt để giữ focus, hỗ trợ Escape, khôi phục focus và khóa cuộn nền.
- Thử thách có người chạy quanh track khi hover/focus, không tự đổi tab. Reduced motion giữ hình tĩnh.
- Kiểm tra bổ sung: `npm run test:runner-ui` (Chrome, web đang chạy; API fixture không tác động dữ liệu thật).

## Khu vực ban tổ chức
- /organizer nằm trong layout site và dùng tài khoản cá nhân; truy cập từ menu avatar.
- Dashboard có trạng thái chưa đăng nhập, chưa có giải, lỗi tải và danh sách giải của mình.
- Trang quản lý tách thông tin, cự ly, nhân sự, người chạy và đối soát tiền vé; dùng cùng palette và component form/modal.
- Mã nhân sự mặc định thu gọn, chỉ hiển thị khi chủ giải chọn xem; không hiển thị mã EVENT_ADMIN.
- Kiểm thử: npm run test:organizer-ui, bao gồm các viewport 1440/768/390/360px và phản hồi 403.

## Hai nhân vật ở hero (phiên bản cũ, lưu để tái sử dụng)
- HeroRunners.jsx và hero-runners.css: hai nhân vật SVG với trang phục cam / xanh sage, đặt cạnh nội dung ở desktop và dưới nội dung ở mobile.
- Giữ ảnh rừng; thêm quầng sáng, đường chạy và bóng đổ để nhân vật nổi trên nền.
- Rê chuột vào từng nhân vật để chạy; rời chuột sẽ dừng. Bấm để giữ nhịp chạy khi rời chuột; bấm lại để bỏ giữ.
- Trên màn hình cảm ứng, chạm để chạy/dừng. Bàn phím dùng Enter/Space để bật/tắt, Escape để dừng; có focus rõ và aria-pressed.
- Khi người dùng bật reduced motion, hiển thị tư thế chạy tĩnh và tắt toàn bộ chuyển động.
- Bộ kiểm tra SVG cũ nằm tại scripts/checkHeroRunners.js; không chạy với landing 3D hiện tại. test:hero hiện kiểm tra trải nghiệm 3D bên dưới.

- Nhân vật hero có khung chậu liền với thân, hai khớp háng tách biệt và đầu gối gập đúng chiều. Chuyển động hông nhẹ; giữ nguyên bố cục và tương tác của hai nhân vật.

## Xuất hiện khi cuộn
- Hero có lớp sương bằng gradient, tan và dịch nhẹ theo tiến độ cuộn; không cản bấm vào nội dung.
- Tiêu đề rõ dần từ blur; container trượt lên hoặc vào từ trái/phải. Thẻ giải xuất hiện lệch 100ms, FAQ lệch 70ms; mỗi phần chỉ reveal một lần.
- Chuyển động 0,8–0,95 giây, giảm biên độ ngang trên điện thoại. Hỗ trợ reduced motion thay đổi ngay trong phiên; focus bàn phím làm hiện nội dung lập tức.
- Không có JavaScript, nội dung vẫn hiển thị. npm run test:scroll kiểm tra hiệu ứng và các trường hợp này.


## Vòng xoay, chuông và avatar

- “Lịch hẹn với chính mình” dùng carousel có chiều sâu: thẻ chính rõ và lớn, hai thẻ bên thu nhỏ; dữ liệu API thật. Tự chuyển 2 giây, dừng khi hover/focus bàn phím, có nút dừng và các điều khiển thủ công. Sau khi bấm mũi tên bằng chuột, đưa chuột ra ngoài sẽ tiếp tục tự chuyển.
- Lịch trang chủ chỉ hiển thị giải công khai sắp diễn ra. Hiện số đã tải/tổng số và nút Xem thêm giải khi còn trang tiếp theo; không giới hạn cố định ở ba giải. Tối đa năm chấm điều hướng trong một khung nhìn; không tạo thẻ giả khi chỉ có một giải.
- Carousel chuyển thẻ trong 440ms, nội suy transform/opacity đồng bộ; nút trước/sau và chỉ báo nằm trên bộ thẻ, căn giữa bằng grid. Mobile chia hai hàng điều khiển để nút không bị đẩy xuống dưới thẻ.
- Mobile cho thấy mép thẻ kế tiếp để gợi ý vuốt; không tràn viewport. Reduced motion tắt tự chuyển và transition.
- Chuông dành cho tài khoản đã đăng nhập; dấu chưa đọc dựa vào API. Panel có tải/rỗng/lỗi, đóng khi bấm ngoài hoặc Escape và trả focus. Không dùng chấm thông báo giả.
- Header avatar 28px, nền nút trong suốt, viền nhẹ khi tương tác; avatar hồ sơ tròn 88px, bỏ dòng chữ trang trí nhỏ.
- Menu tài khoản Super Admin dẫn đến /admin; người tổ chức đến /organizer. Khu kiểm duyệt không có nút sửa giải, phân công nhân sự, xem vận động viên hoặc xóa vĩnh viễn.
- Duyệt quyền tổ chức và kiểm duyệt giải đều dùng modal với quyết định rõ ràng, lý do bắt buộc, trạng thái đang lưu và lỗi.
- Giao diện chủ giải bị kiểm duyệt hiển thị lý do và khóa các thao tác sửa; tiền vé vẫn có thể từ chối để đối soát.


## Ảnh nhận diện và chuyển khoản tiền vé

- Chủ giải chọn JPG/PNG/WebP từ thiết bị, xem trước ảnh bìa/logo ngay trong form. Dùng nhãn “Chọn ảnh”, “Đổi ảnh”, “Gỡ ảnh”; trạng thái tải/lỗi đặt cạnh vùng ảnh. Khóa lưu khi upload chưa xong.
- Ảnh bìa giữ tỷ lệ khi lưu; crop cover tại thẻ/hero, logo dùng contain trên nền sáng. Không kéo giãn logo. Ảnh thiếu/lỗi dùng ảnh dự phòng.
- Trang đăng ký hiển thị ảnh bìa và logo của đúng giải để người mua nhận diện trước khi điền hồ sơ.
- Ngân hàng chọn từ danh sách, số tài khoản và tên chủ tài khoản nhập riêng. Xem trước QR chỉ bật khi đủ dữ liệu; nhãn nêu rõ đây là mã xem trước.
- QR tiền vé và thông tin người nhận đặt cạnh nhau ở desktop, xếp dọc ở mobile. Có nút sao chép số tài khoản, số tiền và nội dung đơn; giữ thông tin đọc/chọn được khi Clipboard không khả dụng.
- QR tải lỗi phải có hướng dẫn chuyển khoản thủ công và nút tải lại, không để ảnh vỡ. Đơn hết hạn hoặc giải tạm ngừng phải ngừng hiển thị QR thanh toán.
- Phân biệt rõ “chờ chủ giải đối soát” với “đã cấp vé”; không hiển thị yêu cầu PENDING như lỗi, không cho bấm gửi nhiều lần trong lúc chờ.
- Nhắc kiểm tra tên người nhận trong ứng dụng ngân hàng; tên do chủ giải nhập chưa được xác minh tự động.
- Kiểm thử bổ sung: npm run test:event-media-ui.

## Trải nghiệm chạy 3D trên landing

- Cả landing nằm trong khung cảnh 3D; header/footer nền tảng vẫn có thể truy cập. Trạm đánh số 01–05, không dùng 00.
- Người xem bắt đầu ở góc nhìn thứ nhất. Cuộn một lần, nhân vật chạy đến trạm kế tiếp với góc máy bám theo; tiếp tục chuyển qua góc nhìn bên, trên cao, vòng quanh và chính diện.
- Nhân vật có động tác chạy thật theo các khớp; đứng nghỉ khi dừng. Tới trạm nước đưa cốc lên miệng, tới race kit nhận túi, tới đích nhận huy chương và giơ tay ăn mừng. Trạng thái đang chạy/làm động tác hiển thị cạnh nút trước/tiếp.
- Không để một đợt trackpad dài bỏ qua nhiều trạm. Khóa nút chuyển chặng khi động tác chưa xong; vẫn cho mở bảng nội dung hoặc chuyển sang ít chuyển động.
- Thanh nội dung trong cảnh gồm Chọn cự ly / Lịch giải / Cách tham gia / Hỏi đáp. Bảng mở trên nền 3D, tự cuộn khi dài, có nút Đóng và Escape; đóng trả focus đúng nút. Nội dung không còn xếp thành chuỗi section dài dưới cảnh.
- Tạm dừng chuyển động khi bảng mở để đọc/dùng form dễ hơn; đóng tiếp tục hành trình. Wheel trong bảng không được kích hoạt nhân vật.
- Desktop đặt chữ bên trái, cảnh và nhân vật bên phải. Mobile đưa góc máy lên trên, chữ và điều khiển phía dưới, bảng nội dung gần đầy khung.
- Nền xanh đêm, đường đất cam, sương/bụi và bóng đổ mềm; giữ phong cách 3D cách điệu. Sa bàn, race kit và huy chương là minh họa, không phải quyền lợi được cam kết của một giải cụ thể.
- Có nút Xem ít chuyển động; reduced motion, màn hình thấp, thiếu/mất WebGL hoặc tắt JS đều giữ nội dung đầy đủ trong bố cục tĩnh, không giữ khoảng cuộn trống.
- Dùng test:trail-scene, test:camera, test:layout, test:scroll và test:platform-ui để kiểm tra.

## Trợ lý và hỗ trợ khách hàng

- Nút **Hỗ trợ** gọn ở góc dưới phải trên các trang site, dùng cùng xanh rừng, nền giấy và màu cam nhấn. Trên landing có vị trí riêng tránh thanh điều khiển hành trình. Mobile giới hạn bảng theo viewport/safe area, nội dung chat cuộn bên trong.
- Bảng có hai lựa chọn: **Trợ lý nhanh** và **Nhân viên hỗ trợ**. Khách được hỏi hướng dẫn; gửi yêu cầu cho nhân viên cần đăng nhập và giữ đường dẫn quay lại. Không hiển thị nhân viên đang online hoặc thời gian phản hồi chưa được bảo đảm.
- Gắn nhãn **Hướng dẫn tự động** cho câu trả lời từ dữ liệu nội bộ, chỉ dùng **Trợ lý AI** khi provider thật đã phản hồi. Nhãn nằm ở từng câu trả lời để không nhầm các phản hồi trước khi chuyển chế độ.
- Gợi ý câu hỏi ngắn giúp bắt đầu; nguồn tham khảo là liên kết nội bộ đến đúng màn chức năng. Nội dung được render như văn bản, không chạy HTML/Markdown do người dùng hoặc AI cung cấp. Khi chưa có dữ kiện, nói rõ giới hạn và cho phép gửi yêu cầu hỗ trợ.
- Có trạng thái đang tìm câu trả lời, lỗi và Thử lại; khóa gửi khi request đang chạy. Thử lại không nhân đôi câu hỏi trong lịch sử. Khi đổi tài khoản, xóa dữ liệu cuộc chat và hủy request đang chạy.
- Bảng chat có tên qua `aria-labelledby`, lịch sử dùng `role=log`/`aria-live=polite`, focus rõ. Mở đưa focus vào tiêu đề; Escape đóng và trả focus về nút Hỗ trợ. Đây là bảng không modal, không khóa người dùng trong chat. Reduced motion bỏ hiệu ứng mở bảng.
- Tab nhân viên giải thích rõ trao đổi qua yêu cầu, không phải chat trực tiếp. Người dùng nhập tiêu đề/nội dung, có thể dùng câu hỏi gần nhất làm bản nháp; chỉ nội dung họ xác nhận gửi được tạo thành yêu cầu, không tự đẩy toàn bộ lịch sử AI cho nhân viên.
- Yêu cầu có trạng thái Chờ phản hồi / Đã phản hồi / Đã đóng. Người dùng xem lịch sử, bổ sung nội dung và Cập nhật; yêu cầu đã đóng không còn form bổ sung. Không hứa tự chuyển yêu cầu sang chủ giải hoặc tự xử lý hoàn tiền.
- Super Admin dùng `/admin` → **Hỗ trợ khách**: danh sách và hội thoại cạnh nhau trên desktop, xếp dọc trên mobile; lọc trạng thái, phân trang, Làm mới, phản hồi, đóng/mở lại. Bản nháp giữ riêng theo yêu cầu; lỗi gửi giữ nội dung để thử lại. Khóa thao tác xung đột trong lúc đang lưu.
- Hộp thư không chứa thao tác sửa giải, cấp vé, duyệt tiền vé hoặc thay đổi phân quyền. Tên/email người gửi chỉ phục vụ nhân viên hỗ trợ có quyền tại hộp thư.
- Kiểm tra logic bằng `npm run test:support`; kịch bản giao diện `npm run test:support-ui` dùng Chrome và API fixtures, cần web đang chạy. Kiểm tra giao diện có kết quả riêng, không được coi là đã đạt chỉ vì backend đạt.

## Nhân vật và khoảng cách thao tác sau rà soát

- Kiểm tra nhân vật từ trước, sau và bên hông ở cả sáu trạng thái: đứng, hai pha chạy, uống nước, nhận kit và ăn mừng. Áo không nhìn xuyên; bề mặt gối/khuỷu liền khi gập; đế chân tiếp đất không xuyên đường.
- Quai balo phải đi liên tục qua vai và có hai đầu gắn vào túi. Cốc đưa đến miệng, dây huy chương nối quanh cổ; không dùng hiệu ứng ánh sáng để che lỗi hình học.
- Giữ phong cách cách điệu. Bản thử điện ảnh bên dưới dùng model có bộ xương; hướng người thật cần tài sản và bộ động tác chuyên dụng hơn.
- Nhóm nút dùng khoảng cách tối thiểu 12px, căn giữa theo chiều cao và xuống dòng trên mobile; giữa vùng nhập/nội dung với hàng hành động là 20px. Nút “Lịch sử” cùng hàng với nút kiểm duyệt. Nút trong thông báo lỗi có khoảng thở riêng, không dính câu thông báo.
- CSS hộp thư quản trị dùng tên riêng cho danh sách, tin nhắn và trạng thái, tránh ảnh hưởng widget hỗ trợ nổi.
- Đã kiểm tra khoảng cách ở 1440/768/390/360px. Chat được kiểm tra nhập/gửi, thử lại, đổi tài khoản, yêu cầu nhân viên, cuộn riêng, Escape và màn hình nhỏ bằng `npm run test:support-chat`; hộp thư bằng `npm run test:support-ui`.

## Bản thử điện ảnh

- Dùng vận động viên có bộ xương, da liền và chuyển động chạy sẵn. Trang phục cam đất/xanh rừng thống nhất với giao diện. Dáng người cách điệu, không quảng bá như ảnh người thật.
- Không khí bình minh: trời sáng dịu, núi xa theo lớp, rừng thông, sương thấp và bụi bắt sáng. Sương giữ nhẹ, chữ/nút và động tác của nhân vật vẫn phải đọc được.
- Góc cận ở các trạm có chuyển tiêu cự nhẹ để thấy động tác. Không thêm rung camera, flash toàn màn hình hoặc âm thanh tự chạy.
- Bảng số, dây balo và huy chương phải nằm trên trang phục; cốc theo bàn tay và tới miệng. Kiểm tra trực tiếp từ trước/bên/sau sau mỗi lần thay model hoặc socket.
- Không chặn nội dung trong lúc tải model. Tải lỗi dùng nhân vật dự phòng; ít chuyển động/thiếu WebGL vẫn có ảnh và nội dung HTML đầy đủ.
- Bản mới là một thử nghiệm 3D tương tác theo hướng điện ảnh. Chưa có nhân vật photoreal, quần áo mô phỏng vật lý, động tác mocap chuyên dụng hay hậu kỳ DOF/bloom nặng.

## Ví và nạp tiền

- Cấu hình nhận tiền của Super Admin và chủ giải dùng chung trạng thái **Chuyển khoản đang bật / Chuyển khoản đã tắt · Tài khoản được giữ lại / Chưa có tài khoản nhận**. Tắt thu lại phần số tài khoản và QR; muốn sửa khi đang tắt bấm **Đổi tài khoản**. Nút **Xóa tài khoản nhận** tách riêng, xóa cấu hình đang dùng và cho nhập tài khoản khác.
- Các nút bật/tắt/xóa lưu ngay ở trang quản trị đang tồn tại; trạng thái chỉ đổi sau khi API thành công. Lỗi giữ nguyên dữ liệu và có thông báo. Nhóm nút có khoảng cách, xuống dòng trên mobile; đang gửi thì khóa để tránh bấm lặp.
- Trang thanh toán không hiện tài khoản hay QR cũ khi chủ tài khoản tắt hoặc thay ngân hàng. Hiện thông báo không chuyển theo thông tin cũ và giữ mã để liên hệ đối soát nếu đã chuyển. Lịch sử/chứng từ vẫn dành cho người quản trị đúng phạm vi; không dùng tài khoản hiện tại để sửa hướng dẫn của đơn cũ.

- /account/wallet: thẻ số dư xanh rừng chiếm 1/3 bên trái, giữ chiều cao tự nhiên; khối "Nạp tiền vào ví" chiếm 2/3 bên phải để QR và bảng chuyển khoản đủ chỗ. Dưới 800px xếp một cột.
- Ô số tiền và nút "Tạo lệnh nạp" trên một hàng; chip gợi ý 50.000đ–1.000.000đ dùng viền, chip đang chọn đổi viền và chữ sang cam đậm. Giới hạn số tiền và thời hạn mã hiển thị ngay dưới chip.
- Sau khi tạo lệnh, khối chuyển khoản (QR, tài khoản nhận, nội dung = mã, nút sao chép) mở ngay. Lệnh đang chờ là danh sách: mã in đơn cách, nhãn "Chờ đối soát" hoặc "Quá hạn", nút mở lại hướng dẫn.
- Mã quá hạn không hiện QR. Lệnh cũ không có mã hiện chữ "Yêu cầu cũ" (không dùng kiểu chữ của mã) kèm hướng dẫn gửi hỗ trợ.
- /admin → Nạp ví: khối "Tài khoản nhận nạp ví" (BankFields có xem trước QR, lịch sử thay đổi) đặt trên hàng đợi "Đối soát nạp ví" (lọc trạng thái, tìm mã, cờ Quá hạn, hộp thoại xác nhận có ô số tiền thực nhận không điền sẵn).
- Style nằm trong `src/components/site/topup.css`, chỉ dùng token của `globals.css`.
- Kiểm thử: `npm run test:wallet-ui` (Chrome, web đang chạy, API fixtures); xem ảnh `artifacts/wallet-topup-*.png`, `artifacts/admin-topup-*.png`.

## Rà soát Unslop — 19/11/2026

Đã rà soát giao diện theo [Unslop của Damir Sokolovsky](https://github.com/heydamir/unslop) (CC BY 4.0). Kết quả và bằng chứng ban đầu nằm trong [UX_UI_AUDIT_UNSLOP.md](UX_UI_AUDIT_UNSLOP.md). Đợt sửa đầu áp dụng trên nhánh `fix/unslop-ui-polish`; giữ bảng màu, hành trình 3D và lịch giải tự chuyển 2 giây.

### Quy tắc sau đợt sửa đầu

- Lịch giải và các bảng trong cảnh 3D dùng `dialog.showModal()`: nền bị inert, Tab ở trong hộp thoại, Escape chỉ đóng lớp trên. Khi đóng, focus về nút mở ngay sau khi bỏ inert; không để callback trễ lấy lại focus từ thao tác kế tiếp.
- Hỗ trợ là panel không khóa nền. Launcher/chat ẩn khi có `dialog:modal`, giữ nguyên cuộc trò chuyện; Escape của chat bỏ qua khi modal đang mở. Mobile ẩn launcher lúc focus input/select/textarea để không che nhập liệu; panel chat đang mở vẫn cho nhập bình thường.
- Điều khiển hành trình, nút đóng, mũi tên lịch giải, chấm chọn giải và thao tác chính có vùng bấm tối thiểu 44px. Chữ điều khiển hành trình 13–14px, metadata tối thiểu 12px. Bỏ đường tắt chọn cự ly lặp ở hàng dưới; dành chỗ riêng cho nút Hỗ trợ.
- Radius theo vai trò: control 8px, card/panel 12px, overlay 16px. Các token trong `globals.css` là nguồn chung; ngoại lệ như avatar, chấm trạng thái và thẻ minh họa có thể giữ hình riêng.
- Trang tài khoản, tổ chức và marketplace đặt tiêu đề theo tác vụ. Mobile thu gọn phần giới thiệu đăng ký, ẩn hình trang trí marketplace, đưa biểu mẫu/danh sách lên sớm hơn.
- Thẻ giải có ngày chạy từ `dateInfo.raceDate`, định dạng ngày Việt Nam theo múi giờ `Asia/Ho_Chi_Minh`; thiếu/ngày không hợp lệ hiện “Ngày chạy chưa công bố”. Không dựng ngày giả.
- Checkout dùng chữ chính cho giá, nền trung tính cho RunPoints, sentence case cho nhãn; cự ly/cỡ áo có `aria-pressed`, label gắn với input. Bố cục xuống một cột ở 800px, trường nhập một cột ở 480px. Không thay giá, hạn giữ chỗ, tuổi, quốc tịch hay logic thanh toán.
- Card vé/marketplace hover đổi viền và bóng nhẹ; không nâng cả thẻ. Hero và carousel vẫn giữ chuyển động đặc trưng; reduced motion giữ đầy đủ HTML.

Kiểm thử hồi quy mới: `npm run test:ui-polish`. Chạy trên production preview dùng `scripts/uiPolishSsr.cjs` để mô phỏng SSR; `WEB_TEST_URL` trỏ preview local. Ảnh nằm ở `artifacts/ui-polish/`. Chi tiết chuẩn bị preview xem phần cập nhật trong `TECHNOLOGY_AND_LOGIC.md`.

### Tiếp tục tinh chỉnh — 27/11/2026

- Lịch giải dùng mũi tên Lucide 18px, stroke 1.5; giữ nhãn cho trình đọc màn hình, chuyển giải bằng bàn phím và chu kỳ 2 giây.
- Bỏ mũi tên trang trí trên đăng nhập, đăng ký, tài khoản và nút xem vé. Nhãn tài khoản dùng câu thường, tiêu đề “Vé tham gia giải”, “Thông tin người chạy”, “Ảnh đại diện” để nêu rõ tác vụ.
- Nút chỉnh sửa hồ sơ, liên kết ví và liên kết phụ có vùng bấm ít nhất 44px. Liên kết ví có gạch chân để phân biệt với thống kê; số liệu dùng chữ số có chiều rộng đều.
- Tên người chạy dài được xuống dòng trong thẻ; cột nội dung và BIB không ép trang tràn ngang. Hover liên kết phụ và màu avatar chỉ đổi màu/viền, không dịch chuyển vị trí.
- Giữ hướng thiết kế Unslop đã duyệt: giấy sáng, xanh rừng, cam đất; ảnh giải/BIB và hành trình 3D là điểm nhấn. Không thêm hình minh họa hoặc thay thứ tự nội dung.

## Hoàn thiện quản trị theo Unslop — 27/11/2026

Giữ bảng màu và cấu trúc hiện có. Hộp thư hỗ trợ và tri thức trợ lý nâng chữ phụ lên tối thiểu 12px, nội dung phản hồi 14px, trường nhập mobile 16px. Nút lọc, phân trang và công tắc AI có vùng bấm 44px. Tab quản trị/giải chia hai cột trên mobile; nhãn theo tác vụ, bỏ mũi tên trang trí. Bảng người chạy nhận focus để cuộn ngang bằng bàn phím. Nhãn trạng thái tiếng Việt dùng chung, không thay giá trị API hay phân quyền.

## Bộ lọc giải chạy

Nhãn rõ cho từ khóa/thành phố/sắp xếp. Chọn khoảng cự ly bằng radio có vùng bấm 44px, trạng thái chọn rõ và focus bàn phím. Mobile xếp một cột, input 16px. Hiển thị số kết quả và liên kết xóa bộ lọc; chỉ cập nhật sau khi người dùng xác nhận tìm kiếm để tránh danh sách đổi liên tục lúc gõ.

## Favicon người chạy — 01/12/2026

Thay biểu tượng ba vạch bằng dáng người chạy thon gọn theo mẫu đã chọn: đầu nghiêng, bàn tay có nét ngón cái, giày và khớp tay/chân rõ. Giữ silhouette trắng, không thêm đường nét nhỏ bên trong. Theme sáng có sticker đen bo góc; theme tối bỏ nền, chỉ còn người trắng. Hai theme dùng cùng hình SVG, đổi theo `prefers-color-scheme` của trình duyệt/hệ thống.

Đã xem kích thước 16/32/48/64px. ICO dự phòng và biểu tượng lưu màn hình chính dùng nền tối cố định để luôn giữ tương phản; chúng không tự đổi theme.

## Quầy nhân sự trên điện thoại

Trang phân công là điểm vào chung; chỉ hiển thị tab nghiệp vụ đúng vai trò. Tên giải, người thao tác và điểm tập trung/ca trực rõ ràng. Điểm danh và phát kit dùng chung bố cục: quét/tra cứu → chọn đúng người → xác nhận → quét tiếp. Không ghi dữ liệu ngay khi camera nhận mã. Trùng tên phải chọn, vé đã xử lý khóa nút và giữ trạng thái phản hồi.

Nút quét camera nổi bật, luôn có đường nhập BIB và chọn ảnh QR. Modal có nhãn, focus và nút đóng; báo cụ thể khi thiếu HTTPS/quyền camera. Tắt camera khi đóng hoặc ẩn tab. Form mobile xếp dọc, nút có khoảng cách, kết quả có BIB/tên/cự ly/số điện thoại để đối chiếu. Mã nhân sự ẩn khi nhập và chỉ mở xem có chủ đích trong mục đơn/phân công.
