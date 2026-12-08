// Meshlets: a mesh cut into small clusters of triangles, each with a bound,
// so that the GPU can decide, cluster by cluster, what to draw (a compute
// pass, vegetation.js) instead of the CPU, mesh by mesh. WebGPU has no mesh
// shaders, so a cluster is drawn as an instance of MAX_TRIANGLES triangles
// whose vertices the vertex shader reads from storage buffers itself (the
// cluster's own short list of vertices, and its triangles as three 8-bit
// indices into that list); a cluster with fewer triangles than that draws
// the rest as nothing.
//
// Plain JavaScript, no three: the tests build the vegetation in Node.
export const MAX_TRIANGLES = 128, MAX_VERTICES = 255;

// A growing triangle mesh (metres): each vertex with its normal, a number
// along the organ it belongs to (`t`, 0 to 1, for its colour) and two small
// integers, its kind (0 to 15) and a tone (0 to 15).
export function createMeshBuilder() {
  const position = [], normal = [], t = [], kind = [], tone = [], index = [];
  return {
    position, normal, t, kind, tone, index,
    get vertexCount() { return position.length / 3; },
    vertex(p, n, along, k, shade = 0) {
      position.push(p[0], p[1], p[2]); normal.push(n[0], n[1], n[2]); t.push(along); kind.push(k); tone.push(shade);
      return position.length / 3 - 1;
    },
    triangle(a, b, c) { index.push(a, b, c); },
    // Every vertex's normal from the triangles round it, by their areas, for
    // the vertices from `first` on (those that are left as they are given
    // keep theirs).
    smooth(first = 0) {
      for (let i = first * 3; i < normal.length; i++) normal[i] = 0;
      for (let k = 0; k < index.length; k += 3) {
        const a = index[k], b = index[k + 1], c = index[k + 2];
        if (a < first || b < first || c < first) continue;
        const ux = position[b * 3] - position[a * 3], uy = position[b * 3 + 1] - position[a * 3 + 1], uz = position[b * 3 + 2] - position[a * 3 + 2];
        const vx = position[c * 3] - position[a * 3], vy = position[c * 3 + 1] - position[a * 3 + 1], vz = position[c * 3 + 2] - position[a * 3 + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        for (const v of [a, b, c]) { normal[v * 3] += nx; normal[v * 3 + 1] += ny; normal[v * 3 + 2] += nz; }
      }
      for (let v = first; v < position.length / 3; v++) {
        const l = Math.hypot(normal[v * 3], normal[v * 3 + 1], normal[v * 3 + 2]) || 1;
        normal[v * 3] /= l; normal[v * 3 + 1] /= l; normal[v * 3 + 2] /= l;
      }
    }
  };
}

// Cut a mesh into meshlets: its triangles in the order they were made (the
// builders make them organ by organ, leaf by leaf, so neighbours are near
// one another in it), a new meshlet begun whenever the next triangle would
// take one past MAX_TRIANGLES or MAX_VERTICES, or would stretch its bound
// past `reach` (metres). Each meshlet: its vertices (indices into the mesh),
// its triangles (indices into its own vertices) and a sphere round them.
export function buildMeshlets(mesh, { maxTriangles = MAX_TRIANGLES, maxVertices = MAX_VERTICES, reach = Infinity } = {}) {
  const { position, index } = mesh, count = position.length / 3;
  const slot = new Int32Array(count).fill(-1), owner = new Int32Array(count).fill(-1);
  const meshlets = [];
  let current = null, lo = [0, 0, 0], hi = [0, 0, 0];
  const begin = () => {
    current = { vertices: [], triangles: [] };
    meshlets.push(current);
    lo = [Infinity, Infinity, Infinity]; hi = [-Infinity, -Infinity, -Infinity];
  };
  begin();
  for (let k = 0; k < index.length; k += 3) {
    const tri = [index[k], index[k + 1], index[k + 2]], id = meshlets.length - 1;
    let fresh = 0;
    for (const v of tri) if (owner[v] !== id) fresh++;
    // How far the bound would stretch.
    let span = 0;
    if (reach < Infinity && current.triangles.length) {
      for (let j = 0; j < 3; j++) {
        let a = lo[j], b = hi[j];
        for (const v of tri) { a = Math.min(a, position[v * 3 + j]); b = Math.max(b, position[v * 3 + j]); }
        span = Math.max(span, b - a);
      }
    }
    if (current.triangles.length + 1 > maxTriangles || current.vertices.length + fresh > maxVertices || span > reach) begin();
    const m = meshlets.length - 1, local = [0, 0, 0];
    tri.forEach((v, j) => {
      if (owner[v] !== m) { owner[v] = m; slot[v] = current.vertices.length; current.vertices.push(v); }
      local[j] = slot[v];
      for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], position[v * 3 + a]); hi[a] = Math.max(hi[a], position[v * 3 + a]); }
    });
    current.triangles.push(local);
  }
  if (!current.triangles.length) meshlets.pop();
  // The bound: the middle of the box, out to the farthest vertex.
  for (const m of meshlets) {
    const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
    for (const v of m.vertices) for (let j = 0; j < 3; j++) { a[j] = Math.min(a[j], position[v * 3 + j]); b[j] = Math.max(b[j], position[v * 3 + j]); }
    const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    let r = 0;
    for (const v of m.vertices) r = Math.max(r, Math.hypot(position[v * 3] - c[0], position[v * 3 + 1] - c[1], position[v * 3 + 2] - c[2]));
    m.sphere = [c[0], c[1], c[2], r];
  }
  return meshlets;
}

