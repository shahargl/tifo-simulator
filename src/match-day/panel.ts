/** Local photograph overlay for the simulator's existing View panel. */
export function matchPanel(reset:()=>void,toggle:()=>boolean) {
  const get=<E extends HTMLElement>(id:string)=>document.getElementById(id) as E;
  const box=get('photo-tools'),overlay=get('photo-overlay'),note=get('photo-note');
  const file=get<HTMLInputElement>('photo-file'),slider=get<HTMLInputElement>('photo-wipe');
  const label=get('photo-wipe-label'),play=get('photo-play'),button=get('photo-compare');
  const image=overlay.querySelector('img')!,line=overlay.querySelector('i')!;
  let url='',visible=false,seq=0;
  function wipe(v:number){
    slider.value=String(v);overlay.hidden=!visible || !url || v===0;
    image.style.clipPath=`inset(0 ${100-v}% 0 0)`;line.style.left=`${v}%`;
  }
  async function accept(blob:Blob){
    const token=++seq,next=URL.createObjectURL(blob);
    try {
      const tmp=new Image();tmp.src=next;await tmp.decode();
      if(Math.abs(tmp.width/tmp.height-2048/932)>.02) throw Error('Choose the uncropped panoramic photograph.');
      if(token!==seq || !visible){URL.revokeObjectURL(next);return;}
      if(url)URL.revokeObjectURL(url);
      image.src=url=next;reset();label.hidden=false;wipe(50);note.textContent='Photo on left · 3D on right';
    }catch(e){URL.revokeObjectURL(next);throw e;}
  }
  file.onchange=async()=>{if(file.files?.[0])try{await accept(file.files[0]);}catch(e){note.textContent=String(e);}file.value='';};
  button.onclick=async()=>{
    if(url){reset();wipe(overlay.hidden?50:0);return;}
    // The user's own image, if present in ignored local captures. Never fetched
    // on startup, never bundled, and never sent to any external service.
    if(import.meta.env.DEV) {
      try{
        const r=await fetch('/labs/fan-engine/artifacts/comparison/reference.jpg');
        if(r.ok && r.headers.get('content-type')?.startsWith('image/')) {await accept(await r.blob());return;}
      }catch{/* fall through to the local file picker */}
    }
    // A real button remains usable if a browser disallows a delayed file-picker click.
    file.hidden=false;file.click();
  };
  slider.oninput=()=>{reset();wipe(Number(slider.value));};
  get('photo-reset').onclick=reset;
  play.onclick=()=>{wipe(0);play.textContent=toggle()?'Pause':'Play';};
  window.addEventListener('pagehide',e=>{if(!e.persisted&&url)URL.revokeObjectURL(url);});
  return {show(on:boolean,message='Gate 4–5 panoramic lens · current stadium and tifo'){
    box.hidden=!on;visible=on;seq++;wipe(0);label.hidden=!url;
    play.textContent='Play';note.textContent=message;
  },setPlaying(run:boolean){play.textContent=run?'Pause':'Play';},hideOverlay(){wipe(0);}};
}
