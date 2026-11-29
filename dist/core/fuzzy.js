"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fuzzyFilter = exports.fuzzyScore = void 0;
const fuzzyScore = (queryRaw, candidateRaw) => {
    const query = queryRaw.toLowerCase().trim();
    const candidate = candidateRaw.toLowerCase();
    if (!query)
        return 0;
    if (candidate.includes(query))
        return 100 - candidate.indexOf(query) - Math.max(0, candidate.length - query.length) / 100;
    let qi = 0;
    let score = 0;
    let streak = 0;
    for (let ci = 0; ci < candidate.length && qi < query.length; ci++) {
        if (candidate[ci] === query[qi]) {
            qi++;
            streak++;
            score += 2 + streak;
        }
        else {
            streak = 0;
        }
    }
    return qi === query.length ? score / Math.max(1, candidate.length) : -1;
};
exports.fuzzyScore = fuzzyScore;
const fuzzyFilter = (query, rows, text, limit = 20) => rows
    .map((row) => ({ row, score: (0, exports.fuzzyScore)(query, text(row)) }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.row);
exports.fuzzyFilter = fuzzyFilter;
