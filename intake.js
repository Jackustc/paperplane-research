// All imports are local. Keep an abstract-sized excerpt even if the input is a book.
const MAX_SOURCE = 200_000;
const MAX_ABSTRACT = 12_000;

function clean(value) {
  return String(value || '').slice(0, MAX_SOURCE)
    .replace(/\r\n?|\f/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000e-\u001f\u200b\ufeff]/g, '')
    .replace(/[\ufb00-\ufb06]/g, char => char.normalize('NFKC'))
    .replace(/\u00ad(?:[ \t]*\n[ \t]*)?/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/^\*\*((?:title|authors?|abstract|key ?words|摘要|作者|标题) *[:：]?)\*\*/gim, '$1')
    .replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function oneLine(text) {
  return text
    // Join line-wrapped words, preserving common hyphenated compounds.
    .replace(/(\p{L}{3,40})-\n(?=\p{Ll})/gu, (_, word) =>
      /^(?:long|short|high|low|cross|self|non|multi|post|pre|well|large|small|real|human|machine|data|state|time|evidence|case|peer|decision|problem|cost|life|work|risk|social|socio)$/i.test(word) ? word + '-' : word)
    .replace(/([\p{Script=Han}，。：、！？；])\n+(?=\p{Script=Han})/gu, '$1')
    .replace(/\s+/g, ' ').trim();
}

