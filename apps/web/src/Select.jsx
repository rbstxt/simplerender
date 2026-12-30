/**
 * A menu to choose one value from, as in OpenCode: the button is as wide as its value and stays lit while the menu is open,
 * and the pointer and the arrow keys move the same highlight. The highlight is the focus.
 */
import { useId, useRef, useState } from "react";
import { Icon } from "./Icon.jsx";
import { keyed } from "./Key.jsx";

const OTHER = "\0other";

/** `options`: [value, text]. `named` shows the label beside the menu. `other`: {text, label, onChoose} for values that are not in the menu: how this one is written, and the last entry, which leads to them. */
export function Select({ label, named, title = label, hotkey, value, options: listed, other, onChange }) {
  const id = `menu${useId().replace(/\W/g, "")}`;
  const [open, setOpen] = useState(false);
  const button = useRef(), menu = useRef(), typed = useRef({ text: "", at: 0 });
  const options = other ? [...listed, [OTHER, other.label]] : listed;
  const chosen = other && !listed.some(([key]) => String(key) === String(value)) ? OTHER : String(value);
  const isChosen = (key) => String(key) === chosen;
  const items = () => [...menu.current.children];

  const choose = (key) => {
    menu.current.hidePopover();
    if (key === OTHER) other.onChoose();
    else if (!isChosen(key)) onChange(key);
  };
  /** Letters go to the next option that starts with them. */
  const find = (letter) => {
    const now = Date.now(), last = typed.current;
    const text = (now - last.at < 700 ? last.text : "") + letter.toLowerCase();
    typed.current = { text, at: now };
    const all = items(), from = all.indexOf(document.activeElement) + (text.length > 1 ? 0 : 1);
    [...all.slice(from), ...all.slice(0, from)].find((el) => el.textContent.toLowerCase().startsWith(text))?.focus();
  };
  const press = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    e.stopPropagation(); // the page's own shortcuts wait until the menu is closed
    const all = items(), at = all.indexOf(document.activeElement);
    const act = {
      ArrowDown: () => all[Math.min(at + 1, all.length - 1)].focus(), ArrowUp: () => all[at < 0 ? all.length - 1 : Math.max(at - 1, 0)].focus(),
      Home: () => all[0].focus(), End: () => all.at(-1).focus(),
      Enter: () => at >= 0 && choose(options[at][0]), " ": () => at >= 0 && choose(options[at][0]),
      Escape: () => menu.current.hidePopover(), Tab: () => menu.current.hidePopover(),
    }[e.key] ?? (e.key.length === 1 && !e.nativeEvent.isComposing && (() => find(e.key)));
    if (act) { e.preventDefault(); act(); }
  };

  return (
    <div className="select">
      {named && <span aria-hidden="true">{label}</span>}
      <button ref={button} type="button" className="value" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={id} aria-label={label} title={title}
        popoverTarget={id} style={{ anchorName: `--${id}` }} {...(hotkey && keyed(hotkey))}
        onKeyDown={(e) => {
          // Only when it was reached with Tab: after a click, the arrows belong to the page again.
          if (!/^Arrow(Up|Down)$/.test(e.key) || !document.documentElement.hasAttribute("data-tabbing")) return;
          e.preventDefault();
          e.stopPropagation();
          menu.current.showPopover();
        }}>
        {chosen === OTHER ? other.text : options.find(([key]) => isChosen(key))?.[1]}<Icon name="down" />
      </button>
      <div ref={menu} id={id} className="menu" role="listbox" tabIndex={-1} aria-label={label} popover="auto" style={{ positionAnchor: `--${id}` }}
        onKeyDown={press} onPointerLeave={() => menu.current.focus({ preventScroll: true })}
        onToggle={(e) => {
          const opened = e.newState === "open";
          setOpen(opened);
          if (opened) (items().find((el) => el.ariaSelected === "true") ?? menu.current).focus();
        }}>
        {options.map(([key, text]) => (
          <div key={key} role="option" tabIndex={-1} aria-selected={isChosen(key)} onClick={() => choose(key)}
            onPointerMove={(e) => { if (document.activeElement !== e.currentTarget) e.currentTarget.focus({ preventScroll: true }); }}>{text}{isChosen(key) && <Icon name="check" />}</div>
        ))}
      </div>
    </div>
  );
}
