import { screen } from '@testing-library/react-native';
import { COMPONENT_NAMES, MOBILE_UNSUPPORTED, validateMessages, TARRY_CATALOG_ID, type ComponentName } from '@tarry/a2ui';
import { registry } from './registry.js';
import './components/register.js';
import { renderSurface, memoryProvider, todo, event, bookmark, fileTransfer, UUID } from './test-utils/harness.js';
import { samples } from './test-utils/samples.js';

const helpers = [
  { id: 'a', component: 'Text', text: 'child' },
  { id: 'btn', component: 'Button', label: 'go', action: { event: { name: 'agent.send' } } },
  { id: 'tile', component: 'StatTile', label: 'tile', value: 3 },
];

const DATA = { items: ['x', 'y'], t: 'Heading', v: 'val', f: { a: 'x' }, slot: null };

describe('registry', () => {
  it('has an implementation for every catalog component', () => {
    for (const name of COMPONENT_NAMES) {
      expect(registry[name]).toBeDefined();
    }
    expect(COMPONENT_NAMES.length).toBe(93);
  });

  it('samples are valid catalog JSON', () => {
    for (const name of COMPONENT_NAMES) {
      const res = validateMessages([
        { version: 'v0.9.1', createSurface: { surfaceId: 's', catalogId: TARRY_CATALOG_ID } },
        {
          version: 'v0.9.1',
          updateComponents: { surfaceId: 's', components: [...helpers, { id: 'root', component: name, ...samples[name] }] },
        },
      ]);
      expect(res.ok).toBe(true);
    }
  });

  const provider = memoryProvider({
    todos: [todo(1, { due_at: '2026-12-05T18:00:00+09:00' })],
    events: [event(1), event(2)],
    bookmarks: [bookmark(1)],
    files: [fileTransfer()],
  });

  it.each(COMPONENT_NAMES.map((n) => [n]))('renders %s without crashing', async (name: ComponentName) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const props = { ...samples[name] } as Record<string, unknown>;
    // point Tarry cards at entities the in-memory provider knows
    if (name === 'TodoCard') props.todoId = UUID(1);
    if (name === 'EventCard') props.eventId = UUID(101);
    if (name === 'BookmarkCard') props.bookmarkId = UUID(201);
    if (name === 'FileCard') props.transferId = UUID(400);
    if (name === 'ConflictNotice') props.eventIds = [UUID(101), UUID(102)];
    await renderSurface([...helpers, { id: 'root', component: name, ...props }], { data: DATA, provider });
    expect(screen.toJSON()).not.toBeNull();
    // nothing fell back to the "cannot render" text
    expect(screen.queryByText(/표시할 수 없어요/)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    err.mockRestore();
  });

  it('mobile-unsupported components show text instead (GUI-11)', async () => {
    expect([...MOBILE_UNSUPPORTED].sort()).toEqual(['Kbd', 'VegaChart']);
    await renderSurface([{ id: 'root', component: 'VegaChart', ...samples.VegaChart, summary: '매출은 꾸준히 늘었어요' }]);
    expect(screen.getByText('매출은 꾸준히 늘었어요')).toBeOnTheScreen();
    expect(screen.getByText(/PC에서 볼 수 있어요/)).toBeOnTheScreen();
  });
});
