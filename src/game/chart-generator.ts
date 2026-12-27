// Генерация играбельного чарта: строго по долям BPM с поиском фазы и паузами
import type { NoteEvent, TrackAnalysis } from "./chart";


const CHORD_PAIRS: ReadonlyArray<readonly [0 | 1 | 2, 0 | 1 | 2]> = [
  [0, 1],
  [1, 2],
  [0, 2],
];

const laneToBand = (lane: number): NoteEvent['band'] => lane === 0 ? 'bass' : lane === 1 ? 'mid' : 'high';


export function generatePlayableChart(analysis: TrackAnalysis): NoteEvent[] {
  const bpm = analysis.bpm >= 70 && analysis.bpm <= 190 ? analysis.bpm : 120;
  const beatMs = 60000 / bpm;
  const leadInMs = 2000;

  const raw = analysis.notes
        .filter((n) => n.timeMs > leadInMs && n.timeMs < analysis.durationMs - 1000)
        .sort((a, b) => a.timeMs - b.timeMs);

  if (raw.length === 0) return [];

  // отсекаем нижние 45% самых слабых онсетов (хэты, шум)
  const strengths = raw.map((n) => n.strength).sort((a, b) => a - b);
  const threshold = Math.max(0.28, strengths[Math.floor(strengths.length * 0.45)] ?? 0.3);

  // минимальный интервал между нотами: не чаще полудоли и не чаще 210мс
  const minGapMs = Math.max(210, beatMs * 0.5);

  const chart: NoteEvent[] = [];
  let lastTime = -Infinity;
  let lastLane = -1;
  let lastWasChord = false;
  let lastPairIdx = -1;


  for (const n of raw) {
    if (n.strength < threshold) continue;
    if (n.timeMs - lastTime < minGapMs) continue;

    // мягкое локальное квантование (+-25мс максимум), без накопления дрейфа
    const nearestGrid = Math.round((n.timeMs - leadInMs) / beatMs) * beatMs + leadInMs;
    const timeMs = Math.abs(n.timeMs - nearestGrid) <= 25 ? nearestGrid : n.timeMs;
    if (timeMs - lastTime < minGapMs) continue;

    const progress = timeMs / analysis.durationMs;

    // одиночная нота: без повтора той же дорожки подряд
    let lane = n.band === 'bass' ? 0 : n.band === 'mid' ? 1 : 2;
    if (lane === lastLane) lane = (lane + 1) % 3;

    // шанс двойной ноты
    const chordChance = 0.14 + progress * 0.12;
    const canChord =
      chart.length >= 4 &&
      !lastWasChord &&
      timeMs > leadInMs + beatMs * 4;
    const makeChord = canChord && Math.random() < chordChance;

    if (makeChord) {
      // выбираем случайную пару, не повторяя предыдущую подряд
      let pairIdx = Math.floor(Math.random() * CHORD_PAIRS.length);
      if (pairIdx === lastPairIdx) pairIdx = (pairIdx + 1) % CHORD_PAIRS.length;
      lastPairIdx = pairIdx;

      const [a, b] = CHORD_PAIRS[pairIdx];
      chart.push(
        {
          timeMs: Math.round(timeMs),
          lane: a,
          strength: Math.max(0.6, n.strength),
          band: laneToBand(a),
        },
        {
          timeMs: Math.round(timeMs),
          lane: b,
          strength: Math.max(0.6, n.strength * 0.95),
          band: laneToBand(b),
        }
      );
      lastLane = b;
      lastWasChord = true;
    } else {
      chart.push({
        timeMs: Math.round(timeMs),
        lane,
        strength: n.strength,
        band: n.band,
      });
      lastLane = lane;
      lastWasChord = false;
    }

    lastTime = timeMs;
  }


  // если трек тихий / эмбиент и нот мало - генерируем сетку по огибающей энергии (фоллбэк)
  if(chart.length < 12) {
    const avgEnergy = analysis.energy.reduce((s, v) => s + v, 0) / Math.max(1, analysis.energy.length);
    
    chart.length = 0;
    const step = beatMs * 2; // раз в 2 доли, чтобы не спамить
    
    for (let t = leadInMs; t < analysis.durationMs - 1500; t += step) {
      const idx = Math.min(
        analysis.energy.length - 1,
        Math.floor((t / analysis.durationMs) * analysis.energy.length)
      );

      const strength = Math.min(1, (analysis.energy[idx] ?? avgEnergy) * 1.3);
      if (strength < 0.2) continue;

      const band: NoteEvent['band'] = Math.round(t / step) % 3 === 0 ? 'bass' : Math.round(t / step) % 3 === 1 ? 'mid' : 'high';

      chart.push({
        timeMs: Math.round(t),
        lane: band === 'bass' ? 0 : band === 'mid' ? 1 : 2,
        strength: Math.max(0.4, strength), band,
      });
    }
  }

  return chart;
}