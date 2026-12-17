import { el } from '../core/dom.js';
import { EVENTS } from '../core/events.js';
import { icon } from '../core/icons.js';
import { debounce, greetingForHour } from '../core/utils.js';

const HOME_SUMMARY_MODULES = Object.freeze(['tugas', 'keuangan']);
const HOME_SUMMARY_LIMIT = 2;

const TONE_CLASSES = new Set(['default', 'success', 'warning', 'danger']);

function buildHero({ profileName, dateText, onQuickAdd }) {
  const hero = el('section', {
    class: 'home-hero',
    'aria-labelledby': 'home-greeting',
  });
  const initial = (profileName || 'S').trim().charAt(0).toUpperCase() || 'S';

  const copy = el('div', { class: 'home-hero__copy' });
  copy.append(
    el('div', { class: 'home-hero__topline' },
      el('p', { class: 'home-hero__date' },
        el('span', { class: 'home-hero__date-icon', html: icon('calendar', 'icon'), 'aria-hidden': 'true' }),
        el('span', { class: 'home-hero__date-text', text: dateText }),
      ),
      el('a', {
        class: 'home-hero__avatar',
        href: '#/pengaturan',
        'aria-label': 'Buka pengaturan profil',
        title: 'Profil',
      }, el('span', { class: 'home-hero__avatar-text', text: initial })),
    ),
    el('h1', { class: 'home-hero__title', id: 'home-greeting' },
      el('span', { class: 'home-hero__title-line', text: `${greetingForHour()} ` }),
      el('span', { class: 'home-hero__name', text: `${profileName}.` }),
    ),
  );

  const actions = el('div', { class: 'home-hero__actions' });
  if (typeof onQuickAdd === 'function') {
    const quickButton = el('button', {
      class: 'home-hero__button home-hero__button--primary',
      type: 'button',
      html: `${icon('plus', 'h-4 w-4')}<span>Catat cepat</span>`,
      title: 'Catat cepat (Alt+N)',
    });
    quickButton.addEventListener('click', () => onQuickAdd());
    actions.append(quickButton);
  }
  actions.append(el('a', {
    class: 'home-hero__button home-hero__button--quiet',
    href: '#/menu',
    html: `${icon('menu', 'h-4 w-4')}<span>Menu</span>`,
  }));

  hero.append(copy, actions);
  return hero;
}

function statMetric(value, label, extraClass = '') {
  return el('span', { class: `home-stat__metric ${extraClass}`.trim() },
    el('span', { class: 'home-stat__metric-value', text: String(value) }),
    el('span', { class: 'home-stat__metric-label', text: label }),
  );
}

function buildSummaryDetails(summary) {
  const details = summary.details;
  if (!details) return null;

  if (summary.moduleId === 'tugas') {
    const active = Number.isFinite(details.active) ? details.active : summary.value;
    const overdue = Number.isFinite(details.overdue) ? details.overdue : 0;
    return el('span', { class: 'home-stat__details home-stat__details--tugas' },
      statMetric(active, 'Aktif'),
      statMetric(overdue, 'Terlambat', overdue > 0 ? 'home-stat__metric--warning' : ''),
    );
  }

  if (summary.moduleId === 'keuangan') {
    const wallets = Array.isArray(details.wallets) ? details.wallets : [];
    const list = el('span', { class: 'home-stat__wallets' });
    if (wallets.length === 0) {
      list.append(el('span', { class: 'home-stat__wallet-empty', text: 'Belum ada dompet.' }));
    } else {
      for (const wallet of wallets) {
        list.append(el('span', { class: 'home-stat__wallet' },
          el('span', { class: 'home-stat__wallet-label', text: wallet.label }),
          el('span', { class: 'home-stat__wallet-value', text: wallet.value }),
        ));
      }
    }
    return el('span', { class: 'home-stat__details home-stat__details--keuangan' }, list);
  }

  return null;
}

function summaryAriaLabel(summary) {
  const details = summary.details;
  if (summary.moduleId === 'tugas' && details) {
    const active = Number.isFinite(details.active) ? details.active : summary.value;
    const overdue = Number.isFinite(details.overdue) ? details.overdue : 0;
    return `${summary.moduleName}: ${active} tugas aktif, ${overdue} terlambat`;
  }
  if (summary.moduleId === 'keuangan' && Array.isArray(details?.wallets) && details.wallets.length > 0) {
    const wallets = details.wallets.map((wallet) => `${wallet.label} ${wallet.value}`).join(', ');
    return `${summary.moduleName}: ${summary.label} ${summary.value}. ${wallets}`;
  }
  return `${summary.moduleName}: ${summary.label} ${summary.value}`;
}

function summaryCard(summary) {
  const tone = TONE_CLASSES.has(summary.tone) ? summary.tone : 'default';
  const card = el('a', {
    class: `home-stat home-stat--${tone}`,
    href: `#/modul/${summary.moduleId}`,
    'aria-label': summaryAriaLabel(summary),
    dataset: { summaryCard: summary.moduleId },
  });

  card.append(
    el('span', { class: 'home-stat__head' },
      el('span', { class: 'home-stat__icon', html: summary.moduleIcon }),
      el('span', { class: 'home-stat__module', text: summary.moduleName }),
      el('span', { class: 'home-stat__arrow', html: icon('arrowRight', 'h-4 w-4') }),
    ),
    el('span', { class: 'home-stat__value', text: summary.value }),
    el('span', { class: 'home-stat__label', text: summary.label }),
  );

  const details = buildSummaryDetails(summary);
  if (details) card.append(details);

  return card;
}

