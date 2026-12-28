// Default virtual start: 2025-12-31T06:00:00.000Z (9496.25 days since 2000).
// Starting at 06:00 UTC ensures `days mod 1` cannot wrap around midnight mid-render.
export const DEFAULT_DAYS2000_OFFSET = 9496.25;
