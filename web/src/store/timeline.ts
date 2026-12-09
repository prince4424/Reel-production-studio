import { create } from 'zustand';
import { api } from '../lib/api';
import type { Clip, Timeline, TrackKind } from '../types';

const MAX_HISTORY = 80;
const SNAP = 0.05;

export interface TimelineState {
  projectId: string | null;
  tl: Timeline | null;
  past: Timeline[];
  future: Timeline[];
  selectedId: string | null;
  playhead: number;
  playing: boolean;
  zoom: number; // px per second
  ripple: boolean;
  saveState: 'saved' | 'saving' | 'unsaved' | 'error';
  saveError: string;
  load: (projectId: string, tl: Timeline | null) => void;
  /** Change with an undo step */
  commit: (fn: (tl: Timeline) => void) => void;
  /** Start of a drag: one undo step for the whole gesture */
  beginGesture: () => void;
  /** Change during a gesture (no undo step) */
  mutate: (fn: (tl: Timeline) => void) => void;
  undo: () => void;
  redo: () => void;
  select: (id: string | null) => void;
  setPlayhead: (t: number) => void;
  setPlaying: (p: boolean) => void;
  setZoom: (z: number) => void;
  setRipple: (r: boolean) => void;
  splitAtPlayhead: () => void;
  deleteSelected: () => void;
  addClip: (clip: Omit<Clip, 'id'>) => string;
  saveNow: () => Promise<void>;
}

const clone = (t: Timeline): Timeline => JSON.parse(JSON.stringify(t));
let saveTimer: ReturnType<typeof setTimeout> | null = null;

export function newId() {
  return `clp_${Math.random().toString(36).slice(2, 11)}`;
}

export function trackKind(tl: Timeline, c: Clip): TrackKind {
  return (tl.tracks.find((t) => t.id === c.trackId)?.kind ?? c.trackId) as TrackKind;
}

export function recomputeDuration(tl: Timeline) {
  tl.duration = Math.max(0.5, ...tl.clips.map((c) => c.start + c.duration));
}

export function snap(v: number) {
  return Math.round(v / SNAP) * SNAP;
}

export const useTimeline = create<TimelineState>((set, get) => {
  const scheduleSave = () => {
    set({ saveState: 'unsaved' });
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => get().saveNow(), 900);
  };
  return {
    projectId: null,
    tl: null,
    past: [],
    future: [],
    selectedId: null,
    playhead: 0,
    playing: false,
    zoom: 48,
    ripple: true,
    saveState: 'saved',
    saveError: '',
    load: (projectId, tl) =>
      set({ projectId, tl: tl ? clone(tl) : null, past: [], future: [], selectedId: null, playhead: 0, playing: false, saveState: 'saved' }),
    commit: (fn) => {
      const cur = get().tl;
      if (!cur) return;
      const next = clone(cur);
      fn(next);
      recomputeDuration(next);
      set({ tl: next, past: [...get().past, cur].slice(-MAX_HISTORY), future: [] });
      scheduleSave();
    },
    beginGesture: () => {
      const cur = get().tl;
      if (cur) set({ past: [...get().past, clone(cur)].slice(-MAX_HISTORY), future: [] });
    },
    mutate: (fn) => {
      const cur = get().tl;
      if (!cur) return;
      const next = clone(cur);
      fn(next);
      recomputeDuration(next);
      set({ tl: next });
      scheduleSave();
    },
    undo: () => {
      const { past, tl, future } = get();
      if (!past.length || !tl) return;
      set({ tl: past[past.length - 1], past: past.slice(0, -1), future: [tl, ...future] });
      scheduleSave();
    },
    redo: () => {
      const { past, tl, future } = get();
      if (!future.length || !tl) return;
      set({ tl: future[0], future: future.slice(1), past: [...past, tl] });
      scheduleSave();
    },
    select: (id) => set({ selectedId: id }),
    setPlayhead: (t) => set({ playhead: Math.max(0, Math.min(t, get().tl?.duration ?? 0)) }),
    setPlaying: (p) => set({ playing: p }),
    setZoom: (z) => set({ zoom: Math.min(400, Math.max(8, z)) }),
    setRipple: (r) => set({ ripple: r }),
    splitAtPlayhead: () => {
      const { tl, playhead, selectedId } = get();
      if (!tl) return;
      // Split the selected clip, or every clip under the playhead if none is selected
      const targets = tl.clips.filter((c) => playhead > c.start + 0.05 && playhead < c.start + c.duration - 0.05 && (!selectedId || c.id === selectedId));
      if (!targets.length) return;
      get().commit((t) => {
        for (const target of targets) {
          const c = t.clips.find((x) => x.id === target.id)!;
          const cut = playhead - c.start;
          const kind = trackKind(t, c);
          const second: Clip = { ...JSON.parse(JSON.stringify(c)), id: newId(), start: playhead, duration: c.duration - cut };
          if (['voice', 'voice_scene', 'music', 'sfx'].includes(kind) || c.assetId) second.offset = (c.offset ?? 0) + cut;
          if (c.words) {
            second.words = c.words.filter((w) => w.start >= cut).map((w) => ({ ...w, start: w.start - cut, end: w.end - cut }));
            c.words = c.words.filter((w) => w.start < cut);
            if (kind === 'caption') {
              c.text = c.words.map((w) => w.text).join(' ') || c.text;
              second.text = second.words.map((w) => w.text).join(' ') || second.text;
            }
          }
          if (kind === 'video') second.props = { ...second.props, transition: 'none' };
          c.duration = cut;
          t.clips.push(second);
        }
      });
    },
    deleteSelected: () => {
      const { selectedId } = get();
      if (!selectedId) return;
      get().commit((t) => {
        const c = t.clips.find((x) => x.id === selectedId);
        if (!c) return;
        const kind = trackKind(t, c);
        t.clips = t.clips.filter((x) => x.id !== selectedId);
        // Ripple delete on the visual track closes the gap
        if (kind === 'video' && get().ripple) {
          for (const o of t.clips) if (o.trackId === c.trackId && o.start >= c.start) o.start = Math.max(0, o.start - c.duration);
        }
      });
      set({ selectedId: null });
    },
    addClip: (clip) => {
      const idv = newId();
      get().commit((t) => {
        t.clips.push({ ...clip, id: idv });
      });
      set({ selectedId: idv });
      return idv;
    },
    saveNow: async () => {
      const { tl, projectId } = get();
      if (!tl || !projectId) return;
      if (saveTimer) clearTimeout(saveTimer);
      set({ saveState: 'saving' });
      try {
        const r = await api.put(`/api/projects/${projectId}/timeline`, { timeline: tl });
        if (r.extended > 0.01) {
          // Server extended the last visual so the narration is fully covered; mirror it locally.
          const next = clone(get().tl!);
          const vis = next.clips.filter((c) => trackKind(next, c) === 'video').sort((a, b) => a.start - b.start);
          const last = vis[vis.length - 1];
          if (last) last.duration += r.extended;
          recomputeDuration(next);
          set({ tl: next });
        }
        set({ saveState: 'saved', saveError: '' });
      } catch (e: any) {
        set({ saveState: 'error', saveError: e.message });
      }
    },
  };
});
