export type StageKey =
  | 'script'
  | 'analyze'
  | 'scenes'
  | 'voice'
  | 'images'
  | 'align'
  | 'storyboard'
  | 'timeline'
  | 'preview'
  | 'export';

export interface StageState {
  status: 'pending' | 'done' | 'approved';
  at?: string;
}

export interface AudioProcessing {
  speed: number;
  trimStart: number;
  trimEnd: number;
  fadeIn: number;
  fadeOut: number;
  removeSilence: boolean;
  minSilence: number;
  keepSilence: number;
  silenceDb: number;
}

export interface ProjectOptions {
  autoApproveStoryboard: boolean;
  sceneGap: number;
  captions: boolean;
  captionStyle: 'bold' | 'clean' | 'karaoke';
  captionFont: 'Poppins' | 'Noto Sans Devanagari';
  captionPosition: number;
  captionSize: number;
  captionColor: string;
  highlightColor: string;
  visualStyle: string;
}

export interface Project {
  id: string;
  name: string;
  script: string;
  mode: 'manual' | 'auto';
  aspect: '9:16' | '16:9' | '1:1';
  stages: Partial<Record<StageKey, StageState>>;
  analysis: Record<string, any>;
  voiceMode: 'full' | 'scene';
  voiceSettings: Record<string, any>;
  audioProcessing: AudioProcessing;
  fullVoiceAssetId: string | null;
  timeline: Timeline | Record<string, never>;
  options: ProjectOptions;
  createdAt: string;
  updatedAt: string;
}

export interface Scene {
  id: string;
  projectId: string;
  order: number;
  section: string;
  title: string;
  dialogue: string;
  visualDescription: string;
  imagePrompt: string;
  camera: string;
  transition: string;
  estDuration: number;
  imageStatus: string;
  imageError: string | null;
  imageAssetId: string | null;
  audioStatus: string;
  audioError: string | null;
  audioAssetId: string | null;
  startTime: number | null;
  endTime: number | null;
  alignSource: string | null;
  videoPrompt: string;
  negativePrompt: string;
  lighting: string;
  location: string;
  mood: string;
  onScreenText: string;
  mediaType: 'image' | 'video';
  motion: string;
  videoAssetId: string | null;
  videoStatus: string;
  videoError: string | null;
}

export interface Asset {
  id: string;
  sceneId: string | null;
  kind: string;
  mime: string;
  duration: number | null;
  width: number | null;
  height: number | null;
  meta: Record<string, any>;
  url: string;
  createdAt: string;
}

export interface Job {
  id: string;
  type: string;
  status: 'queued' | 'running' | 'waiting' | 'done' | 'error' | 'cancelled';
  progress: number;
  message: string;
  error: string | null;
  result: Record<string, any>;
  input: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}

export type TrackKind = 'video' | 'voice' | 'voice_scene' | 'music' | 'sfx' | 'caption' | 'text';

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted?: boolean;
  volume?: number;
}

export interface Clip {
  id: string;
  trackId: string;
  start: number;
  duration: number;
  /** Source in-point (s) for audio/video */
  offset?: number;
  assetId?: string | null;
  sceneId?: string | null;
  text?: string;
  words?: { text: string; start: number; end: number }[];
  props?: ClipProps;
}

export interface ClipProps {
  volume?: number;
  fadeIn?: number;
  fadeOut?: number;
  motion?: string;
  motionAmount?: number;
  transition?: string;
  transitionDuration?: number;
  /** Text overlay position (0..1 of frame height) */
  y?: number;
  size?: number;
  color?: string;
  duck?: boolean;
  loop?: boolean;
  auto?: boolean;
}

export interface Timeline {
  version: 1;
  duration: number;
  tracks: Track[];
  clips: Clip[];
  generatedAt?: string;
}
