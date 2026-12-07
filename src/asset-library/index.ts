import './library.css';
import {kinds, readCatalog, type Asset} from './catalog';
import {imageFigure} from './image';
import {selectInURL} from './link';
import {isSupporterShirt} from '../crowd/supporter-shirts';
export {assetViewURL} from './link';

const label = (kind: string) => kind.charAt(0).toUpperCase() + kind.slice(1);

export function initAssetLibrary() {
  const dialog = document.querySelector<HTMLDialogElement>('#asset-library')!;
  const within = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>(`#${id}`)!;
  const opener = document.querySelector<HTMLButtonElement>('#open-assets')!;
  const kind = within<HTMLSelectElement>('asset-kind');
  const list = within('asset-list');
  const status = within('asset-status');
  const retry = within<HTMLButtonElement>('asset-retry');
  const linkField = within<HTMLInputElement>('asset-link');
  const copyStatus = within('asset-copy-status');
  const detail = within('asset-detail');
  const zoom = within<HTMLSelectElement>('asset-zoom');
  const texture = within<HTMLDetailsElement>('asset-texture');
  const template = within('asset-template');
  let catalog: Asset[] | undefined;
  let loading = false;
  let selected = '';
  let shown: Asset | undefined;
  let figures: ReturnType<typeof imageFigure>[] = [];

  function writeSelection(id: string | null) {
    const url = selectInURL(new URL(location.href), id);
    if (url.href !== location.href) history.replaceState(history.state, '', url.href);
    linkField.hidden = true;
    copyStatus.textContent = '';
  }
  within('asset-copy').onclick = async () => {
    const url = location.href;
    try {
      await navigator.clipboard.writeText(url);
      copyStatus.textContent = 'Library link copied.';
    } catch {
      linkField.value = url;
      linkField.hidden = false;
      linkField.focus();
      linkField.select();
      copyStatus.textContent = 'Copy the selected link.';
    }
  };
  function announce(message: string, quiet = false) {
    status.classList.toggle('al-sr-only', quiet);
    status.textContent = message;
  }
  function show(asset: Asset) {
    selected = asset.id;
    writeSelection(selected);
    for (const button of list.querySelectorAll('button')) {
      if (button.dataset.asset === selected) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    detail.hidden = false;
    announce(`Showing ${asset.name}.`, true);
    if (shown === asset) return;
    shown = asset;
    within('asset-name').textContent = asset.name;
    within('asset-class').textContent = `${asset.kind} / ${asset.side}`;
    within('asset-swatch').style.backgroundColor = asset.baseColor;
    within('asset-base').textContent = asset.baseColor;
    within('asset-size').textContent = `Rectified ${asset.side}: ${asset.width} × ${asset.height} px`;
    within('asset-notes').textContent = asset.notes;
    within('asset-wear-link').hidden = !(asset.kind === 'shirt' && isSupporterShirt(asset.id));
    figures = [
      imageFigure('Source photograph', 'Observed crop, including perspective, lighting and folds.', asset.reference),
      imageFigure('Extracted artwork', `Rectified ${asset.side} artwork on the sampled base colour.`, asset.artwork, asset.baseColor),
    ];
    within('asset-comparison').replaceChildren(...figures.map(f => f.figure));
    zoom.value = '0';
    template.replaceChildren();
    texture.open = false;
    texture.hidden = !(asset.kind === 'shirt' && asset.texture);
  }
  texture.ontoggle = () => {
    if (!texture.open || !shown?.texture || template.childElementCount) return;
    const f = imageFigure('Shirt texture template', 'Mapping preview for the simulator, not an observed garment or additional source detail.', shown.texture);
    f.setZoom(Number(zoom.value));
    figures.push(f);
    template.append(f.figure);
  };
  zoom.onchange = () => figures.forEach(f => f.setZoom(Number(zoom.value)));

  function browse() {
    const matches = (catalog ?? []).filter(asset => !kind.value || asset.kind === kind.value);
    list.replaceChildren(...matches.map(asset => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.asset = asset.id;
      const name = document.createElement('span');
      name.textContent = asset.name;
      const category = document.createElement('small');
      category.textContent = `${label(asset.kind)} · ${asset.side}`;
      button.append(name, category);
      button.onclick = () => show(asset);
      item.append(button);
      return item;
    }));
    const match = selected ? matches.find(a => a.id === selected) : matches[0];
    if (match) { show(match); return; }
    detail.hidden = true;
    if (selected) announce(`Asset “${selected}” was not found. ${catalog?.length ? 'Choose another from the library.' : 'The catalog is empty.'}`);
    else announce(kind.value ? `No assets in this kind yet: ${label(kind.value)}.` : 'No assets have been cataloged yet.');
  }
  kind.onchange = () => {
    selected = '';
    writeSelection(selected);
    browse();
  };

  async function load() {
    if (loading) return;
    loading = true;
    retry.hidden = true;
    announce('Loading asset catalog…');
    try {
      const response = await fetch('/asset-library/catalog.json');
      if (!response.ok) throw new Error(`Catalog returned ${response.status}`);
      catalog = readCatalog(await response.json());
      const allKinds = new Set<string>([...kinds, ...catalog.map(a => a.kind)]);
      kind.replaceChildren(new Option(`All kinds (${catalog.length})`, ''), ...Array.from(allKinds, k =>
        new Option(`${label(k)} (${catalog!.filter(a => a.kind === k).length})`, k)));
      kind.disabled = false;
      if (dialog.open) browse();
    } catch {
      announce('The asset catalog could not be loaded. You can retry or return to the simulator.');
      retry.hidden = false;
    } finally { loading = false; }
  }
  retry.onclick = () => void load();
  function open(id?: string) {
    if (id !== undefined) { selected = id; kind.value = ''; }
    if (!dialog.open) dialog.showModal();
    writeSelection(selected);
    if (catalog) browse();
    else void load();
  }
  opener.onclick = () => open();
  // Keep the simulator's window-level navigation shortcuts out of the modal.
  // Keyup may still bubble so a key held before opening can be released.
  dialog.addEventListener('keydown', e => e.stopPropagation());
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    writeSelection(null);
    opener.focus({preventScroll: true});
  });
  function readAddress() {
    const asset = new URL(location.href).searchParams.get('asset');
    if (asset !== null) open(asset);
    else if (dialog.open) dialog.close();
  }
  window.addEventListener('popstate', readAddress);
  readAddress();
}
