import { useI18n } from '../i18n';

/** Normalise typed input to a partial/full "HH:MM" 24-hour string. */
function normalizeTime(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
}

/**
 * 24-hour time field (00:00–23:59). A plain text input with HH:MM formatting so
 * the display never follows the browser/OS locale (native <input type="time">
 * shows AM/PM on 12-hour systems).
 */
export function TimeField({
  value,
  onChange,
  required,
  disabled,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const { t } = useI18n();

  return (
    <input
      type="text"
      inputMode="numeric"
      className="field"
      value={value || ''}
      onChange={(e) => onChange(normalizeTime(e.target.value))}
      placeholder="HH:MM"
      maxLength={5}
      pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
      title="HH:MM (00:00–23:59)"
      required={required}
      disabled={disabled}
      aria-label={ariaLabel ?? t('Time')}
      autoComplete="off"
      translate="no"
    />
  );
}
