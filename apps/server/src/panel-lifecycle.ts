// Only administration panels participate; viewers never keep the application alive.
export class PanelLifecycle {
  private panels = 0;
  private timer: NodeJS.Timeout | null = null;
  private disposed = false;

  constructor(
    private readonly onLastPanelClosed: () => void,
    readonly graceMs = 12000,
  ) {}

  connect() {
    if (this.disposed) return () => {};
    this.panels++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    let connected = true;
    return () => {
      if (!connected || this.disposed) return;
      connected = false;
      if (--this.panels !== 0) return;
      this.timer = setTimeout(() => {
        this.timer = null;
        if (!this.disposed && this.panels === 0) this.onLastPanelClosed();
      }, this.graceMs);
      this.timer.unref();
    };
  }

  dispose() {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
