/**
 * WebGPU version of ZSMB (from Zoidium, MIT: zsmb.LICENSE): motion estimation and
 * reconstruction stay on the GPU, so no pixel is ever read back.
 *
 * All working arrays live in one storage buffer `m`; every dispatch gets its offsets from a
 * uniform. The dispatch list depends only on the frame size, so it is built once per frame slot.
 * What the estimate cannot explain is not blurred: `trust` checks every place's motion against the
 * other picture, and `gated` gives up when most of the picture has no match (a cut). Before that,
 * `guess` tries every shift and size of the picture as a whole: whips and fast zooms look like cuts otherwise.
 * The first picture after a cut takes its motion from the one after it, whose field is needed anyway.
 * Field rows run bottom-up like the WebGL original, because the matching sweeps depend on order.
 */

const gaussian = (radius) => {
  const k = Array.from({ length: 2 * radius + 1 }, (_, i) => 2 ** (-9 * (i - radius) ** 2 / radius ** 2));
  const sum = k.reduce((a, b) => a + b);
  return k.map((v) => v / sum);
};
// binomial (5 taps), gaussian 5 (11 taps), gaussian 7 (15 taps)
const KERNELS = [[1, 4, 6, 4, 1].map((v) => v / 16), gaussian(5), gaussian(7)];
const KERNEL_OFFSETS = [0, 5, 16];
const BINOMIAL = 0, G5 = 1, G7 = 2;
const ZOOMS = 13, ZOOM_RANGE = 1.3; // sizes tried for the picture as a whole, up to 2 ** ZOOM_RANGE
const REACH = 0.3; // and shifts, up to this part of the picture
const FINE = [2, 1, 1, .5, .5, .25]; // steps, in places of the field, that narrow the best one down
const SLOTS = 3; // the pictures before, at and after the drawn one
const STOPPED = 0, SEARCHING = 1, STILL = 2; // m[slot]: what the search between a picture and the one before found; m[SLOTS + slot]: whether to try the picture as a whole

const COMMON = /* wgsl */ `
struct P {
  src: u32, dst: u32, a: u32, b: u32,
  w: u32, h: u32, nw: u32, nh: u32,
  ch: u32, k: u32, taps: u32, dir: u32,
  f: f32, n: u32, vec: u32, gate: u32, // gate: 1 + the slot whose search this belongs to, or 0
};
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(2) var frame: texture_2d<f32>;
@group(0) @binding(3) var smp: sampler;
`;

