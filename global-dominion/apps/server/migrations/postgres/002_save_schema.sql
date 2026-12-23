-- Versione dello stato contenuto in `data`: quelle non più leggibili restano elencate ma non apribili.
-- Le righe già presenti risalgono al primo modello (senza città né rotte).
ALTER TABLE saves ADD COLUMN schema INTEGER NOT NULL DEFAULT 1;
ALTER TABLE sessions ADD COLUMN schema INTEGER NOT NULL DEFAULT 1;
