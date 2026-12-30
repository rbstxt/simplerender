/** In the settings: signing in to share videos, and those that are shared. */
import { useEffect } from "react";
import { Icon } from "./Icon.jsx";
import { language, t } from "./i18n.js";
import { linkOf, login, logout, refresh, unshare, useAccount, useCopied } from "./share.js";

const dateOf = (seconds) => {
  const date = new Date(seconds * 1000), year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString(language(), { year, month: "short", day: "numeric" });
};

function Video({ id, title, expires, plays }) {
  const [copied, copy] = useCopied();
  return (
    <li>
      <span className="shared"><a href={linkOf(id)} target="_blank" rel="noreferrer">{title}</a><small><span>{t("picker.views", { n: plays })}</span><span>{t("share.until", { date: dateOf(expires) })}</span></small></span>
      <span className="acts">
        <button type="button" className="quiet" onClick={() => copy(linkOf(id))}><Icon name={copied ? "check" : "link"} />{t(copied ? "share.copied" : "share.copy")}</button>
        <button type="button" className="quiet" aria-label={t("share.remove")} title={t("share.remove")} onClick={() => unshare(id)}><Icon name="trash" /></button>
      </span>
    </li>
  );
}

export function Sharing() {
  const { user, allowed, ready, off, videos } = useAccount();
  useEffect(() => { refresh(); }, []);
  if (off) return null;
  return (
    <section>
      <h2>{t("share.title")}</h2>
      <ul>
        <li id="setting-share">
          {user
            ? <><span className="account">{user.image && <img src={user.image} alt="" />}<span className="shared">{user.name}{!allowed && <small>{t("share.notAllowed")}</small>}</span></span>
                <button type="button" className="quiet" onClick={logout}>{t("share.logout")}</button></>
            : <><span>{t("share.limited")}</span><button type="button" className="primary" disabled={!ready} onClick={login}>{t("share.login")}</button></>}
        </li>
      </ul>
      {videos?.length > 0 && <><h2 className="mine">{t("share.mine")}</h2><ul>{videos.map((v) => <Video key={v.id} {...v} />)}</ul></>}
    </section>
  );
}
