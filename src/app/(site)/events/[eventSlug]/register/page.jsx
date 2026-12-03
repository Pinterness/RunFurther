'use client';
import { API_BASE_URL, readApiJson } from '../../../../../lib/apiUrl';

import { useState, useEffect, useRef, use } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Clock3, CircleCheck } from 'lucide-react';
import '../../../../../components/site/checkout.css';
import { api } from '../../../../../lib/clientApi';
import { loadPaymentReviews, paymentReviewOf } from '../../../../../lib/bookingGroups';
import EventPhoto from '../../../../../components/site/EventPhoto';
import TransferDetails from '../../../../../components/site/TransferDetails';
import { birthdayError } from '../../../../../lib/runnerValidation.cjs';
import BirthdayField from '../../../../../components/site/BirthdayField';
import NationalitySelect from '../../../../../components/site/NationalitySelect';
import { registrationPhase } from '../../../../../lib/eventPhase';
import { formatPrice } from '../../../../../lib/format';
import { eventAddons } from '../../../../../lib/eventAddons.cjs';

// Câu báo theo paymentBlockedReason của GET /bookings/:id.
const PAYMENT_BLOCKED_REASONS = {
  EVENT_UNAVAILABLE: 'Giải đang bị ẩn hoặc tạm ngừng.',
  EVENT_CANCELLED: 'Giải đã hủy.',
  EVENT_COMPLETED: 'Giải đã kết thúc.',
  EVENT_NOT_OPEN: 'Giải chưa mở bán.',
};

