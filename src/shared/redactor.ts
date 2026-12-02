const SENSITIVE_KEY_RE =
  /password|passwd|secret|token|api[_-]?key|authorization|cookie|private[_-]?key|access[_-]?key|credential|dsn|connection[_-]?string|bearer/i;

const STRING_PATTERNS: ReadonlyArray<{ readonly pattern: RegExp; readonly replacement: string }> = [
  {
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    replacement: "[REDACTED_PRIVATE_KEY]"
  },
  {
    pattern: /\b(Authorization|Proxy-Authorization|Cookie|Set-Cookie)\s*:\s*[^\r\n]+/gi,
    replacement: "$1: [REDACTED]"
  },
  {
    pattern: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    replacement: "$1 [REDACTED]"
  },
  {
    pattern: /(?<![A-Za-z0-9_-])ey[IJ][A-Za-z0-9_-]{8,}\.ey[IJ][A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])/g,
    replacement: "[REDACTED_JWT]"
  },
  {
    pattern:
      /(?<![A-Za-z0-9_-])(?:sk-(?:live_|test_)?[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,})(?![A-Za-z0-9_-])/g,
    replacement: "[REDACTED_SECRET]"
  },
  {
    pattern: /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s/]+)(@)/g,
    replacement: "$1[REDACTED]$3"
  },
  {
    pattern:
      /(["']?)([A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret))\1\s*([:=])\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,'";}\]]+)/gi,
    replacement: "$1$2$1$3\"[REDACTED]\""
  }
];

export function redactString(input: string): string {
  let out = input;
  for (const rule of STRING_PATTERNS) {
    out = out.replace(rule.pattern, rule.replacement);
  }
  return out;
}

export function redactValue<T>(value: T): T {
  return redactInternal(value, new Set<object>()) as T;
}

function redactInternal(value: unknown, ancestors: Set<object>): unknown {
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : "[Invalid Date]";
  }
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) {
    return "[REDACTED_BINARY]";
  }
  if (value instanceof Error) {
    return { name: value.name, message: redactString(value.message) };
  }
  if (ancestors.has(value)) return "[Circular]";
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => redactInternal(item, ancestors));
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY_RE.test(k) ? "[REDACTED]" : redactInternal(v, ancestors);
    }
    return out;
  } finally {
    ancestors.delete(value);
  }
}
