import { extractPDF } from './pdf.js';
import { extractDocx, parsePaper } from './intake.js';
import { generateDraft } from './drafts.js';
import { platforms, destinationFor, webAddress, textLength } from './platforms.js';
import { drawImageCard } from './post-image.js';
import { CROSSREF, clean, doiValue, request, plainText, byline, abstractText } from './doi.js';
const draftSource = value => value;

const $ = id => document.getElementById(id);
const choice = name => document.querySelector('input[name="' + name + '"]:checked').value;
const choose = (name, value) => {
  for (const radio of document.getElementsByName(name)) radio.checked = radio.value === value;
};
const on = (id, handler) => $(id).addEventListener('click', handler);
const showError = (id, message = '') => {
  $(id).textContent = message;
  $(id).hidden = !message;
};
let timer;
function toast(text) {
  clearTimeout(timer);
  $('toast').textContent = text;
  $('toast').hidden = false;
  timer = setTimeout(() => { $('toast').hidden = true; }, 3100);
}

const example = {
  title: 'Give Your Ideas Some Legs: The Positive Effect of Walking on Creative Thinking',
  authors: 'Marily Oppezzo and Daniel L. Schwartz',
  abstract: 'Does a walk help people come up with new ideas? In four experiments, we tested creative thinking during and after a walk. Walking improved creative idea generation both during the walk and shortly afterward. In one experiment, 81% of participants came up with more creative uses for everyday objects while walking than while sitting.',
  link: 'https://doi.org/10.1037/a0036577'
};

let paper = null;
let sourceName = '';
let busy = false;
let lookup = null;
let generateOnApply = false;
// Keep hand edits separate by source, ownership and platform.
// Only explicit saves ever go to persistent storage.
const versions = new Map();
let group;
let current;
function options() {
  const id = choice('platform');
  const custom = id === 'custom';
  return {
    id, platform: custom ? $('platformName').value.trim() : id,
    name: custom ? $('platformName').value.trim() || 'Other' : platforms[id].name,
    limit: custom ? Number($('limit').value || 1500) : platforms[id].limit,
    instructions: custom ? $('instructions').value.trim() : '',
    url: custom ? $('destination').value.trim() : '',
    ownership: choice('owner')
  };
}
function versionKey(opts) {
  return JSON.stringify([opts.id, opts.platform, opts.limit, opts.instructions, opts.ownership]);
}
function customValid(report) {
  const {id, platform} = options();
  if (id !== 'custom') return true;
  const issue = !platform ? 'Enter a platform name to tailor the draft.' :
    !$('limit').validity.valid ? 'Use a character limit between 40 and 100,000.' : '';
  if (report && issue) {
    showError('customError', issue);
    $(platform ? 'limit' : 'platformName').focus();
  }
  return !issue;
}

