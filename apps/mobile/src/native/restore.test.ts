import { sealedSize } from '@tarry/relay/client';
import { createHeldIndex, findLocalCopy } from './restore';

const id = '0a1b2c3d-0000-4000-8000-000000000001';
const received = [
  { uri: 'file:///Tarry/0a1b2c3d-a.png', size: 10 },
  { uri: 'file:///Tarry/0a1b2c3d-b.png', size: 20 },
];

describe('this phone copy of a file', () => {
  it('matches the id prefix and the exact size', () => {
    expect(findLocalCopy({ transfer_id: id, size: 20 }, received)).toBe('file:///Tarry/0a1b2c3d-b.png');
    expect(findLocalCopy({ transfer_id: id, size: 30 }, received)).toBeNull();
    expect(findLocalCopy({ transfer_id: '9a1b2c3d-0000-4000-8000-000000000001', size: 20 }, received)).toBeNull();
  });

  it('takes the recorded size of a memo file, which is the sealed one', () => {
    expect(findLocalCopy({ transfer_id: id, size: sealedSize(20) }, received)).toBe('file:///Tarry/0a1b2c3d-b.png');
    expect(findLocalCopy({ transfer_id: id, size: sealedSize(20) + 1 }, received)).toBeNull();
  });

  it('takes any non-empty copy of a file that records no size', () => {
    const empty = { uri: 'file:///Tarry/0a1b2c3d-e.png', size: 0 };
    expect(findLocalCopy({ transfer_id: id, size: 0 }, [empty, ...received])).toBe('file:///Tarry/0a1b2c3d-a.png');
    expect(findLocalCopy({ transfer_id: id, size: 0 }, [empty])).toBeNull();
  });
});

describe('the ids copies are kept under', () => {
  function disk(text: string | null = null) {
    const file = { text, read: () => file.text, write: jest.fn((s: string) => void (file.text = s)) };
    return file;
  }

  it('outlives the app, and is written only when it changes', () => {
    const file = disk();
    const index = createHeldIndex(file);
    expect(index.get('f1')).toBeUndefined();
    index.set('f1', 't1');
    index.set('f1', 't1');
    expect(file.write).toHaveBeenCalledTimes(1);
    expect(createHeldIndex(file).get('f1')).toBe('t1');
  });

  it.each(['not json', 'null', '7'])('starts empty when the file holds %s', (text) => {
    const index = createHeldIndex(disk(text));
    expect(index.get('f1')).toBeUndefined();
    index.set('f1', 't1');
    expect(index.get('f1')).toBe('t1');
  });

  it('works in memory when the file cannot be used', () => {
    const broken = () => {
      throw new Error('no file system');
    };
    const index = createHeldIndex({ read: broken, write: broken });
    index.set('f1', 't1');
    expect(index.get('f1')).toBe('t1');
  });
});