const COMPUTE = /* wgsl */ `
${COMMON}
@group(0) @binding(1) var<storage, read_write> m: array<f32>;
const KERNEL = array<f32, 31>(${KERNELS.flat().map((v) => v.toPrecision(9)).join(", ")});

fn stopped() -> bool { return p.gate > 0u && m[p.gate - 1u] != 1.0; }

fn lerp4(base: u32, w: u32, h: u32, pos: vec2f, ch: u32, c: u32) -> f32 {
  let q = clamp(pos, vec2f(0.0), vec2f(f32(w - 1u), f32(h - 1u)));
  let i = vec2u(floor(q));
  let f = q - floor(q);
  let j = min(i + 1u, vec2u(w - 1u, h - 1u));
  return (1.0 - f.y) * ((1.0 - f.x) * m[base + (i.y * w + i.x) * ch + c] + f.x * m[base + (i.y * w + j.x) * ch + c])
    + f.y * ((1.0 - f.x) * m[base + (j.y * w + i.x) * ch + c] + f.x * m[base + (j.y * w + j.x) * ch + c]);
}

@compute @workgroup_size(64) fn grey(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= p.n) { return; }
  let size = vec2f(f32(p.w), f32(p.h));
  let uv = (vec2f(f32(id.x % p.w), f32(id.x / p.w)) + 0.5) / size;
  let c = floor(textureSampleLevel(frame, smp, vec2f(uv.x, 1.0 - uv.y), 0.0).rgb * 255.0 + 0.5);
  m[p.dst + id.x] = dot(c, vec3f(0.3, 0.59, 0.11));
}

@compute @workgroup_size(64) fn blur(@builtin(global_invocation_id) id: vec3u) {
  if (stopped()) { return; }
  if (id.x >= p.n) { return; }
  let c = id.x % p.ch;
  let i = id.x / p.ch;
  let at = vec2i(i32(i % p.w), i32(i / p.w));
  let step = select(vec2i(0, 1), vec2i(1, 0), p.dir == 0u);
  let last = vec2i(i32(p.w) - 1, i32(p.h) - 1);
  let radius = i32(p.taps / 2u);
  var v = 0.0;
  for (var t = 0; t < i32(p.taps); t++) {
    let q = clamp(at + step * (t - radius), vec2i(0), last);
    v += m[p.src + u32(q.y * i32(p.w) + q.x) * p.ch + c] * KERNEL[p.k + u32(t)];
  }
  m[p.dst + id.x] = v;
}

// w,h -> nw,nh. Vectors are rescaled to the new pixel size and multiplied by f.
@compute @workgroup_size(64) fn resize(@builtin(global_invocation_id) id: vec3u) {
  if (stopped()) { return; }
  if (id.x >= p.n) { return; }
  let c = id.x % p.ch;
  let i = id.x / p.ch;
  let s = vec2f(f32(p.w - 1u) / f32(max(1u, p.nw - 1u)), f32(p.h - 1u) / f32(max(1u, p.nh - 1u)));
  let v = lerp4(p.src, p.w, p.h, vec2f(f32(i % p.nw), f32(i / p.nw)) * s, p.ch, c);
  m[p.dst + id.x] = select(v, v / s[c], p.vec == 1u);
}

@compute @workgroup_size(64) fn subtract(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < p.n) { m[p.dst + id.x] = m[p.a + id.x] - m[p.b + id.x]; }
}

@compute @workgroup_size(64) fn scale(@builtin(global_invocation_id) id: vec3u) {
  if (stopped()) { return; }
  if (id.x < p.n) { m[p.dst + id.x] = select(m[p.dst + id.x] * p.f, 0.0, p.f == 0.0); }
}

// a: image, dst: gradient (2 channels), b: structure tensor (3 channels)
@compute @workgroup_size(64) fn gradient(@builtin(global_invocation_id) id: vec3u) {
  if (stopped()) { return; }
  let i = id.x;
  if (i >= p.n) { return; }
  let x = i % p.w;
  let y = i / p.w;
  let l = max(x, 1u) - 1u;
  let r = min(p.w - 1u, x + 1u);
  let d = max(y, 1u) - 1u;
  let u = min(p.h - 1u, y + 1u);
  let gx = (m[p.a + y * p.w + r] - m[p.a + y * p.w + l]) / f32(max(1u, r - l));
  let gy = (m[p.a + u * p.w + x] - m[p.a + d * p.w + x]) / f32(max(1u, u - d));
  m[p.dst + 2u * i] = gx;
  m[p.dst + 2u * i + 1u] = gy;
  m[p.b + 3u * i] = gx * gx;
  m[p.b + 3u * i + 1u] = gx * gy;
  m[p.b + 3u * i + 2u] = gy * gy;
}

// a: current, b: previous, src: vectors, nw: gradient offset
@compute @workgroup_size(64) fn residual(@builtin(global_invocation_id) id: vec3u) {
  if (stopped()) { return; }
  let i = id.x;
  if (i >= p.n) { return; }
  let q = vec2f(f32(i % p.w) + m[p.src + 2u * i], f32(i / p.w) + m[p.src + 2u * i + 1u]);
  var r = 0.0;
  if (q.x >= 0.0 && q.y >= 0.0 && q.x <= f32(p.w - 1u) && q.y <= f32(p.h - 1u)) {
    r = lerp4(p.b, p.w, p.h, q, 1u, 0u) - m[p.a + i];
  }
  m[p.dst + 2u * i] = r * m[p.nw + 2u * i];
  m[p.dst + 2u * i + 1u] = r * m[p.nw + 2u * i + 1u];
}

// a: tensor, b: smoothed residual, dst: vectors
@compute @workgroup_size(64) fn solve(@builtin(global_invocation_id) id: vec3u) {
  if (stopped()) { return; }
  let i = id.x;
  if (i >= p.n) { return; }
  let xx = m[p.a + 3u * i];
  let xy = m[p.a + 3u * i + 1u];
  let yy = m[p.a + 3u * i + 2u];
  let det = xx * yy - xy * xy;
  if (abs(det) <= 40.0) { return; }
  let bx = m[p.b + 2u * i];
  let by = m[p.b + 2u * i + 1u];
  m[p.dst + 2u * i] -= (yy * bx - xy * by) / det;
  m[p.dst + 2u * i + 1u] -= (xx * by - xy * bx) / det;
}

fn score(x: i32, y: i32, v: vec2f) -> f32 {
  let q = vec2f(f32(x), f32(y)) + v;
  if (!(q.x >= 1.0 && q.y >= 1.0 && q.x < f32(p.w - 1u) && q.y < f32(p.h - 1u))) { return 1e30; }
  var sum = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let d = m[p.a + u32((y + dy) * i32(p.w) + x + dx)] - lerp4(p.b, p.w, p.h, q + vec2f(f32(dx), f32(dy)), 1u, 0u);
      sum += d * d;
    }
  }
  return sum;
}

// Each pixel may take over the vector of the pixel before it. Lines along the sweep are
// independent of each other, so one invocation walks one line.
@compute @workgroup_size(32) fn sweep(@builtin(global_invocation_id) id: vec3u) {
  let horizontal = p.dir < 2u;
  let lines = select(p.w, p.h, horizontal) - 2u;
  if (id.x >= lines || stopped()) { return; }
  let line = i32(id.x) + 1;
  let length = i32(select(p.h, p.w, horizontal)) - 2;
  let back = (p.dir & 1u) == 1u;
  for (var t = 0; t < length; t++) {
    let at = select(1 + t, length - t, back);
    let before = select(at - 1, at + 1, back);
    let q = select(vec2i(line, at), vec2i(at, line), horizontal);
    let o = select(vec2i(line, before), vec2i(before, line), horizontal);
    let i = p.dst + 2u * u32(q.y * i32(p.w) + q.x);
    let j = p.dst + 2u * u32(o.y * i32(p.w) + o.x);
    let mine = vec2f(m[i], m[i + 1u]);
    let other = vec2f(m[j], m[j + 1u]);
    if (all(mine == other)) { continue; }
    if (score(q.x, q.y, other) < score(q.x, q.y, mine)) {
      m[i] = other.x;
      m[i + 1u] = other.y;
    }
  }
}

fn copyVector(to: u32, from_: u32) {
  m[p.dst + 2u * to] = m[p.dst + 2u * from_];
  m[p.dst + 2u * to + 1u] = m[p.dst + 2u * from_ + 1u];
}
@compute @workgroup_size(1) fn edges() {
  if (stopped()) { return; }
  for (var x = 0u; x < p.w; x++) {
    copyVector(x, p.w + x);
    copyVector((p.h - 1u) * p.w + x, (p.h - 2u) * p.w + x);
  }
  for (var y = 0u; y < p.h; y++) {
    copyVector(y * p.w, y * p.w + 1u);
    copyVector(y * p.w + p.w - 1u, y * p.w + p.w - 2u);
  }
}

// Whether anything changed between picture a and b: rows first, then all of them.
@compute @workgroup_size(16) fn probe(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= p.h) { return; }
  var changed = 0.0;
  for (var i = id.x * p.w; i < (id.x + 1u) * p.w; i++) { changed = max(changed, abs(m[p.a + i] - m[p.b + i])); }
  m[p.dst + id.x] = changed;
}
@compute @workgroup_size(1) fn probed() {
  var changed = 0.0;
  for (var y = 0u; y < p.h; y++) { changed = max(changed, m[p.src + y]); }
  m[p.gate - 1u] = select(${STILL}.0, ${SEARCHING}.0, changed > 0.5);
}

/**
 * How well a patch of picture a matches picture b along the field, 0 to 1, and how much the place changed.
 * Differences in brightness alone do not count: flashes and fades have motion too.
 */
fn check(at: vec2f, field: u32, back: bool) -> vec2f {
  var still: array<f32, 25>;
  var moved: array<f32, 25>;
  var means = vec2f(0.0);
  for (var i = 0; i < 25; i++) {
    let q = at + vec2f(f32(i % 5 - 2), f32(i / 5 - 2));
    let own = lerp4(p.a, p.w, p.h, q, 1u, 0u);
    still[i] = own - lerp4(p.b, p.w, p.h, q, 1u, 0u);
    moved[i] = own - lerp4(p.b, p.w, p.h, q + select(vector(field, q), -came(field, q), back), 1u, 0u);
    means += vec2f(still[i], moved[i]);
  }
  means /= 25.0;
  var errors = vec2f(0.0);
  for (var i = 0; i < 25; i++) { errors += abs(vec2f(still[i], moved[i]) - means); }
  errors /= 25.0;
  return vec2f(1.0 - smoothstep(0.45, 0.85, max(0.0, errors.y - 1.0) / (errors.x + 1.5)), errors.x);
}
fn vector(base: u32, at: vec2f) -> vec2f {
  return vec2f(lerp4(base, p.w, p.h, at, 2u, 0u), lerp4(base, p.w, p.h, at, 2u, 1u));
}
fn came(base: u32, at: vec2f) -> vec2f { return vector(base, at - vector(base, at)); } // the motion with which a place goes on
fn place(i: u32) -> vec2f { return vec2f(f32(i % p.w), f32(i / p.w)); }

// a, b: pictures, src: vectors, dst: trust and change
@compute @workgroup_size(64) fn trust(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= p.n || stopped()) { return; }
  let result = check(place(i), p.src, false);
  m[p.dst + 2u * i] = result.x;
  m[p.dst + 2u * i + 1u] = result.y;
}

// Stops the search if more than nw% of the picture changed and nh% of that has no match.
@compute @workgroup_size(16) fn gate(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= p.h || stopped()) { return; }
  var sum = vec2f(0.0);
  for (var i = id.x * p.w; i < (id.x + 1u) * p.w; i++) {
    if (m[p.src + 2u * i + 1u] > 4.0) { sum += vec2f(1.0, 1.0 - m[p.src + 2u * i]); }
  }
  m[p.dst + 2u * id.x] = sum.x;
  m[p.dst + 2u * id.x + 1u] = sum.y;
}
@compute @workgroup_size(1) fn gated() {
  if (stopped()) { return; }
  var sum = vec2f(0.0);
  for (var y = 0u; y < p.h; y++) { sum += vec2f(m[p.src + 2u * y], m[p.src + 2u * y + 1u]); }
  if (sum.x * 100.0 > f32(p.nw * p.n) && sum.y * 100.0 > f32(p.nh) * sum.x) { m[p.gate - 1u] = ${STOPPED}.0; }
}

// Whether to look further: more than nw% of the picture changed and nh% of that has no match. ch: where to say so.
@compute @workgroup_size(1) fn wanting() {
  m[p.ch] = ${STOPPED}.0;
  if (stopped()) { return; }
  var sum = vec2f(0.0);
  for (var y = 0u; y < p.h; y++) { sum += vec2f(m[p.src + 2u * y], m[p.src + 2u * y + 1u]); }
  if (sum.x * 100.0 > f32(p.nw * p.n) && sum.y * 100.0 > f32(p.nh) * sum.x) { m[p.ch] = ${SEARCHING}.0; }
}

/**
 * A camera is the motion of the picture as a whole: the shift of its middle to picture b, and size times cos and sin of the turn.
 */
fn seen(camera: vec4f, at: vec2f) -> vec2f {
  let c = 0.5 * vec2f(f32(p.w - 1u), f32(p.h - 1u));
  let d = at - c;
  return c + camera.xy + vec2f(camera.z * d.x - camera.w * d.y, camera.w * d.x + camera.z * d.y);
}
fn camera(base: u32) -> vec4f { return vec4f(m[base], m[base + 1u], m[base + 2u], m[base + 3u]); }
// dir: 0 all shifts and sizes, 1 around the camera at src in steps of f
fn candidate(i: u32) -> vec4f {
  if (p.dir == 0u) {
    let size = exp2(f32(i32(i / (p.nw * p.nh)) - ${ZOOMS >> 1}) * ${(2 * ZOOM_RANGE / (ZOOMS - 1)).toFixed(6)});
    let shift = vec2f(f32(i % p.nw), f32(i / p.nw % p.nh)) - 0.5 * vec2f(f32(p.nw - 1u), f32(p.nh - 1u));
    return vec4f(shift * p.f, size, 0.0);
  }
  let near = camera(p.src);
  let k = vec4f(f32(i % 3u), f32(i / 3u % 3u), f32(i / 9u % 3u), f32(i / 27u % 3u)) - 1.0;
  return near + k * p.f * vec4f(1.0, 1.0, vec2f(2.0 / f32(p.w)));
}
@compute @workgroup_size(64) fn guess(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= p.n || stopped()) { return; }
  let candidate = candidate(id.x);
  var sum = 0.0;
  for (var y = 0u; y < p.h; y += 2u) { // every fourth place says enough
    for (var x = y / 2u % 2u; x < p.w; x += 2u) {
      let i = y * p.w + x;
      let q = seen(candidate, vec2f(f32(x), f32(y)));
      var e = abs(m[p.a + i] - m[p.b + i]);
      if (all(q >= vec2f(0.0)) && all(q <= vec2f(f32(p.w - 1u), f32(p.h - 1u)))) { e = abs(m[p.a + i] - lerp4(p.b, p.w, p.h, q, 1u, 0u)); }
      sum += sqrt(e);
    }
  }
  m[p.dst + id.x] = sum;
}
// dst: the best camera, what is left of the differences standing still, and with it
@compute @workgroup_size(1) fn choose() {
  if (stopped()) { return; }
  var best = 0u;
  for (var i = 1u; i < p.n; i++) { if (m[p.a + i] < m[p.a + best]) { best = i; } }
  let found = candidate(best);
  for (var c = 0u; c < 4u; c++) { m[p.dst + c] = found[c]; }
  m[p.dst + 4u + p.dir] = m[p.a + select(p.n / 2u, best, p.dir == 1u)];
}
fn differs(i: vec2i, q: vec2f) -> f32 {
  if (!(all(q >= vec2f(0.0)) && all(q <= vec2f(f32(p.w - 1u), f32(p.h - 1u))))) { return 4e3; }
  let at = vec2u(clamp(i, vec2i(0), vec2i(i32(p.w) - 1, i32(p.h) - 1)));
  let d = m[p.a + at.y * p.w + at.x] - lerp4(p.b, p.w, p.h, q, 1u, 0u);
  return d * d;
}
// Takes over the motion of the picture as a whole, where the own one is not clearly better.
@compute @workgroup_size(64) fn follow(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= p.n || stopped()) { return; }
  if (m[p.src + 5u] > 0.95 * m[p.src + 4u]) { return; } // hardly better than standing still
  let at = place(i);
  let whole = camera(p.src);
  let v = seen(whole, at) - at;
  let own = vec2f(m[p.dst + 2u * i], m[p.dst + 2u * i + 1u]);
  var errors = vec2f(0.0); // of the own motion, and of the camera's
  for (var k = 0; k < 9; k++) {
    let d = vec2i(k % 3, k / 3) - 1;
    let q = at + vec2f(d);
    errors += vec2f(differs(vec2i(q), q + own), differs(vec2i(q), seen(whole, q)));
  }
  if (errors.x * 2.0 + 9.0 < errors.y) { return; }
  m[p.dst + 2u * i] = v.x;
  m[p.dst + 2u * i + 1u] = v.y;
}
// The motion to draw with. a: picture, b: the next one, src: vectors, k: trust, nw: vectors of the next one,
// ch: its slot, dir: 1 without a picture before, 2 without one after.
@compute @workgroup_size(64) fn pick(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= p.n) { return; }
  let state = select(m[p.gate - 1u], ${STOPPED}.0, p.dir == 1u);
  var v = vec2f(0.0);
  if (state != ${STILL}.0) {
    var missing = 1.0;
    if (state == ${SEARCHING}.0) {
      let known = m[p.k + 2u * i];
      v = known * vec2f(m[p.src + 2u * i], m[p.src + 2u * i + 1u]);
      missing = (1.0 - known) * smoothstep(1.5, 4.0, m[p.k + 2u * i + 1u]); // what stands still needs none
    }
    if (missing > 0.0 && p.dir != 2u && m[p.ch] == ${SEARCHING}.0) {
      let at = place(i);
      v += missing * check(at, p.nw, true).x * came(p.nw, at);
    }
  }
  m[p.dst + 2u * i] = v.x;
  m[p.dst + 2u * i + 1u] = v.y;
}
`;

