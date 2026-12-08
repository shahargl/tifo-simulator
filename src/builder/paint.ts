import type { SeatStore } from '../geometry/seatplan';
import { COLORS, CUE_LIMIT, DRAFT_KEY, Painting, colorName, seatPlan,
  type Block, type Material, type Patch, type Scope, type Ticket } from './paint-model';
import { renderSheet } from './paint-sheet';
import './paint.css';

interface PaintOptions {
  store: SeatStore;
  repaint: (changes: ReadonlyMap<number, { kind: 'flag' | 'card'; color: string } | null>) => void;
  close: () => void;
  preview: (opposite: boolean) => void;
}

const NS = 'http://www.w3.org/2000/svg';
// In seat-pitch units. A card has a square silhouette; a flag has a pole and fly.
const paths = {
  empty: 'M-.23,-.19h.46v.38h-.46z',
  card: 'M-.35,-.32h.70v.64h-.70z',
  flag: 'M-.34,.38v-.76l.72,.13-.13,.31-.49,-.09v.41z',
};

export function mountPaint(opts: PaintOptions): { selectSeat: (i: number) => void; dispose: () => void } {
  const plan = seatPlan(opts.store), model = new Painting(plan);
  const previous = document.activeElement;
  const root = document.createElement('aside');
  root.id = 'paint-editor'; root.tabIndex = -1;
  root.setAttribute('aria-label', 'Original display editor');
  root.innerHTML = `
    <header class="pe-head"><div class="pe-brand"><i aria-hidden="true">▦</i><span>BLOOMFIELD <b>/</b> TIFO BUILDER</span></div>
      <button type="button" class="pe-close" data-action="close" aria-label="Close original display editor">Close</button></header>
    <div class="pe-main">
      <div class="pe-title"><div><p class="pe-kicker">ORIGINAL DESIGN</p><h1>Paint the stand</h1></div>
        <span class="pe-save" id="paint-save" role="status">Local draft</span></div>
      <p class="pe-intro">Start with a blank Gate 4–5. This is your own display, not a historical remix.</p>
      <div class="pe-map-top"><label for="paint-block">Ticket block</label><select id="paint-block"></select></div>
      <div class="pe-map-frame">
        <div class="pe-map-cap"><span>UNFOLDED PLAN</span><strong id="paint-map-total"></strong></div>
        <svg id="paint-map" tabindex="0" role="group" aria-label="Interactive ticket map" aria-describedby="paint-map-help paint-location"></svg>
        <div class="pe-pitch"><i></i><span>PITCH SIDE</span><i></i></div>
      </div>
      <p class="pe-location" id="paint-location" aria-live="polite"></p>
      <div class="pe-tools">
        <fieldset><legend>Apply to</legend><div class="pe-segments">
          <button type="button" data-scope="brush" aria-pressed="true">Seat / brush</button>
          <button type="button" data-scope="row" aria-pressed="false">Row</button>
          <button type="button" data-scope="block" aria-pressed="false">Whole block</button></div></fieldset>
        <fieldset><legend>Material</legend><div class="pe-segments">
          <button type="button" data-material="card" aria-pressed="true">▣ &nbsp;Card</button>
          <button type="button" data-material="flag" aria-pressed="false">⚑ &nbsp;Flag</button>
          <button type="button" data-material="erase" aria-pressed="false">Erase</button></div></fieldset>
        <fieldset><legend>Ink colour</legend><div class="pe-colors"></div></fieldset>
      </div>
      <p id="paint-map-help">Tap a ticket on the map or in 3D. Drag the brush across tickets. On the map, use arrow keys and Enter.</p>
      <details class="pe-ticket-picker"><summary>Pick by ticket number</summary><div>
        <label>Row<select id="paint-row"></select></label><label>Seat<select id="paint-ticket"></select></label>
        <button type="button" data-action="apply">Apply tool</button></div></details>
      <div class="pe-history"><strong id="paint-count"></strong><button type="button" data-action="undo">Undo</button>
        <button type="button" data-action="redo">Redo</button><button type="button" data-action="clear">Clear seats</button></div>
      <div class="pe-actions"><button type="button" data-action="home">Home-end 3D</button>
        <button type="button" data-action="opposite">Opposite stand</button>
        <button type="button" data-action="sheet">Match-day sheet →</button></div>
    </div>
    <div class="pe-preview" hidden><div class="pe-preview-row"><div><small class="pe-kicker">3D PREVIEW</small><h2 id="paint-camera"></h2></div>
      <button type="button" data-action="map">Back to map</button></div>
      <div class="pe-preview-row"><span id="paint-active-tool"></span><button type="button" data-action="switch-camera">Switch end</button></div></div>
    <section class="pe-sheets" aria-label="Match-day sheets" hidden>
      <p class="pe-kicker">ORIGINAL DESIGN / DISTRIBUTION</p><h2>Match-day sheets</h2>
      <p>One sheet for each painted block. Quantities and ticket assignments come directly from your design.</p>
      <div class="pe-sheet-actions"><button type="button" data-action="map">Back to map</button>
        <button type="button" data-action="print">Print / Save PDF</button>
        <button type="button" data-action="export" title="Download a replay to unzip into the simulator’s tifos directory">Download replay (.zip)</button>
        <label>Sheet language <select id="paint-language"><option value="he">עברית</option><option value="en">English</option></select></label></div>
      <details class="pe-cues"><summary>Edit display cues</summary>
        <label>Card signal<input type="text" data-cue="card"></label>
        <label>Flag signal<input type="text" data-cue="flag"></label></details>
      <div id="paint-sheet-content"></div>
    </section>
    <p class="pe-status" id="paint-status" role="status"></p>`;

  const get = <E extends Element>(selector: string) => root.querySelector<E>(selector)!;
  const all = <E extends Element>(selector: string) => [...root.querySelectorAll<E>(selector)];
  const blockInput = get<HTMLSelectElement>('#paint-block'), rowInput = get<HTMLSelectElement>('#paint-row');
  const seatInput = get<HTMLSelectElement>('#paint-ticket'), map = get<SVGSVGElement>('#paint-map');
  const status = get<HTMLElement>('#paint-status'), saveStatus = get<HTMLElement>('#paint-save');
  const location = get<HTMLElement>('#paint-location'), sheet = get<HTMLElement>('.pe-sheets');
  const controls = get<HTMLElement>('.pe-main'), previewUI = get<HTMLElement>('.pe-preview');
  const sheetContent = get<HTMLElement>('#paint-sheet-content'), printContent = document.createElement('section');
  const language=get<HTMLSelectElement>('#paint-language');
  const sheetLanguage=()=>'he'===language.value?'he':'en';
  printContent.id = 'paint-print'; printContent.setAttribute('aria-label', 'Match-day distribution sheets');
  let block: Block | undefined = plan.blocks.find(b => b.name === '315') ?? plan.blocks[0];
  let ticket: Ticket | undefined, color: string = COLORS[0].color, kind: Material['kind'] | 'erase' = 'card', scope: Scope = 'brush';
  let activePointer: number | null = null, lastPoint: [number, number] | null = null;
  let mode: 'map' | 'preview' | 'sheet' = 'map', opposite = false, disposed = false;
  const symbols = new Map<number, SVGGElement>();
  const cursor = document.createElementNS(NS, 'rect');
  cursor.setAttribute('class', 'pe-map-cursor'); cursor.setAttribute('width', '1'); cursor.setAttribute('height', '.98');
  cursor.setAttribute('rx', '.18'); cursor.setAttribute('pointer-events', 'none');

  const act = (name: string) => get<HTMLButtonElement>(`button[data-action="${name}"]`);
  function say(message: string, error = false) { status.textContent = message; status.classList.toggle('pe-warning', error); }
  function badge(text: string, error = false) { saveStatus.textContent = text; saveStatus.classList.toggle('pe-warning', error); }
  function save() {
    try { window.localStorage.setItem(DRAFT_KEY, model.serialize()); badge('Saved locally'); }
    catch { badge('Not saved', true); say('Your changes are live, but this browser could not save them. Print your sheet before leaving.', true); }
  }
  function ticketText(t: Ticket) {
    const b = plan.blockOf.get(t.i)!, m = model.roles.get(t.i);
    return `Block ${b.name} · Row ${t.row} · Seat ${t.label} · ${m ? `${colorName(m.color)} ${m.kind}` : 'Unassigned'}`;
  }
  function drawInk(t: Ticket) {
    const g = symbols.get(t.i);
    if (!g) return;
    const m = model.roles.get(t.i);
    g.dataset.kind = m?.kind ?? 'empty';
    const shape = g.querySelector('path')!;
    shape.setAttribute('d', paths[m?.kind ?? 'empty']);
    if (m) shape.style.fill = m.color; else shape.style.removeProperty('fill');
    g.querySelector('title')!.textContent = ticketText(t);
  }
  function patch(changes: Patch) {
    if (!changes.size) return;
    opts.repaint(changes);
    for (const i of changes.keys()) drawInk(plan.byIndex.get(i)!);
  }
  function updateCounts() {
    get<HTMLElement>('#paint-count').textContent = `${model.roles.size.toLocaleString()} assigned`;
    act('undo').disabled = !model.canUndo; act('redo').disabled = !model.canRedo;
    act('clear').disabled = !model.roles.size; act('print').disabled = !model.roles.size;
    act('export').disabled = !model.roles.size;
    if (block) {
      const painted = block.tickets.reduce((n, t) => n + Number(model.roles.has(t.i)), 0);
      get<HTMLElement>('#paint-map-total').textContent = `${painted} / ${block.tickets.length} tickets`;
    }
    if (ticket) location.textContent = ticketText(ticket);
  }
  function select(t: Ticket) {
    if (ticket?.row !== t.row || !seatInput.options.length) {
      rowInput.value = t.row;
      seatInput.replaceChildren(...block!.rows.get(t.row)!.map(s => new Option(s.label, String(s.i))));
    }
    ticket = t;
    seatInput.value = String(t.i);
    cursor.setAttribute('x', String(t.x-.5)); cursor.setAttribute('y', String(t.y-.49));
    location.textContent = ticketText(t);
  }
  function showBlock(b: Block, initial?: Ticket) {
    block = b; blockInput.value = String(b.id);
    const fragment = document.createDocumentFragment();
    symbols.clear();
    // Row labels sit outside the paintable surface; the pitch is below row 1.
    const names = [...b.rows.keys()];
    for (const [j, [name, row]] of [...b.rows].entries()) {
      if (j === 0 || j === names.length-1 || (b.height < 12 ? true : Number(name) % 5 === 0)) {
        const label = document.createElementNS(NS, 'text');
        label.setAttribute('x', '-.95'); label.setAttribute('y', String(row[0].y+.20));
        label.textContent = name; fragment.append(label);
      }
      for (const t of row) {
        const g = document.createElementNS(NS, 'g');
        g.dataset.seatIndex = String(t.i); g.setAttribute('transform', `translate(${t.x},${t.y})`);
        const hit = document.createElementNS(NS, 'rect');
        hit.setAttribute('x', '-.46'); hit.setAttribute('y', '-.46');
        hit.setAttribute('width', '.92'); hit.setAttribute('height', '.92'); hit.setAttribute('fill', 'transparent');
        g.append(document.createElementNS(NS, 'title'), hit, document.createElementNS(NS, 'path'));
        symbols.set(t.i, g); drawInk(t); fragment.append(g);
      }
    }
    map.setAttribute('viewBox', `-2.8 -1.1 ${b.width+3.1} ${b.height+1.3}`);
    map.setAttribute('aria-label', `Unfolded plan for block ${b.name}, ${b.tickets.length} tickets`);
    map.replaceChildren(fragment, cursor);
    rowInput.replaceChildren(...names.map(n => new Option(n, n))); seatInput.replaceChildren();
    select(initial ?? b.rows.values().next().value![0]); updateCounts();
  }
  function updateTools() {
    for (const btn of all<HTMLButtonElement>('[data-scope]')) btn.setAttribute('aria-pressed', String(scope === btn.dataset.scope));
    for (const btn of all<HTMLButtonElement>('[data-material]')) btn.setAttribute('aria-pressed', String(kind === btn.dataset.material));
    for (const btn of all<HTMLButtonElement>('[data-color]')) btn.setAttribute('aria-pressed', String(kind !== 'erase' && color === btn.dataset.color));
    const area = scope === 'brush' ? 'Seat / brush' : scope === 'row' ? 'Row' : 'Whole block';
    get<HTMLElement>('#paint-active-tool').textContent = `${area} · ${kind === 'erase' ? 'Erase' : `${colorName(color)} ${kind}`}`;
    act('apply').textContent = scope === 'brush' ? 'Apply to seat' : scope === 'row' ? 'Apply to row' : 'Apply to block';
  }
  function ink(t: Ticket, batch?: Patch) {
    if (plan.blockOf.get(t.i) !== block) showBlock(plan.blockOf.get(t.i)!, t);
    select(t);
    const changes = model.paint(t.i, scope, kind === 'erase' ? null : { kind, color });
    if (batch) for (const [i, m] of changes) batch.set(i, m);
    else patch(changes);
  }
  function finishEdit() {
    const n = model.commit();
    if (n) {
      say(`${kind === 'erase' ? 'Cleared' : 'Painted'} ${n.toLocaleString()} ticket${n === 1 ? '' : 's'}.`);
      save();
    } else say('No change — the selected tickets already match this tool.');
    updateCounts();
  }
  function finishStroke() {
    if (activePointer === null) return;
    const pointer = activePointer;
    activePointer = null; lastPoint = null;
    if (map.hasPointerCapture(pointer)) map.releasePointerCapture(pointer);
    finishEdit();
  }
  function selectSeat(i: number) {
    if (disposed || mode === 'sheet') return;
    finishStroke();
    const t = plan.byIndex.get(i);
    if (!t) { say('Choose a ticket in Gate 4 or 5. Other stands are not part of this design.', true); return; }
    ink(t); finishEdit();
  }
  function history(redo: boolean) {
    finishStroke();
    const changes = model.history(redo);
    if (!changes) return;
    patch(changes); updateCounts();
    say(`${redo ? 'Redid' : 'Undid'} the last change.`); save();
    if (mode === 'sheet') refreshSheet();
  }
  function refreshSheet() {
    for (const input of all<HTMLInputElement>('[data-cue]')) {
      input.maxLength = CUE_LIMIT; input.value = model.cues[input.dataset.cue as keyof typeof model.cues];
    }
    renderSheet(sheetContent, model, sheetLanguage());
    printContent.dir = sheetContent.dir; printContent.lang = sheetContent.lang;
    printContent.replaceChildren(...[...sheetContent.children].map(el => el.cloneNode(true)));
  }
  function changeView(next: typeof mode, far = false) {
    finishStroke();
    if (mode === 'preview' && next !== 'preview' && opposite) { opts.preview(false); opposite = false; }
    mode = next; root.dataset.view = mode;
    controls.hidden = mode !== 'map'; sheet.hidden = mode !== 'sheet'; previewUI.hidden = mode !== 'preview';
    if (mode === 'sheet') { refreshSheet(); sheet.querySelector('button')?.focus(); }
    if (mode === 'preview') {
      opposite = far; opts.preview(far);
      get<HTMLElement>('#paint-camera').textContent = far ? 'Opposite stand' : 'Home end';
      previewUI.querySelector('button')?.focus();
    }
    if (mode === 'map') blockInput.focus();
    root.scrollTop = 0;
  }
  function flush() {
    finishStroke();
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && root.contains(active) && active.dataset.cue) updateCue(active);
  }
  function redrawPrint() { flush(); renderSheet(printContent, model, sheetLanguage()); }
  function updateCue(input: HTMLInputElement) {
    const k = input.dataset.cue as keyof typeof model.cues;
    if (model.setCue(k, input.value)) {
      updateCounts(); say('Display cue updated.'); save(); refreshSheet();
    } else input.value = model.cues[k];
  }

  for (const b of plan.blocks) blockInput.add(new Option(`Block ${b.name} · Gate ${b.gate}`, String(b.id)));
  for (const c of COLORS) {
    const btn = document.createElement('button'); btn.type = 'button'; btn.dataset.color = c.color;
    const swatch = document.createElement('i'); swatch.style.backgroundColor = c.color; swatch.setAttribute('aria-hidden', 'true');
    btn.append(swatch, c.name); get('.pe-colors').append(btn);
  }
  let loadMessage = 'Choose a colour, then paint your first ticket.';
  let loadWarning = false;
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    if (raw !== null) {
      const skipped = model.restore(raw);
      loadMessage = `Restored ${model.roles.size} assigned tickets.${skipped ? ` Skipped ${skipped} unrecognised draft entries.` : ''}`;
      loadWarning = skipped > 0;
      badge(skipped ? 'Partially restored' : 'Restored locally', loadWarning);
    }
  } catch {
    loadMessage = 'Could not load a local draft. The map is blank; your first edit will attempt a new save.';
    loadWarning = true; badge('Draft unavailable', true);
  }
  if (model.roles.size) opts.repaint(new Map(model.roles));
  if (block) showBlock(block);
  else { loadMessage = 'No Gate 4–5 tickets in this seat plan.'; loadWarning = true; }
  say(loadMessage, loadWarning); updateCounts(); updateTools(); root.dataset.view = mode;
  document.body.append(root, printContent);

  const events = new AbortController(), listen = { signal: events.signal };
  root.addEventListener('change', e => {
    if(e.target === language) refreshSheet();
    else if (e.target === blockInput) {
      const b = plan.blocks.find(b => b.id === Number(blockInput.value));
      if (b) { showBlock(b); say(`Showing ${b.tickets.length} real tickets in block ${b.name}.`); }
    } else if (e.target === rowInput && block) select(block.rows.get(rowInput.value)![0]);
    else if (e.target === seatInput) select(plan.byIndex.get(Number(seatInput.value))!);
    else if (e.target instanceof HTMLInputElement && e.target.dataset.cue) updateCue(e.target);
  }, listen);
  root.addEventListener('click', e => {
    const btn = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!btn) return;
    if (btn.dataset.scope) { scope = btn.dataset.scope as Scope; updateTools(); return; }
    if (btn.dataset.material) { kind = btn.dataset.material as typeof kind; updateTools(); return; }
    if (btn.dataset.color) { color = btn.dataset.color; if (kind === 'erase') kind = 'card'; updateTools(); return; }
    switch (btn.dataset.action) {
      case 'close': finishStroke(); opts.close(); break;
      case 'apply': if (ticket) selectSeat(ticket.i); break;
      case 'undo': case 'redo': history(btn.dataset.action === 'redo'); break;
      case 'clear': {
        finishStroke();
        const remove = model.removalPatch();
        for (const i of remove.keys()) model.paint(i, 'brush', null);
        model.commit(); patch(remove); updateCounts(); say(`Cleared ${remove.size} seats. Undo to bring them back.`); save(); break;
      }
      case 'home': case 'opposite': changeView('preview', btn.dataset.action === 'opposite'); break;
      case 'switch-camera': changeView('preview', !opposite); break;
      case 'sheet': changeView('sheet'); break;
      case 'map': changeView('map'); break;
      case 'print': redrawPrint(); window.print(); break;
      case 'export':
        void import('./export-design').then(({downloadDesign}) => {
          if (disposed) return;
          downloadDesign(opts.store,model.roles,model.cues);
          say('Replay downloaded. Unzip it in the simulator’s tifos folder to play your design.');
        }).catch(() => { if (!disposed) say('Could not download the replay. Your design is still here; try again.', true); });
        break;
    }
  }, listen);
  const hit = (target: EventTarget | null) => {
    const seat = target instanceof Element ? target.closest<SVGGElement>('g[data-seat-index]') : null;
    return seat && map.contains(seat) ? plan.byIndex.get(Number(seat.dataset.seatIndex)) : undefined;
  };
  map.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary || activePointer !== null) return;
    const t = hit(e.target);
    if (!t) return;
    e.preventDefault(); map.focus({ preventScroll: true });
    if (scope !== 'brush') { selectSeat(t.i); return; }
    activePointer = e.pointerId; lastPoint = [e.clientX, e.clientY]; map.setPointerCapture(e.pointerId);
    ink(t);
  }, listen);
  // Sample between pointer events so a quick swipe doesn't skip the middle
  // tickets. Hit test the actual glyphs; crossing an aisle never paints a seat there.
  map.addEventListener('pointermove', e => {
    if (activePointer !== e.pointerId || !lastPoint) return;
    const [x, y] = lastPoint, dx = e.clientX-x, dy = e.clientY-y;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)/3));
    const batch: Patch = new Map();
    for (let j = 1; j <= steps; j++) {
      const t = hit(document.elementFromPoint(x+dx*j/steps, y+dy*j/steps));
      if (t && t !== ticket) ink(t, batch);
    }
    patch(batch);
    lastPoint = [e.clientX, e.clientY];
  }, listen);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    map.addEventListener(type, e => { if (e.pointerId === activePointer) finishStroke(); }, listen);
  }
  // Assistive technology may dispatch a click without pointer events.
  map.addEventListener('click', e => { const t = hit(e.target); if (e.detail === 0 && t) selectSeat(t.i); }, listen);
  root.addEventListener('keydown', e => {
    const target = e.target;
    if (target instanceof HTMLInputElement) {
      if (e.key === 'Enter') { e.preventDefault(); target.blur(); }
      return;
    }
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
      e.preventDefault(); e.stopPropagation(); history(key === 'y' || e.shiftKey); return;
    }
    if (key === 'escape' && mode !== 'map') { e.preventDefault(); changeView('map'); return; }
    if (target !== map || !block || !ticket) return;
    const t = ticket, row = block.rows.get(t.row)!;
    if (key === 'enter' || key === ' ') { e.preventDefault(); selectSeat(t.i); return; }
    if (!['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'home', 'end'].includes(key)) return;
    e.preventDefault(); e.stopPropagation();
    if (key === 'home' || key === 'end') select(row[key === 'home' ? 0 : row.length-1]);
    else if (key === 'arrowleft' || key === 'arrowright') select(row[row.indexOf(t)+(key === 'arrowleft' ? -1 : 1)] ?? t);
    else {
      const rows = [...block.rows.keys()], other = block.rows.get(rows[rows.indexOf(t.row)+(key === 'arrowup' ? 1 : -1)]);
      if (other) select(other.reduce((a, b) => Math.abs(a.x-t.x) < Math.abs(b.x-t.x) ? a : b));
    }
  }, listen);
  window.addEventListener('beforeprint', redrawPrint, listen);
  window.addEventListener('pagehide', flush, listen);
  window.addEventListener('blur', flush, listen);
  root.focus({ preventScroll: true });
  return {
    selectSeat,
    dispose() {
      if (disposed) return;
      flush(); disposed = true; events.abort();
      const remove = model.removalPatch();
      if (remove.size) opts.repaint(remove);
      root.remove(); printContent.remove();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    },
  };
}
