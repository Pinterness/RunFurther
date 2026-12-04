'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, X } from 'lucide-react';
import useJourneyController from './useJourneyController';
import './trail-scene.css';

const checkpoints = [
  { name: 'Xuất phát', title: 'Bước ra ngoài.', accent: 'Chạy xa hơn.', body: 'Tìm giải chạy, chọn cự ly và bắt đầu từ vạch xuất phát của bạn.', href: '/events', action: 'Tìm giải chạy',
    stillBody: 'Tìm giải chạy hợp với bạn, chọn cự ly và đăng ký trong vài phút.', alt: 'Vạch xuất phát trên đường chạy giữa rừng thông' },
  { name: 'Trạm nước', title: 'Nghỉ một nhịp.', accent: 'Đi thêm một chặng.', body: 'Một ngụm nước, một hơi thở sâu. Khám phá lịch giải trong khi chuẩn bị cho chặng đường tiếp theo.', href: '#events-heading', action: 'Khám phá các giải',
    alt: 'Người chạy dừng ở trạm nước cột mốc 5 km' },
  { name: 'Cung đường', title: 'Mỗi người một nhịp.', accent: 'Mỗi bước một hành trình.', body: 'Nhìn lại cung đường từ trên cao. Chọn 5, 10, 21 hay 42 km phù hợp với nhịp chạy của bạn.', href: '#your-distance', action: 'Chọn cự ly của bạn',
    // Ở chế độ tĩnh, phần "Chọn cự ly" nằm ngay dưới đã dùng câu "Mỗi người một nhịp…", nên trạm này đổi câu để không lặp.
    stillTitle: 'Nhìn cung đường từ trên cao.', stillAccent: 'Rồi chọn cự ly của bạn.',
    stillBody: '5 km cho lần đầu, 10 hay 21 km khi đã quen nhịp, 42 km cho thử thách lớn nhất.', alt: 'Cung đường chạy nhìn từ trên cao với cột mốc 21 km' },
  { name: 'Race kit', title: 'Nhận hành trang.', accent: 'Mang theo háo hức.', body: 'Nhận race kit và tiếp tục đến vạch đích. Tìm hiểu các bước đăng ký, nhận vé và check-in ngay tại đây.', href: '#how-it-works', action: 'Cách tham gia giải',
    alt: 'Người chạy nhận race kit bên đường' },
  { name: 'Về đích', title: 'Một tấm huy chương.', accent: 'Một khởi đầu mới.', body: 'Bạn đã hoàn thành hành trình. Giờ là lúc chọn một đường chạy thật và viết câu chuyện của riêng mình.', href: '/register', action: 'Bắt đầu hành trình',
    alt: 'Người chạy giơ tay qua vạch đích' },
];
// Ảnh tĩnh của từng trạm, chụp từ chính cảnh 3D (scripts/captureJourneyStills.js). Dùng khi không có cảnh 3D: chế độ
// ít chuyển động, WebGL lỗi, màn hình thấp hay tắt JavaScript.
const still = (index, mobile) => '/assets/landing/journey-0' + (index + 1) + (mobile ? '-mobile' : '') + '.webp';
const panelNames = { distance: 'Chọn cự ly', events: 'Lịch giải', guide: 'Cách tham gia', faq: 'Hỏi đáp' };
const hashes = { '#your-distance': 'distance', '#events-heading': 'events', '#how-it-works': 'guide', '#questions': 'faq' };
const activityLabels = { idle: '', running: 'Đang chạy đến trạm tiếp theo…', drinking: 'Tiếp nước trước chặng mới…', 'receiving-kit': 'Nhận race kit…', medal: 'Nhận huy chương về đích…' };

