import { platforms } from './platforms.js';
import { population, resultSpecificity, refineEvidence } from './editorial.js';

// Offline, extractive writing. Keep complete source sentences (including
// uncertainty, negation and numbers) instead of synthesizing new findings.
const count = s => Array.from(s).length;
const clean = s => String(s ?? '').replace(/\s+/gu, ' ').trim();
const upper = s => s.replace(/^\p{Ll}/u, c => c.toUpperCase());
const lower = s => s.replace(/^(A|An|The|In|This|These|That|Participants|People|Students|Children|Adults|More|Less|No|Higher|Lower|Both|Among|Across|Compared|[A-Z][a-z]+ing|There|For|Women|Men|How|Why|What|When|After|Before|As|At|While|During|On|Only|Nearly|Most|Some|Fewer|Remote|Hybrid|Over|Under|Each|Every|Those|Patients|Workers|Teams|Employees|Results|Learning)\b/u, c => c.toLowerCase());
const noPeriod = s => s.replace(/[。.]+$/u, '');
const firstPerson = /\b(?:i|me|mine|myself|my|we|us|our|ours|ourselves)\b|(?<!自)我/iu;
const hasVoice = s => firstPerson.test(s.replace(/\bUS\b/g, '').replace(/\b(?:Phase|Type|Class|Part|Stage|Model) I\b/gi, ''));

