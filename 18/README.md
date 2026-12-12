# 18 / Pendulum

Two Foucault pendulums swing in a procedural Notre-Dame d'Amiens on a clear day: chrome balls on 40 m wires, one over the labyrinth in the nave and one in the crossing between the transepts' portals, their swing planes turning with the Earth. Everything is generated in code: the building, its furniture, its stained glass and every material. The sunlight is live, and the light it bounces round the stone is baked into a grid of light probes on the GPU at startup.

```sh
npm start
```

Open <http://localhost:8018/> in a WebGPU browser. There is no build step. The page loads Three.js revision `51054ac` from jsDelivr. `npm test` runs the Node checks of the geometry (Day 16's install, through the `node_modules` symlink).

## Controls

The camera tours the building from the start. Dragging, the walk keys or a pinch hands it over: drag to look, **W A S D** or the arrow keys to walk (**Shift** faster, **Q**/**E** to rise and sink), pinch to zoom on touch screens. The walker keeps to the floor of the plan and out of the piers. **R** returns to the tour, joining it where it passes nearest; the hint shows where the tour is in its loop. **Space** pauses, **M** turns the sound off and on, **H** hides the interface. The **Settings** panel ([lil-gui](https://lil-gui.georgealways.com/)) holds the pendulums, the light, the materials, the colour grade and the display.

## The tour

A closed loop of about four minutes at a brisk walk (`viewer.js`): from the west end towards the first pendulum, down the south aisle past the pulpit, into the south transept, low across the crossing past the second pendulum, up the north choir aisle (looking down it at the windows mirrored in the floor), then a crane round the ambulatory, rising to 9.5 m behind the apse while always looking in at the sanctuary, down the south choir aisle and back through the nave, over the chairs and above the first pendulum. Positions and look targets are centripetal Catmull-Rom splines walked at constant speed; the view direction is averaged over the four seconds either side, so the camera eases into and out of every turn. The route was checked against the plan: on the floor, clear of the piers, the choir gate, the reach of both balls and the cones their wires sweep.

## The pendulums

`pendulum.js` solves the pendulum exactly rather than with the small-angle cosine: sin(θ/2) = k sn(K(k) − ω₀t, k), with Jacobi's elliptic functions. The swing plane turns as a Foucault pendulum's does, 2π sin φ per sidereal day at the latitude of Paris, sped up about 2000× so it makes a full turn in about a minute and the ball traces a rosette. The exact speed-up, and the tour's pace to within a couple of percent, are tuned so that the tour and both pendulums come round together: left alone, the page loops every 4 min 9 s (39 half-swings, with each plane turning through nine half-turns). Each swing is limited to what fits between the piers in its current direction. The crossing's pendulum first swings along the transepts, a quarter of a swing ahead of the nave's. The balls mirror the church through a reflection probe captured from the nave and box-projected from wherever the ball is. The 8 mm wires and the chandeliers' cords are drawn at least 1.5 pixels wide and faded by as much (Persson's phone-wire antialiasing), so they stay continuous lines instead of breaking into dashes.

## The building

`cathedral.js` lays out Amiens (1220–1288) on its 7.3 m module: a nave of seven bays with single aisles, a crossing under a star vault, transept arms with a rose in each end wall, a choir of four bays with double aisles, and an apse of seven sides with an ambulatory and seven radiating chapels. Main vessels rise to 42.3 m under quadripartite vaults. Piers are piliers cantonnés on octagonal plinths, with attic bases and crocket capitals; the intermediate choir aisle piers have eight attached shafts. The elevation has the foliage frieze, the triforium with pointed gables in the choir, and the clerestory of four lancets under oculi. Arch mouldings, tracery and the roses are swept profiles. Detail falls with height, and attached shafts omit the surfaces buried inside their pier, so the stone stays within its budget of 850,000 triangles (`detail.js`, checked by the tests). Shared vault edges use matching springing points and tessellation to keep the shells closed. The support details and choir gables follow Columbia’s [Amiens survey](https://projects.mcah.columbia.edu/amiens-arthum/detail/amiens-cathedral-passages-23) and [choir elevation](https://projects.mcah.columbia.edu/amiens-arthum/detail/amiens-cathedral-ascent-10-0).

The three portals have jamb figures under canopies, a figure on the trumeau, an order of small figures round the arch, and a painted tympanum with Christ in majesty among saints and apostles. Their oak doors carry scrolled ironwork. `furnishings.js` adds the rest: rush chairs, the Baroque pulpit, two pier altars, the wrought-iron choir gate, the choir stalls and crystal chandeliers, the high altar under the Gloire (gilt clouds with cherubs round a sunburst), and the great organ in its Flamboyant case.

## Light

`sky.js` works in physical units: the sun is a directional light of 128,000 lux above the atmosphere, dimmed per channel through the air mass, and the sky is three's `SkyMesh` scaled until it lights level ground as a clear sky does. Sunlight entering through the stained glass takes its colour: the windows are drawn flat into an atlas, and the sun's ray looks up where it crossed the glass, so the pools of light on the floor are as detailed as the windows. The bounce light is baked into a grid of light probes two metres apart (`probebake.js`): three's `LightProbeGrid`, filled by its `LightProbeGridVoxelBaker` ([three.js#35810](https://github.com/mrdoob/three.js/pull/35810)). The building is rasterised into 30 cm voxels, each probe sends 512 rays through them, to the sky through the windows or to a surface lit by the sun and by the last pass's probes, and keeps what arrives as nine spherical harmonics; the surfaces read the grid where they are, so there is no unwrap and no seams. Only the probes whose air the nave's can reach count (the windows closed by their glass, the vaults by a lid, for that), and the windows' tracery, thinner than a voxel, is left out. Moving the sun relights live and bakes again once it is still, in a little over a second. GTAO darkens the corners, set up as three's `webgpu_postprocessing_ao` example: it turns its samples from frame to frame, and TRAA resolves its noise, and the edges, over the frames that follow.

## Sound

`soundscape.js` is Web Audio only, starting with the first click, tap or key press as browsers require. Everything plays into a reverb of about seven seconds, generated as noise under a falling envelope and a falling cut-off, as a stone church this size rings. Soft organ chords in D Dorian come from the gallery at the west end through a 3D panner, so they are near and clear there and distant and wet from the choir: a principal in two ranks a little apart and a flute an octave up, a 16′ under the bass, a slow tremulant. They change every three half-swings by the pendulums' clock, thirteen chords three times round the loop, so the music loops with the page. Each ball has a dry rush of air that rises with its speed and is heard only near it, and a quiet low rumble keeps the pauses from being silent. `scripts/render-audio.js` renders the same sound offline along a video's camera path.

## Materials

Detail comes from a 128³ tileable noise volume baked once on the GPU, with its mipmaps (`noise-volume.js`). The limestone (`materials.js`) is laid out as ashlar, shaft drums or vault masonry using explicit geometry tags, so its mapping stays stable as the camera moves, with mortar joints, rounded and broken arrises, subtle block-to-block colour variation, continuous mineral stains, patina, rain streaks, soot, dust and damp, gilding in leaf squares and ultramarine webs sown with stars. Detail fades as a pixel outgrows it instead of sparkling. The floor is black and white marble, polished but worn where people walk, scratched and scuffed, reflecting the building in a planar mirror with a reflection-specific temporal filter. Reflection depth keeps contact reflections tight while more distant features soften; the roughness-dependent footprint stretches at grazing angles. The normalized, truncated GGX-slope kernel is a physically motivated approximation, not full rough-ray visibility. The stained glass is a 13th-century medallion layout per lancet, with leads filtered over the pixel so they do not beat with it.


## Reflection comparison

The default is the corrected reflection-specific temporal filter in `reflection-temporal.js`, selected after the lateral comparisons and controlled path-traced reference. It uses reflection depth, the GGX-slope distribution, a full-resolution mirror capture and half-resolution temporal layers, including the missing-depth fix described below. The comparison methods remain available through `?reflection=baseline|fixed|pyramid|temporal|ssr-stochastic|ssr`: original randomized filter, fixed64, Gaussian pyramid, temporal filter, **stochastic SSR with denoising**, and mirror-ray SSR. Stochastic SSR replaces the cached PMREM panel. The older probe implementation remains available with `?reflection=probe` for reproducing historical results. `reference` uses 256 deterministic samples. The planar alternatives use reflection depth and the same truncated GGX-slope distribution; baseline preserves the original shader.

`reflection-stochastic-ssr.js` follows the pinned [Three.js stochastic SSR example](https://github.com/mrdoob/three.js/blob/51054acfac921668a5224013627cecffdfc76ecd/examples/webgpu_postprocessing_ssr_stochastic.html): GGX visible-normal rays, hit-distance specular reprojection, and recurrent spatial/temporal denoising. It uses the floor's actual dielectric F0 and roughness, a receiver-only floor discard, 32 maximum march steps, 140 m reach, no mirror bias, and 16-frame history. The denoiser works in exposure-scaled linear HDR. Full scene depth/normals remain available to ray hits; no probe fallback or multibounce feedback fills misses. Each SSR variant has its own final TRAA history, and inactive effects are absent from the active render graph.

The original measurements below were made on 12 December 2026 with Apple M4 / Chrome 158 / WebGPU, before adding stochastic SSR. Quality uses three matched camera clips (windows, grazing angles and a labyrinth/pier view, named `contacts` in the original harness), 90 frames each at 60 simulated frames/s, with pendulums frozen. The table is the mean floor-luminance error against the dense planar-filter reference, expressed as a percentage of SDR luminance range. Motion error measures changes in that residual, rather than changes in the moving scene itself. Lower is better.

| Implementation | Image error | Motion error | GPU frame time, median |
| --- | ---: | ---: | ---: |
| Original randomized 16 taps | 3.268% | 1.357% | 22.3 ms |
| **Fixed 64 taps + depth (initial selection)** | **0.362%** | **0.265%** | **20.8 ms** |
| Gaussian pyramid + directional taps | 3.244% | 1.835% | 24.9 ms |
| Dedicated temporal reflection filter | 2.499% | 1.510% | 25.5 ms |
| Cached PMREM probe | 21.185% | 2.871% | 17.0 ms |
| Screen-space reflections | 13.446% | 3.887% | 16.9 ms |

Quality isolation ran at 480 × 320 with AO/TRAA off; timings used 960 × 640, full reflection resolution, normal AO/TRAA, two passes in reversed method order and GPU timestamps. All planar timing variants share a depth-enabled capture, including the baseline. Timing variation was substantial, so small speed differences are inconclusive. A separate interleaved comparison at identical poses gave 22.75 ms for baseline and 21.01 ms for fixed64, with broadly overlapping distributions. Half-resolution captures did not establish a dependable speed advantage in this run, so the default retains full resolution.

Holding the original blur model constant, replacing the random16 kernel with fixed64 reduced image error by **62.2%** and motion residual by **54.8%**. This isolates the sampling improvement from the new depth-dependent shape. A separate 960 × 640 production AO/TRAA check also favored fixed64. Repeated reference sequences matched exactly. Full measurements and limitations are in [reflection-study.json](reflection-study.json).

The implementations have different tradeoffs: the pyramid approximates the lobe less accurately; the selected temporal version adds ten half-resolution image passes and lacks motion vectors for reflected moving objects; the probe misplaces nearby reflections; SSR lacks off-screen geometry. These are results for the tested implementations, not universal rankings of the techniques.

The reference is a convergence test of the same planar approximation, **not a path-traced physical reference**. The GGX-slope kernel retains the existing 1.3-alpha support (about 62.8% of slope probability before normalization); full tails, view-dependent visible-normal weighting and visibility changes around occluders remain approximations. Depth is reconstructed with the actual oblique reflection projection.

The lateral follow-up uses a fixed-height, 1.3 m side-to-side rail around the choir-aisle view, with a fixed world-space look target and smooth four-second reversals. All methods use the same trajectory and frozen scene. One complete four-second cycle (240 frames at 60 Hz, 480 × 320, AO off) was measured against the matching dense reference; its repeat error was zero.

| Lateral comparison | Image error | Motion residual |
| --- | ---: | ---: |
| Original | 3.410% | 1.091% |
| Fixed 64 + depth | 0.338% | 0.197% |
| Gaussian pyramid | 3.262% | 2.166% |
| Temporal filter | 2.515% | 1.885% |
| Cached probe | 25.298% | 2.404% |
| SSR | 10.275% | 3.480% |

Fixed64 remains the lowest-error implementation in this lateral test. The new eight-second video shows two complete cycles at 60 fps with production AO/TRAA, using unscaled 480 × 320 floor crops from 960 × 640 renders so pixel shimmer remains visible. The GPU timings above are from the earlier tour test, not this lateral follow-up.

The temporal filter was visually preferred in that first aisle comparison. The `locations` follow-up compares all six methods in three more places: between the chair banks (tour time 208 s), low in the crossing (60 s), and looking down the south choir aisle (170 s). The crossing camera keeps its 0.52 m eye height but uses a level look target to show more floor. These rails stay clear of the piers and chair banks. The earlier clip named `contacts` at 21 s is a labyrinth/pier view; the new chair clip tests the actual chair contacts.

Each location uses the same 1.3 m lateral travel, fixed target, two four-second cycles, frozen objects, full-resolution reflection capture and production AO/TRAA. The videos retain native-resolution floor crops, with temporal in the bottom-left panel. Metadata records camera-trajectory hashes, frame counts and GPU validation results. This is a visual comparison of the complete implementations; the 60 fps playback rate is not a new performance measurement, and moving-object ghosting remains untested. The three outputs are `comparison-chairs.mp4`, `comparison-crossing.mp4` and `comparison-south-aisle.mp4` under `exports/reflection-study/`.

The `start` preset repeats this comparison around the actual opening camera, `tourPose(0)`, with its original look target and pendulums frozen at time zero. It writes `exports/reflection-study/comparison-tour-start.mp4`; the other presets continue to freeze pendulums at 90 s.

The updated opening-view video puts stochastic SSR in the bottom-middle panel. `start-timing` measures the current six methods over the same complete four-second lateral cycle, at 960 × 640 with full-resolution reflections and production AO/TRAA, twice with reversed method order. GPU timestamps are collected separately from image capture; results are saved to `exports/reflection-study/physical/start-timing.json`. The other previously exported videos and numeric tables retain the historical PMREM lineup until explicitly regenerated.

The planar temporal filter's dark-streak fix handles missing depth explicitly. Clear depth in the oblique mirror projection can reconstruct behind the camera; previously it collapsed the blur radius to zero and kept small black gaps in the distant apse sharp. Missing/invalid hits now use the distant-surface footprint, a finite invalid-distance history marker, and no history reuse. Valid contacts retain their distance-dependent blur. The fix adds no render passes, texture samples or history targets. Its matched before/after sweep and detail crops are in `exports/reflection-study/temporal-fix/comparison.mp4`, with contact checks and GPU timings in that directory's `validation.json`.

### Path-traced reflection reference

`reflection-reference.html` uses **three-gpu-pathtracer 0.0.30**, **three-mesh-bvh 0.10.0**, and the same pinned Three.js as the experiment. It is a separate diagnostic page; the production renderer is unchanged. The page offers Gaussian, temporal, dense planar and path-traced views, two roughness settings, and the opening camera's 1.3 m lateral rail.

This is a controlled **single-reflection** reference: original cathedral and furnishings geometry, shared constant-emissive surfaces, and a black dielectric floor with uniform roughness (0.15 or 0.23), F0 0.04 and geometric normals. Pendulums are omitted. Two path bounces include camera → floor → emissive surface. There is no environment, sun, AO, denoiser, glossy filtering, radiance clamp or upscaling. It tests the reflection footprint, grazing detail, contact hardening and visibility; it does not reproduce the production lighting or procedural materials. A direct scene drop-in would be misleading: the tracer does not support the cathedral's custom geometry attributes, baked `lightMapNode`, custom lighting, or screen derivatives.

`reflection-reference.mjs` captures 512-sample references at three positions and both roughness values. It measures linear RGB error on an eroded floor mask, records the 256 → 512 sample difference, and warms the temporal filter along the preceding second of the same 60 Hz rail. The PNGs encode the exact measured linear frame. Path tracing includes pixel jitter; the raster diagnostic has no final antialiasing, so reflected-edge errors also include that sampling difference. The far-floor region is the masked portion above image row 480. These reference runs are quality measurements, not real-time performance benchmarks.

With the local server and isolated debugging browser running, open `http://localhost:8118/reflection-reference.html?manual`, then run:

```sh
node scripts/reflection-reference.mjs
node scripts/reflection-reference-report.mjs
node scripts/reflection-reference-motion.mjs
```

Captures, measurements and labeled panels are written to `exports/reflection-study/pathtraced/`. The report's `comparison-positions.mp4` explicitly holds three camera positions; it is not a continuous-motion clip. The interactive page can also move the camera continuously, but a moving path-traced preview resets accumulation and should not be judged as a converged reference.

The motion script instead accumulates each of 48 camera positions independently at 256 samples per pixel, then plays one four-second lateral cycle twice at 12 fps (`comparison-motion.mp4`). Gaussian and temporal render the same path at 60 Hz, capturing every fifth frame. The tracer renders only the native 480 × 320 floor crop using a camera view offset; a ray-direction check verifies it matches the full 960 × 640 raster projection without downsampling. No interpolated frames or path-tracer denoising are used. This video still has Monte Carlo noise and is an offline quality comparison, not a real-time path-tracing demonstration.

In the 512-sample test, temporal reduced whole-floor linear RGB RMSE relative to the pyramid by **21.3% at roughness 0.15** and **4.6% at 0.23**. On the distant floor the reductions were **57.7%** and **29.3%**. Near-floor errors were effectively tied. The 256 → 512 sample residual was about 0.0084–0.0086 overall, versus method errors around 0.027–0.034; the reference still contains visible noise, and small differences should not be overinterpreted. The dense planar filter was closer overall than either fast approximation. This supports temporal over the pyramid for distant detail in this controlled view, not a universal physical ranking or a validation of the production materials.

To reproduce the production comparisons, start `python3 scripts/serve.py --port 8118` and an isolated Chrome with `--remote-debugging-port=9228 --user-data-dir=/tmp/codevember-reflection-browser --force-device-scale-factor=1 --enable-unsafe-webgpu http://localhost:8118/`. The scripts use Node's built-in WebSocket, wait for the light bake, fix drawing-buffer size and keep the benchmark page active. Run them sequentially:

```sh
node scripts/reflection-study.mjs quality legacy
node scripts/reflection-study.mjs tune legacy
node scripts/reflection-study.mjs quality physical
node scripts/reflection-study.mjs tune physical
node scripts/reflection-study.mjs timing physical
node scripts/reflection-study.mjs start-timing
node scripts/reflection-paired.mjs physical
node scripts/reflection-production.mjs
node scripts/reflection-lateral.mjs
node scripts/reflection-video.mjs lateral
node scripts/reflection-video.mjs locations
node scripts/reflection-video.mjs start
```

PNG captures, raw timing JSON and the comparison video are written to ignored `exports/reflection-study/`. Video assembly requires `ffmpeg`; `reflection-video.mjs tour` uses the original forward-moving camera. The lateral video is `exports/reflection-study/comparison-lateral.mp4`. History invalidation and reproducible noise phases are tied to the pinned Three.js revision; the benchmark resets the active TRAA and phases both AO paths and the stochastic denoiser alike.
