import {
  APP_INFO,
  DEFAULT_PROFILE_NAME,
  MODULE_MANIFEST_URL,
  PROFILE_NAME_KEY,
} from '../core/config.js';
import { bus } from '../core/bus.js';
import { LocalDatabase } from '../core/db.js';
import { EVENTS } from '../core/events.js';
import { el } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { ModuleRegistry } from '../core/registry.js';
import { PwaController } from '../core/pwa.js';
import {
  describeBackupAge,
  getBackupReminder,
  snoozeBackupReminder,
} from '../core/persistence.js';
import { Router } from '../core/router.js';
import { ThemeController } from '../core/theme.js';
import { UI } from '../core/ui.js';
import { renderHome } from '../views/home.js';
import { createModuleCard } from '../views/module-list.js';
import { renderSearch } from '../views/search.js';
import { renderSettings } from '../views/settings.js';

/**
 * Composition root aplikasi.
 * Core tidak mengenal fitur. Modul ditemukan dari manifest dan mendapat
 * konteks layanan dari registry.
 */
export class App {
  #db;
  #ui;
  #router;
  #registry;
  #pwa;
  #theme;

  #manifestUrl;
  #profileName = DEFAULT_PROFILE_NAME;
  #navigationId = 0;
  #activeCleanup = null;
  #bootWarnings = [];
  #booted = false;

  #routeView;
  #mainView;
  #toastRoot;
  #modalRoot;
  #bottomNav;
  #bootScreen;
  #routeAnnouncer;
  #offlineBanner;
  #offlineBannerIcon;
  #quickAddButton;
  #headerBack;
  #headerBackIcon;
  #headerTitle;
  #searchLink;
  #searchIcon;
  #notificationButton;
  #notificationIcon;
  #notificationBadge;
  #notifications = [];
  #notificationRefreshTimer = null;
  #searchQuery = '';
  #currentPath = '/';
  #previousPath = null;

  constructor({ manifestUrl = MODULE_MANIFEST_URL } = {}) {
    this.#manifestUrl = manifestUrl instanceof URL
      ? manifestUrl
      : new URL(String(manifestUrl), document.baseURI);
  }

