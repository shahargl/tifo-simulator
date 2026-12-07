"""Pick artwork, a fabric swatch and an optional reference from a local photo.

    tools/.venv/bin/python tools/asset-library/pick.py PHOTO [--kind shirt] [--id ID] [--name NAME]

Click the four artwork corners in TL, TR, BR, BL order, then click plain fabric.
For a reference rectangle click its two opposite corners (both pixels included).
Fit / zoom and scroll to inspect details. Review the selection and click Import.
The photo stays on this machine; only the companion `asset.py import` writes assets.
Use --no-browser to open the printed loopback URL yourself. Ctrl+C ends the session.
"""
import argparse
import hashlib
import json
import re
import secrets
import subprocess
import sys
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import cv2
import numpy as np


HERE = Path(__file__).resolve().parent
KINDS = ("shirt", "scarf", "hat", "flag", "banner")


def points(value, count, width, height):
    if not isinstance(value, list) or len(value) != count:
        raise ValueError(f"Expected {count} image point(s).")
    for p in value:
        if (not isinstance(p, list) or len(p) != 2 or not all(type(v) is int for v in p)
                or not (0 <= p[0] < width and 0 <= p[1] < height)):
            raise ValueError("A selected point is outside the source photo.")
    return value


def artwork(value, width, height):
    q = points(value, 4, width, height)
    for i, a in enumerate(q):
        b, c = q[(i + 1) % 4], q[(i + 2) % 4]
        if (b[0]-a[0]) * (c[1]-b[1]) <= (b[1]-a[1]) * (c[0]-b[0]):
            raise ValueError("Pick a convex outline clockwise: TL, TR, BR, BL.")
    return q


def geometry_preview(image, quad):
    """Small, perspective-correct crop for review; never persisted as an asset."""
    src = np.float32(quad)
    edges = np.linalg.norm(src - np.roll(src, -1, axis=0), axis=1)
    w, h = (round((edges[i] + edges[i+2]) / 2) + 1 for i in (0, 1))
    scale = min(1, 320 / max(w, h))
    w, h = max(2, round(w * scale)), max(2, round(h * scale))
    dst = np.float32([[0, 0], [w-1, 0], [w-1, h-1], [0, h-1]])
    return cv2.warpPerspective(image, cv2.getPerspectiveTransform(src, dst), (w, h))


def import_command(image_path, selection, width, height):
    if not isinstance(selection, dict):
        raise ValueError("Invalid selection.")
    quad = artwork(selection.get("quad"), width, height)
    swatch = points([selection.get("swatch")], 1, width, height)[0]
    reference = selection.get("reference")
    if reference is not None:
        if (not isinstance(reference, list) or len(reference) != 4
                or not all(type(v) is int for v in reference)
                or not (0 <= reference[0] < reference[2] <= width
                        and 0 <= reference[1] < reference[3] <= height)):
            raise ValueError("Invalid reference rectangle.")
    fields = {k: selection.get(k, "") for k in
              ("id", "kind", "name", "side", "notes", "extract", "provenance", "rights")}
    if not all(isinstance(v, str) and "\0" not in v for v in fields.values()):
        raise ValueError("Invalid asset details.")
    if not fields["id"].strip() or not fields["name"].strip() or fields["kind"] not in KINDS:
        raise ValueError("Enter an ID, a name and a supported kind.")
    # One argv element per option/value, no shell. '=value' also permits notes starting with '-'.
    cmd = [sys.executable, "asset.py", "import", str(image_path)]
    cmd += [f"--{k}={v}" for k, v in fields.items() if v]
    csv = lambda values: ",".join(map(str, values))
    cmd += ["--quad", ";".join(csv(p) for p in quad), "--swatch", csv(swatch)]
    if reference is not None:
        cmd += ["--reference", csv(reference)]
    return cmd


