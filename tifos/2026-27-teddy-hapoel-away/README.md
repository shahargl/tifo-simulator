# White bucket hats at Teddy

Beitar Jerusalem hosted Hapoel Tel Aviv on 14 December 2026. Hapoel's supporters were in the **southwest**, not the Bloomfield home end. Sources specific to this fixture:

- [Beitar's match announcement](https://www.beitarfc.co.il/news/tickets_hta_bsk/) identifies the hosts, venue and date.
- [ONE, 14 December](https://www.one.co.il/Article/541712.html) explicitly locates the visiting supporters in the southwest (`ביציע הדרום-מערבי`).
- [Sport5, 15 December](https://www.sport5.co.il/articles.aspx?FolderID=64&docID=573405) quotes the police statement identifying the south stand.

The three supplied Sport5 broadcast stills establish the clothing and prints. The close shot shows white downturned brims, uncovered heads, glossy red outer layers, regular red shirts and occasional dark jackets. The wide shot shows the distribution; neither identifies tickets. The third shows separate red flags with white Hapoel and horned-face prints. The atlas isolates the actual ink from two flags, not the entire broadcast picture. The extraction script records the source coordinates.

**Placement:** The [fixture ticket map](https://tickets.leaan.net/event/--rj1f4h) labels southwest section `3` as `דרומי אורחת` (south, visiting team). Its 2,562 mapped seats define the modelled area, not the number of people present. Occupancy, wardrobe shares, individual flag holders, fabric motion and camera framing are estimates. See the [stadium source notes](../../stadiums/teddy/README.md) for the ticket-map calibration.

**One replay:** `/s/teddy/tifos/2026-27-teddy-hapoel-away?light=night&play=1`. Omit `play=1` to start paused, or use `t=4.4` for the raised flags. Old `__hats` and `__flags` links resolve to the corresponding chapters. The clips do not show the lift between states: 1.6–4.4 s is a designed transition, not match timing.

The same `hapoel-away` crowd keeps its hats and clothes throughout. Pausing holds the progress of the lift; cheering, bouncing and cloth sway keep running on the live clock. The movement mix is based on Gate 5, not counted from the clips. Stair spectators sit outside the ticket count and never hold a print.

The closest front-row flags in the second pan (frames 206–261) have two taut vertical edges and a dipping centre. The simulation interprets these as one support in each hand, with at least 1.30 m between holders in the same row. The recording does not resolve every grip. After the density bands place the first prints, `handPrint.fillRadiusM` fills remaining pockets farther than 1.8 m from an occupied holder, measured in 3D around the curve. This keeps the middle lighter without leaving bare groups.

## December phone pans

`video_2026-12-15_11-11-18.mp4` shows the hats and the clearest fixed landmarks. `video_2026-12-15_11-11-21.mp4` shows the flag pattern: broad upper coverage, a second cluster at the lower left and an open band across the middle. The pale edges are rendered on the moving cloth. The estimated wide camera frames both displays from the west. It is not a calibrated phone lens or a replay of the pan.

The same setback under אוסישקין, three smaller signs, two white covers and blue boards identify the block in both recordings. `stadiums/teddy/cloths.py` rectifies small printed areas from the hats clip and traces the partially obscured 100% numerals. The other small text is unresolved, and the lower cover logo is incomplete where it leaves the frame. Preserve the original resolution and frame order to regenerate these assets:

```sh
tools/.venv/bin/python stadiums/teddy/cloths.py ~/Downloads/video_2026-12-15_11-11-18.mp4
node --import tsx stadiums/teddy/verify.ts
node --import tsx --test src/tifo/teddy-away.test.ts
# With npm run dev running:
OUT=/tmp/teddy-check node tifos/2026-27-teddy-hapoel-away/analysis/check-browser.mjs
```
