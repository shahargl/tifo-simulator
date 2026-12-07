/** Fit both images independently; numbered zoom levels use decoded image
 * dimensions, never the size of the frame or the size of the other image. */
export function imageFigure(title: string, description: string, path: string, baseColor?: string,
  options:{fallback?:string;lazy?:boolean}={}) {
  const figure = document.createElement('figure');
  const heading = document.createElement('h3');
  heading.textContent = title;
  const frame = document.createElement('div');
  frame.className = 'al-frame';
  frame.tabIndex = 0;
  frame.setAttribute('role', 'region');
  frame.setAttribute('aria-label', `${title} image viewport`);
  const stage = document.createElement('div');
  stage.className = 'al-stage';
  const image = new Image();
  image.alt = title;
  image.referrerPolicy='no-referrer';
  if(options.lazy)image.loading='lazy';
  if (baseColor) image.style.backgroundColor = baseColor;
  const dimensions = document.createElement('small');
  const caption = document.createElement('figcaption');
  caption.textContent = description;
  caption.append(dimensions);
  figure.append(heading, frame, caption);
  frame.append(stage);
  stage.append(image);

  let zoom = 0;
  function setZoom(value: number) {
    zoom = value;
    frame.classList.toggle('al-fit', zoom === 0);
    if (!image.naturalWidth) return;
    image.style.width = zoom ? `${image.naturalWidth * zoom}px` : '';
    image.style.imageRendering = zoom > 1 ? 'pixelated' : '';
  }
  image.onload = () => {
    dimensions.textContent = `${image.naturalWidth} × ${image.naturalHeight} native pixels`;
    image.style.setProperty('--al-ratio', String(image.naturalWidth / image.naturalHeight));
    setZoom(zoom);
  };
  let fallback=options.fallback;
  image.onerror = () => {
    if(fallback && stage.isConnected){const next=fallback;fallback=undefined;image.src=next;return;}
    const message = document.createElement('span');
    message.textContent = 'Image unavailable';
    message.setAttribute('role', 'status');
    stage.replaceChildren(message);
  };
  setZoom(0);
  image.src = path;
  return {figure, setZoom};
}