PAGE = r"""<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Asset crop picker</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#142026;color:#edf4f5;font:15px/1.45 system-ui,sans-serif}
header,main{padding:12px 18px}header{border-bottom:1px solid #435058}h1,h2,p{margin:0}h1{font-size:20px}h2{font-size:16px}
main{display:grid;grid-template-columns:minmax(0,1fr) minmax(260px,310px);gap:18px}section,aside{min-width:0}
.row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:8px 0}
button,input,textarea,select{font:inherit;color:inherit;background:#25343b;border:1px solid #58666e;border-radius:4px;padding:4px 8px}
button:not(:disabled){cursor:pointer}button:disabled{opacity:.5}button:hover:not(:disabled){background:#34474f}
button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid #58e3cf}
button[aria-pressed=true],#save{background:#1b645d;border-color:#50c4b8}
#view{height:68vh;overflow:auto;background:#091114;border:1px solid #50636a}
#stage{position:relative;cursor:crosshair;user-select:none}#photo{display:block;width:100%;height:100%;pointer-events:none}
#overlay{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.tag{position:absolute;pointer-events:none;transform:translate(5px,-100%);font:700 11px/1.3 system-ui;background:#071215;color:white;padding:1px 3px;border-radius:2px}
.tag:before{content:"";position:absolute;left:-9px;bottom:-4px;width:6px;height:6px;border:1px solid black;border-radius:50%;background:#59ffcb}
#prompt{min-height:1.55em;color:#8ef7da;font-weight:600}.sub,small{color:#b1c2c8}
aside label{display:block;margin:6px 0}aside input,aside textarea,aside select{display:block;width:100%;margin-top:2px}
#preview{display:block;max-height:140px;max-width:100%;margin:6px 0;object-fit:contain}
#preview[hidden]{display:none}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.5 ui-monospace,monospace}
#chip{display:inline-block;width:16px;height:16px;border:1px solid #fff;vertical-align:middle}
#result{white-space:pre-wrap;overflow-wrap:anywhere}#save{margin-top:5px}
@media(max-width:780px){main{grid-template-columns:1fr}#view{height:52vh}}
</style>
<header><h1>Asset crop picker</h1><span id="source" class="sub"></span></header>
<main><section>
<div class="row"><button id="fit">Fit</button><button id="minus" aria-label="Zoom out">−</button>
<button id="plus" aria-label="Zoom in">+</button><button id="actual">100%</button>
<small id="zoom"></small><small>· Scroll to pan when zoomed in.</small></div>
<div class="row"><button id="quad">Artwork</button><button id="swatch">Fabric</button>
<button id="ref">Reference (optional)</button><button id="undo">Undo</button><button id="reset">Reset picks</button></div>
<p id="prompt" aria-live="polite"></p>
<div id="view"><div id="stage"><img id="photo" alt="Source photo" draggable="false"><svg id="overlay" preserveAspectRatio="none"></svg></div></div>
<small>Click artwork corners as the design should read: top left → top right → bottom right → bottom left.
Then sample solid fabric away from print, shadows and highlights.</small>
</section><aside><h2>Review import</h2>
<img id="preview" alt="Rectified artwork selection before background extraction" hidden>
<pre id="details"></pre><span id="chip" hidden></span> <small id="color"></small>
<div><button id="clear" hidden>Use default reference</button></div>
<form id="form"><label>Name<input id="name" required></label><label>Asset ID<input id="id" required pattern="[a-z0-9]+(?:\x2d[a-z0-9]+)*" title="Lowercase letters and digits, separated by hyphens"></label>
<label>Kind<select id="kind"></select></label><label>Side<input id="side" placeholder="Importer default"></label>
<label>Extraction<select id="extract"><option value="panel">Whole panel (keep fabric)</option><option value="ink">Print on plain fabric (remove background)</option></select></label>
<label>Source / photo credit<input id="provenance" placeholder="User-supplied photograph"></label>
<label>Usage rights<input id="rights" placeholder="Unspecified"></label>
<label>Notes (optional)<textarea id="notes" rows="2"></textarea></label>
<button id="save" type="submit" disabled>Import asset</button></form>
<p id="result" role="status"></p></aside></main>
<script>
'use strict';
const $ = id => document.getElementById(id);
const labels = ['TL','TR','BR','BL'], view=$('view'), stage=$('stage'), photo=$('photo');
const empty = () => ({quad:[],swatch:null,ref:[],mode:'quad'});
let s=empty(), history=[], w=0,h=0,scale=1, fitting=true, busy=false, previewKey='';
function checkpoint(){history.push(structuredClone(s))}
function reference(){
  if(s.ref.length!==2)return null;
  const [[a,b],[c,d]]=s.ref;
  return [Math.min(a,c),Math.min(b,d),Math.max(a,c)+1,Math.max(b,d)+1];
}
function validQuad(){
  return s.quad.length===4 && s.quad.every(([x,y],i)=>{
    const [u,v]=s.quad[(i+1)%4],[j,k]=s.quad[(i+2)%4];
    return (u-x)*(k-v)>(v-y)*(j-u);
  });
}
function mark(p,text){
  const tag=document.createElement('span'); tag.className='tag'; tag.textContent=text;
  tag.style.left=`${(p[0]+.5)/w*100}%`; tag.style.top=`${(p[1]+.5)/h*100}%`; stage.append(tag);
}
function updateSwatch(){
  $('chip').style.display=s.swatch?'inline-block':'none';
  if(!s.swatch){$('color').textContent='';return}
  // Match the importer's per-channel median over a clipped 5 × 5 neighbourhood.
  const [x,y]=s.swatch, l=Math.max(0,x-2),t=Math.max(0,y-2);
  const sw=Math.min(w,x+3)-l, sh=Math.min(h,y+3)-t;
  const sample=document.createElement('canvas'); sample.width=sw; sample.height=sh;
  const ctx=sample.getContext('2d'); ctx.drawImage(photo,l,t,sw,sh,0,0,sw,sh);
  const rgba=ctx.getImageData(0,0,sw,sh).data;
  const hex='#'+[0,1,2].map(c=>{
    const values=Array.from({length:sw*sh},(_,i)=>rgba[4*i+c]).sort((a,b)=>a-b);
    const mid=values.length>>1;
    return Math.floor((values[mid]+values[(values.length-1)>>1])/2).toString(16).padStart(2,'0');
  }).join('');
  $('chip').style.background=hex;$('color').textContent=`${hex} · fabric sample`;
}
function draw(){
  const valid=validQuad(), rect=reference();
  const covers=!rect||s.quad.every(([x,y])=>x>=rect[0]&&y>=rect[1]&&x<rect[2]&&y<rect[3]);
  const prompts={quad:`Click artwork corner ${labels[s.quad.length]}.`,swatch:'Click one point on solid fabric.',
    ref:s.ref.length?'Click the opposite corner; include the entire artwork.':'Click one corner of a reference crop around the artwork.',
    done:'Review the selection. Add a reference if needed, then import.'};
  $('prompt').textContent=s.quad.length===4&&!valid?'Invalid outline. Undo and pick the corners clockwise: TL, TR, BR, BL.':
    !covers?'Reference must contain the entire artwork. Repick it or use the default.':prompts[s.mode];
  for(const key of ['quad','swatch','ref']) $(key).setAttribute('aria-pressed',String(s.mode===key));
  $('undo').disabled=!history.length; $('clear').hidden=!s.ref.length && s.mode!=='ref';
  const coords=s.quad.map(([x,y])=>`${x+.5},${y+.5}`).join(' ');
  let shapes=coords?`<${s.quad.length===4?'polygon':'polyline'} points="${coords}" fill="${s.quad.length===4?'#62ffcb1c':'none'}" stroke="#62ffcb" stroke-width="2" vector-effect="non-scaling-stroke"/>`:'';
  if(rect) shapes+=`<rect x="${rect[0]}" y="${rect[1]}" width="${rect[2]-rect[0]}" height="${rect[3]-rect[1]}" fill="none" stroke="#ffcc5e" stroke-width="2" stroke-dasharray="6 3" vector-effect="non-scaling-stroke"/>`;
  $('overlay').innerHTML=shapes;
  stage.querySelectorAll('.tag').forEach(e=>e.remove()); s.quad.forEach((p,i)=>mark(p,labels[i]));
  if(s.swatch)mark(s.swatch,'Fabric'); s.ref.forEach((p,i)=>mark(p,`R${i+1}`));
  $('details').textContent=`Artwork: ${s.quad.map((p,i)=>labels[i]+' '+p).join(' · ')||'—'}\nFabric: ${s.swatch||'—'}\nReference: ${rect|| (s.ref.length?'unfinished':'artwork bounds (default)')}`;
  const key=valid?JSON.stringify(s.quad):'';
  if(key!==previewKey){previewKey=key; $('preview').hidden=!key;if(key)$('preview').src='preview?q='+encodeURIComponent(key)}
  updateSwatch();
  $('save').disabled=busy||!valid||!covers||!s.swatch||s.mode!=='done'||!$('id').value.trim()||!$('name').value.trim();
}
function afterEdit(){ $('result').textContent='';draw() }
for(const key of ['quad','swatch','ref']) $(key).onclick=()=>{
  checkpoint();s.mode=key;
  if(key==='quad')s.quad=[];if(key==='swatch')s.swatch=null;
  if(key==='ref'||s.ref.length===1)s.ref=[];
  afterEdit();
};
function next(){return s.quad.length<4?'quad':!s.swatch?'swatch':'done'}
$('clear').onclick=()=>{checkpoint();s.ref=[];s.mode=next();afterEdit()};
$('undo').onclick=()=>{if(history.length){s=history.pop();afterEdit()}};
$('reset').onclick=()=>{checkpoint();s=empty();afterEdit()};
stage.onclick=e=>{
  if(!w||s.mode==='done'||busy)return;
  const r=stage.getBoundingClientRect();
  const p=[Math.min(w-1,Math.max(0,Math.floor((e.clientX-r.left)*w/r.width))),
           Math.min(h-1,Math.max(0,Math.floor((e.clientY-r.top)*h/r.height)))];
  checkpoint();
  if(s.mode==='quad'){s.quad.push(p);s.mode=next()}
  else if(s.mode==='swatch'){s.swatch=p;s.mode=next()}
  else{s.ref.push(p);if(s.ref.length===2)s.mode=next()}
  afterEdit();
};
function resize(n,fit=false){
  if(!w)return;
  const x=(view.scrollLeft+view.clientWidth/2)/scale,y=(view.scrollTop+view.clientHeight/2)/scale;
  fitting=fit;scale=fit?Math.min(view.clientWidth/w,view.clientHeight/h):Math.max(.01,Math.min(16,n));
  stage.style.width=`${w*scale}px`;stage.style.height=`${h*scale}px`;
  view.scrollLeft=fit?0:x*scale-view.clientWidth/2;view.scrollTop=fit?0:y*scale-view.clientHeight/2;
  $('zoom').textContent=`${Math.round(scale*100)}%`;
}
$('fit').onclick=()=>resize(0,true);$('actual').onclick=()=>resize(1);
$('plus').onclick=()=>resize(scale*1.5);$('minus').onclick=()=>resize(scale/1.5);
new ResizeObserver(()=>{if(fitting)resize(0,true)}).observe(view);
$('form').oninput=afterEdit;
$('form').onsubmit=async e=>{
  e.preventDefault();if($('save').disabled)return;
  const data={quad:s.quad,swatch:s.swatch,reference:reference()};
  for(const k of ['id','name','kind','notes','side','extract','provenance','rights'])data[k]=$(k).value;
  busy=true;draw();$('result').textContent='Importing…';
  try{
    const r=await fetch('import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    const out=await r.json();$('result').textContent=(r.ok?`Imported ${data.id}. `:'Import failed: ')+out.message;
  }catch(err){$('result').textContent='Could not reach the local picker: '+err.message}
  finally{busy=false;draw()}
};
async function init(){
  const cfg=await (await fetch('info')).json();
  for(const k of cfg.kinds)$('kind').add(new Option(k,k));
  for(const k of ['id','name','kind','notes','side','extract','provenance','rights'])$(k).value=cfg[k];
  photo.src='source.png';await photo.decode();w=photo.naturalWidth;h=photo.naturalHeight;
  $('source').textContent=`${cfg.file} · ${w} × ${h} original file pixels · local session`;
  $('overlay').setAttribute('viewBox',`0 0 ${w} ${h}`);resize(0,true);draw();
}
init().catch(err=>{$('prompt').textContent='Could not load the source: '+err.message});
</script></html>"""


