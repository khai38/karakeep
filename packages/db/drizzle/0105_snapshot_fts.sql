CREATE VIRTUAL TABLE `ts_document_snapshots_fts` USING fts5(title, text, content='ts_document_snapshots', content_rowid='id', tokenize='unicode61 remove_diacritics 2');--> statement-breakpoint
CREATE TRIGGER `ts_document_snapshots_fts_ai` AFTER INSERT ON `ts_document_snapshots` BEGIN INSERT INTO `ts_document_snapshots_fts`(rowid, title, text) VALUES (new.id, new.title, new.text); END;--> statement-breakpoint
INSERT INTO `ts_document_snapshots_fts`(`ts_document_snapshots_fts`) VALUES('rebuild');
