import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Database, Row } from './db';
import { newId, nowIso, truncate, isInside } from './util';
import { redact } from './redact';
import { deleteIndexFts, ftsAvailable, ftsQuery, syncIndexFts } from './fts';

export interface IndexStats {
  scanned: number;
  indexed: number;
  unchanged: number;
  removed: number;
  skipped: number;
}

export interface IndexSearchResult {
  path: string;
  summary: string;
  symbols: string;
  score: number;
}

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '.cache', '.ultravil', '__pycache__', 'coverage']);
const INCLUDE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.json', '.md', '.txt', '.yml', '.yaml', '.toml', '.sh', '.css', '.html']);
const SECRET_FILE = /(^|\/)(\.env(\..*)?|vault\.json|id_rsa|id_ed25519|id_dsa|credentials|secrets?\.json|[^/]*\.pem|[^/]*\.key|\.git\/config)$/i;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_FILES = 3000;

const norm = (value: string): string => value.replace(/\\/g, '/');
const sha256 = (text: string): string => crypto.createHash('sha256').update(text).digest('hex');

const isSecretFile = (file: string): boolean => SECRET_FILE.test(norm(file));

const extractSymbols = (file: string, text: string): Array<{ symbol: string; kind: string; line: number; signature: string }> => {
  const ext = path.extname(file).toLowerCase();
  if (!['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py'].includes(ext)) return [];
  const out: Array<{ symbol: string; kind: string; line: number; signature: string }> = [];
  const lines = text.split(/\r?\n/);
  const patterns = ext === '.py'
    ? [
      { kind: 'class', re: /^\s*class\s+([A-Za-z_][\w]*)/ },
      { kind: 'function', re: /^\s*(?:async\s+)?def\s+([A-Za-z_][\w]*)\s*\(/ },
    ]
    : [
      { kind: 'class', re: /^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_][\w]*)/ },
      { kind: 'function', re: /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][\w]*)\s*\(/ },
      { kind: 'function', re: /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_][\w]*)\s*=\s*(?:async\s*)?(?:\([^=]*\)|[A-Za-z_][\w]*)\s*=>/ },
      { kind: 'method', re: /^\s*(?:public|private|protected)?\s*(?:async\s+)?([A-Za-z_][\w]*)\s*\([^)]*\)\s*[:{]/ },
    ];
  for (let i = 0; i < lines.length && out.length < 80; i++) {
    const line = lines[i];
    for (const p of patterns) {
      const match = line.match(p.re);
      if (match) {
        if (!['if', 'for', 'while', 'switch', 'catch', 'return', 'constructor'].includes(match[1])) {
          out.push({ symbol: match[1], kind: p.kind, line: i + 1, signature: truncate(line.trim(), 140) });
        }
        break;
      }
    }
  }
  return out;
};

const summarize = (text: string): string => {
  const lines = text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).filter((x) => !/^import\s/.test(x)).slice(0, 5);
  return truncate(redact(lines.join(' | ')), 500);
};

export class ProjectIndexer {
  constructor(public db: Database, public workspace: string) {}

  private rel(abs: string): string {
    return norm(path.relative(this.workspace, abs));
  }

