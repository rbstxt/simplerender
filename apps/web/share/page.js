/** The page behind a link. */
const PICTURE = 1280; // the width of its picture at most, as in ../src/share.js
const escape = (value) => String(value).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** What a link shows. Discord plays the video in the chat when these tags are there: https://docs.discord.com/developers/link-previews/overview */
export function watchPage(video, origin) {
  const { id, title, author, project, width, height } = video, at = `${origin}/v/${id}`, shrunk = Math.min(1, PICTURE / width);
  const tags = {
    "og:site_name": "SimpleRender", "og:type": "video.other", "og:url": at, "og:title": title, "og:description": author,
    "og:image": `${at}.jpg`, "og:image:type": "image/jpeg", "og:image:width": Math.round(width * shrunk), "og:image:height": Math.round(height * shrunk),
    "og:video": `${at}.mp4`, "og:video:secure_url": `${at}.mp4`, "og:video:type": "video/mp4", "og:video:width": width, "og:video:height": height,
  };
  const source = !project ? "" : /^\/\d+$/.test(project) ? `https://scratch.mit.edu/projects${project}/` : `https://share.turbowarp.org/projects${project}`;
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <meta name="color-scheme" content="light dark">
  <title>${escape(title)} - SimpleRender</title>
  ${Object.entries(tags).filter(([, v]) => v).map(([k, v]) => `<meta property="${k}" content="${escape(v)}">`).join("\n  ")}
  <meta name="twitter:card" content="player">
  <style>
    @font-face { font-family: OpenMono; src: url("/fonts/OpenMono-Regular.woff2") format("woff2"); }
    :root { color-scheme: light dark; --line: light-dark(#0000001a, #ffffff1a); --weak: light-dark(#6b6b6b, #a0a0a0); }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; align-content: center; justify-items: center; padding: 24px; background: light-dark(#f8f8f8, #080808); color: light-dark(#171717, #ededed); font: 14px/20px system-ui, sans-serif; }
    main { width: min(100%, calc((100vh - 170px) * ${(width / height).toFixed(4)})); min-width: min(100%, 320px); }
    video { display: block; width: 100%; aspect-ratio: ${width} / ${height}; border-radius: 10px; background: #000; outline: 1px solid var(--line); }
    div { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; margin-top: 14px; }
    h1 { margin: 0; font-size: 16px; line-height: 22px; font-weight: 600; overflow-wrap: anywhere; }
    span, a { color: var(--weak); }
    a { text-decoration: none; } a:hover { color: inherit; }
    a.home { margin-left: auto; font-family: OpenMono, monospace; }
  </style>
</head>
<body>
  <main>
    <video src="/v/${id}.mp4" poster="/v/${id}.jpg" controls playsinline preload="metadata"></video>
    <div><h1>${escape(title)}</h1>${author ? `<span>${escape(author)}</span>` : ""}${source ? `<a href="${source}" rel="noreferrer">${source.replace("https://", "").replace(/\/$/, "")}</a>` : ""}<a class="home" href="/">SimpleRender</a></div>
  </main>
</body>
</html>
`;
}