  async boot() {
    this.#collectDom();
    this.#theme = new ThemeController();
    this.#paintStaticUi();

    this.#ui = new UI({
      toastRoot: this.#toastRoot,
      modalRoot: this.#modalRoot,
    });
    this.#pwa = new PwaController({
      onUpdateReady: () => {
        this.#ui.toast('Versi baru tersedia. Muat ulang untuk memakai pembaruan.', {
          type: 'info',
          duration: 0,
          action: {
            label: 'Muat ulang',
            onClick: () => this.#pwa.applyUpdate(),
          },
        });
      },
    });
    this.#router = new Router({
      onError: (error) => this.#handleRouteError(error),
    });

    this.#db = new LocalDatabase({
      name: APP_INFO.dbName,
      version: APP_INFO.dbVersion,
      appVersion: APP_INFO.version,
      bus,
    });
    this.#registry = new ModuleRegistry({
      manifestUrl: this.#manifestUrl,
      db: this.#db,
      ui: this.#ui,
      bus,
      navigate: (path, options) => this.#router.navigate(path, options),
    });

    this.#bindGlobalEvents();

    try {
      await this.#db.open();
      const storedName = await this.#db.getSetting(PROFILE_NAME_KEY, DEFAULT_PROFILE_NAME);
      this.#profileName = typeof storedName === 'string' && storedName.trim()
        ? storedName.trim()
        : DEFAULT_PROFILE_NAME;
    } catch (error) {
      console.error('[App] Database gagal dibuka.', error);
      this.#showFatalError(error);
      return;
    }

    try {
      await this.#registry.load();
    } catch (error) {
      console.error('[App] Modul tidak dapat dimuat.', error);
      this.#bootWarnings.push(
        'Manifest modul tidak dapat dimuat. Beranda dan pengaturan tetap bisa dipakai.',
      );
    }

    if (this.#registry.errors.length > 0) {
      this.#bootWarnings.push(
        `${this.#registry.errors.length} modul gagal dimuat. Inti aplikasi tetap berjalan.`,
      );
    }

    this.#renderNavigation();
    this.#registerRoutes();
    await this.#router.start();

    this.#booted = true;
    this.#revealApp();
    this.#showBootWarnings();
    this.#refreshNotifications();
    this.#startPwa();
    this.#maybeRemindBackup();
    this.#openQuickFromLaunchParams();
  }

  #collectDom() {
    this.#routeView = document.querySelector('#route-view');
    this.#mainView = document.querySelector('#main-view');
    this.#toastRoot = document.querySelector('#toast-root');
    this.#modalRoot = document.querySelector('#modal-root');
    this.#bottomNav = document.querySelector('#bottom-nav');
    this.#bootScreen = document.querySelector('#boot-screen');
    this.#routeAnnouncer = document.querySelector('#route-announcer');
    this.#offlineBanner = document.querySelector('#offline-banner');
    this.#offlineBannerIcon = document.querySelector('#offline-banner-icon');
    this.#quickAddButton = document.querySelector('#quick-add');
    this.#headerBack = document.querySelector('#header-back');
    this.#headerBackIcon = document.querySelector('#header-back-icon');
    this.#headerTitle = document.querySelector('#header-title');
    this.#searchLink = document.querySelector('#search-link');
    this.#searchIcon = document.querySelector('#search-icon');
    this.#notificationButton = document.querySelector('#notification-button');
    this.#notificationIcon = document.querySelector('#notification-icon');
    this.#notificationBadge = document.querySelector('#notification-badge');

    if (!this.#routeView || !this.#mainView || !this.#bottomNav || !this.#headerBack) {
      throw new Error('Struktur DOM aplikasi tidak lengkap.');
    }
  }

  #paintStaticUi() {
    for (const element of document.querySelectorAll('[data-app-version]')) {
      element.textContent = APP_INFO.version;
    }
    const quickAddIcon = document.querySelector('#quick-add-icon');
    if (quickAddIcon) quickAddIcon.innerHTML = icon('plus', 'h-5 w-5');
    const sidebarPrivacyIcon = document.querySelector('#sidebar-privacy-icon');
    if (sidebarPrivacyIcon) sidebarPrivacyIcon.innerHTML = icon('lock', 'h-4 w-4');
    if (this.#searchIcon) this.#searchIcon.innerHTML = icon('search', 'h-[18px] w-[18px]');
    if (this.#notificationIcon) this.#notificationIcon.innerHTML = icon('bell', 'h-[18px] w-[18px]');
    if (this.#offlineBannerIcon) this.#offlineBannerIcon.innerHTML = icon('wifiOff', 'h-[15px] w-[15px]');
    if (this.#headerBackIcon) this.#headerBackIcon.innerHTML = icon('arrowLeft', 'h-5 w-5');
    this.#updateConnection();
  }

  #bindGlobalEvents() {
    const updateNetwork = () => {
      this.#updateConnection();
      bus.emit(EVENTS.NETWORK_CHANGE, { online: navigator.onLine });
    };
    window.addEventListener('online', updateNetwork);
    window.addEventListener('offline', updateNetwork);

    // Hash router: jangan biarkan skip-link dianggap sebagai rute aplikasi.
    const skipLink = document.querySelector('.skip-link');
    skipLink?.addEventListener('click', (event) => {
      event.preventDefault();
      this.#mainView?.focus();
    });

    this.#quickAddButton?.addEventListener('click', () => this.#handleQuickAdd());
    this.#headerBack?.addEventListener('click', () => this.#handleHeaderBack());
    this.#notificationButton?.addEventListener('click', () => this.#showNotifications());
    window.addEventListener('keydown', (event) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'n') return;
      event.preventDefault();
      this.#handleQuickAdd();
    });

    bus.on(EVENTS.DB_VERSION_CHANGE, () => {
      if (!this.#ui) return;
      this.#ui.toast('Database diperbarui di tab lain. Muat ulang agar semua tab sinkron.', {
        type: 'warning',
        duration: 0,
        action: {
          label: 'Muat ulang',
          onClick: () => window.location.reload(),
        },
      });
    });

    bus.on(EVENTS.DATA_CHANGED, () => {
      if (this.#notificationRefreshTimer) window.clearTimeout(this.#notificationRefreshTimer);
      this.#notificationRefreshTimer = window.setTimeout(() => {
        this.#notificationRefreshTimer = null;
        this.#refreshNotifications();
      }, 450);
    });

    navigator.serviceWorker?.addEventListener('message', (event) => {
      const data = event.data;
      if (!data || data.type !== 'OPEN_URL' || typeof data.url !== 'string') return;
      try {
        const url = new URL(data.url, window.location.href);
        if (url.origin !== window.location.origin) return;
        if (url.hash.startsWith('#/')) this.#router.navigate(url.hash.slice(1));
      } catch {
        // Abaikan pesan dengan URL yang tidak valid.
      }
    });
  }

  async #handleQuickAdd() {
    if (!this.#booted || this.#ui.hasOpenDialog) return;

    const actions = this.#registry.quickActions;
    if (actions.length === 0) {
      this.#ui.toast('Belum ada modul yang mendukung catat cepat.', { type: 'info' });
      return;
    }

    let moduleId = actions[0].id;
    if (actions.length > 1) {
      const choice = await this.#ui.dialog({
        title: 'Catat cepat',
        description: 'Pilih jenis catatan yang ingin dibuat.',
        actions: [
          ...actions.map((action) => ({
            label: action.name,
            value: action.id,
            variant: 'secondary',
          })),
          { label: 'Batal', value: null, variant: 'ghost' },
        ],
      });
      if (!choice) return;
      moduleId = choice;
    }

    try {
      await this.#registry.runQuickAdd(moduleId);
    } catch (error) {
      console.error('[App] Catat cepat gagal.', error);
      this.#ui.toast('Catatan cepat gagal dibuka. Coba lagi.', { type: 'error' });
    }
  }

  #handleHeaderBack() {
    const path = this.#router?.path ?? '/';
    if (this.#previousPath && this.#previousPath !== path) {
      this.#router.navigate(this.#previousPath);
      return;
    }
    this.#router.navigate('/');
  }

  async #refreshNotifications() {
    if (!this.#notificationBadge || !this.#registry) return;

    try {
      const [moduleNotifications, reminder] = await Promise.all([
        this.#registry.getNotifications(),
        getBackupReminder(this.#db),
      ]);

      const notifications = [...moduleNotifications];
      if (reminder.due) {
        notifications.push({
          id: 'backup-reminder',
          icon: icon('database'),
          title: 'Cadangkan data',
          text: `${describeBackupAge(reminder)}. Ekspor JSON dari Pengaturan agar data aman jika perangkat berganti.`,
          tone: 'warning',
          source: 'Data lokal',
          path: '/pengaturan',
        });
      }

      this.#notifications = notifications;
      this.#paintNotificationBadge();
    } catch (error) {
      console.warn('[App] Notifikasi tidak dapat diperbarui.', error);
    }
  }

  #paintNotificationBadge() {
    if (!this.#notificationBadge || !this.#notificationButton) return;
    const count = this.#notifications.length;
    this.#notificationBadge.hidden = count === 0;
    this.#notificationBadge.textContent = count > 9 ? '9+' : String(count);
    this.#notificationButton.classList.toggle('has-alert', count > 0);
    this.#notificationButton.setAttribute(
      'aria-label',
      count > 0 ? `Buka notifikasi, ${count} perlu perhatian` : 'Buka notifikasi',
    );
  }

  async #showNotifications() {
    if (!this.#ui || this.#ui.hasOpenDialog) return;

    await this.#refreshNotifications();

    const content = el('div', { class: 'notif-list' });

    if (this.#notifications.length === 0) {
      content.append(el('div', { class: 'notif-empty' },
        el('span', { class: 'notif-empty__icon', html: icon('checkCircle') }),
        el('div', {},
          el('p', { class: 'notif-empty__title', text: 'Semua beres' }),
          el('p', {
            class: 'notif-empty__text',
            text: 'Tidak ada tugas atau pengingat yang perlu ditindaklanjuti saat ini.',
          }),
        ),
      ));
    } else {
      for (const notification of this.#notifications) {
        const row = el('button', {
          class: `notif-row notif-row--${notification.tone}`,
          type: 'button',
        });
        row.append(
          el('span', { class: 'notif-row__icon', html: notification.icon }),
          el('span', { class: 'notif-row__body' },
            el('span', { class: 'notif-row__title', text: notification.title }),
            el('span', { class: 'notif-row__text', text: notification.text }),
            el('span', { class: 'notif-row__source', text: notification.source ?? 'Aplikasi' }),
          ),
          el('span', { class: 'notif-row__arrow', html: icon('arrowRight', 'h-4 w-4') }),
        );
        row.addEventListener('click', () => {
          this.#ui.closeAll();
          this.#router.navigate(notification.path);
        });
        content.append(row);
      }
    }

    const total = this.#notifications.length;
    const action = await this.#ui.dialog({
      layout: 'sheet',
      title: 'Notifikasi',
      description: total > 0
        ? `${total} hal perlu perhatian. Daftar ini mengikuti kondisi data saat ini.`
        : 'Tidak ada yang perlu ditindaklanjuti saat ini.',
      content,
      actions: [
        { label: 'Tutup', variant: 'ghost' },
        { label: 'Buka pengaturan', value: 'settings', variant: 'secondary' },
      ],
    });

    if (action === 'settings') this.#router.navigate('/pengaturan');
  }

  #openQuickFromLaunchParams() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('quick') !== '1') return;

    params.delete('quick');
    const query = params.toString();
    const base = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash || '#/'}`;
    window.history.replaceState(null, '', base);
    this.#handleQuickAdd();
  }

  #updateConnection() {
    const online = navigator.onLine;
    if (this.#offlineBanner) this.#offlineBanner.hidden = online;
  }

  #registerRoutes() {
    this.#router.add('/', () => this.#renderHomeRoute());
    this.#router.add('/menu', () => this.#renderMenuRoute());
    this.#router.add('/cari', () => this.#renderSearchRoute());
    this.#router.add('/modul/:id', ({ params }) => this.#renderModuleRoute(params.id));
    this.#router.add('/pengaturan', () => this.#renderSettingsRoute());
    this.#router.setFallback(() => this.#renderNotFoundRoute());
  }

  #renderNavigation() {
    this.#updateQuickAddVisibility(this.#router.path);

    // Bottom navigation: Beranda, Menu, dan Pengaturan. Semua modul tinggal
    // di halaman Menu agar jumlah tab tetap stabil saat modul bertambah.
    this.#bottomNav.replaceChildren(
      this.#makeNavLink({
        href: '#/',
        key: 'home',
        label: 'Beranda',
        iconMarkup: icon('home'),
      }),
      this.#makeNavLink({
        href: '#/menu',
        key: 'menu',
        label: 'Menu',
        iconMarkup: icon('menu'),
      }),
      this.#makeNavLink({
        href: '#/pengaturan',
        key: 'settings',
        label: 'Pengaturan',
        iconMarkup: icon('settings'),
      }),
    );

    this.#renderSidebarNav();
    this.#updateActiveNavigation(this.#router.path);
    this.#updateHeader(this.#router.path);
  }

  #renderSidebarNav() {
    const nav = document.querySelector('#sidebar-nav');
    if (!nav) return;

    const section = (label) => el('p', { class: 'nav-label', text: label });
    const children = [
      section('Ruang'),
      this.#makeSidebarNavLink({
        href: '#/',
        key: 'home',
        label: 'Beranda',
        iconMarkup: icon('home'),
      }),
      this.#makeSidebarNavLink({
        href: '#/menu',
        key: 'menu',
        label: 'Menu modul',
        iconMarkup: icon('menu'),
      }),
      this.#makeSidebarNavLink({
        href: '#/cari',
        key: 'search',
        label: 'Cari modul',
        iconMarkup: icon('search'),
      }),
    ];

    if (this.#registry.modules.length > 0) {
      children.push(el('p', { class: 'nav-label nav-label--spaced', text: 'Modul' }));
      for (const module of this.#registry.modules) {
        children.push(this.#makeSidebarNavLink({
          href: `#/modul/${module.id}`,
          key: `module:${module.id}`,
          label: module.name,
          iconMarkup: module.icon,
        }));
      }
    } else {
      children.push(el('p', { class: 'nav-empty', text: 'Belum ada modul aktif.' }));
    }

    children.push(
      el('p', { class: 'nav-label nav-label--spaced', text: 'Sistem' }),
      this.#makeSidebarNavLink({
        href: '#/pengaturan',
        key: 'settings',
        label: 'Pengaturan & data',
        iconMarkup: icon('settings'),
      }),
    );

    nav.replaceChildren(...children);
  }

  #makeSidebarNavLink({ href, key, label, iconMarkup }) {
    const link = el('a', {
      class: 'nav-item',
      href,
      dataset: { navKey: key },
      title: label,
    });
    link.append(
      el('span', { class: 'nav-item__icon', html: iconMarkup }),
      el('span', { class: 'nav-item__label', text: label }),
    );
    return link;
  }

  #makeNavLink({ href, key, label, iconMarkup }) {
    const link = el('a', {
      class: 'bottom-nav__item',
      href,
      dataset: { navKey: key },
      html: `<span class="bottom-nav__icon">${iconMarkup}</span><span class="bottom-nav__label"></span>`,
    });
    link.querySelector('span:last-child').textContent = label;
    link.title = label;
    return link;
  }

  #updateHeader(path) {
    if (!this.#headerTitle || !this.#headerBack) return;

    const moduleMatch = path.match(/^\/modul\/([^/]+)$/);
    const activeModule = moduleMatch ? this.#registry.getModule(moduleMatch[1]) : null;

    let title = 'Beranda';
    if (path === '/menu') title = 'Menu';
    else if (path === '/cari') title = 'Cari';
    else if (path === '/pengaturan') title = 'Pengaturan';
    else if (activeModule) title = activeModule.name;
    else if (path !== '/') title = 'Tidak ditemukan';

    // Beranda dan Menu punya judul h1 sendiri di dalam view. Header hanya
    // memberi konteks, jadi judulnya bukan heading agar halaman punya satu h1.
    const headerTag = path === '/' || path === '/menu' ? 'p' : 'h1';
    if (this.#headerTitle.tagName.toLowerCase() !== headerTag) {
      const replacement = document.createElement(headerTag);
      replacement.id = this.#headerTitle.id;
      replacement.className = this.#headerTitle.className;
      this.#headerTitle.replaceWith(replacement);
      this.#headerTitle = replacement;
    }

    this.#headerTitle.textContent = title;

    const showBack = path !== '/' && path !== '/menu' && path !== '/pengaturan';
    this.#headerBack.hidden = !showBack;
    this.#headerBack.setAttribute('aria-label', 'Kembali');
    this.#headerBack.dataset.mode = 'back';

    const searching = path === '/cari';
    this.#searchLink?.classList.toggle('is-active', searching);
    if (searching) this.#searchLink?.setAttribute('aria-current', 'page');
    else this.#searchLink?.removeAttribute('aria-current');

    document.body.classList.toggle('is-home', path === '/');
  }

  #updateQuickAddVisibility(path = this.#router?.path ?? '/') {
    const hasQuickAdd = this.#registry.quickActions.length > 0;
    const visible = hasQuickAdd && (path === '/' || path === '/menu');

    if (this.#quickAddButton) this.#quickAddButton.hidden = !visible;
    if (this.#mainView) {
      this.#mainView.style.paddingBottom = visible ? '78px' : '';
    }
  }

  #updateActiveNavigation(path) {
    for (const item of document.querySelectorAll('[data-nav-key]')) {
      const key = item.dataset.navKey;
      let active = false;

      if (key === 'home') active = path === '/';
      else if (key === 'settings') active = path === '/pengaturan';
      else if (key === 'menu') active = path === '/menu';
      else if (key === 'search') active = path === '/cari';
      else if (key.startsWith('module:')) active = path === `/modul/${key.slice(7)}`;

      item.classList.toggle('is-active', active);
      if (active && item.tagName === 'A') item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
  }

  async #renderSearchRoute() {
    const id = await this.#prepareNavigation({
      title: `Cari · ${APP_INFO.shortName}`,
      announce: 'Pencarian',
      path: '/cari',
    });
    if (id === null) return;

    renderSearch(this.#routeView, {
      modules: this.#registry.modules,
      initialQuery: this.#searchQuery,
      onQueryChange: (query) => {
        this.#searchQuery = query;
      },
    });
    this.#activeCleanup = null;
  }

  async #renderMenuRoute() {
    const id = await this.#prepareNavigation({
      title: `Menu · ${APP_INFO.shortName}`,
      announce: 'Menu',
      path: '/menu',
    });
    if (id === null) return;

    const modules = this.#registry.modules;
    const view = el('div', { class: 'view menu-view' });

    const intro = el('section', { class: 'menu-intro' });
    intro.append(
      el('p', { class: 'menu-intro__kicker', text: 'Ruang belajar' }),
      el('h1', { class: 'menu-intro__title', text: 'Pilih modulmu.' }),
      el('p', {
        class: 'menu-intro__text',
        text: modules.length > 0
          ? `${modules.length} modul aktif untuk tugas, uang, dan latihan soal.`
          : 'Modul yang aktif akan muncul di ruang ini.',
      }),
    );
    view.append(intro);

    if (modules.length > 0) {
      const moduleList = el('nav', {
        class: 'module-grid',
        'aria-label': 'Daftar modul',
      });
      for (const module of modules) {
        moduleList.append(createModuleCard(module, { layout: 'grid' }));
      }
      view.append(moduleList);
    } else {
      view.append(el('div', { class: 'empty-card empty-card--wide' },
        el('span', { class: 'empty-card__icon', html: icon('folder') }),
        el('h2', { class: 'empty-card__title', text: 'Belum ada modul' }),
        el('p', {
          class: 'empty-card__text',
          text: 'Tambahkan modul lewat js/modules/modules.json. Setelah termuat, modul akan muncul di halaman ini.',
        }),
      ));
    }

    const spaceNote = el('aside', { class: 'menu-space-note', 'aria-label': 'Ruang modul berikutnya' });
    spaceNote.append(
      el('span', { class: 'menu-space-note__icon', html: icon('plus', 'h-4 w-4') }),
      el('div', {},
        el('p', { class: 'menu-space-note__title', text: 'Ruang untuk modul berikutnya' }),
        el('p', {
          class: 'menu-space-note__text',
          text: 'Modul baru akan muncul di sini saat tersedia.',
        }),
      ),
    );
    view.append(spaceNote);

    this.#routeView.replaceChildren(view);
    this.#activeCleanup = null;
  }

  async #prepareNavigation({ title, announce, path = this.#router.path }) {
    const id = ++this.#navigationId;
    const previousCleanup = this.#activeCleanup;
    this.#activeCleanup = null;

    if (previousCleanup) {
      try {
        await previousCleanup();
      } catch (error) {
        console.error('[App] Cleanup view sebelumnya gagal.', error);
      }
    }

    if (id !== this.#navigationId) return null;

    this.#ui.closeAll();
    document.title = title;
    this.#routeAnnouncer.textContent = announce ? `${announce} dibuka.` : '';
    this.#previousPath = this.#currentPath;
    this.#currentPath = path;
    this.#updateActiveNavigation(path);
    this.#updateHeader(path);
    this.#updateQuickAddVisibility(path);
    this.#mainView?.scrollTo?.({ top: 0, behavior: 'auto' });
    return id;
  }

  async #renderHomeRoute() {
    const id = await this.#prepareNavigation({
      title: `${APP_INFO.name}`,
      announce: 'Beranda',
      path: '/',
    });
    if (id === null) return;

    const cleanup = renderHome(this.#routeView, {
      registry: this.#registry,
      bus,
      profileName: this.#profileName,
      onQuickAdd: () => this.#handleQuickAdd(),
    });

    if (id !== this.#navigationId) {
      cleanup?.();
      return;
    }
    this.#activeCleanup = typeof cleanup === 'function' ? cleanup : null;
  }

  async #renderSettingsRoute() {
    const id = await this.#prepareNavigation({
      title: `Pengaturan · ${APP_INFO.shortName}`,
      announce: 'Pengaturan',
      path: '/pengaturan',
    });
    if (id === null) return;

    const cleanup = renderSettings(this.#routeView, {
      db: this.#db,
      ui: this.#ui,
      pwa: this.#pwa,
      theme: this.#theme,
      version: APP_INFO.version,
      profileName: this.#profileName,
      onProfileNameChange: (nextName) => {
        this.#profileName = nextName;
      },
      onBackupExported: () => this.#refreshNotifications(),
      reload: () => window.location.reload(),
    });
    this.#activeCleanup = typeof cleanup === 'function' ? cleanup : null;
  }

  async #renderModuleRoute(moduleId) {
    const module = this.#registry.getModule(moduleId);

    if (!module) {
      await this.#renderNotFoundRoute(`Modul "${moduleId}" tidak ditemukan.`);
      return;
    }

    const id = await this.#prepareNavigation({
      title: `${module.name} · ${APP_INFO.shortName}`,
      announce: `Modul ${module.name}`,
      path: `/modul/${module.id}`,
    });
    if (id === null) return;

    const view = el('div', { class: 'view module-view' });
    const content = el('div', { class: 'module-content' });
    view.append(content);
    this.#routeView.replaceChildren(view);

    let cleanup;
    try {
      cleanup = await this.#registry.mount(module.id, content, {
        onError: (detail) => {
          if (id !== this.#navigationId) return;
          this.#renderModuleError(content, module, detail.error);
        },
      });
    } catch (error) {
      console.error(`[App] Modul "${module.id}" gagal di-mount.`, error);
      if (id !== this.#navigationId) return;
      this.#renderModuleError(content, module, error);
      return;
    }

    if (id !== this.#navigationId) {
      await cleanup?.();
      return;
    }
    this.#activeCleanup = typeof cleanup === 'function' ? cleanup : null;
  }

  #renderModuleError(container, module, error = null) {
    const card = el('div', { class: 'empty-card empty-card--wide' },
      el('span', { class: 'empty-card__icon empty-card__icon--danger', html: icon('alert') }),
      el('h2', { class: 'empty-card__title', text: 'Modul gagal ditampilkan' }),
      el('p', {
        class: 'empty-card__text',
        text: `Data modul ${module.name} tetap aman. Coba muat ulang modul ini.`,
      }),
      error
        ? el('details', { class: 'fatal-details' },
          el('summary', { text: 'Detail teknis' }),
          el('code', { text: error.message ?? String(error) }),
        )
        : null,
    );
    const actions = el('div', { class: 'empty-actions' });
    const retry = el('button', {
      class: 'btn btn--secondary',
      type: 'button',
      html: `${icon('refresh')}<span>Coba lagi</span>`,
    });
    retry.addEventListener('click', () => this.#router.navigate(`/modul/${module.id}`));
    const home = el('a', {
      class: 'btn btn--ghost',
      href: '#/',
      text: 'Kembali ke beranda',
    });
    actions.append(retry, home);
    card.append(actions);
    container.replaceChildren(card);
  }

  async #renderNotFoundRoute(message = 'Halaman yang kamu cari tidak tersedia.') {
    const id = await this.#prepareNavigation({
      title: `Tidak ditemukan · ${APP_INFO.shortName}`,
      announce: 'Halaman tidak ditemukan',
      path: this.#router.path,
    });
    if (id === null) return;

    const view = el('div', { class: 'view' });
    const card = el('div', { class: 'empty-card empty-card--wide empty-card--page' },
      el('span', { class: 'empty-card__icon', html: icon('folder') }),
      el('h1', { class: 'empty-card__title', text: 'Tidak ditemukan' }),
      el('p', { class: 'empty-card__text', text: message }),
    );
    const actions = el('div', { class: 'empty-actions' });
    actions.append(el('a', { class: 'btn btn--primary', href: '#/', text: 'Kembali ke beranda' }));
    card.append(actions);
    view.append(card);
    this.#routeView.replaceChildren(view);
    this.#activeCleanup = null;
  }

  async #startPwa() {
    const registration = await this.#pwa.register();
    if (registration) {
      this.#pwa.cacheModuleAssets(this.#registry.assetUrls);
    }
  }

  #showBootWarnings() {
    if (!this.#bootWarnings.length) return;
    this.#ui.toast(this.#bootWarnings.join(' '), {
      type: 'warning',
      duration: 7000,
    });
  }

  async #maybeRemindBackup() {
    try {
      const reminder = await getBackupReminder(this.#db);
      if (!reminder.shouldRemind) return;

      // Tandai sudah diingatkan agar toast tidak muncul setiap membuka aplikasi.
      await snoozeBackupReminder(this.#db);
      this.#refreshNotifications();

      this.#ui.toast(
        `${describeBackupAge(reminder)}. Buat cadangan JSON agar data tetap aman jika penyimpanan dibersihkan.`,
        {
          type: 'warning',
          duration: 0,
          action: {
            label: 'Buka pengaturan',
            onClick: () => this.#router.navigate('/pengaturan'),
          },
        },
      );
    } catch (error) {
      console.warn('[App] Pengingat backup tidak dapat diperiksa.', error);
    }
  }

  #showFatalError(error) {
    console.error('[App] Boot gagal.', error);
    this.#hideBootScreen();
    document.body.classList.add('is-ready');

    const view = el('div', { class: 'view' });
    const card = el('div', { class: 'empty-card empty-card--wide empty-card--page' },
      el('span', { class: 'empty-card__icon empty-card__icon--danger', html: icon('alert') }),
      el('h1', { class: 'empty-card__title', text: 'Aplikasi tidak dapat dimulai' }),
      el('p', {
        class: 'empty-card__text',
        text: 'Penyimpanan lokal tidak dapat dibuka. Tutup mode privat, izinkan penyimpanan situs, lalu muat ulang aplikasi.',
      }),
      el('details', { class: 'fatal-details' },
        el('summary', { text: 'Detail teknis' }),
        el('code', { text: error?.message ?? String(error) }),
      ),
    );
    const actions = el('div', { class: 'empty-actions' });
    const retry = el('button', {
      class: 'btn btn--primary',
      type: 'button',
      text: 'Muat ulang aplikasi',
    });
    retry.addEventListener('click', () => window.location.reload());
    actions.append(retry);
    card.append(actions);
    view.append(card);
    this.#routeView.replaceChildren(view);
    this.#activeCleanup = null;
  }

  #hideBootScreen() {
    if (!this.#bootScreen) return;
    this.#bootScreen.classList.add('is-hiding');
    window.setTimeout(() => this.#bootScreen?.remove(), 450);
  }

  #revealApp() {
    document.body.classList.add('is-ready');
    this.#hideBootScreen();
  }

  #handleRouteError(error) {
    console.error('[App] Navigasi gagal.', error);
    this.#ui?.toast('Halaman gagal ditampilkan. Coba lagi.', {
      type: 'error',
    });
  }

  get appReady() {
    return this.#booted;
  }
}
