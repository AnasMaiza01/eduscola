import { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, Loader2 } from 'lucide-react';
import { apiGetAppearance, apiSetAppearance, UserAppearance } from '../api';
import { StudentAvatar } from './StudentAvatar';
import { InitialsAvatar } from './ProfileLayout';
import { prepareCover, prepareStudentPhoto, STUDENT_PHOTO_ACCEPT } from '../utils/studentPhoto';
import { useI18n } from '../i18n';
import { useToast } from '../toast';

/**
 * The account photo and cover (feedback #737). `userId` omitted means the
 * signed-in person. A student record photo is only a fallback when the account
 * itself has none — the account image is what an Admin edits, including on
 * their own profile.
 */
export function useAccountAppearance(userId: string | undefined, fallbackPhoto: string | null) {
  const [appearance, setAppearance] = useState<UserAppearance | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let live = true;
    setReady(false);
    apiGetAppearance(userId)
      .then((a) => { if (live) setAppearance(a); })
      .catch(() => { if (live) setAppearance(null); })
      .finally(() => { if (live) setReady(true); });
    return () => { live = false; };
  }, [userId]);

  const photo = appearance?.avatar || fallbackPhoto || null;
  return { appearance, setAppearance, photo, ready };
}

export function AccountPhotoControls({
  userId,
  name,
  photo,
  canEdit,
  onChanged,
}: {
  userId?: string;
  name: string;
  photo: string | null;
  canEdit: boolean;
  onChanged: (next: UserAppearance) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const prepared = await prepareStudentPhoto(file);
      onChanged(await apiSetAppearance(userId, { photo: prepared.photo, thumbnail: prepared.thumbnail }));
      toast(t('Profile photo updated.'), 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div className="relative">
      {photo ? <StudentAvatar name={name} photo={photo} size="2xl" /> : <InitialsAvatar name={name} />}
      {canEdit && (
        <>
          <button
            type="button"
            className="absolute bottom-0 right-0 grid h-8 w-8 place-items-center rounded-full border border-white bg-brand-600 text-white shadow dark:border-surface-900"
            title={t('Change photo')}
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
          </button>
          <input ref={input} type="file" accept={STUDENT_PHOTO_ACCEPT} className="sr-only" onChange={(e) => void onFile(e.target.files?.[0])} />
        </>
      )}
    </div>
  );
}

/** Shown under the name when the account itself has a photo (a student-record fallback is not removed here). */
export function RemoveAccountPhoto({
  show,
  userId,
  onChanged,
}: {
  show: boolean;
  userId?: string;
  onChanged: (next: UserAppearance) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!show) return null;
  return (
    <button
      type="button"
      className="mt-1 text-xs font-medium text-surface-500 hover:text-red-600 disabled:opacity-50"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        apiSetAppearance(userId, { clearPhoto: true })
          .then((next) => { onChanged(next); toast(t('Photo removed.'), 'success'); })
          .catch((e) => toast((e as Error).message, 'error'))
          .finally(() => setBusy(false));
      }}
    >
      {t('Remove photo')}
    </button>
  );
}

export function CoverControl({
  userId,
  hasCover,
  onChanged,
}: {
  userId?: string;
  hasCover: boolean;
  onChanged: (next: UserAppearance) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const cover = await prepareCover(file);
      onChanged(await apiSetAppearance(userId, { cover }));
      toast(t('Cover photo updated.'), 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  async function clear() {
    setBusy(true);
    try {
      onChanged(await apiSetAppearance(userId, { clearCover: true }));
      toast(t('Cover photo removed.'), 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex gap-1">
      <button
        type="button"
        className="inline-flex items-center gap-1.5 rounded-lg bg-black/40 px-2.5 py-1.5 text-xs font-semibold text-white backdrop-blur hover:bg-black/55 disabled:opacity-60"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        {busy ? <Loader2 size={13} className="animate-spin" /> : <ImagePlus size={13} />} {t('Change cover photo')}
      </button>
      {hasCover && (
        <button
          type="button"
          className="rounded-lg bg-black/40 px-2.5 py-1.5 text-xs font-semibold text-white backdrop-blur hover:bg-black/55"
          disabled={busy}
          onClick={() => void clear()}
        >
          {t('Remove cover photo')}
        </button>
      )}
      <input ref={input} type="file" accept={STUDENT_PHOTO_ACCEPT} className="sr-only" onChange={(e) => void onFile(e.target.files?.[0])} />
    </div>
  );
}
