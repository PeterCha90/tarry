/** Whether the dog's window is out on the desktop: opened, and neither closed since nor given up. */
import type { NativeApi } from '../native/bridge';
import { createStore } from '../data/store';

/** One for each app (`native` stands for it), as its window is. */
const stores = new WeakMap<NativeApi, ReturnType<typeof make>>();
const make = () => createStore(false);

export function petOut(native: NativeApi) {
  const known = stores.get(native) ?? make();
  stores.set(native, known);
  return known;
}