const RENDER = /* wgsl */ `
${COMMON}
@group(0) @binding(1) var<storage, read> m: array<f32>;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(select(-1.0, 3.0, i == 1u), select(-1.0, 3.0, i == 2u), 0.0, 1.0);
}

fn motion(q: vec2f) -> vec2f {
  let i = vec2u(floor(q));
  let f = q - floor(q);
  let j = min(i + 1u, vec2u(p.w - 1u, p.h - 1u));
  let at = p.src + 2u * vec4u(i.y * p.w + i.x, i.y * p.w + j.x, j.y * p.w + i.x, j.y * p.w + j.x);
  return mix(
    mix(vec2f(m[at.x], m[at.x + 1u]), vec2f(m[at.y], m[at.y + 1u]), f.x),
    mix(vec2f(m[at.z], m[at.z + 1u]), vec2f(m[at.w], m[at.w + 1u]), f.x), f.y);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let size = vec2f(f32(p.nw), f32(p.nh));
  let own = textureLoad(frame, vec2i(pos.xy), 0).rgb;
  if (p.f <= 0.0) { return vec4f(own, 1.0); }
  // The field is bottom-up: its y axis points against the texture's.
  let up = vec2f(pos.x, size.y - pos.y) - 0.5;
  let grid = vec2f(f32(p.w - 1u), f32(p.h - 1u)) / (size - 1.0);
  let reach = 0.5 * p.f * motion(up * grid) / grid * vec2f(1.0, -1.0);
  let len = length(reach);
  if (len < 0.000001) { return vec4f(own, 1.0); }
  // Between two pixels the sampler averages both, so long trails take every second position.
  let n = i32(min(2048.0, max(2.0, select(len, 16.0 + (len - 16.0) * 0.5, len > 16.0) + 1.0)));
  let step = reach / f32(n - 1);
  var sum = own;
  var total = 1.0;
  for (var i = 1; i < n; i++) {
    let d = f32(i) * step;
    let a = pos.xy + d;
    if (all(a >= vec2f(0.5)) && all(a < size + 0.5)) {
      sum += textureSampleLevel(frame, smp, a / size, 0.0).rgb;
      total += 1.0;
    }
    let b = pos.xy - d;
    if (all(b >= vec2f(0.5)) && all(b < size + 0.5)) {
      sum += textureSampleLevel(frame, smp, b / size, 0.0).rgb;
      total += 1.0;
    }
  }
  return vec4f(sum / total, 1.0);
}
`;

