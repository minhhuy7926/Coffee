import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Compass, Sparkles, X } from 'lucide-react';
import { Button } from '../ui';
import './productTour.css';

export interface ProductTourStep {
  readonly id: string;
  readonly selector: string;
  readonly title: string;
  readonly description: string;
  readonly tip?: string;
}

export interface ProductTourProps {
  readonly open: boolean;
  readonly steps: readonly ProductTourStep[];
  readonly tourTitle: string;
  readonly onClose: () => void;
  readonly onComplete?: () => void;
}

interface RectBox {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

export const POS_TOUR_STEPS: readonly ProductTourStep[] = [
  {
    id: 'pos-search',
    selector: '[data-tour="pos-search"]',
    title: 'Tìm kiếm món nhanh bằng tiếng Việt',
    description:
      'Gõ tên món có dấu hoặc không dấu (ví dụ: "den da", "matcha", "tra sua") để lọc ngay danh sách món mà không cần cuộn.',
    tip: 'Hỗ trợ gõ tiếng Việt Telex/VNI tự nhiên.',
  },
  {
    id: 'pos-categories',
    selector: '[data-tour="pos-categories"]',
    title: 'Lọc thực đơn theo từng nhóm món',
    description:
      'Chạm vào từng nhóm ở thanh bên trái hoặc dải nhóm nhanh phía trên để chuyển nhanh giữa Cà phê, Matcha, Trà hoa quả, Trà sữa và Đồ ăn vặt.',
  },
  {
    id: 'pos-catalog',
    selector: '[data-tour="pos-catalog"]',
    title: 'Chạm món để chọn Size, Đường, Đá & Topping',
    description:
      'Trang bán hàng chỉ hiện ảnh và tên món cho gọn mắt. Khi chạm vào một món, hộp thoại Tùy chỉnh sẽ mở ra để bạn chọn kích cỡ M/L/XL, mức đường/đá 0%–100%, thêm Topping và ghi chú.',
  },
  {
    id: 'pos-order-panel',
    selector: '[data-tour="pos-order-panel"]',
    title: 'Quản lý giỏ hàng, lưu đơn chờ & thanh toán',
    description:
      'Tăng giảm số lượng, bấm Lưu đơn nếu khách uống tại quán chưa trả tiền ngay, hoặc bấm Thanh toán để thu tiền mặt / quét VietQR xác nhận tự động qua SePay hoặc payOS.',
  },
  {
    id: 'pos-cash-shift',
    selector: '[data-tour="pos-cash-shift"]',
    title: 'Mở ca & Đóng ca kiểm đếm tiền mặt',
    description:
      'Cuối ca, nhân viên trực ca bấm vào đây để đếm tiền theo từng mệnh giá tờ tiền, ghi chú nếu có chênh lệch và đóng ca bàn giao minh bạch.',
  },
  {
    id: 'pos-help-btn',
    selector: '[data-tour="pos-help-btn"]',
    title: 'Mở lại hướng dẫn bất cứ lúc nào',
    description:
      'Mỗi khi có nhân viên mới hoặc cần xem lại quy trình bán hàng, chỉ cần bấm nút Hướng dẫn ngay trên thanh công cụ này.',
  },
];

export const ADMIN_TOUR_STEPS: readonly ProductTourStep[] = [
  {
    id: 'admin-pos-cta',
    selector: '[data-tour="admin-pos-cta"]',
    title: 'Mở quầy bán hàng (POS) trong 1 chạm',
    description:
      'Bấm nút này bất cứ lúc nào để chuyển sang màn hình bán hàng, tạo đơn mới và thu tiền trực tiếp cho khách.',
  },
  {
    id: 'admin-nav-dashboard',
    selector: '[data-tour="admin-nav-dashboard"]',
    title: 'Tổng quan doanh thu & biểu đồ 7 ngày',
    description:
      'Xem ngay doanh thu thuần hôm nay, số đơn hàng, tỷ lệ Tiền mặt / Chuyển khoản QR và cảnh báo ca làm việc cần kiểm tra.',
  },
  {
    id: 'admin-nav-shifts',
    selector: '[data-tour="admin-nav-shifts"]',
    title: 'Theo dõi Ca làm việc & Nhân viên',
    description:
      'Kiểm tra ai đang mở ca, lịch sử bàn giao và đóng ca, các khoản chênh lệch tiền mặt cần duyệt và quản lý tài khoản nhân viên.',
  },
  {
    id: 'admin-nav-inventory',
    selector: '[data-tour="admin-nav-inventory"]',
    title: 'Quản lý Kho nguyên liệu',
    description:
      'Theo dõi tồn kho cà phê, sữa, trà, ly nắp; ghi phiếu Nhập kho, Xuất dùng, Hao hụt và xem danh sách mặt hàng sắp hết.',
  },
  {
    id: 'admin-nav-costs',
    selector: '[data-tour="admin-nav-costs"]',
    title: 'Chi phí, Google Sheet & Lợi nhuận',
    description:
      'Kết nối chỉ đọc với bảng chi phí mẫu (hoặc nhập tệp CSV) để xem lợi nhuận tạm tính so với doanh thu bán hàng trên máy.',
  },
  {
    id: 'admin-nav-settings',
    selector: '[data-tour="admin-nav-settings"]',
    title: 'Cài đặt VietQR, SePay/payOS & Sao lưu',
    description:
      'Thiết lập thông tin quán in trên hóa đơn, bật xác nhận chuyển khoản tự động qua SePay hoặc payOS, chọn máy in bill và sao lưu dữ liệu ra USB/ổ cứng.',
  },
];

export function ProductTour({
  open,
  steps,
  tourTitle,
  onClose,
  onComplete,
}: ProductTourProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);

