const MAX_BYTES = 2 * 1024 * 1024;
const CROSSREF = 'https://api.crossref.org/works';
const clean = text => String(text || '').replace(/[\u200b\u00ad]/g, '').replace(/\s+/gu, ' ').trim();
function doiValue(value) {
  const id = clean(value).replace(/^(?:https?:\/\/(?:dx\.)?doi.org\/|doi:\s*)/i, '');
  return /^10\.\d{4,9}\/[a-z\d._;()/:+-]{1,300}$/i.test(id) && !/(?:^|\/)\.{1,2}(?:\/|$)/.test(id)
    ? id.toLowerCase() : '';
}

function inertHTML(html) {
  const template = document.implementation.createHTMLDocument('').createElement('template');
  template.innerHTML = html;
  const content = template.content;
  content.querySelectorAll('script,style,noscript,iframe,object,template,svg').forEach(node => node.remove());
  return content;
}

function plainText(value) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, ' ')
    .replace(/<\/?(?:jats:)?(?:p|sec|br|title|abstract|div|li)\b[^>]*>/gi, ' ')
    .replace(/<\/?[\w:-]+(?:\s[^<>]*)?\s*\/?>/g, '');
  if (!text.includes('&')) return clean(text);
  if (typeof document !== 'undefined') return clean(inertHTML(text.replace(/</g, '&lt;')).textContent);
  // Non-browser verification of common XML entities.
  const entities = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};
  return clean(text.replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, name) => entities[name]));
}

function abstractText(raw) {
  const text = plainText(raw).replace(/^(?:abstract\b|摘要)\s*[:：.\-–—]?\s*/i, '')
    .replace(/\s+(?:keywords?|key words|关键词)\s*[:：].*$/i, '').trim();
  const minimum = /\p{Script=Han}/u.test(text) ? 30 : 80;
  if (text.length < minimum || text.length > 12000 || /(?:…|\.{3})\s*$/u.test(text)
      || /(?:abstract (?:is )?(?:unavailable|not available)|no abstract available|sign in to view|enable javascript|verify you are human)/i.test(text)) return '';
  return text;
}

function byline(names) {
  if (names.length > 4) return names[0] + ' et al.';
  if (names.length < 2) return names[0] || '';
  return names.slice(0, -1).join(', ') + (names.length > 2 ? ', and ' : ' and ') + names.at(-1);
}

async function readBounded(response) {
  if (!response.ok || response.redirected || Number(response.headers.get('content-length')) > MAX_BYTES) return '';
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let result = '', size = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) return result + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return '';
    }
    result += decoder.decode(value, {stream: true});
  }
}

async function request(url, fetcher, signal, milliseconds) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timeout = setTimeout(abort, milliseconds);
  signal?.addEventListener('abort', abort, {once:true});
  try {
    const response = await fetcher(url, {
      signal: controller.signal, credentials:'omit', redirect:'error',
      referrerPolicy:'no-referrer', cache:'no-store'
    });
    const body = await readBounded(response);
    return controller.signal.aborted ? '' : body;
  } catch {
    return '';
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}


export {CROSSREF, clean, doiValue, request, plainText, byline, abstractText};
