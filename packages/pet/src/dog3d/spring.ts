/** A value that follows a target with a spring. `damping` 1 arrives without swinging past it. */
export class Spring {
  velocity = 0;
  constructor(
    public value: number,
    readonly frequency: number,
    readonly damping = 1,
  ) {}

  update(dt: number, target: number): number {
    const w = 2 * Math.PI * this.frequency;
    // Small steps keep a stiff spring from blowing up on a late frame.
    const steps = Math.max(1, Math.ceil(dt * 120));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.velocity += (w * w * (target - this.value) - 2 * this.damping * w * this.velocity) * h;
      this.value += this.velocity * h;
    }
    return this.value;
  }
}
