import test from 'node:test';
import assert from 'node:assert/strict';
import {readView, viewURL, type ViewLink} from '../src/view-link';

const origin = 'https://stadium.example';
const parse = (s:string) => readView(new URL(s,origin));
test('links round-trip explicit empty crowds, underlying tifo, playback and orbit', () => {
  const state:ViewLink = {
    stadium:'bloomfield',cam:'photo',tifo:'cup-final',light:'night',mode:'tier',crowd:'none',
    pose:[12,3,4,0,1.7,-9,55], time:10.2375,playing:true,clean:true,
  };
  const url=viewURL(origin,state);
  assert.equal(url.origin,origin);assert.equal(url.pathname,'/s/bloomfield/tifos/cup-final');
  assert.deepEqual(readView(url),state);
});
test('a nested view works without query settings, and old and new screenshot links agree', () => {
  assert.deepEqual(parse('/?cam=photo&ui=0'),parse('/s/bloomfield/views/photo/?ui=0'));
  assert.equal(parse('/s/bloomfield/tifos/cup-final').cam,'video');
  assert.equal(parse('/s/bloomfield/views/east?cam=south&tifo=other').cam,'east');
  assert.equal(parse('/s/bloomfield/views/east?cam=south&tifo=other').tifo,'');
  assert.equal(parse('/?tifo=cup-final').cam,'aerial'); // preserve legacy default
});
test('malformed or degenerate values fall back instead of poisoning the camera or asset paths', () => {
  for (const pose of ['1,2,3','1,,0,0,0,0,55','NaN,2,3,0,0,0,45','0,0,0,0,0,0,45','1,2,3,0,0,0,180']) {
    assert.equal(parse(`/?pose=${pose}`).pose,undefined);
  }
  for (const t of ['NaN','-1','Infinity','']) assert.equal(parse(`/?t=${t}`).time,undefined);
  assert.equal(parse('/?t=0').time,0);
  assert.equal(parse('/?stadium=..%2Fetc&tifo=%2E%2E').stadium,'bloomfield');
  assert.equal(parse('/?stadium=..%2Fetc&tifo=%2E%2E').tifo,'');
});

test('the panoramic lens and selected display round-trip independently, including old photo links', () => {
  const legacy=parse('/s/bloomfield/views/photo');
  assert.equal(legacy.tifo,'gate-4-5-streamers');
  const displays:string[]=['',legacy.tifo,'cup-final'];
  for(const cam of ['photo','aerial','north']) for(const tifo of displays){
    const state:ViewLink={...legacy,cam,tifo};
    assert.deepEqual(readView(viewURL(origin,state)),state);
  }
});

test('opening a builder source pauses at the requested frame and retains the actual camera',()=>{
  const state=parse('/s/bloomfield/build/2026-27-r01-vs-beitar__devil?cam=south&t=40&pose=-72,15,0,66,8,1,39&light=night&ui=0&play=1');
  assert.equal(state.builder,true);assert.equal(state.cam,'south');assert.equal(state.time,40);
  assert.equal(state.playing,false);assert.equal(state.clean,false);
  assert.deepEqual(readView(viewURL(origin,state)),state);
  assert.equal(parse('/s/bloomfield/build/source').cam,'video');
});

test('a blank builder route cannot accidentally load an old tifo or restore spectator UI',()=>{
  const blank=parse('/s/bloomfield/build/?tifo=cup-final');
  assert.equal(blank.builder,true);assert.equal(blank.tifo,'');assert.equal(blank.cam,'pitch');
  assert.equal(viewURL(origin,blank).pathname,'/s/bloomfield/build');
  assert.deepEqual(readView(viewURL(origin,{...blank,cam:'south'})),{...blank,cam:'south'});
  assert.equal(parse('/s/bloomfield/views/pitch').builder,undefined);
});
