import { describe, expect, it } from 'vitest';
import { createMockClient } from './client';

const mk = (o = {}) => createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online', ...o });

describe('mock notepad port', () => {
  it('seeds a few notes, newest updated first', () => {
    const { notes } = mk().notepad.getSnapshot();
    expect(notes.length).toBeGreaterThanOrEqual(2);
    const times = notes.map((n) => Date.parse(n.updatedAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(notes[0]!.head).toContain('# ');
  });

  it('starts empty without the demo data', () => {
    expect(mk({ demo: false }).notepad.getSnapshot().notes).toEqual([]);
  });

  it('creates an empty note on top, updates it and moves it to the top', async () => {
    const c = mk();
    const a = await c.notepad.create();
    expect(a.content).toBe('');
    expect(c.notepad.getSnapshot().notes[0]!.id).toBe(a.id);
    const first = c.notepad.getSnapshot().notes[1]!.id;
    await c.notepad.update(first, 'hello');
    expect(c.notepad.getSnapshot().notes[0]).toMatchObject({ id: first, head: 'hello' });
  });

  it('keeps the same snapshot until something changes', async () => {
    const c = mk();
    expect(c.notepad.getSnapshot()).toBe(c.notepad.getSnapshot());
    const store = c.notepad.note(c.notepad.getSnapshot().notes[0]!.id);
    const before = store.getSnapshot();
    await c.notepad.create();
    // another note was added: this note's state object is the same one
    expect(store.getSnapshot()).toBe(before);
  });

  it('follows one note and reports it gone after a delete elsewhere', async () => {
    const c = mk();
    const id = c.notepad.getSnapshot().notes[0]!.id;
    const store = c.notepad.note(id);
    expect(store.getSnapshot().note?.id).toBe(id);
    c.mockControls!.editNotepadElsewhere(id, 'from phone');
    expect(store.getSnapshot().note?.content).toBe('from phone');
    c.mockControls!.deleteNotepadElsewhere(id);
    expect(store.getSnapshot().note).toBeNull();
    await expect(c.notepad.update(id, 'x')).rejects.toMatchObject({ code: 'note_not_found' });
  });

  it('removes a note', async () => {
    const c = mk();
    const id = c.notepad.getSnapshot().notes[0]!.id;
    await c.notepad.remove(id);
    expect(c.notepad.getSnapshot().notes.some((n) => n.id === id)).toBe(false);
  });
});
