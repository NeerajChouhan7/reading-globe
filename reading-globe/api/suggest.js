// POST /api/suggest — a reader suggests a book for a city on The Reading Globe.
//
// 1. Finds the city: one already on the globe (read from index.html), or any city or town in the
//    world, looked up by its Open-Meteo geocoding id (GeoNames data). A new place becomes a new dot.
// 2. Looks the book up on Open Library (and Google Books as a fallback) to confirm it exists,
//    and gets the proper title, author and first-publication year.
// 3. Checks the book is linked to that city (subject places, subjects or description).
// 4. If both pass and it isn't already listed, commits it to reading-globe/suggestions.json.
//    That commit redeploys the site (Vercel and GitHub Pages), so it goes live in about a minute.
//    If the book is real but the city link can't be confirmed, it opens a GitHub issue for review.
//
// Environment variables (Vercel → Project → Settings → Environment Variables):
//   GITHUB_TOKEN   fine-grained token for this repo: Contents read/write, Issues read/write  (required)
//   GITHUB_REPO    default "NeerajChouhan7/reading-globe"
//   GITHUB_BRANCH  default "master"
//   AUTO_PUBLISH_UNCONFIRMED_PLACE  "true" to publish real books even when the city link can't be confirmed

const vm = require('vm');

const REPO = process.env.GITHUB_REPO || 'NeerajChouhan7/reading-globe';
const BRANCH = process.env.GITHUB_BRANCH || 'master';
const PAGE_PATH = 'reading-globe/index.html';
const DATA_PATH = 'reading-globe/suggestions.json';
const ALLOWED_ORIGINS = [
  'https://reading-globe.vercel.app',
  'https://neerajchouhan7.github.io',
];

