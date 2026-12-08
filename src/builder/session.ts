import type { Raycaster } from 'three';
import type { TifoView } from '../tifo/render';
import type { TifoSpec } from '../tifo/types';
import { createCueDraft } from './cues';
import { mountRemixPanel } from './panel';

export interface EditorSession {
  pickPart?(ray: Raycaster): void;
  selectSeat?(index: number): void;
  dispose(): void;
}

/** Mount controls on the *existing* player. Neither A/B nor scrubbing reloads a tifo,
 * creates a camera, duplicates the scene, or writes into the source manifest. */
export function remixSession(id: string, spec: TifoSpec, view: TifoView, close: () => void): EditorSession {
  const player = view.player;
  player?.pause();
  let storage: Storage | undefined;
  try { storage = window.localStorage; } catch { /* denied storage: still editable */ }
  const draft = createCueDraft(spec, `${spec.stadium}/${id}`, storage);
  // A recipe can still be inspected when one of its measured mesh assets is missing.
  const parts=draft.parts.map(p=>p.cue && !view.setMoveCue?.(p.id,p.cue.from,p.cue.to) ? {...p,cue:undefined} : p);
  let original = false;
  const sync = () => {
    for (const part of parts) {
      if (!part.cue) continue;
      const cue = original ? part.cue : draft.read(part.id);
      if (cue) view.setMoveCue?.(part.id, cue.from, cue.to);
    }
  };
  sync();
  const panel = mountRemixPanel({
    title: spec.title.en, parts, end: player?.show.end ?? 0,
    read: draft.read, saved: draft.saved, canUndo: draft.canUndo, canRedo: draft.canRedo,
    apply(id, from, to) {
      if (!draft.apply(id, from, to)) return false;
      original = false; sync(); return true;
    },
    undo() { draft.undo(); original = false; sync(); },
    redo() { draft.redo(); original = false; sync(); },
    compare(value) { player?.pause(); original = value; sync(); },
    seek(s) { player?.pause(); player?.seek(s); },
    time: () => player?.time() ?? 0, play: () => player?.play(true), pause: () => player?.pause(),
    playing: () => player?.playing() ?? false, close,
  });
  return {
    pickPart(ray) { const hit = view.pickPart?.(ray); if (hit) panel.select(hit); },
    dispose() { player?.pause(); original = true; sync(); panel.dispose(); },
  };
}