def make_server(path, metadata):
    raw = path.read_bytes()
    image = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION) if raw else None
    if image is None:
        raise ValueError(f"Could not decode image: {path}")
    height, width = image.shape[:2]
    digest = hashlib.sha256(raw).digest()
    # Browser decoders can apply EXIF orientation. Supply a lossless, metadata-free view instead.
    encoded = cv2.imencode(".png", image)[1].tobytes()
    prefix = f"/{secrets.token_urlsafe(24)}/"

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def send(self, code, body, content_type):
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
            self.end_headers()
            self.wfile.write(body)

        def json(self, code, data):
            self.send(code, json.dumps(data).encode(), "application/json")

        def endpoint(self):
            parts = urlsplit(self.path)
            if self.headers.get("Host") == host and parts.path.startswith(prefix):
                return parts.path[len(prefix):]
            return None

        def do_GET(self):
            endpoint = self.endpoint()
            if endpoint == "":
                self.send(200, PAGE.encode(), "text/html; charset=utf-8")
            elif endpoint == "info":
                self.json(200, {**metadata, "kinds": KINDS, "file": path.name})
            elif endpoint == "source.png":
                self.send(200, encoded, "image/png")
            elif endpoint == "preview":
                try:
                    q = json.loads(parse_qs(urlsplit(self.path).query)["q"][0])
                    thumb = geometry_preview(image, artwork(q, width, height))
                    self.send(200, cv2.imencode(".png", thumb)[1].tobytes(), "image/png")
                except (KeyError, ValueError) as e:
                    self.json(400, {"message": str(e)})
            else:
                self.send_error(404)

        def do_POST(self):
            if self.endpoint() != "import" or self.headers.get("Origin") != f"http://{host}":
                self.send_error(403)
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if self.headers.get_content_type() != "application/json" or not 0 < length <= 65536:
                    raise ValueError("Expected a JSON selection of at most 64 KiB.")
                cmd = import_command(path, json.loads(self.rfile.read(length)), width, height)
                with path.open("rb") as f:
                    if hashlib.file_digest(f, "sha256").digest() != digest:
                        raise ValueError("Source file changed while picking. Reopen it before importing.")
                result = subprocess.run(cmd, cwd=HERE, capture_output=True, text=True)
                message = "\n".join(s.strip() for s in (result.stdout, result.stderr) if s.strip())
                self.json(200 if result.returncode == 0 else 400, {"message": message})
            except (ValueError, OSError) as e:
                self.json(400, {"message": str(e)})

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    host = f"127.0.0.1:{server.server_port}"
    return server, f"http://{host}{prefix}"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("image", type=Path)
    parser.add_argument("--id")
    parser.add_argument("--kind", choices=KINDS, default="shirt")
    parser.add_argument("--name")
    parser.add_argument("--side", default="front")
    parser.add_argument("--extract", choices=("panel", "ink"), default="panel")
    parser.add_argument("--provenance", default="")
    parser.add_argument("--rights", default="")
    parser.add_argument("--notes", default="")
    parser.add_argument("--no-browser", action="store_true", help="only print the local URL")
    args = parser.parse_args()
    path = args.image.expanduser().resolve()
    defaults = {"id": args.id or re.sub(r"[^a-z0-9]+", "-", path.stem.lower()).strip("-"),
                "name": args.name or path.stem, "kind": args.kind, "side": args.side, "notes": args.notes,
                "extract": args.extract, "provenance": args.provenance, "rights": args.rights}
    try:
        server, url = make_server(path, defaults)
    except (ValueError, OSError, cv2.error) as e:
        parser.exit(1, f"Picker: {e}\n")
    with server:
        print(f"Asset picker: {url}\nCtrl+C to stop.", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
