// Offline text reader for born-digital PDFs. Walk the page tree and interpret only
// text and positioning operators. Nothing embedded in a document is executed.
const MiB = 1024 * 1024;
const unsupported = 'Couldn’t read this PDF. Try pasting its title and abstract.';
const tooComplex = 'This PDF is too complex to read locally. Paste the title and abstract instead.';
class PDFError extends Error {}
const fail = (message = unsupported) => { throw new PDFError(message); };

// PDF offsets and character codes are byte-based. Keep a 1:1 byte/string map
// (TextDecoder's "latin1" alias would remap part of the byte range).
function binary(bytes) {
  let result = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return result;
}
function bytesOf(raw) {
  const data = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
  return data;
}
const utf16 = new TextDecoder('utf-16be');
const win = new TextDecoder('windows-1252');
const alphabet = Uint8Array.from({ length: 256 }, (_, i) => i);
const winChars = win.decode(alphabet);
const macChars = new TextDecoder('macintosh').decode(alphabet);

function hexBytes(hex) {
  const chars = [];
  for (let i = 0; i < hex.length; i += 2) {
    chars.push(parseInt(hex.slice(i, i + 2).padEnd(2, '0'), 16));
  }
  return binary(Uint8Array.from(chars));
}

class ByteString {
  constructor(raw) { this.raw = raw; }
}

const whitespace = /[\0\t\n\f\r ]/;
const word = /[^\0\t\n\f\r ()<>\[\]\/%]+/y;
const indirect = /[\0\t\n\f\r ]+\d{1,8}[\0\t\n\f\r ]+R\b/y;
const escapes = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };

// The same small lexer handles indirect objects, page content and CMaps.
class Parser {
  constructor(src, budget, pos = 0) {
    this.src = src;
    this.budget = budget;
    this.pos = pos;
  }

  skip() {
    while (this.pos < this.src.length) {
      if (whitespace.test(this.src[this.pos])) this.pos++;
      else if (this.src[this.pos] === '%') {
        while (this.pos < this.src.length && !/[\r\n]/.test(this.src[this.pos])) this.pos++;
      } else break;
    }
  }

  literal() {
    let raw = '', depth = 1;
    while (this.pos < this.src.length) {
      let c = this.src[this.pos++];
      if (c === '\\') {
        c = this.src[this.pos++];
        if (c === '\r' || c === '\n') {
          if (c === '\r' && this.src[this.pos] === '\n') this.pos++;
          continue;
        }
        if (/[0-7]/.test(c)) {
          while (c.length < 3 && /[0-7]/.test(this.src[this.pos])) c += this.src[this.pos++];
          c = String.fromCharCode(parseInt(c, 8) & 255);
        } else c = escapes[c] ?? c;
      } else if (c === '(') depth++;
      else if (c === ')' && --depth === 0) return new ByteString(raw);
      raw += c;
      if (raw.length > MiB) fail(tooComplex);
    }
    fail();
  }

  read(refs = false, depth = 0) {
    if (--this.budget.tokens < 0 || depth > 40) fail(tooComplex);
    this.skip();
    const src = this.src;
    if (this.pos >= src.length) return undefined;
    const c = src[this.pos++];
    if (c === '(') return this.literal();
    if (c === '[') {
      const result = [];
      for (;;) {
        const item = this.read(refs, depth + 1);
        if (item === ']') return result;
        if (item === undefined) fail();
        result.push(item);
      }
    }
    if (c === '<' && src[this.pos] === '<') {
      this.pos++;
      const result = Object.create(null);
      for (;;) {
        const key = this.read(refs, depth + 1);
        if (key === '>>') return result;
        if (typeof key !== 'string' || !key.startsWith('/')) fail();
        result[key.slice(1)] = this.read(refs, depth + 1);
      }
    }
    if (c === '<') {
      const end = src.indexOf('>', this.pos);
      if (end < 0 || end - this.pos > 2 * MiB) fail();
      const hex = src.slice(this.pos, end).replace(/\s/g, '');
      this.pos = end + 1;
      return new ByteString(hexBytes(hex));
    }
    if (c === '>' && src[this.pos] === '>') { this.pos++; return '>>'; }
    if (c === ']' || c === ')' || c === '>') return c;
    word.lastIndex = c === '/' ? this.pos : this.pos - 1;
    const token = word.exec(src)?.[0] ?? '';
    if (token) this.pos = word.lastIndex;
    if (c === '/') return '/' + token.replace(/#([\da-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    if (token.length > 1024) fail(tooComplex);
    if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(token)) {
      indirect.lastIndex = this.pos;
      if (refs && indirect.test(src)) {
        this.pos = indirect.lastIndex;
        return { ref: Number(token) };
      }
      return Number(token);
    }
    return token;
  }
}

