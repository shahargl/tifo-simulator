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

test('a club view carries its tenant, and a link without one stays as it was', () => {
  const state:ViewLink={stadium:'bloomfield',cam:'aerial',tifo:'',light:'day',mode:'real',playing:false,clean:false};
  assert.equal(viewURL(origin,state).search,'');                    // the default tenant adds nothing
  assert.equal('tenant' in parse('/s/bloomfield/views/aerial'),false);
  const maccabi={...state,tenant:'maccabi'};
  assert.equal(viewURL(origin,maccabi).search,'?tenant=maccabi');
  assert.equal(readView(viewURL(origin,maccabi)).tenant,'maccabi');
  assert.equal(readView(viewURL(origin,{...maccabi,tifo:'x'})).tenant,'maccabi');
  assert.equal(parse('/s/bloomfield/views/aerial?tenant=..%2Fx').tenant,undefined);
});