// Other names a city goes by in book metadata.
const ALIASES = {
  'Mumbai': ['Bombay'], 'Kolkata': ['Calcutta'], 'Chennai': ['Madras'], 'Bengaluru': ['Bangalore'],
  'Varanasi': ['Banaras', 'Benares', 'Kashi'], 'Prayagraj': ['Allahabad'], 'Puducherry': ['Pondicherry'],
  'Mysuru': ['Mysore'], 'Pune': ['Poona'], 'Shimla': ['Simla'], 'Kozhikode': ['Calicut'],
  'Delhi': ['New Delhi', 'Old Delhi', 'Dilli', 'Shahjahanabad'], 'Ayemenem': ['Aymanam', 'Kottayam'],
  'Ho Chi Minh City': ['Saigon'], 'St Petersburg': ['Saint Petersburg', 'St. Petersburg', 'Leningrad', 'Petrograd'],
  'Istanbul': ['Constantinople', 'Byzantium'], 'Gdańsk': ['Danzig'], 'Odesa': ['Odessa'],
  'Beijing': ['Peking', 'Peiping'], 'Volgograd': ['Stalingrad'], 'Nizhny Novgorod': ['Gorky'],
  'Yekaterinburg': ['Sverdlovsk'], 'Tokyo': ['Edo'], 'Kyoto': ['Kioto'],
  'New York': ['New York City', 'Manhattan', 'Brooklyn', 'Bronx', 'Harlem', 'Queens'],
  'Washington, D.C.': ['Washington'], 'Los Angeles': ['Hollywood'], 'Mexico City': ['Ciudad de México'],
  'Lisbon': ['Lisboa'], 'Rome': ['Roma'], 'Venice': ['Venezia'], 'Naples': ['Napoli'], 'Florence': ['Firenze'],
  'Seville': ['Sevilla'], 'Prague': ['Praha'], 'Vienna': ['Wien'], 'Moscow': ['Moskva'],
  'Cairo': ['al-Qahira'], 'Alexandria': ['Iskandariyya'], 'Lhasa': ['Tibet'], 'Srinagar': ['Kashmir'],
  'Sakhalin': ['Sakhalin Island'], 'Magadan': ['Kolyma'], 'Port of Spain': ['Trinidad'],
  'Oxford, Mississippi': ['Oxford', 'Yoknapatawpha'], 'Healy': ['Alaska'], 'Holcomb': ['Kansas'],
};

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const titleKey = s => norm(String(s).split(/[:(]/)[0]).replace(/^(the|a|an) /, '');
const clean = (s, max) => String(s || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// Region names the globe groups cities under, by ISO country code (anything else is Asia).
const REGION_CODES = {
  'Europe': 'AD AL AT BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS SE SI SK SM TR UA VA XK',
  'Africa': 'DZ AO BJ BW BF BI CM CV CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU YT MA MZ NA NE NG RE RW SH ST SN SC SL SO ZA SS SD TZ TG TN UG EH ZM ZW',
  'Oceania': 'AS AU CK FJ PF GU KI MH FM NR NC NZ NU NF MP PW PG PN WS SB TK TO TV VU WF',
  'North America': 'US CA GL BM PM',
  'Latin America': 'MX GT BZ SV HN NI CR PA CU JM HT DO PR BS BB TT AG DM GD KN LC VC AW CW BQ SX KY TC VG VI AI MS GP MQ BL MF CO VE GY SR GF EC PE BO BR PY UY AR CL FK',
};
const regionFor = (cc, lon) => {
  if (cc === 'RU') return lon > 60 ? 'Asia' : 'Europe';
  for (const [r, codes] of Object.entries(REGION_CODES)) if (codes.split(' ').includes(cc)) return r;
  return 'Asia';
};
const km = (a, b) => {
  const R = 6371, t = x => x * Math.PI / 180;
  const h = Math.sin(t(b.lat - a.lat) / 2) ** 2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(t(b.lon - a.lon) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
async function geocodeById(id) {
  if (!/^\d{1,10}$/.test(String(id))) return null;
  const j = await getJSON(`https://geocoding-api.open-meteo.com/v1/get?id=${id}&language=en`);
  const g = j?.results?.[0] || (j?.id ? j : null);
  if (!g || !/^PPL/.test(g.feature_code || 'PPL')) return null;
  return { name: g.name, admin1: g.admin1 || '', country: g.country || g.country_code, cc: g.country_code, lat: +(+g.latitude).toFixed(3), lon: +(+g.longitude).toFixed(3), geoId: g.id };
}

// ---------- GitHub ----------
async function gh(path, opts = {}) {
  const r = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'reading-globe-suggest',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (!r.ok && r.status !== 404 && r.status !== 409) throw new Error(`GitHub ${path} → ${r.status}`);
  return r;
}
async function getFile(path) {
  const r = await gh(`/contents/${encodeURI(path)}?ref=${BRANCH}`);
  if (r.status === 404) return { text: null, sha: null };
  const j = await r.json();
  return { text: Buffer.from(j.content, 'base64').toString('utf8'), sha: j.sha };
}

const REVIEW_PATH = 'reading-globe/review-queue.json';

// Save unverified reader suggestions without requiring GitHub Issues permission.
// This file is an editorial queue in the repository; the public globe does not load it.
async function appendReviewQueue(entry) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await getFile(REVIEW_PATH);
    const queue = current.text ? JSON.parse(current.text) : { books: [] };
    if (!Array.isArray(queue.books)) throw new Error('Invalid review queue format');

    const duplicate = queue.books.find(x =>
      norm(x.city) === norm(entry.city) &&
      titleKey(x.title) === titleKey(entry.title) &&
      authorMatches(entry.author, [x.author])
    );
    if (duplicate) return { duplicate: true, entry: duplicate };

    const queued = {
      ...entry,
      reviewStatus: 'pending',
      reviewSubmittedAt: new Date().toISOString(),
    };
    queue.books.push(queued);

    const put = await gh(`/contents/${encodeURI(REVIEW_PATH)}`, {
      method: 'PUT',
      body: JSON.stringify({
        message: `Queue book for review: ${entry.title} (${entry.city})`,
        content: Buffer.from(JSON.stringify(queue, null, 2) + '\n').toString('base64'),
        branch: BRANCH,
        ...(current.sha ? { sha: current.sha } : {}),
      }),
    });
    if (put.ok) return { duplicate: false, entry: queued };
    if (put.status !== 409) {
      if (put.status === 403 || put.status === 404) {
        throw new Error(`GitHub ${REVIEW_PATH} → ${put.status} (check GITHUB_TOKEN Contents: Read and write permission)`);
      }
      throw new Error(`GitHub ${REVIEW_PATH} → ${put.status}`);
    }
  }
  throw new Error('Review queue kept conflicting; try again');
}

// Cities and books already on the globe, read by running the data part of the page's script.
function readShelf(html) {
  const a = html.indexOf('const RAW=['), b = html.indexOf('const slug=');
  if (a < 0 || b < 0) throw new Error('Could not find the book list in index.html');
  const RAW = vm.runInNewContext(html.slice(a, b).replace(/^const /gm, 'var ') + ';RAW', {}, { timeout: 1000 });
  return RAW.map(r => ({ name: r[0], lat: r[3], lon: r[4], books: [...r[5], ...r[6]].map(x => ({ title: x[0], author: x[1] })) }));
}

// ---------- Book lookup ----------
async function getJSON(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'ReadingGlobe/1.0 (book suggestions)' }, signal: AbortSignal.timeout(8000) });
    return r.ok ? r.json() : null;
  } catch { return null; }
}
const authorMatches = (wanted, names) => {
  const w = norm(wanted).split(' ').filter(p => p.length > 1);
  const last = w[w.length - 1];
  return (names || []).some(n => { const nn = ' ' + norm(n) + ' '; return last && nn.includes(' ' + last + ' '); });
};
const titleMatches = (wanted, got) => {
  const a = titleKey(wanted), b = titleKey(got);
  return a && b && (a === b || (a.length > 5 && (b.startsWith(a) || a.startsWith(b))));
};