// Some PDF producers wrap compressed streams in ASCII85.
function ascii85(raw) {
  const data = new Uint8Array(Math.min(24 * MiB, raw.length * 4 + 4));
  let value = 0, count = 0, size = 0;
  function write(n) {
    if (size + n > data.length) fail(tooComplex);
    for (let j = 0; j < n; j++) data[size++] = value >>> (24 - 8 * j);
    value = count = 0;
  }
  for (let i = raw.startsWith('<~') ? 2 : 0; i < raw.length && raw[i] !== '~'; i++) {
    if (whitespace.test(raw[i])) continue;
    if (raw[i] === 'z' && !count) { write(4); continue; }
    const digit = raw.charCodeAt(i) - 33;
    if (digit < 0 || digit > 84) fail();
    value = value * 85 + digit;
    if (++count === 5) write(4);
  }
  if (count) {
    for (let i = count; i < 5; i++) value = value * 85 + 84;
    write(count - 1);
  }
  return binary(data.subarray(0, size));
}

async function inflate(raw, budget) {
  const input = new Blob([bytesOf(raw)]).stream();
  const reader = input.pipeThrough(new DecompressionStream('deflate')).getReader();
  let result = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return result;
    if ((budget.inflated -= value.byteLength) < 0) {
      await reader.cancel();
      fail(tooComplex);
    }
    result += binary(value);
  }
}

const streamData = Symbol('stream');
function indexObjects(source, budget) {
  const objects = new Map();
  const header = /\b(?:(\d{1,10})\s+\d{1,8}\s+obj\b|trailer\b)/g;
  let match, info, root;
  while ((match = header.exec(source))) {
    const parser = new Parser(source, budget, header.lastIndex);
    const value = parser.read(true);
    if (!match[1] || value?.Type === '/XRef') {
      if (value?.Encrypt) fail('This PDF is encrypted. Paste its title and abstract instead.');
      info = value?.Info ?? info;
      root = value?.Root ?? root;
    }
    if (match[1]) {
      if (objects.size > 100000) fail(tooComplex);
      objects.set(Number(match[1]), { value, offset: match.index });
      parser.skip();
      if (source.startsWith('stream', parser.pos)) {
        parser.pos += 6;
        while (source[parser.pos] === ' ') parser.pos++;
        if (source[parser.pos] === '\r') parser.pos++;
        if (source[parser.pos] === '\n') parser.pos++;
        let end = parser.pos + (typeof value.Length === 'number' ? value.Length : -1);
        if (end < parser.pos || !/^\s*endstream/.test(source.slice(end, end + 24))) {
          end = source.indexOf('endstream', parser.pos);
          if (end < 0) fail();
          if (source[end - 1] === '\n') end--;
          if (source[end - 1] === '\r') end--;
        }
        value[streamData] = source.slice(parser.pos, end);
        parser.pos = source.indexOf('endstream', end) + 9;
      }
    }
    header.lastIndex = parser.pos;
  }

  function resolve(obj) {
    for (let i = 0; i < 12 && Object.hasOwn(obj ?? {}, 'ref'); i++) obj = objects.get(obj.ref)?.value;
    return obj;
  }
  async function stream(dict) {
    if (--budget.reads < 0) fail(tooComplex);
    if (dict?.[streamData] == null) return '';
    let raw = dict[streamData];
    const filters = resolve(dict.Filter);
    for (const filter of Array.isArray(filters) ? filters : [filters]) {
      if (!filter) continue;
      if (--budget.filters < 0 || (budget.encoded -= raw.length) < 0) fail(tooComplex);
      if (filter === '/FlateDecode' || filter === '/Fl') raw = await inflate(raw, budget);
      else if (filter === '/ASCII85Decode' || filter === '/A85') raw = ascii85(raw);
      else if (filter === '/ASCIIHexDecode' || filter === '/AHx') {
        if (raw.length > 4 * MiB) fail(tooComplex);
        raw = hexBytes(raw.replace(/[\s>]/g, ''));
      } else fail();
    }
    if ((budget.streams -= raw.length) < 0) fail(tooComplex);
    return raw;
  }

  async function expand() {
    // PDF 1.5+ may pack page descriptors and font dictionaries in object streams.
    for (const { value, offset } of [...objects.values()]) {
      if (value?.Type !== '/ObjStm') continue;
      const raw = await stream(value);
      const parser = new Parser(raw, budget);
      if (!Number.isInteger(value.First) || !Number.isInteger(value.N) || value.N > 100000) fail();
      for (let i = 0; i < value.N; i++) {
        const id = parser.read(), start = parser.read();
        if (!Number.isInteger(start) || !Number.isInteger(id) || value.First + start < 0 ||
            value.First + start >= raw.length || objects.size > 100000) fail();
        if ((objects.get(id)?.offset ?? -1) > offset) continue;
        const item = new Parser(raw, budget, value.First + start).read(true);
        objects.set(id, { value: item, offset });
      }
    }
  }

  function pages() {
    const result = [], visited = new Set();
    function walk(ref, resources, depth) {
      const page = resolve(ref);
      if (!page || visited.has(page) || result.length >= 40 || depth > 48) return;
      visited.add(page);
      const local = resolve(page.Resources) ?? resources;
      if (page.Type === '/Page') result.push({ contents: resolve(page.Contents), resources: local });
      else {
        const kids = resolve(page.Kids);
        if (Array.isArray(kids)) for (const child of kids) walk(child, local, depth + 1);
      }
    }
    const catalog = resolve(root) ?? [...objects.values()].find(item => item.value?.Type === '/Catalog')?.value;
    walk(catalog?.Pages, undefined, 0);
    if (!result.length) {
      for (const { value } of objects.values()) if (value?.Type === '/Page') walk(value, undefined, 0);
    }
    return result;
  }

  function title() {
    const raw = resolve(resolve(info)?.Title)?.raw;
    if (!raw || raw.length > 2000) return '';
    const decoded = raw.startsWith('\xfe\xff') ? utf16.decode(bytesOf(raw)) : win.decode(bytesOf(raw));
    const clean = decoded.replace(/\s+/g, ' ').trim();
    return /^(?:untitled|document\d*|microsoft word\b)|\.(?:docx?|pdf|tex)$/i.test(clean) ? '' : clean;
  }
  return { resolve, stream, expand, pages, title, budget };
}

