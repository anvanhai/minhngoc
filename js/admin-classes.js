/**
 * LOGIC QUẢN LÝ DANH SÁCH LỚP HỌC (admin/classes.html)
 * - Gom nhóm theo cấp HSK của giáo trình (HSK 1..9, Khác), thu/mở từng nhóm có nhớ localStorage.
 * - Tìm kiếm tiếng Việt không dấu theo tên lớp & giáo trình, lọc cấp HSK, lọc trạng thái, sắp xếp, đổi kiểu Thẻ / Danh sách gọn.
 * - Đồng bộ trạng thái lên URL (?q=&level=&status=&sort=&view=), hỗ trợ quay lại từ Chi tiết lớp.
 * - Menu "⋯" (popover desktop / bottom sheet mobile), giữ nguyên phân quyền và quy trình xác nhận xóa lớp.
 */

(function (global) {
  'use strict';

  const COLLAPSE_STORAGE_KEY = 'minhngoc_admin_classes_collapsed_v1';
  const LAST_QUERY_SESSION_KEY = 'minhngoc_admin_classes_last_query_v1';
  const VALID_STATUSES = new Set(['all', 'ongoing', 'paused', 'completed']);
  const VALID_SORTS = new Set(['start_desc', 'name_asc', 'students_desc', 'progress_desc']);
  const VALID_VIEWS = new Set(['card', 'list']);

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function normalizeVi(str) {
    return String(str == null ? '' : str)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseHskLevel(rawLevel) {
    const clean = String(rawLevel == null ? '' : rawLevel).trim();
    if (!clean) return null;
    const match = clean.match(/^hsk\s*([1-9])$/i);
    if (!match) return null;
    const num = parseInt(match[1], 10);
    return { key: `HSK${num}`, label: `HSK ${num}`, order: num };
  }

  /**
   * Xác định nhóm HSK của lớp dựa trên cấp của giáo trình mà lớp đang dùng.
   * Fallback sang cls.level chỉ khi chưa nạp được danh mục giáo trình.
   */
  function resolveClassGroupMeta(cls, curriculumsById) {
    const currMap = curriculumsById instanceof Map ? curriculumsById : new Map();
    const currFromMap = cls && cls.curriculum_id ? currMap.get(cls.curriculum_id) : null;
    const currLevelRaw = (cls && cls.curriculum && cls.curriculum.level)
      || (currFromMap && currFromMap.level)
      || '';

    const parsedCurr = parseHskLevel(currLevelRaw);
    if (parsedCurr) {
      return { ...parsedCurr, sourceLevel: currLevelRaw };
    }

    // Nếu giáo trình có cấp nhưng không thuộc HSK 1..9 (vd: GIAO_TIEP) hoặc bị trống
    if (currFromMap || (cls && cls.curriculum && cls.curriculum.id)) {
      return { key: 'OTHER', label: 'Khác', order: 99, sourceLevel: currLevelRaw || '' };
    }

    // Fallback khi lớp chưa có giáo trình hoặc chưa tải được bảng giáo trình
    const parsedClass = parseHskLevel(cls && cls.level);
    if (parsedClass && currMap.size === 0) {
      return { ...parsedClass, sourceLevel: cls.level || '' };
    }
    return { key: 'OTHER', label: 'Khác', order: 99, sourceLevel: '' };
  }

  function computeProgressInfo(cls) {
    const total = Number((cls && cls.curriculum && cls.curriculum.total_lessons) || cls.total_lessons || 0);
    const current = Math.max(0, Number(cls && cls.current_lesson_order != null ? cls.current_lesson_order : 1));
    if (total <= 0) {
      return { current, total: 0, percent: 0, label: `Bài ${current}/0` };
    }
    const clampedCurrent = Math.min(current, total);
    const percent = Math.max(0, Math.min(100, Math.round((clampedCurrent / total) * 100)));
    return { current, total, percent, label: `Bài ${current}/${total}` };
  }

  function enrichClassesList(rawClasses, curriculumsCache) {
    const currById = new Map();
    (Array.isArray(curriculumsCache) ? curriculumsCache : []).forEach(cur => {
      if (cur && cur.id) currById.set(cur.id, cur);
    });

    return (Array.isArray(rawClasses) ? rawClasses : []).map(cls => {
      const currObj = cls && cls.curriculum_id ? currById.get(cls.curriculum_id) : null;
      const currTitle = (cls && cls.curriculum && cls.curriculum.title)
        || (currObj && currObj.title)
        || cls.curriculum_title
        || 'Chưa gán giáo trình';
      const totalLessons = Number(
        (cls && cls.curriculum && cls.curriculum.total_lessons)
        || (currObj && currObj.total_lessons)
        || cls.total_lessons
        || 0
      );
      const currLevel = (cls && cls.curriculum && cls.curriculum.level)
        || (currObj && currObj.level)
        || '';

      const enriched = {
        ...cls,
        name: (cls && cls.name && String(cls.name).trim()) ? String(cls.name).trim() : 'Lớp chưa đặt tên',
        status: (cls && cls.status && ['ongoing', 'paused', 'completed'].includes(cls.status)) ? cls.status : 'ongoing',
        activeStudentCount: Number(cls && cls.activeStudentCount != null ? cls.activeStudentCount : (cls && cls.active_student_count ? cls.active_student_count : 0)),
        curriculum: {
          id: cls.curriculum_id || (cls.curriculum && cls.curriculum.id) || null,
          title: currTitle,
          level: currLevel,
          total_lessons: totalLessons
        }
      };

      const groupMeta = resolveClassGroupMeta(enriched, currById);
      const progress = computeProgressInfo(enriched);
      const startTime = enriched.start_date ? Date.parse(enriched.start_date) : NaN;
      const createdTime = enriched.created_at ? Date.parse(enriched.created_at) : NaN;

      enriched._groupKey = groupMeta.key;
      enriched._groupLabel = groupMeta.label;
      enriched._groupOrder = groupMeta.order;
      enriched._progress = progress;
      enriched._sortDateMs = Number.isFinite(startTime) ? startTime : (Number.isFinite(createdTime) ? createdTime : 0);
      enriched._searchBlob = `${normalizeVi(enriched.name)} ${normalizeVi(currTitle)}`;
      enriched._hasLevelMismatch = Boolean(
        currLevel && cls.level && normalizeVi(currLevel) !== normalizeVi(cls.level)
      );
      return enriched;
    });
  }

  function filterAndSortClasses(classes, state) {
    const qNorm = normalizeVi(state && state.q ? state.q : '');
    const statusFilter = (state && VALID_STATUSES.has(state.status)) ? state.status : 'all';
    const levelFilter = (state && state.level) ? String(state.level) : 'all';
    const sortBy = (state && VALID_SORTS.has(state.sort)) ? state.sort : 'start_desc';

    const byQueryAndStatus = (classes || []).filter(cls => {
      if (statusFilter !== 'all' && cls.status !== statusFilter) return false;
      if (qNorm && !cls._searchBlob.includes(qNorm)) return false;
      return true;
    });

    const filtered = byQueryAndStatus.filter(cls => {
      if (levelFilter !== 'all' && cls._groupKey !== levelFilter) return false;
      return true;
    });

    const sorted = filtered.slice().sort((a, b) => {
      if (sortBy === 'name_asc') {
        return a.name.localeCompare(b.name, 'vi', { numeric: true, sensitivity: 'base' });
      }
      if (sortBy === 'students_desc') {
        if (b.activeStudentCount !== a.activeStudentCount) return b.activeStudentCount - a.activeStudentCount;
        return a.name.localeCompare(b.name, 'vi', { numeric: true, sensitivity: 'base' });
      }
      if (sortBy === 'progress_desc') {
        if (b._progress.percent !== a._progress.percent) return b._progress.percent - a._progress.percent;
        if (b._progress.current !== a._progress.current) return b._progress.current - a._progress.current;
        return a.name.localeCompare(b.name, 'vi', { numeric: true, sensitivity: 'base' });
      }
      // start_desc (mặc định: ngày mở lớp mới nhất)
      if (b._sortDateMs !== a._sortDateMs) return b._sortDateMs - a._sortDateMs;
      return a.name.localeCompare(b.name, 'vi', { numeric: true, sensitivity: 'base' });
    });

    return { byQueryAndStatus, filtered: sorted };
  }

  function groupClassesByLevel(classes) {
    const map = new Map();
    (classes || []).forEach(cls => {
      const key = cls._groupKey || 'OTHER';
      if (!map.has(key)) {
        map.set(key, {
          key,
          label: cls._groupLabel || 'Khác',
          order: cls._groupOrder != null ? cls._groupOrder : 99,
          classes: [],
          totalStudents: 0,
          hasOngoing: false
        });
      }
      const g = map.get(key);
      g.classes.push(cls);
      g.totalStudents += Number(cls.activeStudentCount || 0);
      if (cls.status === 'ongoing') g.hasOngoing = true;
    });
    return Array.from(map.values()).sort((a, b) => a.order - b.order);
  }

  function parseStateFromSearch(searchStr) {
    const params = new URLSearchParams(searchStr || '');
    const rawLevel = (params.get('level') || 'all').trim();
    const validLevel = (rawLevel === 'all' || rawLevel === 'OTHER' || /^HSK[1-9]$/.test(rawLevel))
      ? rawLevel
      : 'all';
    const rawStatus = (params.get('status') || 'all').trim();
    const rawSort = (params.get('sort') || 'start_desc').trim();
    const rawView = (params.get('view') || 'card').trim();

    return {
      q: params.get('q') || '',
      level: validLevel,
      status: VALID_STATUSES.has(rawStatus) ? rawStatus : 'all',
      sort: VALID_SORTS.has(rawSort) ? rawSort : 'start_desc',
      view: VALID_VIEWS.has(rawView) ? rawView : 'card'
    };
  }

  function serializeStateToQuery(state) {
    const params = new URLSearchParams();
    if (state.q && state.q.trim()) params.set('q', state.q.trim());
    if (state.level && state.level !== 'all') params.set('level', state.level);
    if (state.status && state.status !== 'all') params.set('status', state.status);
    if (state.sort && state.sort !== 'start_desc') params.set('sort', state.sort);
    if (state.view && state.view !== 'card') params.set('view', state.view);
    return params.toString();
  }

  const Helpers = {
    escapeHtml,
    normalizeVi,
    parseHskLevel,
    resolveClassGroupMeta,
    computeProgressInfo,
    enrichClassesList,
    filterAndSortClasses,
    groupClassesByLevel,
    parseStateFromSearch,
    serializeStateToQuery
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Helpers;
  }
  if (global) {
    global.__AdminClassesHelpers = Helpers;
  }

  if (typeof document === 'undefined') return;

  // ===========================================================================
  // KHỞI TẠO GIAO DIỆN TRANG admin/classes.html
  // ===========================================================================
  document.addEventListener('DOMContentLoaded', async function () {
    const authData = await window.Auth.requireAuth(['admin', 'teacher'], '../index.html');
    if (!authData) return;
    window.Auth.renderNavbarUserInfo(authData.profile);

    // Phần tử giao diện chính
    const classesContainer = document.getElementById('classes-container');
    const pageAlert = document.getElementById('page-alert');
    const summaryBar = document.getElementById('cls-summary-bar');
    const levelChipsEl = document.getElementById('cls-level-chips');
    const searchInput = document.getElementById('cls-search-input');
    const searchClearBtn = document.getElementById('cls-search-clear');
    const statusSelect = document.getElementById('cls-status-select');
    const sortSelect = document.getElementById('cls-sort-select');
    const btnExpandAll = document.getElementById('cls-btn-expand-all');
    const btnCollapseAll = document.getElementById('cls-btn-collapse-all');

    // Mobile filter sheet
    const btnMobileFilter = document.getElementById('cls-btn-mobile-filter');
    const mobileFilterBadge = document.getElementById('cls-mobile-filter-badge');
    const filterSheet = document.getElementById('cls-filter-sheet');
    const filterSheetClose = document.getElementById('cls-filter-sheet-close');
    const mobileStatusSelect = document.getElementById('cls-mobile-status');
    const mobileSortSelect = document.getElementById('cls-mobile-sort');
    const mobileExpandAllBtn = document.getElementById('cls-mobile-expand-all');
    const mobileCollapseAllBtn = document.getElementById('cls-mobile-collapse-all');
    const mobileResetFiltersBtn = document.getElementById('cls-mobile-reset-filters');
    const mobileApplyFiltersBtn = document.getElementById('cls-mobile-apply-filters');

    // Action menu ("⋯"): Desktop popover & Mobile bottom sheet
    const actionPopover = document.getElementById('cls-action-popover');
    const actionSheet = document.getElementById('cls-action-sheet');
    const actionSheetTitle = document.getElementById('cls-action-sheet-title');
    const actionSheetBody = document.getElementById('cls-action-sheet-body');
    const actionSheetClose = document.getElementById('cls-action-sheet-close');

    // Create / Edit / Delete Modals (giữ nguyên chức năng & xác nhận hiện có)
    const modalCreateClass = document.getElementById('modal-create-class');
    const btnOpenCreateClass = document.getElementById('btn-open-create-class');
    const formCreateClass = document.getElementById('form-create-class');
    const selectCurriculum = document.getElementById('class-curriculum');
    const inputStartDate = document.getElementById('class-start-date');
    const modalAlert = document.getElementById('modal-alert');
    const btnSubmitClass = document.getElementById('btn-submit-class');

    const modalEditClass = document.getElementById('modal-edit-class');
    const formEditClass = document.getElementById('form-edit-class');
    const editClassId = document.getElementById('edit-class-id');
    const editClassName = document.getElementById('edit-class-name');
    const editClassCurriculum = document.getElementById('edit-class-curriculum');
    const editClassLevel = document.getElementById('edit-class-level');
    const editClassTeacher = document.getElementById('edit-class-teacher');
    const editClassStartDate = document.getElementById('edit-class-start-date');
    const editClassEndDate = document.getElementById('edit-class-end-date');
    const editClassUnlockMode = document.getElementById('edit-class-unlock-mode');
    const editClassStatus = document.getElementById('edit-class-status');
    const editClassModalAlert = document.getElementById('edit-class-modal-alert');
    const btnSubmitEditClass = document.getElementById('btn-submit-edit-class');

    const modalDeleteClass = document.getElementById('modal-delete-class');
    const deleteClassLoading = document.getElementById('delete-class-loading');
    const deleteClassContent = document.getElementById('delete-class-content');
    const deleteClassSafeRecommend = document.getElementById('delete-class-safe-recommend');
    const btnArchiveClassInstead = document.getElementById('btn-archive-class-instead');
    const deleteClassDisplayName = document.getElementById('delete-class-display-name');
    const deleteClassStatsList = document.getElementById('delete-class-stats-list');
    const inputConfirmDeleteClassName = document.getElementById('input-confirm-delete-class-name');
    const btnConfirmDeleteClass = document.getElementById('btn-confirm-delete-class');

    let curriculumsCache = [];
    let teachersCache = [];
    let classesList = [];
    let pendingDeleteClassId = null;
    let pendingDeleteClassName = '';
    let activeMenuTriggerBtn = null;
    let activeMenuClassId = null;

    // Đo chiều cao navbar để thanh công cụ dính sát ngay dưới navbar (kể cả khi mobile wrap)
    function syncNavbarHeightVar() {
      const nav = document.querySelector('.navbar');
      if (nav) {
        const h = Math.max(48, Math.round(nav.getBoundingClientRect().height));
        document.documentElement.style.setProperty('--cls-navbar-h', `${h}px`);
      }
    }
    syncNavbarHeightVar();
    window.addEventListener('resize', () => {
      syncNavbarHeightVar();
      closeActionMenus(false);
    });

    // Khôi phục trạng thái bộ lọc từ URL (hoặc sessionStorage nếu quay lại từ class-detail.html)
    let initialSearch = window.location.search;
    if (!initialSearch && document.referrer && document.referrer.includes('class-detail.html')) {
      try {
        const savedQ = sessionStorage.getItem(LAST_QUERY_SESSION_KEY);
        if (savedQ) {
          initialSearch = `?${savedQ}`;
          window.history.replaceState(null, '', `${window.location.pathname}?${savedQ}`);
        }
      } catch (_) {}
    }

    const uiState = parseStateFromSearch(initialSearch);

    // Đọc/lưu trạng thái thu/mở từng nhóm HSK trong localStorage (bọc try/catch)
    function readCollapsedMap() {
      try {
        const raw = localStorage.getItem(COLLAPSE_STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
      } catch (_) {
        return {};
      }
    }

    function writeCollapsedMap(map) {
      try {
        localStorage.setItem(COLLAPSE_STORAGE_KEY, JSON.stringify(map || {}));
      } catch (_) {}
    }

    let collapsedMap = readCollapsedMap();

    function isGroupCollapsed(group, totalLoadedCount) {
      // Khi đang tìm kiếm hoặc lọc riêng 1 cấp -> luôn mở để kết quả hiện ngay
      if (uiState.q.trim() !== '' || uiState.level !== 'all') {
        return false;
      }
      if (Object.prototype.hasOwnProperty.call(collapsedMap, group.key)) {
        return Boolean(collapsedMap[group.key]);
      }
      // Mặc định: mở tất cả nếu <= 12 lớp; nhiều hơn 12 lớp thì chỉ mở nhóm có lớp đang học
      if (totalLoadedCount <= 12) return false;
      return !group.hasOngoing;
    }

    function syncUrlAndControls() {
      const qs = serializeStateToQuery(uiState);
      const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
      try {
        if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
          window.history.replaceState(null, '', nextUrl);
        }
        sessionStorage.setItem(LAST_QUERY_SESSION_KEY, qs);
      } catch (_) {}

      if (searchInput && searchInput.value !== uiState.q) searchInput.value = uiState.q;
      if (searchClearBtn) searchClearBtn.style.display = uiState.q ? 'inline-flex' : 'none';
      if (statusSelect) statusSelect.value = uiState.status;
      if (sortSelect) sortSelect.value = uiState.sort;
      if (mobileStatusSelect) mobileStatusSelect.value = uiState.status;
      if (mobileSortSelect) mobileSortSelect.value = uiState.sort;

      document.querySelectorAll('.cls-view-btn[data-view]').forEach(btn => {
        const active = btn.getAttribute('data-view') === uiState.view;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });

      // Đếm số bộ lọc đang kích hoạt cho badge trên nút "Bộ lọc" ở mobile
      let activeCount = 0;
      if (uiState.status !== 'all') activeCount += 1;
      if (uiState.sort !== 'start_desc') activeCount += 1;
      if (uiState.view !== 'card') activeCount += 1;
      if (mobileFilterBadge) {
        if (activeCount > 0) {
          mobileFilterBadge.textContent = String(activeCount);
          mobileFilterBadge.style.display = 'inline-flex';
        } else {
          mobileFilterBadge.style.display = 'none';
        }
      }
    }

    if (inputStartDate) {
      inputStartDate.value = window.DateTimeVN
        ? window.DateTimeVN.getTodayVnDateStr()
        : new Date().toISOString().split('T')[0];
    }

    function showAlert(msg, type = 'danger') {
      pageAlert.className = `alert alert-${type} show`;
      pageAlert.textContent = msg;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function showModalAlert(msg, type = 'danger') {
      modalAlert.className = `alert alert-${type} show`;
      modalAlert.textContent = msg;
    }

    function hideModalAlert() {
      modalAlert.className = 'alert';
      modalAlert.textContent = '';
    }

    function renderSkeleton() {
      if (summaryBar) summaryBar.style.display = 'none';
      classesContainer.innerHTML = `
        <div class="cls-skeleton-group" aria-label="Đang tải danh sách lớp học">
          <div class="cls-skeleton-bar"></div>
          <div class="cls-skeleton-grid">
            <div class="cls-skeleton-card"></div>
            <div class="cls-skeleton-card"></div>
            <div class="cls-skeleton-card"></div>
          </div>
        </div>
      `;
    }

    // 1. Tải danh sách giáo trình và giáo viên
    async function loadCurriculumsDropdown() {
      try {
        curriculumsCache = await window.Admin.getCurriculums();
        if (!curriculumsCache || curriculumsCache.length === 0) {
          selectCurriculum.innerHTML = '<option value="">-- Chưa có giáo trình, vui lòng tạo trước --</option>';
          if (editClassCurriculum) editClassCurriculum.innerHTML = '<option value="">-- Chưa có giáo trình --</option>';
          return;
        }
        const opts = curriculumsCache.map(c => {
          const title = escapeHtml(c.title || 'Giáo trình');
          const lvl = escapeHtml(c.level || '');
          const cnt = Number(c.total_lessons || 0);
          return `<option value="${escapeHtml(c.id)}">${title}${lvl ? ` (${lvl})` : ''} - ${cnt} bài</option>`;
        }).join('');
        selectCurriculum.innerHTML = opts;
        if (editClassCurriculum) editClassCurriculum.innerHTML = opts;
      } catch (err) {
        console.error('Lỗi tải giáo trình:', err);
        selectCurriculum.innerHTML = '<option value="">-- Lỗi tải danh sách giáo trình --</option>';
      }
    }

    async function loadTeachersDropdown() {
      try {
        teachersCache = await window.Admin.getTeachers();
        if (!editClassTeacher) return;
        let opts = '<option value="">-- Chưa chỉ định (Tự do) --</option>';
        opts += (teachersCache || []).map(t => {
          const label = escapeHtml(t.display_name || t.email || 'Giáo viên');
          const roleTxt = t.role === 'admin' ? 'Quản trị viên' : 'Giáo viên';
          return `<option value="${escapeHtml(t.id)}">${label} (${roleTxt})</option>`;
        }).join('');
        editClassTeacher.innerHTML = opts;
      } catch (err) {
        console.error('Lỗi tải danh sách giáo viên:', err);
      }
    }

    // 2. Render hàng chip lọc cấp HSK kèm số lớp
    function renderLevelChips(byQueryAndStatus) {
      if (!levelChipsEl) return;
      const allGroups = groupClassesByLevel(classesList);
      const countMap = new Map();
      (byQueryAndStatus || []).forEach(cls => {
        countMap.set(cls._groupKey, (countMap.get(cls._groupKey) || 0) + 1);
      });

      const chips = [
        { key: 'all', label: 'Tất cả', count: (byQueryAndStatus || []).length }
      ];
      allGroups.forEach(g => {
        chips.push({ key: g.key, label: g.label, count: countMap.get(g.key) || 0 });
      });

      // Nếu URL đang trỏ tới 1 level không có trong dữ liệu, vẫn giữ chip để dễ nhận biết
      if (uiState.level !== 'all' && !chips.some(c => c.key === uiState.level)) {
        const parsed = parseHskLevel(uiState.level);
        chips.push({
          key: uiState.level,
          label: parsed ? parsed.label : 'Khác',
          count: 0
        });
      }

      levelChipsEl.innerHTML = chips.map(ch => {
        const active = uiState.level === ch.key;
        return `
          <button
            type="button"
            role="tab"
            class="cls-level-chip${active ? ' is-active' : ''}"
            data-level="${escapeHtml(ch.key)}"
            aria-selected="${active ? 'true' : 'false'}"
          >
            <span>${escapeHtml(ch.label)}</span>
            <span class="cls-level-chip-count">${ch.count}</span>
          </button>
        `;
      }).join('');

      levelChipsEl.querySelectorAll('.cls-level-chip').forEach(btn => {
        btn.addEventListener('click', () => {
          uiState.level = btn.getAttribute('data-level') || 'all';
          syncUrlAndControls();
          renderClassesView();
        });
      });
    }

    function getStatusBadgeHtml(status) {
      if (status === 'paused') return '<span class="badge-status badge-paused">Tạm dừng</span>';
      if (status === 'completed') return '<span class="badge-status badge-completed">Đã kết thúc</span>';
      return '<span class="badge-status badge-ongoing">Đang học</span>';
    }

    function formatStartDate(dateStr) {
      if (!dateStr) return 'Chưa rõ';
      if (window.DateTimeVN && typeof window.DateTimeVN.formatDate === 'function') {
        return window.DateTimeVN.formatDate(dateStr, { fallback: 'Chưa rõ' });
      }
      const dt = new Date(dateStr);
      if (Number.isNaN(dt.getTime())) return 'Chưa rõ';
      return dt.toLocaleDateString('vi-VN');
    }

    function renderClassCardHtml(cls) {
      const safeId = escapeHtml(cls.id);
      const safeName = escapeHtml(cls.name);
      const safeCurr = escapeHtml(cls.curriculum.title);
      const statusBadge = getStatusBadgeHtml(cls.status);
      const startText = escapeHtml(formatStartDate(cls.start_date));
      const prog = cls._progress;
      const studentsHtml = cls.activeStudentCount > 0
        ? `<span class="cls-meta-pill">👥 <strong>${cls.activeStudentCount}</strong> học viên</span>`
        : '<span class="cls-empty-students">Chưa có học viên</span>';

      return `
        <article class="cls-card" data-class-id="${safeId}">
          <div class="cls-card-top">
            <h3 class="cls-card-title">${safeName}</h3>
            ${statusBadge}
          </div>

          <div class="cls-card-curriculum" title="${safeCurr}">📖 ${safeCurr}</div>

          <div class="cls-card-meta-row">
            ${studentsHtml}
            <span class="cls-meta-pill">📅 ${startText}</span>
          </div>

          <div class="cls-progress-block">
            <div class="cls-progress-head">
              <span class="cls-progress-label">Tiến độ</span>
              <span class="cls-progress-val">${escapeHtml(prog.label)}</span>
            </div>
            <div class="cls-progress-track" role="progressbar" aria-valuenow="${prog.percent}" aria-valuemin="0" aria-valuemax="100" aria-label="Tiến độ lớp ${safeName}">
              <div class="cls-progress-fill" style="width: ${prog.percent}%;"></div>
            </div>
          </div>

          <div class="cls-card-actions">
            <a href="class-detail.html?id=${safeId}" class="btn btn-primary cls-btn-detail">
              Chi tiết lớp
            </a>
            <button
              type="button"
              class="btn btn-outline cls-btn-more"
              data-class-id="${safeId}"
              aria-label="Thêm thao tác cho lớp ${safeName}"
              aria-haspopup="menu"
              aria-expanded="false"
            >⋯</button>
          </div>
        </article>
      `;
    }

    function renderClassListRowHtml(cls) {
      const safeId = escapeHtml(cls.id);
      const safeName = escapeHtml(cls.name);
      const safeCurr = escapeHtml(cls.curriculum.title);
      const statusBadge = getStatusBadgeHtml(cls.status);
      const startText = escapeHtml(formatStartDate(cls.start_date));
      const prog = cls._progress;
      const studentsHtml = cls.activeStudentCount > 0
        ? `<span class="cls-list-stat">👥 <strong>${cls.activeStudentCount}</strong> HV</span>`
        : '<span class="cls-empty-students">Chưa có học viên</span>';

      return `
        <article class="cls-list-row" data-class-id="${safeId}">
          <div class="cls-list-main">
            <div class="cls-list-title-wrap">
              <h3 class="cls-list-title">${safeName}</h3>
              ${statusBadge}
            </div>
            <div class="cls-list-curriculum">📖 ${safeCurr}</div>
          </div>

          <div class="cls-list-metrics">
            ${studentsHtml}
            <div class="cls-list-progress">
              <span class="cls-list-progress-text">${escapeHtml(prog.label)}</span>
              <div class="cls-progress-track cls-progress-track-sm" aria-hidden="true">
                <div class="cls-progress-fill" style="width: ${prog.percent}%;"></div>
              </div>
            </div>
            <span class="cls-list-date">📅 ${startText}</span>
          </div>

          <div class="cls-list-actions">
            <a href="class-detail.html?id=${safeId}" class="btn btn-primary cls-btn-detail cls-btn-detail-compact">
              Chi tiết lớp
            </a>
            <button
              type="button"
              class="btn btn-outline cls-btn-more"
              data-class-id="${safeId}"
              aria-label="Thêm thao tác cho lớp ${safeName}"
              aria-haspopup="menu"
              aria-expanded="false"
            >⋯</button>
          </div>
        </article>
      `;
    }

    // 3. Render danh sách lớp theo nhóm HSK từ dữ liệu đã tải
    function renderClassesView() {
      closeActionMenus(false);

      const isTeacherOnly = authData.profile && authData.profile.role === 'teacher';
      if (!classesList || classesList.length === 0) {
        if (levelChipsEl) levelChipsEl.innerHTML = '';
        if (summaryBar) summaryBar.style.display = 'none';
        classesContainer.innerHTML = `
          <div class="cls-empty-state">
            <div class="cls-empty-icon">📚</div>
            <h3 class="cls-empty-title">${isTeacherOnly ? 'Bạn chưa được phân công lớp học nào' : 'Chưa có lớp học nào'}</h3>
            <p class="cls-empty-desc">
              ${isTeacherOnly
                ? 'Vui lòng liên hệ Quản trị viên để được phân công phụ trách lớp học.'
                : 'Hãy nhấn nút "Tạo Lớp Học Mới" ở trên để khởi tạo lớp đầu tiên cho học viên.'}
            </p>
          </div>
        `;
        return;
      }

      const { byQueryAndStatus, filtered } = filterAndSortClasses(classesList, uiState);
      renderLevelChips(byQueryAndStatus);

      const hasActiveFilters = Boolean(
        uiState.q.trim() || uiState.level !== 'all' || uiState.status !== 'all'
      );

      if (summaryBar) {
        const totalStudentsFiltered = filtered.reduce((sum, c) => sum + Number(c.activeStudentCount || 0), 0);
        summaryBar.style.display = 'flex';
        summaryBar.innerHTML = `
          <span>Hiển thị <strong>${filtered.length}</strong> / ${classesList.length} lớp · <strong>${totalStudentsFiltered}</strong> học viên</span>
          ${hasActiveFilters ? '<button type="button" id="cls-btn-clear-all-inline" class="cls-clear-inline-btn">✕ Xóa bộ lọc</button>' : ''}
        `;
        const inlineClear = document.getElementById('cls-btn-clear-all-inline');
        if (inlineClear) {
          inlineClear.addEventListener('click', resetAllFilters);
        }
      }

      if (filtered.length === 0) {
        classesContainer.innerHTML = `
          <div class="cls-empty-state">
            <div class="cls-empty-icon">🔎</div>
            <h3 class="cls-empty-title">Không tìm thấy lớp nào</h3>
            <p class="cls-empty-desc">Không có lớp học nào khớp với từ khóa hoặc bộ lọc hiện tại.</p>
            <button type="button" id="cls-btn-empty-clear" class="btn btn-primary cls-empty-reset-btn">
              Xóa bộ lọc
            </button>
          </div>
        `;
        const btnEmptyClear = document.getElementById('cls-btn-empty-clear');
        if (btnEmptyClear) btnEmptyClear.addEventListener('click', resetAllFilters);
        return;
      }

      const groups = groupClassesByLevel(filtered);
      const isListMode = uiState.view === 'list';

      classesContainer.innerHTML = groups.map(group => {
        const collapsed = isGroupCollapsed(group, classesList.length);
        const bodyId = `cls-group-body-${escapeHtml(group.key)}`;
        const itemsHtml = isListMode
          ? `<div class="cls-list-stack">${group.classes.map(renderClassListRowHtml).join('')}</div>`
          : `<div class="cls-cards-grid">${group.classes.map(renderClassCardHtml).join('')}</div>`;

        return `
          <section class="cls-group${collapsed ? ' is-collapsed' : ''}" data-group-key="${escapeHtml(group.key)}">
            <button
              type="button"
              class="cls-group-header"
              data-toggle-group="${escapeHtml(group.key)}"
              aria-expanded="${collapsed ? 'false' : 'true'}"
              aria-controls="${bodyId}"
            >
              <span class="cls-group-chevron" aria-hidden="true">${collapsed ? '▸' : '▾'}</span>
              <span class="cls-group-title">${escapeHtml(group.label)}</span>
              <span class="cls-group-sep" aria-hidden="true">·</span>
              <span class="cls-group-count">${group.classes.length} lớp</span>
              <span class="cls-group-sep" aria-hidden="true">·</span>
              <span class="cls-group-students">${group.totalStudents} học viên</span>
            </button>
            <div id="${bodyId}" class="cls-group-body"${collapsed ? ' hidden' : ''}>
              ${itemsHtml}
            </div>
          </section>
        `;
      }).join('');

      // Gắn sự kiện thu/mở nhóm
      classesContainer.querySelectorAll('[data-toggle-group]').forEach(btn => {
        btn.addEventListener('click', () => {
          const gKey = btn.getAttribute('data-toggle-group');
          const section = btn.closest('.cls-group');
          const body = section ? section.querySelector('.cls-group-body') : null;
          if (!section || !body) return;
          const currentlyExpanded = btn.getAttribute('aria-expanded') === 'true';
          const nextCollapsed = currentlyExpanded;

          btn.setAttribute('aria-expanded', nextCollapsed ? 'false' : 'true');
          section.classList.toggle('is-collapsed', nextCollapsed);
          body.hidden = nextCollapsed;
          const chev = btn.querySelector('.cls-group-chevron');
          if (chev) chev.textContent = nextCollapsed ? '▸' : '▾';

          collapsedMap[gKey] = nextCollapsed;
          writeCollapsedMap(collapsedMap);
        });
      });

      // Gắn sự kiện nút "⋯" trên từng thẻ / dòng
      classesContainer.querySelectorAll('.cls-btn-more').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const cid = btn.getAttribute('data-class-id');
          if (activeMenuClassId === cid && activeMenuTriggerBtn === btn) {
            closeActionMenus(true);
            return;
          }
          openActionMenuForClass(cid, btn);
        });
      });
    }

    function resetAllFilters() {
      uiState.q = '';
      uiState.level = 'all';
      uiState.status = 'all';
      uiState.sort = 'start_desc';
      syncUrlAndControls();
      renderClassesView();
    }

    function setAllGroupsCollapsed(collapsedFlag) {
      const allGroups = groupClassesByLevel(classesList);
      allGroups.forEach(g => {
        collapsedMap[g.key] = Boolean(collapsedFlag);
      });
      writeCollapsedMap(collapsedMap);
      renderClassesView();
    }

    // 4. Menu "⋯" (Desktop Popover / Mobile Bottom Sheet <= 768px)
    function buildActionItemsHtml(cls) {
      const safeId = escapeHtml(cls.id);
      const safeName = escapeHtml(cls.name);
      return `
        <a href="class-detail.html?id=${safeId}&tab=tab-leaderboard" class="cls-action-item" role="menuitem">
          <span class="cls-action-icon" aria-hidden="true">🏆</span>
          <span>Bảng xếp hạng</span>
        </a>
        <button type="button" class="cls-action-item" role="menuitem" data-cls-action="edit" data-class-id="${safeId}">
          <span class="cls-action-icon" aria-hidden="true">✏️</span>
          <span>Sửa lớp</span>
        </button>
        <button type="button" class="cls-action-item is-danger" role="menuitem" data-cls-action="delete" data-class-id="${safeId}" data-class-name="${safeName}">
          <span class="cls-action-icon" aria-hidden="true">🗑️</span>
          <span>Xóa lớp</span>
        </button>
      `;
    }

    function bindActionMenuClicks(rootEl) {
      if (!rootEl) return;
      rootEl.querySelectorAll('[data-cls-action]').forEach(btn => {
        btn.addEventListener('click', () => {
          const act = btn.getAttribute('data-cls-action');
          const cid = btn.getAttribute('data-class-id');
          const cname = btn.getAttribute('data-class-name') || '';
          closeActionMenus(false);
          if (act === 'edit') {
            openEditClassModal(cid);
          } else if (act === 'delete') {
            openDeleteClassModal(cid, cname);
          }
        });
      });
    }

    function closeActionMenus(restoreFocus = false) {
      const prevBtn = activeMenuTriggerBtn;
      if (prevBtn) prevBtn.setAttribute('aria-expanded', 'false');
      activeMenuTriggerBtn = null;
      activeMenuClassId = null;
      if (actionPopover) {
        actionPopover.hidden = true;
        actionPopover.innerHTML = '';
      }
      if (actionSheet) {
        actionSheet.hidden = true;
      }
      if (restoreFocus && prevBtn && typeof prevBtn.focus === 'function') {
        prevBtn.focus();
      }
    }

    function openActionMenuForClass(classId, triggerBtn) {
      const cls = classesList.find(c => String(c.id) === String(classId));
      if (!cls) return;
      closeActionMenus(false);

      activeMenuTriggerBtn = triggerBtn;
      activeMenuClassId = classId;
      if (triggerBtn) triggerBtn.setAttribute('aria-expanded', 'true');

      const isMobile = window.matchMedia('(max-width: 768px)').matches;
      const itemsHtml = buildActionItemsHtml(cls);

      if (isMobile && actionSheet && actionSheetBody) {
        if (actionSheetTitle) actionSheetTitle.textContent = cls.name;
        actionSheetBody.innerHTML = itemsHtml + `
          <button type="button" class="cls-action-item cls-action-cancel" id="cls-action-sheet-cancel">Đóng</button>
        `;
        bindActionMenuClicks(actionSheetBody);
        const cancelBtn = document.getElementById('cls-action-sheet-cancel');
        if (cancelBtn) cancelBtn.addEventListener('click', () => closeActionMenus(true));
        actionSheet.hidden = false;
        return;
      }

      if (actionPopover && triggerBtn) {
        actionPopover.innerHTML = itemsHtml;
        bindActionMenuClicks(actionPopover);
        actionPopover.hidden = false;

        const rect = triggerBtn.getBoundingClientRect();
        const popRect = actionPopover.getBoundingClientRect();
        const pad = 8;
        let top = rect.bottom + 6;
        if (top + popRect.height > window.innerHeight - pad) {
          top = Math.max(pad, rect.top - popRect.height - 6);
        }
        let left = rect.right - popRect.width;
        if (left < pad) left = pad;
        if (left + popRect.width > window.innerWidth - pad) {
          left = Math.max(pad, window.innerWidth - popRect.width - pad);
        }
        actionPopover.style.top = `${Math.round(top)}px`;
        actionPopover.style.left = `${Math.round(left)}px`;
      }
    }

    document.addEventListener('click', (e) => {
      if (!activeMenuTriggerBtn) return;
      if (actionPopover && !actionPopover.hidden && !actionPopover.contains(e.target) && !activeMenuTriggerBtn.contains(e.target)) {
        closeActionMenus(false);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (actionSheet && !actionSheet.hidden) closeActionMenus(true);
        else if (actionPopover && !actionPopover.hidden) closeActionMenus(true);
        else if (filterSheet && !filterSheet.hidden) closeFilterSheet();
      }
    });

    if (actionSheetClose) {
      actionSheetClose.addEventListener('click', () => closeActionMenus(true));
    }
    if (actionSheet) {
      actionSheet.addEventListener('click', (e) => {
        if (e.target === actionSheet) closeActionMenus(true);
      });
    }

    // 5. Gắn sự kiện thanh công cụ & Mobile Filter Sheet
    let searchDebounceTimer = null;
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        uiState.q = searchInput.value;
        if (searchClearBtn) searchClearBtn.style.display = uiState.q ? 'inline-flex' : 'none';
        if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => {
          syncUrlAndControls();
          renderClassesView();
        }, 120);
      });
    }
    if (searchClearBtn) {
      searchClearBtn.addEventListener('click', () => {
        uiState.q = '';
        if (searchInput) {
          searchInput.value = '';
          searchInput.focus();
        }
        syncUrlAndControls();
        renderClassesView();
      });
    }

    if (statusSelect) {
      statusSelect.addEventListener('change', () => {
        uiState.status = statusSelect.value;
        syncUrlAndControls();
        renderClassesView();
      });
    }
    if (sortSelect) {
      sortSelect.addEventListener('change', () => {
        uiState.sort = sortSelect.value;
        syncUrlAndControls();
        renderClassesView();
      });
    }

    document.querySelectorAll('.cls-view-btn[data-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextView = btn.getAttribute('data-view');
        if (!VALID_VIEWS.has(nextView)) return;
        uiState.view = nextView;
        syncUrlAndControls();
        renderClassesView();
      });
    });

    if (btnExpandAll) btnExpandAll.addEventListener('click', () => setAllGroupsCollapsed(false));
    if (btnCollapseAll) btnCollapseAll.addEventListener('click', () => setAllGroupsCollapsed(true));

    function openFilterSheet() {
      if (!filterSheet) return;
      closeActionMenus(false);
      syncUrlAndControls();
      filterSheet.hidden = false;
    }
    function closeFilterSheet() {
      if (filterSheet) filterSheet.hidden = true;
    }

    if (btnMobileFilter) btnMobileFilter.addEventListener('click', openFilterSheet);
    if (filterSheetClose) filterSheetClose.addEventListener('click', closeFilterSheet);
    if (filterSheet) {
      filterSheet.addEventListener('click', (e) => {
        if (e.target === filterSheet) closeFilterSheet();
      });
    }
    if (mobileStatusSelect) {
      mobileStatusSelect.addEventListener('change', () => {
        uiState.status = mobileStatusSelect.value;
        syncUrlAndControls();
        renderClassesView();
      });
    }
    if (mobileSortSelect) {
      mobileSortSelect.addEventListener('change', () => {
        uiState.sort = mobileSortSelect.value;
        syncUrlAndControls();
        renderClassesView();
      });
    }
    if (mobileExpandAllBtn) {
      mobileExpandAllBtn.addEventListener('click', () => {
        setAllGroupsCollapsed(false);
        closeFilterSheet();
      });
    }
    if (mobileCollapseAllBtn) {
      mobileCollapseAllBtn.addEventListener('click', () => {
        setAllGroupsCollapsed(true);
        closeFilterSheet();
      });
    }
    if (mobileResetFiltersBtn) {
      mobileResetFiltersBtn.addEventListener('click', () => {
        resetAllFilters();
        closeFilterSheet();
      });
    }
    if (mobileApplyFiltersBtn) {
      mobileApplyFiltersBtn.addEventListener('click', closeFilterSheet);
    }

    // 6. Tải danh sách lớp học từ API hiện có (không N+1, giữ nguyên phân quyền)
    async function loadClassesList() {
      const quickLbBtn = document.getElementById('btn-quick-leaderboard-classes');
      try {
        renderSkeleton();
        const isTeacherOnly = authData.profile && authData.profile.role === 'teacher';
        let rawList = [];

        try {
          const rpcClasses = await window.Admin.getTeacherAccessibleClasses();
          rawList = (rpcClasses || []).map(c => ({
            ...c,
            curriculum: {
              id: c.curriculum_id,
              title: c.curriculum_title || 'Chưa gán giáo trình',
              total_lessons: c.total_lessons || 0
            },
            activeStudentCount: Number(c.active_student_count || 0)
          }));
        } catch (rpcErr) {
          console.warn('Fallback getClasses (chưa chạy Migration 27):', rpcErr);
          const fallbackClasses = await window.Admin.getClasses();
          rawList = isTeacherOnly
            ? (fallbackClasses || []).filter(c => c.teacher_id === authData.user.id)
            : (fallbackClasses || []);
        }

        classesList = enrichClassesList(rawList, curriculumsCache);

        const mismatched = classesList.filter(c => c._hasLevelMismatch);
        if (mismatched.length > 0) {
          console.info(
            '[Classes] Phát hiện lớp có cấp lớp (classes.level) khác cấp giáo trình (curriculums.level):',
            mismatched.map(c => ({ name: c.name, class_level: c.level, curriculum: c.curriculum.title, curriculum_level: c.curriculum.level }))
          );
        }

        if (quickLbBtn) {
          if (classesList.length > 0) {
            quickLbBtn.href = `class-detail.html?id=${encodeURIComponent(classesList[0].id)}&tab=tab-leaderboard`;
            quickLbBtn.style.display = 'inline-flex';
          } else {
            quickLbBtn.style.display = 'none';
          }
        }

        syncUrlAndControls();
        renderClassesView();
      } catch (err) {
        console.error('Lỗi tải danh sách lớp:', err);
        if (summaryBar) summaryBar.style.display = 'none';
        classesContainer.innerHTML = `
          <div class="cls-error-state">
            <div class="cls-error-title">Không thể tải danh sách lớp học</div>
            <div class="cls-error-desc">${escapeHtml(err && err.message ? err.message : String(err || 'Lỗi kết nối mạng'))}</div>
            <button type="button" id="btn-retry-load-classes" class="btn btn-outline cls-retry-btn">🔄 Thử lại</button>
          </div>
        `;
        const retryBtn = document.getElementById('btn-retry-load-classes');
        if (retryBtn) retryBtn.addEventListener('click', loadClassesList);
      }
    }

    // ===========================================================================
    // 7. MODAL TẠO LỚP MỚI
    // ===========================================================================
    btnOpenCreateClass.addEventListener('click', function () {
      hideModalAlert();
      formCreateClass.reset();
      if (inputStartDate) {
        inputStartDate.value = window.DateTimeVN
          ? window.DateTimeVN.getTodayVnDateStr()
          : new Date().toISOString().split('T')[0];
      }
      modalCreateClass.classList.add('active');
    });

    document.querySelectorAll('[data-close="modal-create-class"]').forEach(btn => {
      btn.addEventListener('click', () => modalCreateClass.classList.remove('active'));
    });
    modalCreateClass.addEventListener('click', function (e) {
      if (e.target === modalCreateClass) modalCreateClass.classList.remove('active');
    });

    formCreateClass.addEventListener('submit', async function (e) {
      e.preventDefault();
      hideModalAlert();

      const name = document.getElementById('class-name').value.trim();
      const curriculumId = selectCurriculum.value;
      const level = document.getElementById('class-level').value;
      const startDate = inputStartDate.value;
      const unlockMode = document.getElementById('class-unlock-mode').value;

      if (!name || !curriculumId) {
        showModalAlert('Vui lòng điền tên lớp và chọn giáo trình.');
        return;
      }

      try {
        btnSubmitClass.disabled = true;
        btnSubmitClass.textContent = 'Đang tạo lớp...';

        await window.Admin.createClass({ name, curriculumId, level, startDate, unlockMode });
        modalCreateClass.classList.remove('active');
        showAlert(`Tạo lớp "${name}" thành công!`, 'success');
        await loadClassesList();
      } catch (err) {
        showModalAlert(err && err.message ? err.message : 'Lỗi khi tạo lớp học');
      } finally {
        btnSubmitClass.disabled = false;
        btnSubmitClass.textContent = 'Xác nhận tạo lớp';
      }
    });

    // ===========================================================================
    // 8. MODAL CHỈNH SỬA THÔNG TIN LỚP HỌC
    // ===========================================================================
    async function openEditClassModal(classId) {
      let cls = classesList.find(c => c.id === classId);
      if (!cls) {
        try {
          cls = await window.Admin.getClassById(classId);
        } catch (err) {
          showAlert(`Không tải được thông tin lớp: ${err && err.message ? err.message : err}`, 'danger');
          return;
        }
      }
      if (!cls) return;

      editClassModalAlert.className = 'alert';
      editClassModalAlert.textContent = '';

      editClassId.value = cls.id;
      editClassName.value = cls.name || '';
      editClassCurriculum.value = cls.curriculum_id || '';
      editClassLevel.value = cls.level || 'HSK1';
      editClassTeacher.value = cls.teacher_id || '';
      editClassStartDate.value = cls.start_date || '';
      editClassEndDate.value = cls.end_date || '';
      editClassUnlockMode.value = cls.unlock_mode || 'sequential';
      editClassStatus.value = cls.status || 'ongoing';

      modalEditClass.classList.add('active');
    }

    document.querySelectorAll('[data-close="modal-edit-class"]').forEach(btn => {
      btn.addEventListener('click', () => modalEditClass.classList.remove('active'));
    });
    modalEditClass.addEventListener('click', function (e) {
      if (e.target === modalEditClass) modalEditClass.classList.remove('active');
    });

    formEditClass.addEventListener('submit', async function (e) {
      e.preventDefault();
      const classId = editClassId.value;
      const name = editClassName.value.trim();
      const curriculum_id = editClassCurriculum.value;
      const level = editClassLevel.value;
      const teacher_id = editClassTeacher.value || null;
      const start_date = editClassStartDate.value || null;
      const end_date = editClassEndDate.value || null;
      const unlock_mode = editClassUnlockMode.value;
      const status = editClassStatus.value;

      if (!name || !curriculum_id) {
        editClassModalAlert.className = 'alert alert-danger show';
        editClassModalAlert.textContent = 'Vui lòng nhập tên lớp và chọn giáo trình.';
        return;
      }

      try {
        btnSubmitEditClass.disabled = true;
        btnSubmitEditClass.textContent = 'Đang lưu thay đổi...';

        await window.Admin.updateClass(classId, {
          name,
          curriculum_id,
          level,
          teacher_id,
          start_date,
          end_date,
          unlock_mode,
          status
        });

        modalEditClass.classList.remove('active');
        showAlert(`Đã cập nhật thông tin lớp "${name}" thành công!`, 'success');
        await loadClassesList();
      } catch (err) {
        console.error('Lỗi cập nhật lớp:', err);
        editClassModalAlert.className = 'alert alert-danger show';
        editClassModalAlert.textContent = err && err.message ? err.message : 'Lỗi khi cập nhật lớp học';
      } finally {
        btnSubmitEditClass.disabled = false;
        btnSubmitEditClass.textContent = 'Lưu thay đổi';
      }
    });

    // ===========================================================================
    // 9. MODAL XÓA LỚP HỌC (GIỮ NGUYÊN BƯỚC XÁC NHẬN BẰNG TÊN LỚP & QUYỀN HIỆN CÓ)
    // ===========================================================================
    async function openDeleteClassModal(classId, className) {
      pendingDeleteClassId = classId;
      pendingDeleteClassName = className || '';

      deleteClassLoading.style.display = 'block';
      deleteClassLoading.textContent = 'Đang kiểm tra dữ liệu lớp học...';
      deleteClassContent.style.display = 'none';
      deleteClassSafeRecommend.style.display = 'none';
      deleteClassDisplayName.textContent = pendingDeleteClassName;
      inputConfirmDeleteClassName.value = '';
      btnConfirmDeleteClass.disabled = true;
      btnConfirmDeleteClass.style.opacity = '0.5';
      btnConfirmDeleteClass.style.cursor = 'not-allowed';

      modalDeleteClass.classList.add('active');

      try {
        const stats = await window.Admin.getClassUsageStats(classId);
        deleteClassLoading.style.display = 'none';
        deleteClassContent.style.display = 'block';

        if (stats && stats.has_data) {
          deleteClassSafeRecommend.style.display = 'block';
        }

        deleteClassStatsList.innerHTML = `
          <li><strong>${Number(stats && stats.student_count || 0)}</strong> học sinh đang ghi danh trong lớp</li>
          <li><strong>${Number(stats && stats.assignment_count || 0)}</strong> bài tập đã giao (${Number(stats && stats.submission_count || 0)} lượt nộp)</li>
          <li><strong>${Number(stats && stats.recording_count || 0)}</strong> bản ghi âm nộp bài trong Storage (sẽ xóa giải phóng bộ nhớ)</li>
          <li><strong>${Number(stats && stats.progress_count || 0)}</strong> dòng tiến độ bài học của học sinh</li>
          <li><strong>${Number(stats && stats.xp_count || 0)}</strong> giao dịch XP liên quan (sẽ gỡ mã lớp, học sinh giữ nguyên điểm XP trọn đời)</li>
        `;
      } catch (err) {
        console.error('Lỗi tra cứu thông tin lớp:', err);
        deleteClassLoading.innerHTML = `<span style="color: var(--danger);">Lỗi tra cứu dữ liệu lớp: ${escapeHtml(err && err.message ? err.message : String(err || 'Lỗi kết nối'))}</span>`;
      }
    }

    btnArchiveClassInstead.addEventListener('click', async function () {
      if (!pendingDeleteClassId) return;
      try {
        btnArchiveClassInstead.disabled = true;
        btnArchiveClassInstead.textContent = 'Đang lưu trữ...';

        await window.Admin.updateClass(pendingDeleteClassId, { status: 'completed' });
        modalDeleteClass.classList.remove('active');
        showAlert(`Đã chuyển lớp "${pendingDeleteClassName}" sang trạng thái "Đã kết thúc" thành công! Toàn bộ dữ liệu được lưu trữ an toàn.`, 'success');
        await loadClassesList();
      } catch (err) {
        alert('Lỗi khi lưu trữ lớp: ' + (err && err.message ? err.message : err));
      } finally {
        btnArchiveClassInstead.disabled = false;
        btnArchiveClassInstead.textContent = '📦 Chuyển sang "Đã kết thúc" ngay';
      }
    });

    inputConfirmDeleteClassName.addEventListener('input', function () {
      const typed = inputConfirmDeleteClassName.value.trim().toLowerCase();
      const target = pendingDeleteClassName.trim().toLowerCase();

      if (typed === target && target.length > 0) {
        btnConfirmDeleteClass.disabled = false;
        btnConfirmDeleteClass.style.opacity = '1';
        btnConfirmDeleteClass.style.cursor = 'pointer';
      } else {
        btnConfirmDeleteClass.disabled = true;
        btnConfirmDeleteClass.style.opacity = '0.5';
        btnConfirmDeleteClass.style.cursor = 'not-allowed';
      }
    });

    document.querySelectorAll('[data-close="modal-delete-class"]').forEach(btn => {
      btn.addEventListener('click', () => modalDeleteClass.classList.remove('active'));
    });
    modalDeleteClass.addEventListener('click', function (e) {
      if (e.target === modalDeleteClass) modalDeleteClass.classList.remove('active');
    });

    btnConfirmDeleteClass.addEventListener('click', async function () {
      if (!pendingDeleteClassId) return;
      try {
        btnConfirmDeleteClass.disabled = true;
        btnConfirmDeleteClass.textContent = 'Đang xóa sạch dữ liệu...';

        const res = await window.Admin.deleteClass(pendingDeleteClassId);
        modalDeleteClass.classList.remove('active');
        showAlert((res && res.message) || `Đã xóa vĩnh viễn lớp "${pendingDeleteClassName}" thành công!`, 'success');
        await loadClassesList();
      } catch (err) {
        alert(err && err.message ? err.message : 'Lỗi khi xóa lớp học');
      } finally {
        btnConfirmDeleteClass.disabled = false;
        btnConfirmDeleteClass.textContent = '🗑️ Xác nhận xóa vĩnh viễn';
      }
    });

    // Khởi chạy ban đầu: nạp giáo trình & giáo viên song song, sau đó nạp danh sách lớp
    await Promise.all([
      loadCurriculumsDropdown(),
      loadTeachersDropdown()
    ]);
    await loadClassesList();
  });
})(typeof window !== 'undefined' ? window : globalThis);
