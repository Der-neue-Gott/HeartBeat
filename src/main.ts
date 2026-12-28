import './style.css';
import { createLoginScreen } from './ui/login-screen';
import { pickAndAnalyzeTrack } from './audio/audio-engine';
import { createGameScreen } from './ui/game-screen';


const app = document.querySelector<HTMLDivElement>('#app')!;
let cleanupTrack: (() => void) | null = null;
let cleanupLogin: (() => void) | null = null;


function showLogin() {
  cleanupLogin?.();
  cleanupLogin = null;

  cleanupTrack?.();
  cleanupTrack = null;

  app.innerHTML = '';


  const login = createLoginScreen(async (ctx) => {
    // показываем индикатор, пока выбирается или анализируется файл
    const progressEl = document.createElement('div');
    progressEl.className = 'analysis-overlay';
    progressEl.innerHTML = `<div class="analysis-text">Выбор трека...</div>`;
    app.appendChild(progressEl);

    try {
      const track = await pickAndAnalyzeTrack(ctx, (p) => {
        progressEl.innerHTML = `
          <div class="analysis-text">${p.stage}... ${Math.round(p.progress * 100)}%</div>
          <div class="progress-bar"><div style="width:${Math.round(p.progress * 100)}%"></div></div>
        `;
      });

      if(!track) return;

      cleanupLogin?.();
      cleanupLogin = null;

      cleanupTrack = track.dispose;
      app.innerHTML = '';
      app.appendChild(
        createGameScreen(track, () => {
          showLogin();
        })
      );
    } catch (err) {
      progressEl.remove();
      console.error('Ошибка анализа трека:', err);
      alert('Не удалось декодировать аудиофайл');
    } finally {
      progressEl.remove();
    }
  });

  cleanupLogin = login.dispose;
  app.appendChild(login.element);
}


showLogin();