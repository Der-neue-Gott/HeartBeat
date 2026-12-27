// Случайные усложнения
export interface ModifierState {
  flip: boolean;
  flipWarn: number; // 0 - 1 предупреждение перед поворотом (сабвуфер / размытие)
  reverse: boolean;
  wobble: boolean;
  glitchBoost: number; // 0 - 1 дополнительный глич
  bassPump: number; // 0 - 1 мембрана сабвуфера
  radialBlur: number; // 0 - 1 радиальный расфокус
  prism: number; // 0 - 1 хроматическая (цветовая) вспышка
}

export interface ModifierInstance {
  id: string;
  label: string;
  startBeat: number;
  warnEndBeat?: number;
  endBeat: number;
}


export class ModifierScheduler {
  private active: ModifierInstance[] = [];
  private lastTriggeredBeat = -10;

  state: ModifierState = {
    flip: false,
    flipWarn: 0,
    reverse: false,
    wobble: false,
    glitchBoost: 0,
    bassPump: 0,
    radialBlur: 0,
    prism: 0,
  };


  reset() {
    this.active = [];
    this.lastTriggeredBeat = -10;

    this.state = {
      flip: false,
      flipWarn: 0,
      reverse: false,
      wobble: false,
      glitchBoost: 0,
      bassPump: 0,
      radialBlur: 0,
      prism: 0,
    };
  }

  update(beat: number, progress: number) {
    // убираем истёкшие без создания нового массива
    for (let i = this.active.length - 1; i >= 0; i--) {
      if (beat >= this.active[i].endBeat) this.active.splice(i, 1);
    }

    // шанс запуска растет с прогрессом трека
    const chance = 0.08 + progress * 0.22;
    const currentBeatInt = Math.floor(beat);
    const isBeatBoundary = Math.abs(beat - currentBeatInt) < 0.06;

    if(
      isBeatBoundary &&
      currentBeatInt - this.lastTriggeredBeat >= 6 &&
      beat > 8 &&
      this.active.length === 0 &&
      Math.random() < chance
    ) {
      this.lastTriggeredBeat = currentBeatInt;
      this.triggerRandom(currentBeatInt);
    }


    // сбор состояния
    const s = this.state;

    // переворот с фазой предупреждения
    const flipInst = this.active.find((m) => m.id === 'flip');
    let flipActive = false;
    let flipWarn = 0;

    if (flipInst) {
      const warnEnd = flipInst.warnEndBeat ?? flipInst.startBeat;
      if (beat < warnEnd) {
        const t = Math.max(0, Math.min(1, (beat - flipInst.startBeat) / Math.max(0.01, warnEnd - flipInst.startBeat)));
        flipWarn = (0.35 + 0.65 * t) * (0.7 + 0.3 * Math.abs(Math.sin(beat * Math.PI * 4)));
      } else flipActive = true;
    }


    s.flip = flipActive;
    s.flipWarn = flipWarn;
    s.reverse = this.active.some((m) => m.id === 'reverse');
    s.wobble = this.active.some((m) => m.id === 'wobble');
    s.glitchBoost = this.active.some((m) => m.id === 'glitch') ? 0.8 : 0;

    const bp = this.active.some((m) => m.id === 'bassPump');
    s.bassPump = bp ? 0.75 + 0.25 * Math.abs(Math.sin(beat * Math.PI * 2)) : 0;

    s.radialBlur = this.active.some((m) => m.id === 'radialBlur') ? 0.9 : 0;

    const pr = this.active.some((m) => m.id === 'prism');
    s.prism = pr ? 0.8 + 0.2 * Math.abs(Math.sin(beat * Math.PI * 6)) : 0;
  }


  private triggerRandom(startBeat: number) {
    const pool: Array<{
      id: string;
      label: string;
      warn?: number;
      minDur: number;
      maxDur: number;
    }> = [
      { id: 'flip', label: 'ПЕРЕВОРОТ', warn: 1.5, minDur: 4, maxDur: 8 },
      { id: 'reverse', label: 'РЕВЕРС ПОЛЁТА', minDur: 3, maxDur: 5 },
      { id: 'wobble', label: 'ВОЛНА СКОРОСТИ', minDur: 3, maxDur: 5 },
      { id: 'bassPump', label: 'САБВУФЕР', minDur: 2, maxDur: 3 },
      { id: 'radialBlur', label: 'РАСФОКУС', minDur: 2, maxDur: 3 },
      { id: 'prism', label: 'ПРИЗМА', minDur: 2, maxDur: 3 },
      { id: 'glitch', label: 'ГЛИТЧ', minDur: 2, maxDur: 3 },
    ];

    const pick = pool[Math.floor(Math.random() * pool.length)];
    const dur = pick.minDur + Math.random() * (pick.maxDur - pick.minDur);
    const warn = pick.warn ?? 0;

    this.active.push({
      id: pick.id, label: pick.label,
      startBeat, warnEndBeat: warn ? startBeat + warn : undefined,
      endBeat: startBeat + warn + dur,
    });
  }
}