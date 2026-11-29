const RULES: Array<[RegExp, string | ((match: string) => string)]> = [
  [/\bghp_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bgho_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bghu_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bghs_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bghr_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_API_KEY]'],
  [/\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g, '[REDACTED_SLACK_TOKEN]'],
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_GOOGLE_KEY]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]'],
  [/\b(?:api[_-]?key|apikey|apitoken|token|secret|senha|password|passwd|authorization)\s*[:=]\s*["']?[^\s"']{4,}["']?/gi, (_m) => redactAssignment(_m)],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi, 'Bearer [REDACTED]'],
  [/([?&](?:apikey|api_key|apitoken|token|key|access_token)=)[^&\s]+/gi, '$1[REDACTED]'],
];

function redactAssignment(match: string): string {
  const m = match.match(/^([^:=]+[:=]\s*)(["']?)(.*?)(["']?)$/);
  if (!m) return '[REDACTED_SECRET]';
  return `${m[1]}${m[2]}[REDACTED]${m[4]}`;
}

export const redact = (input: unknown): string => {
  let out = typeof input === 'string' ? input : JSON.stringify(input);
  if (out === undefined) return '';
  for (const [re, replacement] of RULES) {
    if (typeof replacement === 'string') out = out.replace(re, replacement);
    else out = out.replace(re, replacement);
  }
  return out;
};

export const redactObject = <T>(value: T): T => {
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map((x) => redactObject(x)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/token|secret|senha|password|passwd|apikey|api_key|authorization/i.test(k)) out[k] = '[REDACTED]';
      else out[k] = redactObject(v);
    }
    return out as T;
  }
  return value;
};
