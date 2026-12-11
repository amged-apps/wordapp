import { lookup } from './engine.js';
import { SUGGESTIONS } from './words.js';

const SOURCE_LABEL = {
    dictionary: 'من القاموس',
    bundled: 'جملة من قائمتنا',
    generated: 'جملة توضيحية من عندنا',
};

const state = { lang: 'en', status: 'idle', result: null };

const $ = (id) => document.getElementById(id);
const input = $('word');
const out = $('out');
const chips = $('chips');
const label = $('word-label');

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
}

function pickVoice(lang) {
    if (!window.speechSynthesis) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    const wanted = lang === 'de' ? ['de-de', 'de-at', 'de-ch', 'de'] : ['en-gb', 'en-us', 'en-au', 'en'];
    for (const prefix of wanted) {
        const found = voices.find((voice) => String(voice.lang || '').replace('_', '-').toLowerCase().indexOf(prefix) === 0);
        if (found) return found;
    }
    return null;
}

function speak(text, lang) {
    if (!window.speechSynthesis) {
        showNote('الصوت', 'المتصفح ده مابيدعمش النطق، فمش هينفع يقرا الكلمة.', true);
        return;
    }
    const voice = pickVoice(lang);
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang === 'de' ? 'de-DE' : 'en-GB';
    utterance.rate = lang === 'de' ? 0.85 : 0.9;
    if (voice) utterance.voice = voice;
    window.__lastSpeech = { text, lang: utterance.lang, voice: voice ? voice.name : null };
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
    if (!voice) {
        showNote('الصوت', lang === 'de'
            ? 'الجهاز ده ماعندهوش صوت ألماني في المتصفح، فالكلمة هتتقرا بالصوت الافتراضي وممكن تنطقها غلط.'
            : 'الجهاز ده ماعندهوش صوت إنجليزي في المتصفح، فالكلمة هتتقرا بالصوت الافتراضي وممكن تنطقها غلط.');
    }
}

let noteSlot = null;

function showNote(title, text, problem) {
    if (!noteSlot) {
        noteSlot = el('div', 'note' + (problem ? ' problem' : ''));
        noteSlot.appendChild(el('strong', null, title));
        const body = el('span');
        noteSlot.appendChild(body);
        noteSlot.dataset.body = '1';
        out.insertBefore(noteSlot, out.firstChild);
    }
    noteSlot.className = 'note' + (problem ? ' problem' : '');
    noteSlot.querySelector('strong').textContent = title;
    noteSlot.lastChild.textContent = text;
}

function clearNote() {
    if (noteSlot && noteSlot.parentNode) noteSlot.parentNode.removeChild(noteSlot);
    noteSlot = null;
}

function renderChips() {
    chips.innerHTML = '';
    if (state.status === 'ok') return;
    chips.appendChild(el('span', 'chips-label', 'جرّب:'));
    for (const word of SUGGESTIONS[state.lang]) {
        const button = el('button', 'chip', word);
        button.type = 'button';
        button.dir = 'ltr';
        button.addEventListener('click', () => run(word));
        chips.appendChild(button);
    }
}

