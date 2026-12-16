/**
 * LOGIC LỘ TRÌNH GIÁO TRÌNH (curriculum.html)
 * Hỗ trợ 2 chế độ:
 *   1. Giáo trình lớp đang học hiện tại (mặc định)
 *   2. Chế độ xem lại giáo trình lớp cũ (?review_curriculum_id=<uuid>) — chỉ đọc, không cộng XP
 */

document.addEventListener('DOMContentLoaded', async function () {
  const authData = await window.Auth.requireAuth();
  if (!authData) return;
  window.Auth.renderNavbarUserInfo(authData.profile);
  window.Student.initReviewNavAndReminder({ showToast: true });

  const currClassBadge = document.getElementById('curr-class-badge');
  const currTitle = document.getElementById('curr-title');
  const currDesc = document.getElementById('curr-desc');
  const currProgressNum = document.getElementById('curr-progress-num');
  const currProgressBar = document.getElementById('curr-progress-bar');
  const roadmapContainer = document.getElementById('roadmap-container');
  const pageAlert = document.getElementById('page-alert');
  const reviewBanner = document.getElementById('past-curr-review-banner');
  const btnBackActiveCurr = document.getElementById('btn-back-active-curr');

  const urlParams = new URLSearchParams(window.location.search);
  const reviewCurriculumId = (urlParams.get('review_curriculum_id') || '').trim();

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showAlert(msg, type = 'danger', retryFn = null) {
    if (!pageAlert) return;
    pageAlert.className = `alert alert-${type} show`;
    pageAlert.innerHTML = '';
    const span = document.createElement('span');
    span.textContent = msg;
    pageAlert.appendChild(span);
    if (typeof retryFn === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary btn-sm';
      btn.style.marginLeft = '10px';
      btn.textContent = '🔄 Thử lại';
      btn.addEventListener('click', () => {
        pageAlert.className = 'alert';
        pageAlert.textContent = '';
        void retryFn();
      });
      pageAlert.appendChild(btn);
    }
  }

  // ===========================================================================
  // CHẾ ĐỘ XEM LẠI GIÁO TRÌNH LỚP CŨ
  // ===========================================================================
  async function loadPastCurriculumMode() {
    if (reviewBanner) reviewBanner.style.display = 'block';
    if (btnBackActiveCurr) btnBackActiveCurr.style.display = 'inline-flex';
    roadmapContainer.innerHTML = `
      <div style="text-align: center; padding: 36px; color: var(--text-muted);">
        ⏳ Đang tải danh sách bài học của giáo trình cũ...
      </div>
    `;

    try {
      const data = await window.Student.getPastCurriculumLessons(reviewCurriculumId);
      const curr = data && data.curriculum ? data.curriculum : null;
      const lessons = (data && Array.isArray(data.lessons)) ? data.lessons : [];

      if (!curr) {
        throw new Error('Không tìm thấy thông tin giáo trình cũ.');
      }

      if (currClassBadge) {
        currClassBadge.className = 'badge-status badge-completed';
        currClassBadge.textContent = data.old_class_name
          ? `Lớp cũ: ${data.old_class_name} · Xem lại`
          : 'Giáo trình lớp cũ · Xem lại';
      }
      if (currTitle) currTitle.textContent = `${curr.title || 'Giáo trình'} (${curr.level || ''})`;
      if (currDesc) currDesc.textContent = curr.description || 'Chế độ xem lại giáo trình đã học — không cộng XP, không thay đổi tiến độ lớp hiện tại.';

      const total = Number(data.total_lessons || lessons.length || 0);
      const completed = Number(data.completed_lessons_count || 0);
      const allowed = Number(data.allowed_lessons_count || lessons.length || 0);
      const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;

      if (currProgressNum) currProgressNum.textContent = `${completed}/${total} bài (${allowed} bài được xem lại)`;
      if (currProgressBar) currProgressBar.style.width = `${percent}%`;

      if (lessons.length === 0) {
        roadmapContainer.innerHTML = `
          <div class="card" style="text-align: center; padding: 36px; color: var(--text-muted);">
            Hiện chưa có bài học nào được mở để xem lại trong giáo trình này.
          </div>
        `;
        return;
      }

      roadmapContainer.innerHTML = lessons.map(lesson => {
        const isDone = Boolean(lesson.is_completed);
        const nodeClass = isDone ? 'completed' : '';
        const badgeIcon = isDone ? '✓' : Number(lesson.order_index || 0);
        const statusHtml = isDone
          ? '<span style="color: var(--success); font-weight: 600; font-size: 13px;">⭐ Đã hoàn thành ở lớp cũ</span>'
          : '<span style="color: var(--primary); font-weight: 600; font-size: 13px;">📖 Được phép xem lại</span>';
        const wordCount = Number(lesson.total_words || 0);
        const slidesCount = Number(lesson.slides_count || 0);
        const href = `lesson.html?id=${encodeURIComponent(lesson.id)}&review_curriculum_id=${encodeURIComponent(reviewCurriculumId)}&review_mode=1`;

        return `
          <a href="${href}" class="roadmap-item ${nodeClass}">
            <div class="roadmap-node-badge">${esc(badgeIcon)}</div>
            <div class="roadmap-content">
              <div style="display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap;">
                <span class="roadmap-title-zh">Bài ${Number(lesson.order_index || 0)}: ${esc(lesson.title_zh || '')}</span>
                <span class="past-curr-meta-pill">${wordCount} từ${slidesCount > 0 ? ` · ${slidesCount} slide` : ''}</span>
              </div>
              <div class="roadmap-title-vi">${esc(lesson.title_vi || '')}</div>
              <div style="margin-top: 8px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
                <div>${statusHtml}</div>
                <div><span class="btn btn-outline btn-sm">📚 Xem lại bài</span></div>
              </div>
            </div>
          </a>
        `;
      }).join('');
    } catch (err) {
      console.error('Lỗi tải giáo trình xem lại:', err);
      const errMsg = (err && err.message) ? err.message : 'Không thể mở giáo trình cũ lúc này.';
      showAlert(errMsg, 'danger', loadPastCurriculumMode);
      roadmapContainer.innerHTML = `
        <div class="card" style="text-align: center; padding: 36px;">
          <div style="font-size: 36px; margin-bottom: 10px;">🔒</div>
          <div style="font-weight: 700; margin-bottom: 8px;">Không mở được giáo trình xem lại</div>
          <p style="color: var(--text-muted); font-size: 14px; margin-bottom: 16px;">${esc(errMsg)}</p>
          <a href="dashboard.html" class="btn btn-primary">← Quay về Bàn học</a>
        </div>
      `;
    }
  }

  // ===========================================================================
  // CHẾ ĐỘ GIÁO TRÌNH LỚP HIỆN TẠI (MẶC ĐỊNH)
  // ===========================================================================
  async function loadActiveCurriculumMode() {
    try {
      const activeClass = await window.Student.getActiveClass();

      if (!activeClass || !activeClass.curriculum) {
        roadmapContainer.innerHTML = `
          <div class="card" style="text-align: center; padding: 40px;">
            <div style="font-size: 40px; margin-bottom: 12px;">⏳</div>
            <h3 style="margin-bottom: 8px;">Bạn chưa tham gia lớp học nào</h3>
            <p style="color: var(--text-muted); font-size: 14px; margin-bottom: 16px;">
              Vui lòng liên hệ với giáo viên để được xếp vào lớp và mở giáo trình học tập.
            </p>
            <a href="dashboard.html" class="btn btn-primary">Quay về trang chủ</a>
          </div>
        `;
        return;
      }

      const curr = activeClass.curriculum;
      currClassBadge.textContent = `Lớp: ${activeClass.name}`;
      currTitle.textContent = `${curr.title} (${curr.level})`;
      currDesc.textContent = curr.description || 'Lộ trình bài học bài bản, chuẩn hóa kiến thức thi HSK.';

      const roadmap = await window.Student.getCurriculumRoadmap(
        activeClass.id,
        curr.id,
        activeClass.unlock_mode,
        activeClass.current_lesson_order
      );

      if (!roadmap || roadmap.length === 0) {
        roadmapContainer.innerHTML = `
          <div class="card" style="text-align: center; padding: 40px; color: var(--text-muted);">
            Giáo trình này hiện chưa có bài học nào.
          </div>
        `;
        return;
      }

      const total = roadmap.length;
      const completed = roadmap.filter(l => l.isCompleted).length;
      const percent = Math.round((completed / total) * 100);

      currProgressNum.textContent = `${percent}% (${completed}/${total} bài)`;
      currProgressBar.style.width = `${percent}%`;

      roadmapContainer.innerHTML = roadmap.map(lesson => {
        let nodeClass = '';
        let badgeIcon = lesson.order_index;
        let statusHtml = '';
        let actionBtn = '';

        if (lesson.isCompleted) {
          nodeClass = 'completed';
          badgeIcon = '✓';
          statusHtml = '<span style="color: var(--success); font-weight: 600; font-size: 13px;">⭐ Đã hoàn thành</span>';
          actionBtn = `<span class="btn btn-outline btn-sm">Ôn tập lại</span>`;
        } else if (lesson.isCurrent) {
          nodeClass = 'current';
          badgeIcon = lesson.order_index;
          statusHtml = '<span style="color: #d97706; font-weight: 700; font-size: 13px;">🟡 Bài hiện tại của lớp</span>';
          actionBtn = `<span class="btn btn-primary btn-sm">🚀 Vào học ngay</span>`;
        } else if (lesson.isUnlocked) {
          nodeClass = '';
          badgeIcon = lesson.order_index;
          statusHtml = '<span style="color: var(--primary); font-size: 13px;">Đã mở khóa</span>';
          actionBtn = `<span class="btn btn-secondary btn-sm">Bắt đầu học</span>`;
        } else {
          nodeClass = 'locked';
          badgeIcon = '🔒';
          statusHtml = '<span style="color: var(--text-light); font-size: 13px;">Chưa mở khóa</span>';
          actionBtn = `<span style="font-size: 12px; color: var(--text-light);">Hoàn thành bài trước để mở</span>`;
        }

        const href = lesson.isUnlocked ? `lesson.html?id=${encodeURIComponent(lesson.id)}&class_id=${encodeURIComponent(activeClass.id)}` : 'javascript:void(0)';

        let reviewLineHtml = '';
        const rs = lesson.reviewSummary || null;
        if (lesson.isUnlocked && rs && rs.hasReview) {
          const isLessonNew = Boolean(
            window.StudentNotifications
            && typeof window.StudentNotifications.isLessonUnread === 'function'
            && window.StudentNotifications.isLessonUnread(lesson.id)
          );
          const newPill = isLessonNew ? '<span class="badge-notif-new" style="display:inline-flex;margin-right:6px;">Mới</span>' : '';
          if (Number(rs.attemptsCount || 0) > 0) {
            const dtStr = (window.DateTimeVN && typeof window.DateTimeVN.formatDateTime === 'function')
              ? window.DateTimeVN.formatDateTime(rs.lastSubmittedAt, { fallback: '' })
              : '';
            const passTxt = rs.isPassed ? 'Đạt' : 'Chưa đạt';
            reviewLineHtml = `<div class="lr-res-roadmap-line">${newPill}🎯 Bài ôn gần nhất: <strong>${Number(rs.lastScorePercent ?? rs.bestScorePercent ?? 0)}% · ${passTxt}</strong>${dtStr ? ` · ${esc(dtStr)}` : ''} (Cao nhất: ${Number(rs.bestScorePercent || 0)}%)</div>`;
          } else {
            reviewLineHtml = `<div class="lr-res-roadmap-line is-empty">🎯 Chưa làm bài ôn</div>`;
          }
        }

        return `
          <a href="${href}" class="roadmap-item ${nodeClass}">
            <div class="roadmap-node-badge">${esc(badgeIcon)}</div>
            <div class="roadmap-content">
              <div style="display: flex; justify-content: space-between; align-items: baseline; gap: 8px;">
                <span class="roadmap-title-zh">Bài ${Number(lesson.order_index || 0)}: ${esc(lesson.title_zh || '')}</span>
                <span style="font-size: 12px; color: #ca8a04; font-weight: 600;">+${Number(lesson.reward_xp || 50)} XP</span>
              </div>
              <div class="roadmap-title-vi">${esc(lesson.title_vi || '')}</div>
              ${reviewLineHtml}
              <div style="margin-top: 6px; display: flex; justify-content: space-between; align-items: center;">
                <div>${statusHtml}</div>
                <div>${actionBtn}</div>
              </div>
            </div>
          </a>
        `;
      }).join('');
    } catch (err) {
      console.error('Lỗi tải lộ trình:', err);
      showAlert('Không thể tải lộ trình: ' + (err.message || err), 'danger', loadActiveCurriculumMode);
    }
  }

  if (reviewCurriculumId) {
    await loadPastCurriculumMode();
  } else {
    await loadActiveCurriculumMode();
  }
});