function codeOf(raw) {
  let n = 0;
  for (let i = 0; i < raw.length; i++) n = n * 256 + raw.charCodeAt(i);
  return n;
}

// Source codes can be multi-byte, and a single glyph may stand for multiple
// Unicode characters (e.g. "ffi"). Preserve both when reading ToUnicode.
function unicodeMap(raw, budget) {
  const map = new Map();
  const sizes = new Set();
  const parser = new Parser(raw, budget);
  let mode = '';
  for (;;) {
    const first = parser.read();
    if (first === undefined) break;
    if (typeof first === 'string') {
      mode = first === 'beginbfchar' || first === 'beginbfrange' ? first : '';
      continue;
    }
    if (!mode || !first?.raw || first.raw.length > 4) continue;
    const start = codeOf(first.raw);
    const end = mode === 'beginbfrange' ? codeOf(parser.read().raw) : start;
    const target = parser.read();
    const length = first.raw.length;
    sizes.add(length);
    if (end - start > 65535) fail(tooComplex);
    for (let i = 0; i <= end - start; i++) {
      if (--budget.glyphs < 0) fail(tooComplex);
      const dest = Array.isArray(target) ? target[i]?.raw : target?.raw;
      if (!dest || dest.length > 64) continue;
      let translated = utf16.decode(bytesOf(dest));
      if (i && !Array.isArray(target)) {
        translated = translated.slice(0, -1) + String.fromCharCode(translated.charCodeAt(translated.length - 1) + i);
      }
      // Length disambiguates e.g. <01> from <0001>.
      map.set(length * 0x100000000 + start + i, translated);
    }
  }
  return { map, sizes: [...sizes].sort((a, b) => b - a) };
}

const glyphs = {
  space: ' ', hyphen: '-', minus: '−', endash: '–', emdash: '—', fi: 'fi', fl: 'fl',
  ff: 'ff', ffi: 'ffi', ffl: 'ffl', quotedblleft: '“', quotedblright: '”',
  quoteleft: '‘', quoteright: '’', bullet: '•', period: '.', comma: ',', colon: ':',
  parenleft: '(', parenright: ')', slash: '/', ampersand: '&', percent: '%',
};

