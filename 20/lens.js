import { HalfFloatType, Node, NodeMaterial, NodeUpdateType, QuadMesh, RedFormat, RenderTarget, RendererUtils, Vector2 } from 'three/webgpu';
import { Fn, If, Loop, abs, ceil, clamp, context, dot, float, floor, fract, int, ivec2, max, min, mix, outputStruct, passTexture, perspectiveDepthToViewZ, smoothstep, sqrt, step, struct, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';

// The lens's blur: what is out of focus, drawn as a lens draws it. Every point
// of the scene spreads its light evenly over a disc on the sensor, its circle
// of confusion, of radius k |z − s| / z (post-processing.js), dimmer as the
// disc is larger, and what is nearer covers what is farther. Worked out as
// gathers, at half the resolution, after Jimenez's (Next generation post
// processing in Call of Duty: Advanced Warfare, 2014):
//   prepare  each 2 × 2 block of the picture, with the radius of its disc
//            (signed: less than 0 in front of the focus), that of the nearest
//            of the four, whose colours only go into it;
//   reach    how far any disc in front of the focus reaches, in tiles of
//            8 × 8, spread to the tiles round each as far as the largest
//            disc goes;
//   gather   for each pixel, the points round it whose discs cover it (every
//            pixel within two and a half, then taps on a spiral out to as far
//            as anything reaches it), in three layers: what is as far as the
//            pixel, covering it by as much of its light as reaches it (the
//            share of its disc each point is, summed); what is behind, seen
//            past it, the rest; and what is in front, over both, by as much of
//            its light as reaches it;
//   smooth   a tent a pixel wide over that, among pixels as blurred, against
//            the grain of the spiral's few taps;
//   compose  at full resolution: the picture as it is where it is in focus
//            (the blur of a disc a pixel across or less), the blurred where
//            it is not, and what is in front over both.
// The floss is not in the depth buffer; where it covers a pixel, its own depth
// is taken, from what it adds up as it is drawn (silk.js).
// (three's DepthOfFieldNode, as at first, blurred what is behind the focus
// from every pixel round it, whatever its depth, so a cocoon in focus smeared
// into the blur behind it; and it kept the brightest of sixteen taps, a
// maximum, so the glowing shells behind swelled into flat blocks; and it
// faded from the picture to its blur by how blurred a pixel was, two pictures
// at once in between. Averaging what is as far as a pixel, rather than
// counting how much of it covers it, made a hard edge of every blurred
// outline, as dense from within as it was at its middle; and taps on the
// spiral only, a few to a small disc, let a sharp outline spill a pixel or two
// of its light into the blur round it.)
const GOLDEN = 2.39996323, TILE = 8;
const Gathered = /*@__PURE__*/ struct({ back: 'vec4', front: 'vec4' });
const _quad = /*@__PURE__*/ new QuadMesh();
let _state;

class LensBlurNode extends Node {

  static get type() { return 'LensBlurNode'; }

  // `color`: a texture node of the picture; `depth`: the scene's depth
  // texture; `focus`: the distance in focus (m); `k`: the disc's radius per
  // |z − s| / z, in half-resolution pixels; `most`: the largest radius, in
  // the same; `spacing`: how far apart the gather's taps lie, at most
  // (pixels), up to `taps` of them; `floss`: how much of each pixel the floss
  // covers and at what depth, summed (x: depth × cover, y: cover); `after`:
  // what is drawn over the blur, its target set (the spores, spores.js).
  constructor(color, depth, camera, { focus, k, most = 24, spacing = 2, taps = 160, floss = null, after = null }) {
    super('vec4');
    this.color = color; this.depth = depth; this.camera = camera; this.floss = floss; this.after = after;
    this.focus = focus; this.k = k; this.most = most; this.spacing = spacing; this.taps = taps;
    this.updateBeforeType = NodeUpdateType.FRAME;
    this._full = uniform(new Vector2(1, 1)); this._half = uniform(new Vector2(1, 1)); this._tiles = uniform(new Vector2(1, 1));
    this._near = uniform(camera.near); this._far = uniform(camera.far);
    const target = (name, options = {}) => {
      const t = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType, ...options });
      for (const texture of t.textures) texture.name = `Lens.${name}`;
      return t;
    };
    this._preparedRT = target('Prepared');
    this._reachRT = target('Reach', { format: RedFormat });
    this._spreadRT = target('Spread', { format: RedFormat });
    this._gatheredRT = target('Gathered', { count: 2 });
    this._gatheredRT.textures[1].name = 'Lens.Front';
    this._smoothedRT = target('Smoothed', { count: 2 });
    this._smoothedRT.textures[1].name = 'Lens.SmoothedFront';
    this._resultRT = target('Result');
    this._materials = ['prepare', 'reach', 'spread', 'gather', 'smooth', 'compose'].map(name => { const m = new NodeMaterial(); m.name = `Lens.${name}`; return m; });
    this._textureNode = passTexture(this, this._resultRT.texture);
  }

  getTextureNode() { return this._textureNode; }

  setSize(width, height) {
    const w = Math.ceil(width / 2), h = Math.ceil(height / 2);
    this._full.value.set(width, height); this._half.value.set(w, h); this._tiles.value.set(Math.ceil(w / TILE), Math.ceil(h / TILE));
    this._preparedRT.setSize(w, h);
    this._reachRT.setSize(Math.ceil(w / TILE), Math.ceil(h / TILE));
    this._spreadRT.setSize(Math.ceil(w / TILE), Math.ceil(h / TILE));
    this._gatheredRT.setSize(w, h);
    this._smoothedRT.setSize(w, h);
    this._resultRT.setSize(width, height);
  }

  updateBefore(frame) {
    const { renderer } = frame;
    const map = this.color.value;
    this.setSize(map.image.width, map.image.height);
    this._near.value = this.camera.near; this._far.value = this.camera.far;
    _state = RendererUtils.resetRendererState(renderer, _state);
    renderer.setClearColor(0x000000, 0);
    const targets = [this._preparedRT, this._reachRT, this._spreadRT, this._gatheredRT, this._smoothedRT, this._resultRT];
    for (let i = 0; i < targets.length; i++) {
      _quad.material = this._materials[i];
      _quad.name = this._materials[i].name;
      renderer.setRenderTarget(targets[i]);
      _quad.render(renderer);
    }
    if (this.after) { renderer.setRenderTarget(this._resultRT); renderer.autoClear = false; this.after(renderer); }
    RendererUtils.restoreRendererState(renderer, _state);
  }

  setup(builder) {
    const shared = context(builder.getSharedContext());
    const { color, depth, focus, k } = this, most = float(this.most);
    const full = this._full, half = this._half, tiles = this._tiles;
    const prepared = texture(this._preparedRT.texture), reach = texture(this._reachRT.texture), spread = texture(this._spreadRT.texture);
    const behind = texture(this._smoothedRT.textures[0]), front = texture(this._smoothedRT.textures[1]);
    const texel = size => floor(uv().mul(size));
    const within = (p, size) => clamp(p, vec2(0), size.sub(1));
    // The disc's signed radius at a full-resolution pixel: of what is drawn
    // there, or, as the floss covers more of it, of the floss (which is not
    // in the depth buffer: at first, a cocoon in focus had its fringe blurred
    // as what lay far behind it was, into a haze).
    // (At half resolution, only where it covers most of a block of four:
    // there each pixel stands for four, and a thread or two in focus took
    // the blur of what lay behind with them, in blocks; a thread is kept
    // sharp at full resolution, compose.)
    const discOf = z => clamp(k.mul(z.sub(focus)).div(z), most.negate(), most);
    const discsAt = p => {
      const z = perspectiveDepthToViewZ(depth.load(ivec2(p)).r, this._near, this._far).negate(), drawn = discOf(z);
      if (!this.floss) return { drawn, floss: drawn, cover: float(0) };
      const f = this.floss.load(ivec2(p));
      return { drawn, floss: discOf(f.x.div(max(f.y, 1e-6)).max(1e-3)), cover: f.y };
    };
    // At full resolution, a pixel the floss covers at all keeps its disc, and
    // so do those beside it, as the antialiasing spreads a thread over two
    // (each frame draws it a pixel wide, but a fraction of a pixel aside each
    // time; kept sharp only where the frame drew it, threads were beaded).
    const discAt = p => {
      const d = discsAt(p);
      if (!this.floss) return d.drawn;
      const most = d.cover.toVar(), disc = d.floss.toVar();
      for (const [x, y] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const f = this.floss.load(ivec2(within(p.add(vec2(x, y)), full))).toConst(), c = f.y.mul(.6);
        If(c.greaterThan(most), () => { most.assign(c); disc.assign(discOf(f.x.div(max(f.y, 1e-6)).max(1e-3))); });
      }
      return mix(d.drawn, disc, smoothstep(.005, .05, most));
    };

    // prepare
    this._materials[0].fragmentNode = Fn(() => {
      const base = texel(half).mul(2);
      const colors = [], all = [];
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const p = within(base.add(vec2(x, y)), full).toConst();
        colors.push(color.load(ivec2(p)).rgb.max(0).toConst());
        const d = discsAt(p);
        all.push({ drawn: d.drawn.toConst(), floss: d.floss.toConst(), cover: d.cover.toConst() });
      }
      const dense = smoothstep(.4, .9, all[0].cover.add(all[1].cover).add(all[2].cover).add(all[3].cover).div(4)).toConst();
      const discs = all.map(d => mix(d.drawn, d.floss, dense.mul(step(.02, d.cover))).toConst());
      // (The disc grows with depth, so the smallest signed radius is the
      // nearest.)
      const nearest = min(min(discs[0], discs[1]), min(discs[2], discs[3])).toConst();
      const sum = vec3(0).toVar(), weight = float(0).toVar();
      for (let i = 0; i < 4; i++) {
        const w = clamp(float(1.5).sub(abs(discs[i].sub(nearest))), 0, 1);
        sum.addAssign(colors[i].mul(w)); weight.addAssign(w);
      }
      return vec4(sum.div(weight), nearest);
    })();

    // reach: the farthest a disc in front of the focus spreads, in a tile.
    this._materials[1].fragmentNode = Fn(() => {
      const base = texel(tiles).mul(TILE), r = float(0).toVar();
      Loop({ start: 0, end: TILE * TILE, type: 'int' }, ({ i }) => {
        const p = within(base.add(vec2(float(i.mod(TILE)), float(i.div(TILE)))), half);
        r.assign(max(r, prepared.load(ivec2(p)).a.negate()));
      });
      return vec4(r, 0, 0, 1);
    })();

    // spread: to the tiles round it, as far as the largest disc goes.
    const D = Math.ceil(this.most / TILE);
    this._materials[2].fragmentNode = Fn(() => {
      const t = texel(tiles), r = float(0).toVar();
      for (let y = -D; y <= D; y++) for (let x = -D; x <= D; x++) {
        r.assign(max(r, reach.load(ivec2(within(t.add(vec2(x, y)), tiles))).r));
      }
      return vec4(r, 0, 0, 1);
    })();

    // gather
    const NEAR = 2.5, close = [];
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) if (Math.hypot(x, y) <= NEAR) close.push([x, y]);
    const gather = Fn(() => {
      const t = texel(half).toConst();
      const own = prepared.load(ivec2(t)).a.toConst();
      const R = min(max(abs(own), spread.load(ivec2(floor(t.div(TILE)))).r), most).toConst();
      const level = vec3(0).toVar(), levelWeight = float(0).toVar();
      const behind = vec3(0).toVar(), behindWeight = float(0).toVar();
      const ahead = vec3(0).toVar(), aheadWeight = float(0).toVar();
      // A point's light, spread evenly over its disc: what reaches the pixel
      // of what a tap stands for (an area, over π) is that over the disc's
      // area, if the disc reaches it; to the layer in front, the pixel's own,
      // or the one behind (by more than a pixel of blur either way).
      const take = (p, d, share) => {
        const tap = prepared.load(ivec2(p)).toConst(), disc = tap.a;
        const size = max(abs(disc), .5), light = share.div(size.mul(size)).mul(clamp(size.sub(d).add(.5), 0, 1)).toConst();
        const inFront = clamp(own.sub(disc).sub(1), 0, 1), farther = clamp(disc.sub(own).sub(1), 0, 1);
        const a = light.mul(inFront), b = light.mul(farther), l = light.sub(a).sub(b);
        ahead.addAssign(tap.rgb.mul(a)); aheadWeight.addAssign(a);
        behind.addAssign(tap.rgb.mul(b)); behindWeight.addAssign(b);
        level.addAssign(tap.rgb.mul(l)); levelWeight.addAssign(l);
      };
      // Every pixel within two and a half, each standing for itself (a
      // square pixel's area); past that, taps spread evenly over the ring out
      // to R, as many as keep them about `spacing` apart, up to `taps`.
      for (const [x, y] of close) take(within(t.add(vec2(x, y)), half), float(Math.hypot(x, y)), float(1 / Math.PI));
      const ring = max(R.mul(R).sub(NEAR * NEAR), 0).toConst();
      const count = int(clamp(ceil(ring.mul(Math.PI / (this.spacing * this.spacing))), 0, this.taps)).toConst();
      const share = ring.div(max(float(count), 1)).toConst();
      // A golden-angle spiral, turned by a different angle at every pixel.
      const turn = fract(fract(dot(t, vec2(.06711056, .00583715))).mul(52.9829189)).mul(Math.PI * 2);
      const way = vec2(turn.cos(), turn.sin()).toVar();
      const cg = Math.cos(GOLDEN), sg = Math.sin(GOLDEN);
      Loop({ start: int(0), end: count, type: 'int' }, ({ i }) => {
        const r = sqrt(float(NEAR * NEAR).add(ring.mul(float(i).add(.5).div(float(count))))).toConst();
        const p = within(floor(t.add(.5).add(way.mul(r))), half).toConst();
        way.assign(vec2(way.x.mul(cg).sub(way.y.mul(sg)), way.x.mul(sg).add(way.y.mul(cg))));
        take(p, r, share);
      });
      // What is as far as the pixel covers it by as much of its light as
      // reaches it; what is behind, seen past it, the rest (or, with nothing
      // behind, it fills the rest itself).
      const covered = min(levelWeight, 1);
      const levelColor = level.div(levelWeight);
      const behindColor = behind.add(levelColor.mul(1e-5)).div(behindWeight.add(1e-5));
      const back = levelColor.mul(covered).add(behindColor.mul(covered.oneMinus()));
      const cover = min(aheadWeight, 1);
      return Gathered(vec4(back, own), vec4(ahead.div(max(aheadWeight, 1e-6)).mul(cover), cover));
    });
    // (Two outputs, the layer behind and the one in front: a struct out of
    // the function, its members the material's outputs.)
    const gathered = gather().toConst();
    this._materials[3].fragmentNode = outputStruct(gathered.get('back'), gathered.get('front'));

    // smooth: the gather's few taps leave a grain; a tent a pixel wide over
    // it, among pixels as blurred as this one, where it is blurred by more.
    const rawBack = texture(this._gatheredRT.textures[0]), rawFront = texture(this._gatheredRT.textures[1]);
    const smooth = Fn(() => {
      const t = texel(half).toConst();
      const centre = rawBack.load(ivec2(t)).toConst(), own = centre.a;
      const sumBack = centre.rgb.mul(4).toVar(), weightBack = float(4).toVar();
      const sumFront = rawFront.load(ivec2(t)).mul(4).toVar();
      const blurred = smoothstep(1, 2, abs(own));
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
        if (!x && !y) continue;
        const q = ivec2(within(t.add(vec2(x, y)), half)), tent = (2 - Math.abs(x)) * (2 - Math.abs(y));
        const g = rawBack.load(q);
        const w = clamp(float(1).sub(abs(g.a.sub(own)).div(abs(own).mul(.25).add(1))), 0, 1).mul(blurred).mul(tent);
        sumBack.addAssign(g.rgb.mul(w)); weightBack.addAssign(w);
        sumFront.addAssign(rawFront.load(q).mul(tent));
      }
      return Gathered(vec4(sumBack.div(weightBack), own), sumFront.div(16));
    });
    const smoothed = smooth().toConst();
    this._materials[4].fragmentNode = outputStruct(smoothed.get('back'), smoothed.get('front'));

    // compose
    this._materials[5].fragmentNode = Fn(() => {
      const p = texel(full).toConst();
      const sharp = color.load(ivec2(p)).toConst();
      const own = discAt(p).toConst();
      // The blur behind, from the four half-resolution pixels round this
      // one, each as it is near this one, and as its blur reaches this one or
      // it is as far: a pixel in focus does not spill into the blur beside it
      // (bilinear, it left a rim a pixel wide round what was sharp), but the
      // blurred edge of what is out of focus runs on across it (taking only
      // those as far, at first, cut every blurred outline in two).
      const h = p.add(.5).mul(.5).sub(.5), base = floor(h).toConst(), f = h.sub(base).toConst();
      const sum = vec3(0).toVar(), weight = float(1e-6).toVar();
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const g = behind.load(ivec2(within(base.add(vec2(x, y)), half)));
        const bilinear = (x ? f.x : f.x.oneMinus()).mul(y ? f.y : f.y.oneMinus());
        const w = bilinear.mul(max(clamp(float(1).sub(abs(g.a.sub(own))), 0, 1), clamp(abs(g.a).sub(.5), 0, 1))).add(bilinear.mul(1e-4));
        sum.addAssign(g.rgb.mul(w)); weight.addAssign(w);
      }
      const ahead = front.sample(uv());
      const blurred = mix(sharp.rgb, sum.div(weight), smoothstep(.25, 1, abs(own)));
      return vec4(blurred.mul(ahead.a.oneMinus()).add(ahead.rgb), 1);
    })();

    for (const m of this._materials) { m.contextNode = shared; m.needsUpdate = true; }
    builder.getNodeProperties(this).color = color;
    return this._textureNode;
  }

  dispose() {
    super.dispose();
    for (const t of [this._preparedRT, this._reachRT, this._spreadRT, this._gatheredRT, this._smoothedRT, this._resultRT]) t.dispose();
    for (const m of this._materials) m.dispose();
  }
}

export const lensBlur = (color, depth, camera, options) => new LensBlurNode(color, depth, camera, options);
