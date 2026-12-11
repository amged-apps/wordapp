// Word lookup engine. Plain JavaScript so the same file runs in the hosted page and in the static bundle.
import { FALLBACK } from './words.js';

const POS_AR = {
    noun: 'اسم', verb: 'فعل', adjective: 'صفة', adverb: 'ظرف',
    preposition: 'حرف جر', pronoun: 'ضمير', conjunction: 'حرف عطف',
    interjection: 'حرف تعجب', determiner: 'أداة تحديد', article: 'أداة تعريف',
    numeral: 'عدد', particle: 'أداة', phrase: 'تعبير', 'proper noun': 'اسم علم',
    abbreviation: 'اختصار', prefix: 'سابقة', suffix: 'لاحقة', contraction: 'اختصار',
    postposition: 'حرف جر', 'auxiliary verb': 'فعل مساعد', 'prepositional phrase': 'تعبير بحرف جر',
};

const DE_POS = {
    substantiv: 'noun', verb: 'verb', adjektiv: 'adjective', adverb: 'adverb',
    'präposition': 'preposition', pronomen: 'pronoun', konjunktion: 'conjunction',
    interjektion: 'interjection', artikel: 'article', numerale: 'numeral',
    partikel: 'particle', 'adjektivadverb': 'adverb', 'substantivierter infinitiv': 'noun',
};

const SKIP_POS = ['proper noun', 'abbreviation', 'symbol', 'letter', 'punctuation mark', 'numeral'];

export function posArabic(raw) {
    if (!raw) return '';
    return POS_AR[String(raw).toLowerCase().trim()] || '';
}

export function posArabicFromGerman(raw) {
    if (!raw) return '';
    return posArabic(DE_POS[String(raw).toLowerCase().trim()] || '');
}

const ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', '#39': "'", '#34': '"' };

export function stripHtml(html) {
    if (!html) return '';
    const text = String(html)
        .replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '')
        .replace(/<ref[^>]*\/>/g, '')
        .replace(/<[^>]+>/g, '')
        .replace(/&([a-zA-Z#0-9]+);/g, (m, name) => (ENTITIES[name] !== undefined ? ENTITIES[name] : m));
    return text.replace(/\s+/g, ' ').trim();
}

function cleanWiki(text) {
    let out = String(text)
        .replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '')
        .replace(/<ref[^>]*\/>/g, '')
        .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
        .replace(/\[\[([^\]]*)\]\]/g, '$1')
        .replace(/''+/g, '');
    for (let i = 0; i < 3; i++) out = out.replace(/\{\{[^{}]*\}\}/g, '');
    return stripHtml(out).replace(/^[\s:*.]+/, '').replace(/^\[[0-9,\s–-]+\]\s*/, '').trim();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// status: 'ok' with data, 'notfound' for a clean 404, 'error' for anything we could not reach.
// A 429 or a dropped connection is retried once before it counts as an error.
async function request(url, ms) {
    let lastStatus = 'error';
    for (let attempt = 0; attempt < 2; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), ms || 8000);
        try {
            const response = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } });
            if (response.status === 404) return { status: 'notfound' };
            if (response.ok) return { status: 'ok', data: await response.json() };
            lastStatus = 'error';
            if (response.status !== 429 && response.status < 500) return { status: 'error' };
        } catch (error) {
            lastStatus = 'error';
        } finally {
            clearTimeout(timer);
        }
        if (attempt === 0) await sleep(500);
    }
    return { status: lastStatus };
}

// ---------- dictionary sources ----------

