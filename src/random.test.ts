import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mulberry32 } from './random';

// First five draws and draw 8192, captured from both original implementations
// as exact 32-bit numerators. Tickets can be signed while effects use small seeds.
const vectors = [
  [7, 50271532, 266108690, 4195786334, 3002305430, 2239590375, 3386671922],
  [214, 1360082402, 2311751461, 4211088156, 4197156613, 133875841, 67591491],
  [-1773459875, 3313664444, 2492124728, 3872090157, 2672806473, 736506978, 1837160321],
  [0, 1144304738, 1416247, 958946056, 627933444, 2007157716, 2950892225],
  [0xffffffff, 3850105811, 813802916, 3073704848, 4054706436, 3630262831, 1039998581],
];

test('crowd and effects streams retain their exact draws and advance independently', () => {
  const streams = vectors.map(([seed]) => mulberry32(seed));
  for (let draw = 1; draw <= 8192; draw++) {
    streams.forEach((next, i) => {
      const value = next();
      if (draw <= 5 || draw === 8192) {
        assert.equal(value * 2 ** 32, vectors[i][draw === 8192 ? 6 : draw], `seed ${vectors[i][0]}, draw ${draw}`);
      }
    });
  }
});