function renderSettings(auto = false) {
  const opts = options();
  const custom = opts.id === 'custom';
  $('custom').hidden = !custom;
  $('platformBadge').hidden = custom;
  $('platformBadge').style.display = custom ? 'none' : '';
  if (!custom) $('platformBadge').querySelector('use').setAttribute('href', 'platforms.svg#' + opts.id);
  $('platformLabel').textContent = opts.id === 'rednote' ? 'Xiaohongshu (RedNote)' : opts.name;
  showError('customError');
  group = versions.get(versionKey(opts));
  if (auto && !lookup && paper && versions.size && !group && customValid(false)) {
    generate(false);
  } else renderDraft();
}
function renderDraft() {
  current = group?.items[group.index];
  $('blank').hidden = Boolean(current || lookup);
  $('finding').hidden = !lookup;
  $('ready').hidden = !current || Boolean(lookup);
  $('generate').querySelector('span').textContent = current ? 'Try another draft' : 'Generate draft';
  $('generate').querySelector('use').setAttribute('href', 'ui.svg#' + (current ? 'rotate' : 'sparkles'));
  $('editor').value = current?.text || '';
  if (!current) return;
  $('position').textContent = 'Draft ' + (group.index + 1) + ' of ' + group.items.length;
  $('prev').disabled = group.index === 0;
  $('next').disabled = group.index === group.items.length - 1;
  $('editor').scrollTop = 0;
  renderActions();
}
function renderActions() {
  if (!current) return;
  const { id, name, limit, url } = options();
  const text = current.text;
  const count = textLength(id, text);
  const over = count > limit;
  const empty = !text.trim();
  const valid = destinationFor(id, text, url, paper.link);
  $('count').textContent = (id === 'x' ? '≈ ' : '') + count.toLocaleString() + ' / ' + limit.toLocaleString();
  $('count').classList.toggle('over', over);
  $('save').disabled = empty || Boolean(current.saved);
  $('save').querySelector('span').textContent = current.saved ? 'Saved' : current.savedId ? 'Save changes' : 'Save draft';
  $('save').querySelector('use').setAttribute('href', 'ui.svg#' + (current.saved ? 'check' : 'bookmark'));
  $('copy').disabled = empty;
  $('handoff').disabled = empty || over || !valid;
  $('handoff').querySelector('span').textContent = 'Copy & open ' + name;
  $('handoff').title = valid ? 'Copy the reviewed text and open ' + new URL(valid).hostname : '';
  $('image').hidden = !['instagram', 'rednote'].includes(id);
  $('image').disabled = empty;
  $('openOnly').hidden = true;
  $('tip').textContent = id === 'custom' ? (valid ?
    'Paste and edit your draft at ' + new URL(valid).hostname + ' before publishing.' :
    'Enter the platform’s HTTPS composer URL to enable direct handoff. You can still copy the draft.') :
    id === 'facebook' && valid !== platforms.facebook.url ?
      'Facebook opens with your paper link attached. Paste and edit your draft in the share dialog.' :
    platforms[id].prefill && valid === platforms[id].url ?
      'The draft is too long for a prefilled URL. Paste the copied text in the composer.' :
      platforms[id].tip;
  showError('draftError', over ? 'Trim the draft to fit the selected character limit before opening the platform.' : '');
}
function generate(scroll = true) {
  if (busy || lookup || !customValid(true)) return;
  if (!paper) return openPaper(true);
  const opts = options();
  const key = versionKey(opts);
  group = versions.get(key) || {index: 0, items: []};
  // Prefer a new version, then cycle to a previous one without overwriting edits.
  let found = -1;
  for (let attempt = 0; attempt < 3; attempt++) {
    const variant = ((group.items[group.index]?.variant ?? -1) + 1 + attempt) % 3;
    const input = { ...draftSource(paper), ...opts, variant };
    let text = generateDraft(input);
    if (opts.id === 'x' && textLength('x', text) > opts.limit) {
      text = generateDraft({ ...input, limit: 140 });
    }
    const match = group.items.findIndex(item => item.original === text || item.text === text);
    if (match < 0) {
      group.items.push({original: text, text, variant});
      if (text.trim() && (sourceName !== 'Example paper' || paper.abstract !== example.abstract)) {
        updatePostCount('POST');
      }
      found = group.items.length - 1;
      break;
    }
    if (found < 0 && match !== group.index) found = match;
  }
  if (found < 0) toast('Only one distinct draft fits this source. Try adding more detail.');
  else group.index = found;
  versions.set(key, group);
  renderDraft();
  if (scroll && matchMedia('(max-width:950px)').matches) {
    document.querySelector('.preview').scrollIntoView({block:'start'});
  }
}
on('generate', () => generate());
on('prev', () => { group.index--; renderDraft(); });
on('next', () => { group.index++; renderDraft(); });
$('editor').addEventListener('input', () => {
  current.text = $('editor').value;
  current.edited = true;
  current.saved = false;
  renderActions();
});
for (const radio of document.querySelectorAll('input[type=radio]')) {
  radio.addEventListener('change', () => {
    renderSettings(true);
    if (radio.value === 'custom') $('platformName').focus();
  });
}
for (const input of $('custom').querySelectorAll('input')) {
  input.addEventListener('input', () => {
    if (input.id === 'destination') {
      if (current?.saved) current.saved = false;
      renderActions();
    } else renderSettings();
  });
}