async function readFont(font, doc) {
  const { resolve, stream, budget } = doc;
  const cmap = unicodeMap(await stream(resolve(font?.ToUnicode)), budget);
  const encoding = resolve(font?.Encoding);
  const wide = font?.Subtype === '/Type0';
  const fallback = (encoding?.BaseEncoding ?? encoding) === '/MacRomanEncoding' ? macChars : winChars;
  const differences = resolve(encoding?.Differences);
  const custom = new Map();
  if (Array.isArray(differences)) {
    let n = 0;
    for (const item of differences) {
      if (typeof item === 'number') { n = item; continue; }
      const name = String(item).slice(1);
      if (Object.hasOwn(glyphs, name)) custom.set(n, glyphs[name]);
      else if (name.length === 1) custom.set(n, name);
      else if (/^uni[a-fA-F0-9]{4}$/.test(name)) custom.set(n, String.fromCharCode(parseInt(name.slice(3), 16)));
      n++;
    }
  }
  const metrics = wide ? resolve(resolve(font?.DescendantFonts)?.[0]) : font;
  const widths = resolve(metrics?.Widths);
  const cidWidths = resolve(metrics?.W);
  const widthMap = new Map();
  if (Array.isArray(cidWidths)) {
    for (let i = 0; i < cidWidths.length;) {
      let n = cidWidths[i++];
      const block = resolve(cidWidths[i++]);
      if (!Number.isInteger(n)) break;
      if (Array.isArray(block)) {
        for (const width of block) {
          if (--budget.glyphs < 0) fail(tooComplex);
          widthMap.set(n++, width);
        }
      } else {
        const width = cidWidths[i++];
        if (Number.isInteger(block)) for (; n <= block; n++) {
          if (--budget.glyphs < 0) fail(tooComplex);
          widthMap.set(n, width);
        }
      }
    }
  }

  return raw => {
    let text = '', width = 0, count = 0;
    for (let i = 0; i < raw.length; count++) {
      let value, length = wide ? 2 : 1;
      for (const size of cmap.sizes) {
        if (i + size > raw.length) continue;
        const key = size * 0x100000000 + codeOf(raw.slice(i, i + size));
        value = cmap.map.get(key);
        if (value !== undefined) { length = size; break; }
      }
      const code = codeOf(raw.slice(i, i + length));
      if (value == null) value = custom.get(code) ?? (wide ? String.fromCharCode(code) : fallback[code]);
      text += value;
      const w = wide ? (widthMap.get(code) ?? metrics?.DW) : widths?.[code - (metrics?.FirstChar ?? 0)];
      width += Number.isFinite(w) ? w / 1000 : (value === ' ' ? 0.25 : 0.5);
      i += length;
      if (--budget.characters < 0 || text.length > MiB) fail(tooComplex);
    }
    return { text, width, count };
  };
}

const identity = [1, 0, 0, 1, 0, 0];
const multiply = ([a,b,c,d,x,y], [e,f,g,h,u,v]) => [
  a*e+c*f, b*e+d*f, a*g+c*h, b*g+d*h, a*u+c*v+x, b*u+d*v+y,
];
const move = (m, x, y) => multiply(m, [1, 0, 0, 1, x, y]);