  private walk(): { files: string[]; skipped: number } {
    const root = fs.realpathSync(path.resolve(this.workspace));
    const files: string[] = [];
    let skipped = 0;
    const visit = (dir: string): void => {
      if (files.length >= MAX_FILES) return;
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { skipped++; return; }
      for (const entry of entries) {
        if (files.length >= MAX_FILES) return;
        const abs = path.join(dir, entry.name);
        const rel = this.rel(abs);
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name)) { skipped++; continue; }
          visit(abs);
        } else if (entry.isFile()) {
          if (!INCLUDE_EXT.has(path.extname(entry.name).toLowerCase()) || isSecretFile(rel)) { skipped++; continue; }
          try {
            const real = fs.realpathSync(abs);
            if (!isInside(root, real)) { skipped++; continue; }
            if (fs.statSync(real).size > MAX_FILE_BYTES) { skipped++; continue; }
            files.push(real);
          } catch { skipped++; }
        } else skipped++;
      }
    };
    visit(root);
    return { files, skipped };
  }

  scan(recordEvents = false): IndexStats {
    const { files, skipped } = this.walk();
    const stats: IndexStats = { scanned: files.length, indexed: 0, unchanged: 0, removed: 0, skipped };
    const seen = new Set<string>();
    const changes: Array<{ rel: string; event: 'created' | 'modified' | 'deleted'; sha: string }> = [];
    const wasInitialized = Boolean(this.db.get('SELECT value FROM meta WHERE key=?', ['index_initialized']));
    this.db.transaction(() => {
      for (const abs of files) {
        const rel = this.rel(abs);
        seen.add(rel);
        let st: fs.Stats;
        try { st = fs.statSync(abs); } catch { stats.skipped++; continue; }
        const old = this.db.get('SELECT * FROM index_entries WHERE path=?', [rel]);
        if (old && Number(old.mtime_ms) === Math.floor(st.mtimeMs) && Number(old.size) === st.size) {
          stats.unchanged++;
          continue;
        }
        let text: string;
        try { text = fs.readFileSync(abs, 'utf8'); } catch { stats.skipped++; continue; }
        const sha = sha256(text);
        if (old && String(old.sha256 || '') === sha) {
          this.db.run('UPDATE index_entries SET mtime_ms=?, size=?, updated_at=? WHERE path=?', [Math.floor(st.mtimeMs), st.size, nowIso(), rel]);
          stats.unchanged++;
          continue;
        }
        const summary = summarize(text);
        const symbols = extractSymbols(rel, text);
        this.db.run('INSERT INTO index_entries(path,mtime_ms,size,sha256,summary,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET mtime_ms=excluded.mtime_ms,size=excluded.size,sha256=excluded.sha256,summary=excluded.summary,updated_at=excluded.updated_at', [
          rel, Math.floor(st.mtimeMs), st.size, sha, summary, nowIso(),
        ]);
        this.db.run('DELETE FROM index_symbols WHERE path=?', [rel]);
        for (const symbol of symbols) {
          this.db.run('INSERT INTO index_symbols(id,path,symbol,kind,line,signature,updated_at) VALUES(?,?,?,?,?,?,?)', [
            newId('sym'), rel, symbol.symbol, symbol.kind, symbol.line, redact(symbol.signature), nowIso(),
          ]);
        }
        const searchable = `${rel}\n${summary}\n${symbols.map((x) => `${x.symbol} ${x.signature}`).join('\n')}\n${redact(text.slice(0, 12000))}`;
        syncIndexFts(this.db, rel, searchable);
        stats.indexed++;
        changes.push({ rel, event: old ? 'modified' : 'created', sha });
      }
      const stale = this.db.all('SELECT path FROM index_entries');
      for (const row of stale) {
        const rel = String(row.path);
        if (!seen.has(rel)) {
          this.db.run('DELETE FROM index_entries WHERE path=?', [rel]);
          this.db.run('DELETE FROM index_symbols WHERE path=?', [rel]);
          deleteIndexFts(this.db, rel);
          stats.removed++;
          changes.push({ rel, event: 'deleted', sha: '' });
        }
      }
      if (recordEvents || wasInitialized) {
        for (const change of changes) this.recordEvent(change.rel, change.event, change.sha);
      }
      this.db.run('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)', ['index_initialized', '1']);
    });
    this.db.run('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)', ['index_last_scan', nowIso()]);
    return stats;
  }

  recordEvent(file: string, event: 'created' | 'modified' | 'deleted' | 'external', sha = ''): void {
    this.db.run('INSERT INTO watch_events(id,path,event,sha256,created_at) VALUES(?,?,?,?,?)', [newId('evt'), norm(file), event, sha, nowIso()]);
  }

  entry(file: string): Row | undefined {
    return this.db.get('SELECT * FROM index_entries WHERE path=?', [norm(file).replace(/^\.\//, '')]);
  }

  entryForAbs(abs: string): { rel: string; row?: Row } {
    const rel = this.rel(abs).replace(/^\.\//, '');
    return { rel, row: this.entry(rel) };
  }

  hasPendingEvent(file: string): boolean {
    const rel = norm(file).replace(/^\.\//, '');
    return Boolean(this.db.get('SELECT id FROM watch_events WHERE path=? AND consumed=0 LIMIT 1', [rel]));
  }

  consumePathEvents(file: string): void {
    const rel = norm(file).replace(/^\.\//, '');
    this.db.run('UPDATE watch_events SET consumed=1 WHERE path=? AND consumed=0', [rel]);
  }

  recentEvents(limit = 10, unconsumedOnly = false): Row[] {
    const where = unconsumedOnly ? 'WHERE consumed=0' : '';
    return this.db.all(`SELECT * FROM watch_events ${where} ORDER BY created_at DESC LIMIT ?`, [limit]);
  }

  consumeEvents(ids: string[]): void {
    for (const id of ids) this.db.run('UPDATE watch_events SET consumed=1 WHERE id=?', [id]);
  }

  search(query: string, limit = 10): IndexSearchResult[] {
    if (ftsAvailable(this.db)) {
      const match = ftsQuery(query);
      if (match) {
        try {
          const rows = this.db.all("SELECT e.path,e.summary,GROUP_CONCAT(s.symbol, ', ') AS symbols,bm25(index_fts) AS rank FROM index_fts JOIN index_entries e ON e.path=index_fts.path LEFT JOIN index_symbols s ON s.path=e.path WHERE index_fts MATCH ? GROUP BY e.path ORDER BY rank LIMIT ?", [match, limit]);
          if (rows.length) {
            return rows.map((row) => ({ path: String(row.path), summary: String(row.summary || ''), symbols: String(row.symbols || ''), score: Math.max(1, -Number(row.rank || 0)) }));
          }
        } catch { /* fallback ranking simples */ }
      }
    }
    const terms = Array.from(new Set(query.toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter((x) => x.length >= 2))).slice(0, 8);
    if (!terms.length) return [];
    const rows = this.db.all("SELECT e.path,e.summary,e.sha256,e.mtime_ms,e.size,GROUP_CONCAT(s.symbol, ', ') AS symbols FROM index_entries e LEFT JOIN index_symbols s ON s.path=e.path GROUP BY e.path ORDER BY e.updated_at DESC LIMIT 500");
    const scored: IndexSearchResult[] = [];
    for (const row of rows) {
      const hay = `${String(row.path)}\n${String(row.summary || '')}\n${String(row.symbols || '')}`.toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (String(row.path).toLowerCase().includes(term)) score += 5;
        if (String(row.symbols || '').toLowerCase().includes(term)) score += 4;
        if (String(row.summary || '').toLowerCase().includes(term)) score += 2;
        if (hay.includes(term)) score += 1;
      }
      if (score) scored.push({ path: String(row.path), summary: String(row.summary || ''), symbols: String(row.symbols || ''), score });
    }
    return scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, limit);
  }

  outline(limit = 30): string {
    const rows = this.db.all('SELECT e.path,e.size,e.summary,COUNT(s.id) AS symbols FROM index_entries e LEFT JOIN index_symbols s ON s.path=e.path GROUP BY e.path ORDER BY e.path LIMIT ?', [limit]);
    return rows.map((row) => `${row.path} (${row.size}b, ${row.symbols} símbolos)${row.summary ? ` — ${truncate(String(row.summary), 90)}` : ''}`).join('\n');
  }

  symbolRows(query = '', limit = 30): Row[] {
    if (query.trim()) {
      const like = `%${query.trim()}%`;
      return this.db.all('SELECT path,symbol,kind,line,signature FROM index_symbols WHERE symbol LIKE ? OR path LIKE ? ORDER BY symbol,path LIMIT ?', [like, like, limit]);
    }
    return this.db.all('SELECT path,symbol,kind,line,signature FROM index_symbols ORDER BY path,line LIMIT ?', [limit]);
  }

  stats(): Row {
    const files = this.db.get('SELECT COUNT(*) AS n FROM index_entries')?.n ?? 0;
    const symbols = this.db.get('SELECT COUNT(*) AS n FROM index_symbols')?.n ?? 0;
    const events = this.db.get('SELECT COUNT(*) AS n FROM watch_events WHERE consumed=0')?.n ?? 0;
    const last = this.db.get('SELECT value FROM meta WHERE key=?', ['index_last_scan'])?.value ?? '';
    return { files: Number(files), symbols: Number(symbols), pendingEvents: Number(events), lastScan: String(last || 'nunca') };
  }
}
