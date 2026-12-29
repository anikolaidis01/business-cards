// Reads a business card on the phone itself: text, QR codes, and which piece of text is the name, phone and so on.
// Loaded only when a card is imported. Nothing is uploaded.
const OCR = new URL('../vendor/ocr/', import.meta.url).href;

/* ---------- Text ---------- */

let engine;
export function warmUp() {
  engine ??= (async () => {
    const { default: T } = await import('../vendor/ocr/tesseract.js');
    const w = await T.createWorker(['eng', 'ell'], 1, { workerPath: OCR + 'worker.js', corePath: OCR + 'tesseract-core-simd-lstm.js',
      langPath: OCR.slice(0, -1), workerBlobURL: false, cacheMethod: 'none', errorHandler: () => {} });
    return w;
  })().catch(e => { engine = null; throw e; });
  return engine;
}

function sized(src, long) {
  const k = long / Math.max(src.width, src.height), cv = document.createElement('canvas');
  cv.width = Math.round(src.width * k); cv.height = Math.round(src.height * k);
  const ctx = cv.getContext('2d'); ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, cv.width, cv.height);
  return cv;
}
const latinIn = s => (s.match(/[a-z]/gi) || []).length, greekIn = s => (s.match(/\p{Script=Greek}/gu) || []).length;
const TWINS = { A: 'Α', B: 'Β', E: 'Ε', Z: 'Ζ', H: 'Η', I: 'Ι', K: 'Κ', M: 'Μ', N: 'Ν', O: 'Ο', P: 'Ρ', T: 'Τ', Y: 'Υ', X: 'Χ', o: 'ο', v: 'ν', u: 'υ' };

async function ocr(cv, mode = '3') {
  const w = await warmUp(), picture = sized(cv, 1600);
  await w.setParameters({ tessedit_pageseg_mode: mode });
  const lines = await pass(w, picture);
  // The two alphabets share many shapes, so some lines come out in the wrong one or half and half. Read those again in one alphabet.
  const anyGreek = lines.some(l => greekIn(l.text) > 3);
  const doubtful = lines.filter(l => latinIn(l.text) && !/@|\.\w{2,}/.test(l.text) && (greekIn(l.text) || (anyGreek && l.conf < 60)));
  if (doubtful.length) {
    const only = async langs => { await w.reinitialize(langs); await w.setParameters({ tessedit_pageseg_mode: mode }); };
    try {
      await only(['eng']); const english = await pass(w, picture);
      await only(['ell']); const greek = await pass(w, picture);
      for (const l of doubtful) {
        const at = list => list.find(e => Math.abs(e.y - l.y) < l.size && Math.abs(e.x - l.x) < l.size * 2) || { conf: 0 };
        const e = at(english), g = at(greek);
        if (e.conf > 60 && e.conf > g.conf) l.text = e.text;
        else if (g.conf > 40 && g.conf > l.conf) l.text = g.text;
        else if (greekIn(l.text) > latinIn(l.text)) l.text = l.text.replace(/(?<![a-z])[ABEZHIKMNOPTYXovu](?![a-z])/g, c => TWINS[c]);
      }
    } finally { await only(['eng', 'ell']); }
  }
  return lines;
}
async function pass(w, picture) {
  const { data } = await w.recognize(picture, {}, { blocks: true });
  return (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines)).flatMap(columns).map(all => {
    const heights = all.map(w => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b);
    // Logos and rules next to text get read as stray marks such as "6»)": trim them off the ends.
    const words = [...all], stray = w => w && words.length > 1 && w.text.length < 5 && !/@|\d{3}/.test(w.text) && (w.confidence < 45 || !/[\p{L}\p{N}&+(]/u.test(w.text) || /^\W*\w\W{2,}$/.test(w.text));
    while (stray(words[0])) words.shift();
    while (stray(words.at(-1))) words.pop();
    const box = { x0: Math.min(...all.map(w => w.bbox.x0)), x1: Math.max(...all.map(w => w.bbox.x1)), y0: Math.min(...all.map(w => w.bbox.y0)), y1: Math.max(...all.map(w => w.bbox.y1)) };
    const text = words.map(w => w.text).join(' ').replace(/\sδι\s/g, ' & ').trim(); // a Greek & is often read as δι
    return { text, conf: words.reduce((n, w) => n + w.confidence, 0) / words.length, size: heights[heights.length >> 1] || 0, x: box.x0, y: box.y0,
      upright: text.length < 5 || box.x1 - box.x0 > box.y1 - box.y0 };
  }).filter(l => l.text);
}
/** Text set side by side is read as one line. Split it wherever there is a wide gap. */
function columns(line) {
  const out = []; let last = null;
  const tall = line.words.map(w => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b)[line.words.length >> 1] || 1;
  for (const w of line.words) {
    if (!last || w.bbox.x0 - last.bbox.x1 > tall * 2.5) out.push([]);
    out.at(-1).push(w); last = w;
  }
  return out;
}
/** How much of the result looks like real text. Sideways cards score close to zero. */
const legible = lines => lines.reduce((n, l) => n + (l.conf > 60 ? (l.text.match(/[\p{L}\p{N}]/gu) || []).length : 0), 0);