// Paper intake
function renderSource() {
  const cited = paper?.scholarExcerpt;
  const matched = paper?.abstractSource;
  $('sourceStatus').hidden = !cited && !matched;
  $('sourceStatus').dataset.state = lookup ? 'loading' : matched ? 'matched' : 'partial';
  $('lookup').hidden = !cited || !paper?.lookupAllowed;
  $('lookup').textContent = lookup ? 'Skip' : 'Retry lookup';
  const url = webAddress(paper?.abstractUrl, true);
  $('sourceLink').hidden = !matched || !url;
  $('sourceLink').textContent = matched || '';
  if (url) $('sourceLink').href = url;
  else $('sourceLink').removeAttribute('href');
  $('generate').disabled = Boolean(lookup || busy);
  $('editPaper').disabled = Boolean(lookup);
  if (lookup) $('scholarInfo').textContent = 'Checking public records for an abstract…';
  else if (matched) $('scholarInfo').textContent = 'Abstract from' + (url ? '' : ' ' + matched);
  else if (cited) {
    $('scholarInfo').textContent = draftSource(paper).abstract
      ? 'Full abstract unavailable. This draft uses complete sentences from the Scholar excerpt.'
      : 'No abstract found. This draft uses the citation only. Add an abstract to include findings.';
  }
}

