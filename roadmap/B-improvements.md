# Track B · Improvements: performance first, then go deep on looks

Owner rules and invariants: [ROADMAP.md](ROADMAP.md).

**Measure first.** No optimisation is merged without before and after numbers from the same
route, device and resolution. No visual upgrade is merged without side-by-side renders
against footage or photos.

Then **go deep**: pick one area (pyro, faces, crowd motion) and push it through every
technique on its ladder, instead of touching everything a little.

## Where it stands now

- **Render pipeline** (`src/render/scene.ts`), in order:
  - a render pass with 4× MSAA
  - GTAO (ambient occlusion) at 16 samples
  - bloom
  - the output pass
  - PCF shadows, updated only when needed
  - pixel ratio capped on touch devices
- **Crowd** (`src/crowd/layer.ts`, see `docs/CROWD.md`):
  - one `InstancedMesh` per body model and prop
  - per-fan data in a float texture, posed in the vertex shader
  - up to 80 detailed MakeHuman bodies near the camera, cheaper bodies farther away
  - groups outside the lens are culled
- **Effects** (`src/tifo/effects.ts`):
  - flares are glow sprites plus point lights
  - smoke is billboard puffs with seeded drift
  - fireworks are streaked star quads
- **Numbers so far**, not yet a proper benchmark:
  - the drone view of the tfarku-otam tifo runs at about 20 fps in headless Chrome on the
    owner's Mac, against 31–37 for the Haifa view
  - the effects cost about 6–7 fps in both
  - the main bundle is 917 kB (259 kB gzipped)
  - `dist/assets` is 8 MB

## Performance

- [ ] **B-P1. A benchmark everyone uses.**
  - Extend `scripts/bench-native-crowd.mjs` into one command that runs a fixed route:
    1. aerial, by day
    2. TV camera, at night
    3. Gate 4–5 close-up
    4. the solved video camera for each tifo, at its busiest moment (`t=`)
  - Record p50/p95 frame time, draw calls, triangles, GPU memory where available, and cold
    time to the first frame you can control.
  - Write JSON, so PRs can paste a before/after table.

  This becomes the performance gate in ROADMAP.md's verify list.
- [?] **B-P2. Budgets per device.** *Needs the owner to name the target devices.* For each
  device, set a target such as "60 fps p95 desktop, 30 fps mid-range phone", and quality
  tiers that meet it. Tiers might set:
  - pixel ratio
  - MSAA
  - GTAO resolution
  - shadow size
  - crowd detail radius
  - effect density
