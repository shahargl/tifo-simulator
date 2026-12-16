import { isMuseumRoute } from './view-link';

if (isMuseumRoute(new URL(location.href))) {
  void import('./museum').then((m) => m.mountMuseum());
} else {
  void Promise.all([import('./simulator-entry'), import('./mobile')]);
}
