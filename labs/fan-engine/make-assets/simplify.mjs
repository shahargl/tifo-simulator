// Offline only. Keep the surviving source vertex/UV/skin bindings.
import { MeshoptSimplifier as M } from 'meshoptimizer/simplifier';
import { readFileSync } from 'node:fs';
await M.ready;
const {p, f, uv, budget, locked, normal} = JSON.parse(readFileSync(0, 'utf8'));
// A decimator may otherwise remove the sole's lowest point and leave the
// exported character floating a few millimetres above its documented origin.
const y=p.filter((_,i)=>i%3===1);
const low=Math.min(...y), high=Math.max(...y);
const lock=new Uint8Array(y.map((a,i)=>a===low || a===high || locked?.[i] ? 1:0));
const attr=normal ? y.flatMap((_,i)=>[uv[i*2],uv[i*2+1],normal[i*3],normal[i*3+1],normal[i*3+2]]) : uv;
const weights=normal ? [.025,.025,.013,.013,.013] : [.025,.025];
const [out] = M.simplifyWithAttributes(new Uint32Array(f), new Float32Array(p), 3,
  new Float32Array(attr), weights.length, weights, lock, Math.min(budget*3,f.length), .035);
process.stdout.write(JSON.stringify([...out]));
