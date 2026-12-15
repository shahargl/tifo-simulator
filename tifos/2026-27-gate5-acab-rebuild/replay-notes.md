# Gate 4–5: reference and replay

This is an adaptation for Bloomfield, not footage of an actual Hapoel display. The source and destination geometry differ. The `cam=video` preset matches the reviewer's marked **simulator** image; it is not the phone's optical camera solution.

- **Handheld frame:** Some groups are already lit at frame zero. The remaining crown and aisle lights catch in the same beat and reach full brightness before 0:01; the front rail has no line of lights. In contrast, the estimated center flashes start in pockets from 1.85 to 4.45 seconds and then keep pulsing independently. The sustained center flares have their own staggered entrance starting at 0:08. `python3 tools/tifo/gate5_outline.py --check` checks the casting guide.
- **Flags:** The 209 original red/white anchor tickets preserve the upper-left sweep and the white pocket broken by a tunnel. Additional staggered groups extend those colors into every Gate 4–5 block in both tiers. The two rows between the panels and rail cloth are kept clear; the flags are concentrated behind the upper cloths there. This is a staged expansion, not a count from the reference video. `tools/.venv/bin/python -B tools/tifo/gate5_flags.py --check` regenerates the seat assignment in memory; add `--video /path/to/xt6nPXB1yB9K_DzD.mp4` to repeat the image comparison.
- **Interior flashes:** In the first 480 frames of the 30 fps source, camera movement was compensated relative to fixed stand features. Inside the display (excluding a guard band along its bright edges), compact peaks were tested against their neighbors in space and time. The 2,186 more conservative detections are stored in `analysis/video-xt6nPXB1yB9K_DzD/flash-observations.json` as time, normalized display position and consecutive visible frames. These are image detections: some flashes are hidden and reflections can produce false positives. `python3 tools/tifo/gate5_flash_track.py` snaps detections to the nearest modeled flash seats, merging coincident ones. The renderer reads `design/flash-track.json` using the show clock; it does not display any source pixels. From 16 seconds onward the flashes are procedural. Smoke and night lighting are approximations.

The estimated layer uses 887 additional supporters across the interior, including lower rows and the flag-filled wings. Together with the 287 source-track hands that makes 1,174, twice the previous cast. The pulses remain short and independent. This layer never rewrites the measured track. After editing the layout, regenerate flags and the outline first, then `node --import tsx scripts/generate-gate5-interior.mjs`; pass `--check` for a read-only check.

The flags stay raised through the final frame. Separately from the flashes, 64 supporters in the middle carry sustained flares on staggered cues. Each contributes smoke from its own position; when its light goes out, its last puffs still drift. The count and duration are estimates for this stand. To compare the exact same playback with and without just this center smoke, build and start the production preview, then run `node scripts/check-gate5-smoke.mjs /tmp/gate5-smoke`.

From the repository root, `npm run test:gate5` checks flag and light casting, rail lettering and depth, the separate estimated cue layer, all 480 measured frames, and backward seeking. With the normal dev server running, reproduce the actual screenshots and four-second moving comparison:

```sh
VERIFY=1 node scripts/check-gate5-frame.mjs /tmp/gate5-end-frame
TIME=0.033333 VERIFY=1 CLIP=1 SOURCE=/path/to/xt6nPXB1yB9K_DzD.mp4 \
  node scripts/check-gate5-frame.mjs /tmp/gate5-review
```

The left video is the source; the right is the native replay. Both start at the selected source time (`TIME=12` for the busier interior). `off-on.jpg` keeps the same camera, stadium lights and cast, removing just the perimeter’s emission and contribution to the smoke. The front lettering remains unlit by any dedicated pyro row.

The default frame check opens at 119/30 s. Between 3 and 4 s it downsamples to 512 pixels wide and samples 64 cross-sections along **each of the three runs**. It checks bright coverage, the longest unlit gap and spill into the flag field. `PULSES=1 TIME=4` also compares central flashes against the same animation without the estimated layer. These are visibility checks, not a pixel-match score against another stadium.

To reproduce the detections independently, run `tools/.venv/bin/python tools/tifo/gate5_detect_flashes.py /path/to/xt6nPXB1yB9K_DzD.mp4 /tmp/gate5-source-check` with NumPy and OpenCV installed. The output contains registered diagnostic frames, per-observation measurements and `flash-observations.json`; only the last of these is needed to regenerate the seat track.
