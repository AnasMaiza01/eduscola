import { useEffect, useState, FormEvent } from 'react';
import { Newspaper, Plus, Loader2, Pencil, Trash2, Search, X, Eye, ExternalLink } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiListBlogPosts, apiCreateBlogPost, apiUpdateBlogPost, apiDeleteBlogPost, BlogPost, BlogPostInput } from '../api';
import { Overlay } from '../components/ui/Modal';
import { msg, useI18n, type TranslationKey } from '../i18n';

/**
 * Admin Blog CMS (/dashboard/blog, Admin-only + @Feature('blog')). Lists ALL posts
 * incl. drafts, with create/edit/delete. A post is PUBLISHED when its publish date
 * is set and in the past; otherwise it's a draft (or scheduled).
 */
function statusOf(post: BlogPost): { key: 'draft' | 'scheduled' | 'published'; label: TranslationKey; cls: string } {
  if (!post.publishedAt) return { key: 'draft', label: msg('Draft'), cls: 'bg-surface-100 text-surface-500 dark:bg-surface-800' };
  if (new Date(post.publishedAt).getTime() > Date.now()) return { key: 'scheduled', label: msg('Scheduled'), cls: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300' };
  return { key: 'published', label: msg('Published'), cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' };
}

export function BlogAdminPage() {
  const { t } = useI18n();
  const [posts, setPosts] = useState<BlogPost[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ post: BlogPost | null } | null>(null);
  const [deleting, setDeleting] = useState<BlogPost | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setPosts(await apiListBlogPosts(search.trim() || undefined));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = setTimeout(reload, 200);
    return () => clearTimeout(timer);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteBlogPost(deleting.id);
      setDeleting(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('Blog')}</h1>
          <p className="mt-1 text-surface-500">{t('Write and publish news & articles for your public website.')}</p>
        </div>
        <button className="btn-primary" onClick={() => setEditing({ post: null })}>
          <Plus size={16} className="mr-1.5" /> {t('New Post')}
        </button>
      </div>

      <div className="card flex items-center gap-2">
        <Search size={16} className="text-surface-400" />
        <input className="field border-0 bg-transparent p-0 focus:ring-0" placeholder={t('Search posts…')} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : posts.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Newspaper size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{search ? t('No posts match your search.') : t('No posts yet. Click “New Post”.')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Title')}</th>
                  <th className="px-4 py-3 font-medium">{t('Status')}</th>
                  <th className="px-4 py-3 font-medium">{t('Views')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {posts.map((p) => {
                  const s = statusOf(p);
                  return (
                    <tr key={p.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                      <td className="px-4 py-3">
                        <div className="font-medium">{p.title}</div>
                        <div className="font-mono text-xs text-surface-400">/{p.slug}</div>
                      </td>
                      <td className="px-4 py-3"><span className={'rounded-full px-2 py-0.5 text-xs font-medium ' + s.cls}>{t(s.label)}</span></td>
                      <td className="px-4 py-3"><span className="inline-flex items-center gap-1 text-surface-500"><Eye size={13} /> {p.views}</span></td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          {s.key === 'published' && (
                            <Link to={`/blog/${p.slug}`} target="_blank" className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title={t('View live')}>
                              <ExternalLink size={15} />
                            </Link>
                          )}
                          <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title={t('Edit')} onClick={() => setEditing({ post: p })}>
                            <Pencil size={15} />
                          </button>
                          <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title={t('Delete')} onClick={() => setDeleting(p)}>
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing && <PostModal post={editing.post} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
      {deleting && <ConfirmDelete post={deleting} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />}
    </div>
  );
}

/** Convert a stored ISO instant → value for <input type="datetime-local"> and back. */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function PostModal({ post, onClose, onSaved }: { post: BlogPost | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { t } = useI18n();
  const [title, setTitle] = useState(post?.title ?? '');
  const [slug, setSlug] = useState(post?.slug ?? '');
  const [excerpt, setExcerpt] = useState(post?.excerpt ?? '');
  const [content, setContent] = useState(post?.content ?? '');
  const [coverImage, setCoverImage] = useState(post?.coverImage ?? '');
  const [author, setAuthor] = useState(post?.author ?? '');
  const [tags, setTags] = useState((post?.tags ?? []).join(', '));
  const [published, setPublished] = useState(!!post?.publishedAt);
  const [publishedAt, setPublishedAt] = useState(toLocalInput(post?.publishedAt ?? null));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      // published + no explicit date → publish now; unpublished → null (draft).
      const publishIso = published ? (publishedAt ? new Date(publishedAt).toISOString() : new Date().toISOString()) : null;
      const tagList = tags.split(',').map((tag) => tag.trim()).filter(Boolean);
      const base: BlogPostInput = {
        title: title.trim(),
        content: content.trim(),
        excerpt: excerpt.trim() || null,
        coverImage: coverImage.trim() || null,
        author: author.trim() || null,
        tags: tagList,
        publishedAt: publishIso,
      };
      if (post) {
        await apiUpdateBlogPost(post.id, { ...base, slug: slug.trim() || undefined });
      } else {
        await apiCreateBlogPost({ ...base, slug: slug.trim() || undefined });
      }
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-2xl space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{post ? t('Edit post') : t('New post')}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Title')}</label>
          <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Slug')} <span className="text-surface-400">{t('(auto from title)')}</span></label>
            <input className="field font-mono text-xs" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder={t('my-post')} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Author')} <span className="text-surface-400">{t('(optional)')}</span></label>
            <input className="field" value={author} onChange={(e) => setAuthor(e.target.value)} />
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Excerpt')} <span className="text-surface-400">{t('(optional)')}</span></label>
          <input className="field" value={excerpt} onChange={(e) => setExcerpt(e.target.value)} placeholder={t('Short summary shown in listings')} />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Cover image URL')} <span className="text-surface-400">{t('(optional)')}</span></label>
          <input className="field" translate="no" value={coverImage} onChange={(e) => setCoverImage(e.target.value)} placeholder="https://…" />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Content')}</label>
          <textarea className="field min-h-[160px]" value={content} onChange={(e) => setContent(e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Tags')} <span className="text-surface-400">{t('(comma-separated)')}</span></label>
          <input className="field" value={tags} onChange={(e) => setTags(e.target.value)} placeholder={t('news, events')} />
        </div>
        <div className="flex flex-wrap items-center gap-4 rounded-lg bg-surface-50 p-3 dark:bg-surface-800/50">
          <label className="inline-flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={published} onChange={(e) => setPublished(e.target.checked)} /> {t('Published')}
          </label>
          {published && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-surface-500">{t('published::on')}</span>
              <input className="field py-1.5" type="datetime-local" value={publishedAt} onChange={(e) => setPublishedAt(e.target.value)} />
              <span className="text-xs text-surface-400">{t('(leave blank = now)')}</span>
            </div>
          )}
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? t('Saving…') : post ? t('Save changes') : t('Create post')}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function ConfirmDelete({ post, onCancel, onConfirm }: { post: BlogPost; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const { t, rich } = useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">{t('Delete post?')}</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          {rich('This permanently removes <b>{title}</b>. This cannot be undone.', { b: (c) => <span className="font-medium">{c}</span>, title: post.title })}
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onCancel} disabled={busy}>{t('Cancel')}</button>
          <button className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60" onClick={async () => { setBusy(true); await onConfirm(); }} disabled={busy}>
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Trash2 size={16} className="mr-1.5" />} {t('Delete')}
          </button>
        </div>
      </div>
    </Overlay>
  );
}