/** Reads one side: its text, any QR code, and how many quarter turns put it upright if it is sideways. */
export async function readSide(cv, rotate) {
  const { code, plain } = await readQr(cv);
  return { code, ...await readText(plain, rotate) };
}
async function readText(cv, rotate) {
  let best = { lines: await ocr(cv), turns: 0 }, score = legible(best.lines);
  if (score < 25) { // little or nothing found: look for scattered pieces of text instead of neat blocks
    const lines = await ocr(cv, '11'); if (legible(lines) > score) { best.lines = lines; score = legible(lines); }
  }
  const sideways = best.lines.filter(l => !l.upright).length > best.lines.length / 2;
  if (sideways) score = 0;
  if (score < 25) {
    let turned = cv;
    for (let turns = 1; turns < 4; turns++) {
      turned = rotate(turned);
      if (sideways && turns === 2) continue;
      const lines = await ocr(turned), s = lines.filter(l => l.upright).length > lines.length / 2 ? legible(lines) : 0;
      if (s > score * 1.5 && s > 12) { best = { lines, turns }; score = s; }
    }
  }
  return best;
}

let qrLib;
/** Reads a printed QR code and returns the picture with the code painted over, because its pattern confuses the text reader. */
async function readQr(cv) {
  qrLib ??= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/jsqr.js', import.meta.url).href; s.onload = () => res(window.jsQR); s.onerror = rej;
    document.head.append(s);
  });
  const jsQR = await qrLib.catch(() => { qrLib = null; });
  if (!jsQR) return { code: '', plain: cv };
  for (const long of [1600, 900]) {
    const c = sized(cv, long), hit = jsQR(c.getContext('2d').getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    if (!hit?.binaryData?.length) continue;
    const l = hit.location, at = [l.topLeftCorner, l.topRightCorner, l.bottomRightCorner, l.bottomLeftCorner];
    const mx = at.reduce((s, q) => s + q.x, 0) / 4, my = at.reduce((s, q) => s + q.y, 0) / 4, ctx = c.getContext('2d');
    const out = at.map(q => [mx + (q.x - mx) * 1.08, my + (q.y - my) * 1.08]);
    const [r, g, b] = ctx.getImageData(Math.max(0, Math.min(c.width - 1, out[0][0])), Math.max(0, Math.min(c.height - 1, out[0][1])), 1, 1).data;
    ctx.fillStyle = `rgb(${r},${g},${b})`; ctx.beginPath(); out.forEach(([x, y]) => ctx.lineTo(x, y)); ctx.fill();
    return { code: new TextDecoder().decode(Uint8Array.from(hit.binaryData)).trim(), plain: c };
  }
  return { code: '', plain: cv };
}

/** Text stored in a PDF is exact, so it wins; what was read from the picture only adds words the PDF drew as shapes. */
export function mergeLines(exact, seen) {
  const key = s => fold(s).replace(/[^\p{L}\p{N}]/gu, ''), known = exact.map(l => key(l.text)).join('|');
  const pieces = s => { const k = key(s), out = []; for (let i = 0; i + 4 <= k.length; i++) out.push(k.slice(i, i + 4)); return out; };
  return [...exact, ...seen.filter(l => {
    const p = pieces(l.text);
    return p.length && p.filter(x => known.includes(x)).length / p.length < .4;
  })].sort((a, b) => a.y - b.y || a.x - b.x);
}