function render() {
    out.innerHTML = '';
    noteSlot = null;
    renderChips();

    if (state.status === 'loading') {
        out.appendChild(el('p', 'definition', 'بندوّر على الكلمة في القاموس...'));
        return;
    }

    const result = state.result;
    if (!result) return;

    if (state.status === 'notfound') {
        const note = el('div', 'note');
        note.appendChild(el('strong', null, 'مالقيتش الكلمة دي'));
        note.appendChild(el('span', null, 'القاموس مارجعش نتيجة للكلمة «' + result.word + '». اتأكد من الحروف، أو جرّب كلمة تانية. أنا مابخترعش معنى لما الكلمة مش موجودة.'));
        out.appendChild(note);
        return;
    }

    if (state.status === 'error') {
        const note = el('div', 'note');
        note.appendChild(el('strong', null, 'مش قادر أوصل للقاموس'));
        note.appendChild(el('span', null, 'القاموس مش راضي يرد دلوقتي، فمش هقولك معنى مش متأكد منه. جرّب تاني بعد شوية.'));
        out.appendChild(note);
        const retry = el('button', 'say', 'جرّب تاني');
        retry.type = 'button';
        retry.addEventListener('click', () => run(result.word));
        out.appendChild(retry);
        return;
    }

    out.appendChild(el('h2', null, 'النتيجة'));

    const wordBlock = el('div', 'block blue');
    wordBlock.appendChild(el('span', 'block-label', 'الكلمة'));
    const row = el('div', 'word-row');
    const word = el('span', 'word-text', result.word);
    word.dir = 'ltr';
    word.lang = result.lang;
    row.appendChild(word);
    if (result.phonetic) {
        const phonetic = el('span', 'phonetic', result.phonetic);
        phonetic.dir = 'ltr';
        row.appendChild(phonetic);
    }
    const sayWord = el('button', 'say', 'اسمع الكلمة');
    sayWord.type = 'button';
    sayWord.addEventListener('click', () => speak(result.word, result.lang));
    row.appendChild(sayWord);
    wordBlock.appendChild(row);
    out.appendChild(wordBlock);

    const meaning = el('div', 'block green');
    meaning.appendChild(el('span', 'block-label', 'المعنى بالعربي'));
    if (result.senses && result.senses.length) {
        result.senses.forEach((sense, index) => {
            const line = el('div', 'sense');
            if (result.senses.length > 1) line.appendChild(el('span', 'sense-pos', sense.posAr));
            line.appendChild(el('span', index === 0 ? 'block-value' : 'sense-value', sense.meaning));
            meaning.appendChild(line);
        });
    } else {
        meaning.appendChild(el('span', 'block-value', result.arabic || 'مش متاح دلوقتي'));
    }
    out.appendChild(meaning);

    const kind = el('div', 'block red');
    kind.appendChild(el('span', 'block-label', 'نوع الكلمة'));
    kind.appendChild(el('span', 'block-value', result.pos || 'مش واضح من القاموس'));
    if (result.posAlso && result.posAlso.length) {
        kind.appendChild(el('span', 'block-note', 'وبيتستخدم كمان كـ' + result.posAlso.join(' أو ')));
    }
    out.appendChild(kind);

    if (result.dictionaryFound === false) {
        const offlineNote = el('div', 'note');
        offlineNote.appendChild(el('strong', null, 'مفيش نت دلوقتي'));
        offlineNote.appendChild(el('span', null, 'الكلمة دي من قائمة الكلمات المحفوظة جوه التطبيق. الترجمة والجمل من القاموس محتاجة إنترنت.')));
        out.appendChild(offlineNote);
    }

    if (result.forms && result.forms.length) {
        const formsBlock = el('div', 'block purple');
        formsBlock.appendChild(el('span', 'block-label', 'صيغ الكلمة'));
        const list = el('div', 'form-list');
        for (const form of result.forms) {
            const row = el('div', 'form');
            row.appendChild(el('span', 'form-label', form.label));
            const value = el('span', 'form-value', form.value);
            value.dir = 'ltr';
            value.lang = result.lang;
            row.appendChild(value);
            if (form.source === 'derived') row.appendChild(el('span', 'form-tag', 'بالقاعدة'));
            list.appendChild(row);
        }
        formsBlock.appendChild(list);
        out.appendChild(formsBlock);
    }

    if (result.definition) {
        const definition = el('p', 'definition');
        definition.className = 'block grey';
        definition.appendChild(el('span', 'block-label', result.lang === 'de' ? 'تعريف القاموس (بالإنجليزي)' : 'تعريف القاموس'));
        const body = el('span', 'def', result.definition);
        body.dir = result.lang === 'de' ? 'ltr' : 'ltr';
        body.lang = result.lang === 'de' ? 'en' : result.lang;
        definition.appendChild(body);
        out.appendChild(definition);
    }

    const sentenceBlock = el('div', 'block teal');
    sentenceBlock.appendChild(el('span', 'block-label', 'تلات جمل'));
    const sentences = el('div', 'sentences');
    sentenceBlock.appendChild(sentences);
    for (const sentence of result.sentences) {
        const block = el('div', 'sentence');
        const text = el('div', 'sentence-text', sentence.text);
        text.dir = 'ltr';
        text.lang = result.lang;
        block.appendChild(text);
        if (sentence.arabic) block.appendChild(el('div', 'sentence-ar', sentence.arabic));
        const foot = el('div', 'sentence-foot');
        foot.appendChild(el('span', 'sentence-tag', SOURCE_LABEL[sentence.source] || 'مثال'));
        const say = el('button', 'say-sentence', 'اسمع الجملة');
        say.type = 'button';
        say.addEventListener('click', () => speak(sentence.text, result.lang));
        foot.appendChild(say);
        block.appendChild(foot);
        sentences.appendChild(block);
    }
    out.appendChild(sentenceBlock);

    if (result.notes && result.notes.length) {
        const note = el('div', 'note');
        note.appendChild(el('strong', null, 'ملاحظات'));
        const list = el('ul', 'notes-list');
        for (const line of result.notes) list.appendChild(el('li', null, line));
        note.appendChild(list);
        out.appendChild(note);
    }
}

async function run(word) {
    const value = String(word === undefined ? input.value : word).trim();
    if (!value) {
        input.focus();
        return;
    }
    input.value = value;
    state.status = 'loading';
    state.result = null;
    render();
    const answer = await lookup(value, state.lang);
    state.result = answer;
    state.status = answer.state === 'ok' ? 'ok' : answer.state;
    render();
}

function setLang(lang) {
    state.lang = lang;
    state.status = 'idle';
    state.result = null;
    input.value = '';
    label.textContent = lang === 'de' ? 'اكتب الكلمة بالألماني' : 'اكتب الكلمة بالإنجليزي';
    input.placeholder = lang === 'de' ? 'Buch' : 'book';
    for (const button of document.querySelectorAll('.lang')) {
        button.classList.toggle('is-on', button.dataset.lang === lang);
    }
    render();
}

for (const button of document.querySelectorAll('.lang')) {
    button.addEventListener('click', () => setLang(button.dataset.lang));
}

$('go').addEventListener('click', () => run());
input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
        event.preventDefault();
        run();
    }
});

setLang('en');

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch(() => {});
    });
}
