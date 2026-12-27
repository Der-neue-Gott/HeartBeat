// Типы нот и результата анализа


export interface NoteEvent {
  timeMs: number;
  lane: number; // 0 - 3 для модификаторов и визуала
  strength: number; // 0 - 1 для определения силы удара
  band: 'bass' | 'mid' | 'high';
}

export interface TrackAnalysis {
  durationMs: number;
  bpm: number;
  notes: NoteEvent[];
  energy: number[]; // огибающая громкости
}

export interface AnalysisProgress {
  stage: string;
  progress: number; // 0 - 1
}