import { MathUtils } from 'three';
import { STREAMERS } from '../view-link';
import type { CameraPreset, Venue } from './index';

const platform = 'ultras-hapoel-capo';

export const bloomfield: Venue = {
  collectStairs: true,
  stairs({ display, roster, supporters }) {
    // The streamers photograph reserves the foreground around the empty seats.
    if (display === STREAMERS) return supporters.filter(({mark}) => roster[mark.nearSeat]?.present);
  },
  clubScreens: true,
  drumline: { platform, crowd: 'hapoel-home' },
  defaultViews: [
    { id: 'aerial', label: 'Aerial', pos: [-175, 125, 195], target: [0, 6, 0] },
    { id: 'tv', label: 'TV camera (2–13)', pos: [0, 22.5, -64], target: [0, 0, 8], fov: 38, nav: 'interior' },
    { id: 'north', label: 'From 4–5', pos: [76, 13, 2], target: [-30, 6, 0], fov: 55, nav: 'interior' },
    { id: 'supporters', label: 'Front row · Supporter wear', pos: [55.42,2.12,-15.71], target: [60.02,1.91,-17.15], fov: 31, nav: 'interior' },
    { id: 'photo', label: 'Panorama · Gate 4–5', pos: [84.77,15.26,27.69], target:[37.94,5.06,13.43] },
    { id: 'south', label: 'From 10–11', pos: [-76, 13, -2], target: [30, 6, 0], fov: 55, nav: 'interior' },
    { id: 'east', label: 'From 7–8 upper', pos: [-6, 30, 80], target: [0, 8, -20], fov: 50, nav: 'interior' },
    { id: 'pitch', label: 'Centre circle', pos: [-4, 1.7, -6], target: [60, 9, 8], fov: 60, nav: 'interior' },
    { id: 'outside', label: 'Outside', pos: [-240, 22, -170], target: [-93, 19.6, -66], fov: 40 },
    { id: 'top', label: 'Plan', pos: [0, 330, 0.01], target: [0, 0, 0], fov: 40 },
  ],
  extraViews({ structures }, anchors, aspect) {
    const views: CameraPreset[] = [];
    if (structures.standBanners?.length && structures.supporterFences?.some(f => f.id === 'gate45-front-fence')) {
      // Fit the photographed hanging edges and elevated capo pair on narrow screens too.
      const fov = MathUtils.radToDeg(2 * Math.atan(.292 / Math.min(1.66, aspect)));
      views.push({ id: 'gate45-base', label: 'Gate 4–5 · Matchday fence',
        pos: [15.5,9.63,38.62], target: [59,4.50,15.2], fov, nav: 'interior' });
    }
    const anchor = anchors[0];
    if (!anchor) return views;
    const [x,y,z] = anchor.front, [fx,fz] = anchor.facing;
    views.push({ id: 'capo', label: 'Capo platform · Gate 4–5',
      pos: [x+fx*20-fz*2,y+3.8,z+fz*20+fx*2], target: [x+fx*1.6,y-.38,z-1.8], fov: 37, nav: 'interior' });
    if (anchor.id === platform) {
      const [rx,rz] = anchor.right;
      views.push({ id: 'drumline', label: 'Gate 5 · Drummers',
        pos: [x+fx*6.43-rx*.77,y+3.22,z+fz*6.43-rz*.77],
        target: [x-rx*2.25,y+.22,z-rz*2.25], fov: 34, nav: 'interior' });
    }
    return views;
  },
  async photo(...args) {
    const { createPhotoCamera } = await import('../match-day/camera');
    return createPhotoCamera(...args);
  },
  standalone: {
    id: STREAMERS,
    loading: 'Loading streamers…',
    description: 'Red and white streamers · reconstruction from the Gate 4–5 photograph.',
    error: 'Could not load the streamers. Select the display to retry.',
    async load(store, signal) {
      const { createStreamerDisplay } = await import('../match-day/streamers');
      return createStreamerDisplay(store, signal);
    },
  },
};
