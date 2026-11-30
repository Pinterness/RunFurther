// Trang nguồn ảnh: ghi tác giả, giấy phép, đường dẫn ảnh gốc và phần đã chỉnh sửa cho các ảnh bìa dùng ảnh Creative
// Commons, và ghi rõ ảnh nào là ảnh minh họa tạo bằng AI. Danh sách lấy từ src/lib/imageCredits.cjs, cùng nguồn với
// script tải ảnh lên, nên không lệch nhau. Server component tĩnh, ai cũng xem được.
import { DEMO_BANNERS } from '../../../lib/imageCredits.cjs';
import '../../../components/site/privacy.css';

export const metadata = {
  title: 'Nguồn ảnh | RunFurther',
  description: 'Tác giả, giấy phép và nguồn của các ảnh bìa giải chạy trên RunFurther.',
};

export default function ImageCreditsPage() {
  return <div className="page privacy-page">
    <header className="page-heading">
      <p className="section-index">Nguồn ảnh</p>
      <h1>Nguồn ảnh</h1>
      <p>Ảnh bìa của các giải dưới đây là ảnh phong cảnh dùng theo giấy phép Creative Commons, hoặc ảnh minh họa tạo bằng AI. Ảnh không chụp từ giải chạy có thật và không thuộc ban tổ chức giải nào.</p>
    </header>
    <div className="privacy-body">
      <ol className="privacy-versions">
        {DEMO_BANNERS.map(item => <li key={item.slug} id={item.slug}>
          <h3>{item.event}</h3>
          <p>
            {item.subject}.{' '}
            {item.author
              ? <>Ảnh “{item.title}” của {item.author}, <a href={item.licenseUrl} rel="license noreferrer" target="_blank">{item.license}</a>, qua <a href={item.source} rel="noreferrer" target="_blank">Wikimedia Commons</a>.</>
              : <>{item.license}.</>}
            {' '}{item.changes}
          </p>
        </li>)}
      </ol>
    </div>
  </div>;
}
