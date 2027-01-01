# 18 / Pendulum

Two Foucault pendulums swing in a procedural Notre-Dame d'Amiens on a clear day: chrome balls on 40 m wires, one over the labyrinth in the nave and one in the crossing between the transepts' portals, their swing planes turning with the Earth. Everything is generated in code: the building, its furniture, its stained glass and every material. The sunlight is live, and the light it bounces round the stone is baked into a grid of light probes on the GPU at startup.

```sh
npm start
```

Open <http://localhost:8018/> in a WebGPU browser. There is no build step. The page loads Three.js revision `e50fc25` from jsDelivr. `npm test` runs the Node checks of the geometry (Day 16's install, through the `node_modules` symlink).

## Controls

The camera tours the building from the start. Dragging, the walk keys or a pinch hands it over: drag to look, **W A S D** or the arrow keys to walk (**Shift** faster, **Q**/**E** to rise and sink), pinch to zoom on touch screens. The walker keeps to the floor of the plan and out of the piers. **R** returns to the tour, joining it where it passes nearest; the hint shows where the tour is in its loop. **Space** pauses, **M** turns the sound off and on, **H** hides the interface. The **Settings** panel ([lil-gui](https://lil-gui.georgealways.com/)) holds the pendulums, the light, the materials, the colour grade and the display.

## The tour

A closed loop of about four minutes at a brisk walk (`viewer.js`): from the west end towards the first pendulum, down the south aisle past the pulpit, into the south transept, low across the crossing past the second pendulum, up the north choir aisle (looking down it at the windows mirrored in the floor), then a crane round the ambulatory, rising to 9.5 m behind the apse while always looking in at the sanctuary, down the south choir aisle and back through the nave, over the chairs and above the first pendulum. Positions and look targets are centripetal Catmull-Rom splines walked at constant speed; the view direction is averaged over the four seconds either side, so the camera eases into and out of every turn. The route was checked against the plan: on the floor, clear of the piers, the choir gate, the reach of both balls and the cones their wires sweep.

## The pendulums

`pendulum.js` solves the pendulum exactly rather than with the small-angle cosine: sin(θ/2) = k sn(K(k) − ω₀t, k), with Jacobi's elliptic functions. The swing plane turns as a Foucault pendulum's does, 2π sin φ per sidereal day at the latitude of Paris, sped up about 2000× so it makes a full turn in about a minute and the ball traces a rosette. The exact speed-up, and the tour's pace to within a couple of percent, are tuned so that the tour and both pendulums come round together: left alone, the page loops every 4 min 9 s (39 half-swings, with each plane turning through nine half-turns). Each swing is limited to what fits between the piers in its current direction. The crossing's pendulum first swings along the transepts, a quarter of a swing ahead of the nave's. The balls mirror the church through a reflection probe captured from the nave and box-projected from wherever the ball is. The 8 mm wires are drawn at least 1.5 pixels wide and faded by as much (Persson's phone-wire antialiasing), so they stay continuous lines instead of breaking into dashes.

## The building

`cathedral.js` lays out Amiens on its 7.3 m module: a nave of seven bays with single aisles and eleven later side chapels, a crossing under a star vault, transept arms with distinct roses, a choir of four bays with double aisles, and an apse with an ambulatory and seven radiating chapels. Main vessels rise to 42.3 m under quadripartite vaults. Piers are piliers cantonnés on octagonal plinths, with attic bases and crocket capitals; intermediate choir aisle piers have eight attached shafts. At the crossing, sixteen shafts wrap each stepped core. Five rise together on the face toward the high crossing vault, following [Durand’s section](https://projects.mcah.columbia.edu/amiens-arthum/image/durand-crossing-pier-section) and the [crossing photograph](https://projects.mcah.columbia.edu/amiens-arthum/detail/amiens-cathedral-passages-14). The five crossing ribs rise from their individual stepped capitals, with the broader arches on the two outer shafts. Their mouldings merge into the vault above the pier. The nave clerestory has four lights, the choir six in two groups of three, and the apse four in two pairs. Their foils and the three roses follow different reference patterns. Shared vault edges use matching springing points and tessellation, including the added nave chapel roofs. Chapel dividers constrain walking while their mouths remain connected to the aisles.

In the triforium a full-height central shaft stands proud of the nave and choir walls. Two shorter shafts support the arch mouldings. The lower lobes of the glazed trefoils sit on the smaller arches in the choir and apse. The [nave elevation](https://projects.mcah.columbia.edu/amiens-arthum/detail/amiens-cathedral-passages-4) shows the grouping of the shafts above the foliage band.

The pierced stone screens in `choir-tracery.js` follow [Durand’s drawing of the choir](https://projects.mcah.columbia.edu/amiens-arthum/image/durand-choir-clerestory-and-triforium-tracery) and Columbia’s photographs of the [apse gallery](https://projects.mcah.columbia.edu/amiens-arthum/node/3288) and [east window](https://projects.mcah.columbia.edu/amiens-arthum/node/3304). Each of the seven apse bays has twin gables, paired trefoils and a wheel of six pointed petals around a central disk. The small triangular lights between the petals go through the stone. The gallery backs turn at the crossing piers, where two lights clear the shafts. The tests cast rays through the finished walls, ribs and glass to check these openings and the stone between them.

The 34 main arcade piers each have a stepped stone cap (abacus) above the carved leaves. It carries the arch mouldings, the wall corners and the vault ribs while leaving the round drum exposed between the shafts. Where the straight choir enters the [ambulatory](https://projects.mcah.columbia.edu/amiens-arthum/detail/amiens-cathedral-passages-30), the two end piers retain the full choir diameter. One side of each abacus turns with the first apse bay. The 54 cm deep transverse arch rests on its projecting nose. These profiles are approximations based on the photographs and the model’s arch sections.

The projecting octagons, lower roll and upper beads follow [Durand’s nave plinth](https://projects.mcah.columbia.edu/amiens-arthum/image/durand-nave-pier-plinth). The profile of each arch or diagonal follows its role in [Durand’s rib sections](https://projects.mcah.columbia.edu/amiens-arthum/image/durand-arch-and-rib-profiles). The roof webs clear the arcade heads. Small recessed stone bosses mark the intersections, with gilding at the crossing and in the painted vault.

The [north rose](https://projects.mcah.columbia.edu/amiens-arthum/image/durand-north-transept-rose) has a downward-pointing star, ten trefoils alternating with ten quatrefoils and twenty smaller pierced openings. The [south rose](https://projects.mcah.columbia.edu/amiens-arthum/detail/amiens-cathedral-ascent-6) has twelve pairs of coloured flames. Sixteen main leaves divide the [west rose](https://projects.mcah.columbia.edu/amiens-arthum/image/durand-west-rose). The two transept roses sit at 34 m over distinct galleries. The north has ten pairs of upper lights over five lower groups of three. The south has eight pairs over five groups of four. The lower galleries incorporate blind panels. Each upper gallery continues into the pierced corners below the round frame. A third cusped gallery stands behind the organ at the west end. Below the aisle windows, the trefoiled arches fit between the bench and the string course at each sill height. Each radiating chapel has five paired windows with a shaft below each junction of the vault webs. The Lady chapel has a longer straight bay, painted arcade and a blue vault with gilt stars.

`choir.js` preserves the 110 surviving stalls, including 62 high seats, 48 low seats and eight western returns. The oak backs clear the adjacent pier shafts. Each panel carries a recessed frame and staggered lilies. The reliefs fit between the attached shafts, including the narrower opening beside the crossing. Smaller witnesses rise behind the robed figures. The sleeves bend from shoulder to cuff, with different gestures across the panels. The tomb effigies have folded robes and clasped hands. Openwork canopies, tall end spires and painted sculptural screens follow the choir photographs. `furnishings.js` builds the pulpit, rush chairs, choir gate and Marian monogram, stepped sanctuary, two altars, hanging lamps, north throne and organ with projecting positif. The Gloire has a pale centre with a dove below the suspended crown, surrounded by clouds, figures and fans of gilded rays. Two standing figures flank the outer plinths. The pulpit has a gathered cloth, a closed scalloped hem and three supporting figures. The distinct portal interiors include plain doors in the west, the spider window and crucifix in the north and a sculpted gable in the south.

The movable seating follows the [Columbia choir panorama](https://projects.mcah.columbia.edu/ha/panos/Amiens/Choir/images/Choir_o_3.jpg). The duplicated pier altars and four crystal chandeliers were removed after checking the [crossing](https://projects.mcah.columbia.edu/amiens-arthum/detail/amiens-cathedral-passages-15) and [choir photographs](https://commons.wikimedia.org/wiki/File:Amiens_Cathedral_Choir,_Picardy,_France_-_Diliff.jpg). `chapels.js` builds iron screens with open entrances, marble altars, votive candles and sanctuary railings in the existing material batches. The classical retables have framed reliefs. A taller open canopy over three figures distinguishes the Lady Chapel.

`pavement.js` follows [Durand’s labyrinth](https://projects.mcah.columbia.edu/amiens-arthum/image/durand-labyrinth) and the [pavement plan](https://projects.mcah.columbia.edu/amiens-arthum/image/diagram-original-pavement-patterns-amiens). A continuous route winds about 234.55 m through eleven circuits of the 12.14 m octagon. Six repeating patterns fill different bays, with separate fields on each side of the nave. The tile and labyrinth masks are generated once and mipmapped. The pendulum’s brass meridian stops at the patterned border.

The [reference index](reference-study.json) records 35 photographs and panorama faces plus eight drawings. It includes Columbia’s tiled photography, David Iliff’s nave and choir views, the pavement survey and the labyrinth plaque. The photos guide the geometry and materials. All artwork is generated in code. Bay dimensions, narrative carving, individual chapel furnishings, painted surfaces and changes in floor level remain approximate.

### Geometry and rendering cost

The default scene has **1,179,827 triangles** against a ceiling of **1,180,310**. The 35 nonempty stone batches contain 967,046, the other architectural meshes 35,464, the furnishings 158,725 and both moving pendulums 18,592. The runtime counter and the geometry test include all four groups. The choir window changes add 1,937 triangles to the previous 1,177,890, leaving 483 below the ceiling.

The chapel dividers enclosed 26 complete sets of shafts and capitals. Omitting the buried stone recovered 37,648 triangles while retaining the visible footings. The chapel vaults now have shafts at their inner corners and at the returns of their openings. A further 25,689 triangles fall entirely inside the overlapping pier drums, shafts and bases. The generator drops their indices at construction time. The renderer tests each stone batch’s bounding box against the camera frustum to avoid drawing tall bays that lie outside the view. Splitting the east crossing and hemicycle at the centreline keeps every stone batch within 16-bit indices. Local 16-bit indices save 6.41 MiB across the static meshes. Packing rib length and relief coordinates into the masonry tags eliminates a separate 7.43 MiB texture coordinate buffer.

The glass atlas contains 24 designs at 3,290 × 3,883 pixels and uses about 65.0 MiB including mipmaps. The six source plates are sampled only when the atlas is drawn. The east window has four registers of geometric medallions over two in the gallery. The flanking windows have smaller diamond panes, amber slivers and blue or gold borders. The stone openings and the leadwork at their heads use the same centres and radii. Repeated side windows alternate their orientation. The visible panes and projected sunlight use the same coordinates. The corner lights share the atlas square and coordinate frame of the corresponding rose. A single sample supplies the colour and lead mask in the visible material. The default exposure remains EV 9.5. On the original calibration grid the weighted transmission changed from 0.190571 to 0.190577. For exposed luminance above one, a square-root curve compresses highlights before AgX. A soft shoulder limits highlights above 0.67 in linear display space. In the earlier glazing study, across 68 matched 1,280 × 800 captures the mean 8-bit luma changed from 77.49 to 77.55.

For the choir windows, 480 pairs of warmed frames measured **+0.132 ms (+1.62%)** in median paired GPU time, comparing the 1,177,890 and 1,179,827 triangle scenes. The largest median increase was +0.327 ms looking at the apse from the choir. Each run used 40 alternating pairs at six camera positions in Chrome 158 on an Apple M4, with both scenes resident at 1,280 × 800, ambient occlusion on and full-resolution reflections. The second run reversed scene creation and camera order. Overall timings varied considerably between runs (the earlier build’s median was 6.61 ms in one and 37.76 ms in the other). The paired results describe this comparison only. Neither run includes the initial lighting bake.

For the arcade pier change, 240 paired GPU measurements in Chrome 158 on an Apple M4 gave a median difference of **+0.012 ms (+0.16%)**. The six cameras included the tour at 1:47.4, the underside of the joint, the choir centre, the next radial bay, the straight choir and a wider view. Each used 40 alternating pairs at 1,280 × 800 after 48 warmup frames per scene. This measures rendering after the light bake.

#### Earlier glazing and architecture study

The following timings compare the 1,180,281 and 1,173,422 triangle builds before the arcade pier change. On an Apple M4 in Chrome 158, the median paired GPU change across 480 static comparisons was **+0.010 ms (+0.15%)**. Mean GPU time went from 7.98 to 7.96 ms.

Both scenes stayed resident at 1,280 × 800 with ambient occlusion and full-resolution reflections. Two runs each measured 40 alternating-order pairs per camera after warmup. The second reversed the camera order and scene initialization order. Measurements exclude startup and light baking. The first two columns give the median for each scene independently. The last column gives the median difference within pairs.

| View | Previous GPU time (ms) | Updated GPU time (ms) | Paired change (ms) |
| --- | ---: | ---: | ---: |
| Entrance | 10.257 | 10.042 | +0.018 |
| Aisle | 9.512 | 9.725 | +0.047 |
| Apse | 6.967 | 7.069 | +0.045 |
| Labyrinth | 8.160 | 7.949 | −0.137 |
| North rose | 6.527 | 6.542 | −0.006 |
| Lady Chapel | 5.995 | 6.288 | +0.035 |

A second check used six moving sections of the automatic tour, with the same camera and pendulum times in both versions. Each section used 48 warmup frames followed by 60 frames at a simulation step of 1/60 s. Across the 360 samples, median GPU time went from 8.39 to 8.35 ms. The updated 95th percentile was 11.73 ms and the maximum was 13.15 ms. These timestamps measure GPU work on this machine. Display cadence and startup time are separate.

The [earlier geometry and lighting study](fidelity-study.json) records a preceding revision against `af019b9`.

## Light

`sky.js` works in physical units: the sun is a directional light of 128,000 lux above the atmosphere, dimmed per channel through the air mass, and the sky is three's `SkyMesh` scaled until it lights level ground as a clear sky does. Sunlight entering through the stained glass takes its colour: the windows are drawn flat into an atlas, and the sun's ray looks up where it crossed the glass, so the pools of light on the floor are as detailed as the windows. The bounce light is baked into a grid of light probes two metres apart (`probebake.js`): three's `LightProbeGrid`, filled by its `LightProbeGridVoxelBaker` ([three.js#35810](https://github.com/mrdoob/three.js/pull/35810)). The building is rasterised into 30 cm voxels, each probe sends 512 rays through them, to the sky through the windows or to a surface lit by the sun and by the last pass's probes, and keeps what arrives as nine spherical harmonics; the surfaces read the grid where they are, so there is no unwrap and no seams. Only the probes whose air the nave's can reach count (the windows closed by their glass, the vaults by a lid, for that), and the windows' tracery, thinner than a voxel, is left out. Moving the sun relights live and bakes again once it is still, in a little over a second. GTAO darkens the corners, set up as three's `webgpu_postprocessing_ao` example: it turns its samples from frame to frame, and TRAA resolves its noise, and the edges, over the frames that follow.

## Sound

`soundscape.js` is Web Audio only, starting with the first click, tap or key press as browsers require. Everything plays into a reverb of about seven seconds, generated as noise under a falling envelope and a falling cut-off, as a stone church this size rings. Soft organ chords in D Dorian come from the gallery at the west end through a 3D panner, so they are near and clear there and distant and wet from the choir: a principal in two ranks a little apart and a flute an octave up, a 16′ under the bass, a slow tremulant. They change every three half-swings by the pendulums' clock, thirteen chords three times round the loop, so the music loops with the page. Each ball has a dry rush of air that rises with its speed and is heard only near it, and a quiet low rumble keeps the pauses from being silent. `scripts/render-audio.js` renders the same sound offline along a video's camera path.

## Materials

Detail comes from a 128³ tileable noise volume baked once on the GPU, with its mipmaps (`noise-volume.js`). The limestone (`materials.js`) is laid out as ashlar, shaft drums or vault masonry using explicit geometry tags, so its mapping stays stable as the camera moves, with mortar joints, rounded and broken arrises, subtle block-to-block colour variation, continuous mineral stains, patina, rain streaks, soot, dust and damp, gilding in leaf squares and ultramarine webs sown with stars. Detail fades as a pixel outgrows it instead of sparkling. The joints across rib mouldings advance along their curves. Two single-channel relief maps in `carving.js` add fine detail without extra meshes. A 512 × 128 strip varies the limestone foliage over four sprays, with matching edges at each repeat. The 192 × 768 map for the oak fills one stall back.

The floor is black and white marble, polished but worn where people walk, scratched and scuffed, reflecting the building in a planar mirror with a reflection-specific temporal filter. Reflection depth keeps contact reflections tight while more distant features soften; the roughness-dependent footprint stretches at grazing angles. The normalized, truncated GGX-slope kernel is a physically motivated approximation, not full rough-ray visibility. The abstract glazing takes its pale lozenges, narrow coloured borders and bands of saturated glass from the [Saint Agnes](https://projects.mcah.columbia.edu/amiens-arthum/image/chapel-saint-agnes-glass) and [axial choir](https://projects.mcah.columbia.edu/amiens-arthum/image/axial-clerestory-window) windows. Stars, quatrefoils and pointed lenses fill the lancets. The axial window carries two saturated bands at the far end of the nave, and the three radial patterns follow the stone tracery of their respective roses. All glass artwork is generated in code. A mipmapped atlas is shared by visible glass and transmitted sunlight, keeping the detailed drawing out of the per-frame shader. Four- and six-light patterns align with their stone mullions. GPU measurements calibrate mean transmission against the accepted glass recipe, preserving its light level; the visible sky sample keeps its luminance while scattering its blue cast toward daylight. Atlas packing respects the device texture-size limit.


## Reflection comparison

The default is the corrected reflection-specific temporal filter in `reflection-temporal.js`, selected after the lateral comparisons and controlled path-traced reference. It uses reflection depth, the GGX-slope distribution, a full-resolution mirror capture and half-resolution temporal layers, including the missing-depth fix described below. The comparison methods remain available through `?reflection=baseline|fixed|pyramid|temporal|ssr-stochastic|ssr`: original randomized filter, fixed64, Gaussian pyramid, temporal filter, **stochastic SSR with denoising**, and mirror-ray SSR. Stochastic SSR replaces the cached PMREM panel. The older probe implementation remains available with `?reflection=probe` for reproducing historical results. `reference` uses 256 deterministic samples. The planar alternatives use reflection depth and the same truncated GGX-slope distribution; baseline preserves the original shader.

`reflection-stochastic-ssr.js` follows the pinned [Three.js stochastic SSR example](https://github.com/mrdoob/three.js/blob/e50fc2592c50fb2cd366d130bca42161e3fa3d9b/examples/webgpu_postprocessing_ssr_stochastic.html): GGX visible-normal rays, hit-distance specular reprojection, and recurrent spatial/temporal denoising. It uses the floor's actual dielectric F0 and roughness, a receiver-only floor discard, 32 maximum march steps, 140 m reach, no mirror bias, and 16-frame history. The denoiser works in exposure-scaled linear HDR. Full scene depth/normals remain available to ray hits; no probe fallback or multibounce feedback fills misses. Each SSR variant has its own final TRAA history, and inactive effects are absent from the active render graph.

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
