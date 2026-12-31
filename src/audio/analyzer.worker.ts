// Фоновый анализ аудио Web Worker, чтобы приложение не зависало при загрузке трека (энергия, онсеты, BPM)
// Онсеты - резкие скачки энергии / баса / верха. Их мало в проигрышах, на вокале или тянущихся аккордах
import type { AnalysisProgress, NoteEvent, TrackAnalysis } from "../game/chart";


// обертка над scope воркера, чтобы не подключать отдельный webworker
const scope = self as unknown as {
  postMessage(msg: unknown): void;
  addEventListener(type: 'message', cb: (e: MessageEvent) => void): void;
};


interface WorkerInput {
  samples: Float32Array; // моно-микс
  sampleRate: number;
}


function analyze({ samples, sampleRate }: WorkerInput): TrackAnalysis {
  const hop = 512;
  const frameCount = Math.floor(samples.length / hop);
  const dt = hop / sampleRate;


  // one-pole фильтры (бас <160Hz и верх >2500Hz)
  const alphaBass = 1 - Math.exp((-2 * Math.PI * 160) / sampleRate);
  const alphaHigh = 1 - Math.exp((-2 * Math.PI * 2500) / sampleRate);

  let lpBass = 0;
  let lpHigh = 0;

  const eFull = new Float32Array(frameCount);
  const eBass = new Float32Array(frameCount);
  const eHigh = new Float32Array(frameCount);

  let maxE = 0;

  for (let f = 0; f < frameCount; f++) {
    let sumFull = 0;
    let sumBass = 0;
    let sumHigh = 0;
    const start = f * hop;

    for (let i = 0; i < hop; i++) {
      const x = samples[start + i];
      lpBass += alphaBass * (x - lpBass);
      lpHigh += alphaHigh * (x - lpHigh);

      const hp = x - lpHigh; // высокие частоты

      sumFull += x * x;
      sumBass += lpBass * lpBass;
      sumHigh += hp * hp;
    }

    const rFull = Math.sqrt(sumFull / hop);
    eFull[f] = rFull;
    eBass[f] = Math.sqrt(sumBass / hop);
    eHigh[f] = Math.sqrt(sumHigh / hop);
    if(rFull > maxE) maxE = rFull;

    if(f % 2000 === 0) {
      const msg: AnalysisProgress = {
        stage: 'Анализ энергии',
        progress: (f / frameCount) * 0.7,
      };
      scope.postMessage({ type: 'progress', payload: msg });
    }
  }


  // нормализ огибающей для визуализации
  const norm = maxE > 1e-5 ? 1 / maxE : 1;
  const energy: number[] = [];

  for (let f = 0; f < frameCount; f += 4) {
    energy.push(Math.min(1, eFull[f] * norm));
  }


  // вычисление новизны (onset strength) - положительный прирост энергии
  const novelty = new Float32Array(frameCount);
  for (let f = 1; f < frameCount; f++) {
    const dFull = Math.max(0, eFull[f] - eFull[f - 1]) * norm;
    const dBass = Math.max(0, eBass[f] - eBass[f - 1]) * norm;
    const dHigh = Math.max(0, eHigh[f] - eHigh[f - 1]) * norm;

    novelty[f] = dFull * 0.6 + dBass * 0.9 + dHigh * 0.5;
  }


  // сглаживание новизны
  const smooth = new Float32Array(frameCount);
  for (let f = 1; f < frameCount - 1; f++) {
    smooth[f] = (novelty[f - 1] + novelty[f] * 2 + novelty[f + 1]) / 4;
  }


  // адаптивный порог и поиск локальных пиков
  const win = Math.max(8, Math.round(0.45 / dt)); // приблизительно 0.45с окно
  const minGapFrames = Math.max(1, Math.round(0.12 / dt)); // минимальный интервал 120мс

  const notes: NoteEvent[] = [];
  let lastPeak = -minGapFrames;

  for (let f = win; f < frameCount - win; f++) {
    let localSum = 0;
    for (let k = f - win; k <= f + win; k += 4) localSum += smooth[k];

    const avg = localSum / ((win * 2) / 4 + 1);
    const threshold = avg * 1.35 + 0.02;

    const val = smooth[f];
    if(
      val > threshold &&
      val >= smooth[f - 1] &&
      val >= smooth[f + 1] &&
      f - lastPeak >= minGapFrames
    ) {
      // определяем доминирующую полосу
      const b = eBass[f] * norm;
      const h = eHigh[f] * norm;
      const fl = eFull[f] * norm;
      
      let band: NoteEvent['band'] = 'mid';
      if(b > fl * 0.55) band = 'bass';
      else if (h > fl * 0.45) band = 'high';

      const strength = Math.min(1, val / (avg * 2.2 + 0.05));
      const lane = band === 'bass' ? 0 : band === 'mid' ? 1 : 2;

      notes.push({
        timeMs: Math.round(f * dt * 1000),
        lane, strength, band
      });
      lastPeak = f;
    }
  }

  scope.postMessage({
    type: 'progress',
    payload: { stage: 'Оценка BPM', progress: 0.9 } satisfies AnalysisProgress,
  });


  // автокорреляция новизны для поиска BPM (70 - 180)
  let bestLag = 0;
  let bestCorr = -1;
  const minLag = Math.floor(60 / 180 / dt);
  const maxLag = Math.ceil(60 / 70 / dt);

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    for (let i = 0; i < frameCount - lag; i += 2) {
      corr += smooth[i] * smooth[i + lag];
    }

    if(corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  let bpm = bestLag > 0 ? 60 / (bestLag * dt) : 120;
  // приводим в диапазон 85 - 170, чтобы не было половинного или двойного темпа
  while (bpm < 85) bpm *= 2;
  while (bpm > 170) bpm /= 2;

  const durationMs = Math.round((samples.length / sampleRate) * 1000);

  return {
    durationMs,
    bpm: Math.round(bpm * 10) / 10,
    notes, energy,
  };
}


scope.addEventListener('message', (e: MessageEvent<WorkerInput>) => {
  const result = analyze(e.data);
  scope.postMessage({ type: 'done', payload: result });
});