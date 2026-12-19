import type { AlarmLevel } from '@shared/types/alarm';
import CloseButton from '@shared/components/CloseButton';
import { useUiText } from '@shared/hooks/useUiText';
import '../ToastStack/toast-stack.css';
import styles from './index.module.css';

/** Same glyph set the general toast stack uses, so both read as one system. */
const LEVEL_GLYPH: Record<AlarmLevel, string> = {
  critical: '◆',
  error: '✕',
  warning: '▲',
  info: '●',
};

interface AlarmToastCardProps {
  level: AlarmLevel;
  code?: string;
  title: string;
  onClick?: () => void;
  onAck?: (e: React.MouseEvent) => void;
  onDismiss?: (e: React.MouseEvent) => void;
  /** Renders the controls inert — for the alarm editor's preview of this card. */
  disabled?: boolean;
  /** False for an alarm with nothing left to acknowledge: no ACK button. */
  ackable?: boolean;
}

/**
 * The alarm notification card itself, shared by the operator runtime
 * (`AlarmPopup`) and the alarm editor's preview panel — one markup and one set
 * of styles, so what a builder previews is what an operator sees.
 */
export default function AlarmToastCard({
  level,
  code,
  title,
  onClick,
  onAck,
  onDismiss,
  disabled = false,
  ackable = true,
}: AlarmToastCardProps) {
  const t = useUiText();
  return (
    <div
      className={`hmi-toast hmi-toast--${level} ${styles.popup}${
        disabled ? ` ${styles.popupInert}` : ''
      }`}
      onClick={disabled ? undefined : onClick}
    >
      <span className="hmi-toast__icon" aria-hidden="true">
        {LEVEL_GLYPH[level]}
      </span>
      <div className={styles.popupContent}>
        <div className={styles.popupTitle}>{code ? `[${code}] ${title}` : title}</div>
        <div className={styles.popupMeta}>{t(level)}</div>
      </div>
      {ackable && (
        <button className={styles.ackBtn} onClick={onAck} disabled={disabled}>
          {t('ACK')}
        </button>
      )}
      <CloseButton className="hmi-toast__close" onClick={onDismiss} disabled={disabled} />
    </div>
  );
}
