import { ReactNode, useId } from 'react';
import { twMerge } from 'tailwind-merge';

/**
 * Labelled form control.
 *
 * The audit counted 577 form controls and 425 `<label>` elements, with
 * `htmlFor` appearing exactly ZERO times and `id` twice — so 85% of the
 * controls in the app had no programmatic label at all. Visually they looked
 * fine; to a screen reader every one of them announced "edit text, blank", and
 * clicking a label never focused its field.
 *
 * This wrapper generates the id/htmlFor pair with `useId()`, so a caller gets
 * the association for free and cannot forget it. It also renders the required
 * marker and the per-field error, both of which pages were doing ad hoc (or,
 * more often, not at all — several forms marked their OPTIONAL fields and left
 * the required ones unmarked).
 *
 * `children` is a render prop rather than a plain node because the id has to
 * reach the control itself, and the controls here are ordinary `<input
 * className="field">` elements rather than a wrapped Input component — this
 * way adoption is a local edit, not a rewrite of every form in the product.
 */
export function Field({
  label,
  hint,
  error,
  required = false,
  className = '',
  children,
}: {
  label: ReactNode;
  /** Helper text under the control (units, format, constraints). */
  hint?: ReactNode;
  /** Validation message; also flips the control into the error state. */
  error?: string | null;
  required?: boolean;
  className?: string;
  children: (props: {
    id: string;
    'aria-describedby': string | undefined;
    'aria-invalid': boolean | undefined;
    'aria-required': boolean | undefined;
  }) => ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;

  return (
    <div className={twMerge('min-w-0', className)}>
      <label htmlFor={id} className="label">
        {label}
        {required && (
          <span className="ml-0.5 text-red-500" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children({
        id,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
        'aria-required': required || undefined,
      })}
      {hint && !error && (
        <p id={hintId} className="mt-1 text-xs text-surface-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="mt-1 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The common case — a plain text/number/date input — without the render prop.
 * Covers most call sites; reach for `Field` directly when the control is a
 * select, a textarea, or something composite.
 */
export function InputField({
  label,
  hint,
  error,
  required,
  className,
  inputClassName = '',
  ...rest
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  className?: string;
  inputClassName?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id' | 'required'>) {
  return (
    <Field label={label} hint={hint} error={error} required={required} className={className}>
      {(a11y) => (
        <input
          {...a11y}
          {...rest}
          required={required}
          className={twMerge(
            'field',
            error && 'border-red-400 focus:border-red-500 focus:ring-red-500/30',
            inputClassName,
          )}
        />
      )}
    </Field>
  );
}

/** Select counterpart to InputField. */
export function SelectField({
  label,
  hint,
  error,
  required,
  className,
  selectClassName = '',
  children,
  ...rest
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  className?: string;
  selectClassName?: string;
  children: ReactNode;
} & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'required' | 'children'>) {
  return (
    <Field label={label} hint={hint} error={error} required={required} className={className}>
      {(a11y) => (
        <select
          {...a11y}
          {...rest}
          required={required}
          className={twMerge('field', error && 'border-red-400', selectClassName)}
        >
          {children}
        </select>
      )}
    </Field>
  );
}
