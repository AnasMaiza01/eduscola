import { useEffect, useState } from 'react';

/** "1 200,5" → 1200.5; anything unparseable → 0. Spaces group thousands, a comma is a decimal point. */
export function parseAmount(text: string): number {
  const n = Number(text.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Money entry for the payment forms (feedback #499).
 *
 * A controlled `<input type="number">` bound to `Number(value)` fights the
 * keyboard: clearing the box snaps it to "0", "12." loses its dot, and a French
 * keyboard's comma is rejected. This one keeps what was typed as text, accepts
 * "," or ".", ignores anything that is not a digit/separator, caps decimals at
 * two (more for a rate), selects the content on focus (the amount is usually pre-filled) and shows
 * the currency as a suffix. The parent still receives a plain number.
 */
export function AmountInput({
  value, onChange, currency = 'DT', decimals = 2, required, autoFocus, id,
}: {
  value: number;
  onChange: (amount: number) => void;
  currency?: string;
  /** Digits allowed after the separator — 2 for money, more for an exchange rate. */
  decimals?: number;
  required?: boolean;
  autoFocus?: boolean;
  id?: string;
}) {
  const [text, setText] = useState(value ? String(value) : '');
  // Follow external changes (a pre-fill, a reset) without clobbering what is being typed.
  useEffect(() => {
    if (parseAmount(text) !== value) setText(value ? String(value) : '');
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="relative">
      <input
        id={id}
        className="field pr-12 tabular-nums"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder="0,00"
        value={text}
        required={required}
        autoFocus={autoFocus}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const raw = e.target.value;
          if (!new RegExp(`^[\\d\\s]*[.,]?\\d{0,${decimals}}$`).test(raw)) return;
          setText(raw);
          onChange(parseAmount(raw));
        }}
      />
      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-surface-400">{currency}</span>
    </div>
  );
}