export default function RegistrationPage({ params, searchParams }) {
  const router = useRouter();
  const unwrappedParams = use(params);
  const eventSlug = unwrappedParams.eventSlug;
  // "Tiếp tục thanh toán" ở Vé của tôi (/account) mở trang này kèm ?booking=<mã đơn> để vào thẳng bước thanh toán.
  const resumeParam = use(searchParams)?.booking;
  const resumeBookingId = typeof resumeParam === 'string' && /^[a-f0-9]{24}$/i.test(resumeParam) ? resumeParam : null;
  // Mã đơn đã thử mở; so theo mã để chuyển sang ?booking= khác (cùng trang) vẫn mở được đơn mới.
  const resumeTried = useRef(null);

  const [loading, setLoading] = useState(true);
  const [event, setEvent] = useState(null);
  const [categories, setCategories] = useState([]);
  // Giai đoạn đăng ký khi giải không mở (vào thẳng link của giải đã đóng, đã hủy…): hiện lời báo thay cho form.
  const [closedPhase, setClosedPhase] = useState(null);
  const [selectedCat, setSelectedCat] = useState(null);

  // Runner info form state
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [gender, setGender] = useState('Nam');
  const [birthday, setBirthday] = useState('');
  const [confirmedBirthday, setConfirmedBirthday] = useState('');
  const [nationality, setNationality] = useState('Việt Nam');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [emergencyPhone, setEmergencyPhone] = useState('');
  const [shirtSize, setShirtSize] = useState('M');
  const [club, setClub] = useState('');

  // Lựa chọn theo mã để mỗi giải có thể bán các dịch vụ riêng.
  const [selectedAddonCodes, setSelectedAddonCodes] = useState([]);
  const [addonError, setAddonError] = useState('');
  const addonGroup = useRef(null);
  useEffect(() => { if (addonError) addonGroup.current?.focus(); }, [addonError]);
  const [pointsBalance, setPointsBalance] = useState(0);
  const [usePoints, setUsePoints] = useState(false);

  // Flow & Hold state
  const [step, setStep] = useState(1); // 1: Form, 2: Payment/Hold, 3: Success
  const [submitting, setSubmitting] = useState(false);
  const [bookingData, setBookingData] = useState(null);
  const [confirmData, setConfirmData] = useState(null);
  const [secondsLeft, setSecondsLeft] = useState(600);
  const [errorMessage, setErrorMessage] = useState('');
  const [transferPending, setTransferPending] = useState(false);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileState, setProfileState] = useState('');
  useEffect(() => {
    let active = true;
    async function loadProfile() {
      try {
        if (!localStorage.getItem('rf_token')) { setProfileState('guest'); return; }
        const { user, profile } = await api('/auth/me');
        if (!active) return;
        setFullName(user.fullName || ''); setEmail(user.email || ''); setPhone(user.phone || '');
        setBirthday(profile.birthday); setGender(profile.gender === 'Không chia sẻ' ? 'Khác' : profile.gender);
        setNationality(profile.nationality); setClub(profile.club); setShirtSize(profile.shirtSize);
        setEmergencyContact(profile.emergencyContact); setEmergencyPhone(profile.emergencyPhone);
        setProfileState('loaded');
      } catch (error) { if (active) setProfileState(error.status === 401 ? 'guest' : 'failed'); }
      finally { if (active) setProfileLoading(false); }
    }
    loadProfile();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (step !== 2 || !bookingData?.booking?._id) return;
    let disposed = false;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const token = localStorage.getItem('rf_token');
        const response = await fetch(`${API_BASE_URL}/bookings/${bookingData.booking._id}`, { headers: { Authorization: `Bearer ${token}` } });
        const data = await readApiJson(response);
        if (disposed) return;
        if (!response.ok) throw new Error(data.message);
        setSecondsLeft(data.holdSecondsRemaining);
        setBookingData(previous => ({ ...previous, ...(data.bankInfo !== undefined ? { bankInfo: data.bankInfo, vietQrUrl: data.vietQrUrl } : {}), paymentBlocked: data.paymentBlocked, paymentBlockedReason: data.paymentBlockedReason, transferBlocked: data.transferBlocked, automaticConfirmation: data.automaticConfirmation }));
        if (data.booking.status === 'PAID' && data.registration) {
          setConfirmData({ ...data, bibNumber: data.registration.bibNumber });
          setErrorMessage('');
          setStep(3);
        }
      } catch (error) { if (!disposed) setErrorMessage(error.message); }
      finally { inFlight = false; }
    };
    const timer = setInterval(refresh, 5000);
    return () => { disposed = true; clearInterval(timer); };
  }, [step, bookingData?.booking?._id]);

  useEffect(() => {
    const token = localStorage.getItem('rf_token');
    if (!token) return;
    fetch((API_BASE_URL) + '/wallet', { headers: { Authorization: 'Bearer ' + token } })
      .then(r => r.ok ? r.json() : null).then(data => { if (data) setPointsBalance(data.runPoints.balance); }).catch(() => {});
  }, []);

  // Fetch Event & Categories
  useEffect(() => {
    async function loadEventData() {
      try {
        const apiUrl = API_BASE_URL;
        // Trang chi tiết có trạng thái và khung giờ đăng ký; lỗi thì không chặn form, backend vẫn kiểm lúc giữ chỗ.
        const [res, detail] = await Promise.all([
          fetch(`${apiUrl}/events/${eventSlug}/categories`),
          fetch(`${apiUrl}/events/${eventSlug}`).then(response => (response.ok ? readApiJson(response) : null)).catch(() => null),
        ]);
        const phase = detail?.event ? registrationPhase(detail.event) : null;
        if (phase && !phase.open) setClosedPhase(phase);
        if (!res.ok) throw new Error('Không tải được thông tin giải chạy.');
        if (res.ok) {
          const data = await readApiJson(res);
          setEvent(data.event);
          setSelectedAddonCodes([]);
          setCategories(data.categories || []);
          if (data.categories && data.categories.length > 0) {
            setSelectedCat(data.categories[0]);
          }
        }
      } catch (err) {
        setErrorMessage(err.message);
      } finally {
        setLoading(false);
      }
    }
    loadEventData();
  }, [eventSlug]);

  // Mở lại đơn giữ chỗ cũ: chờ tải xong giải và hồ sơ (để cự ly đã tải không ghi đè cự ly của đơn), rồi đọc đơn
  // qua GET /bookings/:id. API chỉ trả đơn của chính người đăng nhập. Đơn đã thanh toán thì hiện vé; đơn hết hạn
  // hoặc đã hủy thì báo. Hồ sơ tải lỗi vẫn mở được đơn, vì đọc đơn chỉ cần token.
  useEffect(() => {
    if (!resumeBookingId || resumeTried.current === resumeBookingId || loading || profileLoading || !['loaded', 'failed'].includes(profileState)) return;
    resumeTried.current = resumeBookingId;
    // Mỗi mã đơn chỉ thử một lần, nên không hủy kết quả khi deps đổi; React bỏ qua setState sau khi trang đã đóng.
    async function resumeBooking() {
      // Mở đơn khác (đổi ?booking= trên cùng trang) thì bỏ trạng thái của đơn trước.
      setTransferPending(false); setErrorMessage(''); setBookingData(null); setConfirmData(null); setStep(1);
      try {
        // Đọc kèm yêu cầu đối soát của chính người dùng: đơn đã gửi đối soát thì khóa nút trả tiền, để không trả
        // hai lần (chuyển khoản rồi lại trả bằng ví). Không đọc được thì dừng, không mở màn thanh toán.
        const [data, payments] = await Promise.all([api('/bookings/' + resumeBookingId), loadPaymentReviews(api)]);
        const { booking } = data;
        const review = paymentReviewOf(payments, booking);
        if (booking.eventId?.slug && booking.eventId.slug !== eventSlug) throw new Error('Đơn này thuộc giải khác. Mở lại từ Vé của tôi trong trang tài khoản.');
        const category = categories.find(item => item._id === (booking.categoryId?._id ?? booking.categoryId)) ?? booking.categoryId;
        if (category && typeof category === 'object') setSelectedCat(category);
        if (booking.status === 'PAID') {
          // Vé đã chuyển nhượng cho người khác thì API không trả registration của mình nữa.
          if (!data.registration) { setErrorMessage(`Đơn ${booking.orderCode} đã thanh toán. Vé nằm trong Vé của tôi, hoặc đã được chuyển nhượng.`); return; }
          setConfirmData({ ...data, bibNumber: data.registration.bibNumber });
          setStep(3);
          return;
        }
        if (booking.status !== 'HOLD' || data.holdSecondsRemaining <= 0) {
          // Hết giờ khi chuyển khoản còn chờ đối soát: chủ giải không duyệt được đơn đã hết hạn nữa, nên không mời đặt
          // lại (sẽ trả hai lần cho một suất) mà dặn liên hệ chủ giải.
          if (review?.status === 'PENDING' && review.submitted) setErrorMessage(`Đơn ${booking.orderCode} đã hết giờ giữ chỗ khi chuyển khoản còn chờ đối soát. Nếu bạn đã chuyển tiền, đừng đặt lại hay chuyển thêm; hãy liên hệ chủ giải để được xác nhận hoặc hoàn tiền.`);
          else setErrorMessage(`Đơn ${booking.orderCode} đã hết thời gian giữ chỗ hoặc đã hủy.${closedPhase ? '' : ' Bạn có thể đặt lại bằng form bên dưới.'}`);
          return;
        }
        if (review?.status === 'PENDING' && review.submitted) setTransferPending(true);
        if (review?.status === 'REJECTED') setErrorMessage(`Chủ giải đã từ chối đối soát chuyển khoản của đơn này${review.note ? ` (lý do: ${review.note})` : ''}. Nếu đã chuyển tiền, hãy liên hệ chủ giải trước khi thanh toán lại.`);
        setBookingData(data);
        setSecondsLeft(data.holdSecondsRemaining);
        setStep(2);
      } catch (error) {
        setErrorMessage(error.status === 404 ? 'Không tìm thấy đơn này trong tài khoản của bạn.' : error.message);
      }
    }
    resumeBooking();
  }, [resumeBookingId, loading, profileLoading, profileState, categories, eventSlug, closedPhase]);

  // 10-minute hold countdown timer
  useEffect(() => {
    if (step !== 2 || secondsLeft <= 0) return;
    const interval = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          setErrorMessage('Thời gian giữ chỗ 10 phút đã hết hạn. Vui lòng tạo lại đơn.');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [step, secondsLeft]);

  // Giá trước giữ chỗ chỉ là dự kiến; màn thanh toán dùng số tiền và bản chụp do server trả.
  const basePrice = selectedCat?.price ?? 0;
  const addonsForSale = eventAddons(event).filter(item => item.enabled === true);
  const selectedAddons = addonsForSale.filter(item => selectedAddonCodes.includes(item.code));
  const addonsTotal = selectedAddons.reduce((sum, item) => sum + item.price, 0);
  const totalAmount = basePrice + addonsTotal;
  const pointsDiscount = usePoints ? Math.min(Math.floor(pointsBalance), Math.floor(totalAmount / 2000)) * 1000 : 0;
  const finalAmount = Math.max(0, totalAmount - pointsDiscount);

  const formatCurrency = (val) => Number(val).toLocaleString('vi-VN') + 'đ';
  const formatTimer = (secs) => {
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  // Step 1 -> Step 2: Create 10-Minute Hold
  const handleCreateHold = async (e) => {
    e.preventDefault();
    setAddonError('');
    setErrorMessage('');
    setSubmitting(true);

    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('rf_token') : null;
      if (!token) throw new Error('Vui lòng đăng nhập trước khi đăng ký giải.');
      if (!event?._id || !selectedCat?._id) throw new Error('Vui lòng chọn cự ly hợp lệ.');
      const dateError = birthdayError(birthday, { required: true, minAge: selectedCat.rules?.minAge, raceDate: event.dateInfo?.raceDate });
      if (dateError) throw new Error(dateError);
      const apiUrl = API_BASE_URL;

      const res = await fetch(`${apiUrl}/bookings/hold`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          eventId: event._id,
          categoryId: selectedCat?._id || categories[0]?._id,
          runnerInfo: {
            fullName,
            email,
            phone,
            gender,
            birthday,
            confirmedBirthday,
            nationality,
            emergencyContact,
            emergencyPhone,
            shirtSize,
            club,
          },
          addons: selectedAddons.map(item => item.code),
          usePoints,
        }),
      });

      const data = await readApiJson(res);
      if (!res.ok) {
        if (res.status === 409 && data.code === 'ADDON_UNAVAILABLE') {
          setAddonError('Một dịch vụ không còn được bán. Bỏ chọn dịch vụ đó để tiếp tục.');
          return;
        }
        // Đang có đơn giữ chỗ ở giải này (mở form ở tab khác, bấm lại sau khi tải lại trang): mở lại đúng đơn đó
        // để thanh toán, thay vì giữ thêm một suất.
        const heldId = data.code === 'BOOKING_HOLD_EXISTS' ? data.details?.bookingId : null;
        if (typeof heldId === 'string' && /^[a-f0-9]{24}$/i.test(heldId)) {
          // Đang đứng đúng link của đơn đó mà mở đơn bị lỗi (mạng chập chờn): chuyển về cùng URL không mở lại được,
          // nên báo rõ để người dùng tải lại trang.
          if (heldId === resumeBookingId) throw new Error(`${data.message} Tải lại trang để mở đơn đang giữ.`);
          router.replace(`/events/${eventSlug}/register?booking=${heldId}`);
          return;
        }
        throw new Error(data.message || 'Không thể tạo đơn giữ chỗ.');
      }

      setBookingData(data);
      setSecondsLeft(data.holdSecondsRemaining || 600);
      setStep(2);
    } catch (err) {
      setErrorMessage(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  // Step 2 -> Step 3: Confirm Payment
  const handleConfirmPayment = async (method = 'VIETQR') => {
    if (!bookingData?.booking?._id) return;
    setErrorMessage('');
    setSubmitting(true);

    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('rf_token') : null;
      const apiUrl = API_BASE_URL;

      const res = await fetch(`${apiUrl}/bookings/${bookingData.booking._id}/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ paymentMethod: method }),
      });

      const data = await readApiJson(res);
      if (!res.ok) {
        throw new Error(data.message || 'Xác nhận thanh toán không thành công.');
      }

      if (data.pending) {
        setTransferPending(true);
        return;
      }
      setConfirmData(data);
      setStep(3);
    } catch (err) {
      setErrorMessage(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || profileLoading) return <div className="runner-shell" role="status">Đang tải thông tin đăng ký...</div>;
  // Đăng nhập xong quay lại đúng trang, giữ cả ?booking= để vẫn mở lại được đơn đang giữ chỗ.
  const returnPath = '/events/' + eventSlug + '/register' + (resumeBookingId ? '?booking=' + resumeBookingId : '');
  if (profileState === 'guest') return <div className="runner-shell runner-guest"><h1>Đăng nhập để đăng ký giải.</h1><p>Hồ sơ người chạy của bạn sẽ được tự điền khi mua vé.</p><Link className="button-primary" href={'/login?next=' + encodeURIComponent(returnPath)}>Đăng nhập</Link><Link className="text-action" href={'/register?next=' + encodeURIComponent(returnPath)}>Tạo tài khoản</Link></div>;
  return (
    <div className="page-container checkout-page" style={{ maxWidth: 1100, margin: '0 auto', padding: '24px 16px' }}>
      {event && <div className="checkout-event-photo"><EventPhoto src={event.bannerUrl} alt={'Ảnh bìa ' + event.name} />{event.logoUrl && <EventPhoto className="checkout-logo" src={event.logoUrl} alt={'Logo ' + event.name} />}</div>}
      <header className="checkout-header" style={{ textAlign: 'center', marginBottom: 32 }}>
        <h1 style={{ fontSize: 28, fontWeight: 700, color: 'var(--foreground)' }}>
          Đăng ký giải chạy
        </h1>
        <p style={{ color: 'var(--muted)', fontSize: 16, marginTop: 4 }}>
          {event?.name || 'Thông tin giải chưa tải được'}
        </p>

        {/* Stepper */}
        {!closedPhase && <div className="checkout-steps" aria-label="Tiến trình đăng ký">
          <span style={{ fontWeight: step >= 1 ? 700 : 400, color: step >= 1 ? 'var(--accent-strong)' : 'var(--muted)' }}>
            1. Thông tin người chạy
          </span>
          <span aria-hidden="true">/</span>
          <span style={{ fontWeight: step >= 2 ? 700 : 400, color: step >= 2 ? 'var(--accent-strong)' : 'var(--muted)' }}>
            2. Thanh toán
          </span>
          <span aria-hidden="true">/</span>
          <span style={{ fontWeight: step === 3 ? 700 : 400, color: step === 3 ? 'var(--forest)' : 'var(--muted)' }}>
            3. Nhận vé & BIB
          </span>
        </div>}
      </header>

      {errorMessage && (
        <div style={{ padding: 14, background: 'var(--error-surface)', color: 'var(--error-text)', borderRadius: 'var(--radius-panel)', marginBottom: 20, textAlign: 'center' }}>
          {errorMessage}
        </div>
      )}

      {/* STEP 1: RUNNER FORM & OPTIONS */}
      {step === 1 && closedPhase && <div className="notice">
        <b>{closedPhase.label}.</b> Giải hiện không nhận đăng ký mới. <Link href={`/events/${eventSlug}`}>Xem thông tin giải</Link>
      </div>}
      {step === 1 && !closedPhase && <p className="notice">{profileState === 'loaded' ? 'Đã điền thông tin từ hồ sơ của bạn. Bạn có thể chỉnh cho lượt đăng ký này.' : 'Chưa tải được hồ sơ. Bạn có thể nhập thông tin cho lượt đăng ký này.'} <Link href="/account">Xem hồ sơ ↗</Link></p>}
      {step === 1 && !closedPhase && (
        <form className="checkout-layout" onSubmit={handleCreateHold}>
          <div>
            {/* Category Selection */}
            <article style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-panel)', padding: 24, marginBottom: 20 }}>
              <h2 style={{ fontSize: 18, fontWeight: 600, marginBottom: 16 }}>1. Chọn cự ly</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 12 }}>
                {categories.map((cat) => {
                  const isSelected = selectedCat?.code === cat.code;
                  return (
                    <button
                      type="button"
                      key={cat.code}
                      aria-pressed={isSelected}
                      className="checkout-choice"
                      onClick={() => setSelectedCat(cat)}
                      style={{
                        padding: '16px 12px',
                        borderRadius: 'var(--radius-control)',
                        border: isSelected ? '2px solid var(--forest)' : '2px solid var(--border)',
                        background: isSelected ? 'var(--surface-muted)' : 'var(--surface)',
                        cursor: 'pointer',
                        textAlign: 'center',
                      }}
                    >
                      <strong style={{ display: 'block', fontSize: 20, color: isSelected ? 'var(--accent-strong)' : 'var(--foreground)' }}>
                        {cat.code}
                      </strong>
                      <span style={{ fontSize: 13, color: 'var(--muted)', display: 'block', margin: '4px 0' }}>
                        {cat.name}
                      </span>
                      <b style={{ color: 'var(--foreground)', fontSize: 14 }}>
                        {formatPrice(cat.price ?? 0)}
                      </b>
                    </button>
                  );
                })}
              </div>
            </article>

            {/* Runner Profile Form */}
            <article style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-panel)', padding: 24, marginBottom: 20 }}>
              <h2 style={{ fontSize: 18, fontWeight: 600, marginBottom: 16 }}>2. Thông tin cá nhân</h2>
              <BirthdayField id="runner-birthday" value={birthday} confirmedBirthday={confirmedBirthday} onChange={value => { setBirthday(value); setConfirmedBirthday(''); }} onConfirm={setConfirmedBirthday} minAge={selectedCat?.rules?.minAge} raceDate={event?.dateInfo?.raceDate} />
              <div className="field"><label htmlFor="runner-nationality">Quốc tịch</label><NationalitySelect id="runner-nationality" value={nationality} onChange={event => setNationality(event.target.value)} /></div>
              <div className="checkout-fields">
                <div>
                  <label htmlFor="checkout-name" style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>
                    Họ và tên *
                  </label>
                  <input
                    type="text"
                    required
                    id="checkout-name" value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    style={{ width: '100%', padding: '10px 12px', borderRadius: 'var(--radius-control)', border: '1px solid var(--border)' }}
                  />
                </div>
                <div>
                  <label htmlFor="checkout-email" style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>
                    Email nhận vé *
                  </label>
                  <input
                    type="email"
                    required
                    id="checkout-email" value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    style={{ width: '100%', padding: '10px 12px', borderRadius: 'var(--radius-control)', border: '1px solid var(--border)' }}
                  />
                </div>
                <div>
                  <label htmlFor="checkout-phone" style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>
                    Số điện thoại *
                  </label>
                  <input
                    type="text"
                    required
                    id="checkout-phone" value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    style={{ width: '100%', padding: '10px 12px', borderRadius: 'var(--radius-control)', border: '1px solid var(--border)' }}
                  />
                </div>
                <div>
                  <label htmlFor="checkout-gender" style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>
                    Giới tính
                  </label>
                  <select
                    id="checkout-gender" value={gender}
                    onChange={(e) => setGender(e.target.value)}
                    style={{ width: '100%' }}
                  >
                    <option value="Nam">Nam</option>
                    <option value="Nữ">Nữ</option>
                    <option value="Khác">Khác / Không chia sẻ</option>
                  </select>
                </div>
              </div>
            </article>

            {/* Additional Info */}
            <article style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-panel)', padding: 24 }}>
              <h2 style={{ fontSize: 18, fontWeight: 600, marginBottom: 16 }}>3. Áo & liên hệ khẩn cấp</h2>
              <div style={{ marginBottom: 16 }}>
                <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)', display: 'block', marginBottom: 8 }}>
                  Kích cỡ áo
                </label>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'].map((sz) => (
                    <button
                      type="button"
                      key={sz}
                      aria-pressed={shirtSize === sz}
                      className="checkout-choice"
                      onClick={() => setShirtSize(sz)}
                      style={{
                        padding: '8px 16px',
                        borderRadius: 'var(--radius-control)',
                        border: shirtSize === sz ? '2px solid var(--forest)' : '2px solid var(--border)',
                        background: shirtSize === sz ? 'var(--surface-muted)' : 'var(--surface)',
                        fontWeight: shirtSize === sz ? 700 : 400,
                        cursor: 'pointer',
                      }}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>
              <div className="checkout-fields">
                <div>
                  <label htmlFor="checkout-contact" style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>
                    Người liên hệ khẩn cấp
                  </label>
                  <input
                    type="text"
                    id="checkout-contact" value={emergencyContact}
                    onChange={(e) => setEmergencyContact(e.target.value)}
                    style={{ width: '100%', padding: '10px 12px', borderRadius: 'var(--radius-control)', border: '1px solid var(--border)' }}
                  />
                </div>
                <div>
                  <label htmlFor="checkout-contact-phone" style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>
                    Số điện thoại khẩn cấp
                  </label>
                  <input
                    type="text"
                    id="checkout-contact-phone" value={emergencyPhone}
                    onChange={(e) => setEmergencyPhone(e.target.value)}
                    style={{ width: '100%', padding: '10px 12px', borderRadius: 'var(--radius-control)', border: '1px solid var(--border)' }}
                  />
                </div>
              </div>
            </article>
          </div>

          {/* Order Summary Sidebar */}
          <aside style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-panel)', padding: 24, height: 'fit-content' }}>
            <h2 style={{ fontSize: 18, fontWeight: 600, marginBottom: 16 }}>Tóm tắt đơn hàng</h2>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
              <div>
                <strong>Vé {selectedCat?.code || '5K'}</strong>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>{event?.name}</div>
              </div>
              <b>{formatCurrency(basePrice)}</b>
            </div>

            <hr style={{ margin: '16px 0', borderColor: 'var(--border)' }} />

            {addonsForSale.length > 0 && <fieldset ref={addonGroup} tabIndex={-1} aria-describedby={addonError ? 'checkout-addon-error' : undefined} className="checkout-addons">
              <legend>Dịch vụ bổ sung</legend>
              {addonError && <p id="checkout-addon-error" role="alert" className="notice notice-error">{addonError}</p>}
              {addonsForSale.map(item => <label className="checkout-addon" key={item.code}>
                <span className="checkout-addon-name">
                  <input type="checkbox" checked={selectedAddonCodes.includes(item.code)}
                    onChange={e => setSelectedAddonCodes(previous => e.target.checked ? [...previous, item.code] : previous.filter(code => code !== item.code))} />
                  <span>{item.name}</span>
                </span>
                <span>+{formatCurrency(item.price)}</span>
              </label>)}
            </fieldset>}

            {/* Loyalty Points */}
            <div style={{ background: 'var(--surface-muted)', padding: 12, borderRadius: 'var(--radius-panel)', marginBottom: 16 }}>
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13, cursor: 'pointer', fontWeight: 600, color: 'var(--foreground)' }}>
                <div>
                  <input
                    type="checkbox"
                    checked={usePoints}
                    onChange={(e) => setUsePoints(e.target.checked)}
                    style={{ marginRight: 8 }}
                  />
                  Dùng điểm thưởng RunPoints (Xu)
                </div>
                <span>{usePoints ? `-${formatCurrency(pointsDiscount)}` : 'Sẵn sàng'}</span>
              </label>
            </div>

            <hr style={{ margin: '16px 0', borderColor: 'var(--border)' }} />

            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 16, fontWeight: 700, marginBottom: 20 }}>
              <span>Tổng thanh toán:</span>
              <span style={{ color: 'var(--foreground)', fontSize: 20 }}>{formatCurrency(finalAmount)}</span>
            </div>

            <button className="button-primary"
              type="submit"
              disabled={submitting}
              style={{
                width: '100%',
                padding: '14px',
                color: '#fff',
                borderRadius: 'var(--radius-control)',
                fontWeight: 600,
                fontSize: 16,
                border: 'none',
                cursor: submitting ? 'not-allowed' : 'pointer',
              }}
            >
              {submitting ? 'Đang tạo giữ chỗ...' : 'Giữ chỗ & thanh toán'}
            </button>
            <p style={{ fontSize: 12, color: 'var(--muted)', textAlign: 'center', marginTop: 12 }}>
              Suất chạy được giữ trong 10 phút sau khi bạn bấm giữ chỗ.
            </p>
          </aside>
        </form>
      )}

      {/* STEP 2: PAYMENT & 10-MIN HOLD SCREEN */}
      {step === 2 && bookingData && (
        <div style={{ maxWidth: 800, margin: '0 auto', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-panel)', padding: 'clamp(16px, 3vw, 32px)' }}>
          {/* 10-minute timer alert */}
          <div style={{
            background: secondsLeft < 180 ? 'var(--error-surface)' : 'var(--surface-muted)',
            color: secondsLeft < 180 ? 'var(--error-text)' : 'var(--forest)',
            padding: '16px 20px',
            borderRadius: 'var(--radius-panel)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 28,
          }}>
            <div>
              <strong style={{ fontSize: 16, display: 'block' }}>Đang giữ chỗ cự ly cho bạn</strong>
              <span style={{ fontSize: 13 }}>Vui lòng hoàn tất thanh toán trước khi hết hạn giữ vé.</span>
            </div>
            <div className="checkout-timer">
              <Clock3 size={20} aria-hidden="true" /> {formatTimer(secondsLeft)}
            </div>
          </div>

          {bookingData.booking.addonSnapshot?.length > 0 && <section className="checkout-addon-summary" aria-label="Dịch vụ đã chọn">
            <h2>Dịch vụ đã chọn</h2>
            <dl>{bookingData.booking.addonSnapshot.map(item => <div key={item.code}><dt>{item.name}</dt><dd>{formatCurrency(item.price)}</dd></div>)}</dl>
          </section>}
          {bookingData.paymentBlocked ? <p className="notice notice-error">{PAYMENT_BLOCKED_REASONS[bookingData.paymentBlockedReason] || 'Giải không còn nhận thanh toán.'} Không chuyển tiền; liên hệ chủ giải nếu bạn đã thanh toán.</p> : <TransferDetails blocked={bookingData.transferBlocked} bankInfo={bookingData.bankInfo} amount={bookingData.booking.finalAmount} orderCode={bookingData.booking.orderCode} qrUrl={bookingData.vietQrUrl} expired={secondsLeft <= 0} />}
          {bookingData.automaticConfirmation && !transferPending && <p role="status" className="notice">Chuyển khoản đúng số tiền và nội dung. Hệ thống sẽ tự xác nhận khi nhận được thông báo từ ngân hàng; bạn có thể giữ trang này mở để nhận vé.</p>}
          {transferPending && <p role="status" className="notice">Đã gửi yêu cầu đối soát. Vui lòng không chuyển tiền lần nữa; vé sẽ xuất hiện khi thanh toán được xác nhận.</p>}
              <div style={{ marginTop: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <button className="button-dark"
                  type="button"
                  disabled={submitting || transferPending || bookingData.paymentBlocked || secondsLeft <= 0 || !bookingData.vietQrUrl}
                  onClick={() => handleConfirmPayment('VIETQR')}
                  style={{
                    padding: '14px',
                    color: '#fff',
                    borderRadius: 'var(--radius-control)',
                    fontWeight: 600,
                    fontSize: 16,
                    border: 'none',
                    cursor: submitting ? 'not-allowed' : 'pointer',
                  }}
                >
                  {submitting ? 'Đang gửi...' : transferPending ? 'Đang chờ chủ giải đối soát' : 'Tôi đã chuyển khoản — Gửi đối soát'}
                </button>

                <button className="button-dark"
                  type="button"
                  disabled={submitting || transferPending || bookingData.paymentBlocked || secondsLeft <= 0}
                  onClick={() => handleConfirmPayment('WALLET')}
                  style={{
                    padding: '12px',
                    color: '#fff',
                    borderRadius: 'var(--radius-control)',
                    fontWeight: 500,
                    fontSize: 14,
                    border: 'none',
                    cursor: submitting ? 'not-allowed' : 'pointer',
                  }}
                >
                  Thanh toán bằng số dư ví
                </button>
              </div>
        </div>
      )}

      {/* STEP 3: SUCCESS & GENERATED BIB SCREEN */}
      {step === 3 && confirmData && (
        <div style={{ maxWidth: 650, margin: '0 auto', background: 'var(--surface)', border: '1px solid #10b981', borderRadius: 'var(--radius-panel)', padding: 36, textAlign: 'center' }}>
          <CircleCheck className="checkout-success-icon" size={48} strokeWidth={1.5} aria-hidden="true" />
          <h2 style={{ fontSize: 24, fontWeight: 800, color: 'var(--forest)' }}>Đăng ký thành công</h2>
          <p style={{ color: 'var(--muted)', fontSize: 15, marginTop: 4 }}>
            Chào mừng bạn đến với <b>{event?.name || 'giải chạy'}</b>!
          </p>

          {/* BIB Card */}
          <div style={{
            background: 'linear-gradient(135deg, var(--forest-deep), var(--forest))',
            color: '#fff',
            borderRadius: 'var(--radius-panel)',
            padding: '24px',
            margin: '24px auto',
            maxWidth: 420,
            boxShadow: '0 10px 25px rgba(0,0,0,0.15)',
          }}>
            <div style={{ fontSize: 12, letterSpacing: 2, textTransform: 'uppercase', opacity: 0.8 }}>Số BIB chính thức</div>
            <div style={{ fontSize: 44, fontWeight: 900, letterSpacing: 3, margin: '8px 0' }}>
              {confirmData.bibNumber}
            </div>
            <div style={{ fontSize: 16, fontWeight: 600 }}>{confirmData.registration?.runnerProfile?.fullName}</div>
            <div style={{ fontSize: 13, opacity: 0.9, marginTop: 4 }}>
              Cự ly: {selectedCat?.code} • Size áo: {confirmData.registration?.logistics?.shirtSize}
            </div>
            <div style={{ fontSize: 11, opacity: 0.7, marginTop: 12 }}>
              Mã vé QR: {confirmData.registration?.qrToken}
            </div>
          </div>

          {/* Chỉ báo khi biết chắc số điểm (trả bằng ví có pointsAwarded; vé 0đ hay đơn dưới 50.000đ được 0 điểm). */}
          {confirmData.pointsAwarded > 0 && <div style={{ background: 'var(--surface-muted)', color: 'var(--forest)', padding: 14, borderRadius: 'var(--radius-panel)', fontSize: 14, marginBottom: 24 }}>
            Bạn đã được cộng thêm <b>+{confirmData.pointsAwarded} điểm RunPoints</b> vào tài khoản tích lũy!
          </div>}

          <div style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
            <Link className="button-primary"
              href="/account"
              style={{
                padding: '12px 24px',
                color: '#fff',
                borderRadius: 'var(--radius-control)',
                fontWeight: 600,
                textDecoration: 'none',
              }}
            >
              Xem vé của tôi
            </Link>
            <Link className="button"
              href={`/events/${eventSlug}`}
              style={{
                padding: '12px 24px',
                background: 'var(--surface-muted)',
                color: 'var(--foreground)',
                borderRadius: 'var(--radius-control)',
                fontWeight: 600,
                textDecoration: 'none',
              }}
            >
              Quay lại giải
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