  useEffect(() => {
    if (open) {
      setStepIndex(0);
    }
  }, [open]);

  const currentStep = steps[stepIndex] ?? steps[0];

  const measureTarget = useCallback(() => {
    if (!open || !currentStep || typeof document === 'undefined') {
      setTargetRect(null);
      return;
    }
    const el = document.querySelector(currentStep.selector);
    if (!el) {
      setTargetRect(null);
      return;
    }
    if (typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setTargetRect(null);
      return;
    }
    const pad = 6;
    setTargetRect({
      top: Math.max(4, rect.top - pad),
      left: Math.max(4, rect.left - pad),
      width: rect.width + pad * 2,
      height: rect.height + pad * 2,
    });
  }, [currentStep, open]);

  useLayoutEffect(() => {
    measureTarget();
    if (!open) return;
    const raf = window.requestAnimationFrame(measureTarget);
    const timer = window.setTimeout(measureTarget, 120);
    const handleResize = () => measureTarget();
    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleResize, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleResize, true);
    };
  }, [measureTarget, open]);

  const handleFinish = useCallback(() => {
    onComplete?.();
    onClose();
  }, [onClose, onComplete]);

  const handleNext = useCallback(() => {
    if (stepIndex + 1 >= steps.length) {
      handleFinish();
    } else {
      setStepIndex((i) => i + 1);
    }
  }, [handleFinish, stepIndex, steps.length]);

  const handlePrev = useCallback(() => {
    setStepIndex((i) => Math.max(0, i - 1));
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleNext();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handlePrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNext, handlePrev, onClose, open]);

  if (!open || !currentStep) return null;

  const isLast = stepIndex === steps.length - 1;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1366;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const cardWidth = Math.min(390, vw - 32);
  const estimatedCardHeight = 250;

  let cardStyle: React.CSSProperties;
  if (!targetRect) {
    cardStyle = {
      top: '50%',
      left: '50%',
      transform: 'translate(-50%, -50%)',
      width: cardWidth,
    };
  } else {
    const spaceBelow = vh - (targetRect.top + targetRect.height);
    const spaceAbove = targetRect.top;
    const spaceRight = vw - (targetRect.left + targetRect.width);
    const spaceLeft = targetRect.left;

    let top = targetRect.top + targetRect.height + 14;
    let left = targetRect.left;

    if (spaceBelow >= estimatedCardHeight + 20) {
      top = targetRect.top + targetRect.height + 14;
      left = Math.min(Math.max(16, targetRect.left), vw - cardWidth - 16);
    } else if (spaceAbove >= estimatedCardHeight + 20) {
      top = Math.max(16, targetRect.top - estimatedCardHeight - 14);
      left = Math.min(Math.max(16, targetRect.left), vw - cardWidth - 16);
    } else if (spaceRight >= cardWidth + 24) {
      top = Math.min(Math.max(16, targetRect.top), vh - estimatedCardHeight - 16);
      left = targetRect.left + targetRect.width + 14;
    } else if (spaceLeft >= cardWidth + 24) {
      top = Math.min(Math.max(16, targetRect.top), vh - estimatedCardHeight - 16);
      left = Math.max(16, targetRect.left - cardWidth - 14);
    } else {
      top = Math.max(16, (vh - estimatedCardHeight) / 2);
      left = Math.max(16, (vw - cardWidth) / 2);
    }

    cardStyle = { top, left, width: cardWidth };
  }

  return (
    <div className="bp-tour-root" role="presentation">
      {targetRect ? (
        <div
          className="bp-tour-spotlight"
          style={{
            top: targetRect.top,
            left: targetRect.left,
            width: targetRect.width,
            height: targetRect.height,
          }}
          aria-hidden="true"
        />
      ) : (
        <div className="bp-tour-backdrop" aria-hidden="true" />
      )}

      <div
        className="bp-tour-card"
        style={cardStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bp-tour-step-title"
      >
        <div className="bp-tour-card__head">
          <span className="bp-tour-card__eyebrow">
            <Compass size={14} strokeWidth={2} aria-hidden="true" />
            <span>
              {tourTitle} · Bước {stepIndex + 1}/{steps.length}
            </span>
          </span>
          <button
            type="button"
            className="bp-tour-card__close"
            onClick={onClose}
            aria-label="Đóng hướng dẫn"
          >
            <X size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        <h3 id="bp-tour-step-title" className="bp-tour-card__title">
          {currentStep.title}
        </h3>
        <p className="bp-tour-card__desc">{currentStep.description}</p>

        {currentStep.tip && (
          <div className="bp-tour-card__tip">
            <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{currentStep.tip}</span>
          </div>
        )}

        <div className="bp-tour-card__dots" aria-hidden="true">
          {steps.map((s, idx) => (
            <span
              key={s.id}
              className={`bp-tour-dot ${idx === stepIndex ? 'is-active' : idx < stepIndex ? 'is-done' : ''}`}
            />
          ))}
        </div>

        <div className="bp-tour-card__footer">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Bỏ qua
          </Button>
          <div className="bp-tour-card__nav">
            {stepIndex > 0 && (
              <Button
                variant="secondary"
                size="sm"
                leadingIcon={<ChevronLeft size={15} strokeWidth={2} aria-hidden="true" />}
                onClick={handlePrev}
              >
                Quay lại
              </Button>
            )}
            <Button variant="primary" size="sm" onClick={handleNext}>
              <span>{isLast ? 'Hoàn tất' : 'Tiếp theo'}</span>
              {!isLast && <ChevronRight size={15} strokeWidth={2} aria-hidden="true" />}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
