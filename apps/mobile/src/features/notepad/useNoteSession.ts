import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useNotepad } from '@/data/hooks';
import type { NotepadNote } from '@/data/ports';

/** How long after the last edit the note is saved. */
export const AUTOSAVE_MS = 700;

export type SaveStatus = { kind: 'saved' } | { kind: 'saving' } | { kind: 'failed'; message: string | null };

/** An empty note, or one with only blanks, is not worth keeping. */
export const isBlank = (content: string) => content.trim().length === 0;

interface Options {
  /** The note as it was when it was opened. */
  note: NotepadNote;
  /** The note was deleted on another device. The session has stopped; the parent should leave the editor. */
  onGone: () => void;
}

/**
 * Everything about keeping one open note in step with the server: the debounced autosave, the flushes (leaving,
 * going to the background, unmounting), the empty-note cleanup and the changes that arrive from other devices.
 * Mount it once per note (the parent keys the screen by note id).
 *
 * Saves never overlap: one runs at a time and loops until the stored text equals the latest text, so an edit made
 * while a save is in flight is simply the follow-up.
 */
export function useNoteSession({ note, onGone }: Options) {
  const { notes, loading, get, update, remove } = useNotepad();
  const id = note.id;

  const latest = useRef(note.content); // what the editor shows
  const saved = useRef(note.content); // what the server is known to hold
  const sending = useRef<string | null>(null); // the text of the save in flight
  const stamp = useRef(note.updatedAt); // the `updatedAt` of the version we know
  const inflight = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gone = useRef(false); // deleted elsewhere: no more saving at all
  const done = useRef(false); // left the note: no more editing, but a save already started still finishes
  const pulling = useRef(false);
  const repull = useRef(false);
  const onGoneRef = useRef(onGone);
  onGoneRef.current = onGone;

  const [status, setStatus] = useState<SaveStatus>({ kind: 'saved' });
  /** Text from another device for the editor to show; changes only when there is something new. */
  const [remote, setRemote] = useState<string | undefined>(undefined);

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const markGone = useCallback(() => {
    if (gone.current) return;
    gone.current = true;
    clearTimer();
    onGoneRef.current();
  }, []);

  const run = useCallback(async () => {
    try {
      while (!gone.current && latest.current !== saved.current) {
        const text = latest.current;
        sending.current = text;
        setStatus({ kind: 'saving' });
        const res = await update(id, text);
        sending.current = null;
        if (!res.ok) {
          if (res.reason === 'gone') markGone();
          else setStatus({ kind: 'failed', message: res.reason === 'tooLong' ? res.error : null });
          return;
        }
        saved.current = text;
        stamp.current = res.value.updatedAt;
      }
      if (!gone.current) setStatus({ kind: 'saved' });
    } finally {
      inflight.current = null;
    }
  }, [id, update, markGone]);

  /** Saves what is unsaved now and resolves when the stored text has caught up (or the save failed). */
  const flush = useCallback(async (): Promise<void> => {
    clearTimer();
    if (gone.current) return;
    if (!inflight.current) {
      if (latest.current === saved.current) return;
      inflight.current = run();
    }
    await inflight.current;
  }, [run]);

  /** The editor reports new text. */
  const change = useCallback(
    (content: string) => {
      if (done.current || gone.current) return;
      latest.current = content;
      clearTimer();
      if (content === saved.current && !inflight.current) {
        setStatus({ kind: 'saved' });
        return;
      }
      setStatus({ kind: 'saving' });
      timer.current = setTimeout(() => void flush(), AUTOSAVE_MS);
    },
    [flush],
  );

  /** Tap on the failed state. */
  const retry = useCallback(() => {
    setStatus({ kind: 'saving' });
    void flush();
  }, [flush]);

  /**
   * Leaving the note: saves it, or deletes it when it is empty. Resolves true when the editor can close; false when
   * the save failed (the text stays on screen with the failed state rather than being dropped).
   */
  const leave = useCallback(async (): Promise<boolean> => {
    clearTimer();
    if (gone.current) return true;
    if (isBlank(latest.current)) {
      done.current = true;
      await inflight.current;
      // a failed delete only leaves an empty note behind, which is not worth holding the user on the screen
      await remove(id);
      return true;
    }
    await flush();
    if (latest.current !== saved.current) return false;
    done.current = true;
    return true;
  }, [flush, id, remove]);

  /** Delete the open note (the trash button). Resolves false when the delete failed; the note then stays open. */
  const discard = useCallback(async (): Promise<boolean> => {
    clearTimer();
    done.current = true; // no edit or save may bring it back while the delete runs
    await inflight.current;
    const res = await remove(id);
    if (res.ok) gone.current = true;
    else done.current = false;
    return res.ok;
  }, [id, remove]);

  // the app goes to the background: it can be suspended any moment, so save now
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') void flush();
    });
    return () => sub.remove();
  }, [flush]);

  // closing without `leave` (another tab, another conversation): the same ending, without waiting for it. Through
  // a ref, so a changed callback identity can never run this cleanup early.
  const endRef = useRef(() => {});
  endRef.current = () => {
    if (done.current || gone.current) return;
    done.current = true;
    clearTimer();
    if (isBlank(latest.current)) void Promise.resolve(inflight.current).then(() => remove(id));
    else void flush();
  };
  useEffect(() => () => endRef.current(), []);

  // ---- changes from other devices ---------------------------------------------------------------------------------
  // The list changes when any device saves (realtime refetch) and carries `updatedAt`. A version we did not write
  // is fetched; a missing row is confirmed with `get` before the note is called deleted (the list can lag a create).
  const pull = useCallback(async () => {
    if (pulling.current) {
      repull.current = true;
      return;
    }
    pulling.current = true;
    try {
      do {
        repull.current = false;
        const res = await get(id);
        if (!res.ok || gone.current || done.current) continue;
        const stored = res.value;
        if (stored === null) {
          markGone();
          return;
        }
        if (stored.updatedAt === stamp.current) continue;
        stamp.current = stored.updatedAt;
        // our own text coming back (a save finished while we were asking)
        if (stored.content === latest.current || stored.content === saved.current || stored.content === sending.current) continue;
        // unsaved edits here win: the next save replaces the other device's text (last write wins)
        if (latest.current !== saved.current || inflight.current) continue;
        saved.current = stored.content;
        latest.current = stored.content;
        setRemote(stored.content);
      } while (repull.current);
    } finally {
      pulling.current = false;
    }
  }, [get, id, markGone]);

  useEffect(() => {
    // our own save in flight explains a newer `updatedAt`; its result sets the stamp
    if (loading || gone.current || done.current || inflight.current) return;
    const head = notes.find((n) => n.id === id);
    if (!head || head.updatedAt !== stamp.current) void pull();
  }, [notes, loading, id, pull]);

  /** The note's text right now, including edits not saved yet. */
  const text = useCallback(() => latest.current, []);

  return { status, remote, change, retry, flush, leave, discard, text };
}
