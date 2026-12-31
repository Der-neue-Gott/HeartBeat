// Точное время трека и долей
export class AudioClock {
  private ctx: AudioContext;
  private source: AudioBufferSourceNode | null = null;

  private startCtxTime = 0;
  private durationMs = 0;

  private lastAudioMs = 0;
  private smoothOffset = 0;
  private initialized = false;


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
    this.lastAudioMs = 0;
    this.smoothOffset = 0;
    this.initialized = false;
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


  // время (мс) от начала трека
  getTimeMs(): number {
    const audioMs = (this.ctx.currentTime - this.startCtxTime) * 1000;
    const perfNow = performance.now();

    if (!this.initialized) {
      this.lastAudioMs = audioMs;
      this.smoothOffset = audioMs - perfNow;
      this.initialized = true;
      return audioMs;
    }

    // аудио-часы тикнули, без резких скачков подтягиваем смещение
    if (audioMs !== this.lastAudioMs) {
      const expectedOffset = audioMs - perfNow;
      const drift = expectedOffset - this.smoothOffset;
      this.smoothOffset += drift * 0.2;
      this.lastAudioMs = audioMs;
    }

    // между тиками аудио-часов двигаемся плавно по performance.now()
    return perfNow + this.smoothOffset;
  }

  getDurationMs(): number {
    return this.durationMs;
  }


  // дробная доля для пульсаций: целая часть - номер бита, дробная - фаза от 0 до 1
  getBeat(bpm: number): number {
    const beatMs = 60000 / bpm;
    return Math.max(0, this.getTimeMs()) / beatMs;
  }
}