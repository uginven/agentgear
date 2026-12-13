// A structural reader for the tables we sync. Keep each original statement
// intact for round trips, including strings containing table or marker examples.
export function unescapeTomlBasic(s) {
  return s.replace(/\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|([btnfr"\\]))/g, (_, u4, u8, esc) => {
    if (u4 || u8) return String.fromCodePoint(parseInt(u4 || u8, 16));
    return { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' }[esc];
  });
}

// TOML allows whitespace around dots and quoted segments containing dots.
export function splitKey(text) {
  const keys = [];
  const part = /\s*(?:([A-Za-z0-9_-]+)|'([^']*)'|"((?:[^"\\]|\\.)*)")\s*([.=]|$)/y;
  while (part.lastIndex < text.length) {
    const m = part.exec(text);
    if (!m) break;
    keys.push(m[1] ?? m[2] ?? unescapeTomlBasic(m[3]));
    if (m[4] === '=') return { keys, value: text.slice(part.lastIndex).trim() };
    if (!m[4]) return { keys };
  }
  return { keys: [] };
}

export function* statements(content) {
  let quote = '';
  let depth = 0;
  let raw = [], code = [];
  for (const line of content.split('\n')) {
    raw.push(line);
    let i = 0;
    for (; i < line.length; i++) {
      const ch = line[i];
      if (quote) {
        if (quote[0] === '"' && ch === '\\') { i++; continue; }
        if (line.startsWith(quote, i)) {
          i += quote.length - 1;
          if (quote.length === 3) while (line[i + 1] === ch) i++;
          quote = '';
        }
      } else if (ch === '#') break;
      else if (ch === '"' || ch === "'") {
        quote = line.startsWith(ch.repeat(3), i) ? ch.repeat(3) : ch;
        i += quote.length - 1;
      } else if (ch === '[' || ch === '{') depth++;
      else if (ch === ']' || ch === '}') depth--;
    }
    code.push(line.slice(0, i));
    if (quote.length === 3 || depth > 0) continue;
    if (quote || depth < 0) throw new Error('Malformed TOML statement');
    const text = code.join('\n').trim();
    const array = text.startsWith('[[');
    const table = text.startsWith('[') ? splitKey(array ? text.slice(2, -2) : text.slice(1, -1)).keys : null;
    yield { raw: raw.join('\n'), text, table };
    raw = [];
    code = [];
  }
  if (raw.length) throw new Error('Incomplete TOML statement');
}
