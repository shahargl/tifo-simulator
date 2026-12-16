import './museum.css';
import { withBase } from '../base-path';
import type { StadiumIndexEntry, TifoIndexEntry } from '../tifo/types';
import {
  buildStadiumClubOptions,
  buildTeamSummaries,
  COMING_SOON_STADIUMS,
  cityHe,
  clubInfo,
  type ExhibitSort,
  exhibitHref,
  formatFixtureHe,
  formatHeaderCountHe,
  formatIndexBadge,
  formatMatchDateHe,
  formatTifoCountHe,
  type MuseumRoute,
  orderStadiums,
  readMuseumRoute,
  seasonSpan,
  sortExhibits,
  stadiumClubViewParams,
  stadiumHomeClubs,
  stadiumHref,
  stadiumShortHe,
  visibleExhibits,
  writeMuseumRoute,
} from './catalog';
import { arrowDiagSvg, createClubCrestEl, expandFullExperienceSvg } from './crests';
import { createStadiumTurntable } from './turntable';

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

function ensureFonts() {
  if (document.getElementById('ms-fonts')) return;
  const link = document.createElement('link');
  link.id = 'ms-fonts';
  link.rel = 'stylesheet';
  link.href =
    'https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;700;800;900&family=IBM+Plex+Mono:wght@500;600;700&display=swap';
  document.head.append(link);
}

async function loadJson<T>(path: string, fallback: T): Promise<T> {
  try {
    const r = await fetch(withBase(path), { cache: 'no-cache' });
    if (!r.ok) return fallback;
    return (await r.json()) as T;
  } catch {
    return fallback;
  }
}