// A unit normal as two 12-bit numbers (octahedral: the octahedron's faces
// unfolded on to a square), in the low 24 bits of a word.
export function encodeNormal(x, y, z) {
  const s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / s, v = z / s;
  if (y < 0) { const pu = u; u = (1 - Math.abs(v)) * Math.sign(pu || 1); v = (1 - Math.abs(pu)) * Math.sign(v || 1); }
  const q = f => Math.max(0, Math.min(4095, Math.round((f * .5 + .5) * 4095)));
  return q(u) | q(v) << 12;
}
export function decodeNormal(word) {
  let u = (word & 4095) / 4095 * 2 - 1, v = (word >>> 12 & 4095) / 4095 * 2 - 1;
  const y = 1 - Math.abs(u) - Math.abs(v);
  if (y < 0) { const pu = u; u = (1 - Math.abs(v)) * Math.sign(pu || 1); v = (1 - Math.abs(pu)) * Math.sign(v || 1); }
  const l = Math.hypot(u, y, v);
  return [u / l, y / l, v / l];
}

// Everything to draw, as the GPU will read it: prototypes (meshes, cut into
// meshlets, in their own frames) and instances of them (a place, a scale and
// a rotation each). Every meshlet of every instance is one entry, the unit
// the GPU culls. A prototype may be drawn only from `near` to `far` metres
// from the eye (its instance's origin): its levels of detail.
export function createMeshletLibrary() {
  const prototypes = [], instances = [];
  let vertexTotal = 0, triangleTotal = 0, meshletTotal = 0;
  return {
    prototypes, instances,
    // Returns the prototype's number.
    add(mesh, { near = 0, far = 1e3, reach = Infinity, name = '' } = {}) {
      const meshlets = buildMeshlets(mesh, { reach });
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < mesh.position.length; i += 3) for (let j = 0; j < 3; j++) { lo[j] = Math.min(lo[j], mesh.position[i + j]); hi[j] = Math.max(hi[j], mesh.position[i + j]); }
      prototypes.push({ mesh, meshlets, near, far, name, firstMeshlet: meshletTotal, lo, hi });
      meshletTotal += meshlets.length;
      for (const m of meshlets) { vertexTotal += m.vertices.length; triangleTotal += m.triangles.length; }
      return prototypes.length - 1;
    },
    // A rotation as a quaternion [x, y, z, w].
    place(prototype, position, scale = 1, rotation = [0, 0, 0, 1]) {
      instances.push({ prototype, position, scale, rotation });
      return instances.length - 1;
    },
    get counts() {
      let entries = 0, triangles = 0;
      for (const i of instances) { const p = prototypes[i.prototype]; entries += p.meshlets.length; for (const m of p.meshlets) triangles += m.triangles.length; }
      return { prototypes: prototypes.length, meshlets: meshletTotal, vertices: vertexTotal, triangles: triangleTotal, instances: instances.length, entries, instanceTriangles: triangles };
    },
    // Packed for the GPU:
    //   vertices   x, y, z, t (float, 4 a vertex);
    //   attributes the normal (bits 0 to 23), kind (24 to 27), tone (28 to 31);
    //   triangles  three 8-bit indices into its meshlet's vertices a word;
    //   meshlets   first vertex, first triangle, triangle count, and the
    //              distances it is drawn between (millimetres, 16 bits each);
    //   spheres    each meshlet's bound (x, y, z, radius);
    //   transforms each instance's place and scale, then its rotation;
    //   entries    an instance and one of its meshlets.
    pack() {
      const vertices = new Float32Array(vertexTotal * 4), attributes = new Uint32Array(vertexTotal), triangles = new Uint32Array(triangleTotal);
      const meshlets = new Uint32Array(meshletTotal * 4), spheres = new Float32Array(meshletTotal * 4);
      let v = 0, t = 0, m = 0;
      for (const p of prototypes) {
        const { mesh } = p, band = Math.min(65535, Math.round(p.near * 1e3)) | Math.min(65535, Math.round(p.far * 1e3)) << 16;
        for (const ml of p.meshlets) {
          meshlets.set([v, t, ml.triangles.length, band >>> 0], m * 4);
          spheres.set(ml.sphere, m * 4);
          for (const i of ml.vertices) {
            vertices.set([mesh.position[i * 3], mesh.position[i * 3 + 1], mesh.position[i * 3 + 2], mesh.t[i]], v * 4);
            attributes[v] = (encodeNormal(mesh.normal[i * 3], mesh.normal[i * 3 + 1], mesh.normal[i * 3 + 2]) | (mesh.kind[i] & 15) << 24 | (mesh.tone[i] & 15) << 28) >>> 0;
            v++;
          }
          for (const [a, b, c] of ml.triangles) triangles[t++] = a | b << 8 | c << 16;
          m++;
        }
      }
      const transforms = new Float32Array(instances.length * 8);
      let entryCount = 0;
      instances.forEach((inst, i) => {
        transforms.set([...inst.position, inst.scale, ...inst.rotation], i * 8);
        entryCount += prototypes[inst.prototype].meshlets.length;
      });
      const entries = new Uint32Array(entryCount * 2);
      let e = 0;
      instances.forEach((inst, i) => {
        const p = prototypes[inst.prototype];
        for (let k = 0; k < p.meshlets.length; k++) { entries[e * 2] = i; entries[e * 2 + 1] = p.firstMeshlet + k; e++; }
      });
      return { vertices, attributes, triangles, meshlets, spheres, transforms, entries, entryCount };
    }
  };
}

// Quaternions: about a unit axis by an angle; the product a × b (b first);
// and a vector turned by one.
export const quatAxis = (axis, angle) => { const s = Math.sin(angle / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)]; };
export const quatMultiply = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
];
export function quatRotate(q, v, out = [0, 0, 0]) {
  const [x, y, z, w] = q;
  const cx = y * v[2] - z * v[1] + w * v[0], cy = z * v[0] - x * v[2] + w * v[1], cz = x * v[1] - y * v[0] + w * v[2];
  out[0] = v[0] + 2 * (y * cz - z * cy); out[1] = v[1] + 2 * (z * cx - x * cz); out[2] = v[2] + 2 * (x * cy - y * cx);
  return out;
}
// The rotation taking +y to the unit vector `up`, then turned `yaw` about it.
export function quatUp(up, yaw) {
  const turn = quatAxis([0, 1, 0], yaw);
  const ax = up[2], az = -up[0], s = Math.hypot(ax, az);
  if (s < 1e-9) return up[1] > 0 ? turn : quatMultiply(quatAxis([1, 0, 0], Math.PI), turn);
  return quatMultiply(quatAxis([ax / s, 0, az / s], Math.acos(Math.max(-1, Math.min(1, up[1])))), turn);
}