function summarySkeleton() {
  return el('span', { class: 'home-stat-skeleton', 'aria-hidden': 'true' });
}

function buildSummarySection({ onRetry }) {
  const section = el('section', {
    class: 'home-summary',
    'aria-labelledby': 'home-summary-title',
  });

  const head = el('div', { class: 'home-section-head' });
  head.append(
    el('div', {},
      el('p', { class: 'home-section-head__kicker', text: 'Ringkasan' }),
      el('h2', { class: 'home-section-head__title', id: 'home-summary-title', text: 'Hari ini' }),
    ),
    el('a', {
      class: 'home-section-head__link',
      href: '#/menu',
      text: 'Semua modul',
    }),
  );

  const grid = el('div', {
    class: 'home-stats',
    'aria-live': 'polite',
    'aria-busy': 'true',
    dataset: { summaryGrid: 'true' },
  });
  grid.append(summarySkeleton(), summarySkeleton());

  section.append(head, grid);

  const showError = () => {
    grid.setAttribute('aria-busy', 'false');
    const retry = el('button', {
      class: 'home-inline-link',
      type: 'button',
      text: 'Coba lagi',
    });
    retry.addEventListener('click', () => onRetry());
    grid.replaceChildren(el('div', { class: 'home-empty home-empty--inline' },
      el('span', { class: 'home-empty__icon', html: icon('alert', 'h-5 w-5') }),
      el('div', { class: 'home-empty__copy' },
        el('p', { class: 'home-empty__title', text: 'Ringkasan belum bisa dimuat.' }),
        el('p', {
          class: 'home-empty__text',
          text: 'Data modul tetap aman. Muat ulang ringkasan kapan saja.',
        }),
        retry,
      ),
    ));
  };

  return { section, grid, showError };
}

function featureTile(module) {
  return el('a', {
    class: 'home-feature',
    href: `#/modul/${module.id}`,
    'aria-label': `Buka modul ${module.name}`,
    dataset: { featureModule: module.id },
  },
    el('span', { class: 'home-feature__icon', html: module.icon, 'aria-hidden': 'true' }),
    el('span', { class: 'home-feature__title', text: module.name }),
  );
}

function buildFeatureSection(modules) {
  const extras = modules.filter((module) => !HOME_SUMMARY_MODULES.includes(module.id));
  if (extras.length === 0) return null;

  const section = el('section', {
    class: 'home-features',
    'aria-labelledby': 'home-features-title',
  });
  const head = el('div', { class: 'home-section-head' });
  head.append(el('div', {},
    el('p', { class: 'home-section-head__kicker', text: 'Jelajahi' }),
    el('h2', { class: 'home-section-head__title', id: 'home-features-title', text: 'Fitur lainnya' }),
  ));

  const grid = el('nav', { class: 'home-feature-grid', 'aria-label': 'Fitur lainnya' });
  grid.append(...extras.map(featureTile));

  section.append(head, grid);
  return section;
}

export function renderHome(container, {
  registry,
  bus,
  profileName,
  onQuickAdd = null,
}) {
  let disposed = false;
  let requestSequence = 0;

  const dateText = new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date());

  const view = el('div', { class: 'view home-view' });
  const body = el('div', { class: 'home-body' });

  const summary = buildSummarySection({ onRetry: () => loadSummaries() });
  const features = buildFeatureSection(registry.modules);
  body.append(summary.section);
  if (features) body.append(features);

  view.append(buildHero({ profileName, dateText, onQuickAdd }), body);

  async function loadSummaries() {
    const sequence = ++requestSequence;

    try {
      const summaries = await registry.getSummaries();
      if (disposed || sequence !== requestSequence) return;

      summary.grid.setAttribute('aria-busy', 'false');
      const preferred = summaries.filter((item) => HOME_SUMMARY_MODULES.includes(item.moduleId));
      const visible = (preferred.length > 0 ? preferred : summaries).slice(0, HOME_SUMMARY_LIMIT);

      if (visible.length === 0) {
        summary.grid.replaceChildren(el('div', { class: 'home-empty' },
          el('span', { class: 'home-empty__icon', html: icon('folder', 'h-5 w-5') }),
          el('div', { class: 'home-empty__copy' },
            el('p', { class: 'home-empty__title', text: 'Belum ada ringkasan.' }),
            el('p', {
              class: 'home-empty__text',
              text: 'Buka modul untuk mulai mencatat. Ringkasan akan muncul di sini.',
            }),
            el('a', { class: 'home-inline-link', href: '#/menu', text: 'Buka menu' }),
          ),
        ));
        return;
      }

      summary.grid.replaceChildren(...visible.map(summaryCard));
    } catch (error) {
      if (disposed || sequence !== requestSequence) return;
      console.error('[Home] Gagal memuat ringkasan.', error);
      summary.showError();
    }
  }

  const refreshSummaries = debounce(loadSummaries, 140);
  const unsubscribeData = bus.on(EVENTS.DATA_CHANGED, refreshSummaries);
  const unsubscribeImported = bus.on(EVENTS.DATA_IMPORTED, refreshSummaries);
  const unsubscribeCleared = bus.on(EVENTS.DATA_CLEARED, refreshSummaries);

  container.replaceChildren(view);
  loadSummaries();

  return () => {
    disposed = true;
    requestSequence += 1;
    refreshSummaries.cancel();
    unsubscribeData();
    unsubscribeImported();
    unsubscribeCleared();
  };
}
