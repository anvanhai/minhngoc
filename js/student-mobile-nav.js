/**
 * NỀN TẢNG ĐIỀU HƯỚNG & TRẢI NGHIỆM ĐIỆN THOẠI CHO HỌC VIÊN (<= 768px)
 * - Dựng thanh điều hướng dưới cố định (Trang chủ, Giáo trình, Ôn tập kèm huy hiệu, Tự học, Xếp hạng, Thêm)
 *   và bottom sheet "Thêm" (Kho từ vựng, Hồ sơ, Đổi sáng/tối, Đăng xuất).
 * - Khóa cuộn nền khi mở modal (overscroll-behavior: contain).
 * - Hỗ trợ bàn phím ảo (visualViewport): tự cuộn ô đang gõ vào vùng nhìn và tạm ẩn bottom nav khi gõ.
 * - Tuyệt đối không thay đổi giao diện máy tính (> 768px) và không chạy trên trang admin/.
 */

window.StudentMobileNav = (function () {
  'use strict';

  const NAV_ID = 'stu-mob-bottom-nav';
  const SHEET_ID = 'stu-mob-more-sheet';
  let initialized = false;

  function getCurrentPageFile() {
    const p = (window.location.pathname || '').split('/').pop() || 'dashboard.html';
    return p.toLowerCase();
  }

  function isStudentPage() {
    if (window.location.pathname.includes('/admin/')) return false;
    const page = getCurrentPageFile();
    if (page === 'index.html' || page === '' || page === 'test-dictation-compare.html') return false;
    return Boolean(document.querySelector('header.navbar'));
  }

  function syncThemeRowText() {
    const labelEl = document.getElementById('stu-mob-theme-label');
    if (!labelEl) return;
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    labelEl.textContent = isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối';
  }

  function syncProfileInSheet() {
    const nameTarget = document.getElementById('stu-mob-sheet-user-name');
    if (!nameTarget) return;
    const srcName = document.querySelector('.navbar .user-display-name');
    const txt = srcName ? (srcName.textContent || '').trim() : '';
    const nextName = (txt && txt !== 'Đang tải...') ? txt : 'Học viên Minh Ngọc HSK';
    if (nameTarget.textContent !== nextName) {
      nameTarget.textContent = nextName;
    }
  }

  function syncDueBadgeFromHeader() {
    const mobBadge = document.getElementById('stu-mob-due-badge');
    if (!mobBadge) return;
    const srcBadge = document.querySelector('.nav-menu .nav-due-badge');
    if (!srcBadge) return;
    const n = parseInt((srcBadge.textContent || '0').trim(), 10) || 0;
    const nextText = n > 99 ? '99+' : String(n);
    const shouldShow = n > 0 || srcBadge.classList.contains('is-visible');
    if (mobBadge.textContent !== nextText) {
      mobBadge.textContent = nextText;
    }
    if (mobBadge.classList.contains('is-visible') !== shouldShow) {
      mobBadge.classList.toggle('is-visible', shouldShow);
    }
  }

  function openMoreSheet() {
    const sheet = document.getElementById(SHEET_ID);
    const btn = document.getElementById('stu-mob-btn-more');
    if (!sheet) return;
    syncProfileInSheet();
    syncThemeRowText();
    sheet.hidden = false;
    document.body.classList.add('stu-modal-open');
    if (btn) btn.setAttribute('aria-expanded', 'true');
  }

  function closeMoreSheet() {
    const sheet = document.getElementById(SHEET_ID);
    const btn = document.getElementById('stu-mob-btn-more');
    if (!sheet) return;
    sheet.hidden = true;
    syncModalBodyLock();
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function syncModalBodyLock() {
    const hasActiveModal = Boolean(document.querySelector('.modal-overlay.active'));
    const sheet = document.getElementById(SHEET_ID);
    const hasSheetOpen = Boolean(sheet && !sheet.hidden);
    const fbPopup = document.getElementById('feedback-popup-modal-overlay');
    const shouldLock = hasActiveModal || hasSheetOpen || Boolean(fbPopup);
    if (document.body.classList.contains('stu-modal-open') !== shouldLock) {
      document.body.classList.toggle('stu-modal-open', shouldLock);
    }
  }

  function buildBottomNavAndSheet() {
    if (document.getElementById(NAV_ID)) return;

    const cur = getCurrentPageFile();
    const isActive = (files) => files.includes(cur);

    const nav = document.createElement('nav');
    nav.id = NAV_ID;
    nav.className = 'stu-mob-bottom-nav';
    nav.setAttribute('aria-label', 'Điều hướng nhanh học viên');

    const links = [
      { href: 'dashboard.html', icon: '🏠', label: 'Trang chủ', active: isActive(['dashboard.html']) },
      { href: 'curriculum.html', icon: '📖', label: 'Giáo trình', active: isActive(['curriculum.html', 'lesson.html']) },
      { href: 'review.html', icon: '🧠', label: 'Ôn tập', active: isActive(['review.html']), hasBadge: true },
      { href: 'self-study.html', icon: '🃏', label: 'Tự học', active: isActive(['self-study.html']), aria: 'Tự học và luyện tập' },
      { href: 'leaderboard.html', icon: '🏆', label: 'Xếp hạng', active: isActive(['leaderboard.html']) }
    ];

    links.forEach(item => {
      const a = document.createElement('a');
      a.href = item.href;
      a.className = `stu-mob-nav-item${item.active ? ' is-active' : ''}`;
      if (item.active) a.setAttribute('aria-current', 'page');
      if (item.aria) a.setAttribute('aria-label', item.aria);

      const iconWrap = document.createElement('span');
      iconWrap.className = 'stu-mob-nav-icon';
      iconWrap.setAttribute('aria-hidden', 'true');
      iconWrap.textContent = item.icon;

      if (item.hasBadge) {
        const badge = document.createElement('span');
        badge.id = 'stu-mob-due-badge';
        badge.className = 'nav-due-badge stu-mob-due-badge';
        badge.textContent = '0';
        iconWrap.appendChild(badge);
      }

      const txt = document.createElement('span');
      txt.className = 'stu-mob-nav-label';
      txt.textContent = item.label;

      a.appendChild(iconWrap);
      a.appendChild(txt);
      nav.appendChild(a);
    });

    // Nút "Thêm" mở bottom sheet (Kho từ vựng, Hồ sơ, Sáng/Tối, Đăng xuất)
    const moreActive = isActive(['vocab-practice.html']);
    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.id = 'stu-mob-btn-more';
    moreBtn.className = `stu-mob-nav-item${moreActive ? ' is-active' : ''}`;
    moreBtn.setAttribute('aria-haspopup', 'dialog');
    moreBtn.setAttribute('aria-controls', SHEET_ID);
    moreBtn.setAttribute('aria-expanded', 'false');

    const moreIcon = document.createElement('span');
    moreIcon.className = 'stu-mob-nav-icon';
    moreIcon.setAttribute('aria-hidden', 'true');
    moreIcon.textContent = '⋯';

    const moreTxt = document.createElement('span');
    moreTxt.className = 'stu-mob-nav-label';
    moreTxt.textContent = 'Thêm';

    moreBtn.appendChild(moreIcon);
    moreBtn.appendChild(moreTxt);
    moreBtn.addEventListener('click', openMoreSheet);
    nav.appendChild(moreBtn);

    document.body.appendChild(nav);

    // Bottom sheet "Thêm"
    const sheet = document.createElement('div');
    sheet.id = SHEET_ID;
    sheet.className = 'stu-mob-sheet-overlay';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-labelledby', 'stu-mob-sheet-title');
    sheet.hidden = true;

    const panel = document.createElement('div');
    panel.className = 'stu-mob-sheet-panel';

    const handle = document.createElement('div');
    handle.className = 'stu-mob-sheet-handle';
    handle.setAttribute('aria-hidden', 'true');
    panel.appendChild(handle);

    const header = document.createElement('div');
    header.className = 'stu-mob-sheet-header';

    const userBox = document.createElement('div');
    userBox.className = 'stu-mob-sheet-profile';
    const titleEl = document.createElement('div');
    titleEl.id = 'stu-mob-sheet-title';
    titleEl.className = 'stu-mob-sheet-title';
    titleEl.textContent = '👤 ';
    const userNameSpan = document.createElement('span');
    userNameSpan.id = 'stu-mob-sheet-user-name';
    userNameSpan.textContent = 'Học viên';
    titleEl.appendChild(userNameSpan);

    const subEl = document.createElement('div');
    subEl.className = 'stu-mob-sheet-sub';
    subEl.textContent = 'Tài khoản học viên · Minh Ngọc HSK';
    userBox.appendChild(titleEl);
    userBox.appendChild(subEl);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'stu-mob-sheet-close';
    closeBtn.setAttribute('aria-label', 'Đóng menu Thêm');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', closeMoreSheet);

    header.appendChild(userBox);
    header.appendChild(closeBtn);
    panel.appendChild(header);

    const list = document.createElement('div');
    list.className = 'stu-mob-sheet-list';

    // 1. Kho từ vựng & luyện tập
    const vocabLink = document.createElement('a');
    vocabLink.href = 'vocab-practice.html';
    vocabLink.className = `stu-mob-sheet-row${moreActive ? ' is-current' : ''}`;
    vocabLink.textContent = '📚 Kho từ vựng & Luyện thêm';
    list.appendChild(vocabLink);

    // 2. Đổi giao diện sáng/tối
    const themeBtn = document.createElement('button');
    themeBtn.type = 'button';
    themeBtn.className = 'stu-mob-sheet-row';
    const themeSpan = document.createElement('span');
    themeSpan.id = 'stu-mob-theme-label';
    themeSpan.textContent = '🌗 Đổi giao diện Sáng / Tối';
    themeBtn.appendChild(document.createTextNode('🌗 '));
    themeBtn.appendChild(themeSpan);
    themeBtn.addEventListener('click', (e) => {
      if (typeof window.toggleTheme === 'function') {
        window.toggleTheme(e);
      } else {
        const headerToggle = document.getElementById('theme-toggle');
        if (headerToggle) headerToggle.click();
      }
      setTimeout(syncThemeRowText, 30);
    });
    list.appendChild(themeBtn);

    // 3. Đăng xuất
    const logoutBtn = document.createElement('button');
    logoutBtn.type = 'button';
    logoutBtn.className = 'stu-mob-sheet-row is-danger';
    logoutBtn.textContent = '🚪 Đăng xuất';
    logoutBtn.addEventListener('click', () => {
      closeMoreSheet();
      if (window.Auth && typeof window.Auth.logout === 'function') {
        window.Auth.logout();
      } else {
        const hdrLogout = document.querySelector('.navbar .btn-logout');
        if (hdrLogout) hdrLogout.click();
      }
    });
    list.appendChild(logoutBtn);

    panel.appendChild(list);
    sheet.appendChild(panel);
    sheet.addEventListener('click', (e) => {
      if (e.target === sheet) closeMoreSheet();
    });
    document.body.appendChild(sheet);

    document.body.classList.add('has-stu-mob-nav');
    syncProfileInSheet();
    syncThemeRowText();
    syncDueBadgeFromHeader();
  }

  function setupObserversAndKeyboardSupport() {
    // 1. Theo dõi đích danh từng nguồn (KHÔNG observe document.body với childList+subtree để tránh vòng lặp vô hạn)
    if (typeof MutationObserver !== 'undefined') {
      const headerDueBadge = document.querySelector('.nav-menu .nav-due-badge');
      if (headerDueBadge) {
        const badgeObs = new MutationObserver(() => syncDueBadgeFromHeader());
        badgeObs.observe(headerDueBadge, {
          attributes: true,
          attributeFilter: ['class'],
          childList: true,
          characterData: true,
          subtree: true
        });
      }

      const headerUserName = document.querySelector('.navbar .user-display-name');
      if (headerUserName) {
        const userObs = new MutationObserver(() => syncProfileInSheet());
        userObs.observe(headerUserName, {
          childList: true,
          characterData: true,
          subtree: true
        });
      }

      const modalClassObs = new MutationObserver(() => syncModalBodyLock());
      const observeModalEl = (el) => {
        if (!el || el.dataset.stuMobObserved === '1') return;
        el.dataset.stuMobObserved = '1';
        modalClassObs.observe(el, { attributes: true, attributeFilter: ['class'] });
      };
      document.querySelectorAll('.modal-overlay').forEach(observeModalEl);

      // Chỉ theo dõi con trực tiếp của body (subtree: false) để bắt popup tạo động như feedback-popup / notif-popup
      const bodyDirectObs = new MutationObserver((mutations) => {
        let shouldCheck = false;
        for (const m of mutations) {
          m.addedNodes.forEach((node) => {
            if (node && node.nodeType === 1) {
              if (node.classList && node.classList.contains('modal-overlay')) {
                observeModalEl(node);
                shouldCheck = true;
              } else if (node.id === 'feedback-popup-modal-overlay') {
                shouldCheck = true;
              }
            }
          });
          if (m.removedNodes && m.removedNodes.length > 0) {
            shouldCheck = true;
          }
        }
        if (shouldCheck) syncModalBodyLock();
      });
      bodyDirectObs.observe(document.body, { childList: true, subtree: false });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const sheet = document.getElementById(SHEET_ID);
        if (sheet && !sheet.hidden) closeMoreSheet();
      }
    });

    // 2. Hỗ trợ bàn phím ảo trên điện thoại (visualViewport + scrollIntoView)
    const updateKeyboardState = () => {
      if (!window.visualViewport) return;
      const isNarrow = window.matchMedia('(max-width: 768px)').matches;
      if (!isNarrow) {
        document.body.classList.remove('stu-kbd-open');
        return;
      }
      const heightRatio = window.visualViewport.height / (window.innerHeight || window.visualViewport.height);
      const isKbd = heightRatio < 0.78;
      document.body.classList.toggle('stu-kbd-open', isKbd);
      document.documentElement.style.setProperty('--stu-vvh', `${Math.round(window.visualViewport.height)}px`);
    };

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', updateKeyboardState);
      window.visualViewport.addEventListener('scroll', updateKeyboardState);
    }

    document.addEventListener('focusin', (e) => {
      const target = e.target;
      if (!target || !target.matches || !target.matches('input, textarea, select')) return;
      if (!window.matchMedia('(max-width: 768px)').matches) return;
      setTimeout(() => {
        try {
          const r = target.getBoundingClientRect();
          const visH = window.visualViewport ? window.visualViewport.height : window.innerHeight;
          if (r.bottom > visH - 24 || r.top < 56) {
            target.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }
        } catch (_) {}
      }, 240);
    });

    // 3. Tự động giữ màn hình sáng (Screen Wake Lock) khi học viên đang nghe audio (Nghe viết / Bài nghe / Nhận xét)
    let mediaWakeLock = null;
    const acquireMediaWakeLock = async () => {
      if (mediaWakeLock) return;
      try {
        if (navigator.wakeLock && typeof navigator.wakeLock.request === 'function') {
          mediaWakeLock = await navigator.wakeLock.request('screen');
          mediaWakeLock.addEventListener('release', () => { mediaWakeLock = null; });
        }
      } catch (_) {}
    };
    const maybeReleaseMediaWakeLock = () => {
      if (!mediaWakeLock) return;
      const anyPlaying = Array.from(document.querySelectorAll('audio')).some(a => !a.paused && !a.ended);
      if (!anyPlaying && document.body.dataset.recordingActive !== 'true') {
        try { void mediaWakeLock.release(); } catch (_) {}
        mediaWakeLock = null;
      }
    };
    document.addEventListener('play', (e) => {
      if (e.target && e.target.tagName === 'AUDIO') void acquireMediaWakeLock();
    }, true);
    document.addEventListener('pause', (e) => {
      if (e.target && e.target.tagName === 'AUDIO') maybeReleaseMediaWakeLock();
    }, true);
    document.addEventListener('ended', (e) => {
      if (e.target && e.target.tagName === 'AUDIO') maybeReleaseMediaWakeLock();
    }, true);
  }

  function init() {
    if (initialized) return;
    if (!isStudentPage()) return;
    initialized = true;
    buildBottomNavAndSheet();
    setupObserversAndKeyboardSupport();
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    init,
    openMoreSheet,
    closeMoreSheet,
    syncDueBadgeFromHeader
  };
})();
