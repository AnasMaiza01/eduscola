import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Loader2, Newspaper, ArrowLeft, Tag, Eye } from 'lucide-react';
import { apiGetBlogPost, BlogPost } from '../../api';
import { MarketingLayout } from '../../components/MarketingLayout';
import { Seo } from '../../components/Seo';
import { useI18n } from '../../i18n';

/** PUBLIC /blog/:slug — a full blog post (SEO-optimized, bumps the view count). */
export function BlogPostPage() {
  const { t, plural, formatDate } = useI18n();
  const { slug = '' } = useParams();
  const [post, setPost] = useState<BlogPost | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    apiGetBlogPost(slug)
      .then((p) => alive && setPost(p))
      .catch((e) => alive && setError((e as Error).message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [slug]);

  return (
    <MarketingLayout>
      {post ? (
        <Seo
          title={post.title}
          description={post.excerpt ?? post.content.slice(0, 155)}
          image={post.coverImage ?? undefined}
          url={`/blog/${post.slug}`}
          type="article"
        />
      ) : (
        <Seo title={t('Post')} url={`/blog/${slug}`} noindex />
      )}

      <div className="mx-auto max-w-3xl px-4 py-10">
        <Link to="/blog" className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-900 dark:hover:text-white">
          <ArrowLeft size={15} /> {t('All posts')}
        </Link>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-24 text-surface-500">
            <Loader2 size={20} className="animate-spin" /> {t('Loading…')}
          </div>
        ) : error || !post ? (
          <div className="flex flex-col items-center gap-3 py-24 text-center">
            <Newspaper size={32} className="text-surface-400" />
            <h1 className="text-xl font-bold">{t('Post not found')}</h1>
            <p className="text-surface-500">{error ?? t('This post may have been unpublished.')}</p>
            <Link to="/blog" className="btn-primary mt-2">{t('Back to blog')}</Link>
          </div>
        ) : (
          <article className="mt-6">
            <div className="flex flex-wrap items-center gap-2 text-xs text-surface-400">
              <span>{post.publishedAt ? formatDate(post.publishedAt, { year: 'numeric', month: 'long', day: 'numeric' }) : ''}</span>
              {post.author && <><span>•</span><span>{post.author}</span></>}
              <span>•</span>
              <span className="inline-flex items-center gap-1"><Eye size={12} /> {plural(post.views, { one: '{count} view', other: '{count} views' })}</span>
            </div>
            <h1 className="mt-3 text-3xl font-bold leading-tight tracking-tight sm:text-4xl">{post.title}</h1>
            {post.excerpt && <p className="mt-4 text-lg text-surface-500">{post.excerpt}</p>}

            {post.coverImage && (
              <img src={post.coverImage} alt="" className="mt-8 aspect-video w-full rounded-2xl object-cover" />
            )}

            <div className="prose mt-8 max-w-none dark:prose-invert">
              <div className="whitespace-pre-line leading-relaxed text-surface-700 dark:text-surface-200">{post.content}</div>
            </div>

            {post.tags.length > 0 && (
              <div className="mt-10 flex flex-wrap gap-2 border-t border-surface-200 pt-6 dark:border-surface-800">
                {post.tags.map((tg) => (
                  <span key={tg} className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2.5 py-1 text-xs text-surface-500 dark:bg-surface-800">
                    <Tag size={12} /> {tg}
                  </span>
                ))}
              </div>
            )}
          </article>
        )}
      </div>
    </MarketingLayout>
  );
}
