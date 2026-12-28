/** The chosen projects as a pile of pictures. Each one is laid on top, keeps its own tilt, and leaves on its own. */
import { useEffect, useState } from "react";
import { picture } from "./project.js";

const SEEN = 3; // one more lies under them, ready to come out
const LEAVE_MS = 450;

/** Lays the last of `ids` on the cards from before: {id, side, wait, gone, sunk}, from the bottom up. */
function lay(before, ids) {
  const old = new Map(before.map((c) => [c.id, c])), chosen = new Set(ids);
  const cards = ids.slice(-SEEN - 1).map((id) => ({ side: 0, ...old.get(id), id, wait: 0, gone: false, sunk: false }));
  // Neighbors tilt to opposite sides. A card never changes its side, or the whole pile would swing.
  const known = Math.max(0, cards.findIndex((c) => c.side));
  cards[known].side ||= 1;
  for (let i = known - 1; i >= 0; i--) cards[i].side = -cards[i + 1].side;
  for (let i = known + 1; i < cards.length; i++) cards[i].side ||= -cards[i - 1].side;
  cards.filter((c) => !old.has(c.id)).slice(-SEEN).forEach((c, i) => { c.wait = i * 25; });
  const left = before.filter((c) => !cards.some((card) => card.id === c.id)).map((c) => ({ ...c, wait: 0, gone: !chosen.has(c.id), sunk: chosen.has(c.id) }));
  return [...cards, ...left];
}

export function Stack({ ids }) {
  const key = ids.join();
  const [pile, setPile] = useState(() => ({ key, cards: lay([], ids).map((c) => ({ ...c, first: true })) }));
  if (pile.key !== key) setPile({ key, cards: lay(pile.cards, ids) });
  useEffect(() => {
    if (!pile.cards.some((c) => c.gone || c.sunk)) return;
    const timer = setTimeout(() => setPile((p) => ({ ...p, cards: p.cards.filter((c) => !c.gone && !c.sunk) })), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [pile]);
  const lying = pile.cards.filter((c) => !c.gone && !c.sunk);
  return (
    <div className="stack" aria-hidden="true">
      {/* In an order that never changes: moving an element would cut its motion short. */}
      {pile.cards.toSorted((a, b) => a.id - b.id).map((c) => {
        const depth = c.gone ? 0 : c.sunk ? SEEN : lying.length - 1 - lying.indexOf(c);
        return (
          <div key={c.id} data-gone={c.gone || undefined} data-under={depth >= SEEN || undefined} data-first={c.first && depth > 0 ? "" : undefined}
            style={{ "--depth": depth, "--side": c.side, "--tilt": `${c.side * (1.5 + (c.id % 4) * .35)}deg`, "--wait": `${c.wait}ms`, backgroundImage: `url(${picture(c.id, "240x180")})` }}>
            <img src={picture(c.id, "480x360")} alt="" />
          </div>
        );
      })}
    </div>
  );
}
