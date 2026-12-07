import {viewURL, type ViewLink} from '../view-link';

/** The gallery is a layer over a stadium view, not its own route. Only carry its
 * query parameter; let the simulator regenerate all camera and timeline state. */
export function assetViewURL(origin: string, view: ViewLink, current = new URL(location.href)): URL {
  const url = viewURL(origin, view);
  const asset = current.searchParams.get('asset');
  if (asset !== null) {
    url.searchParams.set('asset', asset);
    for (const k of ['assetView','assetPose']) {
      const v=current.searchParams.get(k); if(v!==null)url.searchParams.set(k,v);
    }
  }
  return url;
}

export function selectInURL(url: URL, asset: string | null): URL {
  const next = new URL(url);
  if(asset===null || next.searchParams.get('asset')!==asset){
    next.searchParams.delete('assetPose');next.searchParams.delete('assetView');
  }
  if (asset === null) next.searchParams.delete('asset');
  else next.searchParams.set('asset', asset);
  return next;
}