const ENTRY_POINTS = ["grey", "blur", "resize", "subtract", "scale", "gradient", "residual", "solve", "sweep", "edges", "probe", "probed", "trust", "gate", "gated", "wanting", "guess", "choose", "follow", "pick"];

/** The list of dispatches for one frame size, and where the resulting vectors are. */
function planField(width, height, sensitivity, detail) {
  let top = 2 * SLOTS; // after the states of the searches
  const alloc = (n) => { const at = top; top += n; return at; };
  const iw = Math.max(6, Math.floor(width / detail));
  const ih = Math.max(6, Math.floor(height / detail));
  const slots = (make) => Array.from({ length: SLOTS }, (_, slot) => make(slot));
  const levels = [];
  for (let w = Math.max(3, iw >> 1), h = Math.max(3, ih >> 1); w >= 3 && h >= 3; w >>= 1, h >>= 1) {
    levels.push({ w, h, image: slots(() => alloc(w * h)) });
  }
  const full = iw * ih, n0 = levels[0].w * levels[0].h;
  const temp = alloc(Math.max(full, 3 * n0)), work = alloc(full), low = alloc(full);
  const grad = alloc(2 * n0), tensor = alloc(3 * n0), b = alloc(2 * n0);
  const shifts = { nw: 2 * Math.round(levels[0].w * REACH / 2) + 1, nh: 2 * Math.round(levels[0].h * REACH / 2) + 1 };
  const guesses = alloc(ZOOMS * shifts.nw * shifts.nh), camera = alloc(6);
  const temporary = alloc(2 * n0), field = alloc(2 * n0);
  const vectors = slots(() => alloc(2 * n0)), trusted = slots(() => alloc(2 * n0));
  levels[0].grey = slots(() => alloc(n0));

  let list, gate = 0;
  const run = (kernel, params, groups) => list.push({ kernel, params: { gate, ...params }, groups: groups ?? Math.ceil(params.n / 64) });
  const blur = (src, dst, w, h, ch, kernel) => {
    const base = { w, h, ch, n: w * h * ch, k: KERNEL_OFFSETS[kernel], taps: KERNELS[kernel].length };
    run("blur", { ...base, src, dst: temp, dir: 0 });
    run("blur", { ...base, src: temp, dst, dir: 1 });
  };

  const pyramids = slots((slot) => {
    list = [];
    run("grey", { dst: work, w: iw, h: ih, n: full });
    blur(work, low, iw, ih, 1, BINOMIAL);
    let w = iw, h = ih;
    for (const level of levels) {
      run("resize", { src: low, dst: work, w, h, nw: level.w, nh: level.h, ch: 1, n: level.w * level.h });
      ({ w, h } = level);
      if (level.grey) run("resize", { src: work, dst: level.grey[slot], w, h, nw: w, nh: h, ch: 1, n: w * h });
      blur(work, low, w, h, 1, BINOMIAL);
      run("subtract", { a: work, b: low, dst: level.image[slot], n: w * h });
    }
    return list;
  });

  const depth = Math.max(0, levels.length + 2 * Math.log2(sensitivity));
  const start = Math.min(levels.length - 1, Math.floor(depth));
  const fraction = depth >= levels.length ? 1 : depth - start;
  const fields = slots((slot) => {
    const before = (slot + SLOTS - 1) % SLOTS;
    const [base] = levels;
    list = [];
    gate = slot + 1;
    run("probe", { a: base.grey[slot], b: base.grey[before], dst: work, w: base.w, h: base.h }, Math.ceil(base.h / 16));
    run("probed", { src: work, h: base.h }, 1);
    // The vectors change places at every level and end where the drawing looks for them.
    let vec = start % 2 ? temporary : vectors[slot], old = start % 2 ? vectors[slot] : temporary;
    const verify = ({ w, h, grey }, kernel, area, lost, ch) => {
      run("trust", { a: grey[slot], b: grey[before], src: vec, dst: trusted[slot], w, h, n: w * h });
      run("gate", { src: trusted[slot], dst: work, w, h }, Math.ceil(h / 16));
      run(kernel, { src: work, h, n: w * h, nw: area, nh: lost, ch }, 1);
    };
    const sweeps = ({ w, h, image }) => {
      for (let dir = 0; dir < 4; dir++) {
        run("sweep", { a: image[slot], b: image[before], dst: vec, w, h, dir }, Math.ceil(((dir < 2 ? h : w) - 2) / 32));
      }
      run("edges", { dst: vec, w, h }, 1);
    };
    const refine = ({ w, h, image }) => {
      const n = w * h;
      run("residual", { a: image[slot], b: image[before], src: vec, dst: b, nw: grad, w, h, n });
      blur(b, b, w, h, 2, G7);
      run("solve", { a: tensor, b, dst: vec, n });
      blur(vec, vec, w, h, 2, G5);
    };
    for (let l = start; l >= 0; l--) {
      const level = levels[l], { w, h, image } = level;
      const n = w * h, a = image[slot], prev = image[before];
      if (l === start) {
        run("scale", { dst: vec, n: 2 * n, f: 0 });
      } else {
        const from = levels[l + 1];
        [vec, old] = [old, vec];
        run("resize", { src: old, dst: vec, w: from.w, h: from.h, nw: w, nh: h, ch: 2, vec: 1, n: 2 * n });
      }
      run("gradient", { a, dst: grad, b: tensor, w, h, n });
      blur(tensor, tensor, w, h, 3, G7);
      for (let i = 0; i < 3; i++) {
        refine(level);
        if (l === 0 && i === 1) sweeps(level);
      }
      if (l !== 0) sweeps(level);
      if (l === start) run("scale", { dst: vec, n: 2 * n, f: fraction });
    }
    // Steps too large to follow piece by piece look like a cut, until the picture as a whole is tried.
    verify(base, "wanting", 5, 25, SLOTS + slot);
    gate = 1 + SLOTS + slot;
    {
      const { w, h, grey } = base, pictures = { a: grey[slot], b: grey[before], w, h };
      const look = (params) => {
        run("guess", { ...pictures, ...shifts, ...params, src: camera, dst: guesses });
        run("choose", { ...shifts, ...params, w, h, a: guesses, src: camera, dst: camera }, 1);
      };
      look({ dir: 0, f: 2, n: ZOOMS * shifts.nw * shifts.nh });
      for (const f of FINE) look({ dir: 1, f, n: 81 });
      run("follow", { ...pictures, src: camera, dst: vec, n: w * h });
      refine(base);
      sweeps(base);
      refine(base);
    }
    gate = slot + 1;
    verify(base, "gated", 25, 55);
    gate = 0;
    return list;
  });
  // dir: 0 between two pictures, 1 for the first, 2 for the last
  const picks = [0, 1, 2].map((dir) => slots((slot) => {
    const next = (slot + 1) % SLOTS, { w, h, grey } = levels[0];
    list = [];
    run("pick", { gate: slot + 1, a: grey[slot], b: grey[next], src: vectors[slot], k: trusted[slot], nw: vectors[next], ch: next, dst: field, dir, w, h, n: n0 });
    return list;
  }));
  return { size: top, pyramids, fields, picks, field: { src: field, w: levels[0].w, h: levels[0].h } };
}