function canReplace() {
  const edited = Array.from(versions.values()).some(g => g.items.some(item => item.edited && !item.saved));
  return !edited || confirm('Discard unsaved edits to drafts for the current paper?');
}
function usePaper(values, name) {
  lookup?.abort();
  lookup = null;
  paper = values;
  sourceName = name || '';
  versions.clear();
  $('sources').hidden = !!paper;
  $('loaded').hidden = !paper;
  $('example').hidden = !!paper;
  $('name').textContent = paper?.title || name || '';
  $('name').title = $('name').textContent;
  $('meta').textContent = paper ? [name === 'Example paper' ? name : '', paper.authors || name,
    !paper.authors && (paper.link ? 'Link included' : 'No link')].filter((s,i,a) => s && a.indexOf(s) === i).join(' · ') : '';
  $('meta').title = $('meta').textContent;
  document.title = paper?.title ? paper.title + ' · Paperplane' : 'Paperplane · Research Post Studio';
  const publicLink = webAddress(paper?.link, true);
  $('openPaper').hidden = !publicLink;
  if (publicLink) $('openPaper').href = publicLink;
  else $('openPaper').removeAttribute('href');
  renderSource();
  showError('sourceError');
  renderSettings();
}
on('example', () => {
  choose('owner', 'other');
  usePaper({...example}, 'Example paper');
  generate();
});
on('remove', () => {
  if (!canReplace()) return;
  choose('owner', 'other');
  usePaper(null);
});
function openPaper(auto = false) {
  generateOnApply = auto;
  $('paperHeading').textContent = paper ? 'Review paper details' : 'Paste paper text';
  $('apply').textContent = paper ? 'Apply changes' : auto ? 'Generate draft' : 'Use paper';
  $('abstract').required = sourceName !== 'Google Scholar';
  $('optionalText').hidden = $('abstract').required;
  for (const key of ['title', 'authors', 'abstract', 'link']) $(key).value = paper?.[key] || '';
  showError('paperError');
  $('paperDialog').showModal();
  $('abstract').focus();
}
on('paste', () => openPaper());
on('editPaper', () => openPaper());
$('paperForm').addEventListener('submit', event => {
  event.preventDefault();
  const raw = $('abstract').value.trim();
  const link = $('link').value.trim().replace(/^doi:\s*/i, '');
  const citationOnly = !raw && sourceName === 'Google Scholar' && $('title').value.trim();
  if (!citationOnly && !/\p{L}/u.test(raw.replace(/https?:\/\/\S+/gi, ''))) {
    return showError('paperError', 'Include an abstract or a few sentences about the findings.');
  }
  if (link && !webAddress(link, true)) return showError('paperError', 'Use a complete paper URL or DOI.');
  const entered = { title: $('title').value.trim(), authors: $('authors').value.trim(),
    link: webAddress(link, true), abstract: raw };
  const values = paper ? entered : parsePaper(raw, entered.title || entered.authors || link ?
    {title: entered.title, authors: entered.authors, link: entered.link} : {});
  if (!values.abstract && !citationOnly) return showError('paperError', 'Add paper text below the title, or paste just the abstract.');
  if (paper?.abstractSource && raw === paper.abstract) {
    values.abstractSource = paper.abstractSource;
    values.abstractUrl = paper.abstractUrl;
  }
  if (citationOnly || (paper?.scholarExcerpt && raw === paper.abstract)) {
    values.scholarExcerpt = true;
    // Manual edits are private. Never turn an edited title or URL into a search.
    if (entered.title === paper.title && entered.link === paper.link && entered.authors === paper.authors) {
      values.lookupAllowed = paper.lookupAllowed;
      values.doi = paper.doi;
    }
  }
  if (paper && ['title','authors','link','abstract'].every(k => paper[k] === values[k])) {
    $('paperDialog').close();
    return;
  }
  if (!canReplace()) return;
  $('paperDialog').close();
  usePaper(values, sourceName || 'Pasted text');
  if (generateOnApply || sourceName === 'Google Scholar') generate(false);
});
async function importFrom(getData) {
  if (busy) return;
  busy = true;
  showError('sourceError');
  const buttons = ['drop','paste','importTab','example','generate'];
  buttons.forEach(id => { $(id).disabled = true; });
  $('drop').setAttribute('aria-busy','true');
  try {
    const {text, filename, ...hints} = await getData();
    const result = parsePaper(text, { ...hints, filename });
    if (!result.abstract || !/\p{L}/u.test(result.abstract)) {
      throw new Error('No readable paper text found. Please paste the abstract.');
    }
    usePaper(result, filename);
  } catch (error) {
    showError('sourceError', error.message || 'Unable to read the paper. Please paste its abstract.');
  } finally {
    busy = false;
    buttons.forEach(id => { $(id).disabled = false; });
    $('drop').removeAttribute('aria-busy');
  }
}
function readFile(file) {
  if (!file) return;
  importFrom(async () => {
    if (file.size > 32 * 1024 * 1024) throw new Error('Choose a file up to 32 MB or paste its abstract.');
    const type = file.name.split('.').pop().toLowerCase();
    let result;
    if (type === 'pdf') result = await extractPDF(await file.arrayBuffer());
    else if (type === 'docx') result = await extractDocx(await file.arrayBuffer());
    else if (['txt','md'].includes(type)) result = {text: await file.slice(0, 900000).text()};
    else throw new Error('Choose a PDF, DOCX, TXT or Markdown file.');
    return { ...result, filename: file.name };
  });
}
on('drop', () => $('file').click());
$('file').addEventListener('change', () => { readFile($('file').files[0]); $('file').value = ''; });
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => e.preventDefault());
$('drop').addEventListener('dragover', () => $('drop').classList.add('over'));
$('drop').addEventListener('dragleave', () => $('drop').classList.remove('over'));
$('drop').addEventListener('drop', e => {
  $('drop').classList.remove('over');
  readFile(e.dataTransfer.files[0]);
});
// Use only the public identifier submitted in this dialog. Never send paper text.
let pendingDoi;
const doiDialog = $('doiDialog');
on('importTab', () => {
  $('doiInput').value = '';
  showError('doiError');
  doiDialog.showModal();
  $('doiInput').focus();
});
function setLoading(loading) {
  $('doiInput').disabled = loading;
  $('searchDoi').disabled = loading;
  $('searchDoi').textContent = loading ? 'Looking up paper…' : 'Find paper';
}
doiDialog.addEventListener('close', () => {
  pendingDoi?.abort();
  pendingDoi = null;
  setLoading(false);
});
$('doiForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (pendingDoi) return;
  showError('doiError');
  const doi = doiValue($('doiInput').value);
  if (!doi) return showError('doiError', 'Enter a DOI such as 10.2139/ssrn.6456498 or its doi.org link.');
  const controller = new AbortController();
  pendingDoi = controller;
  setLoading(true);
  try {
    const result = await request(CROSSREF + '/' + encodeURI(doi), fetch, controller.signal, 10000);
    if (pendingDoi !== controller || !doiDialog.open) return;
    const {message} = JSON.parse(result);
    const title = plainText(message?.title?.[0]);
    if (!title || doiValue(message.DOI) !== doi) throw Error('No matching work');
    const link = 'https://doi.org/' + doi;
    const names = (message.author || []).map(a => clean(a.name || [a.given,a.family].filter(Boolean).join(' '))).filter(Boolean);
    const authors = byline(names);
    const abstract = abstractText(message.abstract);
    doiDialog.close();
    if (!abstract) {
      openPaper(true);
      $('title').value = title;
      $('authors').value = authors;
      $('link').value = link;
      showError('paperError', 'Crossref found this paper without an abstract. Paste the abstract to finish your draft.');
      return;
    }
    usePaper({title, authors, link, abstract, abstractSource:'Crossref', abstractUrl:link}, 'Crossref');
    if (customValid(false)) generate();
  } catch {
    if (pendingDoi === controller && doiDialog.open) {
      showError('doiError', 'Could not retrieve this DOI. Check the identifier, try again or paste the abstract instead.');
    }
  } finally {
    if (pendingDoi === controller) {
      pendingDoi = null;
      setLoading(false);
    }
  }
});