async function dictionaryApiEnglish(word) {
    const answer = await request('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(word), 6000);
    if (answer.status !== 'ok') return answer;
    const data = answer.data;
    if (!Array.isArray(data) || !data.length) return { status: 'notfound' };
    const entry = data[0];
    const posList = [];
    const posCounts = {};
    const senseDefs = {};
    const examples = [];
    let definition = '';
    let phonetic = entry.phonetic || '';
    for (const meaning of entry.meanings || []) {
        const pos = meaning.partOfSpeech || '';
        if (pos && SKIP_POS.indexOf(pos.toLowerCase()) === -1) {
            if (posList.indexOf(pos) === -1) posList.push(pos);
            posCounts[pos] = (posCounts[pos] || 0) + (meaning.definitions || []).length;
        }
        for (const def of meaning.definitions || []) {
            if (!definition && def.definition) definition = def.definition;
            if (!senseDefs[pos] && def.definition) senseDefs[pos] = def.definition;
            if (def.example) examples.push({ text: def.example, pos, sense: 1 });
        }
    }
    if (!phonetic) {
        for (const item of entry.phonetics || []) if (item.text) { phonetic = item.text; break; }
    }
    if (!posList.length) return { status: 'notfound' };
    return { status: 'ok', data: { posList, posCounts, senseDefs, definition, examples, phonetic, source: 'dictionaryapi.dev' } };
}

async function wiktionaryDefinition(word, langCode, langName) {
    const answer = await request('https://en.wiktionary.org/api/rest_v1/page/definition/' + encodeURIComponent(word), 8000);
    if (answer.status !== 'ok') return answer;
    const sections = (answer.data && answer.data[langCode]) || [];
    if (!sections.length) return { status: 'notfound' };
    const posList = [];
    const posCounts = {};
    const senseDefs = {};
    const examples = [];
    let definition = '';
    for (const section of sections) {
        if (section.language && section.language !== langName) continue;
        const pos = section.partOfSpeech || '';
        if (SKIP_POS.indexOf(String(pos).toLowerCase().replace(/\s+/g, ' ')) !== -1) continue;
        if (pos) {
            if (posList.indexOf(pos) === -1) posList.push(pos);
            posCounts[pos] = (posCounts[pos] || 0) + (section.definitions || []).length;
        }
        for (const def of section.definitions || []) {
            const text = stripHtml(def.definition || '');
            if (!definition && text) definition = text;
            if (!senseDefs[pos] && text && text.length > 2) senseDefs[pos] = text;
            for (const ex of def.parsedExamples || []) {
                const sentence = stripHtml(ex.example || '');
                if (sentence) examples.push({ text: sentence, pos, sense: 1 });
            }
            for (const ex of def.examples || []) {
                const sentence = stripHtml(ex);
                if (sentence) examples.push({ text: sentence, pos, sense: 1 });
            }
        }
    }
    if (!posList.length) return { status: 'notfound' };
    return { status: 'ok', data: { posList, posCounts, senseDefs, definition, examples, phonetic: '', source: 'ويكشنري' } };
}

const PRONOUNS = [' ich ', ' du ', ' er ', ' sie ', ' es ', ' wir ', ' ihr ', ' man ', ' I ', ' you ', ' he ', ' she ', ' we ', ' they '];

function isCleanSentence(text, lang) {
    const line = String(text).trim();
    const maxLength = lang === 'de' ? 90 : 120;
    if (line.length < 20 || line.length > maxLength) return false;
    if (!/^[A-ZÄÖÜ]/.test(line)) return false;
    if (!/[.!?…]["'\u201c\u201d\u00bb\u201e)]*$/.test(line)) return false;
    if (line.split(/\s+/).length < 3) return false;
    if (/fehlen|Beispiele fehlen/i.test(line)) return false;
    // quoted or literary material is dropped: it reads badly and translates worse
    if (/[\u201e\u201c\u201d"]/.test(line)) return false;
    if (/\.\.\.|\[|\]|\(|\)|=/.test(line)) return false;
    return true;
}

function everydayScore(line, lang) {
    let score = line.length * 1.5;
    score += (line.match(/,/g) || []).length * 40;
    const lower = ' ' + line.toLowerCase() + ' ';
    if (PRONOUNS.some((pronoun) => lower.indexOf(pronoun) !== -1)) score -= 40;
    if (/^(ich|du|er|sie|es|wir|ihr|man|der|die|das|ein|eine|the|a|an|my|his|her|our|their)\b/i.test(line)) score -= 20;
    if (lang === 'de' && /\b(sei|ward|alsbald|gleichwohl|jedoch|mithin|somit)\b/i.test(line)) score += 60;
    return score;
}

function looksLikeExample(line, word) {
    if (!isCleanSentence(line, 'de')) return false;
    if (/^[A-ZÄÖÜ][a-zäöüß]+:/.test(line)) return false;
    const stem = word.toLowerCase().slice(0, Math.max(3, word.length - 2));
    return line.toLowerCase().indexOf(stem) !== -1;
}

function normalizeSentence(text) {
    return String(text).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

// Two sentences count as the same when their words overlap that heavily, or one repeats the other.
function isDuplicate(a, b) {
    const left = normalizeSentence(a);
    const right = normalizeSentence(b);
    if (!left || !right) return false;
    if (left === right) return true;
    if (left.indexOf(right) === 0 || right.indexOf(left) === 0) return true;
    const setLeft = new Set(left.split(' '));
    const setRight = new Set(right.split(' '));
    let shared = 0;
    setLeft.forEach((word) => { if (setRight.has(word)) shared++; });
    const union = setLeft.size + setRight.size - shared;
    return union > 0 && shared / union >= 0.75;
}



// ---------- faithfulness guards ----------
// Sentences that machine translation turns into nonsense: numbers spelled out, money and
// measurements, slang, and figures of speech. They are dropped before translation.
const RISKY_WORDS = /\b(shilling|shillings|penny|pence|sovereign|fiver|tenner|nickel|dime|groschen|pfennig|franc|lira|rupee|sterling|chess|endgame|bishop|rook|pawn|knight|jargon|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|dozen|half|quarter|buck|bucks|quid|grand|dollar|dollars|cent|cents|pound|pounds|euro|euros|percent|mile|miles|inch|inches|foot|feet|degrees|eins|zwei|drei|vier|f\u00fcnf|sechs|sieben|acht|neun|zehn|elf|zw\u00f6lf|zwanzig|drei\u00dfig|vierzig|f\u00fcnfzig|sechzig|siebzig|achtzig|neunzig|hundert|tausend|Million|Dutzend|halb|Viertel|Euro|Cent|Dollar|Pfund|Prozent|Kilometer|Meter|Grad)\b/i;
const IDIOM_WORDS = /\b(kind of|sort of|piece of cake|under the weather|break the ice|in the red|on the house|hit the road|pull (his|her|their|the) leg|cost an arm|once in a blue moon|drop in the bucket|spill the beans|hit the sack|bite the bullet|beat around the bush|let the cat|raining cats|the ball is in)\b/i;

function plainSentence(text, lang) {
    const line = String(text);
    if (/\d/.test(line)) return false;
    if (RISKY_WORDS.test(line)) return false;
    if (IDIOM_WORDS.test(line)) return false;
    if (/[!]/.test(line)) return false;
    if (/[:;\u2014\u2013]/.test(line)) return false;
    return true;
}

// Arabic that does not match the source it came from.
const AR_NUMBER = /(واحد|واحدة|اثن|اثنان|اثنت|ثلاث|أربع|خمس|ستة|سبع|ثمان|تسع|عشر|عشرين|ثلاثين|أربعين|خمسين|ستين|سبعين|ثمانين|تسعين|مئة|مائة|مئتين|ألف|مليون|مليار)/;

function faithfulArabic(arabic, source, lang) {
    const text = String(arabic || '').trim();
    if (!usableTranslation(text, source)) return false;
    if (AR_NUMBER.test(text)) return false;          // the source has no number, so the Arabic must not invent one
    if (/[A-Za-z]{2,}/.test(text)) return false;     // half-translated or transliterated leftovers
    if (/[0-9]/.test(text)) return false;            // stray digits the source does not have
    const core = text.replace(/[.!?\u2026]+$/, '').trim();
    if (!/^[\u0600-\u06FF]/.test(core)) return false;  // must start with an Arabic letter
    if (/[,\-;:]/.test(core)) return false;          // Latin commas, dashes and semicolons in Arabic output mean junk
    if (/\.\./.test(core)) return false;
    const sourceWords = String(source).trim().split(/\s+/).length;
    const arabicWords = text.split(/\s+/).length;
    if (arabicWords < 2) return false;
    if (arabicWords < sourceWords * 0.4) return false; // far too short to carry the meaning
    return true;
}

// ---------- inflections ----------

const ARTICLES = { m: 'der', f: 'die', n: 'das' };

function cleanForm(value) {
    if (!value) return '';
    const first = String(value).split(':')[0].replace(/<[^>]*>/g, '').replace(/\[[^\]]*\]/g, '').trim();
    if (!first || first === '-' || first === '~' || first === '!') return '';
    return first;
}

function templateBody(wikitext, name) {
    const start = wikitext.indexOf('{{' + name);
    if (start === -1) return null;
    const end = wikitext.indexOf('}}', start);
    if (end === -1) return null;
    return wikitext.slice(start + 2 + name.length, end);
}

function positional(body) {
    if (!body) return [];
    const out = [];
    for (const part of body.split('|')) {
        const value = part.trim();
        if (!value || value.indexOf('=') !== -1) continue;
        out.push(value);
    }
    return out;
}

function doubled(base) {
    const match = base.match(/[^aeiou]([aeiou])([bdgklmnprt])$/i);
    return Boolean(match) && base.length <= 6;
}

function addSuffix(base, suffix) {
    let stem = base;
    if (suffix.charAt(0) === 'e' && /e$/.test(stem)) stem = stem.slice(0, -1);
    else if (/[^aeiou]y$/.test(stem)) stem = stem.replace(/y$/, 'i');
    else if (doubled(stem)) stem = stem + stem.slice(-1);
    return stem + suffix;
}

function parseEnglishForms(wikitext, word, posKey) {
    const forms = [];
    const lower = word.toLowerCase();
    const wantVerb = posKey === 'verb';
    const wantNoun = posKey === 'noun';
    const wantAdj = posKey === 'adjective';

    const verbBody = wantVerb ? templateBody(wikitext, 'en-verb') : null;
    if (verbBody !== null) {
        let past = '';
        let participle = '';
        if (verbBody.indexOf('<') !== -1) {
            const packed = verbBody.slice(verbBody.indexOf('<') + 1, verbBody.indexOf('>'));
            const fields = packed.split(',');
            past = cleanForm(fields[2] || '');
            participle = cleanForm(fields[3] || '');
        } else {
            const args = positional(verbBody);
            past = cleanForm(args[1] || '');
            participle = cleanForm(args[2] || '');
        }
        const derived = !past;
        if (!past) past = lower + (doubled(lower) ? lower.slice(-1) + 'ed' : 'ed');
        if (!participle) participle = past;
        forms.push({ label: 'الماضي', value: past, source: derived ? 'derived' : 'dictionary' });
        forms.push({ label: 'اسم المفعول', value: participle, source: derived ? 'derived' : 'dictionary' });
    }

    const nounBody = wantNoun ? templateBody(wikitext, 'en-noun') : null;
    if (nounBody !== null) {
        const args = positional(nounBody);
        let plural = '';
        let derived = false;
        const suffix = args[0] || '';
        if (suffix && suffix.length <= 4 && ['s', 'es', 'ies', 'ves', 'ren', 'er'].indexOf(suffix) !== -1) {
            plural = suffix === 'ies' ? lower.replace(/y$/, 'ies') : lower + suffix;
            derived = true;
        } else {
            plural = cleanForm(suffix);
        }
        if (!plural) {
            if (/[^aeiou]y$/.test(lower)) plural = lower.replace(/y$/, 'ies');
            else if (/(s|x|z|ch|sh|o)$/.test(lower)) plural = lower + 'es';
            else plural = lower + 's';
            derived = true;
        }
        if (plural && plural !== lower) forms.push({ label: 'الجمع', value: plural, source: derived ? 'derived' : 'dictionary' });
    }

    const adjBody = wantAdj ? templateBody(wikitext, 'en-adj') : null;
    if (adjBody !== null) {
        const args = positional(adjBody);
        const first = args[0] || '';
        if (first !== '-') {
            if (first === 'more') {
                forms.push({ label: 'المقارنة', value: 'more ' + lower, source: 'dictionary' });
                forms.push({ label: 'التفضيل', value: 'most ' + lower, source: 'dictionary' });
            } else if (first === 'er' || first === 'ier') {
                forms.push({ label: 'المقارنة', value: addSuffix(lower, 'er'), source: 'dictionary' });
                forms.push({ label: 'التفضيل', value: addSuffix(lower, 'est'), source: 'dictionary' });
            } else if (first && args[1]) {
                forms.push({ label: 'المقارنة', value: cleanForm(first), source: 'dictionary' });
                forms.push({ label: 'التفضيل', value: cleanForm(args[1]), source: 'dictionary' });
            }
        }
    }
    return forms;
}

function parseGermanForms(wikitext) {
    const forms = [];
    const genus = wikitext.match(/\|Genus=([mfn])/);
    const plural = wikitext.match(/\|Nominativ Plural=([^\n|}]+)/);
    const praeteritum = wikitext.match(/\|Präteritum_ich=([^\n|}]+)/);
    const partizip = wikitext.match(/\|Partizip II=([^\n|}]+)/);
    const hilfsverb = wikitext.match(/\|Hilfsverb=([^\n|}]+)/);
    const komparativ = wikitext.match(/\|Komparativ=([^\n|}]+)/);
    const superlativ = wikitext.match(/\|Superlativ=([^\n|}]+)/);

    if (genus && ARTICLES[genus[1]]) {
        forms.push({ label: 'الأداة', value: ARTICLES[genus[1]], source: 'dictionary' });
    }
    if (plural && plural[1].trim() && plural[1].trim() !== '-') {
        const value = (genus && ARTICLES[genus[1]] === 'die' ? 'die ' : 'die ') + plural[1].trim();
        forms.push({ label: 'الجمع', value: value, source: 'dictionary' });
    }
    if (praeteritum) forms.push({ label: 'الماضي (Präteritum)', value: praeteritum[1].trim(), source: 'dictionary' });
    if (partizip) {
        const helper = hilfsverb ? hilfsverb[1].trim() + ' ' : '';
        forms.push({ label: 'التام (Perfekt)', value: helper + partizip[1].trim(), source: 'dictionary' });
    }
    if (hilfsverb) forms.push({ label: 'الفعل المساعد', value: hilfsverb[1].trim(), source: 'dictionary' });
    if (komparativ) forms.push({ label: 'المقارنة', value: komparativ[1].trim(), source: 'dictionary' });
    if (superlativ) forms.push({ label: 'التفضيل', value: 'am ' + superlativ[1].trim(), source: 'dictionary' });
    return forms;
}

