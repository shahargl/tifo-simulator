import { isMuseumRoute, isStudioRoute } from './view-link';

const url = new URL(location.href);
if (isStudioRoute(url)) {
  void import('./studio/mount').then((m) => m.mountStudio());
} else if (isMuseumRoute(url)) {
  void import('./museum').then((m) => m.mountMuseum());
} else {
  void Promise.all([import('./simulator-entry'), import('./mobile')]);
}