async function lookupOpenLibrary(title, author) {
  const q = new URLSearchParams({ title, author, limit: '8', fields: 'key,title,author_name,first_publish_year,place,subject' });
  const j = await getJSON(`https://openlibrary.org/search.json?${q}`);
  const doc = (j?.docs || []).find(d => titleMatches(title, d.title) && authorMatches(author, d.author_name));
  if (!doc) return null;
  const work = await getJSON(`https://openlibrary.org${doc.key}.json`);
  const desc = work ? (typeof work.description === 'string' ? work.description : work.description?.value || '') : '';
  return {
    source: 'openlibrary:' + doc.key,
    title: doc.title,
    author: (doc.author_name || []).find(n => authorMatches(author, [n])) || doc.author_name?.[0],
    year: doc.first_publish_year || null,
    places: [...(doc.place || []), ...(work?.subject_places || [])],
    subjects: [...(doc.subject || []), ...(work?.subjects || [])],
    text: desc,
  };
}
async function lookupGoogleBooks(title, author) {
  const q = encodeURIComponent(`intitle:${title} inauthor:${author}`);
  const j = await getJSON(`https://www.googleapis.com/books/v1/volumes?q=${q}&maxResults=8&printType=books`);
  const items = (j?.items || []).map(i => i.volumeInfo).filter(v => titleMatches(title, v.title) && authorMatches(author, v.authors));
  if (!items.length) return null;
  const years = items.map(v => parseInt(v.publishedDate)).filter(Boolean);
  const v = items[0];
  return {
    source: 'googlebooks',
    title: v.title,
    author: (v.authors || []).find(n => authorMatches(author, [n])) || v.authors?.[0],
    year: years.length ? Math.min(...years) : null,
    places: [],
    subjects: items.flatMap(x => x.categories || []),
    text: items.map(x => x.description || '').join(' '),
  };
}

function placeEvidence(city, book, extraText) {
  const names = [city, city.replace(/,.*$/, ''), ...(ALIASES[city] || [])].map(norm).filter(n => n.length > 2);
  const has = s => { const t = ' ' + norm(s) + ' '; return names.some(n => t.includes(' ' + n + ' ')); };
  if (book.places.some(has)) return 'subject place';
  if (book.subjects.some(has)) return 'subject';
  if (has(book.text) || has(extraText)) return 'description';
  return null;
}

