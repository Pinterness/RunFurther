// Trang chính sách quyền riêng tư cho hồ sơ cộng đồng và tin nhắn (P15.3, spec mục 4.7). Đây là server component tĩnh:
// ai cũng đọc được, không cần đăng nhập. Mọi phiên bản văn bản đồng ý lấy từ đúng module mà server dùng để lưu đồng ý,
// nên trang không bao giờ lệch với nội dung người dùng đã tick. Thời hạn lưu khớp TTL trong Message, Conversation, Report.
import Link from 'next/link';
import { CONSENT_HISTORY } from '../../../lib/communityConsent.cjs';
import '../../../components/site/privacy.css';

export const metadata = {
  title: 'Chính sách quyền riêng tư',
  description: 'Hồ sơ cộng đồng và tin nhắn trên RunFurther lưu gì, lưu bao lâu, ai xem được và cách yêu cầu xóa dữ liệu.',
};

const PARTS = { profile: 'Hồ sơ cộng đồng', chat: 'Nhắn tin' };
const partOf = version => PARTS[version.split('-')[0]] ?? 'Văn bản đồng ý';

export default function PrivacyPage() {
  return <div className="page privacy-page">
    <header className="page-heading">
      <p className="section-index">Quyền riêng tư</p>
      <h1>Chính sách quyền riêng tư</h1>
      <p>Trang này nói về hai phần cần bạn đồng ý riêng: hồ sơ cộng đồng và tin nhắn giữa những người chạy. Bên giữ và chịu trách nhiệm về dữ liệu này là nhóm RunFurther, theo Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15 (hiệu lực từ 01-01-2026).</p>
    </header>

    <div className="privacy-body">
      <section aria-labelledby="ai-dung-duoc">
        <h2 id="ai-dung-duoc">Ai dùng được</h2>
        <p>Hồ sơ cộng đồng và nhắn tin chỉ dành cho người đủ 16 tuổi, tính theo ngày sinh trong hồ sơ người chạy. Ngày sinh do bạn tự khai, nhóm không kiểm bằng giấy tờ.</p>
        <p>Cả hai phần đều tắt sẵn. Chúng chỉ bật khi bạn tự tick ô đồng ý; im lặng hay không bấm gì không được tính là đồng ý. Mỗi lần bạn đồng ý, hệ thống lưu thời điểm và mã phiên bản của văn bản bạn đã đọc.</p>
      </section>

      <section aria-labelledby="ho-so">
        <h2 id="ho-so">Hồ sơ cộng đồng</h2>
        <ul className="privacy-list">
          <li>Chỉ thành viên đã đăng nhập xem được hồ sơ. Khách chưa đăng nhập không xem được.</li>
          <li>Hồ sơ hiện họ tên, màu avatar, tên hồ sơ (handle), lời giới thiệu và tháng bạn tạo tài khoản RunFurther. Câu lạc bộ và thành tích tổng hợp chỉ hiện khi bạn bật từng mục.</li>
          <li>Hồ sơ không bao giờ hiện email, số điện thoại, ngày sinh, giấy tờ tùy thân, thông tin sức khỏe, số BIB hay giải bạn sắp chạy.</li>
          <li>Khi bạn đính kèm ảnh vào bài Cộng đồng, ảnh được lưu trên Cloudinary. RunFurther chỉ cấp liên kết có thời hạn cho thành viên được xem bài. Ảnh tin sản phẩm trên Marketplace hiển thị công khai cùng tin.</li>
          <li>Tắt hồ sơ là xóa hẳn hồ sơ cộng đồng. Các cuộc trò chuyện đã có vẫn giữ nguyên.</li>
        </ul>
      </section>

      <section aria-labelledby="tin-nhan">
        <h2 id="tin-nhan">Tin nhắn</h2>
        <ul className="privacy-list">
          <li>Cộng đồng và Marketplace dùng chung cuộc trò chuyện giữa hai tài khoản. Bạn có thể bật lời mời từ Marketplace trong Cài đặt tin nhắn.</li>
          <li>Lời mời nhắn tin mang theo tin đầu tiên, và người nhận đọc được tin này. Chỉ khi người nhận chấp nhận, hai bên mới nhắn tiếp được.</li>
          <li>Bạn chặn được người đã gửi lời mời hoặc đang nhắn tin với bạn, ngay trong lời mời hay cuộc trò chuyện đó. Người bị chặn không nhận được thông báo nào.</li>
          <li>Tin nhắn được lưu trong cơ sở dữ liệu MongoDB Atlas đặt tại Hồng Kông, do nhóm RunFurther thuê; máy chủ ứng dụng chạy trên Render tại Singapore. Tin được lưu dạng chữ, không mã hóa đầu cuối. Mỗi tin tự xóa 12 tháng sau khi gửi; cuộc trò chuyện tự xóa 12 tháng sau tin cuối cùng.</li>
          <li>Khi tin hiện ngay trên màn hình người nhận, máy chủ chỉ gửi một tín hiệu báo có tin mới, không gửi kèm nội dung. Sau đó trình duyệt của người nhận tự tải tin về bằng tài khoản đã đăng nhập.</li>
          <li>Hiện bạn chưa tự xóa được từng tin đã gửi.</li>
        </ul>
      </section>

      <section aria-labelledby="bao-cao">
        <h2 id="bao-cao">Khi có báo cáo</h2>
        <p><strong>Super Admin chỉ đọc đúng tin bị báo cáo.</strong> Khi bạn báo cáo một tin, hệ thống lưu bản chụp đúng tin đó trong 12 tháng, kèm lý do bạn chọn và ghi chú bạn viết (nếu có). Màn hình xử lý báo cáo hiện bản chụp này cùng tên và màu avatar hiện tại của hai người; màn hình này không hiện email, cũng không hiện các tin khác trong cuộc.</p>
        <p>Nhóm RunFurther không có màn hình nào khác để đọc tin nhắn, và cam kết không mở cơ sở dữ liệu để đọc tin của bạn.</p>
        <p>Nếu báo cáo đúng, Super Admin có thể khóa quyền nhắn tin của người bị báo cáo. Người bị khóa vẫn đặt vé, dùng ví và đọc lại các cuộc đã có như bình thường.</p>
      </section>

      <section aria-labelledby="quyen-cua-ban">
        <h2 id="quyen-cua-ban">Quyền của bạn</h2>
        <ul className="privacy-list">
          <li>Xem, sửa hoặc tắt hồ sơ cộng đồng trong tab “Cộng đồng” của <Link href="/account#community">trang tài khoản</Link>.</li>
          <li>Rút đồng ý nhắn tin bằng nút “Tắt nhắn tin” ở cùng tab. Sau đó bạn không gửi hay nhận tin mới nữa; tin cũ vẫn xem được và tự xóa theo thời hạn ở trên.</li>
          <li>Bỏ chặn một người trong danh sách “Người bạn đã chặn” ở cùng tab.</li>
        </ul>
      </section>

      <section id="yeu-cau-xoa" aria-labelledby="yeu-cau-xoa-title">
        <h2 id="yeu-cau-xoa-title">Yêu cầu xóa dữ liệu</h2>
        <p>Muốn xóa dữ liệu mà bạn chưa tự xóa được trên trang, ví dụ các tin đã gửi, bạn gửi yêu cầu cho nhân viên. Bạn cần đăng nhập trước.</p>
        <ol className="privacy-list">
          <li>Bấm nút <strong>Hỗ trợ</strong> ở góc dưới màn hình.</li>
          <li>Chọn tab <strong>Nhân viên hỗ trợ</strong>.</li>
          <li>Bấm <strong>Gửi yêu cầu mới</strong> và ghi rõ bạn muốn xóa dữ liệu nào.</li>
        </ol>
        <p>Nhóm RunFurther xử lý từng yêu cầu bằng tay và trả lời ngay trong yêu cầu đó.</p>
      </section>

      <section aria-labelledby="phien-ban">
        <h2 id="phien-ban">Các phiên bản văn bản đồng ý</h2>
        <p>Văn bản đã dùng thì không bao giờ bị sửa. Khi nội dung thay đổi, nhóm thêm một phiên bản mới, còn các phiên bản cũ vẫn hiện ở đây để bạn biết mình đã đồng ý với nội dung nào.</p>
        <ol className="privacy-versions">
          {CONSENT_HISTORY.map(entry => <li key={entry.version} id={entry.version}>
            <h3>{partOf(entry.version)} <code>{entry.version}</code></h3>
            <p>{entry.text}</p>
          </li>)}
        </ol>
      </section>
    </div>
  </div>;
}
