import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, FileText, Loader2 } from 'lucide-react';
import { MarketingPage, Section, NotYetAvailable } from '../../components/marketing/PageShell';
import { apiGetBlogPosts, BlogPost } from '../../api';
import { msg, useI18n, type TranslationKey } from '../../i18n';

/**
 * PUBLIC /ressources — "Page Ressources" (cahier des charges §7).
 *
 * §7 lists seven kinds of resource and then adds the requirement that actually
 * shapes this page: «Les ressources devront pouvoir être classées par thème,
 * langue, format et date.» So the filter bar below is the point of the page, not
 * decoration.
 *
 * WHERE THE CONTENT COMES FROM. Articles are REAL — they are the published posts
 * of the blog module, fetched from the same public endpoint /blog/posts that the
 * blog page uses. Guides, white papers, case studies and videos are formats
 * Neivos has not published yet, and this page says so instead of showing
 * invented titles. The moment such content exists it is published through the
 * blog module with the matching format tag and appears here automatically.
 *
 * FORMAT AND THEME are derived from a post's tags, so an editor classifies a
 * resource by tagging it — no second content model, and nothing to keep in sync.
 */

/** The seven resource kinds of §7, mapped to the tag an editor applies. */
const FORMATS: { key: string; label: TranslationKey }[] = [
  { key: 'all', label: msg('All formats') },
  { key: 'article', label: msg('Articles and news') },
  { key: 'guide', label: msg('Guides and white papers') },
  { key: 'case-study', label: msg('Case studies') },
  { key: 'video', label: msg('Videos and demonstrations') },
];

const THEMES: { key: string; label: TranslationKey }[] = [
  { key: 'all', label: msg('All themes') },
  { key: 'iso-21001', label: msg('ISO 21001') },
  { key: 'competencies', label: msg('Competency approach') },
  { key: 'digital-transformation', label: msg('Digital transformation') },
  { key: 'migration', label: msg('Migration') },
];

const LANGUAGES: { key: string; label: TranslationKey }[] = [
  { key: 'all', label: msg('All languages') },
  { key: 'fr', label: msg('French') },
  { key: 'en', label: msg('English') },
];

/** A post's tags decide its classification; the default is a plain article. */
function formatOf(post: BlogPost): string {
  const tags = (post.tags ?? []).map((t) => t.toLowerCase());
  for (const f of FORMATS) if (f.key !== 'all' && tags.includes(f.key)) return f.key;
  return 'article';
}
function themesOf(post: BlogPost): string[] {
  const tags = (post.tags ?? []).map((t) => t.toLowerCase());
  return THEMES.filter((t) => t.key !== 'all' && tags.includes(t.key)).map((t) => t.key);
}
function languageOf(post: BlogPost): string {
  const tags = (post.tags ?? []).map((t) => t.toLowerCase());
  if (tags.includes('en')) return 'en';
  if (tags.includes('fr')) return 'fr';
  return 'fr'; // the institution's default publication language
}

export function ResourcesPage() {
  const { t, plural } = useI18n();
  const [posts, setPosts] = useState<BlogPost[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [format, setFormat] = useState('all');
  const [theme, setTheme] = useState('all');
  const [language, setLanguage] = useState('all');
  const [newest, setNewest] = useState(true);

  useEffect(() => {
    let live = true;
    apiGetBlogPosts({ limit: 60 })
      .then((p) => live && setPosts(p))
      // A resources page that explodes because the blog is unreachable is worse
      // than one that says it has nothing to show.
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const list = (posts ?? []).filter(
      (p) =>
        (format === 'all' || formatOf(p) === format) &&
        (theme === 'all' || themesOf(p).includes(theme)) &&
        (language === 'all' || languageOf(p) === language),
    );
    return list.sort((a, b) => {
      const da = new Date(a.publishedAt ?? a.createdAt ?? 0).getTime();
      const db = new Date(b.publishedAt ?? b.createdAt ?? 0).getTime();
      return newest ? db - da : da - db;
    });
  }, [posts, format, theme, language, newest]);

  return (
    <MarketingPage
      eyebrow={t('Resources')}
      title={t('Guides, articles and case studies')}
      intro={t('Material on ISO 21001, the competency approach and the digital transformation of educational institutions, classified by theme, language, format and date.')}
      seoTitle={t('Resources')}
      seoDescription={t('Articles, guides, white papers, case studies and videos from Neivos on ISO 21001, competency-based approaches and the digital transformation of education.')}
      url="/ressources"
    >
      <Section title={t('Browse')} lead={t('Filter by what you are looking for.')}>
        <div className="flex flex-wrap gap-3">
          <Select label={t('Format')} value={format} onChange={setFormat} options={FORMATS} />
          <Select label={t('Theme')} value={theme} onChange={setTheme} options={THEMES} />
          <Select label={t('Language')} value={language} onChange={setLanguage} options={LANGUAGES} />
          <div>
            <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-surface-400">{t('Date')}</label>
            <button
              type="button"
              onClick={() => setNewest((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-surface-300 px-3 py-2 text-sm transition hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
            >
              <CalendarDays size={15} />
              {newest ? t('Newest first') : t('Oldest first')}
            </button>
          </div>
        </div>
      </Section>

      <Section title={plural(filtered.length, { one: '{count} resource', other: '{count} resources' })}>
        {posts === null && !failed ? (
          <div className="flex items-center gap-2 py-10 text-sm text-surface-400">
            <Loader2 size={16} className="animate-spin" /> {t('Loading…')}
          </div>
        ) : filtered.length === 0 ? (
          <NotYetAvailable
            title={
              posts && posts.length > 0
                ? t('Nothing matches those filters yet')
                : t('The resource library is being built')
            }
            body={
              posts && posts.length > 0
                ? t('Widen the selection above: there are resources published under other themes and formats.')
                : t('Guides, white papers, case studies and videos are published here as they are produced, rather than listed in advance. In the meantime, the pages on the solution, the modules and migration answer most of what these documents will cover, and a demonstration answers the rest.')
            }
          />
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((p) => (
              <ResourceCard key={p.id} post={p} />
            ))}
          </div>
        )}
      </Section>
    </MarketingPage>
  );
}

function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { key: string; label: TranslationKey }[];
}) {
  const { t } = useI18n();
  return (
    <div>
      <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-surface-400">{label}</label>
      <select className="field py-2" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {t(o.label)}
          </option>
        ))}
      </select>
    </div>
  );
}

function ResourceCard({ post }: { post: BlogPost }) {
  const { t, formatDate } = useI18n();
  const date = post.publishedAt ?? post.createdAt;
  const fmt = FORMATS.find((f) => f.key === formatOf(post))?.label ?? msg('Article');
  return (
    <Link to={`/blog/${post.slug}`} className="card block h-full transition hover:shadow-elevated">
      <div className="flex items-center gap-2 text-xs text-surface-400">
        <FileText size={14} />
        {t(fmt)}
        {date && <span>· {formatDate(date)}</span>}
      </div>
      <h3 className="mt-2 text-base font-semibold">{post.title}</h3>
      {post.excerpt && <p className="mt-2 line-clamp-3 text-sm text-surface-500 dark:text-surface-400">{post.excerpt}</p>}
    </Link>
  );
}
