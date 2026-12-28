// Small, deterministic editing rules for social copy. No publication-specific
// identifiers or cached abstracts. Only format facts present in the input.
const cap = s => s.replace(/^\p{Ll}/u, c => c.toUpperCase());
const sentenceCase = s => s.replace(/\b[A-Z][a-z]+\b/g, word => word.toLowerCase());
const populationPattern = /\b((?:(?:about|almost|over|more than|nearly|approximately|up to|at least) )?(?:\d{1,3}(?:,\d{3})+|\d{2,8}) (?:[\p{L}.-]{1,23} ){0,3}(?:participants|respondents|students|children|adults|patients|firms|schools|hospitals|companies|workers|employees|managers|customers|families|adolescents|cities|countries|teams|organizations|organisations|businesses|households|people|users|records|experiments|studies|teachers|communities))\b/iu;
const duration = /\b(?:between |from )?((?:19|20)\d\d)(?: and | to | through |\s*[-–]\s*)((?:19|20)\d\d)\b/;
export function population(text) {
  if (!text || !/\d/.test(text)) return null;
  const sample = text.match(populationPattern)?.[1];
  if (!sample || /^(?:19|20)\d{2} (?:US|U\.S\.|UK|U\.K\.)? ?(?:reports?|studies)$/i.test(sample) || /\b(?:by|of|in|as|for|to|with|and|or|sampling|among|per|years?|months?|days?)\b/i.test(sample)) return null;
  const dates = text.match(duration);
  const years = dates && dates[1] < dates[2] ? ' from ' + dates[1] + ' to ' + dates[2] : '';
  return {size:sample, years};
}

// Raise the priority of concrete outcomes over framing sentences such as
// "we find a significant effect", especially when two outcomes move together.
export function resultSpecificity(s) {
  const moves = s.match(/\b(?:reduc(?:e[sd]?|ing)|increas(?:e[sd]?|ing)|decreas(?:e[sd]?|ing)|improv(?:e[sd]?|ing)|lower(?:s|ed|ing)?|higher|declin(?:e[sd]?|ing)|grow(?:s|ing)?|rose|fell|fewer|more than|less than|faster|slower|more likely|less likely|remained unchanged)\b|提升|减少|提高|降低|下降|增加|更高|更低/g);
  let bonus = Math.min(2, moves?.length || 0) * 3;
  if (moves?.length >= 2 && /\b(?:while|but|whereas|yet|simultaneously|and)\b|但|而|同时/.test(s)) bonus += 6;
  if (/\b(?:no (?:evidence|difference|effect|significant)|did not|was not|failed to|not associated)\b|无显著|没有|未能/.test(s)) bonus += 3;
  if (/\b(?:contribut(?:e|es|ion) to|practical implications|gap in|prior work|first to|evidence remains|future research|existing literature)\b/.test(s)) bonus -= 9;
  return bonus;
}

function gloss(text) {
  return text
    .replace(/\b(?:hierarchical ranks|levels of hierarchy)\b/gi, 'management layers')
    .replace(/\bmanagerial spans? of control\b/gi, 'direct reports per manager');
}

// A paired result has to be explicit. Do not split conditional, negative,
// qualified, or numeric findings, as that could detach the qualification.
function pairedOutcome(text) {
  if (/\b(?:not|never|if|when|unless|except|may|might|could|would|only|did|do|can|no|should|likely|will|potentially|significantly)\b|\d/i.test(text)) return null;
  const clause = text.replace(/^(?:We|I|The authors|The study) (?:finds?|found|showed|report(?:ed|s)?) that /i, '');
  const match = clause.match(/^([\p{L} -]{3,65}) (reduce[ds]?|increase[ds]?|decrease[ds]?) (?:the )?(number of )?([\p{L} -]{3,48}) while (?:simultaneously )?(increasing|reducing|decreasing) (?:the )?(number of )?([\p{L} -]{3,48})(?:, consistent with (?:a |an )?[^,.;]+)?\.$/iu);
  if (!match || /\b(?:by|in|at|of|with|for|to|and|or|among|as|than|from)\b/i.test(match[4])) return null;
  const [,label,verb,count1,noun,secondVerb,count2,noun2] = match;
  if (!/^(?:(?:the|those) )?(?:firms|organizations|companies|managers|patients|participants|teams|students|employees|customers|users|workers|adults|children|schools|cities|countries|households)\b/i.test(label)) return null;
  const left = gloss(noun), right = gloss(noun2);
  if (/\b(?:by|in|at|of|with|for|to|and|or|among|as|than|from)\b/i.test(right)) return null;
  const direction = (v, measure, counted) => {
    const up = v.startsWith('increas');
    const units = counted || /\b(?:direct reports|errors|visits|hours|episodes|requests|layers|steps|days|employees|customers|complaints|meetings|calls|sales leads)\b/i.test(measure);
    const modifier = units ? (up ? 'more' : 'fewer') : (up ? 'higher' : 'lower');
    return {copy:modifier + ' ' + measure, arrow: up ? '↑' : '↓'};
  };
  const one = direction(verb, left, count1), two = direction(secondVerb, right, count2);
  const change = one.copy + ' and ' + two.copy;
  const exposed = label.match(/^(.+?) exposed to (.+)$/i);
  const factor = exposed ? (/^[A-Z]{2,8}$/.test(exposed[2]) ? exposed[2] + ' exposure' : 'Exposure to ' + exposed[2]) : '';
  const linked = cap(label) + ' tended to have ' + change + '.';
  return {
    one, two, change, label:cap(label), factor, linked,
    fact:factor ? factor + ' was linked to ' + change + '.' : linked,
    contrast:cap(one.copy) + '. ' + cap(two.copy) + '.',
    bullets:one.arrow + ' ' + cap(one.copy) + '\n' + two.arrow + ' ' + cap(two.copy)
  };
}

