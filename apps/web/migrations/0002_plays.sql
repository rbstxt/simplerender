ALTER TABLE videos ADD COLUMN fps REAL;
ALTER TABLE videos ADD COLUMN frames INTEGER;
ALTER TABLE videos ADD COLUMN plays INTEGER NOT NULL DEFAULT 0;
-- Who played what today, as a hash that tells nothing about them: a visitor counts once a day for each video.
CREATE TABLE plays (id TEXT PRIMARY KEY, day INTEGER NOT NULL) WITHOUT ROWID;
