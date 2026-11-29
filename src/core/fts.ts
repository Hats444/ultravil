import { Database } from './db';

export const ftsAvailable = (db: Database): boolean => db.get('SELECT value FROM meta WHERE key=?', ['fts5_available'])?.value === '1';

export const ftsQuery = (text: string, maxTerms = 8): string => {
  const terms = Array.from(new Set(
    text.toLowerCase()
      .split(/[^\p{L}\p{N}_]+/u)
      .map((x) => x.trim())
      .filter((x) => x.length >= 2),
  )).slice(0, maxTerms);
  return terms.map((term) => `"${term.replace(/"/g, '""')}"*`).join(' OR ');
};

export const syncMemoryFts = (db: Database, id: string, fact: string): void => {
  if (!ftsAvailable(db)) return;
  db.run('DELETE FROM memory_fts WHERE id=?', [id]);
  db.run('INSERT INTO memory_fts(id,fact) VALUES(?,?)', [id, fact]);
};

export const deleteMemoryFts = (db: Database, id: string): void => {
  if (!ftsAvailable(db)) return;
  db.run('DELETE FROM memory_fts WHERE id=?', [id]);
};

export const syncIndexFts = (db: Database, filePath: string, text: string): void => {
  if (!ftsAvailable(db)) return;
  db.run('DELETE FROM index_fts WHERE path=?', [filePath]);
  db.run('INSERT INTO index_fts(path,text) VALUES(?,?)', [filePath, text]);
};

export const deleteIndexFts = (db: Database, filePath: string): void => {
  if (!ftsAvailable(db)) return;
  db.run('DELETE FROM index_fts WHERE path=?', [filePath]);
};
