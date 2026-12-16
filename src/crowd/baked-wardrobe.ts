import {TextureLoader} from 'three';
import {buildOutfitAtlas,CLUB_OUTFITS,configureOutfitTexture,OUTFITS,type OutfitAtlas} from './outfits';
import {loadSupporterShirts} from './supporter-shirts';
import layout from './generated/wardrobe.json';
import sheetUrl from './generated/wardrobe.png?url';

export async function loadWardrobe():Promise<{atlas:OutfitAtlas;names:Map<string,string>}> {
  const names=new Map(Object.entries(layout.names));
  try {
    const texture=configureOutfitTexture(await new TextureLoader().loadAsync(sheetUrl));
    texture.userData.tiles=layout.tiles;
    return {names,atlas:{texture,tiles:new Map(Object.entries(layout.tiles)),sleeves:new Float32Array(layout.sleeves),
      cols:layout.cols,rows:layout.rows}};
  } catch(error) {
    console.warn('Baked crowd wardrobe unavailable; rebuilding from individual garments.',error);
    const outfits=[...OUTFITS,...await loadSupporterShirts(),...CLUB_OUTFITS];
    const atlas=buildOutfitAtlas(outfits,true);
    atlas.texture.userData.tiles=Object.fromEntries(atlas.tiles);
    return {atlas,names:new Map(outfits.map(o=>[o.id,o.name]))};
  }
}
