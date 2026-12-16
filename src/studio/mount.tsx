import { createRoot } from 'react-dom/client';
import { StudioApp } from './StudioApp';
import './studio.css';

export function mountStudio() {
  document.documentElement.dataset.view = 'studio';
  document.documentElement.lang = 'he';
  document.title = 'סטודיו התפאורות — מוזיאון התפאורות';

  let rootEl = document.getElementById('studio-root');
  if (!rootEl) {
    rootEl = document.createElement('div');
    rootEl.id = 'studio-root';
    document.body.appendChild(rootEl);
  }
  rootEl.hidden = false;

  const root = createRoot(rootEl);
  root.render(<StudioApp />);
}
