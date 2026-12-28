const PATHS = {
  add: "M8 3v10M3 8h10",
  file: "M9 2H4v12h8V5zM9 2v3h3",
  sidebar: "M2 3h12v10H2zM6 3v10",
  sidebarOpen: "M2 3h12v10H2zM3 3v10M4 3v10M5 3v10M6 3v10",
  up: "M8 13V3M4 7l4-4 4 4",
  close: "M4 4l8 8M12 4l-8 8",
  list: "M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01",
  gallery: "M2.5 2.5h4.5v4.5h-4.5zM9 2.5h4.5v4.5h-4.5zM2.5 9h4.5v4.5h-4.5zM9 9h4.5v4.5h-4.5z",
  cog: "M8 1.7l5.5 3.15v6.3L8 14.3l-5.5-3.15v-6.3zM5.9 8a2.1 2.1 0 1 0 4.2 0a2.1 2.1 0 1 0-4.2 0",
  undo: "M5 3L2.5 5.5L5 8M2.5 5.5h7a3.75 3.75 0 0 1 0 7.5H6",
  trash: "M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.6 9h6.8l.6-9",
  back: "M13 8H3M7 4L3 8l4 4",
  out: "M5 11l6-6M6 5h5v5",
  down: "M5 6.5l3 3 3-3",
  check: "M4 8.3l2.7 2.7L12 5.5",
  appearance: "M2 6l4-4M2 10l8-8M2 14L14 2M6 14l8-8M10 14l4-4",
  info: "M2.5 2.5h11v11h-11zM8 7.5v3M8 5.3h.01",
  settings: "M2 5h6M12 5h2M2 11h2M8 11h6M8 5a2 2 0 1 0 4 0a2 2 0 1 0-4 0M4 11a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
  save: "M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10",
  camera: "M2 5h2.8l1-1.8h4.4l1 1.8H14v8H2zM5.8 8.8a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0-4.4 0",
  search: "M3 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0M10 10l3.5 3.5",
  play: "M5 3v10l8-5z",
  pause: "M5.5 3.5v9M10.5 3.5v9",
  previous: "M11.5 4v8L6 8zM4 4v8",
  next: "M4.5 4v8L10 8zM12 4v8",
  volume: "M2.5 6v4H5l3.5 3V3L5 6zM11 5.5a3.5 3.5 0 0 1 0 5",
  muted: "M2.5 6v4H5l3.5 3V3L5 6zM11 6.5l3 3M14 6.5l-3 3",
  keys: "M1.5 4h13v8h-13zM4 6.5h.01M6.7 6.5h.01M9.3 6.5h.01M12 6.5h.01M5 9.5h6",
  expand: "M3 6V3h3M10 3h3v3M13 10v3h-3M6 13H3v-3",
  shrink: "M6 3v3H3M13 6h-3V3M10 13v-3h3M3 10h3v3",
};
const GITHUB = "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z";
export const Icon = ({ name }) => name === "github" ? <svg className="icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d={GITHUB} /></svg> : (
  <svg className="icon" viewBox="0 0 16 16" fill={name === "play" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.25"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
);