// Authors often use the first person throughout the abstract. Change even
// embedded pronouns, e.g. "We found that our estimates ..." in reader mode.
function perspective(text, own, single) {
  if (own) text = text.replace(/^The authors (?!of\b|who\b)/i, single ? 'I ' : 'We ');
  if (own && !single) return text;
  const subject = own ? 'I' : 'the authors';
  const possessive = own ? 'my' : 'the authors’';
  let introduced = false;
  const rewrite = (match, offset) => {
    const word = match.toLowerCase().replace('’', "'");
    let replacement;
    if (word === '我' || word === '我们' || word === '本人') return own ? '我' : '作者';
    if (match === 'US' || (match === 'I' && /\b(?:phase|type|class|part|stage|model) $/i.test(text.slice(0, offset)))) return match;
    if (/^(?:we|i)\b/.test(word)) {
      const who = introduced && !own ? 'they' : subject;
      const aux = word.split(/[' ]/)[1];
      const suffix = { m: 'am', re: 'are', ll: 'will', d: /^(?:\w+ed|found|seen|been|done)\b/.test(text.slice(offset + match.length + 1)) ? 'had' : 'would', ve: 'have' }[aux] ?? aux;
      replacement = who + (suffix ? ' ' + suffix : '');
      if (single && own) replacement = replacement.replace(/ are$/, ' am').replace(/ were$/, ' was');
      if (!own) replacement = replacement.replace(/ am$/, ' are').replace(/ was$/, ' were');
      introduced = true;
    } else if (/^(our|my)$/.test(word)) {
      replacement = introduced && !own ? 'their' : possessive;
      introduced = true;
    } else if (/^(me|us)$/.test(word)) replacement = own ? 'me' : 'the authors';
    else if (/^(mine|ours)$/.test(word)) replacement = own ? 'mine' : 'theirs';
    else replacement = own ? 'myself' : 'themselves';
    return offset === 0 ? upper(replacement) : replacement;
  };
  return text.replace(/\b(?:we|i)(?:['’](?:m|re|ll|d|ve)| (?:am|are|was|were))?\b|\b(?:our|my|me|us|ours|mine|ourselves|myself)\b|(?<!自)我(?:们)?|本人/giu, rewrite)
    .replace(/^The authors’ (results|findings|study|paper|research)\b/, 'The $1')
    .replace(/^作者的(研究|结果|发现)/, '该$1');
}

const resultWords = /\b(?:found|finds?|show(?:ed|s|n)?|reveals?|revealed|observed|associated|linked|predict(?:ed|s)?|report(?:s|ed)?|improved?|declined?|increased?|decreased?|differed|outperformed|reduced?|correlated|higher|lower|more likely|less likely|no evidence|no effect|demonstrate[ds]?|suggest(?:s|ed)?|results?|findings?|indicate[ds]?|effect size|significant(?:ly)?|greater|fewer)\b|发现|表明|显示|结果|提高|降低|增加|减少|改善|显著|相关|影响|证据|未能/u;
const methodWords = /\b(?:examin(?:ed|e|es)|survey(?:ed|s)?|experiments?|participants?|stud(?:y|ied)|tested?|assess(?:ed|es)?|compared?|explore[ds]?|investigate[ds]?|follow(?:ed|s)?|track(?:ed|s)?|analy[sz](?:ed|e|es)|conduct(?:ed|s)?|collected?|randomi[sz]ed|interview(?:ed|s)?|measured?|data from|using|sample|trials?|cohort|design(?:ed)?|develop(?:ed|s)?|introduce[ds]?|propose[ds]?)\b|分析|调查|实验|研究了|探讨|考察|收集|追踪|样本|访谈|提出/u;
const implicationWords = /\b(?:implications?|may|could|suggest(?:s|ed)?|highlight(?:s|ed)?|might|should|warrant|limitations?|caution|further research)\b|启示|可能|建议|局限|需要|值得/u;
const heading = /^(abstract|background|introduction|aims?|purpose|objectives?|design|materials and methods|methods?|results?|findings?|conclusions?|implications?|discussion|摘要|背景|目的|方法|结果|结论|讨论)(?:\s*[:：.。—–-]\s*|\s+|$)/iu;

function evidence(source, zh, title) {
  // Section labels and PDF line wraps are layout, not part of the quoted claim.
  const raw = String(source ?? '').slice(0, 24000)
    .split(/\n\s*(?:key\s*words?|references|bibliography|关键词|参考文献)\s*[:：\n]/i)[0]
    .replace(/(\p{Ll})-\n\s*(\p{Ll})/gu, '$1$2')
    .replace(/\b(et al|e\.g|i\.e|U\.S|U\.K|Dr|Mr|Mrs|Prof|Fig|vs)\.(?=\s+\p{Ll})/giu, '$1\uE000')
    .replace(/(摘要|背景|目的|方法|结果|结论|讨论)[:：]/g, '$1 ');
  const segments = new Intl.Segmenter(zh ? 'zh' : 'en', { granularity: 'sentence' }).segment(clean(raw));
  const items = [];
  let section = '';
  for (const { segment } of segments) {
    let text = clean(segment).replaceAll('\uE000', '.').replace(/^[•*#\s]+/, '');
    // A section name is only a label when followed by punctuation or title case.
    const label = text.match(heading);
    if (label && (label[0] === text || /[:：.。—–-]/.test(label[0]) || /^[A-Z\p{Script=Han}]/u.test(text.slice(label[0].length)))) {
      section = label[1].toLowerCase();
      text = text.slice(label[0].length);
    }
    if (count(text) < (zh ? 3 : 4) || count(text) > (zh ? 900 : 1800)
        || noPeriod(text) === noPeriod(title) || !/\p{L}/u.test(text)
        || /(?:https?:\/\/|\S@\S|^doi\b|^copyright\b|^keywords?\b|^关键词)/i.test(text)) continue;
    if (!/[.!?。！？…]["”’)]?$/.test(text)) text += zh ? '。' : '.';
    if (items.some(e => e.text === text)) continue;
    const s = text.toLowerCase();
    let method = Number(methodWords.test(s)) * 3 + Number(/method|design|方法/.test(section)) * 2;
    if (/\b(?:asked|recruited|assigned|enrolled|monitored|reviewed|recorded|evaluated|measured|ran|conducted|invited|compared|administered|included|tested)\b|招募|分组|邀请/.test(s)) method += 4;
    if (/\d[\d,]*\s+(?:participants|students|children|adults|workers|teams|patients|people|parents|firms|companies|schools)|\d+[人名家项个]/.test(s)) method += 3;
    if (!zh && population(text)) method += 6;
    const implication = Number(implicationWords.test(s)) * 2 + Number(/conclusion|implication|结论/.test(section)) * 2;
    let score = Number(resultWords.test(s)) * 5 + Number(/results?|findings?|结果/.test(section)) * 4;
    if (/\b(?:similarly|better|worse|faster|slower|equally|unchanged|doubled|halved|similar|unrelated|decreases?|reduces?|increases?|improves?)\b|相近|相似|更快|更慢/.test(s)) score += 3;
    if (/\b(?:decreases|reduces|increases|improves)\b/.test(s)) score += 1;
    if (/\b(?:we|i|authors) learned that\b/.test(s)) score += 5;
    if (/\d\s*%|\d[×倍]|\bp\s*[<=>]/.test(s)) score += method && !score ? 1 : 4;
    if (/\b(?:more|less|fewer|greater|higher|lower|better|worse|faster|slower)\b.+\bthan\b|相比|比.+\d/.test(s)) score += 3;
    if (/\b(we|i|study|authors|results?|findings?) (?:\w+ )?(?:find|found|show|observ|reveal|suggest|report|demonstrat)|研究发现|我们发现/.test(s)) score += 3;
    score += resultSpecificity(s);
    if (/^(?:prior|previous|past|earlier|existing|other)\b|^以往|^已有|\b(?:unknown|unclear|would|whether|aims? to|hypothesi[sz]e|to determine|to investigate)\b|[?？]$/.test(s)) score = 0;
    if (/\b(?:find|found|suggest|show|report)s? (?:that )?(?:this|these|it|they)\b/.test(s)) score -= 5;
    if (/^(?:it|they|this|these|such|in contrast|however|also|furthermore|此外|然而|这)\b/.test(s)) score -= 1;
    items.push({ text, score, method, implication });
    if (items.length >= 55) break;
  }
  const best = (key, except = []) => items.filter(t => !except.includes(t) && t[key] > 0)
    .sort((a, b) => b[key] - a[key])[0];
  const main = best('score') || best('method') || items[0];
  const question = items.find(item => /[?？]$/.test(item.text) && item !== main);
  const context = best('method', [main, question]) || (main !== items[0] && !question &&
    !/whether|unknown|gap|unclear|previous|prior|existing/i.test(items[0]?.text) ? items[0] : null);
  const followup = items[items.indexOf(main)+1];
  const qualifier = /^(?:These (?:effects|associations|findings)|This (?:pattern|effect|association)|However,|In contrast,|The (?:association|effect|relationship|pattern|difference)|The two groups|但|然而|这种)/i.test(followup?.text) && followup !== context ? followup : null;
  const detail = qualifier || best('implication', [main, context, question]) || best('score', [main, context, question]);
  return { main: main?.text || '', context: context?.text || '', detail: detail?.text || '', question: question?.text || '', result: main?.score >= 4 };
}

function topics(input, zh) {
  if (zh) return input.match(/人工智能|机器学习|大模型|组织行为|工作效率|远程办公|混合办公|社交媒体|心理健康|气候变化|城市规划|社会学|心理学|经济学|教育|医学|管理学|科研|创新|团队|职场|健康|学习|睡眠|环境|金融|科技/g) || [];
  return input.match(/\b(?:artificial intelligence|machine learning|language models?|climate change|public health|social media|organizational structure|mental health|hybrid work|remote work|employee retention|job satisfaction|work life balance|urban planning|higher education|solar energy|deep learning|team performance|employee resilience|peer coaching|employee performance|problem solving|spaced repetition|math scores|social support|online learning|sleep quality|academic performance|job performance|student performance|generative ai|creative thinking|walking|AI|VR|AR|LLMs?)\b/gi) || [];
}

// Without a title, prefer repeated content words or a named topic over
// sentence starters, reporting verbs and methodological boilerplate.
const common = new Set(`
  ability about above abstract achieved across additional affect affected affects after almost also among
  amount analysis another approach approaches article articles asked associated association author authors
  background based been before being benefit benefits better between both case cases change changes compared
  comparison conclusion conclusions conducted connecting consider could daily data decline decrease decreases
  demonstrates design differences different discussion does during each earlier effect effects enhance even
  every everyday evidence examine examines examining experiment experimental experiments explore fewer find
  finding findings finds first five following found four from further given greater group groups have higher
  however identify impact impacts implications improve improvement improves increase increases increasing
  initial into introduction investigated involvement knew less levels likely linked lower main majority makes
  many measured measures method methods might model models more most much negative next novel observed often
  only orientation other others ours ourselves over pair paper participants people perspective positive
  practice predict previous prior process projects proposed provides publication purpose question raises range
  rates received related relates relationship report reports research researchers result results reveal
  reveals rises role same sample satisfied several showed shown shows significant significantly similar sizes
  some strong studies study such suggest suggests support supports taken taking tend testing than that their
  there these they this those three through time toward towards trained under understanding usage using
  various very well were what when where whether which while will with within without work works worse would
  year years your
`.trim().split(/\s+/));
const reportingVerb = /^(?:find|show|work|learn|indicate?|suggest|look|investigate?|conclude?|reveal|report|observe?|test|explore?|measure?|examine?|demonstrate?|help|prove?|confirm|increase?|decrease?|improve?|decline?|predict|affect|cause?|enhance?|lead|reduce?|influence?|associate?|provide?|propose?|appear|perform|compare?|study|analy[sz]e?|present|explain|relate?|change?|evaluate?)(?:s|d|ed|ing)?$/i;

function keyTerms(title, source, zh) {
  const text = (title + ' ' + source.slice(0, 4000)).replace(/https?:\/\/\S+/g, '');
  const terms = new Set(topics(text, zh).map(t => /^[A-Z]{2,4}$/.test(t) ? t : t.toLowerCase()));
  if (!zh) {
    for (const phrase of text.match(/\b(?:peer mentoring|mentoring|employee onboarding|employee turnover|social networks|artificial intelligence|employee engagement|employee wellbeing|virtual teams|team dynamics|fact[- ]checking|misinformation|digital literacy|critical thinking|creative work|online reviews|climate policy|job performance|psychological safety|job security|managerial decision making)\b/ig) || []) {
      const term = phrase.toLowerCase().replace('-', ' ');
      if (![...terms].some(t => t.includes(term))) terms.add(term);
    }
    if (terms.has('AI')) terms.delete('artificial intelligence');
  }
  if (!zh && /\bwalk(?:s|ed|ing)?\b/i.test(text)) terms.add('walking');
  const words = zh
    ? [...new Intl.Segmenter('zh', { granularity: 'word' }).segment(text)].map(t => t.segment)
    : text.match(/[a-zA-Z]{4,}/g) || [];
  const scores = new Map();
  for (const word of words) {
    const key = word.toLowerCase();
    if (zh) {
      if (!/^[\p{Script=Han}]{2,8}$/u.test(word) || /我们|他们|作者|研究|表明|发现|结果|可以|说明|分析|进行|数据|实验|显示|影响|通过|显著|调查|问题|论文|一种|存在|可能|不同|本文|减少|提高|促进|有助于|相关|这个|方法/.test(key)) continue;
    } else if (key.length > 22 || common.has(key) || reportingVerb.test(key) || /(?:ly|ed)$/.test(key)) continue;
    const weight = title.toLowerCase().includes(key) ? 8 : 1;
    const noun = /(?:ness|ity|ics|tion|ment|ance|ence|ship|logy|ism|ure)$/.test(key);
    scores.set(key, (scores.get(key) || 0) + weight + (noun ? 1 : 0));
  }
  for (const [term] of [...scores].sort((a,b) => b[1] - a[1])) {
    if (terms.size >= 2) break;
    if ([...terms].some(t => t.toLowerCase().includes(term))) continue;
    // Keep a likely adjective with its noun, e.g. “coastal regions”.
    if (!zh && /(?:al|ive|ous|able|ful|less|ary|ient|ic)$/.test(term)) {
      const next = words[words.findIndex(w => w.toLowerCase() === term) + 1]?.toLowerCase();
      if (!scores.has(next) || !text.toLowerCase().includes(term + ' ' + next)) continue;
      terms.add(term + ' ' + next);
    } else terms.add(term);
  }
  return [...terms].slice(0, 2);
}

function topicTags(terms, zh) {
  const tags = terms.map(term => term.split(' ').map(upper).join(''));
  return [...new Set([...tags, ...(zh ? ['论文分享', '研究笔记'] : ['Research', 'ResearchNotes'])])]
    .slice(0, 3).map(t => '#' + t).join(' ');
}

function headline({ main, result, title, context, zh, own, single, v, terms, pair }, budget) {
  const my = single ? 'My' : 'Our';
  const mine = single ? '我的' : '我们的';
  const fit = options => options.find(s => s && count(s) <= budget);
  if (pair?.factor) {
    const who = own ? (single ? 'I' : 'We') : 'Researchers';
    const actor = own ? my + ' study' : 'Study';
    const factor = pair.factor.replace(/^Exposure /,'exposure ');
    const lines = [actor + ' links ' + factor + ' to ' + pair.change,
      who + ' link ' + factor + ' to ' + pair.change,
      pair.factor + ' linked to ' + pair.change + ' in ' + (own ? my.toLowerCase() + ' study' : 'study')];
    const line = fit([lines[v], ...lines]);
    if (line) return line;
  }
  let claim = noPeriod(main)
    .replace(/^In (?:our|my|this|the authors’) (?:new )?(?:study|paper|research), (we|I|they) /i, (_, who) => own ? upper(who) + ' ' : 'The authors ');
  if (claim && result && !/[?？!]$/.test(claim)) {
    if (zh) {
      claim = claim.replace(/^(?:(?:作者|我们|我)(?:调查|分析|研究|采访|访谈)[^，]+，)?(?:作者|我们|我|本研究|我们的研究|研究结果|结果|研究团队|该研究)(?:发现|表明|显示|报告)(?:了)?[，,：:]?/, '');
      const subject = own ? mine + '研究' : '研究';
      const choices = [subject + '发现，' + claim, claim + '，' + subject + '显示', (own ? mine + '论文' : '研究团队') + '报告，' + claim];
      const line = fit([choices[v], ...choices]);
      if (line) return line;
    } else {
      // Strip only a reporting clause followed by a proposition. Preserve
      // "found no ...", uncertainty markers and all substantive qualifications.
      const reporting = /^(?:We|I|The authors|The study|This study|Our study|My study|The results|Our results|The findings|Our findings|Results|Findings) (found|finds?|shows?|showed|reports?|reported|suggests?|suggested|reveals?|revealed|indicate[ds]?|observed|learned|demonstrate[ds]?) (that )?/i;
      const clause = claim.match(reporting);
      const cautious = clause && /suggest|indicat/.test(clause[1]);
      const lead = own ? my + ' study' : 'Study';
      const who = own ? (single ? 'I' : 'We') : 'Researchers';
      const thirdPerson = single ? 'my study' : 'our study';
      const options = [];
      if (clause) {
        const subject = claim.slice(clause[0].length);
        const verb = clause[1].toLowerCase();
        const agreement = { find: 'finds', show: 'shows', report: 'reports', suggest: 'suggests', reveal: 'reveals', indicate: 'indicates', demonstrate: 'demonstrates' };
        const verb3 = agreement[verb] || verb;
        const verb1 = verb.replace(/s$/, '');
        options.push(lead + ' ' + verb3 + ' ' + subject, who + ' ' + verb1 + ' ' + subject);
        if (clause[2]) options.push(upper(subject) + ', ' + (own ? thirdPerson : 'study') + (cautious ? ' suggests' : ' finds'));
        else options.push((own ? my + ' research' : 'Research team') + ' ' + verb3 + ' ' + subject);
      } else {
        if (own && hasVoice(claim)) options.push(claim);
        else if (!own && /^The authors\b/.test(claim)) options.push(claim);
        else {
          options.push(claim + ', ' + (own ? thirdPerson : 'study') + ' finds',
            lead + ' reports that ' + lower(claim), who + ' report that ' + lower(claim));
        }
      }
      const line = fit([options[v % options.length], ...options]);
      if (line) return line;
    }
  }
  // Conceptual papers may introduce a method or framework without reporting
  // a result. Keep that verb, rather than inventing a discovery.
  if (!zh) {
    for (const source of [claim, noPeriod(context)]) {
      const match = source.match(/^(?:This (?:paper|study|article)|The (?:paper|study|authors)|We|I|Our (?:paper|study)|My (?:paper|study)) (presents?|introduces?|explores?|examines?|investigates?|develops?|proposes?|analy[zs]es?|tests?|compares?|reviews?|outlines?|argues?|describes?) (.+)$/i);
      if (!match) continue;
      const verb = match[1].toLowerCase().replace(/s$/, '');
      const subject = own ? (single ? 'I' : 'We') : 'Researchers';
      const topic = match[2];
      const choices = [(own ? my + ' paper' : 'Study') + ' ' + verb + 's ' + topic, subject + ' ' + verb + ' ' + topic,
        (own ? my + ' research' : 'Research team') + ' ' + verb + 's ' + topic];
      const selected = fit([choices[v], ...choices]);
      if (selected) return selected;
    }
  }
  const topic = noPeriod(title).split(/\s*[：:]\s*|\s+[—–]\s+/)[0] || terms.join(zh ? '与' : ' and ');
  const by = zh ? (own ? mine + '研究' : '研究团队') : (own ? my + ' study' : 'Researchers');
  if (topic) {
    let options = zh
      ? [by + '关注' + topic, topic + '｜' + by + '解读', by + '探讨' + topic]
      : [by + (own ? ' explores ' : ' explore ') + lower(topic), topic + ' — ' + (own ? my.toLowerCase() + ' research' : 'a research paper'),
        (own ? (single ? 'I examine ' : 'We examine ') : 'Study examines ') + lower(topic)];
    if (/[?？]$/.test(topic)) options = zh
      ? [topic + by + '聚焦这一问题', topic + by + '展开调查', topic + by + '深入探讨']
      : [topic + ' ' + by + (own ? ' investigates' : ' investigate'), topic + ' Inside ' + (own ? my.toLowerCase() : 'the') + ' study', topic + ' ' + (own ? (single ? 'I' : 'We') : 'Researchers') + ' take a closer look'];
    const found = fit([options[v], ...options]);
    if (found) return found;
  }
  if (claim && count(claim) <= budget) {
    if (hasVoice(claim) === own) return claim;
    const attributed = zh ? mine + '论文｜' + claim : 'From ' + my.toLowerCase() + ' paper — ' + claim;
    if (count(attributed) <= budget) return attributed;
  }
  // For especially tight custom limits, shorten the title, never a finding.
  const prefix = zh ? (own ? mine + '论文｜' : '研究｜') : (own ? my + ' paper on ' : 'Study on ');
  const available = budget - count(prefix) - 1;
  if (topic && available > 4) {
    let cropped = [...topic].slice(0, available).join('');
    if (!zh) cropped = cropped.replace(/\s+\S*$/, '').replace(/\s+(?:and|the|in|of|with|on|for|to)$/i, '');
    if (cropped) return prefix + lower(cropped) + '…';
  }
  return [...(zh ? (own ? mine + '研究' : '研究论文') : (own ? my + ' study' : 'Study'))].slice(0, budget).join('');
}

function preferences(input, platform) {
  // A small transparent vocabulary, not executable user prompts.
  const hint = clean(input).toLowerCase();
  const formal = /\b(professional|formal|academic|serious)\b|正式|学术/.test(hint);
  const casual = !formal && /\b(casual|friendly|fun|conversational|playful)\b|轻松|活泼/.test(hint);
  const visual = ['instagram', 'rednote'].includes(platform);
  function wants(term, fallback) {
    if (new RegExp('(?:no |without |avoid |omit |skip |don.t use |do not use |不要|不加|无)(?:any )?(?:' + term + ')').test(hint)) return false;
    return new RegExp(term).test(hint) || fallback;
  }
  return {
    single: /\b(singular|solo|single author|sole author|use i)\b|单数/.test(hint),
    brief: /\b(short|concise|brief|compact)\b|简短|精简/.test(hint),
    bullets: wants('bullet|\\blist\\b|列表|分点', false),
    question: wants('question|提问|问题', null),
    hashtags: wants('hash ?tag|标签', visual),
    emoji: wants('emoji|表情', !formal && (casual || visual)),
    casual, formal
  };
}

// Each layout emphasizes a different part of the same evidence. Shorten by
// dropping complete secondary lines, never by cutting a finding mid-clause.
function compose(data, prefs, platform) {
  const { zh, own, single, authors, title, link, main, context, detail, v, pair, audience, terms } = data;
  const mine = zh ? (single ? '我的' : '我们的') : (single ? 'my' : 'our');
  const paper = zh ? (own ? mine + '论文' : '这篇论文') : (own ? mine + ' paper' : 'the paper');
  const quote = title ? (zh ? '《' + title + '》' : '“' + title + '”') : '';
  const name = !own && authors ? (zh ? '作者｜' : 'By ') + authors : '';
  const intro = zh ? (own ? mine + '研究' : '研究速读') : (own ? 'From ' + mine + ' research' : 'Inside the study');
  const lines = (...parts) => parts.filter(Boolean).join('\n');
  const bullets = (...parts) => lines(...parts.filter(Boolean).map(s => '• ' + s));
  const mark = (icon, value) => value ? (prefs.emoji ? icon + ' ' : '') + value : '';
  const tags = prefs.hashtags ? topicTags(terms, zh) : '';
  const hook = prefs.question === false ? '' : data.question;
  const sourceTitle = !title || (link && count(title) > 75) ? '' : quote;
  const cite = sourceTitle ? (zh ? '阅读' + paper + sourceTitle : 'Read ' + paper + ' ' + sourceTitle) : '';
  const shortContext = context.length < (zh ? 92 : 148) ? context : '';
  const note = detail && detail.length < (zh ? 86 : 143) && detail !== context && detail !== main ? detail : '';
  const compact = platform === 'instagram' || platform === 'rednote';
  let opening = '', body = [], closing = cite, question = '';

  if (platform === 'instagram') {
    const save = !title && !link ? (zh ? '收藏这条笔记，留着慢慢读。' : 'Save this post for later.') :
      zh ? '收藏' + paper + '，留着慢慢读。' : 'Save ' + paper + ' for later.';
    if (pair) {
      const lead = pair.plainLabel || pair.label;
      const scale = data.sample && data.sample.size + '. Two patterns.';
      opening = mark('📊', v === 1 ? shortContext || hook || lead : v === 2 ? pair.contrast : scale || hook || audience || lead);
      body = v === 2 ? [pair.linked, shortContext] :
        [lines(lead + ' tended to have', pair.bullets), opening.endsWith(shortContext) || opening.endsWith(scale) ? '' : shortContext];
    } else {
      const leading = data.compare?.vs || (v === 0 && data.sample && data.sample.size);
      opening = mark('📊', v === 1 && hook ? hook : v === 2 && shortContext ? shortContext : leading || main);
      body = [opening.endsWith(main) ? '' : main, v === 0 ? mark('🔎', shortContext) : note];
      if (leading && opening.endsWith(leading) && shortContext.includes(leading)) body.pop();
    }
    closing = lines(mark('🔖', save), !link ? quote : '');
  } else if (platform === 'rednote') {
    const topic = terms.map(t => upper(t.replace(/^organizational structure$/, 'org charts')));
    const mini = topic.join(zh ? '与' : ' & ');
    const cap = zh ? 16 : 22;
    const cardTitle = [title, data.compare?.vs, mini, ...topic, intro].find(t => t && count(t) <= cap) || intro;
    opening = mark(['📒','🔎','📚'][v], v === 1 && hook ? hook : cardTitle);
    const finding = pair && v !== 1
      ? lines('Two patterns among ' + pair.label.replace(/^([A-Z])(?=[a-z])/, c => c.toLowerCase()), '① ' + upper(pair.one.copy), '② ' + upper(pair.two.copy))
      : mark('💡', main);
    const scope = mark('🔍',shortContext);
    body = [[scope, finding], [finding, scope, note], [finding, note]][v];
    if (v === 2) question = audience;
    closing = !link && cardTitle !== title ? quote : '';
  } else if (platform === 'facebook' || prefs.casual) {
    const plain = pair ? (pair.plainLabel || pair.label) + ' tended to have ' +
      pair.change.replace('direct reports per manager', 'people reporting to each manager') + '.' : main;
    opening = v === 0 ? (pair || data.compare ? audience || hook : hook || audience) : '';
    body = [[plain, shortContext], [shortContext, plain], [plain, note]][v];
    if (!opening && !prefs.formal) question = v === 1 ? audience || hook : hook || audience;
    closing = !link || (!own && !authors && !/study|research|authors|paper|研究|论文|作者/i.test(plain)) ? cite : '';
  } else if (platform === 'linkedin' || prefs.formal) {
    // A professional reader gets the scope and a concrete result or caveat.
    opening = v === 0 ? hook : v === 1 && pair ? pair.contrast : '';
    const takeaway = pair?.plainLabel ? pair.plainLabel + ' tended to have ' + pair.change + '.' : main;
    body = v === 0 ? (opening ? [context, takeaway, note] : [takeaway, context, note])
      : v === 1 ? [pair?.linked || main, context] : [context, pair ? pair.fact : bullets(main, note)];
    if (v === 1) question = audience || hook;
    if (v === 2 && pair) question = audience;
    if (opening === title || (link && pair && v === 0)) closing = '';
  } else {
    opening = v === 0 ? hook : v === 1 ? quote : '';
    body = [[mark('📚', main), shortContext], [shortContext, main, note], [mark('💡', main), note]][v];
    if (v === 2) question = audience;
    if (opening === quote) closing = '';
  }
  if (prefs.brief) {
    opening = '';
    body = [main];
    if (link) closing = '';
  }
  if (prefs.bullets) body = [bullets(main, prefs.brief ? '' : shortContext, prefs.brief ? '' : note)];
  if (prefs.question === true && !/[?？]/.test(opening)) {
    question ||= audience || hook || (zh ? '你最想进一步了解哪一点？' : 'Which finding would you want to test next?');
  }
  if (prefs.question === false || (prefs.brief && prefs.question !== true) || opening === question) question = '';
  let credit = name;
  // Replace a subject only once. Do not guess agreement from initials.
  if (!own && !zh && authors.length < 78 && /\band\b| & /.test(authors)) {
    const index = body.findIndex(s => /\b[Tt]he authors\b(?!’)/.test(s));
    if (index >= 0) {
      body[index] = body[index].replace(/\b[Tt]he authors\b(?!’)/, () => authors);
      credit = '';
    } else if (/\b[Tt]he authors\b(?!’)/.test(opening)) {
      opening = opening.replace(/\b[Tt]he authors\b(?!’)/, () => authors);
      credit = '';
    }
  }
  if (compact && !prefs.brief && !own && credit && !link && !closing && quote) closing = quote;
  const bodyCopy = body.filter(Boolean);
  const chunks = [opening, ...bodyCopy, question].filter(Boolean);
  if (count(chunks.join(' ')) > (zh ? 180 : 375) && note && chunks.includes(note)) chunks.splice(chunks.indexOf(note), 1);
  if (count(chunks.join(' ')) > (zh ? 195 : 430) && chunks.includes(context) && context !== main) {
    chunks.splice(chunks.indexOf(context), 1);
  }
  if (own && !hasVoice([...chunks, closing].join(' '))) {
    if (link) closing = zh ? '阅读' + paper : 'Read ' + paper;
    else chunks.unshift(intro);
  }
  if (!own && !name && ![...chunks, closing].some(t => /authors|research|paper|study|论文|研究|作者/i.test(t))) {
    closing = zh ? '阅读论文' : 'Read the study';
  }
  return [...new Set([...chunks, lines(closing, credit, link), tags].filter(Boolean))].join('\n\n');
}

// Fit whole statements first. A URL is indivisible and counts as typed.
function shortPost(data, prefs, budget) {
  const { title, main, link, own, single, zh, authors, v } = data;
  const my = zh ? (single ? '我的' : '我们的') : (single ? 'my' : 'our');
  const label = zh ? (own ? my + '研究' : '研究速读') : (own ? 'From ' + my + ' study' : 'From the study');
  const name = zh ? (own ? my + '论文' : '论文') : (own ? upper(my) + ' paper' : 'The paper');
  const by = !own && authors ? (zh ? '作者｜' : 'By ') + authors : '';
  const tags = prefs.hashtags ? topicTags(data.terms, zh) : '';
  const quoted = title ? (zh ? '《' + title + '》' : '“' + title + '”') : '';
  const line = (...parts) => parts.filter(Boolean).join('\n');
  const attributed = main && (own ? hasVoice(main) : /authors|study|research|paper|研究|论文|作者/i.test(main));
  const fact = main ? (attributed ? main : line(label, main)) : '';
  const titled = quoted ? name + (zh ? '' : ' ') + quoted : '';
  const candidates = [
    [fact, titled],
    [titled && main ? titled + '\n\n' + main : '', fact, titled],
    [line(label, main), fact, titled]
  ][v];
  for (const url of link ? [link, ''] : ['']) {
    const space = budget - (url ? count(url) + 2 : 0);
    if (space < 1) continue;
    const news = headline(data, space);
    let scoped = '';
    if (data.sample && data.pair && v === 0) {
      scoped = 'In ' + (own ? my : 'a') + ' study of ' + data.sample.size + ', ' + lower(main);
    }
    if (data.compare && v === 0) {
      scoped = (own ? upper(my) + ' study found that ' : 'The study found that ') + lower(main);
    }
    const options = [scoped, v === 2 || (!attributed && v === 0 && data.result) ? news : '', ...candidates, news];
    for (const text of options) {
      if (!text || count(text) > space || (text === news && count(news) < 12 && space < 15)) continue;
      for (const extra of [line(by, tags), by, tags, '']) {
        const draft = [text, extra, url].filter(Boolean).join('\n\n');
        if (count(draft) <= budget) return draft;
      }
    }
  }
  return headline(data, budget);
}

// A Scholar citation may be the only available source. Quote its title and
// credit its authors, without treating keywords as evidence of a finding.
function citationDraft(data, prefs, platform, budget, news) {
  const { title, authors, own, single, link, zh, v, terms } = data;
  const paper = zh ? (own ? (single ? '我的论文' : '我们的论文') : '这篇论文')
    : (own ? (single ? 'my paper' : 'our paper') : 'the paper');
  const quoted = value => zh ? '《' + value + '》' : '“' + value + '”';
  const join = (parts, sep = '\n') => parts.filter(Boolean).join(sep);
  const credit = authors ? (zh ? '作者｜' : 'By ') + authors : '';
  // When a title says “we” or “our”, attribute it *before* displaying the
  // quotation. Never rewrite a published title as if it were a finding.
  const needsAttribution = !own && hasVoice(title);
  const label = zh ? (own ? paper : needsAttribution ? '作者的论文' : '论文') : (own ? upper(paper) : needsAttribution ? 'The authors’ paper' : 'Paper');
  const named = authors ? (zh ? label + '｜' + authors : (own ? label : 'Paper') + ' by ' + authors) : label;
  const space = zh ? '' : ' ';
  const cite = quoted(title);
  const lead = zh ? ['论文推荐', '阅读清单', '研究分享'] : ['Research spotlight', 'For your reading list', 'Paper in focus'];
  const short = label + space + cite;
  const reference = needsAttribution ? named + '\n' + cite : join([own ? short : cite, credit]);
  if (news) {
    const sep = zh ? '｜' : ' — ';
    const choices = needsAttribution
      ? [named + sep + cite, lead[0] + sep + named + sep + cite, lead[2] + sep + named + sep + cite]
      : [own ? short + (authors ? sep + authors : '') : cite + sep + named,
        (zh ? '走近' : 'Inside ') + paper + space + cite, (own ? upper(paper) : lead[2]) + sep + cite];
    const line = [choices[v], ...choices, short, !own && !needsAttribution && cite].find(s => s && count(s) <= budget);
    if (line) return line;
  } else {
    const icon = c => prefs.emoji ? c + ' ' : '';
    const tags = prefs.hashtags ? topicTags(terms, zh) : '';
    const questions = zh ? ['这篇论文让你想到哪些研究问题？', '读完后，你最想和谁讨论这篇论文？', '你会从哪个角度继续研究这个话题？']
      : ['What questions does this paper raise for your field?', 'Who would you like to discuss this paper with?', 'What would you study next on this topic?'];
    const social = platform === 'facebook' || prefs.casual;
    const ask = prefs.question ?? (!prefs.brief && (social || platform === 'linkedin' && v === 0));
    let opening = social ? '' : lead[v];
    if (platform === 'x') opening = [zh ? '阅读推荐' : 'Worth a read', lead[1], ''][v];
    if (platform === 'instagram') opening = icon(['📚','🔖','💡'][v]) + (zh ? ['收藏这篇论文','加入阅读清单','论文分享'] : ['Save this paper for later', 'Add this to your reading list', 'Research spotlight'])[v];
    if (platform === 'rednote') opening = icon(['📒','📚','🔍'][v]) + (zh ? ['论文分享','文献收藏','研究笔记'] : ['Paper pick','Reading list','Research notes'])[v];
    const topicHook = v === 0 && !needsAttribution && data.question !== title &&
      prefs.question !== false && (platform === 'linkedin' || social) ? data.question : '';
    const prefix = prefs.brief ? '' : topicHook || opening;
    const citation = (prefs.bullets ? '• ' : '') + reference;
    const prompt = ask && !topicHook ? questions[v] : '';
    const full = join([prefix, citation, prompt, link, tags], '\n\n');
    const candidates = [full, join([prefix, citation, link, tags]), join([reference, link, tags]),
      join([reference, link]), reference, join([short, link]), short, !own && !needsAttribution && cite];
    const fitted = candidates.find(s => s && count(s) <= budget);
    if (fitted) return fitted;
  }
  // A tight custom limit can require an excerpt. Keep the quotation and
  // authorship cue intact, never slice through a link or a Unicode code point.
  if (!own && !needsAttribution && count(title) <= budget) return title;
  const roomForTitle = budget - count(label + space + quoted('…'));
  const extra = news ? '' : [join([credit, link]), link, credit].find(s => s && count(s) + 21 <= roomForTitle);
  const room = roomForTitle - (extra ? count(extra) + 1 : 0);
  if (room < 1) return [...label].slice(0, budget).join('');
  const part = [...title].slice(0, room).join('');
  const excerpt = !zh && /\s/.test(part) && !/^\s/.test([...title][room] || '') ? part.replace(/\s+\S*$/, '') : part;
  return join([label + space + quoted(excerpt.trim() + '…'), extra]);
}

/**
 * Produce one editable plain-text draft. No requests, model downloads or storage.
 * Unknown ownership is treated as someone else's paper.
 */
export function generateDraft({ title, abstract, link, authors, ownership, platform,
  variant = 0, instructions = '', format = 'post', limit } = {}) {
  platform = clean(platform).toLowerCase();
  const profile = {
    xiaohongshu: 'rednote', '小红书': 'rednote', twitter: 'x',
    tiktok: 'instagram', reels: 'instagram', pinterest: 'instagram',
    researchgate: 'linkedin', substack: 'linkedin', medium: 'linkedin',
    reddit: 'facebook', wechat: 'rednote', '微信': 'rednote'
  };
  const style = Object.hasOwn(profile, platform) ? profile[platform] : platform;
  const prefs = preferences(instructions, style);
  const shortService = ['threads', 'bluesky', 'mastodon', 'weibo', '微博'].includes(platform);
  const own = ownership === 'own';
  const single = own && (prefs.single || (/(?:^|[.?!] )(?:I|My)\b/.test(abstract) && !/\b(?:we|our)\b/i.test(abstract)));
  const source = clean(abstract) || clean(title);
  const han = (source.match(/\p{Script=Han}/gu) || []).length;
  const zh = han > 0 && han >= (source.match(/[a-z]/gi) || []).length / 4;
  const info = evidence(abstract, zh, clean(title));
  const rawTitle = clean(title).replace(/https?:\/\/\S+/g, '').trim();
  const originalTitle = noPeriod(rawTitle);
  const names = clean(Array.isArray(authors) ? authors.join(', ') : authors);
  const credited = /^(?:unknown|n\/?a|unavailable|not (?:given|listed|specified|provided)|未知|作者不详)$/i.test(names) ? '' : names;
  const safeTitle = !own && hasVoice(originalTitle) ? '' : originalTitle;
  function rewrite(s) {
    const text = perspective(clean(s), own, single);
    if (own || credited || /\b(?:their|they)\b/i.test(text)) return text;
    // Avoid inferring how many authors there are from missing metadata.
    return text
      .replace(/^The authors (found|showed|reported|examined|tested|compared|observed|suggested|revealed|used|included|identified|investigated)\b/i, 'The study $1')
      .replace(/^The authors (find|show|report|examine|test|compare|suggest|reveal|use|include|investigate)\b/i, 'The study $1s')
      .replace(/^The authors’ /, 'The study’s ');
  }
  const data = refineEvidence({
    // Never silently change the title inside quotation marks. If it itself
    // sounds like a first-person claim, use the finding and byline instead.
    title: safeTitle, authors: credited, terms: keyTerms(safeTitle, rewrite(source.slice(0, 4000)), zh),
    link: clean(link), own, single, zh, v: Math.abs(Math.trunc(Number(variant) || 0)) % 3,
    main: rewrite(info.main), context: rewrite(info.context), detail: rewrite(info.detail),
    question: rewrite(info.question), result: info.result
  }, rewrite(source));
  const max = Object.hasOwn(platforms, style) ? platforms[style].limit : 1500;
  const budget = Number.isFinite(+limit) && +limit >= 1 ? Math.floor(+limit) : max;
  const news = format === 'headline';
  const headlineLimit = Math.min(budget, zh ? 48 : 115);
  if (!clean(abstract) && originalTitle) {
    const service = shortService && !clean(instructions) ? 'x' : style;
    return citationDraft({ ...data, title: rawTitle }, prefs, service, news ? headlineLimit : budget, news);
  }
  if (!data.main && data.terms.length) {
    const subject = data.terms.join(zh ? '与' : ' and ');
    data.main = zh ? '这篇论文关注' + subject + '。' : 'The paper explores ' + subject + '.';
  }
  if (news) return headline(data, headlineLimit);
  if (style !== 'x' && !(shortService && !clean(instructions))) {
    const draft = compose(data, prefs, style);
    if (count(draft) <= budget) return draft;
    const shorter = compose(data, { ...prefs, brief: true }, style);
    if (count(shorter) <= budget) return shorter;
  }
  return shortPost(data, prefs, budget);
}