function extractIpa(wikitext) {
    const match = wikitext.match(/\{\{(?:Lautschrift|IPA)\|([^}|]+)/i) || wikitext.match(/\{\{Lautschrift\|([^}]+)\}\}/i);
    if (!match) return '';
    const value = cleanWiki(match[1]).replace(/^\[|\]$/g, '').trim();
    if (!value || value.length > 40) return '';
    return '[' + value + ']';
}

async function wikitextExamples(word, host) {
    const url = 'https://' + host + '/w/api.php?action=parse&prop=wikitext&format=json&formatversion=2&origin=*&page=' + encodeURIComponent(word);
    const answer = await request(url, 8000);
    if (answer.status !== 'ok') return answer;
    const wikitext = answer.data && answer.data.parse && answer.data.parse.wikitext;
    if (!wikitext) return { status: 'notfound' };
    const examples = [];
    for (const block of wikitext.split(/\n(?=\{\{)/)) {
        if (!/^\{\{(Beispiele|Examples)/i.test(block)) continue;
        for (const line of block.split('\n').slice(1)) {
            const trimmed = line.trim();
            if (!trimmed.startsWith(':') && !trimmed.startsWith('*')) continue;
            const senseMatch = trimmed.match(/^:\[?([0-9]+)/);
            const sense = senseMatch ? parseInt(senseMatch[1], 10) : 1;
            const text = cleanWiki(line);
            if (looksLikeExample(text, word)) examples.push({ text, sense });
        }
    }
    const wortart = wikitext.match(/\{\{Wortart\|([^|}]+)/);
    return { status: 'ok', data: { examples, pos: wortart ? wortart[1] : '', ipa: extractIpa(wikitext), wikitext } };
}

// ---------- translation ----------

function tidyArabic(text) {
    if (!text) return '';
    return String(text).replace(/\s*\/\s*[^\u0600-\u06FF].*$/, '').replace(/\s+/g, ' ').trim();
}

// A translation is only shown when it really came back in Arabic and is not half-English.
export function usableTranslation(arabic, source) {
    const text = String(arabic || '').trim();
    if (!text) return false;
    const arabicLetters = (text.match(/[\u0600-\u06FF]/g) || []).length;
    if (arabicLetters < 2) return false;
    const latin = (text.match(/[A-Za-zÄÖÜäöüß]/g) || []).length;
    if (latin > Math.max(3, text.length * 0.25)) return false;
    if (String(source || '').trim().toLowerCase() === text.toLowerCase()) return false;
    return true;
}

async function translateGoogle(text, from) {
    const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=' + from + '&tl=ar&dt=t&q=' + encodeURIComponent(text);
    const answer = await request(url, 7000);
    if (answer.status !== 'ok' || !answer.data || !answer.data[0]) return '';
    return tidyArabic(answer.data[0].map((part) => (part && part[0]) || '').join(''));
}

async function translateMyMemory(text, from) {
    const url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text) + '&langpair=' + from + '|ar';
    const answer = await request(url, 8000);
    if (answer.status !== 'ok' || !answer.data || !answer.data.responseData) return '';
    return tidyArabic(answer.data.responseData.translatedText);
}

export async function translateToArabic(text, from) {
    const first = await translateGoogle(text, from);
    if (usableTranslation(first, text)) return first;
    const second = await translateMyMemory(text, from);
    if (usableTranslation(second, text)) return second;
    return first && usableTranslation(first, text) ? first : '';
}

// ---------- example sentences ----------

function generatedSentence(word, posKey, lang, index) {
    const de = lang === 'de';
    const frames = de
        ? ['Hier steht das Wort „' + word + '“ in einem Satz.', 'In diesem Beispiel benutzen wir das Wort „' + word + '“.', 'Das Wort „' + word + '“ steht in diesem Satz.']
        : ['Here is the word "' + word + '" in a sentence.', 'This example uses the word "' + word + '".', 'We are looking at the word "' + word + '" here.'];
    // German nouns need an article we do not have, so a German example never guesses one.
    const usage = de
        ? {}
        : { verb: ['I want to ' + word + ' today.', 'We have to ' + word + ' tomorrow.', 'She will ' + word + ' later.'],
            adjective: ['It looks ' + word + ' today.', 'She seems ' + word + ' this morning.', 'The weather is ' + word + ' here.'],
            adverb: ['She speaks ' + word + '.', 'He works ' + word + '.', 'We walk ' + word + ' home.'],
            noun: ['This ' + word + ' is useful.', 'I need the ' + word + '.', 'Here is the ' + word + '.'] };
    const list = usage[posKey] || frames;
    return list[index % list.length];
}

// ---------- main ----------

const cache = {};

export async function lookup(rawWord, lang) {
    const word = String(rawWord || '').trim().replace(/\s+/g, ' ');
    if (!word) return { state: 'empty' };
    const cacheKey = lang + ':' + word.toLowerCase();
    if (cache[cacheKey]) return cache[cacheKey];

    const from = lang === 'de' ? 'de' : 'en';
    const bundled = FALLBACK[from] && FALLBACK[from][word.toLowerCase()];

    // The dictionary work and the Arabic meaning run together.
    const dictionaryWork = (async () => {
        if (lang === 'de') {
            const [wikt, wiki] = await Promise.all([
                wiktionaryDefinition(word, 'de', 'German'),
                wikitextExamples(word, 'de.wiktionary.org'),
            ]);
            let dictionary = wikt.status === 'ok' ? wikt.data : null;
            const wikiData = wiki.status === 'ok' ? wiki.data : null;
            let germanForms = [];
            if (wikiData) {
                const tagged = (wikiData.examples || []).map((item) => ({ text: item.text, pos: wikiData.pos || '', sense: item.sense }));
                if (wikiData.wikitext) germanForms = parseGermanForms(wikiData.wikitext);
                if (dictionary) {
                    dictionary.examples = (dictionary.examples || []).concat(tagged);
                    if (!dictionary.phonetic && wikiData.ipa) dictionary.phonetic = wikiData.ipa;
                } else if (wikiData.pos || tagged.length) {
                    dictionary = { posList: wikiData.pos ? [wikiData.pos] : [], definition: '', examples: tagged, phonetic: wikiData.ipa || '', source: 'ويكشنري ألماني' };
                }
            }
            const unreachable = wikt.status === 'error' && wiki.status === 'error';
            return { dictionary, unreachable, forms: germanForms };
        }
        const [api, wikt] = await Promise.all([
            dictionaryApiEnglish(word),
            wiktionaryDefinition(word, 'en', 'English'),
        ]);
        const wiki = await wikitextExamples(word, 'en.wiktionary.org');
        const wikiData = wiki.status === 'ok' ? wiki.data : null;
        const wikitext = wikiData && wikiData.wikitext ? wikiData.wikitext : '';
        let dictionary = null;
        if (api.status === 'ok') {
            dictionary = api.data;
            if (wikt.status === 'ok' && wikt.data.examples.length) dictionary.examples = (dictionary.examples || []).concat(wikt.data.examples);
            if (wikt.status === 'ok' && !dictionary.definition) dictionary.definition = wikt.data.definition;
        } else if (wikt.status === 'ok') {
            dictionary = wikt.data;
        } else if (wikitext) {
            // Last resort: the English Wiktionary page itself still tells us the part of speech and the first sense.
            const templates = [['en-verb', 'Verb'], ['en-noun', 'Noun'], ['en-adj', 'Adjective'], ['en-adv', 'Adverb']];
            const found = [];
            for (const pair of templates) if (wikitext.indexOf('{{' + pair[0]) !== -1) found.push(pair[1]);
            const definitionLine = (wikitext.split('\n').find((line) => /^# [^:*]/.test(line)) || '').replace(/^#\s*/, '');
            if (found.length) {
                dictionary = { posList: found, definition: cleanWiki(definitionLine), examples: [], phonetic: '', source: 'ويكشنري' };
            }
        }
        return { dictionary, unreachable: api.status === 'error' && wikt.status === 'error', wikitext };
    })();

    const wordArabicWork = bundled ? Promise.resolve(bundled.ar) : translateToArabic(word, from);

    const [dictionaryResult, wordArabic] = await Promise.all([dictionaryWork, wordArabicWork]);
    const dictionary = dictionaryResult.dictionary;
    const notes = [];

    if (!dictionary && !bundled) {
        const answer = { state: dictionaryResult.unreachable ? 'error' : 'notfound', word, lang };
        if (!dictionaryResult.unreachable) cache[cacheKey] = answer;
        return answer;
    }

    let posRaw = '';
    let posKey = '';
    if (dictionary && dictionary.posList && dictionary.posList.length) {
        const counts = dictionary.posCounts || {};
        let best = dictionary.posList[0];
        let bestScore = -1;
        dictionary.posList.forEach((pos, index) => {
            const score = (counts[pos] || 0) + (index === 0 ? 2 : 0);
            if (score > bestScore) { bestScore = score; best = pos; }
        });
        dictionary.posList = [best].concat(dictionary.posList.filter((pos) => pos !== best));
        posRaw = dictionary.posList.slice(0, 2).join(' / ');
        posKey = String(best || '').toLowerCase();
    } else if (bundled) {
        posKey = bundled.pos;
        posRaw = bundled.pos;
    }

    const posParts = [];
    if (dictionary && dictionary.posList) {
        for (const item of dictionary.posList) {
            const ar = posArabic(item) || posArabicFromGerman(item);
            if (ar && posParts.indexOf(ar) === -1) posParts.push(ar);
        }
    }
    if (!posParts.length && bundled) posParts.push(posArabic(bundled.pos));
    const pos = posParts[0] || '';
    const posAlso = posParts.slice(1, 3);
    if (dictionary && !pos) notes.push('القاموس بيقول إن نوع الكلمة ' + posRaw + '، وماعنديش ترجمته بالعربي.');

    const shortSense = (text) => {
        let out = String(text || '').replace(/^\([^)]*\)\s*/, '');
        out = out.split(/[;:]/)[0];
        if (out.length > 70) out = out.split(',')[0];
        if (out.length > 70) out = out.slice(0, 70).replace(/\s+\S*$/, '');
        return out.trim();
    };
    const sensePositions = dictionary && dictionary.posList ? dictionary.posList.slice(0, 2) : [];
    const senseMeanings = await Promise.all(sensePositions.map(async (pos) => {
        const raw = dictionary && dictionary.senseDefs ? dictionary.senseDefs[pos] : '';
        const short = raw ? shortSense(raw) : '';
        const meaning = short ? await translateToArabic(short, from) : '';
        return { posAr: posArabic(pos) || posArabicFromGerman(pos), meaning: usableTranslation(meaning, short) ? meaning : '' };
    }));
    const senses = senseMeanings.filter((item) => item.meaning);
    let arabic = bundled ? bundled.ar : (senses.length ? senses[0].meaning : wordArabic);
    if (!arabic) notes.push('الترجمة مش متاحة دلوقتي، جرّب تاني بعد شوية.');

    // Rank the dictionary examples: the sense and part of speech we show first, then everyday short sentences.
    const primaryPos = dictionary && dictionary.posList && dictionary.posList.length ? String(dictionary.posList[0]).toLowerCase() : '';
    const seen = {};
    const candidates = (dictionary ? dictionary.examples || [] : [])
        .map((item) => {
            const raw = typeof item === 'string' ? { text: item, pos: '', sense: 1 } : item;
            const text = String(raw.text || '').trim();
            const samePos = primaryPos && String(raw.pos || '').toLowerCase() === primaryPos;
            const sense = raw.sense || 1;
            return { text, score: (samePos ? 0 : 200) + (sense === 1 ? 0 : 120) + everydayScore(text, lang) };
        })
        .filter((item) => isCleanSentence(item.text, lang))
        .filter((item) => plainSentence(item.text, lang))
        .filter((item) => {
            const key = item.text.toLowerCase();
            if (seen[key]) return false;
            seen[key] = true;
            return true;
        })
        .sort((a, b) => a.score - b.score)
        .slice(0, 8);

    // Translate a few more than we need, so a broken translation can be swapped for a clean one.
    const spare = bundled && bundled.s ? bundled.s.slice() : [];
    // Our own short, literal sentences come first for the common words: they translate cleanly.
    const pool = [];
    for (const text of spare) {
        if (pool.length >= 3) break;
        pool.push({ text, source: 'bundled' });
    }
    for (const item of candidates) {
        if (pool.length >= 8) break;
        if (pool.some((existing) => isDuplicate(existing.text, item.text))) continue;
        pool.push({ text: item.text, source: 'dictionary' });
    }
    for (let index = 0; pool.length < 7 && index < 9; index++) {
        const text = generatedSentence(word, posKey, lang, index);
        if (pool.some((item) => isDuplicate(item.text, text))) continue;
        pool.push({ text, source: 'generated' });
    }

    const poolTranslations = await Promise.all(pool.map((item) => translateToArabic(item.text, from)));
    const rejected = [];
    pool.forEach((item, index) => {
        const arabic = poolTranslations[index];
        if (!arabic) return;
        if (faithfulArabic(arabic, item.text, lang)) item.arabic = arabic;
        else rejected.push({ text: item.text, arabic });
    });

    // Three sentences that are actually different: a translated one is preferred, a repeat never gets in.
    const chosen = [];
    for (const wantArabic of [true, false]) {
        for (const item of pool) {
            if (chosen.length === 3) break;
            if (chosen.indexOf(item) !== -1) continue;
            if (wantArabic && !item.arabic) continue;
            if (chosen.some((picked) => isDuplicate(picked.text, item.text))) continue;
            chosen.push(item);
        }
    }

    const answer = {
        state: 'ok',
        word,
        lang,
        arabic,
        senses,
        pos,
        posAlso,
        forms: dictionaryResult.forms || (dictionaryResult.wikitext ? parseEnglishForms(dictionaryResult.wikitext, word, posKey) : []),
        posRaw,
        phonetic: (dictionary && dictionary.phonetic) || '',
        definition: (dictionary && dictionary.definition) || (bundled ? bundled.def : ''),
        sentences: chosen.slice(0, 3),
        source: dictionary ? dictionary.source : 'قائمة الكلمات المحفوظة',
        dictionaryFound: Boolean(dictionary),
        rejected,
        notes,
    };
    cache[cacheKey] = answer;
    return answer;
}
