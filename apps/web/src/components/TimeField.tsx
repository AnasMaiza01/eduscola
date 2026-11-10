import { useI18n } from '../i18n';

/**
 * Time field for start/end times. Uses a native time input (field, not a long
 * selectable list) so the user can type or pick a time directly (feedback #31).
 * Minute precision; value is "HH:MM" in 24-hour format.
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
      type="time"
      className="field"
      value={value || ''}
      onChange={(e) => onChange(e.target.value)}
      required={required}
      disabled={disabled}
      aria-label={ariaLabel ?? t('Time')}
      step={60}
    />
  );
}
