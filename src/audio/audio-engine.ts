// Выбор файла, декодирование, AudioContext, связь с worker, воспроизведение с коллбэком по нотам
import type { AnalysisProgress, TrackAnalysis } from "../game/chart";


export interface LoadedTrack {
  name: string;
  buffer: AudioBuffer;
  analysis: TrackAnalysis;
  ctx: AudioContext;
  play: (onNote?: (index: number) => void) => void;
  stop: () => void;
  dispose: () => void;
}


// вызывается прямо внутри click на кнопке (важно для iOS / TG WebView)
let sharedCtx: AudioContext | null = null;

export function createUnlockedAudioContext(): AudioContext {
  if (!sharedCtx) sharedCtx = new AudioContext();
  if (sharedCtx.state === 'suspended') void sharedCtx.resume();

  return sharedCtx;
}


export async function pickAndAnalyzeTrack(
  ctx: AudioContext,
  onProgress?: (p: AnalysisProgress) => void
): Promise<LoadedTrack | null> {
  const file = await pickFile();
  if(!file) return null;

  onProgress?.({ stage: 'Декодирование аудио', progress: 0 });
  const arrayBuffer = await file.arrayBuffer();
  const buffer = await ctx.decodeAudioData(arrayBuffer);


  // смешиваем в моно, чтобы не гонять лишние каналы в воркер
  const length = buffer.length;
  const mono = new Float32Array(length);
  const channels = buffer.numberOfChannels;

  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) mono[i] += data[i] / channels;
  }


  const worker = new Worker(new URL('./analyzer.worker.ts', import.meta.url), { type: 'module' });
  const analysis = await new Promise<TrackAnalysis>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent) => {
      const msg = e.data as
        | { type: 'progress'; payload: AnalysisProgress }
        | { type: 'done'; payload: TrackAnalysis };

      if(msg.type === 'progress') onProgress?.(msg.payload);
      else if(msg.type === 'done') resolve(msg.payload);
    };
    worker.onerror = (err) => reject(err);

    // передаем буфер без копирования
    worker.postMessage({ samples: mono, sampleRate: buffer.sampleRate }, [
      mono.buffer as ArrayBuffer,
    ]);
  });
  worker.terminate();


  let source: AudioBufferSourceNode | null = null;

  let timers: number[] = [];
  const clearTimers = () => {
    timers.forEach(clearTimeout);
    timers = [];
  };


  const play = (onNote?: (index: number) => void) => {
    stop();
    source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    if(onNote) {
      analysis.notes.forEach((n, idx) => {
        // планируем визуальный отклик по аудио-часам через таймаут с поправкой
        const id = window.setTimeout(() => onNote(idx), n.timeMs);
        timers.push(id);
      });
    }

    source.onended = () => {
      clearTimers();
      source = null;
    };
    source.start();
  };


  const stop = () => {
    clearTimers();
    
    if(source) {
      try {
        source.stop();
      } catch {} // уже остановлен

      source.disconnect();
      source = null;
    }
  };


  return {
    name: file.name,
    buffer, analysis,
    ctx, play, stop,
    dispose: () => stop(),
  };
}


function pickFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,.mp3,.wav,.m4a,.aac,.ogg,.flac';
    input.style.display = 'none';
    
    document.body.appendChild(input);

    let settled = false;
    const finish = (file: File | null) => {
      if(settled) return;
      settled = true;
      input.remove();
      resolve(file);
    };


    input.addEventListener('change', () => {
      finish(input.files?.[0] ?? null);
    });

    input.addEventListener('cancel', () => {
      finish(null);
    });


    const onReturn = () => {
      if (settled) return;
      window.setTimeout(() => {
        if (settled) return;

        if (input.files && input.files.length > 0) finish(input.files[0]);
        else finish(null);
      }, 600);
    };

    // если диалог закрыт без выбора
    window.addEventListener('focus', onReturn, { once: true });

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') onReturn();
      }, { once: true }
    );

    input.click();
  });
}