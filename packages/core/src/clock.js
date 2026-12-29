// Default virtual start: 2025-12-31T06:00:00.000Z (9496.25 days since 2000).
// Starting at 06:00 UTC ensures `days mod 1` cannot wrap around midnight mid-render.
export const DEFAULT_DAYS2000_OFFSET = 9496.25;

/**
 * What the clock of a project shows after `ms` of video. It runs ahead by 0.01 ms every second: 0.3 ms after half a minute.
 * Frames at exactly 60 fps would otherwise fall on round times such as 46.65 s again and again. Browsers almost never do,
 * and projects that only ask for "before" and "after" a time draw such frames wrong (1409823795).
 * A fixed delay would not help: the timer is a difference, so it cancels out.
 */
export const projectTime = (ms) => ms * 1.00001;
