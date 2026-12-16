import './museum.css';
import { withBase } from '../base-path';
import { initAssetLibrary } from '../asset-library';
import type { StadiumIndexEntry, TifoIndexEntry } from '../tifo/types';
import {
  clubTheme,
  DEFAULT_FILTER,
  type ExhibitSort,
  type ExhibitTypeFilter,
  exhibitHref,
  filterExhibits,
  formatFixture,
  formatKind,
  formatMatchDate,
  type MuseumFilter,
  pickFeatured,
  readMuseumFilter,
  stadiumHref,
  visibleExhibits,
  writeMuseumFilter,
} from './catalog';

const TYPE_FILTERS: [ExhibitTypeFilter, string][] = [
  ['all', 'All displays'],
  ['show', 'Animated 3D shows'],
  ['banner', 'Drop banners'],
  ['pyro', 'Pyro & smoke'],
  ['flags', 'Hand flags'],
  ['full-bowl', 'Full bowl'],
];

const UPCOMING_STADIUMS = [
  'Turner Stadium · Be’er Sheva',
  'HaMoshava · Petah Tikva',
  'Netanya Stadium',
];

async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(withBase(path), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${res.status} loading ${path}`);
  return res.json() as Promise<T>;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export async function mountMuseum() {
  document.documentElement.classList.add('is-museum');
  document.body.classList.add('is-museum');
  document.title = "Ligat Ha'Al Tifo Museum · מוזיאון התפאורות";

  const openAsset = initAssetLibrary();

  const root = document.getElementById('museum') ?? (() => {
    const d = document.createElement('div');
    d.id = 'museum';
    document.body.prepend(d);
    return d;
  })();
  root.hidden = false;

  const [rawTifos, stadiums] = await Promise.all([
    fetchJson<TifoIndexEntry[]>('/tifos/index.json').catch(() => [] as TifoIndexEntry[]),
    fetchJson<StadiumIndexEntry[]>('/stadiums/index.json').catch(() => [] as StadiumIndexEntry[]),
  ]);

  const exhibits = visibleExhibits(rawTifos);
  const stadiumMap = new Map(stadiums.map((s) => [s.id, s]));
  let filter: MuseumFilter = readMuseumFilter(new URL(location.href));

  // ── Sticky top navigation ──
  const nav = el('header', 'ms-nav');
  const navInner = el('div', 'ms-nav-inner');
  const brand = el('a', 'ms-brand');
  brand.href = withBase('/');
  brand.append(
    el('span', 'ms-brand-mark', 'TM'),
    el('span', 'ms-brand-title', "Ligat Ha'Al Tifo Museum"),
    el('span', 'ms-brand-he', 'מוזיאון התפאורות'),
  );
  const navLinks = el('nav', 'ms-nav-links');
  navLinks.setAttribute('aria-label', 'Museum navigation');
  const linkExhibits = el('a', undefined, 'Exhibits');
  linkExhibits.href = '#exhibits';
  const linkStadiums = el('a', undefined, 'Stadiums');
  linkStadiums.href = '#stadiums-wing';
  const assetBtn = el('button', 'ms-nav-btn', 'Asset library');
  assetBtn.type = 'button';
  assetBtn.onclick = () => openAsset();
  navLinks.append(linkExhibits, linkStadiums, assetBtn);
  navInner.append(brand, navLinks);
  nav.append(navInner);

  const main = el('main', 'ms-main');

  // ── Featured Hero Exhibit ──
  const featured = pickFeatured(exhibits);
  if (featured) {
    const hero = el('section', 'ms-hero');
    const copy = el('div', 'ms-hero-copy');
    const theme = clubTheme(featured.club);
    const stadium = stadiumMap.get(featured.stadium);

    const eyebrow = el('div', 'ms-eyebrow');
    const dot = el('span', 'ms-dot');
    dot.style.background = theme.accent;
    eyebrow.append(
      dot,
      document.createTextNode(
        `Featured 3D Exhibit · ${featured.club ?? "Ligat Ha'Al"}${featured.season ? ` · ${featured.season}` : ''}`,
      ),
    );

    const h1 = el('h1', undefined, featured.title.en);
    const he = featured.title.he && featured.title.he !== featured.title.en ? el('div', 'ms-hero-he', featured.title.he) : null;
    if (he) { he.dir = 'rtl'; he.style.textAlign = 'left'; }

    const metaParts = [
      formatFixture(featured),
      stadium?.name.en ?? featured.stadium,
      formatMatchDate(featured),
    ].filter(Boolean);
    const meta = el('p', 'ms-hero-meta', metaParts.join(' · '));

    const chips = el('div', 'ms-chips');
    if (featured.hasShow) chips.append(el('span', 'ms-chip', '▶ Interactive 3D Show'));
    for (const k of (featured.kinds ?? []).slice(0, 5)) {
      const label = formatKind(k);
      if (label) chips.append(el('span', 'ms-chip', label));
    }

    const actions = el('div', 'ms-hero-actions');
    const enter = el('a', 'ms-cta', 'Enter 3D Exhibit →');
    enter.href = exhibitHref(featured);
    const browse = el('a', 'ms-cta-secondary', 'Browse all displays');
    browse.href = '#exhibits';
    actions.append(enter, browse);

    copy.append(eyebrow, h1);
    if (he) copy.append(he);
    copy.append(meta, chips, actions);

    const media = el('div', 'ms-hero-media');
    if (featured.poster) {
      const img = document.createElement('img');
      img.src = withBase(featured.poster);
      img.alt = `${featured.title.en} — 3D stadium reconstruction`;
      media.append(img);
    } else {
      media.append(el('div', 'ms-thumb-fallback', 'Interactive 3D Stadium Display'));
    }

    hero.append(copy, media);
    main.append(hero);
  }

  // ── Archive Metrics Strip ──
  const totalSeats = stadiums.reduce((sum, s) => sum + (s.seats ?? s.capacity ?? 0), 0);
  const clubs = Array.from(new Set(exhibits.map((e) => e.club).filter((c): c is string => !!c))).sort();
  const seasons = Array.from(new Set(exhibits.map((e) => e.season).filter((s): s is string => !!s))).sort().reverse();
  const metrics = el('section', 'ms-metrics');
  metrics.setAttribute('aria-label', 'Archive overview');
  for (const [value, label] of [
    [String(exhibits.length), '3D tifo exhibits'],
    [String(stadiums.length), 'Modelled Ligat Ha’Al stadiums'],
    [totalSeats.toLocaleString(), 'Real ticket-map seats'],
    [String(clubs.length), 'Clubs represented'],
  ] as const) {
    const m = el('div', 'ms-metric');
    m.append(el('b', undefined, value), el('span', undefined, label));
    metrics.append(m);
  }
  main.append(metrics);

  // ── Exhibits Gallery Section ──
  const exhibitsSection = el('section', 'ms-section');
  exhibitsSection.id = 'exhibits';

  const head = el('div', 'ms-section-head');
  const headText = el('div');
  headText.append(
    el('h2', undefined, 'Tifo Exhibits'),
    el('p', 'ms-section-sub', 'Click any display to step inside the 3D stadium, switch cameras, and replay the show.'),
  );
  const countEl = el('div', 'ms-count');
  head.append(headText, countEl);

  const controls = el('div', 'ms-controls');
  const topRow = el('div', 'ms-controls-row');
  const searchInput = el('input', 'ms-search');
  searchInput.type = 'search';
  searchInput.placeholder = 'Search by title (עברית / English), club, opponent, stadium…';
  searchInput.value = filter.q;
  searchInput.setAttribute('aria-label', 'Search tifo exhibits');

  const seasonSelect = el('select', 'ms-select');
  seasonSelect.setAttribute('aria-label', 'Filter by season');
  seasonSelect.append(new Option('All seasons', ''));
  for (const s of seasons) seasonSelect.append(new Option(`Season ${s}`, s));
  seasonSelect.value = filter.season;

  const sortSelect = el('select', 'ms-select');
  sortSelect.setAttribute('aria-label', 'Sort exhibits');
  for (const [val, label] of [
    ['newest', 'Newest first'],
    ['oldest', 'Oldest first'],
    ['stadium', 'By stadium'],
    ['title', 'Title A–Z'],
  ] as const) {
    sortSelect.append(new Option(label, val));
  }
  sortSelect.value = filter.sort;

  topRow.append(searchInput, seasonSelect, sortSelect);

  const clubRow = el('div', 'ms-pills');
  const venueRow = el('div', 'ms-pills');
  const typeRow = el('div', 'ms-pills');

  controls.append(topRow, clubRow, venueRow, typeRow);

  const grid = el('div', 'ms-grid');
  exhibitsSection.append(head, controls, grid);
  main.append(exhibitsSection);

  function syncUrl() {
    const next = writeMuseumFilter(new URL(location.href), filter);
    if (next.href !== location.href) history.replaceState(history.state, '', next);
  }

  function renderPills() {
    clubRow.replaceChildren(el('span', 'ms-pill-label', 'Club'));
    for (const [val, label] of [['', 'All clubs'], ...clubs.map((c) => [c, c] as const)]) {
      const b = el('button', `ms-pill${filter.club === val ? ' on' : ''}`);
      b.type = 'button';
      if (val) {
        const dot = el('span', 'ms-dot');
        dot.style.background = clubTheme(val).accent;
        b.append(dot);
      }
      b.append(document.createTextNode(label));
      b.onclick = () => {
        filter = { ...filter, club: val };
        update();
      };
      clubRow.append(b);
    }

    venueRow.replaceChildren(el('span', 'ms-pill-label', 'Stadium'));
    for (const [val, label] of [['', 'All stadiums'], ...stadiums.map((s) => [s.id, s.name.en] as const)]) {
      const b = el('button', `ms-pill${filter.venue === val ? ' on' : ''}`, label);
      b.type = 'button';
      b.onclick = () => {
        filter = { ...filter, venue: val };
        update();
      };
      venueRow.append(b);
    }

    typeRow.replaceChildren(el('span', 'ms-pill-label', 'Elements'));
    for (const [val, label] of TYPE_FILTERS) {
      const b = el('button', `ms-pill${filter.type === val ? ' on' : ''}`, label);
      b.type = 'button';
      b.onclick = () => {
        filter = { ...filter, type: val };
        update();
      };
      typeRow.append(b);
    }
  }

  function buildCard(entry: TifoIndexEntry) {
    const card = el('a', 'ms-card');
    card.href = exhibitHref(entry);
    card.dataset.exhibit = entry.id;

    const theme = clubTheme(entry.club);
    const accent = el('div', 'ms-card-accent');
    accent.style.background = theme.accent;

    const thumb = el('div', 'ms-thumb');
    if (entry.poster) {
      const img = document.createElement('img');
      img.src = withBase(entry.poster);
      img.alt = `${entry.title.en} 3D preview`;
      img.loading = 'lazy';
      thumb.append(img);
    } else {
      thumb.append(el('div', 'ms-thumb-fallback', 'Open in 3D'));
    }

    const top = el('div', 'ms-thumb-top');
    const clubBadge = el('span', 'ms-badge');
    const dot = el('span', 'ms-dot');
    dot.style.background = theme.accent;
    clubBadge.append(dot, document.createTextNode(entry.club ?? 'Club'));
    top.append(clubBadge);
    if (entry.hasShow) top.append(el('span', 'ms-badge ms-badge-show', '▶ 3D Show'));
    else top.append(el('span', 'ms-badge', '3D'));

    const stadiumName = stadiumMap.get(entry.stadium)?.name.en ?? entry.stadium;
    const bottom = el('div', 'ms-thumb-bottom');
    bottom.append(
      el('span', undefined, stadiumName),
      el('span', undefined, formatMatchDate(entry)),
    );
    thumb.append(top, bottom);

    const body = el('div', 'ms-card-body');
    const hasDistinctHe = !!entry.title.he && entry.title.he !== entry.title.en;
    if (entry.title.he) {
      const he = el('div', 'ms-card-he', entry.title.he);
      if (/[\u0590-\u05FF]/.test(entry.title.he)) { he.dir = 'rtl'; he.style.textAlign = 'left'; }
      body.append(he);
    }
    if (hasDistinctHe || !entry.title.he) {
      body.append(el('div', hasDistinctHe ? 'ms-card-en' : 'ms-card-he', entry.title.en));
    }

    const fixture = formatFixture(entry);
    if (fixture) body.append(el('div', 'ms-card-fixture', fixture));

    const foot = el('div', 'ms-card-foot');
    const chips = el('div', 'ms-chips');
    for (const k of (entry.kinds ?? []).slice(0, 3)) {
      const label = formatKind(k);
      if (label) chips.append(el('span', 'ms-chip', label));
    }
    foot.append(chips, el('span', 'ms-open-hint', 'Open 3D →'));
    body.append(foot);

    card.append(accent, thumb, body);
    return card;
  }

  function renderGrid() {
    const list = filterExhibits(exhibits, filter, stadiums);
    countEl.textContent =
      list.length === exhibits.length
        ? `${exhibits.length} displays`
        : `Showing ${list.length} of ${exhibits.length} displays`;
    grid.replaceChildren();
    if (!list.length) {
      const empty = el('div', 'ms-empty');
      empty.append(el('div', undefined, 'No displays match your current filters.'));
      const reset = el('button', undefined, 'Reset filters');
      reset.type = 'button';
      reset.onclick = () => {
        filter = { ...DEFAULT_FILTER };
        searchInput.value = '';
        seasonSelect.value = '';
        sortSelect.value = 'newest';
        update();
      };
      empty.append(reset);
      grid.append(empty);
      return;
    }
    for (const entry of list) grid.append(buildCard(entry));
  }

  function update() {
    syncUrl();
    renderPills();
    renderGrid();
  }

  searchInput.oninput = () => {
    filter = { ...filter, q: searchInput.value };
    update();
  };
  seasonSelect.onchange = () => {
    filter = { ...filter, season: seasonSelect.value };
    update();
  };
  sortSelect.onchange = () => {
    filter = { ...filter, sort: sortSelect.value as ExhibitSort };
    update();
  };

  update();

  // ── Stadiums Wing ──
  const stadiumSection = el('section', 'ms-section');
  stadiumSection.id = 'stadiums-wing';
  const sHead = el('div', 'ms-section-head');
  const sHeadText = el('div');
  sHeadText.append(
    el('h2', undefined, 'Ligat Ha’Al Stadiums'),
    el('p', 'ms-section-sub', 'Every seat comes from the stadium’s official ticket map — inspect any ground empty or on matchday.'),
  );
  sHead.append(sHeadText);

  const stadiumGrid = el('div', 'ms-stadiums');
  for (const s of stadiums) {
    const card = el('article', 'ms-stadium-card');
    const thumb = el('div', 'ms-thumb');
    if (s.poster) {
      const img = document.createElement('img');
      img.src = withBase(s.poster);
      img.alt = `${s.name.en} 3D stadium model`;
      thumb.append(img);
    } else {
      thumb.append(el('div', 'ms-thumb-fallback', s.name.en));
    }
    const exhibitCount = exhibits.filter((e) => e.stadium === s.id).length;
    const body = el('div', 'ms-stadium-body');
    const title = el('div', 'ms-stadium-title');
    title.append(el('h3', undefined, s.name.en), el('span', undefined, s.name.he));
    const meta = el(
      'div',
      'ms-stadium-meta',
      `${s.city} · ${(s.seats ?? s.capacity).toLocaleString()} real seats · ${exhibitCount} ${exhibitCount === 1 ? 'display' : 'displays'}`,
    );
    const actions = el('div', 'ms-stadium-actions');
    const explore = el('a', 'primary', 'Explore 3D stadium →');
    explore.href = stadiumHref(s.id, 'aerial');
    actions.append(explore);
    if (s.id === 'bloomfield') {
      const matchday = el('a', undefined, 'Gate 4–5 matchday');
      matchday.href = stadiumHref('bloomfield', 'gate45-base', 'hapoel-home');
      const drummers = el('a', undefined, 'Gate 5 drummers');
      drummers.href = stadiumHref('bloomfield', 'drumline', 'hapoel-home');
      actions.append(matchday, drummers);
    } else if (s.id === 'sammy-ofer') {
      const matchday = el('a', undefined, 'Maccabi Haifa matchday');
      matchday.href = stadiumHref('sammy-ofer', 'tv', 'maccabi-home');
      actions.append(matchday);
    }
    if (exhibitCount > 0) {
      const filterLink = el('a', undefined, `View ${exhibitCount} ${exhibitCount === 1 ? 'tifo' : 'tifos'}`);
      filterLink.href = '#exhibits';
      filterLink.onclick = (ev) => {
        ev.preventDefault();
        filter = { ...filter, venue: s.id };
        update();
        exhibitsSection.scrollIntoView({ behavior: 'smooth' });
      };
      actions.append(filterLink);
    }

    body.append(title, meta, actions);
    card.append(thumb, body);
    stadiumGrid.append(card);
  }

  const upcoming = el('div', 'ms-upcoming');
  upcoming.append(el('strong', undefined, 'Next stadiums on the Ligat Ha’Al map:'));
  for (const name of UPCOMING_STADIUMS) upcoming.append(el('span', 'ms-chip', name));

  stadiumSection.append(sHead, stadiumGrid, upcoming);
  main.append(stadiumSection);

  const footer = el('footer', 'ms-footer');
  footer.textContent = "Ligat Ha'Al Tifo Museum · Interactive 3D stadium & tifo archive rebuilt from real seat maps and match footage.";

  root.replaceChildren(nav, main, footer);
}
