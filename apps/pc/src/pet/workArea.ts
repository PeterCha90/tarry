/** The part of the main monitor without the menu bar and the Dock or taskbar, in logical px. */
export interface WorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The work area as `pet_open` and `pet_area` give it. */
export interface PetArea extends WorkArea {
  /** Other windows can be stood on. */
  perches: boolean;
}
