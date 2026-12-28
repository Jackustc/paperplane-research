// The only outgoing navigation targets. Never request a publishing token or
// call a social API. Third-party sites control their own composer behavior.
export const platforms = {
  linkedin: {
    name: 'LinkedIn', limit: 3000, url: 'https://www.linkedin.com/feed/?shareActive=true',
    prefill: true, tip: 'Opens an editable draft via URL. If blank, choose “Start a post” and paste the copy.'
  },
  x: {
    name: 'X', limit: 280, url: 'https://x.com/intent/tweet',
    prefill: true, tip: 'Opens your text in the X composer via URL. Review it there before posting.'
  },
  instagram: {
    name: 'Instagram', limit: 2200, url: 'https://www.instagram.com/',
    tip: 'Choose Create, add a photo or video, then paste and edit your caption.'
  },
  facebook: {
    name: 'Facebook', limit: 63206, url: 'https://www.facebook.com/',
    tip: 'Choose “What’s on your mind?” on Facebook, then paste and edit your post.'
  },
  rednote: {
    name: 'RedNote', limit: 1000, url: 'https://creator.xiaohongshu.com/publish/publish',
    tip: 'In Xiaohongshu Creator Center, add media and paste your draft. Move the headline to the title field.'
  }
};

export function webAddress(raw, paper = false) {
  let value = String(raw ?? '').trim();
  if (!value || /[\s\\]/.test(value)) return '';
  if (paper && /^(?:doi:)?10\.\d{4,9}\/\S+$/i.test(value)) {
    value = 'https://doi.org/' + value.replace(/^doi:/i, '');
  }
  if (!/^[a-z][a-z+\d.-]*:/i.test(value)) value = 'https://' + value;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && !(paper && url.protocol === 'http:')) return '';
    if (url.username || url.password || !url.hostname.includes('.')) return '';
    return url.href;
  } catch { return ''; }
}

export function destinationFor(id, draft, customUrl = '', link = '') {
  if (id === 'custom') return webAddress(customUrl);
  if (!Object.hasOwn(platforms, id)) return '';
  // Attach the paper only if that link is still part of the reviewed text.
  if (id === 'facebook' && link && webAddress(link, true) && draft.split(/\s+/).includes(link)) {
    const share = new URL('/sharer/sharer.php', platforms.facebook.url);
    share.searchParams.set('u', link);
    return share.href;
  }
  const platform = platforms[id];
  const url = new URL(platform.url);
  if (platform.prefill) url.searchParams.set('text', draft);
  // Large encoded drafts can be dropped by the site. Keep the clipboard path.
  return url.href.length < 7500 ? url.href : platform.url;
}

export function textLength(id, text) {
  if (id !== 'x') return Array.from(text).length;
  // An estimate for X. Count links as shortened and reserve two units for
  // characters outside the single-weight ranges, including most CJK text.
  let total = 0;
  for (const c of text.normalize('NFC').replace(/https?:\/\/[^\s]+/giu, 'x'.repeat(23))) {
    const p = c.codePointAt(0);
    total += p <= 0x10ff || p >= 0x2000 && p <= 0x200d ||
      p >= 0x2010 && p <= 0x201f || p >= 0x2032 && p <= 0x2037 ? 1 : 2;
  }
  return total;
}
