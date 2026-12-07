# Supporter lab · Gate 4–5

The supporter assets used by the **existing simulator**. Open the [Gate 4–5 streamers](http://127.0.0.1:5173/s/bloomfield/tifos/gate-4-5-streamers) in the normal app. `src/crowd/detailed-body.ts` adapts these models to the native crowd's animated arms, props, seats and kit atlas for all tifos. `src/match-day/streamers.ts` adds display-specific cloth and foreground actors to the original terraces. `src/match-day/camera.ts` is a lens on that scene. The standalone preview below is only a development fixture.

## Run

With the simulator's normal npm dependencies installed, from the simulator root:

```sh
npm --prefix labs/fan-engine run dev
npm --prefix labs/fan-engine run check
npm --prefix labs/fan-engine run build
```

For close-up A/B testing, open [My seat](http://127.0.0.1:5185/?view=seat&seed=5) or [face the supporters](http://127.0.0.1:5185/?view=front&seed=5&t=7). No Blender, asset service or account is needed. The default photo view is paused and fills the stadium; the other fixtures start empty outside their local patch.

- The patch is 24 individuals on real treads: block 315, entrance 44, rows 14–16, seats 135–142. “My seat” and “Next seat” are adjacent positions in row 17, 1.68 m above their own tread. Drag to orbit for inspection.
- **Original bodies** switches only those 24 seats to the simulator's existing renderer. **Fill stadium** adds the normal Hapoel home crowd around them; the foreground seats and a shoulder's reach around the viewpoints are excluded to avoid duplicates or arms clipping the lens. By default the rest of the bowl is empty to isolate the work under test.
- **Chant** cues local groups; **Pause** freezes show time without locking the camera. **New cast** changes identities deterministically. This is a demonstration of plausible movement, not reconstructed historical choreography.
- For repeatable captures use `?seed=5&t=7&view=front` (`seat`, `next`, `front`, `wide`), `body=original`, `crowd=1`, or `cue=chant`. Performance readouts include this lab's stadium and shadow rendering, not the production postprocessing chain.
- With the lab server running, `npm --prefix labs/fan-engine run smoke` exercises actual GLB loading, A/B rendering, the chant, neighbouring seat, recasting, the full background and a narrow layout in Chrome. Set `CHROME` to the browser executable outside macOS; `BASE` overrides the running lab URL. Local JPEGs go into ignored `artifacts/`.

## Native integration and handoff

The public library API is `index.ts`; importing it does not touch the DOM or start a render loop. `preview.ts` is a test host, not the user-facing workflow. Only the lab uses a photo-only terrace estimate and a fixed patch of 320 mid-distance actors. In the native simulator, up to 80 visible nearby seats use detailed meshes regardless of which tifo is selected. The streamer display can add 32 posed actors without duplicating seats. Its optional 155° panoramic lens is positioned on the native rear tread; the original photo calibration is not a survey of this tread, roof or cast.

To recheck against the real image, with the **main** server running, use `npm run capture -- simulator` in this directory, then `../../tools/.venv/bin/python compare-frames.py /path/to/Foot_32_2324.jpg artifacts/comparison/simulator.png --local-copy --crops`. Only the ignored comparison directory receives the original; local dev's **Compare photo** reads it on request. The static build uses a local file picker. The next visual priorities are scanned or photo-authored faces/garments on the closest fans and matching loose cloth/hand interactions from a second view.

1. Load a stable ordered list of bundled GLB URLs once via `loadCharacters(urls)`. Six clothed, skin-weighted MakeHuman-derived models are bundled; see `assets/` for the CC0 license and `make-assets/` for the generator. Geometry and textures are shared; each foreground fan gets an independent rig, sharing its bone palette across compatible material primitives. The rest-pose dimensions are cached per source model. Material variants are shared within a row. Shirts can be plain or numbered; selected short haircuts also accept a head-tracked bucket hat.
2. Provide `Placement` records: an opaque stable seat key, tread position in metres, pitch-facing XZ vector, local neighbour-group key and the side the neighbour is on. `generateSupporter(place, seed, appearance)` accepts the cast's existing height, build and colours. `generateRow()` is the convenience entry point for uncustomized rows; there is no per-frame regeneration.
3. If integrating dynamically, use `selectHeroes()` on nearby sections when the camera or roster changes. It ranks by projected size, filters against the view, applies hysteresis, and caps the foreground group. For now it deliberately leaves seated people, prop carriers and reserved roles such as sheet holders to the original renderer. Pass `reserved: true` for any other authored behavior that must not be overridden. The lab uses a fixed patch so moving one seat sideways compares the very same people.
4. `createHeroRow(library, supporters)` returns `{group, update, dispose}`. Put `group` into the scene and call `update(absoluteShowTimeSeconds, 'watch' | 'chant')`. A paused time or a seek produces the same pose independent of frame rate. A default budget of 24 prevents accidentally cloning 30,000 skeletons.
5. On promotion, build the new layer successfully **before** hiding those seat IDs in the existing crowd. On demotion, restore their original bodies/roles. Leave the old renderer intact on load failure. Dispose the character library only after the last row is gone.

### Next pass in the main simulator, in priority order

1. **Closest fans:** compare the lower third at 2048×932. The render repeats upright backs, smooth hair and numbered shirts; the photo has turned shoulders, leaning neighbours, bare arms, a raised phone and softer fabric. Improve the six shared models' garment shapes, hair and seated/leaning poses before increasing the rig budget. Keep these improvements available in ordinary seat views.
2. **Left stand:** the streamers currently meet in a hard, level edge. Vary their starting rows, sag, overlap and breaks, leaving people visible between strips. Check the same geometry after orbiting one seat sideways.
3. **Roof and lighting:** the right press gallery reads as a single gray block. Match its dark openings and underside to the photograph; break up the grass stripes and match roof-cast shadows before changing the calibrated camera.
4. **Review and performance:** use the main app's **Compare photo** at 0/50/100%, then drag off-axis and switch back to a historical tifo. Record normal-view and photo-mode frame times separately before raising either crowd budget. Preserve the existing flags, sheet carriers and seat IDs.
