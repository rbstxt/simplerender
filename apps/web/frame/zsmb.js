/**
 * WebGPU version of ZSMB (src/zsmb, from Zoidium, MIT): motion estimation and
 * reconstruction stay on the GPU, so no pixel is ever read back.
 *
 * All working arrays live in one storage buffer `m`; every dispatch gets its offsets from a
 * uniform. The dispatch list depends only on the frame size, so it is built once per frame slot.
 * Field rows run bottom-up like the WebGL original, because the matching sweeps depend on order.
 */
const SENSITIVITY = 0.7;
const ANALYSIS_DIVISOR = 8; // ZSMB Quality "1/2"

const gaussian = (radius) => {
  const k = Array.from({ length: 2 * radius + 1 }, (_, i) => 2 ** (-9 * (i - radius) ** 2 / radius ** 2));
  const sum = k.reduce((a, b) => a + b);
  return k.map((v) => v / sum);
};
// binomial (5 taps), gaussian 5 (11 taps), gaussian 7 (15 taps)
const KERNELS = [[1, 4, 6, 4, 1].map((v) => v / 16), gaussian(5), gaussian(7)];
const KERNEL_OFFSETS = [0, 5, 16];
const BINOMIAL = 0, G5 = 1, G7 = 2;

const COMMON = /* wgsl */ `
struct P {
  src: u32, dst: u32, a: u32, b: u32,
  w: u32, h: u32, nw: u32, nh: u32,
  ch: u32, k: u32, taps: u32, dir: u32,
  f: f32, n: u32, vec: u32, pad: u32,
};
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(2) var frame: texture_2d<f32>;
@group(0) @binding(3) var smp: sampler;
`;

