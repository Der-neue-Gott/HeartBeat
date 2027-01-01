// Геймплей, ввод, HUD и модификаторы
import { AudioClock } from '../core/audio-clock';
import { ModifierScheduler } from '../core/modifiers';
import { generatePlayableChart } from '../game/chart-generator';
import { GameRenderer, type RenderNote } from '../render/game-renderer';
import type { LoadedTrack } from '../audio/audio-engine';


const APPROACH_MS = 1500;


export function createGameScreen(
  track: LoadedTrack,
  onExit: () => void
): HTMLElement {
  const root = document.createElement('div');
  root.className = 'game-root';

  root.innerHTML = `
    <div class="game-canvas-mount"></div>
    <div class="game-hud">
      <div class="hud-item">SCORE <b id="hud-score">0</b></div>
      <div class="hud-item">COMBO <b id="hud-combo">0</b></div>
      <div class="hud-item">BPM <b>${track.analysis.bpm}</b></div>
    </div>
    <div class="low-quality-badge" id="low-quality-badge">
      Активен режим низких настроек
    </div>
    <div class="hit-feedback" id="hit-feedback"></div>
    <div class="game-hint">ЛЕВО (A) / ЦЕНТР (S) / ПРАВО (D)</div>
    <button class="neon-btn game-exit" id="game-exit">ВЫХОД</button>
  `;

  const mount = root.querySelector<HTMLDivElement>('.game-canvas-mount')!;
  const scoreEl = root.querySelector<HTMLDivElement>('#hud-score')!;
  const comboEl = root.querySelector<HTMLDivElement>('#hud-combo')!;
  const feedbackEl = root.querySelector<HTMLDivElement>('#hit-feedback')!;
  const lowBadgeEl = root.querySelector<HTMLDivElement>('#low-quality-badge')!;

  // const renderer = new GameRenderer(mount, (isLow) => {
  //   lowBadgeEl.classList.toggle('visible', isLow);
  // });
  const renderer = new GameRenderer(mount);
  if (renderer.isLowQuality) lowBadgeEl.classList.add('visible');

  const clock = new AudioClock(track.ctx);
  const mods = new ModifierScheduler();

  const chart = generatePlayableChart(track.analysis).slice().sort((a, b) => a.timeMs - b.timeMs);
  // только ноты, которые приближаются к линии
  const activeNotes: RenderNote[] = [];
  let nextNoteIndex = 0;

  let score = 0;
  let combo = 0;
  let reverseMix = 0;
  let prevBeatInt = -1;
  let lastColorWaveBeat = -10;
  let wasPrism = false;
  let raf = 0;
  let lastFrameTime = performance.now();


  let lastFeedbackKey = '';
  const showFeedback = (text: string, cls: string) => {
    const key = `${text}|${cls}`;
    if (key === lastFeedbackKey) return;

    lastFeedbackKey = key;
    feedbackEl.textContent = text;
    feedbackEl.className = `hit-feedback show ${cls}`;
  };


  const tryHit = (pointerX?: number, keyLane?: number) => {
    const nowMs = clock.getTimeMs();

    // определяем дорожку: клавиша либо координата нажатия по ширине экрана
    let tappedLane: number;
    if (keyLane !== undefined) {
      tappedLane = keyLane;
    } else if (pointerX !== undefined) {
      const relX = pointerX / window.innerWidth;
      tappedLane = relX < 1 / 3 ? 0 : relX < 2 / 3 ? 1 : 2;
    } else tappedLane = 1;


    let best: RenderNote | null = null;
    let bestDelta = Infinity;

    for (const n of activeNotes) {
      if (n.hit || n.missed) continue;
      if (n.data.lane !== tappedLane) continue; // тап не по той дорожке - мимо
      const delta = Math.abs(n.data.timeMs - nowMs);

      if (delta < bestDelta) {
        bestDelta = delta;
        best = n;
      }
    }


    if (!best || bestDelta > 145) {
      combo = 0;
      if (comboEl.textContent !== '0') comboEl.textContent = '0';

      renderer.shakeCamera(0.8);
      renderer.triggerHitFlash(0x7c00ff, tappedLane);
      showFeedback('MISS', 'miss');
      return;
    }

    best.hit = true;
    best.mesh.visible = false;


    if (bestDelta <= 55) {
      score += 300;
      combo += 1;
      showFeedback('PERFECT', 'perfect');
      renderer.triggerHitFlash(0x00f0ff, tappedLane);
      renderer.shakeCamera(1.1);
    } else {
      score += 100;
      combo += 1;
      showFeedback('GOOD', 'good');
      renderer.triggerHitFlash(0xff00e0, tappedLane);
      renderer.shakeCamera(0.6);
    }

    const sStr = String(score);
    if (scoreEl.textContent !== sStr) scoreEl.textContent = sStr;
    const cStr = String(combo);
    if (comboEl.textContent !== cStr) comboEl.textContent = cStr;
  };


  const onPointer = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    tryHit(e.clientX);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
      e.preventDefault();
      tryHit(undefined, 0);
    } else if (e.code === 'Space' || e.code === 'ArrowDown' || e.code === 'KeyS') {
      e.preventDefault();
      tryHit(undefined, 1);
    } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
      e.preventDefault();
      tryHit(undefined, 2);
    }
  };

  
  root.addEventListener('pointerdown', onPointer);
  window.addEventListener('keydown', onKey);

  const exitBtn = root.querySelector<HTMLButtonElement>('#game-exit')!;
  exitBtn.addEventListener('click', () => {
    cleanup();
    onExit();
  });


  // запуск
  mods.reset();
  clock.start(track.buffer);


  const renderFx = {
    glitch: 0,
    bassPump: 0,
    radialBlur: 0,
    chroma: 0,
    flip: false,
    flipWarn: 0,
  };

  const loop = (nowPerf: number) => {
    const HIT_Y = renderer.hitY;
    const TOP_Y = renderer.topY;

    const dt = Math.min(0.05, (nowPerf - lastFrameTime) / 1000);
    lastFrameTime = nowPerf;

    const nowMs = clock.getTimeMs();
    const duration = track.analysis.durationMs;
    const progress = Math.max(0, Math.min(1, nowMs / duration));
    const beat = clock.getBeat(track.analysis.bpm);

    mods.update(beat, progress);
    const ms = mods.state;


    // плавный переход реверса
    const targetReverse = ms.reverse ? 1 : 0;
    reverseMix += (targetReverse - reverseMix) * Math.min(1, dt * 5);


    // позиционирование нот
    while(
      nextNoteIndex < chart.length &&
      chart[nextNoteIndex].timeMs - nowMs <= APPROACH_MS
    ) {
      const noteData = chart[nextNoteIndex++];
      const rn = renderer.createNote(noteData, HIT_Y);

      renderer.addNote(rn);
      activeNotes.push(rn);
    }

    // обновляем только находящиеся в сцене ноты
    for (let i = activeNotes.length - 1; i >= 0; i--) {
      const rn = activeNotes[i];

      // попавшие ноты убираем из сцены
      if (rn.hit || rn.missed) {
        renderer.removeNote(rn);
        activeNotes.splice(i, 1);
        continue;
      }

      const timeToHit = rn.data.timeMs - nowMs;
      const p = timeToHit / APPROACH_MS; // 1 - появилась, 0 - на линии

      // пропуск ноты
      if (timeToHit < -150) {
        rn.missed = true;

        renderer.removeNote(rn);
        activeNotes.splice(i, 1);

        combo = 0;
        if (comboEl.textContent !== '0') comboEl.textContent = '0';

        showFeedback('MISS', 'miss');
        renderer.shakeCamera(0.5);
        continue;
      }

      // базовая позиция: сверху (TOP_Y) к линии (HIT_Y)
      const normalY = HIT_Y + p * (TOP_Y - HIT_Y);

      // реверсия экрана
      const reversedY = HIT_Y - p * (TOP_Y - HIT_Y) * 0.85;
      let y = normalY + (reversedY - normalY) * reverseMix;

      // волна скорости
      if (ms.wobble) {
        y += Math.sin(nowMs * 0.012 + rn.data.timeMs * 0.01) * 5.5 * Math.min(1, Math.abs(p));
      }
      rn.mesh.position.y = y;

      // масштаб чуть растёт при приближении
      const baseScale = 0.75 + rn.data.strength * 0.55;
      const proximity = Math.max(0, Math.min(1, 1 - Math.abs(p) * 0.6));
      rn.mesh.scale.setScalar(baseScale * (0.85 + proximity * 0.35));
      rn.mesh.updateMatrix();

      // видимость
      rn.mesh.visible = p <= 1 && p > -0.25;
    }


    // энергия для фона (с интерполяцией по времени)
    const eIdx = Math.min(
      track.analysis.energy.length - 1,
      Math.max(0, Math.floor((nowMs / duration) * track.analysis.energy.length))
    );
    const energy = track.analysis.energy[eIdx] ?? 0;

    // триггер цветовой волны
    const beatInt = Math.floor(beat);
    if (beatInt !== prevBeatInt) {
      prevBeatInt = beatInt;
      if (beat > 4 && beatInt - lastColorWaveBeat >= 6 && Math.random() < 0.32) {
        renderer.triggerColorWave();
        lastColorWaveBeat = beatInt;
      }
    }

    const prismActive = ms.prism > 0.05;
    if (prismActive && !wasPrism) {
      renderer.triggerColorWave();
      lastColorWaveBeat = beatInt;
    }
    wasPrism = prismActive;

    const bassPump = Math.min(1, ms.bassPump + ms.flipWarn * 0.95 + ms.prism * 0.35);
    const radialBlur = Math.min(1, ms.radialBlur + ms.flipWarn * 0.85);
    const chroma = Math.min(1, ms.prism * 0.9 + ms.flipWarn * 0.5);
    const glitch = Math.min(1, ms.glitchBoost + ms.prism * 0.4);

    
    renderFx.glitch = glitch;
    renderFx.bassPump = bassPump;
    renderFx.radialBlur = radialBlur;
    renderFx.chroma = chroma;
    renderFx.flip = ms.flip;
    renderFx.flipWarn = ms.flipWarn;

    renderer.render(nowMs / 1000, beat, energy, dt, renderFx);


    if (nowMs < duration + 800) raf = requestAnimationFrame(loop);
    else showFeedback('TRACK COMPLETE', 'perfect');
  };

  
  const cleanup = () => {
    cancelAnimationFrame(raf);
    clock.stop();
    root.removeEventListener('pointerdown', onPointer);
    window.removeEventListener('keydown', onKey);
    renderer.dispose();
  };

  raf = requestAnimationFrame(loop);

  return root;
}