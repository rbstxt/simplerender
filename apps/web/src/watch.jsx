/** The page behind a link to a shared video. ../share/page.js puts the video's details into it. */
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { t } from "./i18n.js";
import { watchFocus } from "./Key.jsx";
import { fileName } from "./names.js";
import { Player } from "./Player.jsx";
import { startPrefs, usePrefs } from "./prefs.js";
import "./style.css";

const lengthOf = (src) => new Promise((resolve) => {
  const video = Object.assign(document.createElement("video"), { preload: "metadata", src });
  video.onloadedmetadata = () => resolve(video.duration);
  video.onerror = () => resolve(0);
});

function Watch({ id, title, author, source, width, height, fps, frames, plays: before }) {
  usePrefs();
  const [plays, setPlays] = useState(before), counted = useRef(false);
  const count = async () => {
    if (counted.current) return;
    counted.current = true;
    const response = await fetch(`/v/${id}/play`, { method: "POST" }).catch(() => null);
    if (response?.ok) setPlays((await response.json()).plays);
  };
  return (
    <main className="watch" style={{ "--ratio": width / height }}>
      <Player src={`/v/${id}.mp4`} poster={`/v/${id}.jpg`} fps={fps} frames={frames} name={fileName({ title })} groups={["player"]} onPlay={count} />
      <div className="credits">
        <h1>{title}</h1>
        {author && <span>{author}</span>}
        <span>{t("picker.views", { n: plays })}</span>
        {source && <a href={source} target="_blank" rel="noreferrer">{source.replace("https://", "").replace(/\/$/, "")}</a>}
        <a className="brand" href="/">SimpleRender</a>
      </div>
    </main>
  );
}

const video = JSON.parse(document.getElementById("video")?.textContent ?? "null");
if (video) {
  await startPrefs();
  watchFocus();
  // Those shared before these two were kept
  if (!video.fps || !video.frames) {
    video.fps = 60;
    video.frames = Math.max(1, Math.round(await lengthOf(`/v/${video.id}.mp4`) * 60));
  }
  createRoot(document.getElementById("root")).render(<Watch {...video} />);
} else location.replace("/");
