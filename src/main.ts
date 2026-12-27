import './style.css';
import { createLoginScreen } from './ui/login-screen';
import { pickAndAnalyzeTrack } from './audio/audio-engine';
import { createLoadingScreen } from './ui/loading-screen';
import { createGameScreen } from './ui/game-screen';


const app = document.querySelector<HTMLDivElement>('#app')!;
let cleanupTrack: (() => void) | null = null;


function showLogin() {
  cleanupTrack?.();
  cleanupTrack = null;

  app.innerHTML = '';
  app.appendChild(
    createLoginScreen(async (ctx) => {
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

        progressEl.remove();
        if(!track) return;

        cleanupTrack = track.dispose;
        app.innerHTML = '';
        app.appendChild(createLoadingScreen(
          track,
          () => {
              app.innerHTML = '';
              app.appendChild(
                createGameScreen(track, () => {
                  showLogin();
                })
              );
            },
            () => showLogin()
          )
        );
      } catch (err) {
        progressEl.remove();
        console.error('Ошибка анализа трека:', err);
        alert('Не удалось декодировать аудиофайл');
      }
    })
  );
}


showLogin();