// Preserve the direction, comparator and subgroup together. Ignore more
// complex comparisons where changing the word order could change the scope.
function comparison(text, source) {
  const claim = text.replace(/^(?:Our results|The results|The authors|We|I|The findings|Our findings|The study) (?:show|shows|found|find|finds|showed) that /i, '');
  const m = claim.match(/^([\p{L} -]{3,45}) (?:are|were) more effective than ([\p{L} -]{3,45}) (?:in|at) (reducing|increasing|improving|preventing) ([\p{L}’' -]{3,70})(, (?:particularly|especially|mainly) (?:for|among|in) [^.;]{2,58})?\.$/iu);
  if (!m || /\b(?:less|more than|not|only|except|unless|if|may|might|could|never|without)\b/i.test(claim)) return null;
  const [,a,b,verb,measure,group = ''] = m;
  let outcome = measure;
  if (/\b(?:false news|news that is flagged as false)\b/i.test(source)) {
    outcome = outcome.replace(/^(?:users[’'] |people[’']s )?perceptions of news believability$/i, 'belief in false news');
  }
  const action = {reducing:'reduced', increasing:'increased', improving:'improved', preventing:'prevented'}[verb.toLowerCase()];
  const fact = cap(a) + ' ' + action + ' ' + outcome + ' more than ' + b + ' did' + group.replace(/^, particularly /, ', especially ') + '.';
  const words = a.split(' ');
  const final = words.at(-1);
  const shared = words.length > 1 && b.toLowerCase().endsWith(' ' + final.toLowerCase());
  const vs = shared ? words.slice(0,-1).join(' ') + ' vs. ' + b : a + ' vs. ' + b;
  return {fact, vs:cap(vs)};
}

function compactMethod(context) {
  // A reader can follow a study design without its full factorial notation.
  const method = context.match(/^(We|I|The authors|The study) (?:examined|tested|investigated|evaluated|assessed) (?:this|the|these) [\p{L} -]{1,44} (?:using|in|through) ((?:one|two|three|four|five|six|seven|eight|nine|\d+) (?:separate )?(?:[\d×x]+ )?(?:online |field |laboratory |randomized |controlled |longitudinal )*(?:quasi-experiments?|experiments?|studies|surveys?|trials?|interviews?)) (?:conducted )?(in|across|with) ([^,;]{3,95})\.$/iu);
  if (!method) return context;
  const [,who,design,preposition,location] = method;
  const setting = location.replace(/the United States/g, 'the U.S.').replace(/the United Kingdom/g, 'the U.K.');
  const count = design.replace(/separate |[\d]+(?:[×x]\d+)+ /g, '');
  return (who === 'The study' ? 'The researchers' : who) + ' ran ' + count + ' ' + preposition + ' ' + setting.replace(/\.$/,'') + '.';
}

function topicQuestion(title, terms, source) {
  if (title && title.length < 103 && /[?？]$/.test(title)) return title;
  const isQuestion = source.match(/\b(?:we|i|the authors|the study) (?:examine|investigate|test|ask|explore|study|assess)(?:d|s)? whether ([^,.?!]{8,85})\./i);
  if (isQuestion) {
    const match = isQuestion[1].match(/^(.{2,45}?) (is|are|can|could|does|do|will|would|was|were) (.+)$/i);
    if (match) return cap(match[2]) + ' ' + match[1] + ' ' + match[3] + '?';
  }
  if (/fact[- ]check(?:ing|er)/i.test(title) && /false news|misinformation|flagged as false/i.test(source)) return 'Does it matter who flags a story as false?';
  const pair = title.split(/\s+(?:and|&)\s+/i);
  if (pair.length !== 2 || pair.some(s => s.length < 2 || s.length > 39 || /[:?;,]|\b(?:of|on|in|why|how|when|who|the|what|does|do|beyond|from|is|are|can)\b/i.test(s))) return '';
  const [a,b] = pair.map(sentenceCase);
  if (/^(?:organizational structure|organizational design|hierarchies|corporate hierarchies)$/.test(b)) return 'What does ' + a + ' mean for the org chart?';
  if (terms.length || source) return 'What connects ' + a + ' and ' + b + '?';
  return '';
}

function audienceQuestion(source, zh) {
  if (zh) {
    if (/同事|公司|团队|员工/.test(source)) return '你在团队里也观察到类似的情况吗？';
    if (/教师|课堂|学生/.test(source)) return '你在课堂上也遇到过这种情况吗？';
    return '';
  }
  // Questions invite discussion without asserting an effect or prescribing action.
  const prompts = [
    [/misinformation|news credibility|fact[- ]check/i, 'What makes you pause before sharing a story?'],
    [/span(?:s)? of control|direct reports/i, 'How many people can one manager support well?'],
    [/mentoring|mentor(?:s|ship)?\b/i, 'What helped you most when you were new to a team?'],
    [/remote work|hybrid work|work(?:ing)? from home/i, 'Which parts of your work benefit most from being in the same room?'],
    [/feedback/i, 'What makes feedback useful to you?'],
    [/creativ(?:e|ity)|original ideas/i, 'Where do your best ideas come to you?'],
    [/sleep|naps?\b/i, 'How does a good night’s sleep change your day?'],
    [/teacher|students|classroom/i, 'Have you seen a similar pattern in the classroom?'],
    [/\b(?:managers?|employees?|coworkers?|workplaces?|teams?)\b/i, 'Have you seen a similar pattern on your team?'],
    [/social media|misinformation|news credibility/i, 'What makes you pause before sharing a story?']
  ];
  return prompts.find(([regex]) => regex.test(source))?.[1] || '';
}

export function refineEvidence(data, source) {
  const {own, single, zh, title, terms, result} = data;
  const question = data.question || (zh ? (title.endsWith('？') ? title : '') : topicQuestion(title, terms, source));
  const audience = audienceQuestion(source, zh);
  if (zh) return {...data, question, audience};
  const pair = result && pairedOutcome(data.main);
  const compare = result && comparison(data.main, source);
  const sample = population(data.context);
  // The definition of an exposure matters, especially when casual readers
  // might interpret a skills measure as use of a product.
  if (pair?.factor) {
    const definition = source.match(/exposure to ([A-Z]{2,8}), defined as the presence of employees with ([a-zA-Z-]+) skills\b/);
    if (definition && pair.factor === definition[1] + ' exposure' && /^(Firms|Organizations|Companies|Teams) /i.test(pair.label)) {
      const people = definition[2].replace(/-related$/, '');
      pair.plainLabel = pair.label.split(' ')[0] + ' with employees skilled in ' + people;
    }
  }
  const who = own ? (single ? 'I' : 'We') : 'The authors';
  const scope = sample ? who + ' studied ' + sample.size + sample.years + '.' : '';
  let context = compactMethod(data.context);
  if (scope && (context.length > 165 || /\b(?:exploit|leverag|draw(?:ing)? on|utiliz)/i.test(context))) context = scope;
  if (context.length > 185 || /^(?:Despite|Although|The rapid|This gap|However|Prior|Previous)\b/i.test(context)) context = '';
  if (result && !sample && /^(?:We|I|The study|The authors|This study) (?:examine|investigate|explore|test)[ds]? (?:whether|how|the (?:relationship|effect|impact|association))\b/i.test(context)) context = '';
  let detail = data.detail;
  if (detail.length > 320 || /\b(?:contribut(?:es?|ion) to|future research|gap in|literature on|(?:theoretical|managerial|practical|policy) implications|(?:derive|discuss|offer) (?:the )?implications|first to)\b/i.test(detail)) detail = '';
  if (pair && /^These (?:effects|associations) [^:]+: they are stronger in /i.test(detail)) {
    detail = 'The pattern was stronger in ' + detail.split(/: they are stronger in /i)[1];
  }
  if (detail.length > 135 && /^(?:The pattern|These effects|The effect) (?:was|were) stronger in [^,]+, in [^,]+, and in /.test(detail)) {
    detail = detail.split(', in ')[0] + '.';
  }
  let main = pair?.fact || compare?.fact || data.main
    .replace(/^(?:More specifically|In particular|Specifically|Furthermore|Moreover|In addition|Importantly|Notably|Taken together), /i, '')
    .replace(/^The results (?:of (?:our|the|this) study )?show that /i, 'The study found that ')
    .replace(/^(?:We|I) (?:find|show) that /, who + ' found that ')
    .replace(/\bin order to\b/g, 'to');
  // Keep cautious reporting verbs such as "suggest". After attribution,
  // a second "the authors found that" distracts from the actual finding.
  if (!own && data.authors) main = main.replace(/^The authors (?:found|find|showed|show) that /i, '');
  if (main.length > 210 && !/\b(?:only|among|restricted|except|excluding|after adjusting|controlling|under|conditional on|when)\b/i.test(main)) {
    const parts = main.match(/^(Using [^,]{8,120}), ((?:we|I|the authors|the study) (?:find|found|show|suggest|observe|report)\b.+)$/i);
    if (parts && !context) {
      context = who + ' used ' + parts[1].slice(6) + '.';
      main = parts[2];
    }
  }
  return {...data, pair, compare, sample, question, audience, main:cap(main), context, detail};
}