export async function mountMuseum() {
  document.body.dataset.view = 'museum';
  document.documentElement.lang = 'he';
  document.title = 'מוזיאון התפאורות — ליגת העל';
  ensureFonts();

  const root = document.getElementById('museum') ?? (() => {
    const d = document.createElement('div');
    d.id = 'museum';
    document.body.prepend(d);
    return d;
  })();
  root.hidden = false;
  root.dir = 'rtl';
  root.lang = 'he';

  const [rawTifos, rawStadiums] = await Promise.all([
    loadJson<TifoIndexEntry[]>('/tifos/index.json', []),
    loadJson<StadiumIndexEntry[]>('/stadiums/index.json', []),
  ]);

  const exhibits = visibleExhibits(rawTifos);
  const stadiums = orderStadiums(rawStadiums);
  const stadiumMap = new Map(stadiums.map((s) => [s.id, s]));
  const teams = buildTeamSummaries(exhibits);
  const teamMap = new Map(teams.map((t) => [t.club.id, t]));
  const span = seasonSpan(exhibits);

  let route: MuseumRoute = readMuseumRoute(location.search);

  function navigate(next: MuseumRoute, push = true) {
    route = next;
    const qs = writeMuseumRoute(route);
    const url = withBase('/') + qs;
    if (push) history.pushState(null, '', url);
    else history.replaceState(null, '', url);
    render();
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }

  window.addEventListener('popstate', () => {
    route = readMuseumRoute(location.search);
    render();
  });

  function renderHeader(): HTMLElement {
    const header = el('header', 'ms-header');
    const shell = el('div', 'ms-shell');
    const row = el('div', 'ms-header-row');

    const brand = el('a', 'ms-brand');
    brand.href = withBase('/');
    const logo = document.createElement('img');
    logo.className = 'ms-brand-logo';
    logo.src = withBase('/brand/logo-primary.webp');
    logo.alt = 'סמל מוזיאון התפאורות';
    logo.width = 44;
    logo.height = 44;
    brand.append(logo, el('span', 'ms-brand-name', 'מוזיאון התפאורות'));
    brand.onclick = (ev) => {
      ev.preventDefault();
      navigate({ view: 'stadiums' });
    };

    const league = el('div', 'ms-league-tag');
    league.innerHTML = 'ליגת העל <span>/</span> ישראל';

    const switcher = el('nav', 'ms-switch');
    switcher.setAttribute('aria-label', 'תצוגה ראשית');
    const isTeams = route.view === 'teams' || route.view === 'team';

    const stadiumsBtn = el('button', isTeams ? undefined : 'active', 'אצטדיונים');
    stadiumsBtn.type = 'button';
    stadiumsBtn.onclick = () => navigate({ view: 'stadiums' });

    const teamsBtn = el('button', isTeams ? 'active' : undefined, 'קבוצות');
    teamsBtn.type = 'button';
    teamsBtn.onclick = () => navigate({ view: 'teams' });

    switcher.append(stadiumsBtn, teamsBtn);
    row.append(brand, league, switcher);
    shell.append(row);
    header.append(shell);
    return header;
  }

  function renderDisplayTitle(text: string): HTMLElement {
    const h1 = el('h1', 'ms-display', text);
    h1.append(el('span', 'ms-period'));
    return h1;
  }

  function renderStadiumsView(): HTMLElement {
    const shell = el('div', 'ms-shell');
    const head = el('div', 'ms-title-row');
    head.append(renderDisplayTitle('אצטדיונים'), el('div', 'ms-count', formatHeaderCountHe(exhibits.length)));
    shell.append(head);

    const grid = el('div', 'ms-stadiums-grid');
    stadiums.forEach((s, idx) => {
      const count = exhibits.filter((e) => e.stadium === s.id).length;
      const openStadium = () => navigate({ view: 'stadium', id: s.id, sort: 'newest' });
      const href = withBase('/') + writeMuseumRoute({ view: 'stadium', id: s.id, sort: 'newest' });

      const item = el('article', 'ms-stadium-item');
      const frame = el('div', 'ms-stadium-frame');

      const stage = createStadiumTurntable({
        poster: s.poster,
        turntable: s.turntable,
        alt: `${s.name.he} — תצוגה תלת-ממדית עם קהל`,
        badgeText: formatIndexBadge(idx),
        countText: formatTifoCountHe(count),
        arrowSvg: arrowDiagSvg(true),
        onOpen: openStadium,
      });

      const footerBand = el('a', 'ms-stadium-band');
      footerBand.href = href;
      footerBand.onclick = (ev) => {
        ev.preventDefault();
        openStadium();
      };

      const title = el('h2', 'ms-stadium-title', s.name.he);
      const metaRow = el('div', 'ms-stadium-meta-row');
      const metaText = el(
        'span',
        'ms-stadium-meta',
        `${cityHe(s.city)} · ${(s.seats ?? s.capacity).toLocaleString('he-IL')} מושבים`,
      );

      const crestsWrap = el('span', 'ms-home-crests');
      for (const clubName of stadiumHomeClubs(s.id)) {
        const badge = el('span', 'ms-mini-crest');
        const info = clubInfo(clubName);
        badge.title = info.nameHe;
        badge.append(createClubCrestEl(clubName, info.nameHe, 24));
        crestsWrap.append(badge);
      }

      metaRow.append(metaText, crestsWrap);
      footerBand.append(title, metaRow);

      frame.append(stage, footerBand);
      item.append(frame);
      grid.append(item);
    });

    const liveIds = new Set(stadiums.map((s) => s.id));
    const upcoming = COMING_SOON_STADIUMS.filter((s) => !liveIds.has(s.id));
    upcoming.forEach((s, offset) => {
      const item = el('article', 'ms-stadium-item ms-stadium-soon');
      item.setAttribute('aria-label', `${s.nameHe} — בקרוב`);
      const frame = el('div', 'ms-stadium-frame');

      const stage = el('div', 'ms-stage ms-soon-stage');
      const img = document.createElement('img');
      img.className = 'ms-stage-poster';
      img.src = withBase(s.poster);
      img.alt = `${s.nameHe} — הדמיה תלת-ממדית (בקרוב)`;
      img.decoding = 'async';
      img.draggable = false;

      const numBadge = el('span', 'ms-num-badge', formatIndexBadge(stadiums.length + offset));
      const soonBadge = el('span', 'ms-soon-badge', 'בקרוב');
      stage.append(img, numBadge, soonBadge);

      const footerBand = el('div', 'ms-stadium-band');
      const title = el('h2', 'ms-stadium-title', s.nameHe);
      const metaRow = el('div', 'ms-stadium-meta-row');
      const metaText = el(
        'span',
        'ms-stadium-meta',
        `${cityHe(s.city)} · ${s.seats.toLocaleString('he-IL')} מושבים`,
      );

      const crestsWrap = el('span', 'ms-home-crests');
      for (const clubName of s.homeClubs) {
        const badge = el('span', 'ms-mini-crest');
        const info = clubInfo(clubName);
        badge.title = info.nameHe;
        badge.append(createClubCrestEl(clubName, info.nameHe, 24));
        crestsWrap.append(badge);
      }

      metaRow.append(metaText, crestsWrap);
      footerBand.append(title, metaRow);

      frame.append(stage, footerBand);
      item.append(frame);
      grid.append(item);
    });

    shell.append(grid);
    return shell;
  }

  function renderTeamsView(): HTMLElement {
    const shell = el('div', 'ms-shell');
    const head = el('div', 'ms-title-row');
    head.append(renderDisplayTitle('קבוצות'), el('div', 'ms-count', formatHeaderCountHe(exhibits.length)));
    shell.append(head);

    const grid = el('div', 'ms-teams-grid');
    teams.forEach((t, idx) => {
      const openTeam = () => navigate({ view: 'team', id: t.club.id, sort: 'newest' });
      const href = withBase('/') + writeMuseumRoute({ view: 'team', id: t.club.id, sort: 'newest' });
      const item = el('article', 'ms-team-item');

      const card = el('a', 'ms-team-card');
      card.href = href;
      card.onclick = (ev) => {
        ev.preventDefault();
        openTeam();
      };

      const visual = el('div', 'ms-team-visual');
      visual.style.setProperty('--club-surface', t.club.surface);
      const num = el('span', 'ms-num-badge', formatIndexBadge(idx));
      const crest = createClubCrestEl(t.club.nameEn, t.club.nameHe, 152);
      const countBadge = el('span', 'ms-stage-count', formatTifoCountHe(t.count));
      const arrow = el('span', 'ms-stage-arrow');
      arrow.innerHTML = arrowDiagSvg(true);
      visual.append(num, crest, countBadge, arrow);

      const band = el('div', 'ms-stadium-band');
      band.append(
        el('h2', 'ms-stadium-title', t.club.nameHe),
        el('div', 'ms-stadium-meta', t.club.nameEn),
      );

      card.append(visual, band);
      item.append(card);
      grid.append(item);
    });

    shell.append(grid);
    return shell;
  }

  let videoObserver: IntersectionObserver | null = null;
  if (typeof IntersectionObserver !== 'undefined') {
    videoObserver = new IntersectionObserver(
      (entries) => {
        for (const item of entries) {
          const v = item.target as HTMLVideoElement;
          if (item.isIntersecting) {
            void v.play().catch(() => {});
          } else if (!v.paused) {
            v.pause();
          }
        }
      },
      { rootMargin: '160px 0px', threshold: 0.01 },
    );
  }

  function renderExhibitCard(entry: TifoIndexEntry): HTMLElement {
    const card = el('a', 'ms-exhibit-card');
    card.href = exhibitHref(entry);

    const thumb = el('div', 'ms-exhibit-thumb');
    if (entry.preview) {
      const video = document.createElement('video');
      video.className = 'ms-exhibit-video';
      video.src = withBase(entry.preview);
      if (entry.poster) video.poster = withBase(entry.poster);
      video.muted = true;
      video.defaultMuted = true;
      video.loop = true;
      video.autoplay = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.setAttribute('muted', '');
      video.setAttribute('autoplay', '');
      video.setAttribute('loop', '');
      video.setAttribute('playsinline', '');
      video.setAttribute('aria-label', entry.title.he || entry.title.en);
      video.addEventListener('canplay', () => {
        if (video.paused) void video.play().catch(() => {});
      });
      thumb.append(video);
      if (videoObserver) videoObserver.observe(video);
      else void video.play().catch(() => {});
    } else if (entry.poster) {
      const img = document.createElement('img');
      img.src = withBase(entry.poster);
      img.alt = entry.title.he || entry.title.en;
      thumb.append(img);
    }

    const launch = el('span', 'ms-exhibit-launch');
    launch.setAttribute('aria-hidden', 'true');
    launch.title = 'כניסה לחוויה המלאה';
    launch.innerHTML = expandFullExperienceSvg();
    thumb.append(launch);

    const title = el('h3', 'ms-exhibit-title', entry.title.he || entry.title.en);
    card.append(thumb, title);

    if (entry.title.en && entry.title.en !== entry.title.he) {
      card.append(el('div', 'ms-exhibit-en', entry.title.en));
    }

    const club = clubInfo(entry.club);
    const stadium = stadiumMap.get(entry.stadium);
    const clubRow = el('div', 'ms-exhibit-club');
    const dot = el('span', 'ms-club-dot');
    dot.style.setProperty('--club-accent', club.accent);
    clubRow.append(
      dot,
      el('span', undefined, `${club.nameHe}${stadium ? ` · ${stadiumShortHe(stadium)}` : ''}`),
    );
    card.append(clubRow);

    const metaParts = [formatFixtureHe(entry), formatMatchDateHe(entry)].filter(Boolean);
    if (metaParts.length) {
      card.append(el('div', 'ms-exhibit-meta', metaParts.join(' · ')));
    }

    return card;
  }

  function renderDetailView(current: Extract<MuseumRoute, { view: 'stadium' | 'team' }>): HTMLElement {
    const shell = el('div', 'ms-shell');

    const back = el('a', 'ms-back', current.view === 'stadium' ? '→ כל האצטדיונים' : '→ כל הקבוצות');
    const parentRoute: MuseumRoute = current.view === 'stadium' ? { view: 'stadiums' } : { view: 'teams' };
    back.href = withBase('/') + writeMuseumRoute(parentRoute);
    back.onclick = (ev) => {
      ev.preventDefault();
      navigate(parentRoute);
    };
    shell.append(back);

    const stadium = current.view === 'stadium' ? stadiumMap.get(current.id) : undefined;
    const team = current.view === 'team' ? teamMap.get(current.id) : undefined;

    const headingText = stadium
      ? stadiumShortHe(stadium)
      : team
        ? team.club.nameHe
        : current.id;

    const stadiumAllExhibits = current.view === 'stadium' ? exhibits.filter((e) => e.stadium === current.id) : [];
    const clubOptions = current.view === 'stadium' ? buildStadiumClubOptions(current.id, stadiumAllExhibits) : [];
    const activeClubOption =
      current.view === 'stadium'
        ? (current.club ? clubOptions.find((o) => o.club.id === current.club) : undefined) ?? clubOptions[0]
        : undefined;

    const list = sortExhibits(
      current.view === 'stadium'
        ? (activeClubOption ? activeClubOption.exhibits : stadiumAllExhibits)
        : team?.exhibits ?? [],
      current.sort,
    );

    const head = el('div', 'ms-title-row');
    head.append(renderDisplayTitle(headingText));

    const controls = el('div', 'ms-detail-controls');
    if (list.length > 0) {
      const sortSel = document.createElement('select');
      sortSel.className = 'ms-sort-select';
      sortSel.setAttribute('aria-label', 'מיון תפאורות');
      const opts: [ExhibitSort, string][] = [
        ['newest', 'חדש ביותר'],
        ['oldest', 'ישן ביותר'],
        ['title', 'שם (א–ת)'],
      ];
      for (const [val, label] of opts) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = label;
        o.selected = current.sort === val;
        sortSel.append(o);
      }
      sortSel.onchange = () => navigate({ ...current, sort: sortSel.value as ExhibitSort }, false);
      controls.append(sortSel);
    }

    const viewParams = stadium ? stadiumClubViewParams(stadium, activeClubOption?.club.id) : {};
    const enterUrl = stadium ? stadiumHref(stadium.id, 'aerial', viewParams.crowd, viewParams.tenant) : '';

    if (stadium) {
      const studioBtn = el('a', 'ms-enter-3d ms-enter-studio');
      const sq = new URLSearchParams({ stadium: stadium.id });
      if (viewParams.tenant) sq.set('tenant', viewParams.tenant);
      studioBtn.href = withBase(`/studio?${sq.toString()}`);
      studioBtn.textContent = 'בנה תפאורה · Studio';
      controls.append(studioBtn);

      const enter = el('a', 'ms-enter-3d');
      enter.href = enterUrl;
      enter.textContent = 'כניסה לאצטדיון 3D';
      const ic = el('span');
      ic.innerHTML = arrowDiagSvg(true);
      enter.append(ic);
      controls.append(enter);
    }

    head.append(controls);
    shell.append(head);

    if (current.view === 'stadium' && clubOptions.length > 1) {
      const clubBar = el('div', 'ms-club-tabs');
      clubBar.setAttribute('role', 'tablist');
      clubBar.setAttribute('aria-label', 'בחירת קבוצה');
      for (const opt of clubOptions) {
        const isActive = opt.club.id === activeClubOption?.club.id;
        const btn = el('button', isActive ? 'ms-club-tab active' : 'ms-club-tab');
        btn.type = 'button';
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', String(isActive));
        btn.dataset.club = opt.club.id;
        btn.style.setProperty('--tab-accent', opt.club.accent);
        const crestWrap = el('span', 'ms-club-tab-crest');
        crestWrap.append(createClubCrestEl(opt.club.nameEn, opt.club.nameHe, 22));
        btn.append(
          crestWrap,
          el('span', 'ms-club-tab-name', opt.club.nameHe),
          el('span', 'ms-club-tab-count', String(opt.count)),
        );
        btn.onclick = () => {
          if (isActive) return;
          navigate({ view: 'stadium', id: current.id, sort: current.sort, club: opt.club.id }, false);
        };
        clubBar.append(btn);
      }
      shell.append(clubBar);
    }

    if (list.length > 0) {
      const grid = el('div', 'ms-exhibits-grid');
      for (const entry of list) grid.append(renderExhibitCard(entry));
      shell.append(grid);
    } else if (stadium) {
      const empty = el('div', 'ms-empty-state');
      const stageWrap = el('div', 'ms-empty-stage');
      stageWrap.append(
        createStadiumTurntable({
          poster: stadium.poster,
          turntable: stadium.turntable,
          alt: `${stadium.name.he} — תצוגה תלת-ממדית עם קהל`,
          badgeText: '360°',
          onOpen: () => location.assign(enterUrl),
        }),
      );
      const copy = el('div', 'ms-empty-copy');
      const clubLabel = activeClubOption ? ` של ${activeClubOption.club.nameHe}` : '';
      copy.append(
        el('h3', undefined, `עדיין אין תפאורות מתועדות${clubLabel} ב${stadiumShortHe(stadium)}`),
        el(
          'p',
          undefined,
          `המודל התלת-ממדי המלא של ${stadium.name.he} (${(stadium.seats ?? stadium.capacity).toLocaleString('he-IL')} מושבים אמיתיים) כבר מוכן עם קהל משחק. אפשר לסובב כאן ב-360° או להיכנס ישר לתוך האצטדיון.`,
        ),
      );
      const cta = el('a', 'ms-enter-3d');
      cta.href = enterUrl;
      cta.textContent = `כניסה ל${stadium.name.he} עם קהל`;
      const ic = el('span');
      ic.innerHTML = arrowDiagSvg(true);
      cta.append(ic);
      copy.append(cta);

      empty.append(stageWrap, copy);
      shell.append(empty);
    }

    return shell;
  }

  function renderFooter(): HTMLElement {
    const footer = el('footer', 'ms-footer');
    const shell = el('div', 'ms-shell');
    const row = el('div', 'ms-footer-row');

    const copy = el('span', 'ms-footer-brand');
    const seal = document.createElement('img');
    seal.className = 'ms-footer-seal';
    seal.src = withBase('/brand/logo-primary.webp');
    seal.alt = '';
    seal.width = 24;
    seal.height = 24;
    copy.append(seal, el('span', undefined, '© מוזיאון התפאורות'));

    const years = el('span', undefined, span);
    years.dir = 'ltr';

    row.append(copy, years);
    shell.append(row);
    footer.append(shell);
    return footer;
  }

  function renderBackdrop(): HTMLElement {
    const wrap = el('div', 'ms-backdrop');
    wrap.setAttribute('aria-hidden', 'true');
    const img = document.createElement('img');
    img.className = 'ms-backdrop-img';
    img.src = withBase('/brand/crowd-bg.webp');
    img.alt = '';
    img.decoding = 'async';
    wrap.append(img);
    return wrap;
  }

  function render() {
    videoObserver?.disconnect();
    root.replaceChildren();
    root.append(renderBackdrop(), renderHeader());
    const main = el('main', 'ms-main');
    if (route.view === 'teams') main.append(renderTeamsView());
    else if (route.view === 'stadium' || route.view === 'team') main.append(renderDetailView(route));
    else main.append(renderStadiumsView());
    root.append(main, renderFooter());
  }

  render();
}
