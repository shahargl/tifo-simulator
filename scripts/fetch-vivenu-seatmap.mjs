#!/usr/bin/env node
// Offline copy of a vivenu-hosted seat map (used by tickets.leaan.net).
//
// usage: node scripts/fetch-vivenu-seatmap.mjs <publicEventId> <outDir>
//   publicEventId: the id in https://vivenu.com/api/public/events/<id>
//                  (visible in the event page's network calls / __NEXT_DATA__)
//
// Writes into <outDir>:
//   event.json            public event (categories, prices, seating ids)
//   resources.json        seat map resource index (background image, map url)
//   event_map.json        full labelled seat map: sections → groups → rows → seats
//   map_overrides.json    per-event seat→category overrides
//   seatmap_full.svg      rendered seat map (every seat a circle)
//   seatmap_sections.svg  section outlines only
//   background.jpg        the venue artwork the map is drawn over
//   capture.json          when/what was fetched
import fs from 'node:fs';
import path from 'node:path';

const [eventId, outDir] = process.argv.slice(2);
if (!eventId || !outDir) {
  console.error('usage: fetch-vivenu-seatmap.mjs <publicEventId> <outDir>');
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });
const UA = { 'User-Agent': 'Mozilla/5.0 (tifo-simulator research)', Origin: 'https://tickets.leaan.net' };
const SEATING = 'https://seatmap.vivenu.com';
const get = async (url, as = 'json') => {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${r.status} ${url}: ${(await r.text()).slice(0, 200)}`);
  return as === 'json' ? r.json() : Buffer.from(await r.arrayBuffer());
};
const save = (name, data) => fs.writeFileSync(path.join(outDir, name), typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));

const event = await get(`https://vivenu.com/api/public/events/${eventId}`);
save('event.json', event);
const { eventId: seatingEventId, seatMapId, revisionId } = event.seating ?? {};
if (!seatingEventId) throw new Error('event has no seating');

// The resources endpoint insists on the loader's version string.
const init = (await get(`${SEATING}/js/init.js`, 'buf')).toString('utf8');
const version = init.match(/"(\d+\.\d+\.\d+)"/)?.[1];
const resources = await get(`${SEATING}/api/public/event/${seatingEventId}/resources?noCache=false&v=${version}`);
save('resources.json', resources);

save('event_map.json', await get(SEATING + resources.urls.seatMap));
save('map_overrides.json', await get(SEATING + resources.urls.overrides));
const svgBase = `${SEATING}/api/seatmap/${seatMapId}/svg?theme=light&excludeHiddenLayers=true`;
save('seatmap_full.svg', await get(`${svgBase}&hideSeatsInSection=false&hideSections=false`, 'buf'));
save('seatmap_sections.svg', await get(`${svgBase}&hideSeatsInSection=true`, 'buf'));
if (resources.images?.[0]?.url) save('background.jpg', await get(resources.images[0].url, 'buf'));

save('capture.json', JSON.stringify({ fetchedAt: new Date().toISOString(), eventId, seatingEventId, seatMapId, revisionId, loaderVersion: version, mapUpdatedAt: resources.mapPreview?.updatedAt }, null, 1));
console.log(`saved seat map ${seatMapId} (event ${seatingEventId}, loader ${version}) → ${outDir}`);
