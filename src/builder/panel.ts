import './panel.css';

type Cue = { from: number; to: number };
type Part = { id: string; name: string; kind: string; description: string; cue?: Cue };
type RemixOptions = {
  title: string; parts: Part[]; end: number;
  read: (id: string) => Cue | undefined;
  apply: (id: string, from: number, to: number) => boolean;
  undo: () => void; redo: () => void; canUndo: () => boolean; canRedo: () => boolean;
  compare: (original: boolean) => void; seek: (s: number) => void; time: () => number;
  play: () => void; pause: () => void; playing: () => boolean; close: () => void; saved: () => boolean;
};

const same = (a: Cue, b: Cue) => a.from === b.from && a.to === b.to;
const finite = Number.isFinite;
const seconds = (n: number) => String(n);
const span = (cue: Cue) => `${seconds(cue.from)}–${seconds(cue.to)} s`;
let serial = 0;

/** A dock for the simulator, not a second preview. All mutations go through the document owner. */
export function mountRemixPanel(options: RemixOptions): { select: (id: string) => void; dispose: () => void } {
  const instance = `remix-${++serial}`;
  const dock = document.createElement('aside');
  dock.className = 'remix-editor';
  dock.dataset.remix = 'panel';
  dock.setAttribute('aria-label', 'Tifo remix editor');
  // Only static markup here. Historical titles, element names and notes are inserted as text.
  dock.innerHTML = `
    <header class="rm-header">
      <div class="rm-heading"><small class="rm-kicker">Tifo builder</small><h1 data-remix="title" tabindex="-1" dir="auto"></h1></div>
      <button type="button" class="rm-icon" data-remix="fold" aria-controls="${instance}-body ${instance}-footer"><i class="rm-fold-mark" aria-hidden="true"></i></button>
      <button type="button" class="rm-icon" data-remix="close" aria-label="Exit builder" title="Exit builder"><span aria-hidden="true">×</span></button>
    </header>
    <div class="rm-body" id="${instance}-body">
      <section class="rm-preview" data-remix="preview" aria-label="Stadium preview">
        <div class="rm-row">
          <label class="rm-kicker" for="${instance}-clock">Show preview</label>
          <div class="rm-toggle" data-remix="comparison" role="group" aria-label="Preview at the same time">
            <button type="button" data-remix="original">Original</button><button type="button" data-remix="remix">Remix</button>
          </div>
        </div>
        <div class="rm-clock"><button type="button" data-remix="transport" aria-label="Play preview">▶</button>
          <input id="${instance}-clock" data-remix="seek" type="range" min="0" step="any" aria-label="Preview time in seconds">
          <span data-remix="time" aria-hidden="true"></span></div>
      </section>
      <details class="rm-parts" data-remix="parts">
        <summary><span>Recipe parts</span><span class="rm-count" data-remix="count"></span></summary>
        <ul aria-label="Historical recipe parts" data-remix="list"></ul>
      </details>
      <section class="rm-inspector" aria-labelledby="${instance}-name">
        <div class="rm-row"><small class="rm-kicker" data-remix="kind"></small><span class="rm-chip" data-remix="cue-state"></span></div>
        <h2 id="${instance}-name" data-remix="name" dir="auto" tabindex="-1"></h2>
        <form data-remix="cue" novalidate>
          <div class="rm-lanes" aria-label="Curtain movement on the show clock">
            <div class="rm-lane"><span>Original</span><i data-remix="original-lane"></i><b data-remix="source"></b></div>
            <div class="rm-lane"><span>Remix</span><i data-remix="remix-lane"></i><b data-remix="draft-span"></b></div>
          </div>
          <div class="rm-inputs">
            <label>Start <small>(s)</small><input type="number" step="any" min="0" inputmode="decimal" required data-remix="from" aria-describedby="${instance}-hint"></label>
            <label>End <small>(s)</small><input type="number" step="any" min="0" inputmode="decimal" required data-remix="to" aria-describedby="${instance}-hint"></label>
          </div>
          <p class="rm-hint" id="${instance}-hint" data-remix="validation" aria-live="polite"></p>
          <div class="rm-actions"><button type="submit" class="rm-primary" data-remix="apply">Apply timing</button>
            <button type="button" data-remix="watch" title="Play from just before the applied cue"><span aria-hidden="true">▷</span> Watch cue</button></div>
          <button type="button" class="rm-reset" data-remix="reset">Reset to original cue</button>
        </form>
        <p class="rm-static" data-remix="fixed"></p>
        <details class="rm-notes" data-remix="notes"><summary>Source notes</summary><p class="rm-description" data-remix="description" dir="auto"></p></details>
      </section>
    </div>
    <footer class="rm-footer" id="${instance}-footer">
      <span class="rm-storage" data-remix="storage"></span>
      <div class="rm-history" role="group" aria-label="Remix history">
        <button type="button" data-remix="undo">Undo</button><button type="button" data-remix="redo">Redo</button>
      </div>
    </footer>
    <span class="rm-sr" role="status" data-remix="status"></span>`;

  const get = <T extends HTMLElement = HTMLElement>(key: string) => dock.querySelector<T>(`[data-remix="${key}"]`)!;
  const button = (key: string) => get<HTMLButtonElement>(key);
  const input = (key: string) => get<HTMLInputElement>(key);
  const partsFold = get<HTMLDetailsElement>('parts'), form = get<HTMLFormElement>('cue');
  const from = input('from'), to = input('to'), slider = input('seek');
  const lanes = dock.querySelector<HTMLElement>('.rm-lanes')!;
  const info = get('validation'), status = get('status'), clock = get('time');
  const undo = button('undo'), redo = button('redo'), reset = button('reset');
  const transport = button('transport');
  const apply = button('apply'), watch = button('watch'), fold = button('fold');
  const storage = get('storage'), kind = get('kind'), name = get('name'), chip = get('cue-state');
  const originalButton = button('original'), remixButton = button('remix');
  const body = dock.querySelector<HTMLElement>('.rm-body')!, footer = dock.querySelector<HTMLElement>('footer')!;
  const mobile = matchMedia('(max-width: 680px), (max-height: 540px) and (orientation: landscape)');
  const timed = finite(options.end) && options.end > 0;
  const sourceFor = (p: Part) => p.cue && timed && finite(p.cue.from) && finite(p.cue.to)
    && p.cue.from >= 0 && p.cue.from < p.cue.to && p.cue.to <= options.end ? p.cue : undefined;
  const byId = new Map(options.parts.map(p => [p.id, p]));
  const picks = new Map<string, HTMLButtonElement>();
  const hasCues = options.parts.some(sourceFor);
  dock.querySelector<HTMLElement>('.rm-history')!.hidden = !hasCues;
  // Keep unsubmitted pairs if the user browses another element or compares against the original.
  const drafts = new Map<string, { from: string; to: string; base: Cue }>();
  let part = options.parts.find(sourceFor) ?? options.parts[0];
  let original = false, disposed = false, failure = '';
  let lastSnapshot = '';
  get('title').textContent = options.title;
  get('count').textContent = String(options.parts.length);
  get('preview').hidden = !timed;
  get('comparison').hidden = !hasCues;
  get('list').hidden = !options.parts.length;
  partsFold.open = !mobile.matches;
  from.max = to.max = slider.max = String(options.end);

  for (const [i, p] of options.parts.entries()) {
    const item = document.createElement('li'), pick = document.createElement('button');
    pick.type = 'button';
    pick.dataset.remixPart = p.id;
    const num = document.createElement('span'), label = document.createElement('b'), tag = document.createElement('small');
    num.className = 'rm-index';
    num.textContent = String(i + 1).padStart(2, '0');
    num.setAttribute('aria-hidden', 'true');
    label.textContent = p.name; label.dir = 'auto';
    tag.textContent = sourceFor(p) ? 'Cue' : 'Fixed';
    pick.append(num, label, tag);
    pick.onclick = () => select(p.id);
    picks.set(p.id, pick);
    item.append(pick); get('list').append(item);
  }

  function setFolded(folded: boolean) {
    dock.dataset.folded = String(folded);
    fold.setAttribute('aria-expanded', String(!folded));
    fold.title = folded ? 'Expand editor' : 'Minimize editor';
    fold.setAttribute('aria-label', fold.title);
    body.hidden = footer.hidden = folded;
  }
  function select(id: string) {
    const next = byId.get(id);
    if (!next || disposed) return;
    if (mobile.matches) partsFold.open = false;
    setFolded(false);
    part = next; failure = '';
    refresh();
    name.focus({ preventScroll: true });
    name.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function keepTime(action: () => void) {
    const at = options.time();
    action();
    if (timed && finite(at) && options.time() !== at) options.seek(at);
  }
  function compare(next: boolean) {
    if (next === original) return;
    keepTime(() => options.compare(next));
    original = next; failure = '';
    refresh();
    status.textContent = `Previewing ${original ? 'the original' : 'your remix'} at ${Number(options.time().toFixed(1))} seconds.`;
  }
  function current(): Cue | undefined {
    const source = part && sourceFor(part);
    return source && (options.read(part.id) ?? source);
  }
  function showClock() {
    if (!timed) return;
    const playing=options.playing();
    if (transport.dataset.playing !== String(playing)) {
      transport.dataset.playing=String(playing);transport.textContent=playing?'Ⅱ':'▶';
      transport.title=playing?'Pause preview':'Play preview';transport.setAttribute('aria-label',transport.title);
    }
    const at = Math.max(0, Math.min(options.end, options.time() || 0));
    const display = `${Number(at.toFixed(1))} / ${seconds(options.end)} s`;
    if (clock.textContent !== display) {
      lanes.style.setProperty('--at', `${at / options.end * 100}%`);
      // Avoid replacing nodes on every clock tick (the mobile dock observes body child mutations).
      if (clock.firstChild) clock.firstChild.nodeValue = display;
      else clock.textContent = display;
    }
    if (Math.abs(slider.valueAsNumber - at) > .005) slider.value = String(at);
    if (slider.getAttribute('aria-valuetext') !== display) slider.setAttribute('aria-valuetext', display);
  }
  function validate() {
    const actual = current();
    if (!actual) return;
    const a = from.valueAsNumber, b = to.valueAsNumber;
    const validFrom = finite(a) && a >= 0 && a <= options.end;
    const validTo = finite(b) && b >= 0 && b <= options.end;
    const ordered = a < b;
    const changed = a !== actual.from || b !== actual.to;
    const valid = validFrom && validTo && ordered;
    from.setAttribute('aria-invalid', String(!original && (!validFrom || (validTo && !ordered))));
    to.setAttribute('aria-invalid', String(!original && (!validTo || (validFrom && !ordered))));
    info.dataset.invalid = String(!original && (!valid || !!failure));
    info.textContent = original ? 'Viewing the original. Switch to Remix to edit.'
      : failure || (!finite(a) || !finite(b) ? 'Enter both a start and an end time.'
        : !validFrom || !validTo ? `Use times from 0 to ${seconds(options.end)} seconds.`
        : !ordered ? 'End must be later than start.'
        : changed ? 'Unapplied timing. Apply both values together.'
        : 'Adjust both times, then apply to the stadium.');
    apply.disabled = original || !valid || !changed;
    // “Watch cue” always previews the applied document; never silently play stale input.
    watch.disabled = !original && (changed || !valid);
    reset.disabled = original || (!changed && same(actual, part.cue!));
  }
  function refresh() {
    dock.dataset.preview = original ? 'original' : 'remix';
    dock.dataset.selected = part?.id ?? '';
    originalButton.setAttribute('aria-pressed', String(original));
    remixButton.setAttribute('aria-pressed', String(!original));
    const states: string[] = [];
    let hasEdits = false;
    for (const p of options.parts) {
      const source = sourceFor(p), cue = source && (options.read(p.id) ?? source);
      const edited = !!source && !!cue && !same(source, cue);
      hasEdits ||= edited;
      const pick = picks.get(p.id)!;
      pick.setAttribute('aria-pressed', String(p === part));
      pick.dataset.state = source ? edited ? 'edited' : 'original' : 'fixed';
      pick.lastElementChild!.textContent = source ? edited ? 'Edited' : 'Cue' : 'Fixed';
      states.push(cue ? `${cue.from}:${cue.to}` : '-');
    }
    const source = part && sourceFor(part), actual = current();
    const edited = !!source && !!actual && !same(source, actual);
    const shown = original ? source : actual;
    kind.textContent = part?.kind.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ') ?? 'Historical recipe';
    name.textContent = part?.name ?? 'No recipe parts';
    get('description').textContent = part?.description ?? '';
    get('notes').hidden = !part?.description;
    chip.dataset.state = source ? edited ? 'edited' : 'original' : 'fixed';
    chip.textContent = source ? edited ? 'Edited in remix' : 'Original timing' : 'Fixed staging';
    chip.hidden = !part;
    form.hidden = !shown;
    get('fixed').hidden = !!shown;
    get('fixed').textContent = part ? 'This part has no editable timing cue.' : 'No elements are defined for this recipe.';
    slider.style.setProperty('--rm-from', shown ? `${shown.from / options.end * 100}%` : '0%');
    slider.style.setProperty('--rm-to', shown ? `${shown.to / options.end * 100}%` : '0%');
    if (source && actual && shown) {
      get('source').textContent = span(source);
      get('draft-span').textContent = span(actual);
      for (const [lane,cue] of [[get('original-lane'),source],[get('remix-lane'),actual]] as const) {
        lane.style.setProperty('--start', `${cue.from/options.end*100}%`);
        lane.style.setProperty('--stop', `${cue.to/options.end*100}%`);
      }
      let draft = drafts.get(part.id);
      if (draft && !same(draft.base, actual)) { drafts.delete(part.id); draft = undefined; }
      const a = !original && draft ? draft.from : String(shown.from);
      const b = !original && draft ? draft.to : String(shown.to);
      if (from.value !== a) from.value = a;
      if (to.value !== b) to.value = b;
      from.disabled = to.disabled = original;
      validate();
    }
    const saved = options.saved(), canUndo = options.canUndo(), canRedo = options.canRedo();
    undo.disabled = original || !canUndo;
    redo.disabled = original || !canRedo;
    storage.dataset.saved = String(saved);
    storage.dataset.persistence = saved ? 'local' : hasEdits ? 'temporary' : 'unchanged';
    storage.textContent = saved ? 'Saved locally' : hasEdits ? 'Temporary · this tab' : 'Original recipe';
    storage.title = saved ? 'Your remix is saved on this device.'
      : hasEdits ? 'This remix is only available in this tab.' : 'The recipe has no applied edits.';
    lastSnapshot = `${states.join(',')}/${saved}/${canUndo}/${canRedo}`;
    showClock();
  }
  function updateDraft() {
    const base = current();
    if (!base || original) return;
    failure = '';
    drafts.set(part.id, { from: from.value, to: to.value, base: { ...base } });
    validate();
  }
  function commit(value: Cue, resetting: boolean) {
    if (original || !part?.cue) return;
    const actual = current();
    let ok = !!actual && same(actual, value);
    if (!ok) keepTime(() => { ok = options.apply(part.id, value.from, value.to); });
    failure = ok ? '' : 'Timing was not applied. Review the values and try again.';
    if (ok) {
      drafts.delete(part.id);
      status.textContent = `${part.name}: ${resetting ? 'restored original cue' : 'applied timing'}, ${span(value)}.`;
    }
    refresh();
  }

  from.oninput = to.oninput = updateDraft;
  form.onsubmit = e => {
    e.preventDefault();
    validate();
    if (!apply.disabled) commit({ from: from.valueAsNumber, to: to.valueAsNumber }, false);
  };
  reset.onclick = () => { if (!reset.disabled && part?.cue) commit(part.cue, true); };
  watch.onclick = () => {
    const cue = original ? part?.cue : current();
    if (cue && !watch.disabled) { options.seek(Math.max(0, cue.from - 1)); options.play(); showClock(); }
  };
  slider.oninput = () => { options.seek(slider.valueAsNumber); showClock(); };
  transport.onclick=()=>{if(options.playing())options.pause();else options.play();showClock();};
  originalButton.onclick = () => compare(true);
  remixButton.onclick = () => compare(false);
  function history(back: boolean) {
    if (original || !(back ? options.canUndo() : options.canRedo())) return;
    keepTime(back ? options.undo : options.redo);
    failure = '';
    refresh();
    status.textContent = back ? 'Undid the last timing change.' : 'Redid the timing change.';
  }
  undo.onclick = () => history(true); redo.onclick = () => history(false);
  fold.onclick = () => { setFolded(!body.hidden); if (!body.hidden) refresh(); };
  button('close').onclick = options.close;
  const onLayout = () => { partsFold.open = !mobile.matches; };
  mobile.addEventListener('change', onLayout);
  // Mobile keyboards often shrink only the visual viewport, not vh/dvh or fixed positioning.
  const viewport = window.visualViewport;
  const fitKeyboard = () => {
    const gap = viewport ? window.innerHeight - viewport.height - viewport.offsetTop : 0;
    const open = !!viewport && viewport.scale === 1 && mobile.matches && gap > 80;
    dock.dataset.keyboard = String(open);
    if (open) {
      dock.style.setProperty('--rm-keyboard-gap', `${gap}px`);
      dock.style.setProperty('--rm-edit-height', `${viewport.height * .8}px`);
    }
  };
  viewport?.addEventListener('resize', fitKeyboard);
  viewport?.addEventListener('scroll', fitKeyboard);
  setFolded(false);
  document.body.append(dock);
  fitKeyboard();
  refresh();
  get('title').focus({ preventScroll: true });

  // There is no state subscription in the panel contract. Mirror the live clock and changes
  // made outside the panel without rebuilding fields or losing a partially typed number.
  const timer = window.setInterval(() => {
    if (document.hidden || body.hidden) return;
    const values = options.parts.map(p => {
      const source = sourceFor(p), cue = source && (options.read(p.id) ?? source);
      return cue ? `${cue.from}:${cue.to}` : '-';
    });
    if (`${values.join(',')}/${options.saved()}/${options.canUndo()}/${options.canRedo()}` !== lastSnapshot) refresh();
    else showClock();
  }, 200);
  return {
    select,
    dispose() {
      disposed = true;
      clearInterval(timer);
      mobile.removeEventListener('change', onLayout);
      viewport?.removeEventListener('resize', fitKeyboard);
      viewport?.removeEventListener('scroll', fitKeyboard);
      dock.remove();
    },
  };
}
