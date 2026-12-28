const PATHS = {
  add: "M8 3v10M3 8h10",
  file: "M9 2H4v12h8V5zM9 2v3h3",
  sidebar: "M2 3h12v10H2zM6 3v10",
  sidebarOpen: "M2 3h12v10H2zM3 3v10M4 3v10M5 3v10M6 3v10",
  up: "M8 13V3M4 7l4-4 4 4",
  close: "M4 4l8 8M12 4l-8 8",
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
export const Icon = ({ name }) => (
  <svg className="icon" viewBox="0 0 16 16" fill={name === "play" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.25"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
);
