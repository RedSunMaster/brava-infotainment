CREATE TABLE IF NOT EXISTS destinations (
	car TEXT PRIMARY KEY,
	id TEXT NOT NULL,
	name TEXT NOT NULL,
	lat REAL NOT NULL,
	lng REAL NOT NULL,
	created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stats (
	car TEXT PRIMARY KEY,
	body TEXT NOT NULL,
	updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS location (
	car TEXT PRIMARY KEY,
	body TEXT NOT NULL,
	updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fog (
	car TEXT PRIMARY KEY,
	body TEXT NOT NULL,
	updated INTEGER NOT NULL
);
-- One JSON document per car and kind (see extras.mjs), and the further stops of a waiting destination.
CREATE TABLE IF NOT EXISTS docs (
	car TEXT NOT NULL,
	kind TEXT NOT NULL,
	body TEXT NOT NULL,
	updated INTEGER NOT NULL,
	PRIMARY KEY (car, kind)
);
CREATE TABLE IF NOT EXISTS watches (
	token TEXT PRIMARY KEY,
	car TEXT NOT NULL,
	expires INTEGER NOT NULL
);
