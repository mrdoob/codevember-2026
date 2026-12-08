// The undergrowth's prototypes and instances, as the GPU draws them
// (vegetation.js): each prototype a mesh in its own frame, built here; each
// instance a place, a scale and a rotation of one.
//
// Plain JavaScript, no three: the tests build the vegetation in Node.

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

// Everything to draw: prototypes and instances of them (a place, a scale
// and a rotation each). A prototype may be drawn only from `near` to `far`
// metres from the eye (its instance's origin): its levels of detail.
export function createLibrary() {
  const prototypes = [], instances = [];
  return {
    prototypes, instances,
    // Returns the prototype's number.
    add(mesh, { near = 0, far = 1e3, name = '' } = {}) {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < mesh.position.length; i += 3) for (let j = 0; j < 3; j++) { lo[j] = Math.min(lo[j], mesh.position[i + j]); hi[j] = Math.max(hi[j], mesh.position[i + j]); }
      prototypes.push({ mesh, near, far, name, lo, hi });
      return prototypes.length - 1;
    },
    // A rotation as a quaternion [x, y, z, w].
    place(prototype, position, scale = 1, rotation = [0, 0, 0, 1]) {
      instances.push({ prototype, position, scale, rotation });
      return instances.length - 1;
    },
    get counts() {
      let vertices = 0, triangles = 0, instanceTriangles = 0;
      for (const { mesh } of prototypes) { vertices += mesh.position.length / 3; triangles += mesh.index.length / 3; }
      for (const i of instances) instanceTriangles += prototypes[i.prototype].mesh.index.length / 3;
      return { prototypes: prototypes.length, vertices, triangles, instances: instances.length, instanceTriangles };
    },
    // Packed for the GPU:
    //   vertices    every prototype's, one after another: x, y, z, t (float,
    //               4 a vertex), from `firstVertex` on for each;
    //   attributes  the normal (bits 0 to 23), kind (24 to 27), tone (28 to 31);
    //   indices     each prototype's triangles, as indices into all the
    //               vertices;
    //   bounds      each prototype's bound in its own frame (x, y, z, radius);
    //   transforms  each instance's place and scale, then its rotation;
    //   prototypeOf each instance's prototype;
    //   runStart    where each prototype's run of the list of instances drawn
    //               starts (each as long as it has instances).
    pack() {
      const firstVertex = [];
      let count = 0;
      for (const { mesh } of prototypes) { firstVertex.push(count); count += mesh.position.length / 3; }
      const vertices = new Float32Array(count * 4), attributes = new Uint32Array(count);
      prototypes.forEach(({ mesh }, k) => {
        for (let i = 0, v = firstVertex[k]; i < mesh.position.length / 3; i++, v++) {
          vertices.set([mesh.position[i * 3], mesh.position[i * 3 + 1], mesh.position[i * 3 + 2], mesh.t[i]], v * 4);
          attributes[v] = (encodeNormal(mesh.normal[i * 3], mesh.normal[i * 3 + 1], mesh.normal[i * 3 + 2]) | (mesh.kind[i] & 15) << 24 | (mesh.tone[i] & 15) << 28) >>> 0;
        }
      });
      const indices = prototypes.map(({ mesh }, k) => Uint32Array.from(mesh.index, v => v + firstVertex[k]));
      const bounds = new Float32Array(prototypes.length * 4);
      prototypes.forEach(({ mesh: { position: p }, lo, hi }, k) => {
        const c = [0, 1, 2].map(j => (lo[j] + hi[j]) / 2);
        let r = 0;
        for (let i = 0; i < p.length; i += 3) r = Math.max(r, Math.hypot(p[i] - c[0], p[i + 1] - c[1], p[i + 2] - c[2]));
        bounds.set([...c, r], k * 4);
      });
      const transforms = new Float32Array(instances.length * 8), prototypeOf = new Uint32Array(instances.length), runs = new Array(prototypes.length).fill(0);
      instances.forEach((inst, i) => { transforms.set([...inst.position, inst.scale, ...inst.rotation], i * 8); prototypeOf[i] = inst.prototype; runs[inst.prototype]++; });
      const runStart = [];
      runs.reduce((at, n) => { runStart.push(at); return at + n; }, 0);
      return { vertices, attributes, firstVertex, indices, bounds, transforms, prototypeOf, runStart };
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
