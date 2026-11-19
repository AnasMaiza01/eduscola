import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2, Eye, EyeOff, History, Image as ImageIcon, Loader2, Plus, RotateCcw, Save, Trash2, X,
} from 'lucide-react';
import {
  ApiError, CMS_KINDS, CMS_LOCALES, CmsDocument, CmsMedia, CmsRevision, cms,
} from '../api';
import { ConfirmModal, Modal } from '../ui';

/**
 * Editorial administration of the public site — the CMS of cahier des charges
 * §10, in the Neivos backoffice where §9 says site content belongs.
 *
 * The six §10 capabilities each have a visible control here: content is created
 * as a DRAFT, "Preview" opens the public page with `?preview=<slug>` so an
 * editor sees the draft in situ, Publish/Unpublish are separate buttons,
 * "History" lists every save with its author and can restore one, the media
 * library is a tab, and access is decided server-side by the administration
 * profile (§9) — a Support operator gets 403 here and the page says so rather
 * than showing an empty editor.
 *
 * The editor is a KEY/VALUE grid, not a rich-text canvas. Every marketing page
 * ships its copy in code and reads CMS values by key, so what an editor changes
 * is exactly the set of keys the page knows about. A free-form WYSIWYG would let
 * someone write content no page renders, which looks like a broken CMS rather
 * than what it is — content with nowhere to go.
 */
