import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';

/**
 * The EduScola brand logo, using the assets copied from the original project.
 * `mark` renders just the square icon; the default renders the full wordmark
 * lockup. `to` (default "/") wraps it in a router Link; pass `to={null}` for a
 * plain image (e.g. on the auth pages).
 */
export function Logo({
  mark = false,
  className,
  to = '/',
}: {
  mark?: boolean;
  className?: string;
  to?: string | null;
}) {
  const { t } = useI18n();
  const src = mark ? '/assets/images/svg/eduscola_logo_img.svg' : '/assets/images/svg/eduscola_logo.svg';
  const img = (
    <img
      src={src}
      alt="EduScola"
      className={className ?? (mark ? 'h-9 w-auto' : 'h-8 w-auto')}
      draggable={false}
    />
  );
  if (to === null) return img;
  return (
    <Link to={to} className="inline-flex items-center" aria-label={t('EduScola home')}>
      {img}
    </Link>
  );
}
