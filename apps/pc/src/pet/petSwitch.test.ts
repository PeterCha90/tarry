/** The switch "show the puppy on the desktop": one value for every screen, kept on this PC. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PET_DEFAULT_ON, PET_SWITCH_KEY, petSwitch, setPetDefault } from './petSwitch';

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  setPetDefault(false);
});

describe('the desktop switch', () => {
  it('starts on for a Mac and off for Windows', () => {
    expect(PET_DEFAULT_ON).toEqual({ macos: true, windows: false });
    expect(PET_SWITCH_KEY).toBe('tarry.pet.desktop');
    expect(petSwitch.getSnapshot()).toBe(false);
  });

  it('follows the default only while nothing was ever stored', () => {
    const heard = vi.fn();
    const off = petSwitch.subscribe(heard);
    setPetDefault(true);
    expect(petSwitch.getSnapshot()).toBe(true);
    petSwitch.set(false);
    expect(localStorage.getItem(PET_SWITCH_KEY)).toBe('0');
    expect(petSwitch.getSnapshot()).toBe(false);
    petSwitch.set(true);
    setPetDefault(false);
    expect(localStorage.getItem(PET_SWITCH_KEY)).toBe('1');
    expect(petSwitch.getSnapshot()).toBe(true);
    expect(heard).toHaveBeenCalled();
    off();
  });

  it('takes a value it cannot read for none', () => {
    localStorage.setItem(PET_SWITCH_KEY, 'yes');
    expect(petSwitch.getSnapshot()).toBe(false);
    setPetDefault(true);
    expect(petSwitch.getSnapshot()).toBe(true);
  });

  it('holds for this run what could not be stored', () => {
    setPetDefault(true);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    petSwitch.set(false);
    expect(petSwitch.getSnapshot()).toBe(false);
    vi.restoreAllMocks();
    petSwitch.set(true);
    expect(petSwitch.getSnapshot()).toBe(true);
  });
});
