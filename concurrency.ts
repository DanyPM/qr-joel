/** Caps how many costly operations run at once, without queueing the excess. */
export class ConcurrencyLimit {
  private active = 0;
  private readonly max: number;

  constructor(max: number) {
    this.max = max;
  }

  /** Reserve a slot. Every successful call must be paired with `release`. */
  tryAcquire(): boolean {
    if (this.active >= this.max) return false;
    this.active++;
    return true;
  }

  release(): void {
    this.active = Math.max(0, this.active - 1);
  }
}
