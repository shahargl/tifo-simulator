/**
 * Phone controls (styles in mobile.css): fold the panel away to give the stadium the screen, go
 * full screen and lock landscape where the browser allows it (Android; iPhones get the same from
 * "Add to Home Screen", see public/manifest.webmanifest), and touch wording for the help line.
 */
const toggle = document.getElementById('panel-toggle') as HTMLButtonElement;
const full = document.getElementById('fullscreen') as HTMLButtonElement;
const touch = matchMedia('(pointer: coarse)').matches;

function setPanel(open: boolean) {
  document.body.classList.toggle('panel-closed', !open);
  toggle.setAttribute('aria-expanded', String(open));
  toggle.textContent = open ? '‹' : '☰';
  toggle.setAttribute('aria-label', open ? 'Hide controls' : 'Show controls');
}
toggle.addEventListener('click', () => setPanel(document.body.classList.contains('panel-closed')));
setPanel(true);

// a clean view link (ui=0) removes the panel: then there's nothing to fold
new MutationObserver(() => (toggle.hidden = !document.getElementById('panel') || document.getElementById('panel')!.hidden)).observe(
  document.body,
  { childList: true, subtree: false, attributes: true, attributeFilter: ['hidden'] },
);

const doc = document as Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element };
full.hidden = !(document.fullscreenEnabled || doc.webkitFullscreenEnabled);
full.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    await o.lock?.('landscape').catch(() => {});
  } catch {
    /* the browser refused: stay as we are */
  }
});
document.addEventListener('fullscreenchange', () => {
  full.textContent = document.fullscreenElement ? '⤡' : '⤢';
  full.setAttribute('aria-label', document.fullscreenElement ? 'Exit full screen' : 'Full screen');
});

if (touch) {
  const foot = document.querySelector('#panel footer');
  if (foot) foot.textContent = 'Tap a seat to inspect it. Drag to look around or orbit, pinch to zoom, two fingers to pan.';
}
