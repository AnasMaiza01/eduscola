import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Search, Newspaper, ArrowRight, Tag } from 'lucide-react';
import { apiGetBlogPosts, BlogPost } from '../../api';
import { MarketingLayout } from '../../components/MarketingLayout';
import { Seo } from '../../components/Seo';
import { useI18n } from '../../i18n';

const PAGE_SIZE = 6;

/** PUBLIC /blog — the marketing blog listing with search, tag filter, pagination. */
export function BlogListPage() {
  const { t } = useI18n();
  const [posts, setPosts] = useState<BlogPost[]>([]);
  const [search, setSearch] = useState('');
  const [tag, setTag] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    // Fetch a generous window; filter/paginate client-side for snappy UX.
    apiGetBlogPosts({ limit: 100 })
      .then((p) => alive && (setPosts(p), setError(null)))
      .catch((e) => {
        if (!alive) return;
        // On the apex origin there is no institution to read from, and the
        // gateway says so ("unable to resolve institution — send an
        // X-Tenant-Code header…"). That is an empty catalogue for a visitor,
        // not an error to print verbatim on a public page.
        const msg = (e as Error).message;
        if (/unable to resolve institution/i.test(msg)) { setError(null); return; }
        setError(msg);
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  const allTags = useMemo(() => Array.from(new Set(posts.flatMap((p) => p.tags))).sort(), [posts]);

  const q = search.trim().toLowerCase();
  const filtered = posts.filter((p) => {
    const matchesQ = !q || p.title.toLowerCase().includes(q) || (p.excerpt ?? '').toLowerCase().includes(q);
    const matchesTag = !tag || p.tags.includes(tag);
    return matchesQ && matchesTag;
  });
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pageCount - 1);
  const visible = filtered.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);

  return (
    <MarketingLayout>
      <Seo title={t('Blog')} description={t('News, stories, and updates from our school community.')} url="/blog" />

      <section className="border-b border-surface-200 bg-surface-50 dark:border-surface-800 dark:bg-surface-900/40">
        <div className="mx-auto max-w-6xl px-4 py-16 text-center">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t('Blog & News')}</h1>
          <p className="mx-auto mt-3 max-w-xl text-surface-500">{t('Stories, announcements, and insights from our community.')}</p>
          <div className="mx-auto mt-6 flex max-w-md items-center gap-2 rounded-xl border border-surface-200 bg-white px-3 py-2.5 dark:border-surface-800 dark:bg-surface-900">
            <Search size={16} className="text-surface-400" />
            <input
              className="w-full border-0 bg-transparent text-sm focus:outline-none focus:ring-0"
              placeholder={t('Search posts…')}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
            />
          </div>
          {allTags.length > 0 && (
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <TagChip active={tag === null} onClick={() => { setTag(null); setPage(0); }}>{t('tags::All')}</TagChip>
              {allTags.map((tg) => (
                <TagChip key={tg} active={tag === tg} onClick={() => { setTag(tg); setPage(0); }}>{tg}</TagChip>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-14">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-20 text-surface-500">
            <Loader2 size={20} className="animate-spin" /> {t('Loading posts…')}
          </div>
        ) : error ? (
          <p className="rounded-lg bg-red-50 px-4 py-3 text-center text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
        ) : visible.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-20 text-center text-surface-500">
            <Newspaper size={32} className="text-surface-400" />
            <p>{q || tag ? t('No posts match your filters.') : t('No posts published yet. Check back soon!')}</p>
          </div>
        ) : (
          <>
            <div className="grid gap-8 md:grid-cols-2 lg:grid-cols-3">
              {visible.map((post) => (
                <PostCard key={post.id} post={post} />
              ))}
            </div>
            {pageCount > 1 && (
              <div className="mt-12 flex items-center justify-center gap-2">
                <button className="rounded-lg border border-surface-200 px-3 py-1.5 text-sm disabled:opacity-40 dark:border-surface-800" disabled={current === 0} onClick={() => setPage(current - 1)}>
                  {t('Previous')}
                </button>
                <span className="px-2 text-sm text-surface-500">{t('Page {page} of {count}', { page: current + 1, count: pageCount })}</span>
                <button className="rounded-lg border border-surface-200 px-3 py-1.5 text-sm disabled:opacity-40 dark:border-surface-800" disabled={current >= pageCount - 1} onClick={() => setPage(current + 1)}>
                  {t('Next')}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </MarketingLayout>
  );
}

function TagChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={'inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition ' + (active ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')}
    >
      {children}
    </button>
  );
}

function PostCard({ post }: { post: BlogPost }) {
  const { t, formatDate } = useI18n();
  return (
    <Link
      to={`/blog/${post.slug}`}
      className="group flex flex-col overflow-hidden rounded-2xl border border-surface-200 bg-white transition hover:border-brand-300 hover:shadow-lg dark:border-surface-800 dark:bg-surface-900 dark:hover:border-brand-700"
    >
      {post.coverImage ? (
        <img src={post.coverImage} alt="" className="h-44 w-full object-cover" />
      ) : (
        <div className="grid h-44 w-full place-items-center bg-gradient-to-br from-brand-500 to-brand-700 text-white/90">
          <Newspaper size={34} />
        </div>
      )}
      <div className="flex flex-1 flex-col p-6">
        <div className="flex items-center gap-2 text-xs text-surface-400">
          <span>{post.publishedAt ? formatDate(post.publishedAt, { year: 'numeric', month: 'long', day: 'numeric' }) : ''}</span>
          {post.author && <><span>•</span><span>{post.author}</span></>}
        </div>
        <h3 className="mt-2 text-lg font-semibold leading-snug tracking-tight">{post.title}</h3>
        {post.excerpt && <p className="mt-2 line-clamp-3 flex-1 text-sm text-surface-500">{post.excerpt}</p>}
        {post.tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {post.tags.slice(0, 3).map((tg) => (
              <span key={tg} className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2 py-0.5 text-xs text-surface-500 dark:bg-surface-800">
                <Tag size={11} /> {tg}
              </span>
            ))}
          </div>
        )}
        <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand-600 group-hover:gap-2 dark:text-brand-300">
          {t('Read more')} <ArrowRight size={15} />
        </span>
      </div>
    </Link>
  );
}