// No extension-wide clipboard or browsing permissions are needed.
async function copyDraft() {
  try {
    await navigator.clipboard.writeText(current.text);
    return true;
  } catch {
    $('editor').focus();
    $('editor').select();
    showError('draftError', 'Clipboard unavailable. Copy the selected text with Ctrl+C or ⌘C.');
    return false;
  }
}
on('copy', async () => {
  if (await copyDraft()) {
    renderActions();
    toast('Draft copied');
  }
});
async function openPlatform(copy) {
  const {id, url} = options();
  const target = destinationFor(id, current.text, url, paper.link);
  if (!target || $('handoff').disabled) return;
  if (copy && !await copyDraft()) {
    $('openOnly').hidden = false;
    return;
  }
  try {
    window.open(target, '_blank', 'noopener,noreferrer');
    toast((copy ? 'Draft copied. ' : '') + 'Review and publish on the platform.');
  } catch {
    showError('draftError', 'The site could not open. Paste the draft into the platform manually.');
  }
}
on('handoff', () => openPlatform(true));
on('openOnly', () => openPlatform(false));
function showGraphic() {
  drawImageCard($('tile'), $('tileText').value);
  $('download').disabled = !$('tileText').value.trim();
}
on('image', () => {
  const headline = generateDraft({...draftSource(paper), ...options(), format: 'headline'});
  const lead = current.text.trim().split('\n')[0].replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '');
  $('tileText').value = lead.length >= 18 && lead.length < 221 ? lead : headline;
  showGraphic();
  $('imageDialog').showModal();
});
$('tileText').addEventListener('input', showGraphic);
on('download', () => {
  const a = document.createElement('a');
  a.href = $('tile').toDataURL('image/png');
  a.download = 'research-brief.png';
  a.click();
});