/* ---------- Working out what each line is ---------- */

const fold = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ς/g, 'σ');
const has = words => { const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${fold(words)})(?![\\p{L}\\p{N}])`, 'u'); return s => re.test(fold(s)); };

const isTitle = has('founder|co-?founder|owner|director|manager|president|vice president|chairman|chair(?:woman|person)?|partner|associate|principal|head|lead|chief|ceo|cto|cfo|coo|cmo|officer|executive|consultant|advis[eo]r|specialist|expert|analyst|engineer|developer|programmer|architect|designer|artist|illustrator|photographer|videographer|filmmaker|producer|editor|writer|author|journalist|translator|interpreter|lawyer|attorney|solicitor|barrister|advocate|notary|paralegal|accountant|auditor|bookkeeper|broker|agent|realtor|estate agent|sales(?:person|man|woman)?|representative|marketer|strategist|planner|coordinator|administrator|assistant|secretary|receptionist|supervisor|technician|mechanic|electrician|plumber|carpenter|builder|contractor|painter|decorator|gardener|landscaper|chef|baker|barista|sommelier|caterer|florist|stylist|hairdresser|barber|beautician|therapist|psychologist|psychotherapist|counsellor|counselor|coach|trainer|instructor|teacher|tutor|professor|lecturer|researcher|scientist|doctor|physician|surgeon|dentist|orthodontist|nurse|midwife|pharmacist|optician|physiotherapist|osteopath|nutritionist|dietitian|veterinarian|vet|curator|musician|dj|singer|dancer|actor|model|driver|pilot|captain|freelance[r]?|entrepreneur|investor|creator|tax|surveyor|valuer|inspector|guide|host|'
  + 'ιδρυτησ|ιδρυτρια|ιδιοκτητησ|ιδιοκτητρια|διευθυντησ|διευθυντρια|διευθυνων συμβουλοσ|συμβουλοσ|προεδροσ|αντιπροεδροσ|υπευθυνοσ|υπευθυνη|συνεργατησ|συνεταιροσ|δικηγοροσ|λογιστησ|λογιστρια|ελεγκτησ|μηχανικοσ|αρχιτεκτονασ|αρχιτεκτων|σχεδιαστησ|σχεδιαστρια|γραφιστασ|γραφιστρια|φωτογραφοσ|δημοσιογραφοσ|μεταφραστησ|μεταφραστρια|ιατροσ|γιατροσ|χειρουργοσ|οδοντιατροσ|φαρμακοποιοσ|νοσηλευτησ|νοσηλευτρια|ψυχολογοσ|ψυχοθεραπευτησ|ψυχοθεραπευτρια|φυσικοθεραπευτησ|φυσικοθεραπευτρια|διατροφολογοσ|διαιτολογοσ|κτηνιατροσ|καθηγητησ|καθηγητρια|δασκαλοσ|δασκαλα|εκπαιδευτησ|γυμναστησ|γυμναστρια|προπονητησ|κομμωτησ|κομμωτρια|αισθητικοσ|μαγειρασ|σεφ|ανθοπωλησ|ηλεκτρολογοσ|υδραυλικοσ|τεχνικοσ|κτηματομεσιτησ|μεσιτησ|πωλητησ|πωλητρια|ασφαλιστησ|συμβολαιογραφοσ|προγραμματιστησ|προγραμματιστρια');
const isCompany = has('ltd|limited|llc|l\\.l\\.c\\.?|llp|plc|inc|incorporated|corp|corporation|company|co|gmbh|ag|bv|srl|sarl|sa|pty|group|holdings?|partners|associates|studios?|agency|consulting|consultants|consultancy|solutions|services|systems|technologies|properties|real estate|estates|accounting|clinic|salon|bakery|restaurant|cafe|hotel|gallery|museum|foundation|institute|academy|school|university|college|bank|insurance|logistics|construction|constructions|developers|enterprises|industries|trading|media|productions|law firm|law office|boutique|shop|store|gym|pharmacy|'
  + 'επε|δεπε|αε|α\\.ε\\.?|οε|ο\\.ε\\.?|εε|ε\\.ε\\.?|ικε|ι\\.κ\\.ε\\.?|λτδ|εταιρεια|εταιρια|ομιλοσ|συνεργατεσ|υιοι|αφοι|γραφειο|φωτογραφειο|στουντιο|κλινικη|ιατρειο|οδοντιατρειο|φαρμακειο|ξενοδοχειο|εστιατοριο|καφε|αρτοποιειο|ανθοπωλειο|κομμωτηριο|σχολη|σχολειο|φροντιστηριο|μουσειο|ιδρυμα|τραπεζα|κατασκευαστικη|κατασκευεσ|μεσιτικο|καταστημα');
const isStreet = has('street|st|str|avenue|ave|av|road|rd|lane|ln|drive|dr|boulevard|blvd|square|sq|court|place|parade|terrace|close|crescent|highway|hwy|way|building|bldg|suite|ste|floor|unit|office \\d+|flat|apt|p\\.? ?o\\.? ?box|οδοσ|οδ|λεωφοροσ|λεωφ|πλατεια|πλ|οροφοσ|γραφειο \\d+|τ\\.? ?κ\\.?|τ\\.? ?θ\\.?');
const isPlace = has('cyprus|greece|united kingdom|uk|england|scotland|wales|ireland|usa|united states|canada|australia|germany|france|italy|spain|netherlands|belgium|switzerland|austria|portugal|malta|uae|dubai|israel|lebanon|romania|bulgaria|poland|sweden|norway|denmark|finland|india|singapore|nicosia|lefkosia|limassol|lemesos|larnaca|larnaka|paphos|pafos|athens|thessaloniki|london|manchester|dublin|new york|paris|berlin|'
  + 'κυπροσ|ελλαδα|ελλασ|λευκωσια|λεμεσοσ|λαρνακα|παφοσ|αμμοχωστοσ|αθηνα|θεσσαλονικη|πατρα|πειραιασ|ηρακλειο|λαρισα|βολοσ');
const LABELS = has('m|mob|mobile|cell|c|t|tel|telephone|phone|p|office|direct|d|o|w|f|fax|e|email|e-mail|mail|web|website|www|site|a|address|add|whatsapp|viber|instagram|insta|ig|facebook|fb|linkedin|tiktok|vat|reg|κ|κιν|κινητο|τ|τηλ|τηλεφωνο|φαξ|φ|διευθυνση|ιστοσελιδα|γρ|ε|β|η');
const TLD = 'com|net|org|io|co|uk|cy|gr|eu|app|dev|ai|me|us|ca|au|nz|de|fr|it|es|pt|nl|be|ch|at|ie|se|no|dk|fi|pl|ro|bg|tr|il|ae|in|sg|hk|za|br|mx|tv|cc|info|biz|shop|store|studio|design|agency|online|site|tech|pro|law|legal|media|art|photo|photography|photos|gallery|travel|health|clinic|care|coffee|restaurant|cafe|bar|fitness|fit|yoga|beauty|salon|events|group|company|consulting|solutions|services|digital|cloud|world|live|life|house|homes|estate|properties|london|nyc|edu|gov|museum';
const FREE_MAIL = /^(gmail|googlemail|hotmail|outlook|live|yahoo|ymail|icloud|me|mac|aol|gmx|proton|protonmail|cytanet|otenet|forthnet)$/;
const CREDENTIALS = /[,\s]+((?:CPA|MD|M\.D\.|PhD|Ph\.D\.?|MBA|MSc|BSc|MA|BA|LLM|LLB|JD|Esq\.?|ACCA|FCCA|ACA|CFA|DDS|DMD|RN|PMP|CEng|MEng|RIBA|MRICS|FRICS)(?:[,\s]+(?:CPA|MD|PhD|MBA|MSc|BSc|MA|BA|LLM|LLB|ACCA|FCCA|ACA|CFA|PMP))*)$/;

const alnum = s => latin(fold(s).replace(/\s?&\s?|\sκαι\s/g, 'and')).replace(/[^a-z0-9]/g, '');
/** Greek to Latin the way people write email addresses, so Μαρία matches maria@. */
function latin(s) {
  return s.replace(/ου/g, 'ou').replace(/αι/g, 'ai').replace(/ει/g, 'ei').replace(/οι/g, 'oi').replace(/μπ/g, 'b').replace(/ντ/g, 'nt').replace(/γγ/g, 'gg')
    .replace(/[α-ω]/g, c => ({ α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o' })[c] || c);
}
const letters = s => (s.match(/\p{L}/gu) || []).length;
const capitalised = w => /^\p{Lu}/u.test(w);
const properCase = s => letters(s) > 3 && s === s.toUpperCase()
  ? s.toLowerCase().replace(/(^|[\s'’.-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\bMc(\p{L})/gu, (_, a) => 'Mc' + a.toUpperCase()) : s;

/** Turns the lines on a card into fields. */
export function sortOut(lines, codes = []) {
  const out = {}, set = (k, v) => { if (v && !out[k]) out[k] = v.trim(); };
  for (const code of codes) Object.entries(fromCode(code)).forEach(([k, v]) => set(k, v));

  const phones = [], rest = [], address = [];
  // "sam @firm.com" is an email with a stray gap when firm.com is also the website; otherwise it is a social handle.
  const sites = lines.map(l => l.text.toLowerCase().match(/(?:www\.|https?:\/\/)([\w.-]+\.[a-z]{2,})/)?.[1]).filter(Boolean);
  lines = lines.map(l => ({ ...l, text: l.text.replace(/([\w.+-]{2,})\s@\s?([\w-]+(?:\.[\w-]+)*\.[a-z]{2,})/gi, (m, a, d) =>
    sites.includes(d.toLowerCase()) || /^(com|net|org|gr|cy|uk|eu)$/i.test(d.split('.').pop()) ? a + '@' + d : m) }));
  const mails = lines.flatMap(l => tidyMail(l.text).match(MAIL) || []).map(m => m.toLowerCase());
  const mailDomain = mails[0]?.split('@')[1] || '';
  set('email', mails[0]);
  const SITE = new RegExp(`(?<![\\w@.-])(?:https?:\\/\\/\\S+|www\\.\\s?[a-z0-9][\\w.-]*\\.[a-z]{2,}(?:\\/[\\w./%-]*)?|[a-z0-9][a-z0-9-]*(?:\\.[a-z0-9-]+)*\\.(?:${TLD})(?![\\w.])(?:\\/[\\w./%@-]*)?${mailDomain ? '|' + mailDomain.replace(/[.]/g, '\\.') : ''})`, 'gi');

  lines.forEach((line, i) => {
    let t = tidyMail(line.text).replace(MAIL, '  ');
    t = t.replace(SITE, m => {
      const url = m.replace(/\s/g, '').replace(/[.,;]+$/, '');
      if (/^(?!www|http)[^/]*[A-Z]/.test(url) && !/^[A-Z0-9.-]+$/.test(url) && url.split('.').length === 2 && /^[A-Z]/.test(url.split('.')[1])) return m; // "Dr.Me", not a site
      const s = url.toLowerCase().match(/(instagram|linkedin|facebook|fb|tiktok|wa)\.(?:com|me)\/(.+)/);
      if (s?.[1] === 'wa') set('whatsapp', '+' + s[2].replace(/\D/g, ''));
      else if (s) set(s[1] === 'fb' ? 'facebook' : s[1], s[1] === 'linkedin' ? url.replace(/^https?:\/\/(www\.)?/i, '') : s[2].replace(/^@|\/$/g, ''));
      else set('website', url.toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, ''));
      return '  ';
    });
    const label = fold(line.text);
    const net = /tik ?tok/.test(label) ? 'tiktok' : /facebook|(?<!\p{L})fb(?!\p{L})/u.test(label) ? 'facebook' : /linked ?in/.test(label) ? 'linkedin' : 'instagram';
    t = t.replace(/(?<![\p{L}\p{N}])@\s?([\w.]{3,30})/gu, (_, name) => { set(net, name.replace(/\.$/, '')); return '  '; });
    t = t.replace(/(?<!\p{L})(?:instagram|insta|ig|facebook|fb|linked ?in|tik ?tok)\s*[:/]\s*([\w. -]{3,40})/giu, (_, name) => { set(net, name.trim()); return '  '; });

    let from = 0;
    const noTax = !/(?<!\p{L})(vat|tax id|reg|αφμ|γεμη|hε|he)(?!\p{L})/u.test(label);
    t = t.replace(/(?:\+|00)?\s?\(?\d[\d\s().\/-]{5,}\d/g, (m, at) => {
      const n = m.replace(/\D/g, ''), before = fold(t.slice(from, at)).slice(-18); from = at + m.length;
      if (n.length < 7 || n.length > 15 || !noTax) return m;
      const is = re => re.test(before);
      const kind = is(/whats ?app|(?<!\p{L})wa\W*$/u) ? 'whatsapp' : is(/(?<!\p{L})(f|fax|φαξ|φ)\W*$/u) ? 'fax' : is(/(?<!\p{L})(m|mob|mobile|cell|c|κ|κιν|κινητο)\W*$/u) ? 'mobile' : 'phone';
      if (kind === 'whatsapp') set('whatsapp', m);
      if (!phones.some(p => p.n.endsWith(n.slice(-8)))) phones.push({ n, kind, text: m.trim().replace(/\s+/g, ' ').replace(/^\((?=[^)]*$)/, '') });
      return '  ';
    });

    for (const part of t.split(/\s{2,}|\s[|•·●▪]\s|[|•●▪]/)) {
      let s = part.replace(/^[^\p{L}\p{N}(@&]+|[^\p{L}\p{N}).]+$/gu, '').trim();
      s = s.replace(/^(?:address|add|a|διευθυνση|διεύθυνση)\s*[:.]\s*/iu, '');
      if (letters(s) < 2 || (s.length < 14 && LABELS(s) && !/\s\p{L}{3,}/u.test(s))) continue;
      const numbered = /\d/.test(s);
      if ((numbered && isStreet(s)) || (/(?<!\d)\d{4,5}(?!\d)/.test(s) && letters(s) > 3 && !isCompany(s)) || /\b[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b/.test(s)
        || (address.length && address.at(-1).i >= i - 1 && (isPlace(s) || (s.includes(',') && !isTitle(s))))) address.push({ s, i });
      else if (address.length === 0 && isPlace(s) && s.includes(',')) address.push({ s, i });
      else rest.push({ ...line, text: s, i });
    }
  });
  set('address', address.map(a => a.s.replace(/[,.]$/, '')).join(', ').replace(/\b([A-Z]{1,2}\d{1,2}[A-Z]?)(\d[A-Z]{2})$/, '$1 $2').replace(/,(?=\d{4,5}\s)/g, ', '));

  const usable = phones.filter(p => p.kind !== 'fax');
  const calls = [...usable.filter(p => p.kind === 'mobile'), ...usable.filter(p => p.kind === 'phone')];
  set('phone', (calls[0] || usable[0])?.text);
  set('phone2', calls.find(p => p.n.slice(-8) !== (out.phone || '').replace(/\D/g, '').slice(-8))?.text);

  // Name, business and title: score every remaining line for each and take the best fit.
  const site = (out.website || '').replace(/^www\./, '').split('/')[0];
  const domain = [mailDomain, site].map(d => d.split('.')[0]).find(d => d && !FREE_MAIL.test(d)) || '';
  const core = domain.replace(/[^a-z0-9]/g, ''), local = (out.email || '').split('@')[0].replace(/[^a-z]/g, '');
  const like = s => core.length > 3 && [alnum(s), alnum(s.replace(/&|\s(and|και)\s/gi, ' '))].some(a => a.length > 3 && (a.includes(core) || core.includes(a)));
  for (let k = 0; k + 1 < rest.length; k++) { // a business name set over two lines
    const a = rest[k], b = rest[k + 1], both = a.text + ' ' + b.text;
    const near = b.i - a.i === 1 && Math.abs(a.size - b.size) < .3 * Math.max(a.size, b.size);
    if (near && (/^(&|and|και)\s/iu.test(b.text) || /\s?(&|and|και)$/iu.test(a.text) || (like(both) && alnum(both).length <= core.length + 6 && alnum(a.text) !== core && !isTitle(both)))) {
      rest.splice(k, 2, { ...a, text: both, i: b.i, conf: Math.min(a.conf, b.conf) });
    }
  }
  const biggest = Math.max(1, ...rest.map(r => r.size));
  const scored = rest.map((r, k) => {
    const bare = r.text.replace(CREDENTIALS, ''), words = bare.replace(/^(mr|mrs|ms|dr|prof|κ|κα|δρ)\.?\s/iu, '').split(/\s+/).filter(Boolean);
    const title = isTitle(r.text), company = isCompany(r.text), next = rest[k + 1];
    const wordy = words.length >= 2 && words.length <= 4 && words.every(w => /^[\p{L}.'’-]+$/u.test(w));
    let name = -9;
    if (wordy && !company) {
      name = (words.every(capitalised) ? 3 : 0) - (title ? 6 : 0) + (bare !== r.text ? 3 : 0) + (r.size / biggest) * 1.5 + (next && isTitle(next.text) ? 2 : 0);
      if (local && words.some(w => alnum(w).length > 2 && (local.includes(alnum(w)) || alnum(w).includes(local)) && local.length > 2)) name += 5;
      if (like(r.text) && !local.includes(alnum(words[0]))) name -= 2;
    }
    const business = (company ? 4 : 0) + (like(r.text) ? 5 : 0) + (r.size / biggest) * 2 - (title && !company ? 4 : 0) - (words.length > 6 ? 3 : 0);
    return { ...r, k, bare, name, business, title: (title ? 5 : 0) - (company ? 2 : 0) - (words.length > 8 ? 3 : 0) };
  });
  const take = (key, min, pool) => pool.filter(r => r[key] >= min).sort((a, b) => b[key] - a[key])[0];
  const name = take('name', 3, scored);
  let left = scored.filter(r => r !== name);
  if (name) left.forEach(r => { if (Math.abs(r.k - name.k) === 1 && r.title > 0) r.title += 2; });
  const title = take('title', 3, left);
  left = left.filter(r => r !== title);
  const business = take('business', name || title ? 1.2 : .5, left);
  left = left.filter(r => r !== business);
  if (name) {
    set('name', properCase(name.bare));
    const letters = name.text.match(CREDENTIALS)?.[1];
    set('title', [title?.text, letters].filter(Boolean).join(', '));
  }
  set('title', title?.text); set('business', business?.text);
  const told = alnum([out.name, out.business, out.title].join(' '));
  set('note', left.filter(r => !told.includes(alnum(r.text)) && r.conf >= 75 && letters(r.text) >= 6 && !LABELS(r.text)).map(r => r.text).join(', ').slice(0, 140));
  return out;
}

const MAIL = /[\p{L}\p{N}._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/giu;
const tidyMail = s => s.replace(/[([{]@/g, '@').replace(/©|®(?=\w)|\s?\((?:at|α)\)\s?/g, '@').replace(/([\w.-]+)\s@\s([\w-]+\.)/g, '$1@$2').replace(/(@[\w-]+)\s?\.\s?(?=[a-z]{2,}\b)/gi, '$1.');

/** Details stored in a QR code already printed on the card. */
function fromCode(code) {
  const f = {};
  const un = s => (s || '').replace(/\\n/gi, ', ').replace(/\\([,;:\\])/g, '$1').trim();
  if (/^BEGIN:VCARD/i.test(code)) {
    const tels = [];
    for (const row of code.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
      const m = row.match(/^(?:item\d+\.)?([A-Z-]+)([^:]*):(.*)$/i); if (!m) continue;
      const [, key, args, raw] = m, v = un(raw);
      switch (key.toUpperCase()) {
        case 'FN': f.name = v; break;
        case 'ORG': f.business = un(raw.split(/(?<!\\);/)[0]); break;
        case 'TITLE': f.title = v; break;
        case 'TEL': if (!/fax/i.test(args) && v) tels.push(v.replace(/^tel:/, '')); break;
        case 'EMAIL': f.email ??= v; break;
        case 'URL': f.website ??= v; break;
        case 'ADR': f.address = raw.split(/(?<!\\);/).map(un).filter(Boolean).join(', '); break;
      }
    }
    [f.phone, f.phone2] = tels;
  } else if (/^MECARD:/i.test(code)) {
    for (const [, k, v] of code.slice(7).matchAll(/(N|TEL|EMAIL|URL|ADR|ORG|TITLE):((?:\\.|[^;])*)/gi)) {
      const key = { N: 'name', TEL: 'phone', EMAIL: 'email', URL: 'website', ADR: 'address', ORG: 'business', TITLE: 'title' }[k.toUpperCase()];
      f[key] ??= k.toUpperCase() === 'N' ? un(v).split(',').reverse().join(' ').trim() : un(v);
    }
  } else if (/^https?:\/\/\S+$/i.test(code) && code.length < 120) f.website = code.replace(/^https?:\/\/|\/$/gi, '');
  return f;
}