/**
 * Takes stage pictures, writes blurred frames to `canvas`. `amount` 0 turns the blur off. `sensitivity`: how large a motion is
 * followed piece by piece. `detail`: motion is looked for in a picture this many times smaller.
 */
export async function createPostProcessor(canvas, { width, height, amount, sensitivity = 0.7, detail = 8 }) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw Object.assign(new Error("WebGPU is not available"), { code: "no-webgpu" });
  const device = await adapter.requestDevice();
  let failure = null;
  device.addEventListener("uncapturederror", (e) => { failure ||= e.error; });
  device.lost.then((info) => { failure ||= new Error(`GPU device lost: ${info.message}`); });

  const plan = planField(width, height, sensitivity, detail);
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { hasDynamicOffset: true } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: {} },
      { binding: 3, visibility: GPUShaderStage.COMPUTE, sampler: {} },
    ],
  });
  const drawLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
    ],
  });
  const context = canvas.getContext("webgpu");
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });

  const compute = device.createShaderModule({ code: COMPUTE });
  const render = device.createShaderModule({ code: RENDER });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const [draw, ...kernels] = await Promise.all([
    device.createRenderPipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [drawLayout] }),
      vertex: { module: render },
      fragment: { module: render, targets: [{ format }] },
    }),
    ...ENTRY_POINTS.map((entryPoint) => device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module: compute, entryPoint } })),
  ]);
  const pipelines = Object.fromEntries(ENTRY_POINTS.map((name, i) => [name, kernels[i]]));

  const UINTS = ["src", "dst", "a", "b", "w", "h", "nw", "nh", "ch", "k", "taps", "dir"];
  const writeParams = (view, at, params) => {
    UINTS.forEach((name, i) => view.setUint32(at + 4 * i, params[name] ?? 0, true));
    view.setFloat32(at + 48, params.f ?? 0, true);
    view.setUint32(at + 52, params.n ?? 0, true);
    view.setUint32(at + 56, params.vec ?? 0, true);
    view.setUint32(at + 60, params.gate ?? 0, true);
  };
  const lists = [...plan.pyramids, ...plan.fields, ...plan.picks.flat()];
  const view = new DataView(new ArrayBuffer(256 * lists.reduce((n, l) => n + l.length, 0)));
  let at = 0;
  for (const list of lists) for (const d of list) { d.offset = at; writeParams(view, at, d.params); at += 256; }
  const upload = (data, usage) => {
    const buffer = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };
  const params = upload(view.buffer, GPUBufferUsage.UNIFORM);
  const drawView = new DataView(new ArrayBuffer(64));
  writeParams(drawView, 0, { ...plan.field, nw: width, nh: height, f: amount });
  const drawParams = upload(drawView.buffer, GPUBufferUsage.UNIFORM);
  const memory = device.createBuffer({ size: plan.size * 4, usage: GPUBufferUsage.STORAGE });
  const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  const slots = Array.from({ length: SLOTS }, (_, i) => i);
  const frames = slots.map(() => device.createTexture({
    size: [width, height],
    format: "rgba8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  }));
  const group = (groupLayout, uniform, i) => device.createBindGroup({
    layout: groupLayout,
    entries: [
      { binding: 0, resource: uniform },
      { binding: 1, resource: { buffer: memory } },
      { binding: 2, resource: frames[i].createView() },
      { binding: 3, resource: sampler },
    ],
  });
  const groups = slots.map((i) => group(layout, { buffer: params, size: 64 }, i));
  const drawGroups = slots.map((i) => group(drawLayout, { buffer: drawParams }, i));

  const dispatch = (pass, list, slot) => {
    for (const d of list) {
      pass.setPipeline(pipelines[d.kernel]);
      pass.setBindGroup(0, groups[slot], [d.offset]);
      pass.dispatchWorkgroups(d.groups);
    }
  };

  return {
    device,
    /** What was drawn last, in the same task only. */
    picture: () => context.getCurrentTexture(),
    /** Copies picture `frame` of the stage, centred: cut where it is larger, black where smaller. */
    capture(source, frame) {
      if (failure) throw failure;
      const slot = frame % SLOTS;
      const dx = Math.round((width - source.width) / 2), dy = Math.round((height - source.height) / 2);
      device.queue.copyExternalImageToTexture(
        { source, origin: [Math.max(0, -dx), Math.max(0, -dy)] },
        { texture: frames[slot], origin: [Math.max(0, dx), Math.max(0, dy)] },
        [Math.min(width, source.width), Math.min(height, source.height)],
      );
      if (!amount) return;
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      dispatch(pass, plan.pyramids[slot], slot);
      if (frame) dispatch(pass, plan.fields[slot], slot);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
    /** Draws picture `frame`, blurred along its motion. The one after it has to be captured, unless it is the `last`. */
    draw(frame, last) {
      const slot = frame % SLOTS;
      const encoder = device.createCommandEncoder();
      if (amount && !(last && !frame)) {
        const pass = encoder.beginComputePass();
        dispatch(pass, plan.picks[last ? 2 : frame ? 0 : 1][slot], slot);
        pass.end();
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store" }],
      });
      pass.setPipeline(draw);
      pass.setBindGroup(0, drawGroups[slot]);
      pass.draw(3);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
