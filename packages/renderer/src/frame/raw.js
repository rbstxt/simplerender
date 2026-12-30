/**
 * Hands the frames to a program outside the browser: YUV 4:2:0 (BT.709, limited range) over a WebSocket, each after its number,
 * and the sound as 16-bit stereo. For the command, where FFmpeg encodes.
 */
const PACK = /* wgsl */ `
@group(0) @binding(0) var frame: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> out: array<u32>;

fn at(x: u32, y: u32) -> vec3f { return textureLoad(frame, vec2u(x, y), 0).rgb; }
fn byte(v: f32) -> u32 { return u32(clamp(floor(v + 0.5), 0.0, 255.0)); }
fn luma(c: vec3f) -> u32 { return byte(16.0 + 219.0 * dot(c, vec3f(0.2126, 0.7152, 0.0722))); }

@compute @workgroup_size(8, 8) fn pack_luma(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(frame);
  if (id.x * 4u >= size.x || id.y >= size.y) { return; }
  let x = id.x * 4u;
  out[id.y * size.x / 4u + id.x] = luma(at(x, id.y)) | (luma(at(x + 1u, id.y)) << 8u)
    | (luma(at(x + 2u, id.y)) << 16u) | (luma(at(x + 3u, id.y)) << 24u);
}

// Rows of chroma may start within a word, so one invocation writes 4 values counted from the start of the plane.
@compute @workgroup_size(64) fn pack_chroma(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(frame);
  let half = size / 2u;
  let count = half.x * half.y;
  let word = id.y * 65535u * 64u + id.x;
  if (word * 4u >= count) { return; }
  var u = 0u;
  var v = 0u;
  for (var i = 0u; i < 4u; i++) {
    let n = word * 4u + i;
    if (n >= count) { break; }
    let x = n % half.x * 2u;
    let y = n / half.x * 2u;
    let c = (at(x, y) + at(x + 1u, y) + at(x, y + 1u) + at(x + 1u, y + 1u)) / 4.0;
    let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
    u |= byte(128.0 + 224.0 * (c.b - l) / 1.8556) << (8u * i);
    v |= byte(128.0 + 224.0 * (c.r - l) / 1.5748) << (8u * i);
  }
  let start = size.x * size.y / 4u;
  out[start + word] = u;
  out[start + count / 4u + word] = v;
}
`;
const WAITING = 3; // frames on their way at the same time

/** `width` and `height` are multiples of 4. `url`: takes the frames as ws:, and the sound with POST. */
export async function openOutput({ post: { device, picture }, width, height, url }) {
  const size = width * height * 3 / 2;
  const module = device.createShaderModule({ code: PACK });
  const layout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: {} },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
  ] });
  const [luma, chroma] = await Promise.all(["pack_luma", "pack_chroma"].map((entryPoint) => device.createComputePipelineAsync({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint },
  })));
  const packed = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const free = Array.from({ length: WAITING }, () => ({
    buffer: device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
    message: new Uint8Array(4 + size),
  }));

  const socket = new WebSocket(url.replace(/^http/, "ws"));
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error("The frames could not be handed over"));
  });
  const answers = [];
  let failure = null, sent = Promise.resolve();
  const fail = (error) => {
    failure ??= error;
    for (const { reject } of answers.splice(0)) reject(failure);
  };
  socket.onmessage = ({ data }) => (data === "ok" ? answers.shift()?.resolve() : fail(new Error(data)));
  socket.onclose = () => fail(new Error("The connection for frames was closed"));

  const onWay = new Set();
  const send = async (n, slot) => {
    const { buffer, message } = slot;
    const before = sent;
    const turn = (async () => {
      await buffer.mapAsync(GPUMapMode.READ);
      message.set(new Uint8Array(buffer.getMappedRange()), 4);
      buffer.unmap();
      new DataView(message.buffer).setUint32(0, n, true);
      await before; // in the order of the video
      if (failure) throw failure;
      const { promise, resolve, reject } = Promise.withResolvers();
      answers.push({ resolve, reject });
      socket.send(message);
      return { taken: promise };
    })();
    sent = turn;
    await (await turn).taken;
    free.push(slot);
  };
  return {
    async add(n) {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setBindGroup(0, device.createBindGroup({ layout, entries: [{ binding: 0, resource: picture().createView() }, { binding: 1, resource: { buffer: packed } }] }));
      pass.setPipeline(luma);
      pass.dispatchWorkgroups(Math.ceil(width / 32), Math.ceil(height / 8));
      pass.setPipeline(chroma);
      const groups = Math.ceil(width * height / 16 / 64);
      pass.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535));
      pass.end();
      const slot = free.pop();
      encoder.copyBufferToBuffer(packed, slot.buffer);
      device.queue.submit([encoder.finish()]);
      const way = send(n, slot).catch(fail).finally(() => onWay.delete(way));
      onWay.add(way);
      while (!free.length && !failure) await Promise.race(onWay);
      if (failure) throw failure;
    },
    async finish(buffer) {
      await Promise.all(onWay);
      if (failure) throw failure;
      socket.onclose = null;
      socket.close();
      if (buffer) {
        const channels = [buffer.getChannelData(0), buffer.getChannelData(1)], samples = new Int16Array(buffer.length * 2);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.round(Math.max(-1, Math.min(1, channels[i & 1][i >> 1])) * 32767);
        const response = await fetch(url, { method: "POST", body: samples });
        if (!response.ok) throw new Error(await response.text());
      }
      return {};
    },
  };
}