// Store records individually so two open workspaces can save independently.
const prefix = 'paperplane:research-web:v1:';
function savedItems() {
  const items = [];
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      try {
        const item = JSON.parse(localStorage.getItem(key));
        if (item.id === key && typeof item.text === 'string') items.push(item);
      } catch { /* Ignore incomplete entries without affecting other drafts. */ }
    }
  } catch { /* Storage can be disabled by the browser. */ }
  return items.sort((a,b) => b.time - a.time);
}
function countSaved(items = savedItems()) {
  $('savedCount').textContent = items.length;
  $('savedCount').hidden = items.length === 0;
}
on('save', () => $('saveDialog').showModal());
on('confirmSave', () => {
  $('saveDialog').close();
  const id = current.savedId || prefix + crypto.randomUUID();
  const item = {id, time: Date.now(), text: current.text, original: current.original,
    variant: current.variant, paper, sourceName, opts: options()};
  try {
    localStorage.setItem(id, JSON.stringify(item));
    current.saved = true;
    current.savedId = id;
    countSaved();
    renderActions();
    toast('Draft and paper details saved on this device');
  } catch {
    showError('draftError', 'Could not save locally. Check browser storage or copy the draft instead.');
  }
});
function loadSaved(item) {
  if (!canReplace()) return;
  const {opts} = item;
  choose('owner', opts.ownership);
  choose('platform', opts.id);
  if (opts.id === 'custom') {
    $('platformName').value = opts.platform;
    $('destination').value = opts.url;
    $('limit').value = opts.limit;
    $('instructions').value = opts.instructions;
  }
  usePaper(item.paper, item.sourceName);
  versions.set(versionKey(options()), {
    index: 0, items: [{text: item.text, original: item.original, variant: item.variant, saved: true, savedId: item.id}]
  });
  renderSettings();
  $('savedDialog').close();
}
function renderLibrary() {
  const items = savedItems();
  countSaved(items);
  const list = $('drafts');
  list.replaceChildren();
  if (!items.length) list.textContent = 'No saved drafts yet. Generate a post and choose Save draft to keep it here.';
  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'row spread';
    const open = document.createElement('button');
    open.className = 'open';
    open.textContent = item.text;
    const info = document.createElement('small');
    info.textContent = [item.opts.name,
      item.opts.ownership === 'own' ? 'My paper' : 'Someone else’s', new Date(item.time).toLocaleDateString()].join(' · ');
    open.append(info);
    open.addEventListener('click', () => loadSaved(item));
    const del = $('remove').cloneNode(true);
    del.removeAttribute('id');
    del.setAttribute('aria-label','Delete saved draft');
    del.querySelector('use').setAttribute('href','ui.svg#trash');
    del.addEventListener('click', () => {
      if (!confirm('Delete this saved draft and its saved paper details?')) return;
      localStorage.removeItem(item.id);
      for (const g of versions.values()) {
        for (const version of g.items) {
          if (version.savedId === item.id) {
            version.saved = false;
            delete version.savedId;
          }
        }
      }
      renderLibrary();
      renderActions();
    });
    row.append(open, del);
    list.append(row);
  }
}
on('library', () => { renderLibrary(); $('savedDialog').showModal(); });
on('help', () => $('helpDialog').showModal());
for (const btn of document.querySelectorAll('[data-close]')) {
  btn.addEventListener('click', () => btn.closest('dialog').close());
}
window.addEventListener('storage', () => {
  if ($('savedDialog').open) renderLibrary(); else countSaved();
});
countSaved();
renderSettings();


// Only the published studio contributes to the public count. Previews stay local.
const postTotal = $('postTotal');
const localPreview = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const publicStudio = location.origin === 'https://jackustc.github.io' &&
  location.pathname.startsWith('/paperplane-research/');
const counterUrl = localPreview ? '/api/generated-posts' : publicStudio && postTotal?.dataset.url;
let lastCount = -1;

async function updatePostCount(method = 'GET') {
  if (!postTotal || !counterUrl) return;
  try {
    const response = await fetch(counterUrl, {
      method, credentials: 'omit', cache: 'no-store',
      // Tick.rs redirects an increment to a read of the updated total.
      redirect: method === 'POST' && counterUrl.startsWith('https://tick.rs/c/') ? 'follow' : 'error',
      referrerPolicy: localPreview ? 'origin' : 'no-referrer',
      keepalive: method === 'POST', signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return;
    const result = await response.json();
    const count = typeof result === 'number' ? result : result.count;
    const total = Number(postTotal.dataset.start) + count;
    // A slower read must never overwrite the result of a newer generation.
    if (!Number.isSafeInteger(count) || count < 0 || count <= lastCount || !Number.isSafeInteger(total)) return;
    lastCount = count;
    $('postCount').textContent = total.toLocaleString('en-US') + (total === 1 ? ' post generated' : ' posts generated');
    postTotal.hidden = false;
  } catch {
    // Drafting works offline. Do not retry a write that may already have succeeded.
  }
}

updatePostCount();
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) updatePostCount();
});
