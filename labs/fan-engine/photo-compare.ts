/** Local-only comparison: the chosen image is never sent anywhere or used by WebGL. */
export function attachPhotoCompare(reset:()=>void) {
  const file=document.querySelector<HTMLInputElement>('#reference-file')!;
  const range=document.querySelector<HTMLInputElement>('#wipe')!;
  const image=document.querySelector<HTMLImageElement>('#source-image')!;
  const line=document.querySelector<HTMLElement>('#wipe-line')!;
  const note=document.querySelector<HTMLElement>('#photo-note')!;
  let url='',visible=false;
  const sync=()=>{
    const show=visible && !!url && Number(range.value)>0;
    image.hidden=line.hidden=!show;range.disabled=!url;
    image.style.clipPath=`inset(0 ${100-Number(range.value)}% 0 0)`;
    line.style.left=`${range.value}%`;
  };
  file.onchange=async()=>{
    const f=file.files?.[0];if (!f) return;
    const next=URL.createObjectURL(f);
    const check=new Image();check.src=next;
    try {
      await check.decode();
      if (Math.abs(check.width/check.height-2048/932)>.02) throw Error('Choose the uncropped panoramic reference.');
      if (url) URL.revokeObjectURL(url);
      url=next;image.src=url;range.value='50';reset();sync();
      note.textContent='Photo on left · 3D on right';
    } catch (e) {
      URL.revokeObjectURL(next);
      note.textContent=e instanceof Error?e.message:'Could not read the image.';
    }
    file.value='';
  };
  range.oninput=()=>{if (Number(range.value)>0) reset();sync();};
  window.addEventListener('pagehide',e=>{if (!e.persisted && url) URL.revokeObjectURL(url);});
  return {
    show(active:boolean){visible=active;document.body.classList.toggle('photo',active);sync();},
    orbit(){if (visible && Number(range.value)>0) {range.value='0';sync();}},
  };
}