- [ ] **B-P3. The crowd at a distance.** The crowd is most of the frame. Try these in order,
  measuring after each:
  1. **Culling per section.** Batches per block, with conservative animated bounds, so
     whole stands outside the lens cost nothing. Today all batches disable frustum culling
     (backlog #8).
  2. **LOD by screen height, with hysteresis**, so a fan's body level depends on their size
     in pixels, not their distance, and doesn't flicker.
  3. **Vertex animation textures.** Bake the motion loops into textures and sample them in
     the vertex shader. This replaces per-part rotation maths for the far levels.
  4. **Octahedral impostors** for fans only a few pixels tall: pre-rendered from many
     angles, with per-fan shirt colour and motion phase.

     Flags, cards and seat picking must stay independent of body level, so a flag display
     looks the same at every distance.
  5. **Simplify the meshes** with meshoptimizer for the middle levels.
  6. **Occlusion by stand**, so a stand hidden behind the camera's own stand is skipped.
- [ ] **B-P4. Effects cost.**
  - **Smoke:** fewer, larger puffs with soft-particle depth fade instead of many small
    overlapping ones. Sort once per frame, or use order-independent blending. A half- or
    quarter-resolution pass for smoke, upscaled.
  - **Lights:** each flare's point light becomes one clustered or forward-plus light list,
    or light baked into the smoke's shading (with B-L1).
  - **Fireworks:** a GPU particle system.
- [ ] **B-P5. Incremental updates.** C needs this. Today a change to the tifo recasts the
  whole crowd and rewrites the batches. Painting a block of 500 seats should update only
  those fans' texels (`crowd.updateFan` + `commit()` already exist), with no recast and no
  dropped frame. **Done:** in the bench, a brush stroke over 500 seats adds less than 4 ms
  to its frame.
- [ ] **B-P6. Startup.**
  - Time these separately: the camera-bounds readbacks (backlog #9), building the seat
    store, and compiling shaders.
  - Pre-bake collision grids, and use `renderer.compileAsync`.
  - Move the seat store build into a worker.
  - Split the bundle so the asset library and the builder load on demand.
  - Compress textures to KTX2/Basis and meshes with meshopt.
- [ ] **B-P7. Try WebGPU.** Prototype three.js `WebGPURenderer` with compute shaders for
  particles and crowd culling. Measure it against WebGL on the same route, then decide.
  Ship it only behind a flag with a WebGL fallback.
- [ ] **B-P8. Dynamic resolution.** Under load, lower the internal resolution before
  dropping frames. Restore it when the frame rate recovers.

## Looks: one area at a time

Each area has a ladder of techniques. Climb it in order, and compare each step with the
real footage that the five tifos already provide. Each section's first item is the next
one to do.

### Pyro and smoke (`src/tifo/effects.ts`)

- [~] **B-L1. Light inside smoke.** *(First version: `src/tifo/smoke-volume.ts`, opt-in per tifo, used by
  2025-26-tfarku-otam. Smoke is a raymarched volume lit by a light grid of floodlights, boards and flares.
  Next: half-resolution march for phones, the lamps' white glare, then move the other tifos over after
  comparing each with its footage. Since then: the shadow is coloured (light that has come down through
  red smoke loses green and blue, so a cloud's depths and the foot of each column go crimson while its
  floodlit crown stays pale, as a fan's video of the derby shows). Learned: the 2.5 m density cells read
  as soft blobs within ~30 m of the camera, where the footage shows sharp billows; close views need finer
  cells near the camera. A forward-scattering glare term per floodlight head (32 heads, Henyey–Greenstein
  g 0.75) cost 7 fps and barely showed from the drone, because the lamps face away from it: taken out.
  The footage's glare is the beams lit where the cloud reaches 35 m and up.)* In footage, a cloud lit by flares and floodlights is
  luminous; ours look like cotton (backlog #28). Light each puff by its distance to the
  burning flares, and keep the smoke's own colour: lighting it with white flares must not
  turn pink smoke white.
- [ ] **B-L2. People holding flares.** Today a flare is a glow 2 m above a seat
  (`buildPyro` in `effects.ts`). Nobody holds it, the fan in that seat doesn't react, and
  its light is at most 4 point lights per element, each standing in for a group. In
  footage, the flare is in a hand: an arm raised high, a white-hot head, smoke pouring from
  the tip, and the holder lit red from above, or seen as a silhouette against the glowing
  smoke.

  **The approach:** the flare is a crowd prop, and everything else hangs off the hand.
  Do these in order:

  1. **B-L2.1 Holders.** Add `flare` to `PROPS` and poses for it to `POSES` in
     `src/crowd/layer.ts`:
     - `flareUp`: arm straight up
     - `flareForward`: arm out toward the pitch
     - `flareWave`: the flare swung overhead

     The free hand gets its own gesture, such as a fist or pointing.

     `buildTifo().casting()` turns each seat a `pyro` element picked into a standing
     holder, with the flare in hand from `from` to `to`. This is the same path flag holders
     take, so a holder adds no draw calls: the stick is one more instanced prop.

     The data stays as it is: `placement` still chooses the seats. An optional
     `placement.pose` defaults to `flareUp`, and the five tifos keep their timing.
     Thrown flares (`forwardM`) keep no holder.
  2. **B-L2.2 One source of truth for the hand.** The arm is posed in the vertex shader,
     but the glow, light, sparks and smoke are placed on the CPU.
     - Port the shader's arm pose to TypeScript, as `handAt(fan, t)` (position and
       direction).
     - Test it against the GPU: render a marker at the TS position over a close-up of
       several holders, at several times and motions. They must agree to a few pixels.
     - The effects then follow the hand every frame. A waved flare drags its glow, light
       and smoke with it.

     B-H5 (cards and scarves in the hands) uses the same function.
  3. **B-L2.3 The flare itself**, matched to footage:
     - an HDR white core far above 1.0, so the bloom blows it out as a camera does
     - a pink-red flame lobe around it
     - a flicker at 8–15 Hz from noise seeded per flare
     - sparks and slag falling from the head, as GPU particles
     - smoke emitted from the tip into the smoke system, so the plume follows the hand
     - a halo that grows with the smoke around it, since glare spreads in smoke
     - the dark stick in the fist, visible close up

     Note that 60 s is a common burn time for stadium flares, but it varies by product.
     Mark burn times as estimates unless measured from footage.
  4. **B-L2.4 Light from every flare, at a fixed cost.** Point lights don't scale: three.js
     compiles a shader variant per light count, and lit materials pay per light. A stand
     full of flares (the Haifa tifo's third display) needs hundreds.

     Instead, keep a coarse 3D light grid over the stand (a `Data3DTexture`, about 1 m
     cells). Every frame, each burning flare splats its colour and intensity into the
     grid with a falloff. Fans, seats, banners and smoke sample it once per vertex or
     fragment.

     This one structure also does B-L1 (smoke lit from inside) and B-L4 (a flare glowing
     through a sheet). It's why a fan between the camera and lit smoke turns into a
     silhouette, as the reference photos show.
  5. **B-L2.5 Holders up close.** The 80 detailed bodies grip the stick with articulated
     hands, and their faces and arms are lit from the flare above. Holders often wear
     balaclavas or scarves over the face, or no shirt; the bare-torso costume already
     exists. Add a balaclava to the accessories, as a choice per tifo.
  6. **B-L2.6 Holders off the seats.** Some holders stand on the front fence or the stairs.
     Add a `placement.on: "fence"` that uses the fence and stair positions
     (`supporterFences`, `stairCrowd`), not seats.

  **Done when:**
  - The Haifa tifo's flare display and the tfarku-otam white flares are compared side by
    side with their footage, from the solved video cameras, and from a seat within 10 m of
    a holder.
  - A stand of 200 burning flares costs less than 2 ms per frame over the same stand
    unlit (B-P1).
  - The builder (C-2.3) offers holders and poses as plain choices.

  For references, use frames from the tifos' own footage. Third-party photos, such as
  watermarked agency images, may be looked at, but are never committed.
- [ ] **B-L3. Smoke that looks like smoke:**
  - flipbook textures, or noise-shaded volumes, so puffs aren't round blobs
  - soft depth fade where smoke meets seats and people
  - density per height fitted to footage (backlog #25)
  - wind that curls round the roof and stand edges
- [ ] **B-L4. A flare under a sheet glows through it** (backlog #30).
- [ ] **B-L5. Fireworks:** the burst's smoke stays and drifts afterwards, launch thumps,
  and the sky is lit for a moment.

### Faces and bodies (`src/crowd/`)

- [ ] **B-H1. Fix the colour bug first.** `pack()` treats linear colour as sRGB bytes, so
  every skin, hair and flag colour is wrong (backlog #5). It's small and touches
  everything.
- [ ] **B-H2. Faces up close.** Authored head shapes, a normal-mapped face atlas with
  several identities, eyes that catch the light, and hair as cards instead of a shell. One
  convincing front row comes before a whole stand (backlog #6). Keep the body contract in
  `docs/CROWD.md`, so a fan keeps their shirt, pose and prop at every distance.
- [ ] **B-H3. Expressions.** Singing mouths, shouting, and faces turned to the capo, driven
  by the crowd's motion state.
- [ ] **B-H4. The middle distance.** Fans 10–40 m away read as people, not mannequins:
  silhouette variety, hair and caps, and shading that separates a face from a shirt.
- [ ] **B-H5. Hands and props.** Cards and scarves follow the hands, flags have weight, and
  sheets are held at real grip points (backlog #6).

### Crowd motion

- [ ] **B-M1. Groups, not metronomes** (backlog #7). Neighbours share a chant beat with
  seeded delays, a cue spreads from the capo, and quieter stands stay quiet. The same seed
  and time must always give the same motion.
- [ ] **B-M2. Flags that wave as cloth.** Separate the arm swing, the cloth's flutter and
  shared gusts. A wave of flags across a stand should read as one movement.

### Cloth and stadium

- [ ] **B-C1. Banner cloth:** wind response, and creases where it is held. Rope tension
  should be visible when rigging is shown.
- [ ] **B-C2. Bloomfield up close** (backlog #10): stair markings, row numbers, and the
  difference between concrete, steel and seat plastic. Use decal atlases and instancing,
  and match each change to reference photos.
