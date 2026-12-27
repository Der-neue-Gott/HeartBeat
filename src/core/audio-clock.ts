// Точное время трека и долей
export class AudioClock {
  private ctx: AudioContext;
  private source: AudioBufferSourceNode | null = null;

  private startCtxTime = 0;
  private durationMs = 0;


  constructor(ctx: AudioContext) {
    this.ctx = ctx;
  }


  start(buffer: AudioBuffer) {
    this.stop();
    this.source = this.ctx.createBufferSource();
    this.source.buffer = buffer;
    this.source.connect(this.ctx.destination);
    this.startCtxTime = this.ctx.currentTime + 0.05;
    this.durationMs = buffer.duration * 1000;
    this.source.start(this.startCtxTime);
  }

  stop() {
    if(this.source) {
      try {
        this.source.stop();
      } catch {}

      this.source.disconnect();
      this.source = null;
    }
  }


  // время (мс) от начала трека (может быть отрицательным и 50мс запаса из startCtxTime выше)
  getTimeMs(): number {
    return (this.ctx.currentTime - this.startCtxTime) * 1000;
  }

  getDurationMs(): number {
    return this.durationMs;
  }


  // дробная доля  для пульсаций: целая часть - номер бита, дробная - фаза от 0 до 1
  getBeat(bpm: number): number {
    const beatMs = 60000 / bpm;
    return Math.max(0, this.getTimeMs()) / beatMs;
  }
}