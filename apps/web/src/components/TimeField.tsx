import { useI18n } from '../i18n';

const pad = (n: number) => String(n).padStart(2, '0');
const HOURS = Array.from({ length: 24 }, (_, i) => pad(i));
const MINUTES = Array.from({ length: 60 }, (_, i) => pad(i));

function split(value: string): { hour: string; minute: string } {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return match ? { hour: match[1], minute: match[2] } : { hour: '', minute: '' };
}

/**
 * A 24-hour time input built from two selects (00–23 : 00–59).
 *
 * The native `<input type="time">` renders its picker in the BROWSER's locale,
 * not the page's, so on an AM/PM-configured machine a French user sees 01:00 PM
 * even though the app is in 24-hour mode (feedback #25, then again #28 "I want
 * to select a time from 00:00 to 23:59"). Two explicit selects have no locale
 * behaviour at all: the hours are always 00–23 and the minutes 00–59.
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
  const { hour, minute } = split(value);

  const set = (nextHour: string, nextMinute: string) => {
    onChange(`${nextHour || '00'}:${nextMinute || '00'}`);
  };

  return (
    <div className="flex items-center gap-1.5">
      <select
        className="field min-w-0 flex-1"
        value={hour}
        onChange={(e) => set(e.target.value, minute)}
        required={required}
        disabled={disabled}
        aria-label={ariaLabel ? `${ariaLabel} — ${t('Hour')}` : t('Hour')}
      >
        <option value="" disabled>
          --
        </option>
        {HOURS.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
      <span className="text-sm text-surface-400">:</span>
      <select
        className="field min-w-0 flex-1"
        value={minute}
        onChange={(e) => set(hour, e.target.value)}
        required={required}
        disabled={disabled}
        aria-label={ariaLabel ? `${ariaLabel} — ${t('Minute')}` : t('Minute')}
      >
        <option value="" disabled>
          --
        </option>
        {MINUTES.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
    </div>
  );
}
