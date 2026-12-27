// Экран прогресса анализа и превью с пульсацией под найденные биты
import type { LoadedTrack } from "../audio/audio-engine";


export function createLoadingScreen(
  track: LoadedTrack,
  onPlay: () => void,
  onBack: () => void
): HTMLElement {
  const root = document.createElement('div');
  root.className = 'loading-screen';

  const mins = Math.floor(track.analysis.durationMs / 60000);
  const secs = Math.floor((track.analysis.durationMs % 60000) / 1000);

  root.innerHTML = `
    <div class="login-aura"></div>
    <div class="track-card">
      <div class="track-name">${track.name}</div>
      <div class="track-stats">
        <span>BPM: <b>${track.analysis.bpm}</b></span>
        <span>Длительность: <b>${mins}:${String(secs).padStart(2, '0')}</b></span>
        <span>Нот: <b>${track.analysis.notes.length}</b></span>
      </div>
      <div class="pulse-ring" id="pulse-ring"></div>
      <div class="track-actions">
        <button class="neon-btn" id="play-btn">▶ Проверить ритм</button>
        <button class="neon-btn secondary" id="back-btn">Назад</button>
      </div>
    </div>
  `;

  // const ring = root.querySelector<HTMLDivElement>('#pulse-ring')!;
  const playBtn = root.querySelector<HTMLButtonElement>('#play-btn')!;

  playBtn.textContent = '▶ ИГРАТЬ';
  playBtn.onclick = () => {
    track.stop();
    onPlay();
  };


  const startGame = () => {
    track.stop();
    onPlay();
  };
  
  playBtn.onclick = startGame;

  root.querySelector<HTMLButtonElement>('#back-btn')!.addEventListener('click', () => {
    track.stop();
    onBack();
  });

  return root;
}