-- Who may share videos, and what was shared. Times are seconds since 1970, `id` of a member is that of Discord.
CREATE TABLE members (id TEXT PRIMARY KEY, name TEXT NOT NULL, added_by TEXT NOT NULL, added INTEGER NOT NULL) WITHOUT ROWID;

-- `upload` is the upload that is still going on, and null when the video is there.
CREATE TABLE videos (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL, project TEXT,
  width INTEGER NOT NULL, height INTEGER NOT NULL, size INTEGER NOT NULL, upload TEXT, created INTEGER NOT NULL, expires INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX videos_owner ON videos (owner, created);
CREATE INDEX videos_expires ON videos (expires);
