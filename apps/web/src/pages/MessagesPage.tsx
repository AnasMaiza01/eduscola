import { useEffect, useMemo, useRef, useState, FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from '../components/ui/Modal';
import { EntityPicker } from '../components/EntityPicker';
import { Archive, ArchiveRestore, Inbox, Loader2, Mail, MailOpen, Paperclip, PenSquare, Reply, Send, Star, Trash2, X } from 'lucide-react';
import {
  apiArchiveMessage,
  apiAuthMe,
  apiDeleteMessage,
  apiDownloadDocumentRequestPdf,
  apiInbox,
  apiListDocumentRequests,
  apiMarkMessageRead,
  apiMessageDirectory,
  apiMessageThread,
  apiSendMessage,
  apiSendMessageToPeople,
  apiMessageAudiences,
  apiSendToAudience,
  MessageAudience,
  apiSentMessages,
  apiStarMessage,
  DocumentRequest,
  Message,
  MessageAttachment,
  MessageDirectoryEntry,
} from '../api';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { formatDateTime } from '../i18n/runtime';

/**
 * Internal messaging (/dashboard/messages) — every authenticated user has a
 * mailbox keyed by their login email. Folders: Inbox / Starred / Sent /
 * Archived. Compose picks a recipient from the directory (teachers, students,
 * parents) or a free email; replies chain into threads. Attachments are small
 * inline files (max 3 × 512KB) stored as data URIs.
 */

type Folder = 'inbox' | 'starred' | 'sent' | 'archived';
const FOLDERS: { key: Folder; label: TranslationKey; icon: typeof Inbox }[] = [
  { key: 'inbox', label: msg('Inbox'), icon: Inbox },
  { key: 'starred', label: msg('Starred'), icon: Star },
  { key: 'sent', label: msg('Sent'), icon: Send },
  { key: 'archived', label: msg('folder::Archived'), icon: Archive },
];

const MAX_ATTACHMENT_BYTES = 512 * 1024;
/*
 * Mirrors MAX_DIRECT_RECIPIENTS in @eduscola/contracts — the web app
 * deliberately does not import contracts (same arrangement as
 * MANAGEABLE_FEATURES), so the cap is restated here and enforced server-side.
 */
const MAX_RECIPIENTS = 25;

/** In the interface language; the components calling it re-render on a language switch (useI18n). */
function formatDate(iso: string): string {
  return formatDateTime(iso);
}

function displayName(m: Message, side: 'sender' | 'recipient'): string {
  /*
   * In the SENT list an audience send is one collapsed row standing for many
   * copies, so naming the single recipient it happens to be built from would
   * be a lie — show the group it went to, and how many people that was.
   * A RECIPIENT's copy is left alone: they hold an ordinary message and have no
   * business seeing the size of the list.
   */
  if (side === 'recipient' && m.audienceLabel) {
    return m.recipientCount ? `${m.audienceLabel} (${m.recipientCount})` : m.audienceLabel;
  }
  return side === 'sender' ? (m.senderName ?? m.senderEmail) : (m.recipientName ?? m.recipientEmail);
}

export function MessagesPage() {
  const { t, rich } = useI18n();
  const [folder, setFolder] = useState<Folder>('inbox');
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [myEmail, setMyEmail] = useState('');
  const [open, setOpen] = useState<Message | null>(null);
  const [thread, setThread] = useState<Message[]>([]);
  const [composing, setComposing] = useState(false);
  const [replyTo, setReplyTo] = useState<Message | null>(null);

  useEffect(() => {
    apiAuthMe().then((me) => setMyEmail(me.email.toLowerCase())).catch(() => undefined);
  }, []);

  async function reload(f: Folder = folder) {
    setLoading(true);
    setError(null);
    try {
      setMessages(f === 'sent' ? await apiSentMessages() : await apiInbox(f === 'inbox' ? 'inbox' : f));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setOpen(null);
    reload(folder);
  }, [folder]); // eslint-disable-line react-hooks/exhaustive-deps

  async function openMessage(m: Message) {
    setOpen(m);
    setThread([]);
    if (!m.isRead && m.recipientEmail === myEmail) {
      // The badge is recounted only once the read is saved: asked earlier, the count wins the race
      // and stays one behind (feedback #748).
      apiMarkMessageRead(m.id)
        .then(() => window.dispatchEvent(new Event('messages:changed')))
        .catch(() => undefined);
      setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, isRead: true } : x)));
    }
    try {
      const t = await apiMessageThread(m.id);
      if (t.length > 1) setThread(t);
    } catch {
      /* thread view is best-effort */
    }
  }

  async function toggleStar(m: Message) {
    await apiStarMessage(m.id, !m.starred).catch(() => undefined);
    setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, starred: !m.starred } : x)));
    if (open?.id === m.id) setOpen({ ...m, starred: !m.starred });
    if (folder === 'starred' && m.starred) setMessages((list) => list.filter((x) => x.id !== m.id));
  }

  async function toggleArchive(m: Message) {
    await apiArchiveMessage(m.id, !m.archived).catch(() => undefined);
    setMessages((list) => list.filter((x) => x.id !== m.id));
    setOpen(null);
  }

  async function remove(m: Message) {
    if (!window.confirm(t('Delete this message from your mailbox?'))) return;
    await apiDeleteMessage(m.id).catch(() => undefined);
    setMessages((list) => list.filter((x) => x.id !== m.id));
    setOpen(null);
  }

  const unread = useMemo(() => messages.filter((m) => !m.isRead && m.recipientEmail === myEmail).length, [messages, myEmail]);

  return (
    <div className="mx-auto flex h-full w-full max-w-7xl flex-col gap-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('Messages')}</h1>
          <p className="text-sm text-surface-500">{t('Internal mail between staff, teachers, students and parents.')}</p>
        </div>
        <button
          onClick={() => { setReplyTo(null); setComposing(true); }}
          className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
        >
          <PenSquare size={16} /> {t('New message')}
        </button>
      </div>

      <div className="flex min-h-0 flex-1 gap-4">
        {/* Folder rail */}
        <div className="flex w-40 shrink-0 flex-col gap-1">
          {FOLDERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFolder(f.key)}
              className={
                'flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ' +
                (folder === f.key
                  ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
                  : 'text-surface-600 hover:bg-surface-100 dark:text-surface-400 dark:hover:bg-surface-800')
              }
            >
              <f.icon size={16} /> {t(f.label)}
              {f.key === 'inbox' && unread > 0 && (
                <span className="ml-auto rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] font-bold text-white">{unread}</span>
              )}
            </button>
          ))}
        </div>

        {/* Message list */}
        <div className="w-80 shrink-0 overflow-y-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
          {loading ? (
            <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
          ) : error ? (
            <p className="p-4 text-sm text-red-600">{error}</p>
          ) : messages.length === 0 ? (
            <div className="grid h-32 place-items-center text-sm text-surface-400">{t('No messages')}</div>
          ) : (
            <ul className="divide-y divide-surface-100 dark:divide-surface-800">
              {messages.map((m) => {
                const mine = folder === 'sent';
                const unreadRow = !m.isRead && !mine && m.recipientEmail === myEmail;
                return (
                  <li key={m.id}>
                    <button
                      onClick={() => openMessage(m)}
                      className={
                        'flex w-full flex-col gap-0.5 px-4 py-3 text-left transition hover:bg-surface-50 dark:hover:bg-surface-800 ' +
                        (open?.id === m.id ? 'bg-brand-50/60 dark:bg-brand-500/5' : '')
                      }
                    >
                      <div className="flex items-center gap-2">
                        {unreadRow ? <Mail size={14} className="shrink-0 text-brand-600" /> : <MailOpen size={14} className="shrink-0 text-surface-300" />}
                        <span className={'truncate text-sm ' + (unreadRow ? 'font-bold' : 'font-medium text-surface-600 dark:text-surface-300')}>
                          {mine ? t('To: {name}', { name: displayName(m, 'recipient') }) : displayName(m, 'sender')}
                        </span>
                        {m.starred && <Star size={12} className="shrink-0 fill-amber-400 text-amber-400" />}
                        {m.attachments.length > 0 && <Paperclip size={12} className="shrink-0 text-surface-400" />}
                      </div>
                      <span className={'truncate text-sm ' + (unreadRow ? 'font-semibold' : 'text-surface-500')}>{m.subject}</span>
                      <span className="text-xs text-surface-400">{formatDate(m.createdAt)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Reading pane */}
        <div className="min-w-0 flex-1 overflow-y-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
          {!open ? (
            <div className="grid h-full place-items-center text-sm text-surface-400">{t('Select a message to read it')}</div>
          ) : (
            <div className="flex flex-col gap-4 p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold">{open.subject}</h2>
                  <p className="text-sm text-surface-500">
                    {rich('From <b>{sender}</b> to <b>{recipient}</b>', {
                      b: (c) => <span className="font-medium text-surface-700 dark:text-surface-300">{c}</span>,
                      sender: displayName(open, 'sender'),
                      recipient: displayName(open, 'recipient'),
                    })}
                    <span className="ml-2 text-xs text-surface-400">{formatDate(open.createdAt)}</span>
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button title={open.starred ? t('Unstar') : t('Star')} onClick={() => toggleStar(open)} className="rounded-lg p-2 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800">
                    <Star size={16} className={open.starred ? 'fill-amber-400 text-amber-400' : ''} />
                  </button>
                  <button title={open.archived ? t('Unarchive') : t('Archive')} onClick={() => toggleArchive(open)} className="rounded-lg p-2 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800">
                    {open.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
                  </button>
                  <button title={t('Delete')} onClick={() => remove(open)} className="rounded-lg p-2 text-surface-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10">
                    <Trash2 size={16} />
                  </button>
                  <button
                    onClick={() => { setReplyTo(open); setComposing(true); }}
                    className="ml-2 flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-1.5 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
                  >
                    <Reply size={14} /> {t('Reply')}
                  </button>
                </div>
              </div>

              {/* Earlier messages in the thread */}
              {thread.filter((t) => t.id !== open.id).map((t) => (
                <div key={t.id} className="rounded-lg border border-surface-100 bg-surface-50 p-3 text-sm dark:border-surface-800 dark:bg-surface-800/50">
                  <p className="mb-1 text-xs text-surface-400">
                    {displayName(t, 'sender')} — {formatDate(t.createdAt)}
                  </p>
                  <p className="whitespace-pre-wrap text-surface-600 dark:text-surface-300">{t.body}</p>
                </div>
              ))}

              <p className="whitespace-pre-wrap text-sm leading-relaxed text-surface-700 dark:text-surface-200">{open.body}</p>

              {open.attachments.length > 0 && (
                <div className="flex flex-wrap gap-2 border-t border-surface-100 pt-3 dark:border-surface-800">
                  {open.attachments.map((a, i) => {
                    const isDocRef = (a as any).kind === 'document-request';
                    if (isDocRef) {
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => void apiDownloadDocumentRequestPdf(String((a as any).requestId))}
                          className="flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-1.5 text-xs font-medium text-surface-600 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800"
                        >
                          <Paperclip size={12} /> {a.name}
                          <span className="text-surface-400">{t('Document')}</span>
                        </button>
                      );
                    }
                    return (
                      <a
                        key={i}
                        href={(a as any).dataUri}
                        download={a.name}
                        className="flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-1.5 text-xs font-medium text-surface-600 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800"
                      >
                        <Paperclip size={12} /> {a.name} <span className="text-surface-400">{t('({size} KB)', { size: Math.ceil((a as any).size / 1024) })}</span>
                      </a>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {composing && (
        <ComposeModal
          replyTo={replyTo}
          onClose={() => setComposing(false)}
          onSent={() => {
            setComposing(false);
            if (folder === 'sent') reload();
          }}
        />
      )}
    </div>
  );
}

function ComposeModal({ replyTo, onClose, onSent }: { replyTo: Message | null; onClose: () => void; onSent: () => void }) {
  const { t, rich } = useI18n();
  const [directory, setDirectory] = useState<MessageDirectoryEntry[]>([]);
  const [myEmail, setMyEmail] = useState('');
  /*
   * Several recipients, not one: the compose box builds a LIST of named people
   * (chips), which the send fans out to one ordinary copy each — they never see
   * one another. A single pick still goes through the plain 1:1 route below, so
   * replies keep threading exactly as before.
   */
  const [recipients, setRecipients] = useState<Array<{ email: string; name: string | null }>>([]);
  const [recipientInput, setRecipientInput] = useState('');
  // The directory lists teachers/students/parents only; anyone else (a
  // Manager, another Admin) is reached by typing their address, kept behind
  // a disclosure so the picker stays the one obvious control (feedback #393).
  const [showEmailInput, setShowEmailInput] = useState(false);
  /*
   * Audiences are fetched, not assumed: the endpoint already filters them to
   * what THIS caller may address (a teacher gets their own classes, a student
   * gets a 403), so an empty list is the signal to hide the group option
   * entirely rather than offer a choice the send would refuse.
   */
  const [audiences, setAudiences] = useState<MessageAudience[]>([]);
  const [mode, setMode] = useState<'person' | 'group'>('person');
  const [audienceIdx, setAudienceIdx] = useState('');
  const [subject, setSubject] = useState(replyTo ? (replyTo.subject.startsWith('Re: ') ? replyTo.subject : `Re: ${replyTo.subject}`) : '');
  const [body, setBody] = useState('');
  const [attachments, setAttachments] = useState<MessageAttachment[]>([]);
  const [docRequests, setDocRequests] = useState<DocumentRequest[]>([]);
  const [selectedDocRequest, setSelectedDocRequest] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    apiAuthMe().then((me) => {
      const mine = me.email.toLowerCase();
      setMyEmail(mine);
      if (replyTo) {
        // Reply to whichever party isn't me.
        const other = replyTo.senderEmail === mine ? replyTo.recipientEmail : replyTo.senderEmail;
        setRecipients([{ email: other, name: replyTo.senderEmail === mine ? replyTo.recipientName : replyTo.senderName }]);
      }
    }).catch(() => undefined);
    apiMessageDirectory().then(setDirectory).catch(() => undefined);
    apiListDocumentRequests({ status: 'ready' }).then(setDocRequests).catch(() => setDocRequests([]));
    // A reply is always to one person, so the group option is not offered there.
    if (!replyTo) apiMessageAudiences().then(setAudiences).catch(() => setAudiences([]));
  }, [replyTo]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  /** Commit a typed or picked address as a chip. */
  function addRecipient(value: string) {
    const email = value.trim().toLowerCase();
    if (!email) return;
    setRecipientInput('');
    if (email === myEmail) { setError(t('You cannot write to yourself')); return; }
    if (recipients.some((r) => r.email === email)) return;
    if (recipients.length >= MAX_RECIPIENTS) { setError(t('You can write to 25 people at most in one message')); return; }
    setError(null);
    setRecipients([...recipients, { email, name: directory.find((d) => d.email === email)?.name ?? null }]);
  }

  function onPickFiles(files: FileList | null) {
    if (!files) return;
    setError(null);
    for (const file of Array.from(files)) {
      if (attachments.length >= 3) { setError(t('Maximum 3 attachments')); break; }
      if (file.size > MAX_ATTACHMENT_BYTES) { setError(t('{name} is larger than 512KB', { name: file.name })); continue; }
      const reader = new FileReader();
      reader.onload = () => {
        setAttachments((list) =>
          list.length >= 3 ? list : [...list, { kind: 'inline', name: file.name, type: file.type || 'application/octet-stream', size: file.size, dataUri: String(reader.result) }],
        );
      };
      reader.readAsDataURL(file);
    }
    if (fileRef.current) fileRef.current.value = '';
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      if (mode === 'group') {
        const picked = audiences[Number(audienceIdx)];
        if (!picked) throw new Error(t('Pick a group to write to'));
        await apiSendToAudience({
          audienceKind: picked.kind,
          audienceId: picked.id,
          subject: subject.trim(),
          body,
          attachments: attachments.length ? attachments : undefined,
        });
        onSent();
        return;
      }
      // An address typed but not yet turned into a chip is still a recipient —
      // clicking Send must not silently drop it.
      const list = [...recipients];
      const pending = recipientInput.trim().toLowerCase();
      if (pending && pending !== myEmail && !list.some((r) => r.email === pending)) {
        list.push({ email: pending, name: directory.find((d) => d.email === pending)?.name ?? null });
      }
      if (list.length === 0) throw new Error(t('Pick at least one recipient'));
      if (list.length > MAX_RECIPIENTS) throw new Error(t('You can write to 25 people at most in one message'));
      if (list.length === 1) {
        // One person is ordinary mail — and the only shape that can carry
        // parentMessageId, since a thread is between two mailboxes.
        await apiSendMessage({
          recipientEmail: list[0].email,
          recipientName: list[0].name ?? undefined,
          subject: subject.trim(),
          body,
          parentMessageId: replyTo?.id,
          attachments: attachments.length ? attachments : undefined,
        });
      } else {
        await apiSendMessageToPeople({
          recipients: list.map((r) => ({ email: r.email, name: r.name ?? undefined })),
          subject: subject.trim(),
          body,
          attachments: attachments.length ? attachments : undefined,
        });
      }
      onSent();
    } catch (err) {
      setError((err as Error).message);
      setSending(false);
    }
  }

  const kindLabel = { teacher: t('Teacher'), student: t('Student'), parent: t('Parent'), staff: t('Staff') } as const;
  const pickerOptions = useMemo(
    () =>
      directory
        .filter((d) => d.email !== myEmail && !recipients.some((r) => r.email === d.email))
        .map((d) => ({ id: d.email, label: d.name, hint: `${d.email} · ${d.role || kindLabel[d.kind] || ''}` })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [directory, myEmail, recipients, t],
  );

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="flex w-full max-w-xl flex-col gap-3 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{replyTo ? t('Reply') : t('New message')}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Close')}><X size={18} /></button>
        </div>

        {audiences.length > 0 && (
          <div className="flex gap-1 rounded-lg bg-surface-100 p-1 text-sm dark:bg-surface-800">
            {(['person', 'group'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={
                  'flex-1 rounded-md px-3 py-1.5 font-medium transition ' +
                  (mode === m ? 'bg-white shadow-sm dark:bg-surface-900' : 'text-surface-500 hover:text-surface-800 dark:hover:text-surface-200')
                }
              >
                {m === 'person' ? t('To one or more people') : t('To a whole group')}
              </button>
            ))}
          </div>
        )}

        {mode === 'group' ? (
          <label className="text-sm font-medium">
            {t('Group')}
            <select
              value={audienceIdx}
              onChange={(e) => setAudienceIdx(e.target.value)}
              required
              className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800"
            >
              <option value="">{t('Pick a group…')}</option>
              {audiences.map((a, i) => (
                <option key={`${a.kind}:${a.id ?? 'all'}`} value={String(i)}>{a.label}</option>
              ))}
            </select>
            <span className="mt-1 block text-xs font-normal text-surface-500">
              {t('Everyone in the group receives their own copy — they cannot see the other recipients.')}
            </span>
            <span className="mt-1 block text-xs font-normal text-surface-500">
              {rich('To hand-pick several people instead, use <link>To one or more people</link>.', {
                link: (c) => (
                  <button type="button" onClick={() => setMode('person')} className="font-medium text-brand-600 underline-offset-2 hover:underline dark:text-brand-300">
                    {c}
                  </button>
                ),
              })}
            </span>
          </label>
        ) : (
        <div className="text-sm font-medium">
          <label htmlFor="messages-to">{t('recipient::To')}</label>
          {recipients.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {recipients.map((r) => (
                <span
                  key={r.email}
                  className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 dark:bg-brand-900/40 dark:text-brand-200"
                >
                  {r.name ?? r.email}
                  <button
                    type="button"
                    onClick={() => setRecipients((list) => list.filter((x) => x.email !== r.email))}
                    aria-label={t('Remove {name}', { name: r.name ?? r.email })}
                    className="text-brand-600 hover:text-brand-800 dark:text-brand-400 dark:hover:text-white"
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
          {/*
            An "add one" picker feeding the chips above (the same shape as the
            course-teacher picker): value stays empty, every choice becomes a chip
            and the box is ready for the next name. A native <datalist> hid this —
            nothing said the list took more than one person (feedback #393).
          */}
          <div className="mt-1 font-normal">
            <EntityPicker
              options={pickerOptions}
              value=""
              onChange={(email) => { if (email) addRecipient(email); }}
              label={recipients.length ? t('Add another person…') : t('Add a recipient')}
              placeholder={t('Search a person by name or e-mail…')}
              emptyText={t('No one matches')}
              required={recipients.length === 0 && !recipientInput.trim()}
              allowClear={false}
            />
          </div>
          {showEmailInput ? (
            <input
              id="messages-to"
              type="email"
              value={recipientInput}
              onChange={(e) => setRecipientInput(e.target.value)}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ',') && recipientInput.trim()) {
                  e.preventDefault(); // Enter adds a recipient here; it must not submit the form
                  addRecipient(recipientInput);
                }
              }}
              autoFocus
              placeholder={t('Type an e-mail address and press Enter')}
              className="mt-2 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm font-normal dark:border-surface-700 dark:bg-surface-800"
            />
          ) : (
            <button type="button" onClick={() => setShowEmailInput(true)} className="mt-1.5 text-xs font-normal text-brand-600 underline-offset-2 hover:underline dark:text-brand-300">
              {t('Someone not in the directory? Type their e-mail')}
            </button>
          )}
          <span className="mt-1 block text-xs font-normal text-surface-500">
            {recipients.length > 1
              ? t('Each recipient gets their own copy — they cannot see the other recipients.')
              : t('Add as many people as you need — each one gets their own copy.')}
          </span>
        </div>
        )}

        <label className="text-sm font-medium">
          {t('message::Subject')}
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            required
            className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800"
          />
        </label>

        <label className="text-sm font-medium">
          {t('Message')}
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            required
            rows={6}
            className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800"
          />
        </label>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-1.5 text-xs font-medium text-surface-600 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800"
            >
              <Paperclip size={12} /> {t('Attach (max 3 × 512KB)')}
            </button>
            <input ref={fileRef} type="file" multiple hidden onChange={(e) => onPickFiles(e.target.files)} />
            {attachments.map((a, i) => (
              <span key={i} className="flex items-center gap-1 rounded-full bg-surface-100 px-2.5 py-1 text-xs dark:bg-surface-800">
                {a.name}
                <button type="button" onClick={() => setAttachments((list) => list.filter((_, j) => j !== i))} className="text-surface-400 hover:text-red-600"><X size={12} /></button>
              </span>
            ))}
          </div>
          {docRequests.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedDocRequest}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedDocRequest('');
                  if (!id) return;
                  if (attachments.length >= 3) { setError(t('Maximum 3 attachments')); return; }
                  const reqDoc = docRequests.find((r) => String(r.id) === id);
                  if (!reqDoc) return;
                  setError(null);
                  setAttachments((list) => list.some((a) => (a as any).kind === 'document-request' && String((a as any).requestId) === id)
                    ? list
                    : [...list, { kind: 'document-request', requestId: String(reqDoc.id), name: `${reqDoc.typeName || 'document'}.pdf`, type: 'application/pdf' }]);
                }}
                className="min-w-[14rem] flex-1 rounded-lg border border-surface-200 px-3 py-1.5 text-xs dark:border-surface-700 dark:bg-surface-800"
              >
                <option value="">{t('Attach a ready document…')}</option>
                {docRequests.map((r) => (
                  <option key={r.id} value={r.id}>{(r.studentName ?? r.studentId) + ' — ' + r.typeName}</option>
                ))}
              </select>
            </div>
          )}
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">
            {t('Cancel')}
          </button>
          <button type="submit" disabled={sending} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} {t('Send')}
          </button>
        </div>
      </form>
    </div>,
    modalHost(),
  );
}