// ---------- Handler ----------
module.exports = async function handler(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED_ORIGINS.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Use POST.' });
  if (!process.env.GITHUB_TOKEN) return res.status(500).json({ status: 'error', message: 'Suggestions are not set up yet (missing GITHUB_TOKEN).' });

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  b = b || {};
  if (b.website) return res.status(200).json({ status: 'added', message: 'Thanks!' }); // honeypot: bots fill hidden fields

  let city = clean(b.city, 80);
  const sourceCity = clean(b.sourceCity, 80);
  const geoId = b.geoId ? String(b.geoId).slice(0, 12) : '';
  const title = clean(b.title, 160);
  const author = clean(b.author, 120);
  const section = b.section === 'nonfiction' ? 'nonfiction' : 'fiction';
  let note = clean(b.note, 160);
  if (/https?:|www\.|\.com\b|@/i.test(note)) note = '';
  if (!city || title.length < 2 || author.length < 2)
    return res.status(400).json({ status: 'rejected', message: 'Please choose a city and give the title and author.' });

  try {
    const page = await getFile(PAGE_PATH);
    const shelf = readShelf(page.text);
    const data = await getFile(DATA_PATH);
    const store = data.text ? JSON.parse(data.text) : { books: [] };
    // Cities readers have already added, with their map position.
    const added = {};
    for (const x of store.books) if (x.place && !added[x.city]) added[x.city] = x.place;

    // A picked place (geoId) decides the city; a bare name only matches cities already on the globe.
    let place = geoId ? null : shelf.find(c => c.name === city);
    let newPlace = null;
    if (!place && geoId) {
      const g = await geocodeById(geoId);
      if (!g) return res.status(400).json({ status: 'rejected', message: "We couldn't find that place. Please pick it from the suggestions as you type." });
      // Already on the globe under its own name?
      const same = shelf.find(c => norm(c.name.replace(/,.*$/, '')) === norm(g.name) && km(c, g) < 40);
      const sameAdded = Object.entries(added).find(([, p]) => p.geoId === g.geoId);
      if (same) place = same;
      else if (sameAdded) city = sameAdded[0];
      else {
        const taken = n => shelf.some(c => c.name === n) || added[n];
        city = g.name;
        if (taken(city)) city = `${g.name}, ${g.admin1 || g.country}`;
        if (taken(city)) city = `${g.name}, ${g.admin1 ? g.admin1 + ', ' : ''}${g.country}`;
        newPlace = { country: g.country, region: regionFor(g.cc, g.lon), lat: g.lat, lon: g.lon, geoId: g.geoId };
      }
      if (place) city = place.name;
    }
    if (!place && !newPlace && added[city]) place = { name: city, books: [] };
    if (!place && !newPlace) return res.status(400).json({ status: 'rejected', message: 'Please pick a city or town from the suggestions as you type.' });
    if (!place) place = { name: city, books: [] };
    if (sourceCity && norm(sourceCity) === norm(city)) {
      return res.status(400).json({ status: 'rejected', message: 'Choose a different city from the book’s current shelf.' });
    }

    // Look the book up in catalogues with supported programmatic access.
    const book = (await lookupOpenLibrary(title, author)) || (await lookupGoogleBooks(title, author));
    if (!book) {
      // Goodreads has no public API keys for new integrations, and its Terms prohibit
      // automated collection of book listings. Offer a reader-driven Goodreads check instead.
      const goodreadsUrl = 'https://www.goodreads.com/search?q=' +
        encodeURIComponent('"' + title + '" "' + author + '"') + '&search_type=books';

      const alreadyListed = [...place.books, ...store.books.filter(x => x.city === city)]
        .some(x => titleKey(x.title) === titleKey(title) && authorMatches(author, [x.author]));
      if (alreadyListed) return res.status(200).json({
        status: 'duplicate',
        message: '“' + title + '” already appears on the ' + city + ' shelf.',
      });

      // First pass: ask the reader to check the exact title/author on Goodreads.
      if (b.goodreadsConfirmed !== true && b.goodreadsConfirmed !== 'true') {
        return res.status(200).json({
          status: 'goodreads',
          message: 'We couldn’t match “' + title + '” by ' + author +
            ' in Open Library or Google Books. Check the exact title and author on Goodreads; if you find the matching book, send it for a quick city-setting review.',
          goodreadsUrl,
        });
      }

      // Goodreads confirmation is reader-supplied, not an API verification.
      // Queue it for editorial review without requiring GitHub Issues permission.
      const reviewEntry = {
        city, section, title, author, year: null,
        ...(sourceCity ? { alsoInFrom: sourceCity } : {}),
        note: note || 'A reader’s pick for ' + city + '.',
        added: new Date().toISOString().slice(0, 10),
        source: 'goodreads-manual',
        evidence: 'reader-confirmed Goodreads listing; city setting pending human review',
        goodreadsUrl,
        ...(newPlace ? { place: newPlace } : {}),
      };
      const queued = await appendReviewQueue(reviewEntry);
      return res.status(200).json({
        status: queued.duplicate ? 'duplicate' : 'review',
        message: queued.duplicate
          ? 'This book is already waiting for review.'
          : 'Thanks. “' + title + '” by ' + author + ' has been added to the review queue. We’ll verify that it belongs on the ' + city + ' shelf before adding it to the globe.',
      });
    }

    // Already on the shelf?
    const listed = [...place.books, ...store.books.filter(x => x.city === city)]
      .some(x => titleKey(x.title) === titleKey(book.title) && authorMatches(book.author, [x.author]));
    if (listed) return res.status(200).json({ status: 'duplicate', message: `“${book.title}” is already on the ${city} shelf.` });

    // Is it linked to this city? Google Books descriptions are a second source for Open Library finds.
    let evidence = placeEvidence(city, book, '');
    if (!evidence && book.source !== 'googlebooks') {
      const g = await lookupGoogleBooks(book.title, book.author);
      if (g) evidence = placeEvidence(city, g, '');
    }

    const entry = {
      city, section,
      ...(sourceCity ? { alsoInFrom: sourceCity } : {}),
      title: book.title, author: book.author, year: book.year,
      note: note || `A reader's pick for ${city}.`,
      added: new Date().toISOString().slice(0, 10),
      source: book.source, evidence: evidence || 'none',
      ...(newPlace ? { place: newPlace } : {}),
    };

    if (!evidence && process.env.AUTO_PUBLISH_UNCONFIRMED_PLACE !== 'true') {
      const queued = await appendReviewQueue({
        ...entry,
        evidence: 'book listing found; city setting pending human review',
      });
      return res.status(200).json({
        status: queued.duplicate ? 'duplicate' : 'review',
        message: queued.duplicate
          ? 'This book is already waiting for review.'
          : 'We found the book, but could not confirm that it is set in ' + city + '. It has been added to the review queue for a quick human check.',
      });
    }

    // Commit to suggestions.json (retry once if someone else committed in between).
    for (let attempt = 0; attempt < 3; attempt++) {
      const cur = attempt === 0 ? data : await getFile(DATA_PATH);
      const s = cur.text ? JSON.parse(cur.text) : { books: [] };
      s.books.push(entry);
      const put = await gh(`/contents/${DATA_PATH}`, {
        method: 'PUT',
        body: JSON.stringify({
          message: `Add “${entry.title}” to ${city} (reader suggestion)`,
          content: Buffer.from(JSON.stringify(s, null, 2) + '\n').toString('base64'),
          branch: BRANCH,
          ...(cur.sha ? { sha: cur.sha } : {}),
        }),
      });
      if (put.ok) return res.status(200).json({
        status: 'added',
        message: sourceCity
          ? 'Verified and added “' + entry.title + '” to the ' + city + ' shelf as well. It remains on ' + sourceCity + '.'
          : 'Verified and added: “' + entry.title + '” by ' + entry.author + '. ' + (newPlace ? city + ' is new to the globe, so it will appear as a new dot in about a minute.' : 'It will be live on the ' + city + ' shelf in about a minute.'),
        book: entry
      });
      if (put.status !== 409) throw new Error('Commit failed: ' + put.status);
    }
    throw new Error('Commit kept conflicting');
  } catch (err) {
    console.error('Reading Globe suggestion error:', err);
    const detail = String(err?.message || '');
    if (/GitHub reading-globe\/review-queue\.json → (403|404)/.test(detail) ||
        /GitHub \/contents\/reading-globe\/review-queue\.json → (403|404)/.test(detail)) {
      return res.status(502).json({
        status: 'error',
        message: 'We found the book, but could not save it for review. Check that the Vercel GITHUB_TOKEN has Contents: Read and write permission for this repository, then redeploy.',
      });
    }
    return res.status(502).json({ status: 'error', message: 'Something went wrong while saving the review request. Please try again in a minute.' });
  }
};