const COMPUTE = /* wgsl */ `
${COMMON}
@group(0) @binding(1) var<storage, read_write> m: array<f32>;
const KERNEL = array<f32, 31>(${KERNELS.flat().map((v) => v.toPrecision(9)).join(", ")});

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
  if (id.x < p.n) { m[p.dst + id.x] = select(m[p.dst + id.x] * p.f, 0.0, p.f == 0.0); }
}

// a: image, dst: gradient (2 channels), b: structure tensor (3 channels)
@compute @workgroup_size(64) fn gradient(@builtin(global_invocation_id) id: vec3u) {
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
  if (id.x >= lines) { return; }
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
  for (var x = 0u; x < p.w; x++) {
    copyVector(x, p.w + x);
    copyVector((p.h - 1u) * p.w + x, (p.h - 2u) * p.w + x);
  }
  for (var y = 0u; y < p.h; y++) {
    copyVector(y * p.w, y * p.w + 1u);
    copyVector(y * p.w + p.w - 1u, y * p.w + p.w - 2u);
  }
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
  let n = i32(min(2048.0, max(2.0, floor(len + 1.0))));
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

const ENTRY_POINTS = ["grey", "blur", "resize", "subtract", "scale", "gradient", "residual", "solve", "sweep", "edges"];

/** The list of dispatches for one frame size, and where the resulting vectors are. */
function planField(width, height) {
  let top = 0;
  const alloc = (n) => { const at = top; top += n; return at; };
  const iw = Math.max(6, Math.floor(width / ANALYSIS_DIVISOR));
  const ih = Math.max(6, Math.floor(height / ANALYSIS_DIVISOR));
  const levels = [];
  for (let w = Math.max(3, iw >> 1), h = Math.max(3, ih >> 1); w >= 3 && h >= 3; w >>= 1, h >>= 1) {
    levels.push({ w, h, image: [alloc(w * h), alloc(w * h)] });
  }
  const full = iw * ih, n0 = levels[0].w * levels[0].h;
  const temp = alloc(Math.max(full, 3 * n0)), work = alloc(full), low = alloc(full);
  const grad = alloc(2 * n0), tensor = alloc(3 * n0), b = alloc(2 * n0);
  const vectors = [alloc(2 * n0), alloc(2 * n0)];

  let list;
  const run = (kernel, params, groups) => list.push({ kernel, params, groups: groups ?? Math.ceil(params.n / 64) });
  const blur = (src, dst, w, h, ch, kernel) => {
    const base = { w, h, ch, n: w * h * ch, k: KERNEL_OFFSETS[kernel], taps: KERNELS[kernel].length };
    run("blur", { ...base, src, dst: temp, dir: 0 });
    run("blur", { ...base, src: temp, dst, dir: 1 });
  };

  const pyramids = [0, 1].map((slot) => {
    list = [];
    run("grey", { dst: work, w: iw, h: ih, n: full });
    blur(work, low, iw, ih, 1, BINOMIAL);
    let w = iw, h = ih;
    for (const level of levels) {
      run("resize", { src: low, dst: work, w, h, nw: level.w, nh: level.h, ch: 1, n: level.w * level.h });
      ({ w, h } = level);
      blur(work, low, w, h, 1, BINOMIAL);
      run("subtract", { a: work, b: low, dst: level.image[slot], n: w * h });
    }
    return list;
  });

  const depth = Math.max(0, levels.length + 2 * Math.log2(SENSITIVITY));
  const start = Math.min(levels.length - 1, Math.floor(depth));
  const fraction = depth >= levels.length ? 1 : depth - start;
  let field;
  const fields = [0, 1].map((slot) => {
    list = [];
    let v = 0;
    for (let l = start; l >= 0; l--) {
      const { w, h, image } = levels[l];
      const n = w * h, a = image[slot], prev = image[1 - slot];
      if (l === start) {
        run("scale", { dst: vectors[v], n: 2 * n, f: 0 });
      } else {
        const from = levels[l + 1];
        run("resize", { src: vectors[v], dst: vectors[1 - v], w: from.w, h: from.h, nw: w, nh: h, ch: 2, vec: 1, n: 2 * n });
        v = 1 - v;
      }
      const vec = vectors[v];
      const sweeps = () => {
        for (let dir = 0; dir < 4; dir++) {
          run("sweep", { a, b: prev, dst: vec, w, h, dir }, Math.ceil(((dir < 2 ? h : w) - 2) / 32));
        }
        run("edges", { dst: vec, w, h }, 1);
      };
      run("gradient", { a, dst: grad, b: tensor, w, h, n });
      blur(tensor, tensor, w, h, 3, G7);
      for (let i = 0; i < 3; i++) {
        run("residual", { a, b: prev, src: vec, dst: b, nw: grad, w, h, n });
        blur(b, b, w, h, 2, G7);
        run("solve", { a: tensor, b, dst: vec, n });
        blur(vec, vec, w, h, 2, G5);
        if (l === 0 && i === 1) sweeps();
      }
      if (l !== 0) sweeps();
      if (l === start) run("scale", { dst: vec, n: 2 * n, f: fraction });
    }
    field = { src: vectors[v], w: levels[0].w, h: levels[0].h };
    return list;
  });
  return { size: top, pyramids, fields, field };
}

/** Takes stage pictures, writes blurred frames to `canvas`. `amount` 0 turns the blur off. */
export async function createPostProcessor(canvas, { width, height, amount }) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw Object.assign(new Error("WebGPU is not available"), { code: "no-webgpu" });
  const device = await adapter.requestDevice();
  let failure = null;
  device.addEventListener("uncapturederror", (e) => { failure ||= e.error; });
  device.lost.then((info) => { failure ||= new Error(`GPU device lost: ${info.message}`); });

  const plan = planField(width, height);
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
  context.configure({ device, format, alphaMode: "opaque" });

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
  };
  const lists = [...plan.pyramids, ...plan.fields];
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
  const frames = [0, 1].map(() => device.createTexture({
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
  const groups = [0, 1].map((i) => group(layout, { buffer: params, size: 64 }, i));
  const drawGroups = [0, 1].map((i) => group(drawLayout, { buffer: drawParams }, i));

  const dispatch = (pass, list, slot) => {
    for (const d of list) {
      pass.setPipeline(pipelines[d.kernel]);
      pass.setBindGroup(0, groups[slot], [d.offset]);
      pass.dispatchWorkgroups(d.groups);
    }
  };

  return {
    device,
    info: adapter.info,
    /** Copies the stage into slot 0 or 1, centred: cut where it is larger, black where smaller. */
    capture(source, slot) {
      if (failure) throw failure;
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
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
    /** Draws the frame in `slot`, blurred along its motion against the other slot. */
    draw(slot) {
      const encoder = device.createCommandEncoder();
      if (amount) {
        const pass = encoder.beginComputePass();
        dispatch(pass, plan.fields[slot], slot);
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
