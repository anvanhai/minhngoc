/**
 * MODULE THÔNG BÁO KẾT QUẢ CHẤM BÀI CHO HỌC VIÊN (PHẦN B)
 * Tự động kiểm tra khi mở trang, mỗi 60s khi tab hiển thị, và khi quay lại tab.
 * Không bao giờ bật đè lên modal khác hoặc gián đoạn lúc học viên đang làm bài / thu âm.
 */

window.StudentNotifications = (function () {
  const POLL_INTERVAL_MS = 60000;
  const MODAL_ID = 'modal-student-notifications';
  const PENDING_MODAL_ID = 'modal-pending-assignments-reminder';
  const PENDING_SESSION_KEY_PREFIX = 'minhngoc_pending_assign_reminded_v1:';
  const NEAR_DUE_MS = 48 * 60 * 60 * 1000; // 48 giờ = gần hết hạn
  const URGENT_DUE_MS = 24 * 60 * 60 * 1000; // 24 giờ = gấp
  const RECHECK_AWAY_MS = 30 * 60 * 1000; // Rời tab >= 30 phút quay lại -> nhắc lại nếu vẫn còn bài chưa làm
  const MAX_POPUP_ITEMS = 5;

  let initialized = false;
  let isStudentSession = false;
  let currentUserId = null;
  let pollTimerId = null;
  let isChecking = false;
  let isCheckingPending = false;
  let isPopupOpen = false;
  let isPendingPopupOpen = false;
  let queuedResponse = null;
  let queuedPendingList = null;
  let lastHiddenAt = 0;
  let unreadAssignmentIds = new Set();
  let modalObserver = null;
  const customCallbacks = {
    onUnreadChange: new Set(),
    openTargetHandler: null
  };

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatRelativeTime(isoStr) {
    if (!isoStr) return '';
    if (window.DateTimeVN && typeof window.DateTimeVN.formatDateTime === 'function') {
      return window.DateTimeVN.formatDateTime(isoStr, { fallback: '' });
    }
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  }

  /**
   * Kiểm tra xem học viên có đang mở hộp thoại làm bài, thu âm, hay modal nào khác không
   */
  function isStudentBusyInModal() {
    const activeModals = document.querySelectorAll('.modal-overlay.active');
    for (const m of activeModals) {
      if (m.id !== MODAL_ID && m.id !== PENDING_MODAL_ID) return true;
    }
    if (document.body && document.body.dataset && document.body.dataset.recordingActive === 'true') {
      return true;
    }
    return false;
  }

  function setUnreadIds(ids) {
    const next = new Set(Array.isArray(ids) ? ids.map(x => String(x)) : []);
    unreadAssignmentIds = next;
    customCallbacks.onUnreadChange.forEach(fn => {
      try {
        fn(new Set(unreadAssignmentIds));
      } catch (e) {
        console.warn('Lỗi callback onUnreadChange:', e);
      }
    });
  }

  function getUnreadAssignmentIds() {
    return new Set(unreadAssignmentIds);
  }

  function isAssignmentUnread(assignmentId) {
    if (!assignmentId) return false;
    return unreadAssignmentIds.has(String(assignmentId));
  }

  function onUnreadChange(cb) {
    if (typeof cb === 'function') {
      customCallbacks.onUnreadChange.add(cb);
    }
    return () => customCallbacks.onUnreadChange.delete(cb);
  }

  function setOpenTargetHandler(fn) {
    customCallbacks.openTargetHandler = (typeof fn === 'function') ? fn : null;
  }

  function ensureModalElement() {
    let overlay = document.getElementById(MODAL_ID);
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = MODAL_ID;
    overlay.className = 'modal-overlay notif-popup-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'notif-popup-title-text');
    overlay.innerHTML = `
      <div class="modal-card notif-popup-card">
        <div class="notif-popup-header">
          <div class="notif-popup-heading-wrap">
            <div class="notif-popup-title" id="notif-popup-title-text">🔔 Cô giáo vừa chấm bài cho bạn!</div>
            <div class="notif-popup-subtitle" id="notif-popup-subtitle-text">Xem điểm và lời nhận xét mới nhất của cô giáo.</div>
          </div>
          <button type="button" class="notif-popup-close-btn" id="btn-notif-popup-later-x" aria-label="Để sau">&times;</button>
        </div>
        <div class="notif-popup-body" id="notif-popup-items-body"></div>
        <div class="notif-popup-footer">
          <button type="button" class="btn btn-outline notif-popup-btn-later" id="btn-notif-popup-later">Để sau</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    return overlay;
  }

  function closePopupModal() {
    const overlay = document.getElementById(MODAL_ID);
    if (overlay) overlay.classList.remove('active');
    isPopupOpen = false;
  }

  async function navigateOrOpenNotification(item) {
    if (!item) return;
    closePopupModal();

    if (window.Student && typeof window.Student.markNotificationRead === 'function') {
      try {
        await window.Student.markNotificationRead({
          notificationId: item.id || null,
          assignmentId: item.assignment_id || null
        });
      } catch (e) {
        console.warn('Không đánh dấu đã đọc được thông báo:', e);
      }
    }

    if (item.assignment_id && unreadAssignmentIds.has(String(item.assignment_id))) {
      const next = new Set(unreadAssignmentIds);
      next.delete(String(item.assignment_id));
      setUnreadIds(Array.from(next));
    }

    if (customCallbacks.openTargetHandler) {
      await customCallbacks.openTargetHandler(item);
      return;
    }

    // Nếu đang ở trang khác (lesson, review, curriculum...), chuyển về dashboard kèm tham số mở thẳng bài
    const params = new URLSearchParams();
    if (item.assignment_id) params.set('open_assign', item.assignment_id);
    if (item.type) params.set('open_notif_type', item.type);
    if (item.attempt_id) params.set('open_attempt', item.attempt_id);
    if (item.id) params.set('notif_id', item.id);
    window.location.href = `dashboard.html?${params.toString()}`;
  }

  async function dismissPopupLater(items) {
    closePopupModal();
    queuedResponse = null;

    const ids = (Array.isArray(items) ? items : [])
      .map(it => it && it.id)
      .filter(Boolean);

    if (ids.length > 0 && window.Student && typeof window.Student.markNotificationPopupShown === 'function') {
      try {
        await window.Student.markNotificationPopupShown(ids);
      } catch (e) {
        console.warn('Không cập nhật được trạng thái Để sau:', e);
      }
    }
  }

  function renderAndShowPopup(resp) {
    if (!resp || !Array.isArray(resp.items) || resp.items.length === 0) return;
    if (isPopupOpen || isStudentBusyInModal()) {
      queuedResponse = resp;
      return;
    }

    const overlay = ensureModalElement();
    const bodyEl = document.getElementById('notif-popup-items-body');
    const titleEl = document.getElementById('notif-popup-title-text');
    const subEl = document.getElementById('notif-popup-subtitle-text');
    const btnLater = document.getElementById('btn-notif-popup-later');
    const btnLaterX = document.getElementById('btn-notif-popup-later-x');
    if (!bodyEl) return;

    const items = resp.items.slice(0, MAX_POPUP_ITEMS);
    const totalPending = Number(resp.total_pending || items.length);
    const remaining = Math.max(0, totalPending - items.length);

    if (titleEl) {
      titleEl.textContent = items.length === 1
        ? '🔔 Cô giáo vừa chấm bài cho bạn!'
        : `🔔 Bạn có ${totalPending} kết quả bài chấm mới!`;
    }
    if (subEl) {
      subEl.textContent = 'Bấm "Xem kết quả" để mở thẳng điểm số và lời nhận xét của cô giáo.';
    }

    bodyEl.innerHTML = items.map(item => {
      const p = (item && item.payload && typeof item.payload === 'object') ? item.payload : {};
      const isRecording = item.type === 'recording_graded';
      const isRegrade = Boolean(p.is_regrade);
      const kindLabel = isRecording
        ? (isRegrade ? '🎙️ Cập nhật chấm bài ghi âm' : '🎙️ Đã chấm bài ghi âm')
        : (isRegrade ? '🧩 Cập nhật chấm bài tự soạn' : '🧩 Đã chấm bài tự soạn');
      const assignTitle = p.assignment_title || item.title || 'Bài tập';
      const scoreVal = (p.score !== undefined && p.score !== null) ? Number(p.score) : null;
      const hasVoice = Boolean(p.has_voice_feedback);
      const hasText = Boolean(p.has_text_comment);
      const timeLabel = formatRelativeTime(item.created_at);

      return `
        <div class="notif-popup-item" data-notif-id="${escapeHtml(item.id)}">
          <div class="notif-popup-item-top">
            <span class="notif-popup-item-kind">${escapeHtml(kindLabel)}</span>
            ${timeLabel ? `<span class="notif-popup-item-time">${escapeHtml(timeLabel)}</span>` : ''}
          </div>
          <div class="notif-popup-item-title">${escapeHtml(assignTitle)}</div>
          <div class="notif-popup-item-meta">
            ${scoreVal !== null && !Number.isNaN(scoreVal) ? `<span class="notif-popup-score-pill">Điểm: ${scoreVal}/100</span>` : ''}
            ${hasVoice ? '<span>🎙️ Có nhận xét giọng nói</span>' : ''}
            ${hasText ? '<span>💬 Có nhận xét chữ</span>' : ''}
            ${(!hasVoice && !hasText && item.body) ? `<span>${escapeHtml(item.body)}</span>` : ''}
          </div>
          <div class="notif-popup-item-actions">
            <button type="button" class="btn btn-primary notif-popup-btn-view" data-notif-view-id="${escapeHtml(item.id)}">
              Xem kết quả
            </button>
          </div>
        </div>
      `;
    }).join('') + (remaining > 0 ? `<div class="notif-popup-more-note">và ${remaining} thông báo khác</div>` : '');

    bodyEl.querySelectorAll('[data-notif-view-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nid = btn.getAttribute('data-notif-view-id');
        const matched = items.find(x => String(x.id) === String(nid));
        if (matched) void navigateOrOpenNotification(matched);
      });
    });

    if (btnLater) {
      btnLater.onclick = () => void dismissPopupLater(items);
    }
    if (btnLaterX) {
      btnLaterX.onclick = () => void dismissPopupLater(items);
    }
    overlay.onclick = (e) => {
      if (e.target === overlay) void dismissPopupLater(items);
    };
    const onNotifEsc = (e) => {
      if (e.key === 'Escape' && isPopupOpen) {
        document.removeEventListener('keydown', onNotifEsc);
        void dismissPopupLater(items);
      }
    };
    document.addEventListener('keydown', onNotifEsc);

    queuedResponse = null;
    isPopupOpen = true;
    overlay.classList.add('active');
  }

  function flushQueuedIfReady() {
    if (isPopupOpen || isPendingPopupOpen || isStudentBusyInModal()) return;
    if (queuedResponse) {
      const nextResp = queuedResponse;
      queuedResponse = null;
      renderAndShowPopup(nextResp);
      return;
    }
    if (queuedPendingList && queuedPendingList.length > 0) {
      const nextPending = queuedPendingList;
      queuedPendingList = null;
      renderAndShowPendingPopup(nextPending);
    }
  }

  function attachModalBusyObserver() {
    if (modalObserver || !document.body) return;
    modalObserver = new MutationObserver(() => {
      if ((queuedResponse || (queuedPendingList && queuedPendingList.length > 0)) && !isPopupOpen && !isPendingPopupOpen && !isStudentBusyInModal()) {
        setTimeout(flushQueuedIfReady, 180);
      }
    });
    modalObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ['class', 'data-recording-active'],
      subtree: true
    });
  }

  // ===========================================================================
  // NHẮC NHỞ BÀI TẬP CHƯA LÀM / GẦN HẾT HẠN MỖI KHI VÀO LẠI WEB
  // ===========================================================================
  function getPendingSessionKey() {
    return `${PENDING_SESSION_KEY_PREFIX}${currentUserId || 'guest'}`;
  }

  function hasShownPendingInSession() {
    try {
      return sessionStorage.getItem(getPendingSessionKey()) === '1';
    } catch (_) {
      return false;
    }
  }

  function markPendingShownInSession() {
    try {
      sessionStorage.setItem(getPendingSessionKey(), '1');
    } catch (_) {}
  }

  /**
   * Xác định lần tải trang này có phải là lần "vào lại web" mới hay không
   * (đăng nhập mới, mở trực tiếp/bookmark, F5 tải lại trang, quay lại từ trang ngoài)
   * Tránh lặp lại popup khi học viên chỉ bấm qua lại giữa các trang nội bộ trong cùng phiên.
   */
  function isFreshWebEntry() {
    try {
      if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
        const navEntries = performance.getEntriesByType('navigation');
        const navType = navEntries && navEntries[0] ? navEntries[0].type : '';
        if (navType === 'reload') return true;
      }
    } catch (_) {}

    try {
      const ref = document.referrer || '';
      if (!ref) return true;
      const refUrl = new URL(ref, window.location.href);
      if (refUrl.origin !== window.location.origin) return true;
      const p = (refUrl.pathname || '').toLowerCase();
      if (p === '/' || p.endsWith('/index.html') || p.includes('/admin/')) {
        return true;
      }
    } catch (_) {
      return true;
    }

    return false;
  }

  function hasDeepLinkAssignmentParam() {
    try {
      const params = new URLSearchParams(window.location.search || '');
      return Boolean(params.get('open_assign'));
    } catch (_) {
      return false;
    }
  }

  function inferAssignmentType(a) {
    if (a && a.assignment_type && a.assignment_type !== 'vocabulary') return a.assignment_type;
    const titleLower = String((a && a.title) || '').toLowerCase();
    if (a && (a.speaking_prompt || titleLower.includes('ghi âm') || titleLower.includes('nói') || titleLower.includes('phát âm') || titleLower.includes('speaking'))) return 'speaking';
    if (a && (a.listening_audio_url || titleLower.includes('nghe') || titleLower.includes('listening'))) return 'listening';
    if (titleLower.includes('quiz') || titleLower.includes('trắc nghiệm')) return 'quiz';
    return (a && a.assignment_type) || 'vocabulary';
  }

  function getAssignmentTypeLabel(type) {
    if (type === 'speaking') return '🎙️ Nói / Ghi âm';
    if (type === 'custom') return '🧩 Bài tập tự soạn';
    if (type === 'listening') return '🎧 Nghe hiểu';
    if (type === 'quiz') return '📝 Quiz';
    return '📖 Bài tập từ vựng';
  }

  function formatCountdownLabel(dueDateStr, remainMs, isOverdue) {
    if (isOverdue) {
      return { text: '🔴 Quá hạn · Chưa làm', cls: 'is-urgent' };
    }
    if (!dueDateStr || !Number.isFinite(remainMs)) {
      return { text: '📝 Chưa làm', cls: 'is-normal' };
    }
    if (remainMs <= 60 * 60 * 1000) {
      const mins = Math.max(1, Math.ceil(remainMs / (60 * 1000)));
      return { text: `⚠️ Sắp hết hạn · Còn ${mins} phút`, cls: 'is-urgent' };
    }
    if (remainMs <= URGENT_DUE_MS) {
      const hrs = Math.max(1, Math.round(remainMs / (60 * 60 * 1000)));
      return { text: `⚠️ Sắp hết hạn · Còn ${hrs} giờ`, cls: 'is-urgent' };
    }
    if (remainMs <= NEAR_DUE_MS) {
      const hrs = Math.round(remainMs / (60 * 60 * 1000));
      return { text: `⏰ Gần hết hạn · Còn ${hrs} giờ`, cls: 'is-soon' };
    }
    return { text: `📅 Hạn: ${formatRelativeTime(dueDateStr)}`, cls: 'is-normal' };
  }

  function ensurePendingModalElement() {
    let overlay = document.getElementById(PENDING_MODAL_ID);
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = PENDING_MODAL_ID;
    overlay.className = 'modal-overlay notif-popup-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'pending-assign-popup-title');
    overlay.innerHTML = `
      <div class="modal-card notif-popup-card">
        <div class="notif-popup-header">
          <div class="notif-popup-heading-wrap">
            <div class="notif-popup-title" id="pending-assign-popup-title">📝 Bạn có bài tập chưa làm!</div>
            <div class="notif-popup-subtitle" id="pending-assign-popup-sub">Hoàn thành trước hạn chót để nhận trọn điểm thưởng XP nhé.</div>
          </div>
          <button type="button" class="notif-popup-close-btn" id="btn-pending-assign-close-x" aria-label="Đóng nhắc nhở">&times;</button>
        </div>
        <div class="notif-popup-body" id="pending-assign-popup-body"></div>
        <div class="notif-popup-footer">
          <button type="button" class="btn btn-outline notif-popup-btn-later" id="btn-pending-assign-later">Để sau</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    return overlay;
  }

  function closePendingPopup() {
    const overlay = document.getElementById(PENDING_MODAL_ID);
    if (overlay) overlay.classList.remove('active');
    isPendingPopupOpen = false;
    markPendingShownInSession();
    setTimeout(flushQueuedIfReady, 150);
  }

  async function openPendingAssignment(assign) {
    if (!assign) return;
    closePendingPopup();

    const effType = assign._effType || inferAssignmentType(assign);
    const navItem = {
      id: null,
      assignment_id: assign.id,
      type: effType === 'custom' ? 'custom_graded' : (effType === 'speaking' ? 'recording_graded' : effType),
      attempt_id: null
    };

    if (customCallbacks.openTargetHandler) {
      await customCallbacks.openTargetHandler(navItem);
      return;
    }

    const params = new URLSearchParams();
    params.set('open_assign', assign.id);
    params.set('open_notif_type', navItem.type);
    window.location.href = `dashboard.html?${params.toString()}`;
  }

  function renderAndShowPendingPopup(pendingList) {
    if (!Array.isArray(pendingList) || pendingList.length === 0) return;
    if (isPopupOpen || isPendingPopupOpen || isStudentBusyInModal()) {
      queuedPendingList = pendingList;
      return;
    }

    const overlay = ensurePendingModalElement();
    const titleEl = document.getElementById('pending-assign-popup-title');
    const subEl = document.getElementById('pending-assign-popup-sub');
    const bodyEl = document.getElementById('pending-assign-popup-body');
    const btnLater = document.getElementById('btn-pending-assign-later');
    const btnCloseX = document.getElementById('btn-pending-assign-close-x');
    if (!bodyEl) return;

    const nearDueCount = pendingList.filter(x => x._isNearDue).length;
    const overdueCount = pendingList.filter(x => x._isOverdue).length;
    const shown = pendingList.slice(0, MAX_POPUP_ITEMS);
    const extraCount = Math.max(0, pendingList.length - shown.length);

    if (titleEl) {
      if (nearDueCount > 0) {
        titleEl.textContent = nearDueCount === pendingList.length
          ? `⏰ Bạn có ${nearDueCount} bài tập sắp hết hạn!`
          : `⏰ Bạn có ${pendingList.length} bài tập chưa làm (${nearDueCount} sắp hết hạn)!`;
      } else if (overdueCount === pendingList.length) {
        titleEl.textContent = `⚠️ Bạn có ${overdueCount} bài tập chưa hoàn thành!`;
      } else {
        titleEl.textContent = `📝 Bạn có ${pendingList.length} bài tập chưa làm!`;
      }
    }
    if (subEl) {
      if (nearDueCount > 0) {
        subEl.textContent = 'Hãy ưu tiên làm các bài gần hết hạn trước để không bị quá hạn nhé.';
      } else if (overdueCount > 0) {
        subEl.textContent = `Có ${overdueCount} bài đã qua hạn chót — bấm "Làm ngay" để hoàn thành bù nhé.`;
      } else {
        subEl.textContent = 'Bấm "Làm ngay" để mở thẳng bài tập của lớp.';
      }
    }

    bodyEl.innerHTML = shown.map(a => {
      const dueBadge = formatCountdownLabel(a.due_date, a._remainMs, a._isOverdue);
      const typeLabel = getAssignmentTypeLabel(a._effType);
      const xpVal = Number(a.reward_xp || 30);
      return `
        <div class="notif-popup-item">
          <div class="notif-popup-item-top">
            <span class="notif-popup-item-kind">${escapeHtml(typeLabel)}</span>
            <span class="notif-due-pill ${escapeHtml(dueBadge.cls)}">${escapeHtml(dueBadge.text)}</span>
          </div>
          <div class="notif-popup-item-title">${escapeHtml(a.title || 'Bài tập chưa đặt tên')}</div>
          <div class="notif-popup-item-meta">
            <span>⚡ Thưởng: <strong>+${xpVal} XP</strong></span>
            ${a.lesson && a.lesson.order_index ? `<span>📖 Bài ${Number(a.lesson.order_index)}</span>` : ''}
          </div>
          <div class="notif-popup-item-actions">
            <button type="button" class="btn btn-primary notif-popup-btn-view" data-pending-assign-id="${escapeHtml(a.id)}">
              ${a._isOverdue ? 'Làm bù ngay' : 'Làm ngay'}
            </button>
          </div>
        </div>
      `;
    }).join('') + (extraCount > 0 ? `<div class="notif-popup-more-note">và ${extraCount} bài tập chưa làm khác</div>` : '');

    bodyEl.querySelectorAll('[data-pending-assign-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const aid = btn.getAttribute('data-pending-assign-id');
        const matched = shown.find(x => String(x.id) === String(aid));
        if (matched) void openPendingAssignment(matched);
      });
    });

    if (btnLater) btnLater.onclick = () => closePendingPopup();
    if (btnCloseX) btnCloseX.onclick = () => closePendingPopup();
    overlay.onclick = (e) => {
      if (e.target === overlay) closePendingPopup();
    };
    const onPendingEsc = (e) => {
      if (e.key === 'Escape' && isPendingPopupOpen) {
        document.removeEventListener('keydown', onPendingEsc);
        closePendingPopup();
      }
    };
    document.addEventListener('keydown', onPendingEsc);

    queuedPendingList = null;
    isPendingPopupOpen = true;
    markPendingShownInSession();
    overlay.classList.add('active');
  }

  function classifyPendingAssignments(assignments, nowMs = Date.now()) {
    const doneStatuses = new Set(['submitted', 'completed', 'graded', 'late']);
    return (Array.isArray(assignments) ? assignments : [])
      .filter(a => {
        if (!a || a.is_published === false) return false;
        if (doneStatuses.has(a.userStatus)) return false;
        return true;
      })
      .map(a => {
        const dueMs = a.due_date ? Date.parse(a.due_date) : NaN;
        const hasValidDue = Number.isFinite(dueMs);
        const remainMs = hasValidDue ? (dueMs - nowMs) : Infinity;
        const isOverdue = hasValidDue ? (remainMs <= 0) : false;
        const isNearDue = !isOverdue && remainMs <= NEAR_DUE_MS;
        const priority = isNearDue ? 0 : (!isOverdue ? 1 : 2);
        return {
          ...a,
          _effType: inferAssignmentType(a),
          _dueMs: dueMs,
          _remainMs: remainMs,
          _isOverdue: isOverdue,
          _isNearDue: isNearDue,
          _priority: priority
        };
      })
      .sort((a, b) => {
        if (a._priority !== b._priority) return a._priority - b._priority;
        if (a._isOverdue) {
          // Quá hạn: bài mới quá hạn nhất lên trước
          return (b._dueMs || 0) - (a._dueMs || 0);
        }
        return a._remainMs - b._remainMs;
      });
  }

  async function checkPendingAssignmentsReminder({ force = false } = {}) {
    if (!isStudentSession || isCheckingPending) return [];
    if (!force && hasDeepLinkAssignmentParam()) return [];
    if (!force && hasShownPendingInSession()) return [];
    if (!window.Student || typeof window.Student.getActiveClass !== 'function' || typeof window.Student.getClassAssignments !== 'function') {
      return [];
    }

    isCheckingPending = true;
    try {
      const activeClass = await window.Student.getActiveClass();
      if (!activeClass || !activeClass.id) return [];

      const assignments = await window.Student.getClassAssignments(activeClass.id);
      const pending = classifyPendingAssignments(assignments, Date.now());

      if (pending.length === 0) {
        // Học viên đã hoàn thành hết bài tập -> không hiện popup
        return [];
      }

      renderAndShowPendingPopup(pending);
      return pending;
    } catch (err) {
      console.warn('Chưa kiểm tra được nhắc nhở bài tập chưa làm:', err);
      return [];
    } finally {
      isCheckingPending = false;
    }
  }

  async function checkNow({ showPopup = true } = {}) {
    if (!isStudentSession || isChecking) return null;
    if (!window.Student || typeof window.Student.getMyPendingNotifications !== 'function') return null;

    isChecking = true;
    try {
      const resp = await window.Student.getMyPendingNotifications(MAX_POPUP_ITEMS);
      if (!resp || resp.unavailable) return resp;

      setUnreadIds(resp.unread_assignment_ids || []);

      if (showPopup && Array.isArray(resp.items) && resp.items.length > 0) {
        renderAndShowPopup(resp);
      }
      return resp;
    } catch (err) {
      console.warn('Chưa kiểm tra được thông báo chấm bài:', err);
      return null;
    } finally {
      isChecking = false;
    }
  }

  async function markAssignmentRead(assignmentId) {
    if (!assignmentId) return;
    if (unreadAssignmentIds.has(String(assignmentId))) {
      const next = new Set(unreadAssignmentIds);
      next.delete(String(assignmentId));
      setUnreadIds(Array.from(next));
    }
    if (window.Student && typeof window.Student.markNotificationRead === 'function') {
      try {
        await window.Student.markNotificationRead({ assignmentId });
      } catch (e) {
        console.warn('Không đánh dấu đã đọc bài tập:', e);
      }
    }
  }

  async function init(options = {}) {
    if (options && typeof options.openTargetHandler === 'function') {
      setOpenTargetHandler(options.openTargetHandler);
    }
    if (options && typeof options.onUnreadChange === 'function') {
      onUnreadChange(options.onUnreadChange);
    }

    if (initialized) {
      if (isStudentSession) {
        await checkNow({ showPopup: true });
      }
      return;
    }
    initialized = true;

    try {
      if (!window.Auth || typeof window.Auth.getCurrentUser !== 'function') return;
      if (window.location.pathname.includes('/admin/')) return;

      const current = await window.Auth.getCurrentUser();
      if (!current || !current.user || !current.profile || current.profile.role !== 'student') {
        return;
      }

      isStudentSession = true;
      currentUserId = current.user.id;
      attachModalBusyObserver();

      await checkNow({ showPopup: true });
      if (!hasDeepLinkAssignmentParam()) {
        void checkPendingAssignmentsReminder({ force: isFreshWebEntry() });
      }

      if (pollTimerId) clearInterval(pollTimerId);
      pollTimerId = setInterval(() => {
        if (document.visibilityState === 'visible') {
          void checkNow({ showPopup: true });
        }
      }, POLL_INTERVAL_MS);

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          lastHiddenAt = Date.now();
        } else if (document.visibilityState === 'visible') {
          void checkNow({ showPopup: true });
          if (lastHiddenAt > 0 && (Date.now() - lastHiddenAt) >= RECHECK_AWAY_MS) {
            void checkPendingAssignmentsReminder({ force: true });
          }
        }
      });

      window.addEventListener('focus', () => {
        if (document.visibilityState === 'visible') {
          void checkNow({ showPopup: true });
        }
      });

      window.addEventListener('pageshow', (e) => {
        if (e.persisted && isStudentSession) {
          void checkNow({ showPopup: true });
          if (lastHiddenAt > 0 && (Date.now() - lastHiddenAt) >= RECHECK_AWAY_MS) {
            void checkPendingAssignmentsReminder({ force: true });
          }
        }
      });
    } catch (e) {
      console.warn('Khởi tạo StudentNotifications thất bại:', e);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    void init();
  });

  return {
    init,
    checkNow,
    checkPendingAssignmentsReminder,
    classifyPendingAssignments,
    markAssignmentRead,
    getUnreadAssignmentIds,
    isAssignmentUnread,
    onUnreadChange,
    setOpenTargetHandler
  };
})();
