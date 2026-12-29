export const SKIP_SPRITE_RE = /(outro|^tn(?:\d+)?\b|サムネ|アウトロ|thumb|thunb|alpha|personal|my\s*intro)/i;
const INTRO_SPRITE_RE = /(intro|part\s*\d|engine)/i;
const PART_RE = /(?:^|[^a-z])(?:part|pt|p|パート)\s*[._-]?\s*(\d+)/i;

/** What a sound is to a video: one of its songs, something of another section, or an effect that may belong to it. */
export function soundKind(plan, sprite, sound) {
  const songs = plan.songs || [plan];
  if (songs.some((s) => s.sprite === sprite && s.sound === sound)) return "song";
  if (songs.some((s) => s.sprite === sprite)) return "own"; // the sprite that also plays the song
  return SKIP_SPRITE_RE.test(sprite) ? "skip" : "other";
}

const partNumber = (name) => Number(name.match(PART_RE)?.[1] ?? NaN);
const songTitle = (name) => name.toLowerCase().replace(/[[(【]?\s*(?:part|pt|パート)\s*[._-]?\s*\d+\s*[\])】]?|\(\d+\)|\d+$/g, "").trim();

/** Whether the names say that `b` continues `a`: Part1 then Part2, or two pieces of one song. */
function continues(a, b) {
  if (partNumber(b.sound) > partNumber(a.sound) || partNumber(b.sprite) > partNumber(a.sprite)) return true;
  const title = songTitle(a.sound);
  return a.sound !== b.sound && title.length > 5 && title === songTitle(b.sound);
}

/**
 * The parts of an intro that changes its style: pieces of music that follow each other without a pause.
 * The host's own intro also comes right before the main one, so pieces need more in common than that.
 */
function partsAround(chosen, groups, loopMs) {
  const pieces = groups.filter((g) => !SKIP_SPRITE_RE.test(g.sprite)).map((g) => ({ ...g, ...g.occurrences[0] }))
    .filter((g) => g.tMs < loopMs).sort((a, b) => a.tMs - b.tMs);
  const follows = (a, b, slackMs) => b.tMs >= a.tMs + 1000 && b.tMs <= a.cutMs + slackMs;
  const chain = (linked) => {
    const parts = [pieces.find((g) => g.key === chosen.key)];
    for (let next; (next = pieces.find((g) => linked(parts.at(-1), g)));) parts.push(next);
    for (let before; (before = pieces.findLast((g) => linked(g, parts[0])));) parts.unshift(before);
    return parts;
  };
  const named = chain((a, b) => follows(a, b, 1000) && (a.sprite === b.sprite || continues(a, b)));
  if (named.length > 1) return named;
  // Without telling names: at least three pieces, none of them credited like somebody's own intro.
  const tight = chain((a, b) => follows(a, b, 300) && b.tMs >= a.cutMs - 300 && ![a, b].some((g) => /\bby\b/i.test(g.sprite)));
  return tight.length > 2 ? tight : named;
}

/**
 * Analyze the scout sound timeline and automatically select the main intro segment.
 * `opts.probeDuration(asset)` measures a sound file when the project does not state its length.
 */
