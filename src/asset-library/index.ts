import './library.css';
import {hasModel, readCatalog, type Asset} from './catalog';
import {imageFigure} from './image';
import {selectInURL} from './link';
import {isSupporterShirt} from '../crowd/supporter-shirts';
import type {AssetViewer} from './preview';
export {assetViewURL} from './link';

const label = (kind: string) => kind.charAt(0).toUpperCase() + kind.slice(1);

type Inventory={assets:Asset[];aliases:Map<string,string>};
export function initAssetLibrary(extend:(curated:Asset[])=>Inventory|Promise<Inventory> =
  async curated=>(await import('./inventory')).extendCatalog(curated)) {
  const dialog = document.querySelector<HTMLDialogElement>('#asset-library')!;
  const within = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>(`#${id}`)!;
  const opener = document.querySelector<HTMLButtonElement>('#open-assets')!;
  const kind = within<HTMLSelectElement>('asset-kind');
  const search=within<HTMLInputElement>('asset-search');
  const list = within('asset-list');
  const status = within('asset-status');
  const retry = within<HTMLButtonElement>('asset-retry');
  const linkField = within<HTMLInputElement>('asset-link');
  const copyStatus = within('asset-copy-status');
  const detail = within('asset-detail');
  const zoom = within<HTMLSelectElement>('asset-zoom');
  const texture = within<HTMLDetailsElement>('asset-texture');
  const template = within('asset-template');
  const research=within<HTMLDetailsElement>('asset-research'),photos=within('asset-photos');
  let catalog: Asset[] | undefined;
  const unprepared=new Set<string>();
  let aliases=new Map<string,string>();
  const searchText=new Map<string,string>();
  let loading = false;
  let selected = '';
  let shown: Asset | undefined;
  let figures: ReturnType<typeof imageFigure>[] = [];
  const modelPanel=within('asset-model'), referencePanel=within('asset-reference-panel');
  const modelButton=within<HTMLButtonElement>('asset-view-model'),sourceButton=within('asset-view-source');
  const previewRetry=within('asset-preview-retry');
  let viewer:AssetViewer|undefined,revision=0;
  function releasePreview(){revision++;viewer?.dispose();viewer=undefined;}
  function renderPhotos(){
    if(!research.open||referencePanel.hidden||!shown?.photos||photos.childElementCount)return;
    for(const photo of shown.photos){
      const local=import.meta.env.DEV && photo.path ? `/asset-sources/web/${photo.path}` : '';
      const f=imageFigure(label(photo.view),[photo.credit,photo.rights].filter(Boolean).join(' · '),
        local||photo.url,undefined,{lazy:true,fallback:local?photo.url:undefined});
      const credit=f.figure.querySelector('figcaption')!,links=document.createElement('div');
      links.className='al-photo-links';
      for(const [text,href] of [['Original image',photo.url],['Source page',photo.page]]){
        if(!/^https?:\/\//i.test(href))continue;
        const a=document.createElement('a');a.textContent=text;a.href=href;a.target='_blank';a.rel='noopener noreferrer';links.append(a);
      }
      credit.append(links);photos.append(f.figure);figures.push(f);f.setZoom(Number(zoom.value));
    }
  }
  research.ontoggle=renderPhotos;
  function referenceFigures(asset:Asset){
    const comparison=within('asset-comparison');
    if(!comparison.childElementCount && asset.reference && asset.artwork){
      const pair=asset.method==='standard-artwork' ? [
        imageFigure('National flag artwork','Original flat design, used unchanged on the stadium cloth.',asset.artwork),
      ] : [
        imageFigure('Source photograph','Observed crop, including perspective, lighting and folds.',asset.reference),
        imageFigure('Extracted artwork',`Rectified ${asset.side} artwork on the sampled base colour.`,asset.artwork,asset.baseColor),
      ];
      comparison.replaceChildren(...pair.map(f=>f.figure));figures.push(...pair);
    }
    renderPhotos();
  }
  async function display(source:boolean){
    const asset=shown;if(!asset||!dialog.open)return;
    const request=++revision;
    modelButton.setAttribute('aria-pressed',String(!source));sourceButton.setAttribute('aria-pressed',String(source));
    modelPanel.hidden=source;referencePanel.hidden=!source;previewRetry.hidden=true;
    if(source){releasePreview();referenceFigures(asset);return;}
    const status=within('asset-model-status');
    status.hidden=false;status.textContent='Loading simulated asset…';
    within<HTMLFieldSetElement>('asset-model-tools').disabled=true;
    try {
      const {createAssetViewer}=await import('./preview');
      if(request!==revision)return;
      viewer??=createAssetViewer(modelPanel);
      await viewer.show(asset,new URL(location.href).searchParams.get('assetPose'));
    }catch{
      if(request!==revision)return;
      status.textContent='3D preview unavailable. Open Source & artwork to inspect the images.';
      previewRetry.hidden=false;
    }
  }
  function changeView(source:boolean){
    if(source===modelPanel.hidden)return;
    const url=new URL(location.href);
    if(source)url.searchParams.set('assetView','source');else url.searchParams.delete('assetView');
    url.searchParams.delete('assetPose');history.replaceState(history.state,'',url);
    linkField.hidden=true;copyStatus.textContent='';void display(source);
  }
  sourceButton.onclick=()=>changeView(true);modelButton.onclick=()=>changeView(false);
  previewRetry.onclick=()=>void display(false);

  function writeSelection(id: string | null) {
    const url = selectInURL(new URL(location.href), id);
    if (url.href !== location.href) history.replaceState(history.state, '', url.href);
    linkField.hidden = true;
    copyStatus.textContent = '';
  }
  within('asset-copy').onclick = async () => {
    const share=new URL(location.href),pose=viewer?.snapshot();
    if(pose&&!modelPanel.hidden)share.searchParams.set('assetPose',pose);
    const url = share.href;
    if(url!==location.href)history.replaceState(history.state,'',url);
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
  function shirtTexture(a:Asset){
    return a.texture ?? (a.wearable==='shirt'&&isSupporterShirt(a.id)?`/supporter-wear/shirts/${a.id}.png`:undefined);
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
    shown = asset;
    within('asset-name').textContent = asset.name;
    const study=!!(asset.artwork&&asset.reference);
    within('asset-class').textContent = `${label(asset.kind)} · 3D model`;
    within('asset-base').parentElement!.hidden=!study;
    within('asset-swatch').style.backgroundColor = asset.baseColor;
    within('asset-base').textContent = asset.baseColor;
    const n=asset.photos?.length??0;
    within('asset-size').textContent = study ? `${asset.method==='standard-artwork'?'Source artwork':`Rectified ${asset.side}`}: ${asset.width} × ${asset.height} px` :
      n ? `${n} source photograph${n===1?'':'s'}` : '';
    within('asset-notes').textContent = asset.notes;
    within('asset-source').textContent = [asset.provenance,asset.rights].filter(s=>typeof s==='string' && s!=='Unspecified').join(' · ');
    within('asset-capo-link').hidden = !['uh-itanu-capo','uh-twin-crest-home-rail'].includes(asset.id);
    within('asset-rail-link').hidden = !['uh-long-devil-wordmark','one-hundred-percent-anti-maccabi',
      'ussishkin-hebrew-rail','yaldei-hasatan-rail'].includes(asset.id);
    within('asset-wear-link').hidden = !(asset.kind === 'shirt' && isSupporterShirt(asset.id));
    figures=[];within('asset-comparison').replaceChildren();
    photos.replaceChildren();research.hidden=!n;research.open=!!n&&!study;
    research.querySelector('summary')!.textContent=`Reference photographs (${n})`;
    sourceButton.textContent=study?'Source & artwork':'Source photos';
    zoom.value = '0';
    template.replaceChildren();
    texture.open = false;
    texture.hidden = !(asset.kind === 'shirt' && shirtTexture(asset));
    texture.querySelector('summary')!.textContent=study?'Inspect the shirt texture template':'Inspect the stadium shirt wrap';
    void display(new URL(location.href).searchParams.get('assetView')==='source');
  }
  texture.ontoggle = () => {
    if (!texture.open || !shown || template.childElementCount) return;
    const path=shirtTexture(shown);if(!path)return;
    const f = imageFigure(shown.reference?'Shirt texture template':'Stadium shirt wrap',
      'Texture used for mapping a shirt, not a photograph or additional source detail.', path);
    f.setZoom(Number(zoom.value));
    figures.push(f);
    template.append(f.figure);
  };
  zoom.onchange = () => figures.forEach(f => f.setZoom(Number(zoom.value)));

  function browse(reason:'address'|'kind'|'search'='address') {
    const tokens=search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const matches = (catalog ?? []).filter(asset => (!kind.value || asset.kind === kind.value) &&
      tokens.every(term=>searchText.get(asset.id)?.includes(term)));
    const total=catalog?.length??0;
    within('asset-match-count').textContent=!matches.length ? 'No matching 3D models' :
      matches.length===total ? `${total} 3D models` : `${matches.length} of ${total} 3D models`;
    list.replaceChildren(...matches.map(asset => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.asset = asset.id;
      if(shown===asset)button.setAttribute('aria-current','true');
      const name = document.createElement('span');
      name.textContent = asset.name;
      const category = document.createElement('small');
      category.textContent = label(asset.kind);
      button.append(name, category);
      button.onclick = () => {if(shown!==asset)show(asset);};
      item.append(button);
      return item;
    }));
    // Filtering the list is not a request to unload or switch the model.
    // Enter (or a result click) commits the search, even on a touch keyboard.
    if(reason==='search')return;
    const canonical=aliases.get(selected);
    if(canonical && canonical!==selected){
      selected=canonical;
      const url=new URL(location.href);url.searchParams.set('asset',canonical);history.replaceState(history.state,'',url);
    }
    const landing=reason==='address'&&!selected?matches.find(a=>a.id==='hapo-hell-2019'):undefined;
    const match = matches.find(a=>a.id===selected) ?? landing ?? ((!selected||reason==='kind')?matches[0]:undefined);
    if (match) { if(reason==='address'||match!==shown)show(match);return; }
    detail.hidden = true;
    releasePreview();shown=undefined;
    if(reason==='kind'){selected='';writeSelection('');}
    if(unprepared.has(selected))announce('This item has no 3D model yet. Choose a model from the list.');
    else if (selected) announce(`Asset “${selected}” was not found. Choose a model from the list.`);
    else announce(catalog?.length ? 'Choose a 3D model from the list.' : 'No 3D models have been prepared yet.');
  }
  search.oninput=()=>browse('search');
  search.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing){e.preventDefault();list.querySelector<HTMLButtonElement>('button')?.click();}
  };
  kind.onchange=()=>browse('kind');

  async function load() {
    if (loading) return;
    loading = true;
    retry.hidden = true;
    announce('Loading asset catalog…');
    try {
      const response = await fetch('/asset-library/catalog.json');
      if (!response.ok) throw new Error(`Catalog returned ${response.status}`);
      const inventory=await extend(readCatalog(await response.json()));
      catalog=inventory.assets.filter(hasModel);
      for(const a of inventory.assets)if(!hasModel(a))unprepared.add(a.id);
      aliases=inventory.aliases;
      for(const a of catalog)searchText.set(a.id,`${a.name} ${a.id} ${a.kind}`.toLowerCase());
      for(const [alias,id] of aliases)searchText.set(id,`${searchText.get(id)} ${alias}`);
      const allKinds = Array.from(new Set(catalog.map(a=>a.kind))).sort();
      kind.replaceChildren(new Option(`All kinds (${catalog.length})`, ''), ...Array.from(allKinds, k =>
        new Option(`${label(k)} (${catalog!.filter(a => a.kind === k).length})`, k)));
      kind.disabled = false;
      search.disabled=false;
      if (dialog.open) browse();
    } catch {
      announce('The asset catalog could not be loaded. You can retry or return to the simulator.');
      retry.hidden = false;
    } finally { loading = false; }
  }
  retry.onclick = () => void load();
  function open(id?: string) {
    if (id !== undefined) selected=id;
    kind.value=search.value='';
    if (!dialog.open) dialog.showModal();
    writeSelection(selected);
    if (catalog) browse();
    else void load();
  }
  opener.onclick = () => open();
  // Keep the simulator's window-level navigation shortcuts out of the modal.
  // Keyup may still bubble so a key held before opening can be released.
  dialog.addEventListener('keydown', e => {
    e.stopPropagation();
    // A native search field consumes Escape to clear its text first. Keep
    // the modal's close gesture consistent even when a query has no hits.
    if(e.key==='Escape'&&!e.isComposing&&e.target===search){e.preventDefault();dialog.close();}
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    releasePreview();shown=undefined;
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
  return open;
}
