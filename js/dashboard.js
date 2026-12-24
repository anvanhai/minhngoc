/**
 * LOGIC DASHBOARD HỌC SINH (dashboard.html)
 */

document.addEventListener('DOMContentLoaded', async function () {
  // 1. Kiểm tra xác thực
  const authData = await window.Auth.requireAuth();
  if (!authData) return;

  const profile = authData.profile;
  window.Auth.renderNavbarUserInfo(profile);

  // Nếu là admin hoặc teacher, có thể vào bảng quản trị hoặc xem dashboard
  const unassignedBox = document.getElementById('unassigned-class-box');
  const assignedBox = document.getElementById('assigned-class-box');
  const myUsername = document.getElementById('my-username');

  // Dashboard stats
  const dashClassName = document.getElementById('dash-class-name');
  const dashCourseTitle = document.getElementById('dash-course-title');
  const dashClassCurrentLesson = document.getElementById('dash-class-current-lesson');
  const dashProgressText = document.getElementById('dash-progress-text');
  const dashProgressPercent = document.getElementById('dash-progress-percent');
  const dashProgressFill = document.getElementById('dash-progress-fill');

  const dashStreak = document.getElementById('dash-streak');
  const dashRank = document.getElementById('dash-rank');
  const dashXp = document.getElementById('dash-xp');

  const dashNextTitle = document.getElementById('dash-next-title');
  const dashNextDesc = document.getElementById('dash-next-desc');
  const dashNextWordCount = document.getElementById('dash-next-word-count');
  const dashNextXpReward = document.getElementById('dash-next-xp-reward');
  const btnStartVocab = document.getElementById('btn-start-vocab');
  const btnStartFlashcard = document.getElementById('btn-start-flashcard');

  let currentActiveClassId = null;
  let cachedPastCurricula = [];

  async function loadDashboardPastCurricula() {
    const cardEl = document.getElementById('past-curricula-dashboard-card');
    const listEl = document.getElementById('past-curricula-list-container');
    if (!cardEl || !listEl || !window.Student || typeof window.Student.getMyPastCurricula !== 'function') {
      return;
    }

    try {
      const items = await window.Student.getMyPastCurricula();
      cachedPastCurricula = Array.isArray(items) ? items : [];

      if (cachedPastCurricula.length === 0) {
        cardEl.style.display = 'none';
        listEl.innerHTML = '';
        return;
      }

      cardEl.style.display = 'block';
      listEl.innerHTML = cachedPastCurricula.map(item => {
        const title = escapeDashHtml(item.curriculum_title || 'Giáo trình cũ');
        const level = escapeDashHtml(item.curriculum_level || '');
        const oldClass = escapeDashHtml(item.old_class_name || '');
        const total = Number(item.total_lessons || 0);
        const completed = Number(item.completed_lessons_count || 0);
        const allowed = Number(item.allowed_lessons_count || 0);
        const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
        const href = `curriculum.html?review_curriculum_id=${encodeURIComponent(item.curriculum_id)}`;

        return `
          <div class="past-curr-item">
            <div class="past-curr-item-main">
              <div class="past-curr-item-top">
                ${level ? `<span class="past-curr-level-pill">${level}</span>` : ''}
                <span class="past-curr-mode-pill">Chế độ xem lại</span>
              </div>
              <div class="past-curr-item-title">${title}</div>
              <div class="past-curr-item-meta">
                ${oldClass ? `<span>🏫 Lớp cũ: <strong>${oldClass}</strong></span>` : ''}
                <span>✅ Tiến độ cũ: <strong>${completed}/${total} bài</strong> (${pct}%)</span>
                <span>📖 Được xem lại: <strong>${allowed} bài</strong></span>
              </div>
            </div>
            <div class="past-curr-item-actions">
              <a href="${href}" class="btn btn-outline past-curr-open-btn">📚 Xem lại</a>
            </div>
          </div>
        `;
      }).join('');
    } catch (err) {
      console.warn('Không tải được danh sách giáo trình cũ:', err);
      cardEl.style.display = 'block';
      listEl.innerHTML = `
        <div class="alert alert-danger show" style="display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 0;">
          <span>Không tải được danh sách giáo trình đã học. Vui lòng thử lại.</span>
          <button type="button" id="btn-retry-past-curricula" class="btn btn-secondary btn-sm">🔄 Thử lại</button>
        </div>
      `;
      const retryBtn = document.getElementById('btn-retry-past-curricula');
      if (retryBtn) retryBtn.addEventListener('click', loadDashboardPastCurricula);
    }
  }

  function escapeDashHtml(str) {
    if (str === null || str === undefined) return '';
    const s = String(str);
    if (s === 'null' || s === 'undefined') return '';
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatStudyMinutesOnly(totalSeconds) {
    const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    if (sec === 0) return '0 phút';
    if (sec < 60) return `${sec} giây`;
    return `${Math.round(sec / 60)} phút`;
  }

  function formatStudyHoursMinutes(totalSeconds) {
    const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    if (sec === 0) return '0 giờ 0 phút';
    if (sec < 30) return `< 1 phút (${sec} giây)`;
    const minsTotal = Math.round(sec / 60);
    const hrs = Math.floor(minsTotal / 60);
    const mins = minsTotal % 60;
    return `${hrs} giờ ${mins} phút`;
  }

  function formatVnShortDay(isoDate) {
    if (!isoDate || typeof isoDate !== 'string') return '';
    const parts = isoDate.split('-');
    if (parts.length !== 3) return isoDate;
    return `${parts[2]}/${parts[1]}`;
  }

  let lastStudyRefreshAt = 0;

  function renderWeeklyRecapCard(summary) {
    const recapEl = document.getElementById('study-weekly-recap-card');
    if (!recapEl) return;

    const recap = summary && summary.weekly_recap ? summary.weekly_recap : null;
    if (!recap || !recap.should_show) {
      recapEl.style.display = 'none';
      recapEl.innerHTML = '';
      return;
    }

    const totalSec = Number(recap.total_seconds || 0);
    const activeDays = Number(recap.active_days || 0);
    const hasPrevWeek = Boolean(recap.has_prev_week_data);
    const diffMinutes = Math.round((Number(recap.diff_seconds || 0)) / 60);

    let compareHtml = '';
    if (!hasPrevWeek) {
      compareHtml = '<span class="st-recap-compare is-neutral">🌟 Tuần đầu tiên ghi nhận dữ liệu học tập</span>';
    } else if (diffMinutes > 0) {
      compareHtml = `<span class="st-recap-compare is-up">📈 Tăng ${diffMinutes} phút so với tuần trước nữa</span>`;
    } else if (diffMinutes < 0) {
      compareHtml = `<span class="st-recap-compare is-down">📉 Giảm ${Math.abs(diffMinutes)} phút so với tuần trước nữa</span>`;
    } else {
      compareHtml = '<span class="st-recap-compare is-neutral">➖ Tương đương tuần trước nữa</span>';
    }

    const rangeLabel = (recap.week_start && recap.week_end)
      ? `${formatVnShortDay(recap.week_start)} – ${formatVnShortDay(recap.week_end)}`
      : 'Tuần vừa qua';

    recapEl.style.display = 'block';
    recapEl.innerHTML = `
      <div class="st-recap-inner">
        <div class="st-recap-content">
          <div class="st-recap-top">
            <span class="st-recap-badge">📊 Tổng kết tuần qua (${escapeDashHtml(rangeLabel)})</span>
            ${compareHtml}
          </div>
          <div class="st-recap-stats">
            <div>Tổng thời gian học: <strong>${escapeDashHtml(formatStudyHoursMinutes(totalSec))}</strong></div>
            <div>Số ngày có học: <strong>${activeDays} / 7 ngày</strong></div>
          </div>
          <div id="st-recap-alert" class="alert" style="margin-top: 8px; margin-bottom: 0;"></div>
        </div>
        <button type="button" id="btn-dismiss-weekly-recap" class="btn btn-outline btn-sm st-recap-close-btn" title="Đóng tổng kết tuần qua">
          ✕ Đã xem
        </button>
      </div>
    `;

    const dismissBtn = document.getElementById('btn-dismiss-weekly-recap');
    if (dismissBtn) {
      dismissBtn.addEventListener('click', async () => {
        const recapAlert = document.getElementById('st-recap-alert');
        try {
          dismissBtn.disabled = true;
          dismissBtn.textContent = 'Đang lưu...';
          await window.Student.dismissWeeklyStudyRecap(recap.week_start || null);
          recapEl.style.display = 'none';
          recapEl.innerHTML = '';
        } catch (err) {
          console.error('Lỗi đóng tổng kết đầu tuần:', err);
          dismissBtn.disabled = false;
          dismissBtn.textContent = '✕ Đã xem';
          if (recapAlert) {
            recapAlert.className = 'alert alert-danger show';
            recapAlert.textContent = 'Không lưu được trạng thái đã xem. Vui lòng thử lại!';
          }
        }
      });
    }
  }

  async function loadDashboardStudyTime() {
    const bodyEl = document.getElementById('dash-study-time-body');
    const rangeEl = document.getElementById('dash-study-week-range');
    lastStudyRefreshAt = Date.now();

    try {
      const summary = await window.Student.getStudentStudyTimeSummary();
      renderWeeklyRecapCard(summary);

      if (!bodyEl) return;

      const todaySec = Number(summary && summary.today_seconds ? summary.today_seconds : 0);
      const thisWeekSec = Number(summary && summary.this_week_seconds ? summary.this_week_seconds : 0);
      const lastWeekSec = Number(summary && summary.last_week_seconds ? summary.last_week_seconds : 0);
      const days7 = Array.isArray(summary && summary.days_7) ? summary.days_7 : [];

      if (rangeEl) {
        if (summary && summary.this_week_start && summary.this_week_end) {
          rangeEl.textContent = `Tuần này: ${formatVnShortDay(summary.this_week_start)} – ${formatVnShortDay(summary.this_week_end)}`;
        } else {
          rangeEl.textContent = 'T2 – CN';
        }
      }

      const maxDaySec = days7.reduce((mx, d) => Math.max(mx, Number(d.seconds || 0)), 0);
      const chartScaleMax = Math.max(maxDaySec, 600); // tối thiểu 10 phút để cột nhỏ không cao kịch trần

      const barsHtml = days7.map(d => {
        const sec = Number(d.seconds || 0);
        const mins = Math.round(sec / 60);
        const isFuture = Boolean(d.is_future);
        const isToday = Boolean(d.is_today);
        const heightPct = isFuture ? 8 : (sec > 0 ? Math.max(8, Math.round((sec / chartScaleMax) * 100)) : 5);
        const topLabel = isFuture ? '--' : (sec > 0 ? (sec < 60 ? `${sec}s` : `${mins}p`) : '0p');
        const tooltip = isFuture
          ? `${escapeDashHtml(d.label || '')} (${formatVnShortDay(d.day)}): Chưa tới`
          : `${escapeDashHtml(d.label || '')} (${formatVnShortDay(d.day)}): ${formatStudyMinutesOnly(sec)}`;

        return `
          <div class="st-bar-col ${isFuture ? 'is-future' : ''} ${isToday ? 'is-today' : ''}" title="${tooltip}">
            <div class="st-bar-top-val">${topLabel}</div>
            <div class="st-bar-track">
              <div class="st-bar-fill ${sec > 0 && !isFuture ? 'has-data' : ''}" style="height: ${heightPct}%;"></div>
            </div>
            <div class="st-bar-day-label">${escapeDashHtml(d.label || '')}</div>
          </div>
        `;
      }).join('');

      bodyEl.innerHTML = `
        <div class="st-metrics-grid">
          <div class="st-metric-box is-today">
            <div class="st-metric-label">Hôm nay</div>
            <div class="st-metric-value">${escapeDashHtml(formatStudyMinutesOnly(todaySec))}</div>
          </div>
          <div class="st-metric-box">
            <div class="st-metric-label">Tuần này (từ Thứ 2)</div>
            <div class="st-metric-value">${escapeDashHtml(formatStudyHoursMinutes(thisWeekSec))}</div>
          </div>
          <div class="st-metric-box">
            <div class="st-metric-label">Tuần trước (đã chốt)</div>
            <div class="st-metric-value">${escapeDashHtml(formatStudyHoursMinutes(lastWeekSec))}</div>
          </div>
        </div>

        <div class="st-chart-section">
          <div class="st-chart-title">Biểu đồ 7 ngày tuần này (Thứ Hai – Chủ nhật)</div>
          <div class="st-bar-chart" role="img" aria-label="Biểu đồ thời gian học 7 ngày trong tuần">${barsHtml}</div>
          ${thisWeekSec === 0 ? `<div class="st-chart-empty-hint">Chưa có phút học nào trong tuần này — thời gian được tự động ghi nhận khi bạn vào bài học, ôn tập hoặc làm bài tập.</div>` : ''}
        </div>
      `;
    } catch (err) {
      console.error('Lỗi tải thống kê thời gian học:', err);
      if (bodyEl) {
        bodyEl.innerHTML = `
          <div class="alert alert-danger show" style="margin-bottom: 0; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;">
            <span>Không thể tải thống kê thời gian học lúc này.</span>
            <button type="button" id="btn-retry-study-time" class="btn btn-outline btn-sm">🔄 Thử lại</button>
          </div>
        `;
        const retryBtn = document.getElementById('btn-retry-study-time');
        if (retryBtn) retryBtn.addEventListener('click', () => loadDashboardStudyTime());
      }
    }
  }

  /**
   * Tải danh sách từ cần ôn hôm nay trên Dashboard (gộp mọi bài học + Tự học)
   */
  async function loadDashboardSrsReview(classId = currentActiveClassId) {
    const headingEl = document.getElementById('dash-due-heading');
    const subtitleEl = document.getElementById('dash-due-subtitle');
    const bodyEl = document.getElementById('dash-due-body');
    const btnStart = document.getElementById('btn-start-srs-review');
    const btnToggleAll = document.getElementById('btn-toggle-all-due-groups');
    if (!headingEl || !subtitleEl || !bodyEl) return;

    subtitleEl.textContent = 'Đang kiểm tra lịch ôn tập hôm nay...';
    bodyEl.innerHTML = '';
    if (btnStart) btnStart.style.display = 'none';
    if (btnToggleAll) btnToggleAll.style.display = 'none';

    try {
      const summary = await window.Student.getSrsDueSummary(classId);
      const totalDue = Number(summary && summary.total_due ? summary.total_due : 0);
      const lessonDue = Number(summary && summary.lesson_due_count ? summary.lesson_due_count : 0);
      const selfDue = Number(summary && summary.self_study_due_count ? summary.self_study_due_count : 0);
      const groups = Array.isArray(summary && summary.groups) ? summary.groups : [];
      const upcoming = (summary && summary.upcoming) ? summary.upcoming : {};
      const tomorrowCount = Number(upcoming.tomorrow_count || 0);
      const in3DaysCount = Number(upcoming.in_3_days_count || 0);

      await window.Student.initReviewNavAndReminder({ dueSummary: summary, showToast: true, classId });

      if (totalDue === 0) {
        headingEl.innerHTML = '🎉 Bạn đã ôn xong hôm nay!';
        subtitleEl.innerHTML = `Lịch sắp tới: Ngày mai <strong>${tomorrowCount}</strong> từ · 3 ngày nữa <strong>${in3DaysCount}</strong> từ.`;
        bodyEl.innerHTML = `
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; background: var(--bg-subtle); border: 1px solid var(--border-color); border-radius: var(--radius-sm); padding: 12px 14px; font-size: 13.5px; color: var(--text-muted);">
            <span>✅ Không còn từ vựng hay thẻ Tự học nào đến hạn trong ngày hôm nay.</span>
            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
              <a href="vocab-practice.html" class="btn btn-primary btn-sm">📚 Luyện thêm</a>
              <a href="self-study.html" class="btn btn-outline btn-sm">🃏 Học thêm Tự học</a>
            </div>
          </div>
        `;
        return;
      }

      const parts = [];
      if (lessonDue > 0) parts.push(`${lessonDue} từ bài học`);
      if (selfDue > 0) parts.push(`${selfDue} thẻ Tự học`);
      const batchNote = totalDue > 50 ? ' · Mỗi phiên ôn tối đa 50 từ' : '';

      headingEl.innerHTML = `🧠 Hôm nay cần ôn: <span id="dash-due-count" style="color: var(--primary);">${totalDue}</span> từ`;
      subtitleEl.textContent = `Bao gồm: ${parts.join(' + ')}${batchNote}.`;

      if (btnStart) {
        btnStart.style.display = 'inline-flex';
        btnStart.textContent = totalDue > 50 ? '🧠 Bắt đầu ôn (50 từ)' : '🧠 Bắt đầu ôn';
      }

      if (groups.length > 1 && btnToggleAll) {
        btnToggleAll.style.display = 'inline-flex';
        btnToggleAll.textContent = 'Thu gọn tất cả';
      }

      bodyEl.innerHTML = `<div style="display: flex; flex-direction: column; gap: 10px;">${
        groups.map(g => {
          const words = Array.isArray(g.words) ? g.words : [];
          const wordsHtml = words.map(w => {
            const overdue = Number(w.overdue_days || 0);
            const overdueTag = overdue > 0
              ? `<span style="font-size: 11px; color: var(--danger); font-weight: 700;">Trễ ${overdue}d</span>`
              : '';
            const pinyin = escapeDashHtml(w.pinyin || '');
            return `<span class="srs-word-pill"><strong>${escapeDashHtml(w.hanzi)}</strong>${pinyin ? `<span style="color: var(--text-muted); font-size: 12px;">${pinyin}</span>` : ''}${overdueTag}</span>`;
          }).join('');

          const icon = g.is_self_study ? '🃏' : '📖';
          return `
            <div class="srs-due-group">
              <button type="button" class="srs-due-group-header">
                <span>${icon} ${escapeDashHtml(g.group_title)} <span style="color: var(--primary); font-weight: 800;">(${Number(g.word_count || words.length)} từ)</span></span>
                <span class="srs-due-toggle-chevron" style="font-size: 12px; color: var(--text-muted);">▾ Thu gọn</span>
              </button>
              <div class="srs-due-group-words">${wordsHtml}</div>
            </div>
          `;
        }).join('')
      }</div>`;

      bodyEl.querySelectorAll('.srs-due-group-header').forEach(btn => {
        btn.addEventListener('click', () => {
          const groupEl = btn.closest('.srs-due-group');
          if (!groupEl) return;
          groupEl.classList.toggle('collapsed');
          const chev = btn.querySelector('.srs-due-toggle-chevron');
          if (chev) {
            chev.textContent = groupEl.classList.contains('collapsed') ? '▸ Mở rộng' : '▾ Thu gọn';
          }
        });
      });

      if (btnToggleAll) {
        btnToggleAll.onclick = () => {
          const allGroups = bodyEl.querySelectorAll('.srs-due-group');
          const anyExpanded = Array.from(allGroups).some(el => !el.classList.contains('collapsed'));
          allGroups.forEach(el => {
            if (anyExpanded) el.classList.add('collapsed');
            else el.classList.remove('collapsed');
            const chev = el.querySelector('.srs-due-toggle-chevron');
            if (chev) chev.textContent = anyExpanded ? '▸ Mở rộng' : '▾ Thu gọn';
          });
          btnToggleAll.textContent = anyExpanded ? 'Mở rộng tất cả' : 'Thu gọn tất cả';
        };
      }
    } catch (err) {
      console.error('Lỗi tải danh sách từ cần ôn trên Dashboard:', err);
      headingEl.textContent = '🧠 Ôn tập hôm nay';
      subtitleEl.textContent = 'Không thể tải danh sách từ cần ôn lúc này.';
      const errMsg = (window.XP && typeof window.XP.formatDbError === 'function')
        ? window.XP.formatDbError(err, 'Không thể kết nối máy chủ để tải lịch ôn.')
        : (err && err.message ? err.message : 'Lỗi kết nối.');
      bodyEl.innerHTML = `
        <div class="alert alert-danger show" style="display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 0;">
          <span>${escapeDashHtml(errMsg)}</span>
          <button type="button" id="btn-retry-dash-srs" class="btn btn-secondary btn-sm">🔄 Thử lại</button>
        </div>
      `;
      const btnRetry = document.getElementById('btn-retry-dash-srs');
      if (btnRetry) btnRetry.addEventListener('click', () => loadDashboardSrsReview(classId));
    }
  }

  /**
   * Nạp lại số XP, chuỗi ngày học (streak) và hạng trong lớp mà không cần tải lại trang
   */
  async function refreshDashboardStats(classIdToRefresh = currentActiveClassId) {
    try {
      if (typeof window.Auth.getProfile === 'function') {
        const latestProfile = await window.Auth.getProfile(authData.user.id);
        if (latestProfile) {
          window.Auth.renderNavbarUserInfo(latestProfile);
          if (dashStreak) dashStreak.textContent = `🔥 ${latestProfile.current_streak || 0} ngày`;
          if (dashXp) dashXp.textContent = `⚡ ${(latestProfile.lifetime_xp || 0).toLocaleString()} XP`;
        }
      }
      if (classIdToRefresh && dashRank) {
        const leaderboard = await window.Student.getClassLeaderboard(classIdToRefresh, 'week');
        if (leaderboard && leaderboard.length > 0) {
          const myRank = leaderboard.find(s => s.student_id === authData.user.id);
          if (myRank) {
            dashRank.textContent = `Hạng ${myRank.rank} / ${leaderboard.length}`;
          }
        }
      }
    } catch (e) {
      console.warn('Không thể làm mới thống kê dashboard:', e);
    }
  }

  // Render thông tin cá nhân ban đầu
  if (profile) {
    if (myUsername) myUsername.textContent = profile.username;
    if (dashStreak) dashStreak.textContent = `🔥 ${profile.current_streak || 0} ngày`;
    if (dashXp) dashXp.textContent = `⚡ ${(profile.lifetime_xp || 0).toLocaleString()} XP`;

    // Tự động kiểm tra và cập nhật streak hôm nay theo giờ VN (không nuốt lỗi ngầm)
    window.Student.updateDailyStreak().then(st => {
      if (st && st.current_streak !== undefined && dashStreak) {
        dashStreak.textContent = `🔥 ${st.current_streak} ngày`;
      }
      if (currentActiveClassId) {
        refreshDashboardStats(currentActiveClassId);
      }
    });
  }

  // 2. Lấy lớp học active của học sinh
  try {
    const activeClass = await window.Student.getActiveClass();

    if (!activeClass) {
      // Học sinh chưa được gán vào lớp nào
      unassignedBox.style.display = 'block';
      assignedBox.style.display = 'none';
      await Promise.all([
        window.Student.initReviewNavAndReminder({ showToast: true }),
        loadDashboardStudyTime(),
        loadDashboardPastCurricula()
      ]);
      return;
    }

    currentActiveClassId = activeClass.id;

    // Học sinh đã vào lớp thành công
    unassignedBox.style.display = 'none';
    assignedBox.style.display = 'block';

    dashClassName.textContent = activeClass.name;
    const curriculum = activeClass.curriculum;
    dashCourseTitle.textContent = curriculum ? `${curriculum.title} (${activeClass.level})` : 'Giáo trình lớp';
    dashClassCurrentLesson.textContent = `Bài ${activeClass.current_lesson_order || 1}`;

    // 3. Tải lộ trình để tính tiến độ cá nhân & bài học tiếp theo
    if (curriculum) {
      const roadmap = await window.Student.getCurriculumRoadmap(
        activeClass.id,
        curriculum.id,
        activeClass.unlock_mode,
        activeClass.current_lesson_order
      );

      const totalLessons = roadmap.length;
      const completedCount = roadmap.filter(l => l.isCompleted).length;
      const percent = totalLessons > 0 ? Math.round((completedCount / totalLessons) * 100) : 0;

      dashProgressText.textContent = `${completedCount} / ${totalLessons} bài hoàn thành`;
      dashProgressPercent.textContent = `${percent}%`;
      dashProgressFill.style.width = `${percent}%`;

      // Xác định bài học tiếp theo cần học:
      // Tìm bài đầu tiên chưa hoàn thành và đã mở khóa, hoặc lấy bài theo tiến độ lớp
      let targetLesson = roadmap.find(l => !l.isCompleted && l.isUnlocked);
      if (!targetLesson) {
        targetLesson = roadmap.find(l => l.order_index === activeClass.current_lesson_order) || roadmap[0];
      }

      if (targetLesson) {
        dashNextTitle.textContent = `Bài ${targetLesson.order_index}: ${targetLesson.title_zh}`;
        dashNextDesc.textContent = targetLesson.title_vi || 'Bài học tiếng Trung';
        if (dashNextXpReward) {
          const rxp = targetLesson.reward_xp || 50;
          dashNextXpReward.textContent = targetLesson.isCompleted
            ? `+${rxp} XP (Đã nhận)`
            : `+${rxp} XP (+10 XP từ vựng)`;
        }

        // Lấy số lượng từ vựng của bài học này
        try {
          const words = await window.Student.getLessonWords(targetLesson.id);
          dashNextWordCount.textContent = `${words.length} từ`;
        } catch (e) {
          dashNextWordCount.textContent = '-- từ';
        }

        btnStartVocab.href = `lesson.html?id=${targetLesson.id}&class_id=${activeClass.id}&mode=vocab`;
        btnStartFlashcard.href = `lesson.html?id=${targetLesson.id}&class_id=${activeClass.id}&mode=flashcard`;

        // Hiện điểm bài ôn cuối bài bền vững trên thẻ bài học hiện tại của Dashboard
        const dashNextReviewEl = document.getElementById('dash-next-review-status');
        if (dashNextReviewEl) {
          const rs = targetLesson.reviewSummary || null;
          if (rs && rs.hasReview) {
            const isLessonNew = Boolean(
              window.StudentNotifications
              && typeof window.StudentNotifications.isLessonUnread === 'function'
              && window.StudentNotifications.isLessonUnread(targetLesson.id)
            );
            const revHref = `lesson.html?id=${encodeURIComponent(targetLesson.id)}&class_id=${encodeURIComponent(activeClass.id)}&mode=review`;
            dashNextReviewEl.style.display = 'flex';
            dashNextReviewEl.textContent = '';

            const leftDiv = document.createElement('div');
            leftDiv.className = 'lr-res-persist-text';

            const newSpan = document.createElement('span');
            newSpan.className = 'badge-notif-new';
            newSpan.setAttribute('data-notif-lesson-new-for', String(targetLesson.id));
            newSpan.style.display = isLessonNew ? 'inline-flex' : 'none';
            newSpan.style.marginRight = '6px';
            newSpan.textContent = 'Mới';
            leftDiv.appendChild(newSpan);

            const txtSpan = document.createElement('span');
            if (Number(rs.attemptsCount || 0) > 0) {
              const dtStr = (window.DateTimeVN && typeof window.DateTimeVN.formatDateTime === 'function')
                ? window.DateTimeVN.formatDateTime(rs.lastSubmittedAt, { fallback: '' })
                : '';
              const passLabel = rs.isPassed ? 'Đạt' : 'Chưa đạt';
              txtSpan.textContent = `🎯 Bài ôn gần nhất: ${Number(rs.lastScorePercent ?? rs.bestScorePercent ?? 0)}% · ${passLabel}${dtStr ? ` · ${dtStr}` : ''} (Cao nhất: ${Number(rs.bestScorePercent || 0)}%)`;
            } else {
              txtSpan.textContent = '🎯 Chưa làm bài ôn';
            }
            leftDiv.appendChild(txtSpan);

            const revLink = document.createElement('a');
            revLink.href = revHref;
            revLink.className = 'lr-res-persist-link';
            revLink.textContent = Number(rs.attemptsCount || 0) > 0 ? 'Xem bài ôn →' : 'Làm bài ôn →';

            dashNextReviewEl.appendChild(leftDiv);
            dashNextReviewEl.appendChild(revLink);
          } else {
            dashNextReviewEl.style.display = 'none';
            dashNextReviewEl.textContent = '';
          }
        }
      }
    }

    // 4. Tải danh sách bài tập được giao cho lớp
    const assignmentsContainer = document.getElementById('assignments-list-container');
    let latestDashboardAssignments = [];
    let currentListeningAssign = null;
    let currentSpeakingAssign = null;
    let mediaRecorder = null;
    let audioChunks = [];
    let recordTimerInterval = null;
    let recordSeconds = 0;

    // Hàm nhận diện chuẩn loại bài tập (có dự phòng thông minh cho bài tập cũ)
    function getEffectiveAssignmentType(a) {
      if (a.assignment_type && a.assignment_type !== 'vocabulary') {
        return a.assignment_type;
      }
      const titleLower = (a.title || '').toLowerCase();
      if (a.speaking_prompt || titleLower.includes('ghi âm') || titleLower.includes('nói') || titleLower.includes('phát âm') || titleLower.includes('speaking')) {
        return 'speaking';
      }
      if (a.listening_audio_url || titleLower.includes('nghe') || titleLower.includes('listening')) {
        return 'listening';
      }
      if (titleLower.includes('quiz') || titleLower.includes('trắc nghiệm')) {
        return 'quiz';
      }
      return a.assignment_type || 'vocabulary';
    }

    async function loadDashboardAssignments() {
      try {
        if (latestDashboardAssignments.length === 0 && assignmentsContainer) {
          assignmentsContainer.innerHTML = `
            <div class="stu-mob-skeleton-list" aria-label="Đang tải danh sách bài tập">
              <div class="stu-mob-skeleton-row"></div>
              <div class="stu-mob-skeleton-row"></div>
            </div>
          `;
        }
        const assignments = await window.Student.getClassAssignments(activeClass.id);
        latestDashboardAssignments = Array.isArray(assignments) ? assignments : [];

        if (!assignments || assignments.length === 0) {
          assignmentsContainer.innerHTML = `
            <div style="text-align: center; padding: 24px; color: var(--text-muted); background: var(--bg-subtle); border-radius: var(--radius-sm);">
              🎉 Hiện tại lớp chưa có bài tập nào cần làm. Bạn có thể tự do học tiếp giáo trình!
            </div>
          `;
          return;
        }

        const esc = (window.CustomAssignmentShared && window.CustomAssignmentShared.escapeHtml)
          ? window.CustomAssignmentShared.escapeHtml
          : (s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'));

        if (window.StudentCustomAssignment && typeof window.StudentCustomAssignment.bindGlobalClose === 'function') {
          window.StudentCustomAssignment.bindGlobalClose();
        }

        assignmentsContainer.innerHTML = assignments.map(a => {
          const type = getEffectiveAssignmentType(a);
          a.effectiveType = type;

          let typeBadge = '<span class="badge-status" style="background: rgba(74, 222, 128, 0.18); color: #16a34a;">📖 Từ vựng</span>';
          if (type === 'listening') {
            typeBadge = '<span class="badge-status" style="background: rgba(56, 189, 248, 0.18); color: #0284c7;">🎧 Nghe hiểu</span>';
          } else if (type === 'speaking') {
            typeBadge = '<span class="badge-status" style="background: rgba(248, 113, 113, 0.18); color: #dc2626;">🎙️ Nói / Ghi âm</span>';
          } else if (type === 'quiz') {
            typeBadge = '<span class="badge-status" style="background: rgba(168, 85, 247, 0.18); color: #9333ea;">📝 Quiz</span>';
          } else if (type === 'custom') {
            typeBadge = '<span class="badge-status" style="background: rgba(99, 102, 241, 0.18); color: #6366f1;">🧩 Tự soạn</span>';
          }

          let statusBadge = '';
          let actionBtn = '';
          const sub = a.submission;

          const isLateSub = Boolean(sub && (sub.is_late || a.userStatus === 'late'));
          const lateHintHtml = isLateSub
            ? ` <span class="late-penalty-pill">⏰ Muộn (-${Number(sub.late_penalty_percent || 50)}%)</span>`
            : '';

          if (type === 'custom') {
            if (a.userStatus === 'graded' || a.userStatus === 'completed') {
              statusBadge = `<span class="badge-status badge-ongoing">🟢 Đạt: ${sub ? (sub.score ?? 0) : 0}/100</span>${lateHintHtml}`;
              actionBtn = `<button type="button" class="btn btn-outline btn-sm btn-open-custom" data-id="${a.id}">Xem kết quả / Làm lại 🧩</button>`;
            } else if (a.userStatus === 'late') {
              statusBadge = `<span class="badge-status badge-paused">⏰ Nộp muộn: ${sub ? (sub.score ?? 0) : 0}/100 (-50%)</span>`;
              actionBtn = `<button type="button" class="btn btn-outline btn-sm btn-open-custom" data-id="${a.id}">Xem / Làm bù lại 🧩</button>`;
            } else if (a.userStatus === 'submitted') {
              statusBadge = `<span class="badge-status badge-paused">🟡 Đã nộp: ${sub ? (sub.score ?? 0) : 0}/100</span>${lateHintHtml}`;
              actionBtn = `<button type="button" class="btn btn-outline btn-sm btn-open-custom" data-id="${a.id}">Xem / Làm lại 🧩</button>`;
            } else if (a.isPastDue) {
              statusBadge = '<span class="badge-status badge-completed" style="background: rgba(248, 113, 113, 0.2); color: #dc2626;">🔴 Quá hạn (-50% điểm)</span>';
              actionBtn = `<button type="button" class="btn btn-outline btn-sm btn-open-custom" data-id="${a.id}" style="border-color: var(--warning); color: var(--warning);">Làm bù (-50%) 🧩</button>`;
            } else {
              statusBadge = '<span class="badge-status badge-paused" style="background: rgba(148, 163, 184, 0.2); color: var(--text-muted);">⚪ Chưa làm</span>';
              actionBtn = `<button type="button" class="btn btn-primary btn-sm btn-open-custom" data-id="${a.id}">Làm bài ngay 🧩</button>`;
            }
          } else if (a.userStatus === 'graded') {
            statusBadge = `<span class="badge-status badge-ongoing">🟢 Đã chấm: ${sub.score}/100</span>${lateHintHtml}`;
            if (type === 'speaking') {
              actionBtn = `<button type="button" class="btn btn-outline btn-sm btn-open-speaking" data-id="${a.id}">Xem / Nộp bù 🎙️</button>`;
            } else {
              actionBtn = `<span style="font-size: 13px; color: #16a34a; font-weight: 700;">+${Math.round((sub.score / 100) * (a.reward_xp || 30))} XP</span>`;
            }
          } else if (a.userStatus === 'completed' || a.userStatus === 'submitted') {
            if (type === 'speaking') {
              const supNote = (sub && Number(sub.supplement_count || 0) > 0) ? ` · +${sub.supplement_count} bù` : '';
              statusBadge = `<span class="badge-status badge-paused">🟡 Đã nộp${supNote} (Chờ chấm)</span>${lateHintHtml}`;
              actionBtn = `<button type="button" class="btn btn-outline btn-sm btn-open-speaking" data-id="${a.id}">Xem / Nộp bù 🎙️</button>`;
            } else {
              statusBadge = `<span class="badge-status badge-ongoing" style="background: rgba(74, 222, 128, 0.2); color: #16a34a;">🟢 Đã hoàn thành</span>${lateHintHtml}`;
              actionBtn = `<span style="font-size: 13px; color: #16a34a; font-weight: 600;">+${a.reward_xp || 30} XP</span>`;
            }
          } else if (a.userStatus === 'late') {
            if (type === 'speaking') {
              statusBadge = '<span class="badge-status badge-paused">⏰ Nộp muộn (-50% · Chờ chấm)</span>';
              actionBtn = `<button type="button" class="btn btn-outline btn-sm btn-open-speaking" data-id="${a.id}">Xem / Nộp bù 🎙️</button>`;
            } else {
              const lateScoreTxt = (sub && sub.score !== null && sub.score !== undefined) ? `: ${sub.score}/100` : '';
              statusBadge = `<span class="badge-status badge-paused">⏰ Nộp muộn${lateScoreTxt} (-50%)</span>`;
              actionBtn = `<span style="font-size: 13px; color: var(--text-muted);">Đã nộp bù</span>`;
            }
          } else if (a.isPastDue) {
            statusBadge = '<span class="badge-status badge-completed" style="background: rgba(248, 113, 113, 0.2); color: #dc2626;">🔴 Quá hạn (-50% điểm)</span>';
            if (type === 'listening') {
              actionBtn = `<button type="button" class="btn btn-outline btn-sm btn-open-listening" data-id="${a.id}" style="border-color: var(--warning); color: var(--warning);">Làm bù bài nghe (-50%) 🎧</button>`;
            } else if (type === 'speaking') {
              actionBtn = `<button type="button" class="btn btn-outline btn-sm btn-open-speaking" data-id="${a.id}" style="border-color: var(--warning); color: var(--warning);">Ghi âm bù (-50%) 🎙️</button>`;
            } else if (a.lesson_id) {
              actionBtn = `<a href="lesson.html?id=${a.lesson_id}&class_id=${activeClass.id}" class="btn btn-outline btn-sm" style="border-color: var(--warning); color: var(--warning);">Làm bù (-50%)</a>`;
            } else {
              actionBtn = `<button type="button" class="btn btn-outline btn-sm btn-open-detail" data-id="${a.id}" style="border-color: var(--warning); color: var(--warning);">Làm bù (-50%) 📋</button>`;
            }
          } else {
            statusBadge = '<span class="badge-status badge-paused" style="background: rgba(148, 163, 184, 0.2); color: var(--text-muted);">⚪ Chưa làm</span>';
            if (type === 'listening') {
              actionBtn = `<button type="button" class="btn btn-primary btn-sm btn-open-listening" data-id="${a.id}">Làm bài nghe 🎧</button>`;
            } else if (type === 'speaking') {
              actionBtn = `<button type="button" class="btn btn-primary btn-sm btn-open-speaking" data-id="${a.id}">Ghi âm nộp bài 🎙️</button>`;
            } else if (a.lesson_id) {
              actionBtn = `<a href="lesson.html?id=${a.lesson_id}&class_id=${activeClass.id}" class="btn btn-primary btn-sm">Vào bài học 🚀</a>`;
            } else {
              actionBtn = `<button type="button" class="btn btn-outline btn-sm btn-open-detail" data-id="${a.id}">Xem chi tiết 📋</button>`;
            }
          }

          const dueFormatted = window.DateTimeVN
            ? window.DateTimeVN.formatDateTime(a.due_date, { fallback: 'Không giới hạn' })
            : (a.due_date ? new Date(a.due_date).toLocaleString('vi-VN') : 'Không giới hạn');
          const isUnreadNotif = Boolean(
            window.StudentNotifications
            && typeof window.StudentNotifications.isAssignmentUnread === 'function'
            && window.StudentNotifications.isAssignmentUnread(a.id)
          );
          const unreadCorrCount = (
            window.StudentNotifications
            && typeof window.StudentNotifications.getUnreadCorrectionsCount === 'function'
          ) ? window.StudentNotifications.getUnreadCorrectionsCount(a.id) : 0;

          return `
            <div class="assignment-card-item stu-mob-assign-card" data-id="${a.id}" data-type="${type}" style="background: var(--bg-card); border: 1.5px solid var(--border-color); border-radius: var(--radius-sm); padding: 14px 16px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; cursor: pointer; transition: border-color 0.2s, box-shadow 0.2s;">
              <div class="stu-mob-assign-main" style="flex: 1 1 220px; min-width: 0;">
                <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 4px; flex-wrap: wrap;">
                  ${typeBadge}
                  <span class="badge-corr-count" data-corr-badge-for="${esc(a.id)}" style="${unreadCorrCount > 0 ? 'display: inline-flex;' : 'display: none;'}">${unreadCorrCount > 0 ? `✏️ ${unreadCorrCount} phần được sửa` : ''}</span>
                  <span class="badge-notif-new" data-notif-new-for="${esc(a.id)}" style="${(isUnreadNotif && unreadCorrCount === 0) ? 'display: inline-flex;' : 'display: none;'}">Mới</span>
                  <span style="font-weight: 700; font-size: 15px; color: var(--text-main); overflow-wrap: anywhere;">${esc(a.title)}</span>
                </div>
                <div style="font-size: 13px; color: var(--text-muted); display: flex; gap: 10px; flex-wrap: wrap;">
                  <span>⏰ Hạn chót: <strong>${dueFormatted}</strong></span>
                  <span>⚡ Thưởng: <strong style="color: #ca8a04;">+${a.reward_xp || 30} XP</strong></span>
                  ${type === 'custom' ? `<span>❓ ${a.total_questions || 0} câu (${a.total_points || 0}đ)</span>` : ''}
                  ${a.lesson ? `<span>📖 Bài ${a.lesson.order_index}: ${esc(a.lesson.title_zh)}</span>` : ''}
                </div>
                ${(() => {
                  const cardVoiceList = (sub && typeof window.normalizeFeedbackAudiosList === 'function')
                    ? window.normalizeFeedbackAudiosList(sub.feedback_audios, sub.teacher_audio_url, sub.teacher_audio_mime, sub.teacher_audio_duration)
                    : [];
                  const hasCardComment = Boolean(sub && sub.teacher_comment && String(sub.teacher_comment).trim());
                  if (!hasCardComment && cardVoiceList.length === 0) return '';
                  const singleLineComment = hasCardComment
                    ? (() => {
                      const s = String(sub.teacher_comment).replace(/\r\n|\r|\n/g, ' ').replace(/\s+/g, ' ').trim();
                      return s.length > 90 ? s.slice(0, 89).trimEnd() + '…' : s;
                    })()
                    : '';
                  const voiceBadgeTxt = cardVoiceList.length > 1
                    ? `🎙️ Có ${cardVoiceList.length} lời nhận xét giọng nói`
                    : (cardVoiceList.length === 1 ? '🎙️ Có nhận xét bằng giọng nói' : '');
                  return `
                  <div style="font-size: 12.5px; color: var(--primary); margin-top: 6px; background: var(--bg-subtle); padding: 5px 10px; border-radius: 6px; display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; max-width: 100%;">
                    ${singleLineComment ? `<span>💬 Nhận xét của cô giáo: "${esc(singleLineComment)}"</span>` : ''}
                    ${voiceBadgeTxt ? `<span>${voiceBadgeTxt}</span>` : ''}
                  </div>
                `;
                })()}
              </div>
              <div class="stu-mob-assign-actions" style="display: flex; align-items: center; gap: 10px;">
                ${statusBadge}
                ${actionBtn}
              </div>
            </div>
          `;
        }).join('');

        const openCustomHandler = (assignObj, extraOpts = {}) => {
          if (!assignObj || !window.StudentCustomAssignment) return;
          if (window.StudentNotifications) void window.StudentNotifications.markAssignmentRead(assignObj.id);
          window.StudentCustomAssignment.openAssignmentModal(assignObj.id, {
            attemptId: extraOpts.attemptId || null,
            onSubmitted: async () => {
              await loadDashboardAssignments();
              await refreshDashboardStats(activeClass.id);
            }
          });
        };

        // Bấm vào cả thẻ bài tập để mở hộp thoại chi tiết
        document.querySelectorAll('.assignment-card-item').forEach(card => {
          card.addEventListener('click', (e) => {
            // Không mở nếu người dùng bấm trúng liên kết <a> hoặc nút bấm con
            if (e.target.closest('button') || e.target.closest('a')) return;
            const assignId = card.getAttribute('data-id');
            const assign = assignments.find(x => x.id === assignId);
            if (!assign) return;
            if (window.StudentNotifications) void window.StudentNotifications.markAssignmentRead(assign.id);

            const type = assign.effectiveType || assign.assignment_type;
            if (type === 'custom') {
              openCustomHandler(assign);
            } else if (type === 'speaking') {
              openSpeakingModal(assign);
            } else if (type === 'listening') {
              openListeningModal(assign);
            } else {
              openAssignmentDetailModal(assign);
            }
          });
        });

        // Gắn sự kiện mở bài tập tự soạn
        document.querySelectorAll('.btn-open-custom').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const assignId = btn.getAttribute('data-id');
            const assign = assignments.find(x => x.id === assignId);
            openCustomHandler(assign);
          });
        });

        // Gắn sự kiện mở bài nghe
        document.querySelectorAll('.btn-open-listening').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const assignId = btn.getAttribute('data-id');
            const assign = assignments.find(x => x.id === assignId);
            if (assign) {
              if (window.StudentNotifications) void window.StudentNotifications.markAssignmentRead(assign.id);
              openListeningModal(assign);
            }
          });
        });

        // Gắn sự kiện mở bài nói / ghi âm
        document.querySelectorAll('.btn-open-speaking').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const assignId = btn.getAttribute('data-id');
            const assign = assignments.find(x => x.id === assignId);
            if (assign) {
              if (window.StudentNotifications) void window.StudentNotifications.markAssignmentRead(assign.id);
              openSpeakingModal(assign);
            }
          });
        });

        // Gắn sự kiện mở chi tiết bài tập chung
        document.querySelectorAll('.btn-open-detail').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const assignId = btn.getAttribute('data-id');
            const assign = assignments.find(x => x.id === assignId);
            if (assign) {
              if (window.StudentNotifications) void window.StudentNotifications.markAssignmentRead(assign.id);
              openAssignmentDetailModal(assign);
            }
          });
        });

      } catch (err) {
        console.warn('Lỗi tải bài tập:', err);
        assignmentsContainer.innerHTML = `<div style="color: var(--text-muted); text-align: center; padding: 16px;">Không thể tải bài tập lớp.</div>`;
      }
    }

    // Modal Bài Nghe
    const modalListening = document.getElementById('modal-listening-assignment');
    const listeningModalTitle = document.getElementById('listening-modal-title');
    const listeningModalDesc = document.getElementById('listening-modal-desc');
    const listeningModalAlert = document.getElementById('listening-modal-alert');
    const listeningAudioPlayer = document.getElementById('listening-audio-player');
    const listeningQuestionsList = document.getElementById('listening-questions-list');
    const btnSubmitListening = document.getElementById('btn-submit-listening');

    document.querySelectorAll('[data-close="modal-listening-assignment"]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (listeningAudioPlayer) listeningAudioPlayer.pause();
        modalListening.classList.remove('active');
        if (window.StudyTimer) void window.StudyTimer.popActivity({ expectedActivity: 'assignment_listening', flush: true });
      });
    });

    if (listeningAudioPlayer) {
      listeningAudioPlayer.addEventListener('play', () => {
        if (window.StudyTimer) window.StudyTimer.markActive();
      });
    }

    function openListeningModal(assign) {
      currentListeningAssign = assign;
      listeningModalTitle.textContent = `🎧 ${assign.title}`;
      listeningModalDesc.textContent = assign.description || 'Nghe đoạn audio bên dưới và trả lời các câu hỏi';
      listeningModalAlert.className = assign.isPastDue ? 'alert alert-warning show' : 'alert';
      listeningModalAlert.textContent = assign.isPastDue
        ? '⏰ Bài tập đã quá hạn — bạn vẫn có thể làm bù, nhưng điểm số sẽ bị trừ 50%.'
        : '';

      // Thiết lập link audio bài nghe
      const audioUrl = assign.listening_audio_url || (assign.lesson ? assign.lesson.audio_dialogue_url : '');
      if (audioUrl) {
        listeningAudioPlayer.src = audioUrl;
        listeningAudioPlayer.style.display = 'block';
      } else {
        listeningAudioPlayer.style.display = 'none';
      }

      // Render danh sách câu hỏi
      const questions = assign.listening_questions || [];
      if (questions.length === 0) {
        listeningQuestionsList.innerHTML = `<div style="text-align: center; padding: 20px; color: var(--text-muted);">Bài nghe này chưa có câu hỏi trắc nghiệm.</div>`;
      } else {
        listeningQuestionsList.innerHTML = questions.map((q, idx) => `
          <div style="background: var(--bg-card); border: 1px solid var(--border-color); border-radius: var(--radius-sm); padding: 14px;">
            <div style="font-weight: 700; font-size: 14px; margin-bottom: 10px; color: var(--text-main);">
              Câu ${idx + 1}: ${q.question}
            </div>
            <div style="display: flex; flex-direction: column; gap: 8px;">
              ${(q.options || []).map((opt, optIdx) => `
                <label style="display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 6px; background: var(--bg-subtle); cursor: pointer;">
                  <input type="radio" name="listening_ans_${idx}" value="${optIdx}">
                  <span style="font-size: 13px;">${String.fromCharCode(65 + optIdx)}. ${opt}</span>
                </label>
              `).join('')}
            </div>
          </div>
        `).join('');
      }

      btnSubmitListening.disabled = false;
      btnSubmitListening.textContent = 'Nộp bài & Chấm điểm';
      modalListening.classList.add('active');
      if (window.StudyTimer) window.StudyTimer.pushActivity('assignment_listening');
    }

    if (btnSubmitListening) {
      btnSubmitListening.addEventListener('click', async () => {
        if (!currentListeningAssign) return;
        const questions = currentListeningAssign.listening_questions || [];
        const answers = [];

        for (let i = 0; i < questions.length; i++) {
          const selected = document.querySelector(`input[name="listening_ans_${i}"]:checked`);
          if (!selected) {
            listeningModalAlert.className = 'alert alert-danger show';
            listeningModalAlert.textContent = `Vui lòng chọn đáp án cho Câu ${i + 1}!`;
            return;
          }
          answers.push(parseInt(selected.value, 10));
        }

        try {
          btnSubmitListening.disabled = true;
          btnSubmitListening.textContent = 'Đang chấm điểm...';

          const res = await window.Student.submitListeningAssignment(currentListeningAssign.id, answers);

          const latePenaltyLine = (res && res.is_late)
            ? `<br><span style="color: var(--warning); font-weight: 700;">⏰ Nộp muộn (-${res.late_penalty_percent || 50}%): Điểm gốc ${res.raw_score ?? res.score}/100 → Còn ${res.score}/100</span>`
            : '';
          listeningModalAlert.className = 'alert alert-success show';
          listeningModalAlert.innerHTML = `
            🎉 <strong>Hoàn thành bài nghe!</strong><br>
            Bạn đạt: <strong>${res.score}/100 điểm</strong> (Đúng ${res.correct_count}/${res.total_questions} câu).${latePenaltyLine}<br>
            ${res.xp_awarded > 0 ? `Nhận thưởng: <strong>+${res.xp_awarded} XP</strong> ⚡` : ''}
          `;

          if (listeningAudioPlayer) listeningAudioPlayer.pause();
          if (window.StudyTimer) await window.StudyTimer.popActivity({ expectedActivity: 'assignment_listening', flush: true });
          await loadDashboardAssignments();
          await refreshDashboardStats(activeClass.id);
          await loadDashboardStudyTime();
          if (res.xp_awarded > 0 && window.XP && typeof window.XP.showXpToast === 'function') {
            window.XP.showXpToast(res.xp_awarded, 'Bài tập Nghe hiểu');
          }

          if (window.FeedbackPopup) {
            window.FeedbackPopup.show('listening', {
              score: res.score,
              onContinue: () => {
                modalListening.classList.remove('active');
              }
            });
          }

        } catch (err) {
          console.error('Lỗi khi nộp bài nghe:', err);
          listeningModalAlert.className = 'alert alert-danger show';
          listeningModalAlert.textContent = (window.XP && window.XP.formatDbError)
            ? window.XP.formatDbError(err, 'Lỗi khi nộp bài nghe')
            : (err.message || 'Lỗi khi nộp bài nghe');
          btnSubmitListening.disabled = false;
          btnSubmitListening.textContent = 'Thử lại';
        }
      });
    }

    // Modal Bài Nói & Ghi Âm
    const modalSpeaking = document.getElementById('modal-speaking-assignment');
    const speakingModalTitle = document.getElementById('speaking-modal-title');
    const speakingModalDesc = document.getElementById('speaking-modal-desc');
    const speakingModalAlert = document.getElementById('speaking-modal-alert');
    const speakingModalDue = document.getElementById('speaking-modal-due');
    const speakingModalXp = document.getElementById('speaking-modal-xp');
    const speakingModalLessonBox = document.getElementById('speaking-modal-lesson-box');
    const speakingModalLesson = document.getElementById('speaking-modal-lesson');
    const speakingPromptHanzi = document.getElementById('speaking-prompt-hanzi');
    const speakingPromptPinyin = document.getElementById('speaking-prompt-pinyin');
    const speakingSampleAudioBox = document.getElementById('speaking-sample-audio-box');
    const btnPlaySpeakingSample = document.getElementById('btn-play-speaking-sample');

    const speakingRecordWrapper = document.getElementById('speaking-record-wrapper');
    const recorderStatusText = document.getElementById('recorder-status-text');
    const recorderTimer = document.getElementById('recorder-timer');
    const btnStartRecord = document.getElementById('btn-start-record');
    const btnStopRecord = document.getElementById('btn-stop-record');
    const btnCancelRecord = document.getElementById('btn-cancel-record');
    const btnReRecord = document.getElementById('btn-re-record');
    const previewAudioContainer = document.getElementById('preview-audio-container');
    const previewAudioPlayer = document.getElementById('preview-audio-player');
    const micPermissionGuide = document.getElementById('mic-permission-guide');
    const speakingPrevSubmissionInfo = document.getElementById('speaking-prev-submission-info');
    const btnSubmitSpeaking = document.getElementById('btn-submit-speaking');
    const btnAddTake = document.getElementById('btn-add-take');
    const speakingTakesList = document.getElementById('speaking-takes-list');
    const takesCountBadge = document.getElementById('takes-count-badge');
    const takesEmptyHint = document.getElementById('takes-empty-hint');
    const takesMaxNotice = document.getElementById('takes-max-notice');

    // Modal Chi tiết bài tập chung (từ vựng / quiz / bài tập chung)
    const modalAssignmentDetail = document.getElementById('modal-assignment-detail');
    const detailAssignBadge = document.getElementById('detail-assign-badge');
    const detailAssignTitle = document.getElementById('detail-assign-title');
    const detailAssignDue = document.getElementById('detail-assign-due');
    const detailAssignXp = document.getElementById('detail-assign-xp');
    const detailAssignLessonBox = document.getElementById('detail-assign-lesson-box');
    const detailAssignLesson = document.getElementById('detail-assign-lesson');
    const detailAssignDesc = document.getElementById('detail-assign-desc');
    const detailAssignStatusBox = document.getElementById('detail-assign-status-box');
    const detailAssignActionContainer = document.getElementById('detail-assign-action-container');
    const detailAssignAlert = document.getElementById('detail-assign-alert');

    document.querySelectorAll('[data-close="modal-assignment-detail"]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (modalAssignmentDetail) modalAssignmentDetail.classList.remove('active');
      });
    });

    function openAssignmentDetailModal(assign) {
      if (!modalAssignmentDetail) return;
      if (detailAssignAlert) {
        detailAssignAlert.className = 'alert';
        detailAssignAlert.textContent = '';
      }

      const type = assign.effectiveType || assign.assignment_type || 'vocabulary';
      let typeText = '📖 Bài tập Từ vựng';
      let badgeStyle = 'background: rgba(74, 222, 128, 0.18); color: #16a34a;';
      if (type === 'quiz') {
        typeText = '📝 Quiz kiểm tra';
        badgeStyle = 'background: rgba(168, 85, 247, 0.18); color: #9333ea;';
      }
      if (detailAssignBadge) {
        detailAssignBadge.innerHTML = `<span class="badge-status" style="${badgeStyle}">${typeText}</span>`;
      }

      if (detailAssignTitle) detailAssignTitle.textContent = assign.title;
      if (detailAssignDue) {
        detailAssignDue.textContent = window.DateTimeVN
          ? window.DateTimeVN.formatDateTime(assign.due_date, { fallback: 'Không giới hạn' })
          : (assign.due_date ? new Date(assign.due_date).toLocaleString('vi-VN') : 'Không giới hạn');
      }
      if (detailAssignXp) detailAssignXp.textContent = `+${assign.reward_xp || 30} XP`;
      if (detailAssignDesc) {
        detailAssignDesc.textContent = assign.description || 'Hoàn thành bài tập theo yêu cầu của giáo viên trước hạn chót.';
      }

      if (detailAssignLessonBox && detailAssignLesson) {
        if (assign.lesson) {
          detailAssignLessonBox.style.display = 'inline';
          detailAssignLesson.textContent = `Bài ${assign.lesson.order_index}: ${assign.lesson.title_zh} (${assign.lesson.title_vi || ''})`;
        } else {
          detailAssignLessonBox.style.display = 'none';
        }
      }

      const isDone = (assign.userStatus === 'completed' || assign.userStatus === 'graded' || assign.userStatus === 'late');
      if (isDone) {
        detailAssignStatusBox.style.background = 'rgba(74, 222, 128, 0.15)';
        detailAssignStatusBox.style.color = '#16a34a';
        detailAssignStatusBox.innerHTML = '🟢 Bạn đã hoàn thành bài tập này và nhận thưởng XP!';
        detailAssignActionContainer.innerHTML = '';
      } else {
        detailAssignStatusBox.style.background = assign.isPastDue ? 'rgba(248, 113, 113, 0.15)' : 'rgba(251, 191, 36, 0.15)';
        detailAssignStatusBox.style.color = assign.isPastDue ? '#dc2626' : '#d97706';
        detailAssignStatusBox.innerHTML = assign.isPastDue
          ? '⏰ Bài tập đã quá hạn — bạn vẫn có thể làm bù, nhưng điểm số & XP sẽ bị trừ 50%.'
          : '⚪ Bài tập chưa hoàn thành.';

        if (assign.lesson_id) {
          detailAssignActionContainer.innerHTML = `
            <a href="lesson.html?id=${assign.lesson_id}&class_id=${activeClass.id}" class="btn btn-primary">
              ${assign.isPastDue ? 'Vào làm bù (-50% điểm) 🚀' : 'Vào bài học ngay 🚀'}
            </a>
          `;
        } else {
          const previewXp = assign.isPastDue ? Math.max(1, Math.round((assign.reward_xp || 30) * 0.5)) : (assign.reward_xp || 30);
          detailAssignActionContainer.innerHTML = `
            <button type="button" class="btn btn-primary btn-modal-confirm-complete" data-id="${assign.id}">
              ${assign.isPastDue ? `Xác nhận làm bù quá hạn (-50% · +${previewXp} XP)` : `Xác nhận hoàn thành (+${previewXp} XP)`}
            </button>
          `;
          detailAssignActionContainer.querySelector('.btn-modal-confirm-complete').addEventListener('click', async (e) => {
            const btn = e.target;
            try {
              btn.disabled = true;
              btn.textContent = 'Đang lưu...';
              const res = await window.Student.completeAssignment(assign.id);
              const xpEarned = (res && res.xp_awarded) ? res.xp_awarded : 0;
              detailAssignAlert.className = 'alert alert-success show';
              const lateNote = (res && res.is_late) ? ' (quá hạn — đã trừ 50% điểm)' : '';
              detailAssignAlert.textContent = xpEarned > 0
                ? `🎉 Đã hoàn thành bài tập${lateNote}! (+${xpEarned} XP)`
                : `🎉 Đã ghi nhận hoàn thành bài tập${lateNote}!`;
              await loadDashboardAssignments();
              await refreshDashboardStats(activeClass.id);
              if (xpEarned > 0 && window.XP && typeof window.XP.showXpToast === 'function') {
                window.XP.showXpToast(xpEarned, 'Hoàn thành bài tập');
              }
              setTimeout(() => {
                modalAssignmentDetail.classList.remove('active');
              }, 1200);
            } catch (err) {
              console.error('Lỗi hoàn thành bài tập:', err);
              detailAssignAlert.className = 'alert alert-danger show';
              detailAssignAlert.textContent = (window.XP && window.XP.formatDbError)
                ? window.XP.formatDbError(err, 'Lỗi khi hoàn thành bài tập')
                : (err.message || 'Lỗi khi hoàn thành bài tập');
              btn.disabled = false;
              btn.textContent = 'Thử lại';
            }
          });
        }
      }

      modalAssignmentDetail.classList.add('active');
    }

    // Biến quản lý nhiều bản ghi âm (Takes) & chế độ nộp bù ('replace' | 'append')
    let recordedTakes = [];
    let activeReplaceIndex = -1;
    let activeStream = null;
    let speakingSubmitMode = 'replace';
    let existingSubmittedTakesCount = 0;

    function getMaxTakesAllowed() {
      return speakingSubmitMode === 'append'
        ? Math.max(0, 15 - existingSubmittedTakesCount)
        : 10;
    }

    function updateSpeakingModeBanner() {
      if (!speakingRecordWrapper) return;
      let banner = speakingRecordWrapper.querySelector('#dash-speaking-mode-banner');
      if (speakingSubmitMode === 'append') {
        if (!banner) {
          banner = document.createElement('div');
          banner.id = 'dash-speaking-mode-banner';
          banner.className = 'spk-supplement-banner';
          speakingRecordWrapper.insertBefore(banner, speakingRecordWrapper.firstChild);
        }
        const rem = getMaxTakesAllowed();
        banner.style.display = 'flex';
        banner.innerHTML = `
          <div class="spk-supplement-banner-text">
            <strong>➕ Chế độ nộp thêm bản ghi bù:</strong> Các bản ghi cũ (${existingSubmittedTakesCount} bản) sẽ được <strong>GIỮ NGUYÊN</strong>. Bạn có thể ghi thêm tối đa <strong>${rem}</strong> bản mới.
          </div>
          <button type="button" class="btn btn-outline btn-sm btn-cancel-supplement-mode">Hủy nộp bù</button>
        `;
        const cancelBtn = banner.querySelector('.btn-cancel-supplement-mode');
        if (cancelBtn) {
          cancelBtn.addEventListener('click', () => {
            if (recordedTakes.length > 0 && !confirm('Hủy các bản ghi bù vừa thu (chưa gửi)?')) return;
            stopRecordingCleanup();
            speakingSubmitMode = 'replace';
            resetRecordingUi();
            if (speakingRecordWrapper) speakingRecordWrapper.style.display = 'none';
            if (btnSubmitSpeaking) btnSubmitSpeaking.style.display = 'none';
            if (speakingPrevSubmissionInfo) {
              speakingPrevSubmissionInfo.querySelectorAll('.btn-toggle-supplement, .btn-toggle-rerecord').forEach(b => { b.style.display = 'inline-flex'; });
            }
          });
        }
      } else if (banner) {
        banner.style.display = 'none';
      }
    }

    function formatDuration(sec) {
      const m = String(Math.floor(sec / 60)).padStart(2, '0');
      const s = String(sec % 60).padStart(2, '0');
      return `${m}:${s}`;
    }

    function renderTakesList() {
      const maxAllowed = getMaxTakesAllowed();
      const isAppend = speakingSubmitMode === 'append';
      if (takesCountBadge) {
        takesCountBadge.textContent = isAppend
          ? `+${recordedTakes.length} bù (${existingSubmittedTakesCount + recordedTakes.length}/15)`
          : `${recordedTakes.length}/${maxAllowed}`;
      }

      if (recordedTakes.length === 0) {
        if (takesEmptyHint) takesEmptyHint.style.display = 'block';
        if (speakingTakesList) {
          speakingTakesList.innerHTML = '';
          if (takesEmptyHint) speakingTakesList.appendChild(takesEmptyHint);
        }
        if (btnAddTake) btnAddTake.style.display = 'none';
        if (takesMaxNotice) takesMaxNotice.style.display = 'none';
        if (btnSubmitSpeaking) {
          btnSubmitSpeaking.disabled = true;
          btnSubmitSpeaking.textContent = isAppend ? '➕ Gửi bản ghi bù' : '📤 Nộp bài ghi âm';
        }
        if (recorderStatusText && activeReplaceIndex === -1) {
          recorderStatusText.textContent = isAppend
            ? `Nhấn nút bên dưới để thu thêm Bản ghi bù ${existingSubmittedTakesCount + 1}`
            : 'Nhấn nút bên dưới để bắt đầu ghi Bản ghi 1';
        }
        return;
      }

      if (takesEmptyHint) takesEmptyHint.style.display = 'none';

      if (speakingTakesList) {
        speakingTakesList.innerHTML = recordedTakes.map((take, idx) => `
          <div class="take-item" style="display: flex; align-items: center; justify-content: space-between; gap: 8px; background: var(--bg-subtle); padding: 8px 12px; border-radius: var(--radius-sm); border: 1px solid var(--border-color); flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 8px; min-width: 110px;">
              <span style="font-weight: 700; font-size: 13px; color: var(--text-main);">🎙️ Bản ghi ${idx + 1}</span>
              <span style="font-size: 11px; background: rgba(59, 130, 246, 0.15); color: var(--primary); padding: 2px 6px; border-radius: 4px; font-weight: 600;">
                ${formatDuration(take.durationSeconds || 0)}
              </span>
            </div>

            <audio controls src="${take.objectUrl}" style="height: 32px; flex: 1; min-width: 180px; max-width: 280px;"></audio>

            <div style="display: flex; gap: 6px; align-items: center;">
              <button type="button" class="btn btn-outline btn-sm btn-replace-take" data-index="${idx}" style="font-size: 11px; padding: 3px 8px;" title="Ghi âm lại để thay thế bản ghi này">
                🔄 Ghi lại
              </button>
              <button type="button" class="btn btn-outline btn-sm btn-delete-take" data-index="${idx}" style="color: var(--danger); border-color: var(--danger-border); font-size: 11px; padding: 3px 8px;" title="Xóa bản ghi này">
                🗑️ Xóa
              </button>
            </div>
          </div>
        `).join('');

        // Khắc phục lỗi Chromium hiển thị 0:00 cho audio WebM dạng live Blob
        speakingTakesList.querySelectorAll('audio').forEach(audioEl => {
          audioEl.addEventListener('loadedmetadata', function () {
            if (audioEl.duration === Infinity || isNaN(audioEl.duration) || audioEl.duration === 0) {
              const prevTime = audioEl.currentTime;
              audioEl.currentTime = 1e101;
              audioEl.ontimeupdate = function () {
                this.ontimeupdate = null;
                this.currentTime = prevTime;
              };
            }
          });
        });

        // Gắn sự kiện Ghi lại từng bản
        speakingTakesList.querySelectorAll('.btn-replace-take').forEach(btn => {
          btn.addEventListener('click', () => {
            const idx = parseInt(btn.dataset.index, 10);
            if (isNaN(idx) || idx < 0 || idx >= recordedTakes.length) return;
            activeReplaceIndex = idx;
            if (recorderStatusText) {
              recorderStatusText.innerHTML = `<span style="color: var(--danger); font-weight: 700;">🔴 Đang chuẩn bị thu âm thay thế cho: Bản ghi ${idx + 1}</span>`;
            }
            if (btnCancelRecord) btnCancelRecord.style.display = 'inline-flex';
            if (btnStartRecord) btnStartRecord.style.display = 'inline-flex';
            if (btnStopRecord) btnStopRecord.style.display = 'none';
            if (btnAddTake) btnAddTake.style.display = 'none';
            if (recorderTimer) {
              recorderTimer.innerHTML = '00:00 <span style="font-size: 13px; color: var(--text-muted); font-weight: normal;">/ 01:00</span>';
            }
          });
        });

        // Gắn sự kiện Xóa từng bản (tự động đánh số lại các bản còn lại)
        speakingTakesList.querySelectorAll('.btn-delete-take').forEach(btn => {
          btn.addEventListener('click', () => {
            const idx = parseInt(btn.dataset.index, 10);
            if (isNaN(idx) || idx < 0 || idx >= recordedTakes.length) return;
            if (confirm(`Bạn có chắc muốn xóa Bản ghi ${idx + 1}?`)) {
              if (recordedTakes[idx] && recordedTakes[idx].objectUrl) {
                URL.revokeObjectURL(recordedTakes[idx].objectUrl);
              }
              recordedTakes.splice(idx, 1);
              recordedTakes.forEach((t, i) => { t.position = i + 1; });
              if (activeReplaceIndex === idx) {
                activeReplaceIndex = -1;
                if (btnCancelRecord) btnCancelRecord.style.display = 'none';
              } else if (activeReplaceIndex > idx) {
                activeReplaceIndex--;
              }
              renderTakesList();
            }
          });
        });
      }

      const total = recordedTakes.length;
      if (btnSubmitSpeaking) {
        btnSubmitSpeaking.disabled = false;
        btnSubmitSpeaking.textContent = isAppend
          ? `➕ Gửi ${total} bản ghi bù`
          : `📤 Nộp ${total} bản ghi`;
      }

      if (total >= maxAllowed) {
        if (btnAddTake) btnAddTake.style.display = 'none';
        if (takesMaxNotice) takesMaxNotice.style.display = 'block';
        if (btnStartRecord && activeReplaceIndex === -1) btnStartRecord.style.display = 'none';
        if (recorderStatusText && activeReplaceIndex === -1) {
          recorderStatusText.textContent = isAppend
            ? 'Đã đạt tối đa 15 bản ghi cho bài nộp này. Hãy bấm gửi bản ghi bù.'
            : 'Đã đạt tối đa 10 bản ghi. Bạn có thể nghe lại, thu lại từng bản hoặc nộp bài.';
        }
      } else {
        if (takesMaxNotice) takesMaxNotice.style.display = 'none';
        if (activeReplaceIndex === -1) {
          if (btnAddTake) btnAddTake.style.display = 'inline-flex';
          if (btnStartRecord) btnStartRecord.style.display = 'inline-flex';
          if (recorderStatusText) {
            const nextNum = isAppend ? (existingSubmittedTakesCount + total + 1) : (total + 1);
            recorderStatusText.textContent = `Bấm "+ Thêm bản ghi" hoặc "Bắt đầu ghi âm" để ghi Bản ghi ${nextNum}`;
          }
        }
      }
    }

    function resetRecordingUi() {
      recordedTakes.forEach(t => {
        if (t.objectUrl) URL.revokeObjectURL(t.objectUrl);
      });
      recordedTakes = [];
      activeReplaceIndex = -1;
      audioChunks = [];
      recordSeconds = 0;

      if (activeStream) {
        activeStream.getTracks().forEach(t => t.stop());
        activeStream = null;
      }

      if (recorderTimer) recorderTimer.innerHTML = '00:00 <span style="font-size: 13px; color: var(--text-muted); font-weight: normal;">/ 01:00</span>';
      if (recorderStatusText) recorderStatusText.textContent = 'Nhấn nút bên dưới để bắt đầu ghi Bản ghi 1';
      if (btnStartRecord) btnStartRecord.style.display = 'inline-flex';
      if (btnStopRecord) btnStopRecord.style.display = 'none';
      if (btnCancelRecord) btnCancelRecord.style.display = 'none';
      if (btnReRecord) btnReRecord.style.display = 'none';
      if (previewAudioContainer) previewAudioContainer.style.display = 'none';
      renderTakesList();
    }

    function stopRecordingCleanup() {
      if (recordTimerInterval) {
        clearInterval(recordTimerInterval);
        recordTimerInterval = null;
      }
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
      }
      if (activeStream) {
        activeStream.getTracks().forEach(t => t.stop());
        activeStream = null;
      }
      if (previewAudioPlayer) previewAudioPlayer.pause();
    }

    // Cảnh báo người dùng khi thoát hoặc tải lại trang nếu còn bản ghi chưa nộp
    window.addEventListener('beforeunload', (e) => {
      if (recordedTakes && recordedTakes.length > 0) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    // Sự kiện đóng modal có kiểm tra bản ghi chưa nộp
    document.querySelectorAll('[data-close="modal-speaking-assignment"]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        if (recordedTakes && recordedTakes.length > 0) {
          if (!confirm('Bạn có các bản ghi âm chưa nộp. Nếu đóng cửa sổ này, các bản ghi sẽ bị hủy. Bạn có chắc chắn muốn đóng?')) {
            e.stopPropagation();
            return;
          }
        }
        stopRecordingCleanup();
        resetRecordingUi();
        if (window.RecordingPlayer) window.RecordingPlayer.stopScope('student-speaking');
        modalSpeaking.classList.remove('active');
        if (window.StudyTimer) void window.StudyTimer.popActivity({ expectedActivity: 'assignment_speaking', flush: true });
      });
    });

    if (btnCancelRecord) {
      btnCancelRecord.addEventListener('click', () => {
        activeReplaceIndex = -1;
        btnCancelRecord.style.display = 'none';
        if (recorderTimer) recorderTimer.innerHTML = '00:00 <span style="font-size: 13px; color: var(--text-muted); font-weight: normal;">/ 01:00</span>';
        renderTakesList();
      });
    }

    if (btnAddTake) {
      btnAddTake.addEventListener('click', () => {
        if (recordedTakes.length >= getMaxTakesAllowed()) return;
        activeReplaceIndex = -1;
        if (btnCancelRecord) btnCancelRecord.style.display = 'none';
        if (btnStartRecord) {
          btnStartRecord.style.display = 'inline-flex';
          btnStartRecord.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          btnStartRecord.click();
        }
      });
    }

    async function openSpeakingModal(assign, focusOpts = {}) {
      currentSpeakingAssign = assign;
      speakingSubmitMode = 'replace';
      existingSubmittedTakesCount = 0;
      updateSpeakingModeBanner();
      speakingModalTitle.textContent = `🎙️ ${assign.title}`;
      speakingModalDesc.textContent = assign.description || 'Đọc to rõ ràng câu/đoạn tiếng Trung bên dưới và nộp bản ghi âm để cô giáo chấm điểm.';
      speakingModalAlert.className = 'alert';
      speakingModalAlert.textContent = '';
      if (micPermissionGuide) micPermissionGuide.style.display = 'none';

      // Thiết lập thông tin hạn chót & XP
      if (speakingModalDue) {
        speakingModalDue.textContent = window.DateTimeVN
          ? window.DateTimeVN.formatDateTime(assign.due_date, { fallback: 'Không giới hạn' })
          : (assign.due_date ? new Date(assign.due_date).toLocaleString('vi-VN') : 'Không giới hạn');
      }
      if (speakingModalXp) {
        speakingModalXp.textContent = `+${assign.reward_xp || 30} XP`;
      }
      if (speakingModalLessonBox && speakingModalLesson) {
        if (assign.lesson) {
          speakingModalLessonBox.style.display = 'inline';
          speakingModalLesson.textContent = `Bài ${assign.lesson.order_index}: ${assign.lesson.title_zh}`;
        } else {
          speakingModalLessonBox.style.display = 'none';
        }
      }

      // Thiết lập đề bài chữ Hán & Pinyin
      speakingPromptHanzi.textContent = assign.speaking_prompt || assign.title;
      speakingPromptPinyin.textContent = assign.speaking_pinyin || '';

      if (window.RecordingPlayer) window.RecordingPlayer.stopScope('student-speaking');

      // Audio đọc mẫu của giáo viên (nếu có)
      if (speakingSampleAudioBox) {
        if (assign.speaking_sample_audio_url && window.RecordingPlayer) {
          speakingSampleAudioBox.style.display = 'block';
          speakingSampleAudioBox.innerHTML = '<div class="rec-player-slot" id="dash-speaking-sample-slot"></div>';
          const sampleSlot = speakingSampleAudioBox.querySelector('#dash-speaking-sample-slot');
          window.RecordingPlayer.createRecordingPlayer(sampleSlot, {
            trackKey: `student_dash:sample:${assign.id}`,
            scope: 'student-speaking',
            rawPath: assign.speaking_sample_audio_url,
            title: '🔊 Audio đọc mẫu của cô giáo',
            resolveUrl: async (url) => url
          });
        } else if (assign.speaking_sample_audio_url) {
          speakingSampleAudioBox.style.display = 'block';
        } else {
          speakingSampleAudioBox.style.display = 'none';
        }
      }

      // Trạng thái bài nộp trước đó (nếu đã nộp hoặc đã chấm)
      const sub = assign.submission;
      const teacherVoiceAudios = (sub && typeof window.normalizeFeedbackAudiosList === 'function')
        ? window.normalizeFeedbackAudiosList(sub.feedback_audios, sub.teacher_audio_url, sub.teacher_audio_mime, sub.teacher_audio_duration)
        : [];
      if (sub && (sub.audio_url || sub.status === 'graded' || teacherVoiceAudios.length > 0 || sub.teacher_comment)) {
        speakingPrevSubmissionInfo.style.display = 'block';
        const isGraded = (sub.status === 'graded');
        const hasVoiceFeedback = teacherVoiceAudios.length > 0;
        const cleanComment = (sub.teacher_comment && typeof sub.teacher_comment === 'string') ? sub.teacher_comment.trim() : '';
        const hasTextFeedback = Boolean(cleanComment);
        const showFeedbackBox = isGraded || hasVoiceFeedback || hasTextFeedback;
        const escDash = (window.CustomAssignmentShared && window.CustomAssignmentShared.escapeHtml)
          ? window.CustomAssignmentShared.escapeHtml
          : (s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'));
        const scoreVal = (sub.score !== null && sub.score !== undefined) ? sub.score : 0;
        const isLateRec = Boolean(sub.is_late || assign.userStatus === 'late');
        const latePenaltyPct = Number(sub.late_penalty_percent || (isLateRec ? 50 : 0));
        const hasRawRecScore = isGraded && isLateRec && sub.raw_score !== null && sub.raw_score !== undefined;
        const scoreBadge = isGraded
          ? `<span class="badge-status badge-ongoing">🟢 Đã chấm: ${scoreVal}/100</span>${isLateRec ? ` <span class="late-penalty-pill">⏰ Muộn (-${latePenaltyPct}%)</span>` : ''}`
          : `<span class="badge-status badge-paused">🟡 Đã nộp (Chờ cô giáo chấm)</span>${isLateRec ? ` <span class="late-penalty-pill">⏰ Muộn (-${latePenaltyPct}%)</span>` : ''}`;

        const voiceListHtml = hasVoiceFeedback ? `
          <div class="mvf-student-list">
            ${teacherVoiceAudios.map((va, vIdx) => {
              const vaLabel = (va.label && String(va.label).trim())
                ? String(va.label).trim()
                : (teacherVoiceAudios.length > 1 ? `Lời nhận xét ${vIdx + 1}` : '');
              return `
                <div class="mvf-student-item">
                  ${vaLabel ? `<div class="mvf-student-label">🎙️ ${escDash(vaLabel)}</div>` : ''}
                  <div class="rec-player-slot" data-dash-voice-idx="${vIdx}"></div>
                </div>
              `;
            }).join('')}
          </div>
        ` : '';

        speakingPrevSubmissionInfo.innerHTML = `
          <div style="font-weight: 700; color: var(--text-main); margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px;">
            <span>📌 Bài nộp ghi âm của bạn:</span>
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              <span id="dash-speaking-score-diff-slot"></span>
              ${scoreBadge}
            </div>
          </div>
          ${hasRawRecScore ? `<div class="late-score-breakdown" style="margin-bottom: 6px;">⏰ Điểm gốc cô chấm: <strong>${sub.raw_score}/100</strong> → Trừ ${latePenaltyPct}% nộp muộn → <strong>${scoreVal}/100</strong></div>` : ''}
          ${isGraded ? `<div style="font-size: 13px; color: #16a34a; font-weight: 700; margin-bottom: 6px;">⚡ Điểm thưởng đạt được: +${Math.round((scoreVal / 100) * (assign.reward_xp || 30))} XP</div>` : ''}
          <div id="dash-speaking-corr-filter-slot"></div>

          <!-- Khối Lời nhận xét của cô giáo: luôn hiện khi đã chấm hoặc có ít nhất nhận xét chữ / giọng nói -->
          ${showFeedbackBox ? `
            <div id="dash-speaking-overall-box" data-corr-part="overall" data-has-correction="0" style="margin: 10px 0; background: rgba(59, 130, 246, 0.08); border: 1.5px solid rgba(59, 130, 246, 0.35); border-radius: var(--radius-sm); padding: 12px 14px; display: flex; flex-direction: column; gap: 8px;">
              <div style="font-weight: 800; color: var(--text-main); font-size: 13.5px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                <span>🎙️ Lời nhận xét của cô giáo${teacherVoiceAudios.length > 1 ? ` (${teacherVoiceAudios.length} bản ghi âm)` : ''}</span>
                <span id="dash-speaking-overall-corr-badge"></span>
              </div>
              ${voiceListHtml}
              ${hasTextFeedback ? `
                <div class="tn-prewrap" style="color: var(--text-main); font-weight: 600; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; border: 1px dashed var(--border-color); line-height: 1.55;">💬 ${escDash(cleanComment)}</div>
              ` : ''}
              ${(!hasVoiceFeedback && !hasTextFeedback) ? `
                <div style="font-size: 12.5px; color: var(--text-muted); font-style: italic;">Cô giáo chưa để lại nhận xét.</div>
              ` : ''}
            </div>
          ` : ''}

          <!-- Danh sách các bản ghi âm con đã nộp -->
          <div style="margin-top: 12px;">
            <div style="font-weight: 700; font-size: 13px; color: var(--text-main); margin-bottom: 6px;">
              🎧 Các bản ghi âm bạn đã nộp:
            </div>
            <div id="prev-submitted-takes-list" style="display: flex; flex-direction: column; gap: 6px;">
              <div style="font-size: 12px; color: var(--text-muted); font-style: italic;">Đang tải danh sách bản ghi...</div>
            </div>
          </div>

          <div style="margin-top: 14px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
            <button type="button" class="btn btn-primary btn-sm btn-toggle-supplement" style="min-height: 44px;">➕ Nộp thêm bản ghi bù</button>
            ${!isGraded ? `<button type="button" class="btn btn-outline btn-sm btn-toggle-rerecord" style="border-color: var(--warning); color: var(--warning); min-height: 44px;">🔄 Ghi âm nộp lại từ đầu</button>` : ''}
          </div>
          ${isGraded ? `<div style="font-size: 12px; color: var(--text-muted); margin-top: 6px;">💡 Nếu phát hiện nộp thiếu câu/đoạn, bấm <strong>"Nộp thêm bản ghi bù"</strong> — các bản cũ vẫn được giữ nguyên và bài sẽ được chuyển để cô giáo nghe bổ sung.</div>` : ''}
        `;

        // Tải danh sách takes & nhật ký phần cô sửa từ database
        const resolveStudentStrict = (rawPath) => (
          window.Student && typeof window.Student.getRecordingPlayUrlStrict === 'function'
            ? window.Student.getRecordingPlayUrlStrict(rawPath)
            : window.Student.getRecordingPlayUrl(rawPath)
        );

        (async () => {
          const takesContainer = speakingPrevSubmissionInfo.querySelector('#prev-submitted-takes-list');
          if (!takesContainer) return;
          try {
            const targetSubId = sub.recording_id || sub.id;
            const [rawTakes, corrData] = await Promise.all([
              window.Student.getSubmissionRecordings(targetSubId),
              (isGraded && window.Student && typeof window.Student.getRecordingSubmissionCorrections === 'function')
                ? window.Student.getRecordingSubmissionCorrections(targetSubId)
                : Promise.resolve({ corrections_count: 0, overall: null, takes: {} })
            ]);
            let takes = rawTakes;
            if ((!takes || takes.length === 0) && sub.audio_url) {
              takes = [{ id: 'default', position: 1, storage_path: sub.audio_url, duration_seconds: 0 }];
            }
            existingSubmittedTakesCount = Array.isArray(takes) ? takes.length : 0;
            const supBtnLoaded = speakingPrevSubmissionInfo.querySelector('.btn-toggle-supplement');
            if (supBtnLoaded && existingSubmittedTakesCount >= 15) {
              supBtnLoaded.disabled = true;
              supBtnLoaded.textContent = 'Đã đạt tối đa 15 bản ghi';
            }

            // Đánh dấu phần nhận xét chung / điểm tổng nếu cô có sửa
            const overallCorr = (corrData && corrData.overall && corrData.overall.has_correction) ? corrData.overall : null;
            const overallBox = speakingPrevSubmissionInfo.querySelector('#dash-speaking-overall-box');
            const overallBadgeSlot = speakingPrevSubmissionInfo.querySelector('#dash-speaking-overall-corr-badge');
            const scoreDiffSlot = speakingPrevSubmissionInfo.querySelector('#dash-speaking-score-diff-slot');
            if (overallCorr) {
              if (overallBox) {
                overallBox.classList.add('corr-item-highlight');
                overallBox.setAttribute('data-has-correction', '1');
              }
              if (overallBadgeSlot) {
                overallBadgeSlot.innerHTML = `<span class="corr-badge-pill">✏️ Cô đã sửa</span>${overallCorr.voice_changed ? ' <span class="corr-badge-voice">🎙️ Có giọng nói mới</span>' : ''}`;
              }
              if (scoreDiffSlot && overallCorr.score_changed && overallCorr.old_score !== null && overallCorr.new_score !== null) {
                scoreDiffSlot.innerHTML = `<span class="corr-score-diff">${overallCorr.old_score} → ${overallCorr.new_score}/100</span>`;
              }
            }

            if (!takes || takes.length === 0) {
              takesContainer.innerHTML = '<div style="font-size: 12px; color: var(--text-muted);">Chưa có tệp bản ghi.</div>';
            } else {
              const takesCorrMap = (corrData && corrData.takes) ? corrData.takes : {};
              takesContainer.innerHTML = takes.map((t, idx) => {
                const tCorr = (t.id && takesCorrMap[t.id]) ? takesCorrMap[t.id] : null;
                const hasTakeCorr = Boolean(tCorr && tCorr.has_correction);
                const takeNote = String((t.teacher_note || (tCorr && tCorr.note) || '')).trim();
                return `
                  <div class="corr-speaking-take-card${hasTakeCorr ? ' corr-item-highlight' : ''}" data-corr-part="${escDash(t.id || '')}" data-has-correction="${hasTakeCorr ? '1' : '0'}" style="display: flex; flex-direction: column; gap: 6px; background: var(--bg-subtle); padding: 8px 10px; border-radius: var(--radius-sm); border: 1px solid var(--border-color);">
                    <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                      <strong style="font-size: 13px;">🎙️ Bản ghi ${t.position || idx + 1}</strong>
                      ${t.is_supplement ? '<span class="spk-supplement-pill">➕ Nộp bù</span>' : ''}
                      ${t.duration_seconds > 0 ? `<span style="font-size: 11px; color: var(--text-muted);">(${formatDuration(t.duration_seconds)})</span>` : ''}
                      ${hasTakeCorr ? '<span class="corr-badge-pill">✏️ Cô đã sửa</span>' : ''}
                    </div>
                    <div class="rec-player-slot" data-rp-key="student_dash:take:${assign.id}:${t.id || idx}" data-url="${t.storage_path}" data-mime="${t.mime_type || ''}" data-dur="${t.duration_seconds || 0}"></div>
                    ${takeNote ? `<div class="corr-teacher-note-box"><span class="corr-teacher-note-label">✏️ Cô ghi:</span> <span class="corr-teacher-note-text">${escDash(takeNote)}</span></div>` : ''}
                  </div>
                `;
              }).join('');

              takesContainer.querySelectorAll('.rec-player-slot[data-rp-key]').forEach(slot => {
                if (!window.RecordingPlayer) return;
                window.RecordingPlayer.createRecordingPlayer(slot, {
                  trackKey: slot.dataset.rpKey,
                  scope: 'student-speaking',
                  rawPath: slot.dataset.url,
                  mimeType: slot.dataset.mime || '',
                  initialDuration: parseFloat(slot.dataset.dur || '0') || 0,
                  resolveUrl: resolveStudentStrict
                });
              });
            }

            // Bộ lọc "Chỉ xem phần cô sửa" nếu bài ghi âm có phần được sửa
            const corrCount = Number((corrData && corrData.corrections_count) || 0);
            const filterSlot = speakingPrevSubmissionInfo.querySelector('#dash-speaking-corr-filter-slot');
            if (filterSlot && corrCount > 0) {
              filterSlot.innerHTML = `
                <div class="corr-filter-bar" role="group" aria-label="Lọc phần cô đã sửa">
                  <button type="button" class="corr-filter-btn is-active" data-rec-corr-filter="all" aria-pressed="true">Xem tất cả</button>
                  <button type="button" class="corr-filter-btn" data-rec-corr-filter="corrected" aria-pressed="false">✏️ Chỉ xem phần cô sửa (${corrCount})</button>
                </div>
              `;
              const fBtns = filterSlot.querySelectorAll('[data-rec-corr-filter]');
              fBtns.forEach(btn => {
                btn.addEventListener('click', () => {
                  const mode = btn.getAttribute('data-rec-corr-filter');
                  fBtns.forEach(b => {
                    const active = b === btn;
                    b.classList.toggle('is-active', active);
                    b.setAttribute('aria-pressed', active ? 'true' : 'false');
                  });
                  speakingPrevSubmissionInfo.querySelectorAll('[data-corr-part]').forEach(partEl => {
                    const isC = partEl.getAttribute('data-has-correction') === '1';
                    partEl.style.display = (mode === 'corrected' && !isC) ? 'none' : '';
                  });
                });
              });
            }

            // Tự cuộn tới đúng phần cô vừa sửa nếu mở từ popup thông báo
            const fPart = focusOpts && focusOpts.focusPartId ? String(focusOpts.focusPartId) : '';
            const fType = focusOpts && focusOpts.focusPartType ? String(focusOpts.focusPartType) : '';
            if (fPart || fType === 'overall') {
              const targetKey = (fType === 'overall') ? 'overall' : fPart;
              const targetEl = speakingPrevSubmissionInfo.querySelector(`[data-corr-part="${CSS && CSS.escape ? CSS.escape(targetKey) : targetKey}"]`)
                || speakingPrevSubmissionInfo.querySelector('.corr-item-highlight');
              if (targetEl) {
                setTimeout(() => {
                  try {
                    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    targetEl.classList.add('corr-focus-pulse');
                    setTimeout(() => targetEl.classList.remove('corr-focus-pulse'), 2800);
                  } catch (_) {}
                }, 140);
              }
            }
          } catch (e) {
            takesContainer.innerHTML = `<div style="font-size: 12px; color: var(--danger);">Không thể nạp danh sách bản ghi: ${escDash(e && e.message ? e.message : String(e || 'Lỗi'))}</div>`;
          }
        })();

        // Gắn trình phát cho tất cả các lời nhận xét giọng nói của cô giáo (theo thứ tự)
        if (hasVoiceFeedback && window.RecordingPlayer) {
          speakingPrevSubmissionInfo.querySelectorAll('.rec-player-slot[data-dash-voice-idx]').forEach(slot => {
            const vIdx = parseInt(slot.getAttribute('data-dash-voice-idx'), 10);
            const va = teacherVoiceAudios[vIdx];
            if (!va || !va.storage_path) return;
            window.RecordingPlayer.createRecordingPlayer(slot, {
              trackKey: `student_dash:voice:${sub.recording_id || sub.id}:${vIdx}`,
              scope: 'student-speaking',
              rawPath: va.storage_path,
              mimeType: va.mime_type || '',
              initialDuration: Number(va.duration_seconds || 0),
              title: (va.label && String(va.label).trim()) ? String(va.label).trim() : `Lời nhận xét ${vIdx + 1}`,
              resolveUrl: resolveStudentStrict
            });
          });
        }

        const btnToggleSup = speakingPrevSubmissionInfo.querySelector('.btn-toggle-supplement');
        const btnToggleRe = speakingPrevSubmissionInfo.querySelector('.btn-toggle-rerecord');
        if (btnToggleSup) {
          btnToggleSup.addEventListener('click', () => {
            if (existingSubmittedTakesCount >= 15) {
              speakingModalAlert.className = 'alert alert-warning show';
              speakingModalAlert.textContent = 'Bài nộp này đã đạt tối đa 15 bản ghi âm.';
              return;
            }
            speakingSubmitMode = 'append';
            if (speakingRecordWrapper) speakingRecordWrapper.style.display = 'block';
            if (btnSubmitSpeaking) btnSubmitSpeaking.style.display = 'inline-flex';
            updateSpeakingModeBanner();
            resetRecordingUi();
            btnToggleSup.style.display = 'none';
            if (btnToggleRe) btnToggleRe.style.display = 'none';
            if (speakingRecordWrapper) speakingRecordWrapper.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          });
        }
        if (btnToggleRe) {
          btnToggleRe.addEventListener('click', () => {
            speakingSubmitMode = 'replace';
            if (speakingRecordWrapper) speakingRecordWrapper.style.display = 'block';
            if (btnSubmitSpeaking) btnSubmitSpeaking.style.display = 'inline-flex';
            updateSpeakingModeBanner();
            resetRecordingUi();
            btnToggleRe.style.display = 'none';
            if (btnToggleSup) btnToggleSup.style.display = 'none';
          });
        }

        // Nếu đã nộp và chưa yêu cầu ghi lại / nộp bù -> Ẩn khung ghi âm đi để tránh nộp trùng
        if (speakingRecordWrapper) {
          speakingRecordWrapper.style.display = 'none';
        }
        if (btnSubmitSpeaking) {
          btnSubmitSpeaking.style.display = 'none';
        }

      } else {
        speakingPrevSubmissionInfo.style.display = 'none';
        if (assign.isPastDue) {
          speakingModalAlert.className = 'alert alert-warning show';
          speakingModalAlert.textContent = '⏰ Bài tập đã quá hạn — bạn vẫn có thể ghi âm nộp bù, nhưng điểm cô chấm sẽ bị trừ 50%.';
        }
        if (speakingRecordWrapper) speakingRecordWrapper.style.display = 'block';
        if (btnSubmitSpeaking) btnSubmitSpeaking.style.display = 'inline-flex';
        updateSpeakingModeBanner();
        resetRecordingUi();
      }

      modalSpeaking.classList.add('active');
      if (window.StudyTimer) window.StudyTimer.pushActivity('assignment_speaking');
    }

    if (btnStartRecord) {
      btnStartRecord.addEventListener('click', async () => {
        if (window.StudyTimer) window.StudyTimer.markActive();
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
          speakingModalAlert.className = 'alert alert-danger show';
          speakingModalAlert.textContent = 'Trình duyệt của bạn không hỗ trợ ghi âm trực tiếp qua Micro. Vui lòng sử dụng Google Chrome, Microsoft Edge hoặc Safari phiên bản mới nhất.';
          return;
        }

        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          activeStream = stream;
          if (micPermissionGuide) micPermissionGuide.style.display = 'none';
          speakingModalAlert.className = 'alert';
          speakingModalAlert.textContent = '';

          // Chọn định dạng nén tương thích cao nhất (ưu tiên audio/mp4 cho iOS Safari)
          const preferredMimes = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
          let mimeType = '';
          if (typeof MediaRecorder.isTypeSupported === 'function') {
            mimeType = preferredMimes.find(m => MediaRecorder.isTypeSupported(m)) || '';
          }

          let activeWakeLock = null;
          try {
            if (navigator.wakeLock && typeof navigator.wakeLock.request === 'function') {
              activeWakeLock = await navigator.wakeLock.request('screen');
            }
          } catch (_) {}
          document.body.dataset.recordingActive = 'true';

          mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
          audioChunks = [];

          mediaRecorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) audioChunks.push(e.data);
          };

          mediaRecorder.onstop = () => {
            delete document.body.dataset.recordingActive;
            if (activeWakeLock) {
              try { void activeWakeLock.release(); } catch (_) {}
              activeWakeLock = null;
            }
            if (activeStream) {
              activeStream.getTracks().forEach(t => t.stop());
              activeStream = null;
            }

            const mime = mediaRecorder.mimeType || mimeType || 'audio/webm';
            const blob = new Blob(audioChunks, { type: mime });

            // Kiểm tra dung lượng tối đa 5MB
            if (blob.size > 5 * 1024 * 1024) {
              alert(`Dung lượng bản ghi ${(blob.size / (1024 * 1024)).toFixed(1)}MB vượt quá giới hạn cho phép 5MB. Vui lòng ghi âm ngắn hơn.`);
              if (btnStartRecord) btnStartRecord.style.display = 'inline-flex';
              if (btnStopRecord) btnStopRecord.style.display = 'none';
              if (btnCancelRecord) btnCancelRecord.style.display = 'none';
              return;
            }

            const duration = Math.max(recordSeconds, 1);
            const objectUrl = URL.createObjectURL(blob);

            if (activeReplaceIndex >= 0 && activeReplaceIndex < recordedTakes.length) {
              // Ghi đè thay thế bản ghi được chọn
              if (recordedTakes[activeReplaceIndex].objectUrl) {
                URL.revokeObjectURL(recordedTakes[activeReplaceIndex].objectUrl);
              }
              recordedTakes[activeReplaceIndex].blob = blob;
              recordedTakes[activeReplaceIndex].mimeType = mime;
              recordedTakes[activeReplaceIndex].durationSeconds = duration;
              recordedTakes[activeReplaceIndex].objectUrl = objectUrl;
              delete recordedTakes[activeReplaceIndex].uploadedPath;
              activeReplaceIndex = -1;
            } else {
              // Thêm bản ghi mới
              recordedTakes.push({
                id: 'take_' + Date.now(),
                position: recordedTakes.length + 1,
                blob,
                mimeType: mime,
                durationSeconds: duration,
                objectUrl
              });
            }

            if (btnStartRecord) btnStartRecord.style.display = 'inline-flex';
            if (btnStopRecord) btnStopRecord.style.display = 'none';
            if (btnCancelRecord) btnCancelRecord.style.display = 'none';
            if (recorderTimer) {
              recorderTimer.innerHTML = '00:00 <span style="font-size: 13px; color: var(--text-muted); font-weight: normal;">/ 01:00</span>';
            }

            renderTakesList();
          };

          mediaRecorder.start(250); // Thu theo từng chunk 250ms
          recordSeconds = 0;
          btnStartRecord.style.display = 'none';
          btnStopRecord.style.display = 'inline-flex';
          if (btnCancelRecord) btnCancelRecord.style.display = 'none';

          const targetLabel = activeReplaceIndex >= 0
            ? `Bản ghi ${activeReplaceIndex + 1} (Ghi lại)`
            : `Bản ghi ${recordedTakes.length + 1}`;
          recorderStatusText.innerHTML = `<span style="color: var(--danger); font-weight: 700;">🔴 Đang thu âm cho ${targetLabel}... Hãy đọc to rõ ràng</span>`;

          // Bộ đếm thời gian (Tối đa 60 giây mỗi bản)
          recordTimerInterval = setInterval(() => {
            recordSeconds++;
            const mm = String(Math.floor(recordSeconds / 60)).padStart(2, '0');
            const ss = String(recordSeconds % 60).padStart(2, '0');
            recorderTimer.innerHTML = `<span style="color: var(--danger); font-weight: 800;">${mm}:${ss}</span> <span style="font-size: 13px; color: var(--text-muted); font-weight: normal;">/ 01:00</span>`;

            if (recordSeconds >= 60) {
              clearInterval(recordTimerInterval);
              recordTimerInterval = null;
              if (mediaRecorder && mediaRecorder.state === 'recording') {
                mediaRecorder.stop();
              }
            }
          }, 1000);

        } catch (err) {
          console.error('Lỗi truy cập Microphone:', err);
          if (micPermissionGuide) micPermissionGuide.style.display = 'block';
          speakingModalAlert.className = 'alert alert-danger show';
          if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
            speakingModalAlert.textContent = '⚠️ Quyền Microphone bị từ chối! Vui lòng bấm vào biểu tượng 🔒 trên thanh địa chỉ của trình duyệt, chọn Cho phép (Allow) Microphone và thử lại.';
          } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
            speakingModalAlert.textContent = '⚠️ Không tìm thấy thiết bị Microphone trên máy tính/điện thoại của bạn!';
          } else {
            speakingModalAlert.textContent = 'Không thể truy cập Microphone: ' + (err.message || 'Micro đang bận hoặc bị từ chối.');
          }
        }
      });
    }

    if (btnStopRecord) {
      btnStopRecord.addEventListener('click', () => {
        if (recordTimerInterval) {
          clearInterval(recordTimerInterval);
          recordTimerInterval = null;
        }
        if (mediaRecorder && mediaRecorder.state === 'recording') {
          mediaRecorder.stop();
        }
      });
    }

    if (btnReRecord) {
      btnReRecord.addEventListener('click', () => {
        resetRecordingUi();
      });
    }

    if (btnSubmitSpeaking) {
      btnSubmitSpeaking.addEventListener('click', async () => {
        if (!recordedTakes || recordedTakes.length === 0 || !currentSpeakingAssign) {
          alert('Vui lòng thực hiện ít nhất 1 bản ghi âm trước khi nộp bài!');
          return;
        }

        try {
          btnSubmitSpeaking.disabled = true;
          speakingModalAlert.className = 'alert';
          speakingModalAlert.textContent = '';

          const studentId = authData.user.id;
          const totalTakes = recordedTakes.length;
          const uploadedTakes = [];

          // 1. Tải tuần tự từng file lên Supabase Storage với chỉ báo tiến độ (có cache đường dẫn khi thử nộp lại)
          for (let i = 0; i < totalTakes; i++) {
            const take = recordedTakes[i];
            btnSubmitSpeaking.textContent = `⏳ Đang tải ${i + 1}/${totalTakes} bản ghi...`;
            speakingModalAlert.className = 'alert alert-info show';
            speakingModalAlert.textContent = `Đang tải Bản ghi ${i + 1}/${totalTakes} lên máy chủ...`;

            try {
              if (!take.uploadedPath) {
                const uploadRes = await window.Student.uploadRecordingAudio(
                  take.blob,
                  studentId,
                  `take_${take.position || (i + 1)}`
                );
                take.uploadedPath = uploadRes.path;
                take.mimeType = uploadRes.mime_type || take.mimeType;
              }
              uploadedTakes.push({
                position: take.position || (i + 1),
                storage_path: take.uploadedPath,
                mime_type: take.mimeType || 'audio/webm',
                duration_seconds: take.durationSeconds || 0
              });
            } catch (upErr) {
              console.error(`Lỗi tải Bản ghi ${take.position || (i + 1)}:`, upErr);
              throw new Error(`Tải Bản ghi ${take.position || (i + 1)} thất bại: ${upErr.message || upErr}. Các bản ghi của bạn vẫn được giữ nguyên, hãy bấm "Thử nộp lại".`);
            }
          }

          // 2. Gửi danh sách tất cả các bản ghi vào database (nộp mới/thay thế hoặc nộp bù append)
          const isAppendSubmit = (speakingSubmitMode === 'append');
          btnSubmitSpeaking.textContent = isAppendSubmit ? '⏳ Đang gửi bản ghi bù...' : '⏳ Đang lưu bài nộp và nhận XP...';
          speakingModalAlert.textContent = isAppendSubmit
            ? 'Đang thêm bản ghi bù vào bài nộp của bạn...'
            : 'Đang hoàn tất nộp bài và cập nhật điểm thưởng...';

          const primaryPath = (uploadedTakes[0] && uploadedTakes[0].storage_path) ? uploadedTakes[0].storage_path : '';
          const res = await window.Student.submitSpeakingAssignment(
            currentSpeakingAssign.id,
            primaryPath,
            uploadedTakes,
            { mode: isAppendSubmit ? 'append' : 'replace' }
          );

          const xpBonusText = res.xp_awarded > 0 ? ` Bạn đã được thưởng +${res.xp_awarded} XP!` : '';
          speakingModalAlert.className = 'alert alert-success show';
          speakingModalAlert.textContent = '🎉 ' + (res.message || (isAppendSubmit ? 'Đã nộp thêm bản ghi bù thành công!' : 'Đã nộp bài ghi âm thành công!')) + xpBonusText;

          btnSubmitSpeaking.textContent = isAppendSubmit ? '✅ Đã gửi bản ghi bù' : '✅ Đã nộp thành công';
          speakingSubmitMode = 'replace';
          updateSpeakingModeBanner();

          // Dọn dẹp bộ nhớ tạm
          recordedTakes.forEach(t => {
            if (t.objectUrl) URL.revokeObjectURL(t.objectUrl);
          });
          recordedTakes = [];

          // Cập nhật lại danh sách bài tập trên dashboard
          await loadDashboardAssignments();

          // Cập nhật lại XP, streak, hạng lớp hiển thị trực tiếp trên dashboard
          if (window.StudyTimer) await window.StudyTimer.popActivity({ expectedActivity: 'assignment_speaking', flush: true });
          await refreshDashboardStats(activeClass.id);
          await loadDashboardStudyTime();
          if (res && res.xp_awarded > 0 && window.XP && typeof window.XP.showXpToast === 'function') {
            window.XP.showXpToast(res.xp_awarded, 'Nộp bài ghi âm');
          }

          if (window.FeedbackPopup) {
            window.FeedbackPopup.show('speaking', {
              onContinue: () => {
                modalSpeaking.classList.remove('active');
              }
            });
          } else {
            setTimeout(() => {
              modalSpeaking.classList.remove('active');
            }, 1800);
          }

        } catch (err) {
          speakingModalAlert.className = 'alert alert-danger show';
          speakingModalAlert.textContent = (window.XP && typeof window.XP.formatDbError === 'function')
            ? window.XP.formatDbError(err, 'Lỗi khi nộp bài ghi âm')
            : (err.message || 'Lỗi khi nộp bài ghi âm');
          btnSubmitSpeaking.disabled = false;
          btnSubmitSpeaking.textContent = `Thử nộp lại (${recordedTakes.length} bản ghi)`;
        }
      });
    }

    if (window.StudyTimer) {
      window.StudyTimer.onUpdate(() => {
        loadDashboardStudyTime();
      });
    }

    // Tải lịch ôn SRS hôm nay, thống kê thời gian học và danh sách bài tập lần đầu
    await Promise.all([
      loadDashboardSrsReview(activeClass.id),
      loadDashboardStudyTime(),
      loadDashboardAssignments()
    ]);

    // Kết nối thông báo chấm bài: đồng bộ badge "Mới" & mở thẳng kết quả khi bấm "Xem kết quả"
    async function openAssignmentFromNotification(item) {
      if (!item || !item.assignment_id) return;
      await loadDashboardAssignments();
      await refreshDashboardStats(activeClass.id);

      const assign = latestDashboardAssignments.find(x => String(x.id) === String(item.assignment_id));
      if (!assign) {
        if (item.type === 'custom_graded' && window.StudentCustomAssignment) {
          await window.StudentCustomAssignment.openAssignmentModal(item.assignment_id, {
            attemptId: item.attempt_id || null,
            focusPartId: item.focus_part_id || null,
            onSubmitted: async () => {
              await loadDashboardAssignments();
              await refreshDashboardStats(activeClass.id);
            }
          });
        }
        return;
      }

      const type = assign.effectiveType || getEffectiveAssignmentType(assign);
      if (type === 'custom' || item.type === 'custom_graded') {
        if (window.StudentCustomAssignment) {
          await window.StudentCustomAssignment.openAssignmentModal(assign.id, {
            attemptId: item.attempt_id || null,
            focusPartId: item.focus_part_id || null,
            onSubmitted: async () => {
              await loadDashboardAssignments();
              await refreshDashboardStats(activeClass.id);
            }
          });
        }
      } else if (type === 'speaking' || item.type === 'recording_graded') {
        await openSpeakingModal(assign, {
          focusPartId: item.focus_part_id || null,
          focusPartType: item.focus_part_type || null
        });
      } else if (type === 'listening') {
        openListeningModal(assign);
      } else if (type === 'vocabulary' && assign.lesson_id && activeClass && activeClass.id) {
        window.location.href = `lesson.html?id=${encodeURIComponent(assign.lesson_id)}&class_id=${encodeURIComponent(activeClass.id)}`;
      } else {
        openAssignmentDetailModal(assign);
      }
    }

    if (window.StudentNotifications) {
      let lastUnreadKey = Array.from(window.StudentNotifications.getUnreadAssignmentIds()).sort().join(',');
      const syncBadgesOnCards = (unreadSet, corrMap) => {
        const activeCorrMap = corrMap || (typeof window.StudentNotifications.getUnreadCorrectionsMap === 'function'
          ? window.StudentNotifications.getUnreadCorrectionsMap()
          : {});
        document.querySelectorAll('.badge-corr-count[data-corr-badge-for]').forEach(badge => {
          const aid = badge.getAttribute('data-corr-badge-for');
          const cnt = Number(activeCorrMap[aid] || 0);
          if (cnt > 0) {
            badge.textContent = `✏️ ${cnt} phần được sửa`;
            badge.style.display = 'inline-flex';
          } else {
            badge.textContent = '';
            badge.style.display = 'none';
          }
        });
        document.querySelectorAll('.badge-notif-new[data-notif-new-for]').forEach(badge => {
          const aid = badge.getAttribute('data-notif-new-for');
          const cnt = Number(activeCorrMap[aid] || 0);
          badge.style.display = (unreadSet && unreadSet.has(aid) && cnt === 0) ? 'inline-flex' : 'none';
        });
        const unreadLessons = (typeof window.StudentNotifications.getUnreadLessonIds === 'function')
          ? window.StudentNotifications.getUnreadLessonIds()
          : new Set();
        document.querySelectorAll('.badge-notif-new[data-notif-lesson-new-for]').forEach(badge => {
          const lid = badge.getAttribute('data-notif-lesson-new-for');
          badge.style.display = (unreadLessons && unreadLessons.has(lid)) ? 'inline-flex' : 'none';
        });
      };

      window.StudentNotifications.onUnreadChange((unreadSet, corrMap) => {
        syncBadgesOnCards(unreadSet, corrMap);
        const nextKey = unreadSet ? Array.from(unreadSet).sort().join(',') : '';
        if (nextKey !== lastUnreadKey) {
          lastUnreadKey = nextKey;
          if (unreadSet && unreadSet.size > 0) {
            void loadDashboardAssignments();
          }
        }
      });

      window.StudentNotifications.setOpenTargetHandler(openAssignmentFromNotification);
      syncBadgesOnCards(
        window.StudentNotifications.getUnreadAssignmentIds(),
        typeof window.StudentNotifications.getUnreadCorrectionsMap === 'function'
          ? window.StudentNotifications.getUnreadCorrectionsMap()
          : {}
      );
      void window.StudentNotifications.checkNow({ showPopup: true });
    }

    // Nếu được điều hướng từ trang khác bằng nút "Xem kết quả" / "Xem chi tiết" trong popup
    try {
      const qParams = new URLSearchParams(window.location.search);
      const urlAssignId = qParams.get('open_assign');
      if (urlAssignId) {
        const urlNotifType = qParams.get('open_notif_type') || '';
        const urlAttemptId = qParams.get('open_attempt') || null;
        const urlNotifId = qParams.get('notif_id') || null;
        const urlFocusPart = qParams.get('open_focus_part') || null;
        const urlFocusType = qParams.get('open_focus_type') || null;

        qParams.delete('open_assign');
        qParams.delete('open_notif_type');
        qParams.delete('open_attempt');
        qParams.delete('notif_id');
        qParams.delete('open_focus_part');
        qParams.delete('open_focus_type');
        const nextQuery = qParams.toString();
        const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash || ''}`;
        window.history.replaceState({}, document.title, nextUrl);

        if (window.StudentNotifications) {
          await window.StudentNotifications.markAssignmentRead(urlAssignId);
        }
        await openAssignmentFromNotification({
          id: urlNotifId,
          assignment_id: urlAssignId,
          type: urlNotifType,
          attempt_id: urlAttemptId,
          focus_part_id: urlFocusPart,
          focus_part_type: urlFocusType
        });
      }
    } catch (deepLinkErr) {
      console.warn('Không mở được bài từ liên kết thông báo:', deepLinkErr);
    }

    // 5. Lấy thứ hạng thật, XP và chuỗi ngày mới nhất của học sinh trong lớp + giáo trình đã học
    await Promise.all([
      refreshDashboardStats(activeClass.id),
      loadDashboardPastCurricula()
    ]);

    // Tự động đồng bộ lại khi học viên quay lại từ trang lesson.html / review.html (bfcache hoặc đổi tab)
    window.addEventListener('pageshow', (e) => {
      if (e.persisted && currentActiveClassId) {
        refreshDashboardStats(currentActiveClassId);
        loadDashboardSrsReview(currentActiveClassId);
      }
      if (Date.now() - lastStudyRefreshAt > 4000) {
        loadDashboardStudyTime();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - lastStudyRefreshAt > 5000) {
        loadDashboardStudyTime();
      }
    });

  } catch (err) {
    console.error('Lỗi tải dữ liệu Dashboard:', err);
  }

  // 6. Xử lý Modal Xem Lịch Sử Khóa Học Cũ
  const modalCourseHistory = document.getElementById('modal-course-history');
  const btnOpenHistoryModal = document.getElementById('btn-open-history-modal');
  const historyListContainer = document.getElementById('history-list-container');

  if (btnOpenHistoryModal) {
    btnOpenHistoryModal.addEventListener('click', async () => {
      modalCourseHistory.classList.add('active');
      historyListContainer.innerHTML = '<div style="text-align: center; padding: 20px; color: var(--text-muted);">Đang tải lịch sử khóa học...</div>';

      try {
        const historyList = await window.Student.getEnrollmentHistory();

        if (!historyList || historyList.length === 0) {
          historyListContainer.innerHTML = '<div style="text-align: center; padding: 20px; color: var(--text-muted);">Chưa có lịch sử khóa học cũ.</div>';
          return;
        }

        historyListContainer.innerHTML = historyList.map(h => {
          const isOngoing = (h.status === 'active');
          const badge = isOngoing
            ? '<span class="badge-status badge-ongoing">Đang theo học</span>'
            : '<span class="badge-status badge-completed">Đã hoàn thành</span>';

          const joinedFormatted = h.joined_at
            ? (window.DateTimeVN ? window.DateTimeVN.formatDate(h.joined_at) : new Date(h.joined_at).toLocaleDateString('vi-VN'))
            : '--';
          const completedFormatted = h.completed_at
            ? (window.DateTimeVN ? window.DateTimeVN.formatDate(h.completed_at) : new Date(h.completed_at).toLocaleDateString('vi-VN'))
            : 'Hiện tại';

          const matchedPast = !isOngoing
            ? cachedPastCurricula.find(p => String(p.old_class_id || '') === String(h.class_id || '') || (p.curriculum_title && p.curriculum_title === h.curriculum_title))
            : null;
          const reviewLinkHtml = matchedPast
            ? `<div style="margin-top: 8px;"><a href="curriculum.html?review_curriculum_id=${encodeURIComponent(matchedPast.curriculum_id)}" class="btn btn-outline btn-sm">📚 Xem lại giáo trình này</a></div>`
            : '';

          return `
            <div style="background: var(--bg-card); border: 1px solid var(--border-color); border-radius: var(--radius-sm); padding: 12px 14px;">
              <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
                <div style="font-weight: 700; color: var(--text-main); font-size: 15px;">
                  ${escapeDashHtml(h.class_name || '')} (${escapeDashHtml(h.class_level || '')})
                </div>
                ${badge}
              </div>
              <div style="font-size: 13px; color: var(--primary); font-weight: 600; margin-top: 2px;">
                📖 ${escapeDashHtml(h.curriculum_title || '')}
              </div>
              <div style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">
                Thời gian: ${escapeDashHtml(joinedFormatted)} - ${escapeDashHtml(completedFormatted)}
              </div>
              ${h.note ? `<div style="font-size: 12px; color: var(--text-muted); margin-top: 4px; font-style: italic;">Ghi chú: ${escapeDashHtml(h.note)}</div>` : ''}
              ${reviewLinkHtml}
            </div>
          `;
        }).join('');

      } catch (err) {
        historyListContainer.innerHTML = '<div style="color: red; text-align: center;">Lỗi tải lịch sử khóa học</div>';
      }
    });

    document.querySelectorAll('[data-close="modal-course-history"]').forEach(btn => {
      btn.addEventListener('click', () => modalCourseHistory.classList.remove('active'));
    });
  }
});
