/** The page behind a link: ../watch.html with what it is about. */
const PICTURE = 1280; // the width of its picture at most, as in ../src/share.js
const escape = (value) => String(value).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Discord plays the video in the chat when these tags are there: https://docs.discord.com/developers/link-previews/overview */
export function watchPage(html, video, origin) {
  const { id, title, author, project, width, height, fps, frames, plays } = video, at = `${origin}/v/${id}`, shrunk = Math.min(1, PICTURE / width);
  const tags = {
    "og:site_name": "SimpleRender", "og:type": "video.other", "og:url": at, "og:title": title, "og:description": author,
    "og:image": `${at}.jpg`, "og:image:type": "image/jpeg", "og:image:width": Math.round(width * shrunk), "og:image:height": Math.round(height * shrunk),
    "og:video": `${at}.mp4`, "og:video:secure_url": `${at}.mp4`, "og:video:type": "video/mp4", "og:video:width": width, "og:video:height": height,
  };
  const source = !project ? null : /^\/\d+$/.test(project) ? `https://scratch.mit.edu/projects${project}/` : `https://share.turbowarp.org/projects${project}`;
  const details = JSON.stringify({ id, title, author, source, width, height, fps, frames, plays }).replace(/</g, "\\u003c");
  const head = [
    ...Object.entries(tags).filter(([, v]) => v).map(([k, v]) => `<meta property="${k}" content="${escape(v)}">`),
    `<meta name="twitter:card" content="player">`,
    `<script type="application/json" id="video">${details}</script>`,
  ];
  return html.replace(/<title>[^<]*<\/title>/, () => `<title>${escape(title)} - SimpleRender</title>`).replace("</head>", () => `  ${head.join("\n  ")}\n</head>`);
}
