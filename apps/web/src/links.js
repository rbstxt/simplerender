/** Reads links: to projects, with the parameters TurboWarp has, and to the pages of users and studios on Scratch. */
const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const END = "[^\\s<>\"'、。」）]*";
const NUMBER = /(?<![\w/.#=&?%@＠-])(?<number>\d{4,})(?![\w.-])/.source;
const HERE = globalThis.location?.host.replace(/[.\[\]]/g, "\\$&") ?? "render\\.1zworks\\.com"; // wherever this runs
const LINK = new RegExp([
  `(?:https?://)?share\\.turbowarp\\.org/(?:api/)?projects/(?<share>${UUID})`,
  "(?:https?://)?(?:api\\.)?scratch\\.mit\\.edu/projects/(?<scratch>\\d+)",
  "(?:https?://)?(?:api\\.)?scratch\\.mit\\.edu/users/(?<user>[\\w-]+)",
  "(?:https?://)?(?:api\\.)?scratch\\.mit\\.edu/studios/(?<studio>\\d+)",
  `(?<player>(?:https?://)?(?:(?:[\\w-]+\\.)?(?:turbowarp|fastwarp)\\.org|ttw\\.kobajin\\.com|render\\.1zworks\\.com|${HERE})/${END})`,
  NUMBER,
].join("|"), "g");

/** A line of nothing but @names. In a sentence they are rather credits. */
const NAMES = /^\s*(?:[@＠][\w-]+[\s,、]*)+$/;

/** A line that is one word: what the input takes for the number of a project, or else for the name of a user. */
const WORD = /^\s*(?:(?<number>\d+)|(?<user>[\w-]{1,30}))\s*$/;

const amount = (text, max) => { const n = Number(text); return text && n >= 0 ? Math.min(n, max) : undefined; };

/** The user or studio that an address of this site asks for, or null: /users/NAME or /studios/ID, with whatever Scratch has after them. */
export function listAt(address) {
  const { pathname } = new URL(/^https?:/.test(address) ? address : `https://${address}`);
  const [, user, studio] = pathname.match(/^\/(?:users\/([\w-]{1,30})|studios\/(\d{1,12}))(?:\/|$)/) ?? [];
  return user ? { kind: "users", id: user } : studio ? { kind: "studios", id: studio } : null;
}

/**
 * The project a player's address asks for, or null: /ID, /projects/ID, /#ID or ?project_url=, with
 * token, project_title, fps, 60fps, size, username, clones, offscreen and limitless as in TurboWarp.
 * Its other parameters make no difference to a video, or would load code from elsewhere.
 * @returns {{address: string, pid?: string, url?: string, token?: string, title?: string, fps?: number, options: object}}
 */
export function projectAt(address) {
  let url;
  try {
    url = new URL(/^https?:/.test(address) ? address : `https://${address}`);
  } catch {
    return null;
  }
  const { searchParams: query, pathname, hash } = url;
  const inHash = hash.match(/^#(\d+)(?:\?(.*))?$/);
  const inPath = pathname.match(new RegExp(`^/(?:projects/)?(\\d+|${UUID})(?:/(?:editor|fullscreen|embed))?/?$`));
  let pid = inPath?.[1] ?? inHash?.[1], file = query.get("project_url")?.trim();
  const used = new URLSearchParams();
  const take = (name) => {
    const value = query.get(name);
    if (value !== null) used.set(name, value);
    return value;
  };
  if (pid) file = null;
  else if (file) {
    if (!/^(?:https?|data):/.test(file)) file = `https://${file}`;
    if (!URL.canParse(file)) return null;
    // These have no need to be read as a file: other sites cannot.
    pid = file.match(new RegExp(`^https://share\\.turbowarp\\.org/(?:api/)?projects/(${UUID})`))?.[1];
    if (!pid) used.set("project_url", file);
  } else return null;

  const token = take("token") ?? new URLSearchParams(inHash?.[2]).get("token");
  if (token) used.set("token", token);
  const title = (!pid && take("project_title")) || undefined;
  const fps = amount(take("fps"), Infinity) ?? (take("60fps") !== null ? 60 : undefined);
  const [, width, height] = take("size")?.match(/^(\d+)\D(\d+)$/)?.map(Number) ?? [];
  const username = take("username") ?? undefined;
  const maxClones = amount(take("clones"), 1e9);
  const runtimeOptions = {
    ...(maxClones !== undefined && { maxClones }),
    ...(take("offscreen") !== null && { fencing: false }),
    ...(take("limitless") !== null && { miscLimits: false }),
  };
  const options = {
    ...(username !== undefined && { username }),
    ...(width >= 1 && height >= 1 && width <= 4096 && height <= 4096 && { size: [width, height] }),
    ...(Object.keys(runtimeOptions).length && { runtimeOptions }),
  };
  const search = used.toString().replace(/=(?=&|$)/g, "");
  return {
    address: `/${pid ?? ""}${search && `?${search}`}`,
    ...(pid ? { pid } : { url: file }), ...(token && { token }), ...(title && { title }), ...(fps && { fps }), options,
  };
}

/**
 * Finds every project, user and studio in pasted text: links, bare numbers of projects, or @names of users.
 * With `typed`, a line may also be just the name of a user. Text pasted elsewhere on the page is not
 * read this way, as any word would do. A line of digits is always a project: @123 is the user.
 * `unread`: the first line that looks like a link but is none of these, counted from 1.
 */
export function readLinks(text, { typed = false } = {}) {
  const projects = new Map(), lists = new Map();
  let unread = null;
  text.split("\n").forEach((line, i) => {
    let found = NAMES.test(line);
    if (found) for (const [id] of line.matchAll(/[\w-]+/g)) lists.set(`users/${id.toLowerCase()}`, { kind: "users", id });
    const word = typed && WORD.exec(line);
    for (const { groups } of word ? [word] : line.matchAll(LINK)) {
      const { share, scratch, user, studio, player, number } = groups, pid = share ?? scratch ?? number;
      const list = user ? { kind: "users", id: user } : studio ? { kind: "studios", id: studio } : player && URL.canParse(player.replace(/^(?!https?:)/, "https://")) ? listAt(player) : null;
      const project = list ? null : player ? projectAt(player) : { address: `/${pid}`, pid, options: {} };
      if (list) lists.set(`${list.kind}/${list.id.toLowerCase()}`, list);
      if (project) projects.set(project.address, project);
      found ||= Boolean(list || project);
    }
    if (!found && /^\S+$|https?:/.test(line.trim())) unread ??= i + 1;
  });
  return { projects: [...projects.values()], lists: [...lists.values()], unread };
}

/** The pages of the settings, each at /settings/PAGE and the first at /settings. */
const SETTINGS = ["general", "appearance", "shortcuts", "about"];
export const settingsAddress = (page) => (page === SETTINGS[0] ? "/settings" : `/settings/${page}`);
/** The settings page at an address of this site, or null. */
export function settingsAt(url) {
  const [, page] = new URL(url).pathname.match(/^\/settings(?:\/([^/]*))?\/?$/) ?? [null, null];
  return page === null ? null : SETTINGS.includes(page) ? page : SETTINGS[0];
}
