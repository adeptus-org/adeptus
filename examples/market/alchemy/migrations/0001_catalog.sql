CREATE TABLE catalog (symbol TEXT PRIMARY KEY, rank INTEGER NOT NULL);
INSERT INTO catalog VALUES ('BTC', 1), ('ETH', 2), ('SOL', 3);
CREATE TABLE catalog_revision (revision TEXT NOT NULL);
INSERT INTO catalog_revision VALUES (lower(hex(randomblob(8))));
