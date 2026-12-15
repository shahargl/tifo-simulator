import {SRGBColorSpace,Texture,TextureLoader} from 'three';

/** Match fixtures load only the prepared face, never the gallery or research photos. */
export async function prepareClothPrint(id:string) {
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))throw Error('Invalid cloth ID');
  const root=`/asset-library/${id}/`, response=await fetch(root+'mount.json');
  if(!response.ok)throw Error(`Missing cloth descriptor for ${id}: ${response.status}`);
  const {id:returned,artwork,width,height,name,hoist}=await response.json();
  if(returned!==id || typeof artwork!=='string' || !artwork.startsWith(root) ||
      !/^artwork-[a-f0-9]+\.png$/.test(artwork.slice(root.length)) ||
      !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width<1 || height<1)
    throw Error(`Invalid cloth descriptor for ${id}`);
  const texture=new Texture();
  const print={texture,aspect:width/height,name:typeof name==='string' && name.trim() ? name : id,
    hoist:hoist==='right'?'right' as const:'left' as const};
  // The mount and the shader's texture identity are known before downloading artwork.
  async function hydrate() {
    texture.copy(await new TextureLoader().loadAsync(artwork));
    texture.colorSpace=SRGBColorSpace;
    texture.anisotropy=4;
    return print;
  }
  return {print,hydrate};
}

export async function loadClothPrint(id:string) {
  return (await prepareClothPrint(id)).hydrate();
}
