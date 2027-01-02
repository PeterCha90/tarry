import { useEffect, useRef } from 'react';
import { usePorts } from '@/data/provider';
import { useAttachmentFile } from '@/native/openAttachment';
import { fileToDataUrl } from '@/native/noteFiles';
import { createNoteImageResolver, type NoteImageResolver } from './noteImages';

/**
 * One resolver for the pictures of a note (see `createNoteImageResolver`), stable for the life of the component:
 * `locate` changes identity with the toast and language, and that must not cut a running lookup short. Pending
 * waits stop on unmount.
 */
export function useNoteImageResolver(): NoteImageResolver {
  const { storage } = usePorts();
  const locate = useAttachmentFile();
  const latest = useRef({ storage, locate });
  latest.current = { storage, locate };
  const ref = useRef<NoteImageResolver | null>(null);
  if (!ref.current) {
    ref.current = createNoteImageResolver({
      get store() {
        return latest.current.storage.state;
      },
      get locate() {
        return latest.current.locate;
      },
      toDataUrl: fileToDataUrl,
      requestRestore: (id) => latest.current.storage.requestRestore(id),
      held: (file) => latest.current.storage.heldCopyUri(file),
    });
  }
  const resolver = ref.current;
  useEffect(() => {
    resolver.enable();
    return () => resolver.dispose();
  }, [resolver]);
  return resolver;
}