export function pickMainIntro(scoutResult, meta, opts) {
  const events = scoutResult.events || [];
  const plays = events.filter((e) => !e.stop && e.sound != null); // a name can be empty

  // Explicit --sound override
  if (opts.sound) {
    const matchingPlays = plays.filter((e) => e.sound === opts.sound || e.sound.toLowerCase().includes(opts.sound.toLowerCase()));
    const first = matchingPlays[0] || null;
    let asset = first ? meta.soundAssets.get(`${first.sprite}\0${first.sound}`) : null;
    if (!asset) {
      for (const a of meta.soundAssets.values()) {
        if (a.name === opts.sound || a.name.toLowerCase().includes(opts.sound.toLowerCase())) {
          asset = a;
          break;
        }
      }
    }
    if (!asset) throw new Error(`Sound '${opts.sound}' not found in project`);
    const decoded = opts.probeDuration?.(asset);
    const soundStartSec = first ? first.tMs / 1000 : 0;
    const startSec = opts.startSec != null ? opts.startSec : opts.fromStart ? 0 : soundStartSec;
    const baseDur = asset.jsonDurationSec || decoded || 15;
    const durationSec = opts.durationSec != null ? opts.durationSec : opts.fromStart ? soundStartSec + baseDur : baseDur;
    return {
      mode: "override",
      sprite: asset.sprite,
      sound: asset.name,
      songs: [{ sprite: asset.sprite, sound: asset.name }],
      audioPath: asset.path,
      soundStartSec,
      startSec,
      durationSec,
      audioOffsetSec: soundStartSec - startSec,
    };
  }

  // Filter out tiny SFX (< 2.0s) like SDP / ns / pop
  const musicPlays = plays.filter((e) => e.durSec >= 2.0);
  if (!musicPlays.length) {
    const startSec = opts.startSec ?? 0;
    const durationSec = opts.durationSec ?? Math.min(15, Math.max(5, scoutResult.simulatedSec));
    return {
      mode: "silent",
      sprite: null,
      sound: null,
      audioPath: null,
      soundStartSec: 0,
      startSec,
      durationSec,
      audioOffsetSec: 0,
    };
  }

  // Group occurrences by (sprite, sound)
  const groups = new Map();
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.stop || ev.sound == null || ev.durSec < 2.0) continue;
    const key = `${ev.sprite}\0${ev.sound}`;
    // Compute effective played duration until next stopAllSounds or same-sound replay
    let cutMs = ev.tMs + ev.durSec * 1000;
    for (let j = i + 1; j < events.length; j++) {
      const nxt = events[j];
      if (nxt.tMs <= ev.tMs + 100) continue;
      if (nxt.stop || (nxt.sprite === ev.sprite && nxt.sound === ev.sound)) {
        cutMs = Math.min(cutMs, nxt.tMs);
        break;
      }
    }
    const effSec = Math.max(0, (cutMs - ev.tMs) / 1000);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        sprite: ev.sprite,
        sound: ev.sound,
        durSec: ev.durSec,
        occurrences: [],
      });
    }
    groups.get(key).occurrences.push({ tMs: ev.tMs, effSec, cutMs });
  }

  const candidates = [...groups.values()].map((g) => ({
    ...g,
    count: g.occurrences.length,
    firstMs: g.occurrences[0].tMs,
    maxEffSec: Math.max(...g.occurrences.map((o) => o.effSec)),
    skipSprite: SKIP_SPRITE_RE.test(g.sprite),
    introSprite: INTRO_SPRITE_RE.test(g.sprite) && !/\bby\s*@/i.test(g.sprite), // credited: the host's own, made by somebody else
  }));

  // Selection priority:
  // 1. Repeating music (count >= 2): main intros almost always loop!
  // 2. Non-truncated, non-outro/alpha/thumbnail music.
  // A looping thumbnail or Alpha track can repeat while the main plays once.
  const main = candidates.filter(c => !c.skipSprite);
  const eligible = main.length ? main : candidates;
  let pool = eligible.filter((c) => c.count >= 2);
  let reason = "repeating";
  if (pool.length === 0) {
    reason = "single";
    pool = eligible;
    // Drop truncated pre-rolls (< 55% played) if another full-length track exists
    const full = pool.filter((c) => c.maxEffSec >= 0.55 * c.durSec);
    if (full.length > 0) pool = full;
  }

  pool.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (a.introSprite !== b.introSprite) return a.introSprite ? -1 : 1;
    // Prefer later start when skipping personal pre-roll (e.g. Alpha -> Intro)
    return b.firstMs - a.firstMs;
  });

  const chosen = pool[0];
  const asset = meta.soundAssets.get(chosen.key) || null;
  const decodedDur = asset ? opts.probeDuration?.(asset) : null;
  const soundDur = asset?.jsonDurationSec || decodedDur || chosen.durSec;
  let soundStartSec = chosen.firstMs / 1000;

  // Clamp duration if the project loops or triggers stopAllSounds before the audio ends
  let autoDurSec = soundDur;
  const firstOcc = chosen.occurrences[0];
  if (chosen.count >= 2) {
    // Some loops play a short synchronization cue before every iteration.
    // Only cut at that cue when its identity and lead time repeat.
    const nextMs = chosen.occurrences[1].tMs;
    const cueBefore = ms => plays.findLast(e =>
      e.sprite === chosen.sprite && e.durSec > 0 && e.durSec < 0.5 &&
      e.tMs < ms && ms - e.tMs <= 500 && ms - e.tMs >= e.durSec * 1000 - 2);
    const a = cueBefore(chosen.firstMs);
    const b = cueBefore(nextMs);
    const repeatedCue = a && b && a.sound === b.sound &&
      Math.abs((chosen.firstMs - a.tMs) - (nextMs - b.tMs)) <= 1000 / (opts.fps || 60) + 1;
    const cycleSec = ((repeatedCue ? b.tMs : nextMs) - chosen.firstMs) / 1000;
    if (cycleSec > 1.0 && cycleSec < autoDurSec) {
      autoDurSec = cycleSec;
    }
  }
  if (firstOcc.effSec > 1.0 && firstOcc.effSec < autoDurSec - 0.2) {
    // Check if an immediate stopAllSounds cut it short before audio finished
    autoDurSec = Math.min(autoDurSec, firstOcc.effSec);
  }

  const parts = SKIP_SPRITE_RE.test(chosen.sprite) ? [chosen]
    : partsAround(chosen, [...groups.values()], chosen.occurrences[1]?.tMs ?? Infinity);
  if (parts.length > 1) {
    const ownEnd = chosen.firstMs / 1000 + autoDurSec;
    const last = parts.at(-1);
    soundStartSec = parts[0].tMs / 1000;
    const loopSec = (parts[0].occurrences[1]?.tMs ?? Infinity) / 1000;
    autoDurSec = Math.min(last.key === chosen.key ? ownEnd : last.cutMs / 1000, loopSec) - soundStartSec;
    reason = "parts";
  }

  const startSec = opts.startSec != null ? opts.startSec : opts.fromStart ? 0 : soundStartSec;
  const durationSec = opts.durationSec != null ? opts.durationSec : opts.fromStart ? soundStartSec + autoDurSec : autoDurSec;

  return {
    mode: `auto:${reason}`,
    sprite: parts[0].sprite,
    sound: parts[0].sound,
    songs: parts.map(({ sprite, sound }) => ({ sprite, sound })),
    audioPath: meta.soundAssets.get(parts[0].key)?.path ?? null,
    soundStartSec,
    startSec,
    durationSec,
    audioOffsetSec: soundStartSec - startSec,
    occurrences: chosen.count,
    soundDurationSec: soundDur,
  };
}

