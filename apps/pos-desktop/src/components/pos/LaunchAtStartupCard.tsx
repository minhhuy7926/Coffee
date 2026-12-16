import { useEffect, useState } from 'react';
import { Loader2, Power } from 'lucide-react';
import { isTauriRuntime } from '../../data/menu';
import {
  EMPTY_LAUNCH_AT_STARTUP_STATUS,
  getLaunchAtStartupStatus,
  setLaunchAtStartup,
  type LaunchAtStartupStatusDto,
} from '../../data/settings/launchAtStartupService';
import { Alert, Badge } from '../ui';
import './LaunchAtStartupCard.css';

export interface LaunchAtStartupCardProps {
  readonly active?: boolean;
  readonly variant?: 'dialog' | 'admin';
  readonly idPrefix?: string;
}

interface StartupFeedback {
  readonly variant: 'success' | 'error';
  readonly title: string;
  readonly message: string;
}

export function LaunchAtStartupCard({
  active = true,
  variant = 'dialog',
  idPrefix = 'startup',
}: LaunchAtStartupCardProps) {
  const inTauri = isTauriRuntime();
  const [startupStatus, setStartupStatus] = useState<LaunchAtStartupStatusDto>(
    EMPTY_LAUNCH_AT_STARTUP_STATUS,
  );
  const [startupLoading, setStartupLoading] = useState(false);
  const [isUpdatingStartup, setIsUpdatingStartup] = useState(false);
  const [startupFeedback, setStartupFeedback] = useState<StartupFeedback | null>(null);

  useEffect(() => {
    if (!active) return;
    setStartupFeedback(null);

    if (!inTauri) {
      setStartupStatus(EMPTY_LAUNCH_AT_STARTUP_STATUS);
      setStartupLoading(false);
      return;
    }

    let cancelled = false;
    setStartupLoading(true);

    void getLaunchAtStartupStatus()
      .then((status) => {
        if (!cancelled) {
          setStartupStatus(status);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStartupStatus(EMPTY_LAUNCH_AT_STARTUP_STATUS);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setStartupLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [active, inTauri]);

  const handleToggle = async () => {
    if (!inTauri || !startupStatus.supported || startupLoading || isUpdatingStartup) return;
    const nextEnabled = !startupStatus.enabled;
    setIsUpdatingStartup(true);
    setStartupFeedback(null);
    try {
      const updated = await setLaunchAtStartup(nextEnabled);
      setStartupStatus(updated);
      setStartupFeedback({
        variant: 'success',
        title: updated.enabled
          ? 'Đã bật khởi động cùng máy tính'
          : 'Đã tắt khởi động cùng máy tính',
        message: updated.enabled
          ? 'BrewPOS sẽ tự động mở khi bạn bật máy tính.'
          : 'BrewPOS sẽ không tự động mở khi khởi động máy tính.',
      });
    } catch (err) {
      setStartupFeedback({
        variant: 'error',
        title: 'Chưa thể thay đổi cài đặt khởi động',
        message:
          err instanceof Error
            ? err.message
            : 'Không thể cập nhật tùy chọn khởi động cùng máy tính.',
      });
    } finally {
      setIsUpdatingStartup(false);
    }
  };

  const badge = !inTauri
    ? { variant: 'neutral' as const, label: 'Chỉ trên app máy tính' }
    : startupLoading
      ? { variant: 'neutral' as const, label: 'Đang kiểm tra…' }
      : !startupStatus.supported
        ? { variant: 'neutral' as const, label: 'Chưa hỗ trợ' }
        : startupStatus.enabled
          ? { variant: 'success' as const, label: 'Đang bật' }
          : { variant: 'neutral' as const, label: 'Đang tắt' };

  const switchId = `${idPrefix}-launch-at-startup-switch`;
  const descId = `${idPrefix}-launch-at-startup-desc`;

  const rowContent = (
    <>
      <div className="pos-startup-row">
        <div className="pos-startup-row__text">
          <label htmlFor={switchId} className="pos-startup-row__label">
            Khởi động BrewPOS cùng máy tính
          </label>
          <p id={descId} className="pos-startup-row__desc">
            {inTauri
              ? 'Tự động mở BrewPOS khi đăng nhập máy tính. Bạn có thể bật hoặc tắt bất cứ lúc nào.'
              : 'Tùy chọn này chỉ khả dụng khi chạy ứng dụng BrewPOS cài đặt trên máy tính.'}
          </p>
        </div>

        <button
          id={switchId}
          type="button"
          role="switch"
          aria-checked={startupStatus.enabled}
          aria-describedby={descId}
          aria-busy={startupLoading || isUpdatingStartup}
          disabled={!inTauri || !startupStatus.supported || startupLoading || isUpdatingStartup}
          className="pos-startup-switch"
          onClick={() => void handleToggle()}
        >
          <span className="pos-startup-switch__track" aria-hidden="true">
            <span className="pos-startup-switch__thumb">
              {(startupLoading || isUpdatingStartup) && (
                <Loader2
                  size={12}
                  strokeWidth={2}
                  className="pos-startup-spin"
                  aria-hidden="true"
                />
              )}
            </span>
          </span>
        </button>
      </div>

      {startupFeedback && (
        <Alert
          variant={startupFeedback.variant}
          title={startupFeedback.title}
          message={startupFeedback.message}
        />
      )}
    </>
  );

  if (variant === 'admin') {
    return (
      <section className="dadmin-card" aria-label="Hệ thống và khởi động cùng máy tính">
        <div className="dadmin-card__head">
          <div className="pos-startup-card__title">
            <Power size={18} strokeWidth={1.75} aria-hidden="true" />
            <h2>Hệ thống &amp; Khởi động</h2>
          </div>
          <Badge variant={badge.variant}>{badge.label}</Badge>
        </div>
        {rowContent}
      </section>
    );
  }

  return (
    <div className="pos-startup-card">
      <div className="pos-startup-card__head">
        <div className="pos-startup-card__title">
          <Power size={16} strokeWidth={1.75} aria-hidden="true" />
          <h3 className="pos-dialog-subheading">Hệ thống &amp; Khởi động</h3>
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>
      {rowContent}
    </div>
  );
}
