import { create } from 'zustand';
import { api } from '../lib/api';
import type { Asset, Job, Project, Scene } from '../types';

interface ProjectState {
  projectId: string | null;
  project: Project | null;
  scenes: Scene[];
  assets: Asset[];
  jobs: Job[];
  loading: boolean;
  error: string | null;
  load: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
  setProject: (p: Partial<Project>) => void;
  setScenes: (s: Scene[]) => void;
  updateSceneLocal: (id: string, patch: Partial<Scene>) => void;
  asset: (id: string | null | undefined) => Asset | undefined;
  activeJobs: () => Job[];
}

let pollTimer: ReturnType<typeof setTimeout> | null = null;

export const useProject = create<ProjectState>((set, get) => ({
  projectId: null,
  project: null,
  scenes: [],
  assets: [],
  jobs: [],
  loading: false,
  error: null,
  load: async (id) => {
    if (get().projectId !== id) set({ projectId: id, project: null, scenes: [], assets: [], jobs: [], loading: true, error: null });
    await get().refresh();
  },
  refresh: async () => {
    const id = get().projectId;
    if (!id) return;
    try {
      const data = await api.get(`/api/projects/${id}`);
      if (get().projectId !== id) return;
      set({ project: data.project, scenes: data.scenes, assets: data.assets, jobs: data.jobs, loading: false, error: null });
    } catch (e: any) {
      set({ loading: false, error: e.message });
    }
    schedulePoll();
  },
  setProject: (p) => set((s) => ({ project: s.project ? { ...s.project, ...p } : s.project })),
  setScenes: (scenes) => set({ scenes }),
  updateSceneLocal: (id, patch) => set((s) => ({ scenes: s.scenes.map((sc) => (sc.id === id ? { ...sc, ...patch } : sc)) })),
  asset: (id) => (id ? get().assets.find((a) => a.id === id) : undefined),
  activeJobs: () => get().jobs.filter((j) => j.status === 'queued' || j.status === 'running'),
}));

/** Polls while any job is queued/running so progress and results appear without reloading. */
function schedulePoll() {
  if (pollTimer) clearTimeout(pollTimer);
  const active = useProject.getState().activeJobs().length > 0;
  if (!active) return;
  pollTimer = setTimeout(() => useProject.getState().refresh(), 1500);
}

export async function startJob(path: string, body?: unknown) {
  const res = await api.post(path, body);
  await useProject.getState().refresh();
  return res;
}
