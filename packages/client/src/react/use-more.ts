import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { OffsetUnit, ReminderTargetType } from '@tarry/shared';
import type { EventInput } from '../calendar.js';
import type { ReminderTarget } from '../reminders.js';
import type { AvatarUpload, DogPresetId } from '../profile.js';
import type { SendFileInput } from '../files.js';
import { qk } from './keys.js';
import { useTarryClient } from './provider.js';

// ---- calendar ---------------------------------------------------------------------------------------------------

/** Events overlapping `[from, to)`. Pass stable ISO strings (e.g. start/end of the visible month/week/day). */
export function useCalendarEvents(range: { from: string; to: string }) {
  const client = useTarryClient();
  return useQuery({ queryKey: qk.events(range.from, range.to), queryFn: () => client.calendar.list(range) });
}

export function useCalendarEvent(id: string | null | undefined) {
  const client = useTarryClient();
  return useQuery({
    queryKey: qk.event(id ?? ''),
    queryFn: () => client.calendar.get(id as string),
    enabled: !!id,
  });
}

export function useCalendarMutations() {
  const client = useTarryClient();
  const qc = useQueryClient();
  const done = () => Promise.all([qc.invalidateQueries({ queryKey: qk.calendar }), qc.invalidateQueries({ queryKey: qk.reminders })]);
  return {
    create: useMutation({ mutationFn: (input: EventInput) => client.calendar.create(input), onSuccess: done }),
    update: useMutation({
      mutationFn: (v: { id: string; patch: Partial<Omit<EventInput, 'reminders'>> }) => client.calendar.update(v.id, v.patch),
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (id: string) => client.calendar.delete(id), onSuccess: done }),
  };
}

/** CAL-1: is Google connected? Call before first calendar use. */
export function useGoogleStatus() {
  const client = useTarryClient();
  return useQuery({ queryKey: qk.google, queryFn: () => client.calendar.googleStatus() });
}

export function useStartGoogleOAuth() {
  const client = useTarryClient();
  return useMutation({ mutationFn: (redirectTo: string) => client.calendar.startGoogleOAuth(redirectTo) });
}

// ---- reminders --------------------------------------------------------------------------------------------------

export function useReminders(type: ReminderTargetType, targetId: string | null | undefined) {
  const client = useTarryClient();
  return useQuery({
    queryKey: qk.remindersFor(type, targetId ?? ''),
    queryFn: () => client.reminders.list(type, targetId as string),
    enabled: !!targetId,
  });
}

export function useReminderMutations() {
  const client = useTarryClient();
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: qk.reminders });
  return {
    add: useMutation({
      mutationFn: (v: { target: ReminderTarget; offsetMin: number }) => client.reminders.add(v.target, v.offsetMin),
      onSuccess: done,
    }),
    addCustom: useMutation({
      mutationFn: (v: { target: ReminderTarget; value: number; unit: OffsetUnit }) =>
        client.reminders.addCustom(v.target, v.value, v.unit),
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (id: string) => client.reminders.remove(id), onSuccess: done }),
    clear: useMutation({
      mutationFn: (v: { type: ReminderTargetType; targetId: string }) => client.reminders.clear(v.type, v.targetId),
      onSuccess: done,
    }),
  };
}

export function useReminderDefaults() {
  const client = useTarryClient();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: qk.reminderDefaults, queryFn: () => client.reminders.getDefaults() });
  const save = useMutation({
    mutationFn: (offsets: readonly number[]) => client.reminders.setDefaults(offsets),
    onSuccess: (row) => qc.setQueryData(qk.reminderDefaults, row),
  });
  return { ...query, save };
}

// ---- agent profile ----------------------------------------------------------------------------------------------

export function useAgentProfile() {
  const client = useTarryClient();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: qk.profile, queryFn: () => client.profile.get() });
  const saved = (row: unknown) => qc.setQueryData(qk.profile, row);
  return {
    ...query,
    setName: useMutation({ mutationFn: (name: string) => client.profile.setName(name), onSuccess: saved }),
    setPreset: useMutation({ mutationFn: (id: DogPresetId) => client.profile.setPreset(id), onSuccess: saved }),
    uploadAvatar: useMutation({ mutationFn: (f: AvatarUpload) => client.profile.uploadAvatar(f), onSuccess: saved }),
  };
}

// ---- memory (MEM-6 / MEM-7) -------------------------------------------------------------------------------------

/** Memory pages through a `memory_list` / `memory_search` job; empty query lists. Throws `core_offline` when the Core is offline. */
export function useMemoryPages(search: string, opts?: { enabled?: boolean }) {
  const client = useTarryClient();
  const q = search.trim();
  return useQuery({
    queryKey: [...qk.memory, q],
    queryFn: async () => (q ? client.memory.search(q) : (await client.memory.list()).pages),
    enabled: opts?.enabled ?? true,
    retry: false,
    staleTime: 30_000,
  });
}

export function useForgetMemory() {
  const client = useTarryClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (pagePath: string) => client.memory.delete(pagePath),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.memory }),
  });
}

// ---- subscription / files ---------------------------------------------------------------------------------------

export function useSubscription() {
  const client = useTarryClient();
  return useQuery({ queryKey: qk.subscription, queryFn: () => client.subscription.getStatus() });
}

export function useSendFile() {
  const client = useTarryClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SendFileInput) => client.files.send(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.files }),
  });
}

export function useFileTransfer(id: string | null | undefined) {
  const client = useTarryClient();
  return useQuery({
    queryKey: qk.transfer(id ?? ''),
    queryFn: () => client.files.getTransfer(id as string),
    enabled: !!id,
  });
}
