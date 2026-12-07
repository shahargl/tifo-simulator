"""Offline tests: synthetic surfaces, real import/build/check, no writes to the app."""
import contextlib
from hashlib import sha256
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import cv2
import numpy as np

import asset


class AssetPipelineTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.image = self.root / 'Original photo.png'
        # Unequal channel values and an asymmetric print detect colour/axis swaps.
        self.pixels = np.full((100, 120, 3), (0, 0, 180), np.uint8)
        self.pixels[26:40, 35:45] = (230, 215, 200)
        self.pixels[48:52, 70:75] = (9, 190, 62)
        self.image.write_bytes(asset.png(self.pixels))
        self.catalog = self.root/'public/asset-library/catalog.json'

    def run_cli(self, *args):
        with contextlib.redirect_stdout(io.StringIO()):
            asset.main(['--root', str(self.root), *args])

    def add(self, id='example', kind='shirt', quad='20,20;90,20;90,65;20,65', *extra):
        self.run_cli('import', str(self.image), '--id', id, '--name', 'Source sample', '--kind', kind,
                     '--quad', quad, '--swatch', '9,9', '--reference', '0,0,120,100', *extra)

    def image_for(self, row, field):
        path = self.root/'public'/row[field].lstrip('/')
        data = path.read_bytes()
        self.assertIn(sha256(data).hexdigest()[:16], path.name)
        return cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_UNCHANGED)

    def test_round_trip(self):
        # Unreviewed external references must never be treated as enabled assets.
        (self.root/'asset-sources/web/reference').mkdir(parents=True)
        for kind in asset.KINDS:
            self.add(kind, kind)
        before = self.catalog.read_bytes()
        self.run_cli('check')
        self.run_cli('build')
        self.assertEqual(self.catalog.read_bytes(), before)
        rows = json.loads(before)['assets']
        self.assertEqual([a['kind'] for a in rows], sorted(asset.KINDS))
        for row in rows:
            self.assertEqual(row['sourceSha256'], sha256(self.image.read_bytes()).hexdigest())
            self.assertEqual(row['baseColor'], '#b40000')
            self.assertEqual([row['width'], row['height']], [71, 46])
            self.assertEqual('texture' in row, row['kind'] == 'shirt')
            mount=self.catalog.parent/row['id']/'mount.json'
            self.assertEqual(mount.exists(), row['kind'] in ('banner','flag'))
            if mount.exists():
                self.assertEqual(json.loads(mount.read_bytes())['artwork'],row['artwork'])
            np.testing.assert_array_equal(self.image_for(row, 'reference'), self.pixels)
            art = self.image_for(row, 'artwork')
            np.testing.assert_array_equal(art[:, :, :3], self.pixels[20:66,20:91])
            self.assertEqual(art[8, 17, 3], 255)
        self.assertFalse((self.root/'public/asset-sources').exists())

    def test_observed_flag_pole_edge_survives_export(self):
        self.add('fly','flag','20,20;90,20;90,65;20,65','--hoist','right')
        row, = json.loads(self.catalog.read_bytes())['assets']
        self.assertEqual(row['hoist'],'right')
        self.assertEqual(json.loads((self.catalog.parent/'fly/mount.json').read_bytes())['hoist'],'right')
        with self.assertRaisesRegex(ValueError,'Hoist'):
            self.add('invalid','banner','20,20;90,20;90,65;20,65','--hoist','right')

    def test_ink_keys_only_fabric(self):
        self.add('print', 'shirt', '20,20;90,20;90,65;20,65', '--extract', 'ink')
        row, = json.loads(self.catalog.read_bytes())['assets']
        art = self.image_for(row, 'artwork')
        self.assertEqual(art[15, 5, 3], 0)
        self.assertEqual(art[8, 17].tolist(), [230, 215, 200, 255])
        tile = self.image_for(row, 'texture')
        self.assertEqual(tile.shape, (512, 512, 3))
        self.assertEqual(tile[1, 1].tolist(), [0, 0, 180])

    def test_seams_follow_fabric_and_publish_only_its_mount(self):
        self.pixels[:,:,0]=np.indices(self.pixels.shape[:2])[0]*2
        self.image.write_bytes(asset.png(self.pixels))
        self.add('fabric','banner','20,20;90,20;90,65;20,65','--seams','55,28,55,72')
        row, = json.loads(self.catalog.read_bytes())['assets']
        art = self.image_for(row,'artwork')
        seam = asset.panel_size([[20,20],[55,28],[55,72],[20,65]])[0]-1
        self.assertEqual(art[0,seam,:3].tolist(), self.pixels[28,55].tolist())
        self.assertEqual(art[-1,seam,:3].tolist(), self.pixels[72,55].tolist())
        self.assertLessEqual(np.abs(art[:,seam-1,0].astype(int)-art[:,seam+1,0]).max(),2)
        mount = self.catalog.parent/'fabric/mount.json'
        self.assertEqual(json.loads(mount.read_bytes())['artwork'],row['artwork'])
        mount.unlink()
        with self.assertRaisesRegex(ValueError,'mount.json'): self.run_cli('check')
        self.run_cli('build')
        with self.assertRaisesRegex(ValueError,'seam'):
            self.add('wrong','banner','20,20;90,20;90,65;20,65','--seams','70,20,20,65;40,20,50,65')

    def test_back_wrap_and_tall_shirt(self):
        self.add('back', 'shirt', '35,10;44,10;44,84;35,84', '--side', 'back')
        row, = json.loads(self.catalog.read_bytes())['assets']
        tile = self.image_for(row, 'texture')
        self.assertTrue(np.any(tile[:, 0] != [0,0,180]))
        self.assertTrue(np.any(tile[:, -1] != [0,0,180]))
        self.assertFalse(np.any(tile[:, 256] != [0,0,180]))

    def test_bad_import_never_replaces_catalog_or_source(self):
        self.add()
        catalog = self.catalog.read_bytes()
        for id, quad in [('outside','0,0;150,0;90,70;0,70'), ('flipped','0,0;0,70;90,70;90,0')]:
            with self.assertRaises(ValueError):
                self.add(id, 'flag', quad)
            self.assertFalse((self.root/'asset-sources'/id).exists())
        with self.assertRaisesRegex(ValueError, 'already exists'):
            self.add()
        write = asset.atomic_file
        def fail_catalog(path, data):
            if path == self.catalog:
                raise OSError('disk error')
            write(path, data)
        with patch.object(asset, 'atomic_file', fail_catalog), self.assertRaises(OSError):
            self.add('retry')
        self.assertFalse((self.root/'asset-sources/retry').exists())
        orig = self.root/'asset-sources/example/original.png'
        orig.write_bytes(orig.read_bytes() + b'modified')
        for command in ('check','build'):
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                self.run_cli(command)
        self.assertEqual(self.catalog.read_bytes(), catalog)


if __name__ == '__main__':
    unittest.main()
