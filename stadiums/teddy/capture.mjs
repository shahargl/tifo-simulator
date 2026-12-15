// Refresh the public source geometry only. No account, availability or sales data.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
const dir = new URL('./reference/', import.meta.url);
mkdirSync(dir, {recursive: true});
const get = async url => {
  const res = await fetch(url);
  if (!res.ok) throw Error(`${res.status}: ${url}`);
  return res.json();
};
const event = await get('https://vivenu.com/api/public/events/6acb4288cc502c67bb4fca48');
const loader = await (await fetch('https://seatmap.vivenu.com/js/init.js')).text();
const version = loader.match(/"(\d+\.\d+\.\d+)"/)[1];
const resources = await get(`https://seatmap.vivenu.com/api/public/event/${event.seating.eventId}/resources?noCache=false&v=${version}`);
const raw = await get('https://seatmap.vivenu.com' + resources.urls.seatMap);
if (raw.seatMapId !== '661e3f0ba1c89cf35da22622') throw Error('Unexpected venue map');
writeFileSync(new URL('event_map.json.gz', dir), gzipSync(JSON.stringify(raw), {level: 9}));
const osm = process.argv[2] ? JSON.parse(readFileSync(process.argv[2],'utf8')) :
  await get('https://api.openstreetmap.org/api/0.6/map.json?bbox=35.186,31.7475,35.195,31.755');
const nodes = new Map(osm.elements.filter(e => e.type === 'node').map(e => [e.id,{lat:e.lat,lon:e.lon}]));
const elements = osm.elements.filter(e => e.type === 'way' && (e.tags?.building || [36273995,990706290].includes(e.id)))
  .map(({id,type,tags,nodes:ids}) => ({id,type,tags,geometry:ids.map(i=>nodes.get(i))}));
writeFileSync(new URL('osm_teddy.json',dir), JSON.stringify({copyright:osm.copyright,elements}));