export default function TrailScene({ panels = {} }) {
  const root = useRef(null), canvasHost = useRef(null), dialog = useRef(null), returnFocus = useRef(null);
  const [enhanced, setEnhanced] = useState(false), [chapter, setChapter] = useState(0);
  const [simple, setSimple] = useState(false), [failed, setFailed] = useState(false);
  const [activity, setActivity] = useState('idle'), [panel, setPanel] = useState(null);
  const motionButton = useRef(null), restoreMotionFocus = useRef(false);
  useEffect(() => {
    if (restoreMotionFocus.current && motionButton.current && enhanced !== simple) {
      motionButton.current.focus({ preventScroll: true });
      restoreMotionFocus.current = false;
    }
  }, [enhanced, simple]);
  const controller = useJourneyController({ root, canvasHost, simple, failed, panel, setFailed, setEnhanced, setChapter, setActivity });
  const busy = activity !== 'idle';
  const Panel = enhanced ? 'dialog' : 'div';

  function openPanel(key) {
    if (!enhanced) { root.current.querySelector('[data-panel-page="' + key + '"]')?.scrollIntoView({ behavior: 'instant', block: 'start' }); return; }
    returnFocus.current = document.activeElement;
    setPanel(key);
  }
  function closePanel() {
    setPanel(null);
  }
  useEffect(() => {
    if (!panel || !enhanced) return;
    const element = dialog.current;
    // The browser keeps focus inside the top layer and makes the header/chat inert.
    element.showModal();
    element.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      element.close();
      document.body.style.overflow = overflow;
      // Restore after React has removed inert, without a delayed frame that can
      // steal focus from a subsequent Escape or a newly opened panel.
      if (!root.current) return;
      const target = returnFocus.current;
      if (target instanceof HTMLElement && target.isConnected && !target.closest('[inert]')) target.focus({ preventScroll:true });
      else root.current.querySelector('.immersive-panel-trigger')?.focus({ preventScroll:true });
    };
  }, [panel, enhanced]);
  useEffect(() => {
    const followHash = () => {
      const key = hashes[location.hash];
      if (key && enhanced) { returnFocus.current = root.current.querySelector('.immersive-panel-trigger[data-panel="' + key + '"]'); setPanel(key); }
    };
    followHash(); window.addEventListener('hashchange', followHash);
    return () => window.removeEventListener('hashchange', followHash);
  }, [enhanced]);
  useEffect(() => { if (!enhanced) setPanel(null); }, [enhanced]);

  function go(index) {
    if (controller.current) controller.current.go(index);
    else root.current.querySelectorAll('.immersive-chapter')[index].scrollIntoView({ behavior: 'instant', block: 'start' });
  }
  function toggleSimple() {
    restoreMotionFocus.current = true;
    setPanel(null); root.current.scrollIntoView({ behavior: 'instant', block: 'start' }); setSimple(value => !value);
  }
  function anchors(event) {
    const link = event.target.closest('a[href^="#"]');
    const key = link && hashes[link.getAttribute('href')];
    if (key && enhanced) { event.preventDefault(); openPanel(key); }
  }

  return <section ref={root} className="landing-hero immersive-journey" data-enhanced={enhanced} data-chapter={chapter} data-activity={activity} data-panel-open={Boolean(panel)} aria-label="Hành trình RunFurther" onClickCapture={anchors}>
    <div className="immersive-stage">
      <div className="immersive-visual">
        <div className="immersive-canvas" ref={canvasHost} aria-hidden="true" />
        {checkpoints.map((item, i) => <div key={i} className={'immersive-chapter immersive-chapter-' + i}
          data-current={chapter === i ? 'true' : undefined}
          inert={enhanced && (chapter !== i || Boolean(panel))}
          aria-hidden={enhanced && (chapter !== i || Boolean(panel)) ? true : undefined}>
          {!enhanced && <picture className="immersive-chapter-photo">
            {i === 0 && <source media="(max-width: 760px)" srcSet={still(i, true)} />}
            <img src={still(i)} alt={item.alt} width="1600" height="900" loading={i === 0 ? 'eager' : 'lazy'} fetchPriority={i === 0 ? 'high' : undefined} />
          </picture>}
          <div className="immersive-copy">
            <p className="immersive-station">{item.name}</p>
            {i === 0 ? <h1 id="hero-heading">{item.title} <span>{item.accent}</span></h1>
              : <h2>{(!enhanced && item.stillTitle) || item.title} <span>{(!enhanced && item.stillAccent) || item.accent}</span></h2>}
            <p className="immersive-description">{(!enhanced && item.stillBody) || item.body}</p>
            <div className="hero-actions">
              <Link className="action-primary" href={item.href}>{item.action}<ArrowUpRight size={18} aria-hidden="true" /></Link>
              {!enhanced && !failed && simple && i === 0 && <button ref={motionButton} type="button" className="immersive-motion-toggle" onClick={toggleSimple}>Bật lại 3D</button>}
              {i === 4 && <a className="hero-secondary" href="#questions">Hỏi đáp</a>}
            </div>
            {i === 2 && <p className="immersive-disclaimer">Sa bàn minh họa. Lộ trình chính thức tại trang của từng giải.</p>}
            {i === 3 && <p className="immersive-disclaimer">Race kit minh họa. Vật phẩm thực tế tùy theo ban tổ chức.</p>}
          </div>
        </div>)}
      </div>
      <div className="immersive-controls" inert={enhanced && Boolean(panel)}>
        <div className="immersive-timeline">
          <nav aria-label="Các trạm hành trình">{checkpoints.map((item,i) => <button key={i} type="button"
            aria-label={'Trạm ' + (i + 1) + ': ' + item.name} aria-current={enhanced && chapter === i ? 'step' : undefined}
            disabled={enhanced && busy} onClick={() => go(i)}>
            <span>{String(i + 1).padStart(2,'0')}</span><span>{item.name}</span>
          </button>)}</nav>
          <div className="immersive-step-controls">
            <span className="immersive-scroll-hint" aria-hidden="true">{busy ? "Đang chuyển trạm…" : "Cuộn để chuyển trạm"}</span>
            <button className="immersive-step-previous" type="button" disabled={!enhanced || busy || chapter === 0} aria-label="Trạm trước" onClick={() => controller.current?.previous()}><ArrowLeft size={18} aria-hidden="true" /></button>
            <button className="immersive-step-next" type="button" disabled={!enhanced || busy || chapter === 4} aria-label="Trạm tiếp theo" onClick={() => controller.current?.next()}><ArrowRight size={18} aria-hidden="true" /></button>
          </div>
        </div>
        <div className="immersive-utilities">
          <div className="immersive-library" aria-label="Khám phá RunFurther">{Object.entries(panelNames).map(([key,label]) =>
            <button type="button" key={key} className="immersive-panel-trigger" data-panel={key} onClick={() => openPanel(key)}>{label}</button>)}</div>
          <div className="immersive-controls-actions">{enhanced && <button type="button" ref={motionButton} className="immersive-motion-toggle" onClick={toggleSimple}>Xem ảnh tĩnh</button>}</div>
        </div>
        <p className="sr-only" role="status">{busy ? activityLabels[activity] : 'Trạm ' + (chapter + 1) + ': ' + checkpoints[chapter].name}</p>
        <span className="immersive-progress" aria-hidden="true" />
      </div>
      <Panel className="immersive-panel-dialog" ref={dialog} role={enhanced && panel ? 'dialog' : undefined} aria-modal={enhanced && panel ? true : undefined} aria-labelledby={enhanced && panel ? 'immersive-panel-title' : undefined} tabIndex={enhanced && panel ? -1 : undefined} data-open={panel || ''}
        onKeyDown={event => {
          if (!enhanced || !panel || event.target.closest('dialog') !== event.currentTarget) return;
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePanel(); return; }
          if (event.key !== 'Tab') return;
          const items = [...event.currentTarget.querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex="0"]')]
            .filter(node => !node.disabled && node.tabIndex >= 0 && node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden' && !node.closest('[hidden],[inert],[aria-hidden="true"]'));
          event.preventDefault();
          if (!items.length) return;
          const index = items.indexOf(document.activeElement);
          const next = index < 0 ? (event.shiftKey ? items.length - 1 : 0) : (index + (event.shiftKey ? -1 : 1) + items.length) % items.length;
          items[next].focus();
        }}
        onCancel={event => { event.preventDefault(); closePanel(); }} onClick={event => {
          if (!enhanced || event.target !== event.currentTarget) return;
          const rect = event.currentTarget.getBoundingClientRect();
          if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closePanel();
        }}>
        {enhanced && panel && <div className="immersive-panel-header"><h2 id="immersive-panel-title">{panelNames[panel]}</h2><button type="button" className="immersive-panel-close" aria-label="Đóng nội dung" onClick={closePanel}>Đóng <X size={18} aria-hidden="true" /></button></div>}
        {Object.entries(panels).map(([key,content]) => <div key={key} className="immersive-panel-page" data-panel-page={key} hidden={enhanced && panel !== key}>{content}</div>)}
      </Panel>
      {failed && <p className="immersive-fallback-note" role="status">Chế độ ảnh tĩnh đang được sử dụng. Bạn vẫn có thể khám phá và đăng ký giải.</p>}
      <noscript><style>{'.immersive-controls nav,.immersive-motion-toggle,.immersive-step-controls,.immersive-library{display:none}'}</style></noscript>
    </div>
  </section>;
}
