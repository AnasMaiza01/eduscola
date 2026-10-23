import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n';

/**
 * Client-side paging for a list that is already in memory: `usePaged` slices it,
 * `<Pager>` is the footer (range, Previous / Next, page x of y). It renders
 * nothing while everything fits on one page. The page resets to the first one
 * when the list changes length (a filter, a delete), so you never sit on a page
 * that no longer exists.
 */
export function usePaged<T>(items: T[], pageSize = 20) {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(page, pageCount);
  useEffect(() => { setPage(1); }, [items.length]);
  return {
    rows: items.slice((current - 1) * pageSize, current * pageSize),
    page: current,
    pageCount,
    total: items.length,
    pageSize,
    setPage,
  };
}

export function Pager({ paged }: { paged: Pick<ReturnType<typeof usePaged>, 'page' | 'pageCount' | 'total' | 'pageSize' | 'setPage'> }) {
  const { t } = useI18n();
  const { page, pageCount, total, pageSize, setPage } = paged;
  if (total <= pageSize) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const btn = 'rounded-lg border border-surface-200 px-3 py-1 text-sm disabled:opacity-40 dark:border-surface-700';
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-100 px-4 py-2.5 text-sm dark:border-surface-800">
      <span className="text-surface-500">{t('{from}–{to} of {total}', { from, to, total })}</span>
      <div className="flex items-center gap-2">
        <button type="button" className={btn} onClick={() => setPage(page - 1)} disabled={page <= 1}>{t('Previous')}</button>
        <span className="text-surface-500">{t('Page {page} of {pages}', { page, pages: pageCount })}</span>
        <button type="button" className={btn} onClick={() => setPage(page + 1)} disabled={page >= pageCount}>{t('Next')}</button>
      </div>
    </div>
  );
}
