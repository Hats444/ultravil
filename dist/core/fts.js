"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteIndexFts = exports.syncIndexFts = exports.deleteMemoryFts = exports.syncMemoryFts = exports.ftsQuery = exports.ftsAvailable = void 0;
const ftsAvailable = (db) => db.get('SELECT value FROM meta WHERE key=?', ['fts5_available'])?.value === '1';
exports.ftsAvailable = ftsAvailable;
const ftsQuery = (text, maxTerms = 8) => {
    const terms = Array.from(new Set(text.toLowerCase()
        .split(/[^\p{L}\p{N}_]+/u)
        .map((x) => x.trim())
        .filter((x) => x.length >= 2))).slice(0, maxTerms);
    return terms.map((term) => `"${term.replace(/"/g, '""')}"*`).join(' OR ');
};
exports.ftsQuery = ftsQuery;
const syncMemoryFts = (db, id, fact) => {
    if (!(0, exports.ftsAvailable)(db))
        return;
    db.run('DELETE FROM memory_fts WHERE id=?', [id]);
    db.run('INSERT INTO memory_fts(id,fact) VALUES(?,?)', [id, fact]);
};
exports.syncMemoryFts = syncMemoryFts;
const deleteMemoryFts = (db, id) => {
    if (!(0, exports.ftsAvailable)(db))
        return;
    db.run('DELETE FROM memory_fts WHERE id=?', [id]);
};
exports.deleteMemoryFts = deleteMemoryFts;
const syncIndexFts = (db, filePath, text) => {
    if (!(0, exports.ftsAvailable)(db))
        return;
    db.run('DELETE FROM index_fts WHERE path=?', [filePath]);
    db.run('INSERT INTO index_fts(path,text) VALUES(?,?)', [filePath, text]);
};
exports.syncIndexFts = syncIndexFts;
const deleteIndexFts = (db, filePath) => {
    if (!(0, exports.ftsAvailable)(db))
        return;
    db.run('DELETE FROM index_fts WHERE path=?', [filePath]);
};
exports.deleteIndexFts = deleteIndexFts;