export function CmsPage() {
  const [tab, setTab] = useState<'content' | 'media'>('content');
  return (
    <div>
      <header className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-surface-900">Site content</h1>
        <p className="mt-1 text-sm text-surface-500">
          Edit the public site without a deployment. Content is created as a draft and only appears once published.
        </p>
      </header>
      <div className="mb-5 flex gap-1 border-b border-surface-200">
        {(['content', 'media'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition ${
              tab === t ? 'border-brand-600 text-brand-700' : 'border-transparent text-surface-500 hover:text-surface-800'
            }`}
          >
            {t === 'content' ? 'Content' : 'Media library'}
          </button>
        ))}
      </div>
      {tab === 'content' ? <ContentTab /> : <MediaTab />}
    </div>
  );
}

// ── content ────────────────────────────────────────────────────────────────

function ContentTab() {
  const [docs, setDocs] = useState<CmsDocument[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<string>('');
  const [locale, setLocale] = useState<string>('');
  const [selected, setSelected] = useState<CmsDocument | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const { documents } = await cms.list({ kind: kind || undefined, locale: locale || undefined });
      setDocs(documents);
    } catch (e) {
      // A 403 here is the administration profile doing its job, not a fault.
      setError(e instanceof ApiError && e.status === 403 ? e.message : (e as Error).message);
      setDocs([]);
    }
  }, [kind, locale]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <div>
        <div className="mb-3 flex gap-2">
          <select className="field py-1.5 text-sm" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">All kinds</option>
            {CMS_KINDS.map((k) => (
              <option key={k} value={k}>{k}</option>
            ))}
          </select>
          <select className="field py-1.5 text-sm" value={locale} onChange={(e) => setLocale(e.target.value)}>
            <option value="">All languages</option>
            {CMS_LOCALES.map((l) => (
              <option key={l} value={l}>{l.toUpperCase()}</option>
            ))}
          </select>
        </div>
        <button className="btn-primary mb-3 w-full justify-center" onClick={() => { setCreating(true); setSelected(null); }}>
          <Plus size={16} /> New document
        </button>

        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {docs === null && <p className="flex items-center gap-2 text-sm text-surface-400"><Loader2 size={14} className="animate-spin" /> Loading…</p>}
        {docs?.length === 0 && !error && (
          <p className="rounded-lg border border-dashed border-surface-300 p-4 text-sm text-surface-500">
            No content yet. The public site is rendering its built-in copy, which is the normal state until something is
            published here.
          </p>
        )}
        <ul className="space-y-1.5">
          {docs?.map((d) => (
            <li key={d.id}>
              <button
                onClick={() => { setSelected(d); setCreating(false); }}
                className={`w-full rounded-lg border px-3 py-2 text-left transition ${
                  selected?.id === d.id ? 'border-brand-500 bg-brand-50' : 'border-surface-200 hover:bg-surface-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium text-surface-900">{d.title}</span>
                  <StatusPill status={d.status} />
                </div>
                <div className="mt-0.5 truncate text-xs text-surface-400">
                  {d.kind} · {d.slug} · {d.locale.toUpperCase()} · v{d.version}
                </div>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div>
        {creating && <CreateForm onDone={(d) => { setCreating(false); setSelected(d); void load(); }} onCancel={() => setCreating(false)} />}
        {!creating && selected && <Editor key={selected.id} doc={selected} onChanged={(d) => { setSelected(d); void load(); }} onDeleted={() => { setSelected(null); void load(); }} />}
        {!creating && !selected && (
          <div className="rounded-xl border border-dashed border-surface-300 p-10 text-center text-sm text-surface-500">
            Select a document to edit, or create one.
          </div>
        )}
      </div>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const published = status === 'published';
  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${published ? 'bg-emerald-100 text-emerald-800' : 'bg-surface-200 text-surface-600'}`}>
      {published ? 'Published' : 'Draft'}
    </span>
  );
}

function CreateForm({ onDone, onCancel }: { onDone: (d: CmsDocument) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<string>('page');
  const [slug, setSlug] = useState('');
  const [locale, setLocale] = useState<string>('fr');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const { document } = await cms.create({ kind, slug, locale, title, data: {}, seo: {} });
      onDone(document);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h2 className="text-lg font-semibold">New document</h2>
      <p className="mt-1 text-sm text-surface-500">
        It starts as a draft. Nothing appears on the public site until you publish it.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Kind">
          <select className="field" value={kind} onChange={(e) => setKind(e.target.value)}>
            {CMS_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </Field>
        <Field label="Language">
          <select className="field" value={locale} onChange={(e) => setLocale(e.target.value)}>
            {CMS_LOCALES.map((l) => <option key={l} value={l}>{l.toUpperCase()}</option>)}
          </select>
        </Field>
        <Field label="Slug" hint="Lowercase, dashes. Identifies the page or item.">
          <input className="field" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} placeholder="solution" />
        </Field>
        <Field label="Title">
          <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
      </div>
      {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="mt-4 flex gap-2">
        <button className="btn-primary" disabled={busy || !slug || !title} onClick={submit}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />} Create draft
        </button>
        <button className="btn-secondary" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function Editor({
  doc,
  onChanged,
  onDeleted,
}: {
  doc: CmsDocument;
  onChanged: (d: CmsDocument) => void;
  onDeleted: () => void;
}) {
  const [title, setTitle] = useState(doc.title);
  const [entries, setEntries] = useState<[string, string][]>(
    () => Object.entries(doc.data).map(([k, v]) => [k, Array.isArray(v) ? v.join('\n') : String(v ?? '')]),
  );
  const [seoTitle, setSeoTitle] = useState(doc.seo.title ?? '');
  const [seoDescription, setSeoDescription] = useState(doc.seo.description ?? '');
  const [noindex, setNoindex] = useState(Boolean(doc.seo.noindex));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const data = useMemo(() => {
    const out: Record<string, string | string[]> = {};
    for (const [k, v] of entries) {
      if (!k.trim()) continue;
      // A value containing newlines is stored as a LIST: bullet lists are the
      // commonest editable block on these pages, and asking an editor to type
      // JSON for one would guarantee the feature goes unused.
      out[k.trim()] = v.includes('\n') ? v.split('\n').map((x) => x.trim()).filter(Boolean) : v;
    }
    return out;
  }, [entries]);

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const { document } = await cms.update(doc.id, {
        title,
        data,
        seo: { title: seoTitle || undefined, description: seoDescription || undefined, noindex: noindex || undefined },
        ...(note ? { note } : {}),
      });
      onChanged(document);
      setNote('');
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function togglePublish() {
    setBusy(true);
    setError(null);
    try {
      const { document } = doc.status === 'published' ? await cms.unpublish(doc.id) : await cms.publish(doc.id);
      onChanged(document);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    await cms.remove(doc.id);
    onDeleted();
  }

  /**
   * Preview: open the real public page with `?preview=<kind>:<slug>`. The site
   * reads the DRAFT for that one document when the parameter is present, so an
   * editor sees the change in its actual layout rather than in a text box.
   */
  const previewUrl = `/preview?kind=${encodeURIComponent(doc.kind)}&slug=${encodeURIComponent(doc.slug)}&locale=${doc.locale}`;

  return (
    <div className="space-y-4">
      <div className="card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold">{doc.title}</h2>
              <StatusPill status={doc.status} />
            </div>
            <p className="mt-0.5 text-xs text-surface-400">
              {doc.kind} · {doc.slug} · {doc.locale.toUpperCase()} · version {doc.version}
              {doc.updatedBy && <> · last edited by {doc.updatedBy}</>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a className="btn-secondary" href={previewUrl} target="_blank" rel="noreferrer">
              <Eye size={16} /> Preview
            </a>
            <button className="btn-secondary" onClick={() => setShowHistory((v) => !v)}>
              <History size={16} /> History
            </button>
            <button className="btn-secondary" onClick={togglePublish} disabled={busy}>
              {doc.status === 'published' ? <><EyeOff size={16} /> Unpublish</> : <><CheckCircle2 size={16} /> Publish</>}
            </button>
          </div>
        </div>
      </div>

      {showHistory && <RevisionList documentId={doc.id} onRestored={onChanged} />}

      <div className="card">
        <Field label="Title"><input className="field" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>

        <h3 className="mb-2 mt-5 text-sm font-semibold text-surface-700">Content blocks</h3>
        <p className="mb-3 text-xs text-surface-500">
          One key per editable block on the page. A value spanning several lines is stored as a list.
        </p>
        <div className="space-y-2">
          {entries.map(([k, v], i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[220px_1fr_auto]">
              <input
                className="field font-mono text-xs"
                value={k}
                placeholder="hero.title"
                onChange={(e) => setEntries((es) => es.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))}
              />
              <textarea
                className="field min-h-[42px] text-sm"
                value={v}
                onChange={(e) => setEntries((es) => es.map((x, j) => (j === i ? [x[0], e.target.value] : x)))}
              />
              <button
                className="rounded-lg px-2 text-surface-400 hover:text-red-600"
                onClick={() => setEntries((es) => es.filter((_, j) => j !== i))}
                aria-label="Remove block"
              >
                <X size={16} />
              </button>
            </div>
          ))}
        </div>
        <button className="btn-secondary mt-3" onClick={() => setEntries((es) => [...es, ['', '']])}>
          <Plus size={15} /> Add block
        </button>

        <h3 className="mb-2 mt-6 text-sm font-semibold text-surface-700">SEO metadata</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="SEO title"><input className="field" value={seoTitle} onChange={(e) => setSeoTitle(e.target.value)} /></Field>
          <Field label="Meta description"><input className="field" value={seoDescription} onChange={(e) => setSeoDescription(e.target.value)} /></Field>
        </div>
        <label className="mt-2 flex items-center gap-2 text-sm text-surface-600">
          <input type="checkbox" checked={noindex} onChange={(e) => setNoindex(e.target.checked)} />
          Ask search engines not to index this page
        </label>

        <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <Field label="Change note" hint="Shown in the history, so a past version explains itself.">
            <input className="field" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Updated the pricing wording" />
          </Field>
          <div className="flex gap-2">
            <button className="btn-primary" onClick={save} disabled={busy}>
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Save
            </button>
            <button className="btn-secondary text-red-600" aria-label="Delete document" onClick={() => setConfirmDelete(true)} disabled={busy}>
              <Trash2 size={16} />
            </button>
          </div>
        </div>
        {saved && <p className="mt-3 text-sm text-emerald-700">Saved. {doc.status === 'published' ? 'The change is live.' : 'Publish it to make it live.'}</p>}
        {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      </div>
      {confirmDelete && (
        <ConfirmModal
          title={`Delete "${doc.title}"`}
          message="This deletes the document and its entire history. It cannot be undone."
          confirmLabel="Delete document"
          onConfirm={remove}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </div>
  );
}

function RevisionList({ documentId, onRestored }: { documentId: string; onRestored: (d: CmsDocument) => void }) {
  const [revs, setRevs] = useState<CmsRevision[] | null>(null);
  const [pendingVersion, setPendingVersion] = useState<number | null>(null);

  useEffect(() => {
    cms.revisions(documentId).then(({ revisions }) => setRevs(revisions)).catch(() => setRevs([]));
  }, [documentId]);

  async function restore(version: number) {
    const { document } = await cms.restore(documentId, version);
    onRestored(document);
    const { revisions } = await cms.revisions(documentId);
    setRevs(revisions);
  }

  return (
    <div className="card">
      <h3 className="text-sm font-semibold text-surface-700">History</h3>
      {revs === null && <p className="mt-2 text-sm text-surface-400">Loading…</p>}
      {revs?.length === 0 && <p className="mt-2 text-sm text-surface-500">No revisions recorded.</p>}
      <ul className="mt-3 divide-y divide-surface-100">
        {revs?.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <div className="text-sm font-medium text-surface-800">
                v{r.version} · {r.status}
                {r.note && <span className="font-normal text-surface-500"> — {r.note}</span>}
              </div>
              <div className="text-xs text-surface-400">
                {new Date(r.createdAt).toLocaleString()} {r.authorEmail && `· ${r.authorEmail}`}
              </div>
            </div>
            <button className="btn-secondary shrink-0" onClick={() => setPendingVersion(r.version)}>
              <RotateCcw size={14} /> Restore
            </button>
          </li>
        ))}
      </ul>
      {pendingVersion !== null && (
        <ConfirmModal
          title={`Restore version ${pendingVersion}`}
          message="It is applied as a new version — nothing in the history is lost."
          confirmLabel="Restore"
          danger={false}
          onConfirm={() => restore(pendingVersion)}
          onClose={() => setPendingVersion(null)}
        />
      )}
    </div>
  );
}

// ── media library ──────────────────────────────────────────────────────────

function MediaTab() {
  const [media, setMedia] = useState<CmsMedia[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CmsMedia | null>(null);

  const load = useCallback(() => {
    cms.media().then(({ media: m }) => setMedia(m)).catch((e) => { setError((e as Error).message); setMedia([]); });
  }, []);
  useEffect(load, [load]);

  async function upload(file: File, alt: string) {
    setBusy(true);
    setError(null);
    try {
      const dataUri = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error('could not read the file'));
        r.readAsDataURL(file);
      });
      // Alt text is REQUIRED by the contract, because §15 requires it on every
      // published image; the upload is only started from AltTextModal, which asks
      // at the one moment anyone knows what the picture shows.
      await cms.upload({ filename: file.name, mimeType: file.type, dataUri, alt });
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        <label className="btn-primary cursor-pointer">
          <ImageIcon size={16} /> Upload image
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) setPendingFile(f); e.target.value = ''; }}
          />
        </label>
        {busy && <Loader2 size={16} className="animate-spin text-surface-400" />}
      </div>
      {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {media?.length === 0 && (
        <p className="rounded-lg border border-dashed border-surface-300 p-6 text-sm text-surface-500">
          The library is empty. Uploaded images can be referenced from any content block by their id.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {media?.map((m) => (
          <div key={m.id} className="card">
            <div className="truncate text-sm font-medium text-surface-800" title={m.filename}>{m.filename}</div>
            <div className="mt-1 text-xs text-surface-400">
              {m.mimeType} · {(m.sizeBytes / 1024).toFixed(0)} kB
            </div>
            <div className="mt-1 truncate text-xs text-surface-500" title={m.alt}>alt: {m.alt}</div>
            <div className="mt-2 flex items-center justify-between">
              <code className="text-[11px] text-surface-400">media:{m.id}</code>
              <button
                className="text-surface-400 hover:text-red-600"
                aria-label="Delete"
                onClick={() => setPendingDelete(m)}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        ))}
      </div>
      {pendingFile && (
        <AltTextModal
          file={pendingFile}
          onCancel={() => setPendingFile(null)}
          onSubmit={(alt) => { const f = pendingFile; setPendingFile(null); void upload(f, alt); }}
        />
      )}
      {pendingDelete && (
        <ConfirmModal
          title={`Delete ${pendingDelete.filename}`}
          message="Any content block referencing it will lose its image."
          confirmLabel="Delete image"
          onConfirm={async () => { await cms.removeMedia(pendingDelete.id); load(); }}
          onClose={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}

function AltTextModal({ file, onCancel, onSubmit }: { file: File; onCancel: () => void; onSubmit: (alt: string) => void }) {
  const [alt, setAlt] = useState('');
  const trimmed = alt.trim();
  return (
    <Modal title="Describe this image" onClose={onCancel}>
      <form onSubmit={(e) => { e.preventDefault(); if (trimmed) onSubmit(trimmed); }}>
        <p className="mb-3 text-sm text-surface-600">
          Describe <span className="font-medium">{file.name}</span> for screen readers and search engines. Alt text is
          required for every image.
        </p>
        <input className="field mb-4" autoFocus value={alt} onChange={(e) => setAlt(e.target.value)} placeholder="e.g. Students in a lecture hall" />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
          <button className="btn-primary" disabled={!trimmed}>Upload</button>
        </div>
      </form>
    </Modal>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-sm font-medium text-surface-700">{label}</label>
      {children}
      {hint && <p className="mt-1 text-xs text-surface-400">{hint}</p>}
    </div>
  );
}
