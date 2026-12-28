/** How the sidebar moves. Behavior and timing follow OpenCode's desktop app (MIT, https://github.com/anomalyco/opencode). */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isStill } from "./prefs.js";

const WIDTH = 248;
const EDGE = 6; // how near the window's edge the pointer rests to peek
const EDGE_TOP = 56; // clear of the toggle
const CORRIDOR = 23; // how far past the sidebar the pointer may go
const DWELL = 80, GRACE = 100;

/** "open", "closed", "peek" (over the page while the pointer is there) or "leaving" (closed from a peek). */
export function useDock() {
  const [dock, setDock] = useState(() => (localStorage.getItem("sidebar") === "closed" ? "closed" : "open"));
  const open = dock === "open";
  const toggle = () => {
    localStorage.setItem("sidebar", open ? "closed" : "open");
    setDock(open ? "closed" : "open");
  };
  useEffect(() => {
    if (open) return;
    const peeking = dock === "peek";
    let timer = null;
    const after = (wait, next) => { timer ??= setTimeout(() => setDock(next), wait); };
    const stay = () => { clearTimeout(timer); timer = null; };
    const move = (e) => {
      if (e.pointerType !== "mouse") return;
      const scale = Number(document.documentElement.style.getPropertyValue("--scale"));
      if (peeking) e.clientX < (WIDTH + CORRIDOR) * scale ? stay() : after(GRACE, "leaving");
      else !e.buttons && e.clientX < EDGE && e.clientY >= EDGE_TOP * scale ? after(DWELL, "peek") : stay();
    };
    const out = () => (peeking ? after(GRACE, "leaving") : stay());
    const escape = (e) => { if (peeking && e.key === "Escape") setDock("leaving"); };
    window.addEventListener("pointermove", move);
    document.documentElement.addEventListener("pointerleave", out);
    window.addEventListener("keydown", escape);
    return () => {
      stay();
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", out);
      window.removeEventListener("keydown", escape);
    };
  }, [dock]);
  return { dock, toggle };
}

const SPRING = "linear(0, .099, .286, .472, .626, .742, .826, .885, .925, .951, .969, .98, .987, .992, .995, .997, 1)";
const GLIDE = { duration: 350, easing: SPRING };
const FADE = { duration: 280, easing: SPRING };
const GONE = { opacity: 0, scale: .96 };

/**
 * Animates the [data-row] elements in a list whenever `order` changes: rows glide to their new places, new ones
 * fade in where they land, and removed ones fade out where they were. No row flies across the others.
 */
export function useRowMotion(list, order) {
  const before = useRef(null);
  useLayoutEffect(() => {
    const box = list.current;
    const rows = new Map([...box.querySelectorAll("[data-row]")].map((el) => [el.dataset.row, { el, left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight }]));
    const old = before.current;
    before.current = rows;
    if (!old || isStill()) return;
    const seen = ({ left, top, width, height }) => top + height > box.scrollTop && top < box.scrollTop + box.clientHeight
      && left + width > box.scrollLeft && left < box.scrollLeft + box.clientWidth;
    for (const [key, row] of rows) {
      const { el, left, top } = row;
      const from = old.get(key);
      if (!from) {
        if (seen(row)) el.animate([GONE, {}], FADE);
        continue;
      }
      if ((from.top === top && from.left === left) || !(seen(row) || seen(from))) continue;
      const [x, y] = getComputedStyle(el).translate.split(" ").map((v) => parseFloat(v) || 0); // when interrupted
      el.animate([{ translate: `${from.left + x - left}px ${from.top + (y ?? 0) - top}px` }, { translate: "0 0" }], GLIDE);
    }
    for (const [key, row] of old) {
      if (rows.has(key) || !seen(row)) continue;
      const { el, left, top, width } = row;
      const ghost = el.cloneNode(true);
      for (const button of ghost.querySelectorAll("[data-key]")) button.removeAttribute("data-key");
      ghost.removeAttribute("data-row");
      ghost.inert = true;
      Object.assign(ghost.style, { position: "absolute", top: `${top}px`, left: `${left}px`, width: `${width}px`, margin: 0, listStyle: "none", pointerEvents: "none" });
      box.append(ghost);
      ghost.animate([{}, GONE], { ...FADE, duration: 260, fill: "forwards" }).finished.finally(() => ghost.remove());
    }
  }, [order]);
}
