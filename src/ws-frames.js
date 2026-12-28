/**
 * Minimal RFC 6455 WebSocket server endpoint for receiving large binary frames
 * from headless Chromium. fetch() uploads of 12 MB bodies crawl at ~16 MB/s per
 * browser through Chromium's network service; WebSocket messages do not.
 *
 * attachFrameSocket(server, path, onConnection) calls onConnection(conn) for each
 * client, where conn.onMessage(async (buf) => ...) receives each complete binary
 * message as a Buffer, and conn.send(text) sends a text message back.
 */
import crypto from "node:crypto";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function unmaskInPlace(buf, mask) {
  const len = buf.length;
  const m32 = mask.readUInt32LE(0);
  const words = len >>> 2;
  if ((buf.byteOffset & 3) === 0 && words > 0) {
    const u32 = new Uint32Array(buf.buffer, buf.byteOffset, words);
    for (let i = 0; i < words; i++) u32[i] ^= m32;
  } else {
    for (let i = 0; i < words * 4; i++) buf[i] ^= mask[i & 3];
  }
  for (let i = words * 4; i < len; i++) buf[i] ^= mask[i & 3];
}

export function attachFrameSocket(server, pathName, onConnection) {
  server.on("upgrade", (req, socket) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (url.pathname !== pathName) {
      socket.destroy();
      return;
    }
    const key = req.headers["sec-websocket-key"];
    const accept = crypto.createHash("sha1").update(key + GUID).digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.setNoDelay(true);

    let handler = null;
    let queue = Promise.resolve();
    const conn = {
      params: url.searchParams,
      onMessage(fn) { handler = fn; },
      send(text) {
        const payload = Buffer.from(text, "utf8");
        if (payload.length > 125) throw new Error("ws send: text too long");
        socket.write(Buffer.concat([Buffer.from([0x81, payload.length]), payload]));
      },
      close() { socket.end(); },
    };

    // Frame parser state
    let chunks = [];
    let buffered = 0;
    let msgParts = [];
    let msgOpcode = 0;
    let cur = null; // { opcode, fin, len, mask, payload, filled }

    const take = (n) => {
      // concatenate first n bytes out of chunks
      const out = Buffer.allocUnsafe(n);
      let off = 0;
      while (off < n) {
        const c = chunks[0];
        const k = Math.min(c.length, n - off);
        c.copy(out, off, 0, k);
        off += k;
        if (k === c.length) chunks.shift();
        else chunks[0] = c.subarray(k);
      }
      buffered -= n;
      return out;
    };
    const peek = (n) => (buffered >= n ? take(n) : null);

    function finishMessage(buf) {
      queue = queue.then(() => handler && handler(buf)).catch((err) => {
        console.error("[ws] handler error:", err?.stack || err);
        socket.destroy(err);
      });
    }

    socket.on("data", (data) => {
      chunks.push(data);
      buffered += data.length;
      for (;;) {
        if (!cur) {
          if (buffered < 2) return;
          const h = take(2);
          const fin = (h[0] & 0x80) !== 0;
          const opcode = h[0] & 0x0f;
          const masked = (h[1] & 0x80) !== 0;
          let len = h[1] & 0x7f;
          const extra = (len === 126 ? 2 : len === 127 ? 8 : 0) + (masked ? 4 : 0);
          cur = { fin, opcode, len, lenCode: len, masked, extra, header: null };
        }
        if (!cur.header) {
          if (buffered < cur.extra) return;
          const ext = take(cur.extra);
          let off = 0;
          if (cur.lenCode === 126) { cur.len = ext.readUInt16BE(0); off = 2; }
          else if (cur.lenCode === 127) { cur.len = Number(ext.readBigUInt64BE(0)); off = 8; }
          cur.mask = cur.masked ? ext.subarray(off, off + 4) : null;
          cur.header = true;
          cur.payload = Buffer.allocUnsafe(cur.len);
          cur.filled = 0;
        }
        while (cur.filled < cur.len && buffered > 0) {
          const c = chunks[0];
          const k = Math.min(c.length, cur.len - cur.filled);
          c.copy(cur.payload, cur.filled, 0, k);
          cur.filled += k;
          buffered -= k;
          if (k === c.length) chunks.shift();
          else chunks[0] = c.subarray(k);
        }
        if (cur.filled < cur.len) return;
        if (cur.mask) unmaskInPlace(cur.payload, cur.mask);
        const { opcode, fin, payload } = cur;
        cur = null;
        if (opcode === 0x8) { socket.end(); return; }
        if (opcode === 0x9) { socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload])); continue; }
        if (opcode === 0xa) continue;
        if (opcode !== 0) msgOpcode = opcode;
        msgParts.push(payload);
        if (fin) {
          const msg = msgParts.length === 1 ? msgParts[0] : Buffer.concat(msgParts);
          msgParts = [];
          if (msgOpcode === 0x2) finishMessage(msg);
        }
      }
    });
    socket.on("error", () => {});
    onConnection(conn);
  });
}