function pageReader(doc) {
  const { resolve, stream, budget } = doc;
  const fonts = new Map();
  const basic = readFont(null, doc);
  function decoder(font) {
    if (!font) return basic;
    if (!fonts.has(font)) fonts.set(font, readFont(font, doc));
    return fonts.get(font);
  }

  // Accumulate each glyph run at its actual position. TJ offsets often stand
  // in for spaces; line breaks in the stream itself need not be line breaks on paper.
  let result = '', previous;
  function append(text, matrix, advance, size) {
    if (!text) return;
    const [, , , , x, y] = matrix;
    const [, , , , x2, y2] = move(matrix, advance, 0);
    const em = Math.max(0.01, Math.abs(size) * Math.hypot(matrix[0], matrix[1]));
    if (previous) {
      const gap = x - previous.x;
      const dy = Math.abs(y - previous.y);
      if (dy > 0.65 * em || gap < -1.5 * em || gap > 3 * em) result += '\n';
      else if (gap > 0.105 * em && !previous.space && !/^\s/.test(text)) result += ' ';
    }
    previous = { x: x2, y: y2, space: /\s$/.test(text) };
    result += text;
  }

  async function interpret(raw, resources, initial = identity, depth = 0) {
    if (depth > 8) fail(tooComplex);
    const parser = new Parser(raw, budget);
    const stack = [];
    let state = { matrix: initial, size: 12, font: await basic, leading: 0, spacing: 0, wordSpace: 0, scale: 1 };
    let line = identity, pen = identity, args = [], inText = false;
    function newLine(x, y) { pen = line = move(line, x, y); }
    function show(item) {
      if (!inText) return;
      let advance = 0;
      if (typeof item === 'number') advance = -item * state.size / 1000;
      else if (item instanceof ByteString) {
        const { text, width, count } = state.font(item.raw);
        advance = width * state.size + count * state.spacing + (text.match(/ /g)?.length ?? 0) * state.wordSpace;
        append(text, multiply(state.matrix, pen), advance * state.scale, state.size);
      }
      pen = move(pen, advance * state.scale, 0);
    }
    while (result.length < 300000) {
      const op = parser.read();
      if (op === undefined) break;
      if (typeof op !== 'string' || op.startsWith('/')) {
        args.push(op);
        continue;
      }
      const [a, b, c] = args;
      switch (op) {
        case 'q': stack.push({ ...state }); break;
        case 'Q': state = stack.pop() ?? state; break;
        case 'cm': state.matrix = multiply(state.matrix, args); break;
        case 'BT': inText = true; pen = line = identity; break;
        case 'ET': inText = false; break;
        case 'Tf':
          state.size = b;
          state.font = await decoder(resolve(resolve(resources?.Font)?.[String(a).slice(1)]));
          break;
        case 'TL': state.leading = a; break;
        case 'Tc': state.spacing = a; break;
        case 'Tw': state.wordSpace = a; break;
        case 'Tz': state.scale = a / 100; break;
        case 'Tm': pen = line = args; break;
        case 'Td': newLine(a, b); break;
        case 'TD': state.leading = -b; newLine(a, b); break;
        case 'T*': newLine(0, -state.leading); break;
        case 'Tj': show(a); break;
        case 'TJ': if (Array.isArray(a)) for (const item of a) show(item); break;
        case "'": newLine(0, -state.leading); show(a); break;
        case '"': state.wordSpace = a; state.spacing = b; newLine(0, -state.leading); show(c); break;
        case 'Do': {
          const form = resolve(resolve(resources?.XObject)?.[String(a).slice(1)]);
          if (form?.Subtype === '/Form') {
            const matrix = multiply(state.matrix, resolve(form.Matrix) ?? identity);
            await interpret(await stream(form), resolve(form.Resources) ?? resources, matrix, depth + 1);
          }
          break;
        }
        case 'BI': { // Inline image data isn't a content stream.
          const marker = /\sEI(?=\s|$)/g;
          marker.lastIndex = parser.pos;
          if (!marker.exec(raw)) return;
          parser.pos = marker.lastIndex;
          break;
        }
      }
      args = [];
    }
  }

  return async pages => {
    for (const { resources, contents } of pages) {
      previous = null;
      if (result.length >= 300000) break;
      let raw = '';
      for (const entry of Array.isArray(contents) ? contents : [contents]) {
        raw += await stream(resolve(entry)) + '\n';
      }
      await interpret(raw, resources);
      result += '\n\n';
    }
    return result.slice(0, 300000)
      .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad]/g, '')
      .replace(/[\ufb00-\ufb06]/g, match => match.normalize('NFKC'))
      .replace(/ +/g, ' ').replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n').trim();
  };
}

export async function extractPDF(arrayBuffer) {
  if (arrayBuffer.byteLength > 32 * MiB) fail('Choose a PDF under 32 MB or paste the abstract.');
  const source = binary(new Uint8Array(arrayBuffer));
  if (!source.slice(0, 1024).includes('%PDF-')) fail('This file isn’t a PDF. Choose another file or paste the abstract.');
  try {
    const budget = { tokens: 3000000, glyphs: 500000, characters: 500000,
      filters: 4000, reads: 20000, encoded: 64 * MiB, inflated: 24 * MiB, streams: 32 * MiB };
    const doc = indexObjects(source, budget);
    await doc.expand();
    const text = await pageReader(doc)(doc.pages());
    const letters = text.match(/\p{L}/gu)?.length ?? 0;
    if (letters < 20 || letters * 5 < text.length || (text.match(/\uFFFD/g)?.length ?? 0) > 0.04 * text.length) {
      fail('Couldn’t find readable text in this PDF. For scans or unusual fonts, paste the title and abstract.');
    }
    return { text, title: doc.title() };
  } catch (error) {
    if (error instanceof PDFError) throw error;
    fail();
  }
}
