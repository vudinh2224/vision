export class CircuitBreaker {
  private failures = 0;
  constructor(private readonly threshold: number) {}
  recordFailure(_id: string, _reason: string): void { this.failures += 1; }
  recordSuccess(): void { this.failures = 0; }
  get open(): boolean { return this.failures >= this.threshold; }
  get consecutiveFailures(): number { return this.failures; }
}
