/**
 * MODULE THÔNG BÁO KẾT QUẢ CHẤM BÀI CHO HỌC VIÊN (PHẦN B)
 * Tự động kiểm tra khi mở trang, mỗi 60s khi tab hiển thị, và khi quay lại tab.
 * Không bao giờ bật đè lên modal khác hoặc gián đoạn lúc học viên đang làm bài / thu âm.
 */

window.StudentNotifications = (function () {
  const POLL_INTERVAL_MS = 60000;
  const MODAL_ID = 'modal-student-notifications';
  const MAX_POPUP_ITEMS = 5;

  let initialized = false;
  let isStudentSession = false;
  let pollTimerId = null;
  let isChecking = false;
  let isPopupOpen = false;
  let queuedResponse = null;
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
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit'
    });
  }

  /**
   * Kiểm tra xem học viên có đang mở hộp thoại làm bài, thu âm, hay modal nào khác không
   */
  function isStudentBusyInModal() {
    const activeModals = document.querySelectorAll('.modal-overlay.active');
    for (const m of activeModals) {
      if (m.id !== MODAL_ID) return true;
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
    if (!queuedResponse || isPopupOpen || isStudentBusyInModal()) return;
    const nextResp = queuedResponse;
    queuedResponse = null;
    renderAndShowPopup(nextResp);
  }

  function attachModalBusyObserver() {
    if (modalObserver || !document.body) return;
    modalObserver = new MutationObserver(() => {
      if (queuedResponse && !isPopupOpen && !isStudentBusyInModal()) {
        setTimeout(flushQueuedIfReady, 180);
      }
    });
    modalObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ['class', 'data-recording-active'],
      subtree: true
    });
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
      attachModalBusyObserver();

      await checkNow({ showPopup: true });

      if (pollTimerId) clearInterval(pollTimerId);
      pollTimerId = setInterval(() => {
        if (document.visibilityState === 'visible') {
          void checkNow({ showPopup: true });
        }
      }, POLL_INTERVAL_MS);

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          void checkNow({ showPopup: true });
        }
      });

      window.addEventListener('focus', () => {
        if (document.visibilityState === 'visible') {
          void checkNow({ showPopup: true });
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
    markAssignmentRead,
    getUnreadAssignmentIds,
    isAssignmentUnread,
    onUnreadChange,
    setOpenTargetHandler
  };
})();