const ABSTRACT = /^(?:#{1,6} *)?(?:\*\*)?[(\[【]?(?:a *b *s *t *r *a *c *t\b(?= *[:：.。—–*)\]-]| *$| +(we|this|our|i|in this|the present|background)\b)|摘 *要|内 *容 *提 *要)[)\]】]?(?:\*\*)? *(?:[:：.。—–-] *)?(?:\*\*)? */im;
const END = /(?:^|(?<=[.。！？!?]) *)(?:#{1,6} *)?(?:\*\*)?[(\[【]?(?:(?:key[ -]?words?|index terms|jel (?:classification|codes?|numbers?))\b|关 *键 *[词字]|中图分类号|文献标识码|(?:1|I)[.、)]? +introduction\b|(?:[一1][.、]? *)?引言|introduction *$|references *$|(?:doi *: *|https?:\/\/(?:dx\.)?doi\.org\/)10\.|©|copyright ©)/im;
const TITLE_LABEL = /^(?:title|paper title|标题|题目|论文标题) *[:：] */i;
const AUTHOR_LABEL = /^(?:authors?|by|作者|著者) *[:：] */i;
const HEADER_NOISE = /^(?:https?:\/\/|www\.|(?:doi|arxiv|issn|isbn)\b|10\.\d{4,9}\/|©|copyright\b|(?:received|accepted|submitted|published|downloaded)\b.{0,30}\d{4}|(?:open access|research article|original (?:paper|article)|preprint|article|review article|full text|manuscript|\d+|summary|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{4}) *$|(?:vol(?:ume)?|pp)\.? +\d|(?:proceedings of|how to cite|available online|journal homepage)\b)/i;
const AFFILIATION = /@|\b(?:university|college|department|institute|academy|laboratory|school of|faculty|hospital|corresponding author|correspondence|orcid)\b|大学|学院|研究所|通讯作者|通信作者/i;

function isAuthorLine(line) {
  if (!line || line.length > 240 || AFFILIATION.test(line)) return false;
  if (AUTHOR_LABEL.test(line)) return true;
  const names = line.replace(/^by +/i, '').replace(/[\d*†‡¹²³⁴⁵⁶⁷⁸⁹]/g, '').replace(/,? +and +/gi, ',')
    .split(/[,;，、&]/).map(s => s.trim()).filter(Boolean);
  if (!names.length) return false;
  return names.every(name => {
    if (/^(?:\p{Script=Han}{2,4} *){1,5}$/u.test(name) && (names.length > 1 || name.includes(' '))) return true;
    const words = name.split(/ +/);
    return words.length >= 2 && words.length <= 5
      && words.every(word => /^(?:[\p{Lu}\p{Lt}][\p{L}\p{M}.'’-]*|van|von|del?|da)$/u.test(word))
      && !/\b(?:the|a|an|of|to|in|on|for|from|how|with|and|at|is|we)\b/i.test(name);
  });
}

function splitHeader(before, hasHeading, knownTitle) {
  const lines = before.split('\n').map(s => s.trim()).filter(s => s && !HEADER_NOISE.test(s));
  const first = lines[0] || '';
  const explicit = TITLE_LABEL.test(first) || /^# +/.test(first);
  const start = first.replace(/^# +/, '').replace(TITLE_LABEL, '').trim();
  const matches = Boolean(knownTitle && start && knownTitle.toLowerCase() === start.toLowerCase());
  const followedByProse = /^(?:(?:We|I|Our|The|This|In|Using|Background|Purpose|Objective)\b|本文|本研究|我们)/.test(lines[1] || '');
  const likelyTitle = start.length >= 2 && start.length < 300 && !AUTHOR_LABEL.test(start)
    && !start.includes('@') && (!/[.!。！]$/.test(start) || hasHeading)
    && (hasHeading || (lines.length > 1 && (isAuthorLine(lines[1])
      || before.includes(first + '\n\n') || /[?？]$/.test(start) || (followedByProse && start.length < 140))));
  let used = explicit || matches || (!knownTitle && likelyTitle) ? 1 : 0;
  let title = used ? start : '';
  // A PDF title is often wrapped onto a second line before the author list.
  if (used && hasHeading && !knownTitle) {
    while (used < 3 && used < lines.length) {
      const next = lines[used];
      if (isAuthorLine(next) || AFFILIATION.test(next) || next.length > 150 ||
          title.length + next.length > 320 || /[。.]$/.test(next) || /[?？]$/.test(title)) break;
      if (!/^(?:\p{Ll}|:|—|–)/u.test(next) && !/[:–—-]$/.test(title) &&
          !isAuthorLine(lines[used + 1])) break;
      title = oneLine(title + '\n' + next);
      used++;
    }
  }
  const labeled = lines.slice(0, 12).find(line => AUTHOR_LABEL.test(line));
  let authors = labeled?.replace(AUTHOR_LABEL, '') || '';
  if (used || hasHeading || knownTitle) {
    const byline = [];
    while (used < lines.length && byline.length < 4 &&
        (isAuthorLine(lines[used]) || (hasHeading && /^\p{Script=Han}{2,3}$/u.test(lines[used])))) {
      byline.push(lines[used++].replace(AUTHOR_LABEL, '').replace(/^by +/i, ''));
    }
    authors ||= byline.join(', ');
  }
  return {
    title, authors: authors.replace(/[†‡*¹²³⁴⁵⁶⁷⁸⁹]/g, '').replace(/(\p{L})\d+(?= |,|$)/gu, '$1'),
    body: lines.slice(used).filter((line, i) => i > 4 || !AUTHOR_LABEL.test(line)).join('\n')
  };
}

function safeLink(value) {
  if (!value || value.length > 2048) return '';
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

function paperLink(header, hint) {
  const provided = safeLink(hint);
  if (provided) return provided;
  const doi = (hint + '\n' + header).match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9+]+/i);
  if (doi) {
    let suffix = doi[0].replace(/[.:;]+$/, '');
    if (suffix.endsWith(')') && !suffix.includes('(')) suffix = suffix.slice(0, -1);
    return safeLink('https://doi.org/' + suffix);
  }
  const arxiv = header.match(/\barxiv(?:\.org\/(?:abs|pdf)\/| *: *)(\d{4}\.\d{4,5}(?:v\d+)?)/i);
  if (arxiv) return 'https://arxiv.org/abs/' + arxiv[1];
  const link = header.match(/^(?:(?:paper|paper link|link|url|链接) *[:：] *)?(https?:\/\/\S+)$/im);
  return safeLink(link?.[1]);
}

function excerpt(body) {
  const content = body.replace(ABSTRACT, '').trim();
  const stop = content.search(END);
  const text = oneLine(stop > 0 ? content.slice(0, stop) : content);
  if (text.length <= MAX_ABSTRACT) return text;
  const clipped = text.slice(0, MAX_ABSTRACT);
  const last = Math.max(clipped.lastIndexOf('. '), clipped.lastIndexOf('。'), clipped.lastIndexOf('\n'));
  return (last > MAX_ABSTRACT * 0.7 ? clipped.slice(0, last + 1) : clipped).trim();
}

/** Parse pasted text, page metadata, or PDF/DOCX text. All fields remain user-editable. */
export function parsePaper(text, hints = {}) {
  const source = clean(text);
  let knownTitle = oneLine(clean(hints.title));
  if (/^(?:untitled|title|about:blank|(?:https?|file):\/\/.*|microsoft word\b.*|.*\.(?:docx?|pdf|txt))$/i.test(knownTitle)
      || knownTitle === hints.filename) knownTitle = '';
  const front = source.slice(0, 30_000);
  const match = front.match(ABSTRACT) || front.match(/(?:\babstract|摘要) *[:：—–] */i);
  const before = match ? source.slice(0, match.index) : source;
  const header = splitHeader(before, Boolean(match), knownTitle);
  const content = clean(hints.abstract) ||
    (match ? source.slice(match.index + match[0].length) : header.body);
  const linkArea = source.slice(0, 8000).split(/^(?:(?:[1I][.)、]? *)?introduction|references|bibliography|参考文献|引言) *$/im)[0];
  return {
    title: (knownTitle || header.title).slice(0, 500),
    authors: (oneLine(clean(hints.authors)) || header.authors).slice(0, 1000),
    abstract: excerpt(content),
    link: paperLink(linkArea, clean(hints.link))
  };
}

// DOCX is a ZIP container. Read only its two text parts. Never load images,
// macros, external relationships or embedded files.
const MIB = 1024 * 1024;
const DOCX_ERROR = 'This DOCX could not be read. Try saving a new .docx file or paste the abstract.';

function docxParts(buffer) {
  if (buffer.byteLength > 32 * MIB) throw new Error('Please choose a DOCX file under 32 MB.');
  const data = new DataView(buffer);
  const u16 = pos => data.getUint16(pos, true);
  const u32 = pos => data.getUint32(pos, true);
  const bytes = (pos, length) => new Uint8Array(buffer, pos, length);
  const decoder = new TextDecoder();
  const parts = {};
  const end = data.byteLength - 22;
  let eocd = end;
  const min = Math.max(0, end - 65535);
  while (eocd >= min && (u32(eocd) !== 0x06054b50 || eocd + u16(eocd + 20) !== end)) eocd--;
  if (eocd < min || u32(eocd + 4) !== 0 || u16(eocd + 10) > 10_000) throw new Error(DOCX_ERROR);
  let pos = u32(eocd + 16);
  for (let n = 0; n < u16(eocd + 10); n++) {
    if (pos + 46 > eocd || u32(pos) !== 0x02014b50) throw new Error(DOCX_ERROR);
    const nameLength = u16(pos + 28);
    const name = decoder.decode(bytes(pos + 46, nameLength));
    if (name === 'word/document.xml' || name === 'docProps/core.xml') {
      const local = u32(pos + 42);
      const method = u16(pos + 10);
      const size = u32(pos + 24);
      const compressed = u32(pos + 20);
      if ((u16(pos + 8) & 1) || ![0, 8].includes(method) || u32(local) !== 0x04034b50 ||
          u16(local + 8) !== method || size > (name === 'word/document.xml' ? 16 * MIB : MIB)) {
        throw new Error(DOCX_ERROR);
      }
      const start = local + 30 + u16(local + 26) + u16(local + 28);
      if (start + compressed > u32(eocd + 16)) throw new Error(DOCX_ERROR);
      parts[name] = { bytes: bytes(start, compressed), method, size };
    }
    pos += 46 + nameLength + u16(pos + 30) + u16(pos + 32);
  }
  return parts;
}

async function readXml({ bytes, method, size }) {
  if (method === 8) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader();
    const output = new Uint8Array(size);
    let offset = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > size) {
        await reader.cancel();
        throw new Error(DOCX_ERROR);
      }
      output.set(value, offset);
      offset += value.length;
    }
    if (offset !== size) throw new Error(DOCX_ERROR);
    bytes = output;
  }
  if (bytes.length !== size) throw new Error(DOCX_ERROR);
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  const xml = new TextDecoder(encoding).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error(DOCX_ERROR);
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error(DOCX_ERROR);
  return doc;
}

export async function extractDocx(arrayBuffer) {
  try {
    const parts = docxParts(arrayBuffer);
    if (!parts['word/document.xml']) throw new Error(DOCX_ERROR);
    const doc = await readXml(parts['word/document.xml']);
    const ns = doc.documentElement.namespaceURI;
    const lines = [];
    let length = 0, line = '';
    // Walk in document order. Text boxes can contain nested paragraphs.
    for (const node of doc.getElementsByTagNameNS(ns, '*')) {
      if (node.localName === 'p') {
        if (line.trim()) lines.push(line.trim());
        length += line.length + 2;
        line = '';
      } else if (node.localName === 't') line += node.textContent;
      else if (['tab', 'br', 'cr'].includes(node.localName)) line += ' ';
      else if (node.localName === 'noBreakHyphen') line += '-';
      if (length + line.length >= MAX_SOURCE) break;
    }
    if (line.trim()) lines.push(line.trim());
    let title = '';
    if (parts['docProps/core.xml']) {
      try {
        const core = await readXml(parts['docProps/core.xml']);
        title = core.getElementsByTagNameNS('*', 'title')[0]?.textContent?.trim() || '';
      } catch { /* Title metadata is optional. */ }
    }
    if (!lines.length) throw new Error('This DOCX has no readable text. Please paste the abstract.');
    return { text: lines.join('\n\n').slice(0, MAX_SOURCE), title };
  } catch (error) {
    if (error.message?.includes('DOCX')) throw error;
    throw new Error(DOCX_ERROR);
  }
}
