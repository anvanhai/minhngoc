/**
 * MODULE MA TRẬN TIẾN ĐỘ BÀI ÔN CUỐI BÀI CHO GIÁO VIÊN (admin/class-detail.html)
 * - Dữ liệu qua 1 RPC duy nhất: get_class_lesson_review_matrix(p_class_id)
 * - Hỗ trợ lọc (bài, trạng thái, tìm kiếm không dấu), sắp xếp, danh sách "Chưa làm" sao chép nhắn Zalo,
 *   xuất CSV UTF-8 BOM mở đúng tiếng Việt trên Excel, chế độ Bảng (sticky cột tên) & Thẻ (mobile 375px).
 */

window.AdminLessonReviewMatrix = (function () {
  let bound = false;
  let currentClassId = null;
  let matrixData = null;
  let viewMode = (typeof window !== 'undefined' && window.innerWidth <= 640) ? 'cards' : 'matrix';
  let searchQuery = '';
  let filterLessonId = 'all';
  let filterStatus = 'all';
  let sortKey = 'behind_desc';
  let selectedPendingLessonId = '';

  function el(id) {
    return document.getElementById(id);
  }

  function cleanStr(val, fallback = '') {
    if (val === null || val === undefined) return fallback;
    const s = String(val).trim();
    if (!s || s === 'null' || s === 'undefined') return fallback;
    return s;
  }

  function escHtml(str) {
    return cleanStr(str, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeSearchText(str) {
    return cleanStr(str, '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'd')
      .toLowerCase();
  }

  function formatShortDate(isoStr) {
    if (!isoStr) return '';
    if (window.DateTimeVN && typeof window.DateTimeVN.formatDate === 'function') {
      const d = window.DateTimeVN.formatDate(isoStr, { fallback: '' });
      return d ? d.slice(0, 5) : '';
    }
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return '';
    return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}`;
  }

  function formatFullDateTime(isoStr) {
    if (!isoStr) return 'Chưa có';
    if (window.DateTimeVN && typeof window.DateTimeVN.formatDateTime === 'function') {
      return window.DateTimeVN.formatDateTime(isoStr, { fallback: 'Chưa có' });
    }
    return cleanStr(isoStr, 'Chưa có');
  }

  function getCellMeta(cell) {
    const c = cell || { status: 'not_started', is_reviewed: false, is_completed: false };
    const st = c.status || 'not_started';
    if (st === 'completed') {
      const scoreTxt = Number.isFinite(Number(c.score_percent)) ? `${Number(c.score_percent)}%` : '';
      const dateTxt = formatShortDate(c.completed_at || c.last_submitted_at);
      return {
        status: 'completed',
        cssClass: 'is-completed',
        icon: '✓',
        label: 'Hoàn thành',
        shortLine: scoreTxt || 'Hoàn thành',
        subLine: dateTxt || (c.attempts_count ? `${Number(c.attempts_count)} lần` : ''),
        csvLabel: `Hoàn thành (${scoreTxt}${dateTxt ? ' - ' + dateTxt : ''})`
      };
    }
    if (st === 'reviewed') {
      const scoreTxt = `${Number(c.score_percent || 0)}%`;
      const attTxt = `${Number(c.attempts_count || 1)} lần`;
      return {
        status: 'reviewed',
        cssClass: 'is-reviewed',
        icon: '◐',
        label: 'Đã làm bài ôn',
        shortLine: scoreTxt,
        subLine: attTxt,
        csvLabel: `Đã làm bài ôn (${scoreTxt} - ${attTxt})`
      };
    }
    if (st === 'vocab_only') {
      return {
        status: 'vocab_only',
        cssClass: c.is_behind_cell ? 'is-vocab is-behind-cell' : 'is-vocab',
        icon: '📖',
        label: 'Đã học từ mới',
        shortLine: 'Từ mới',
        subLine: c.is_behind_cell ? 'Chậm bài ôn' : 'Chưa ôn',
        csvLabel: c.is_behind_cell ? 'Đã học từ mới (Chậm bài ôn)' : 'Đã học từ mới (Chưa ôn)'
      };
    }
    return {
      status: 'not_started',
      cssClass: c.is_behind_cell ? 'is-empty is-behind-cell' : 'is-empty',
      icon: '—',
      label: 'Chưa học',
      shortLine: 'Chưa học',
      subLine: c.is_behind_cell ? 'Chậm tiến độ' : '',
      csvLabel: c.is_behind_cell ? 'Chưa học (Chậm tiến độ)' : 'Chưa học'
    };
  }

  function showAlert(msg, type = 'danger', retryFn = null) {
    const box = el('lrm-alert');
    if (!box) return;
    if (!msg) {
      box.className = 'alert';
      box.innerHTML = '';
      return;
    }
    box.className = `alert alert-${type} show`;
    box.innerHTML = '';
    const span = document.createElement('span');
    span.textContent = msg;
    box.appendChild(span);
    if (typeof retryFn === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-outline btn-sm';
      btn.style.marginLeft = '10px';
      btn.textContent = '🔄 Thử lại';
      btn.addEventListener('click', () => {
        showAlert('');
        void retryFn();
      });
      box.appendChild(btn);
    }
  }

  function getVisibleLessons() {
    const all = (matrixData && Array.isArray(matrixData.lessons)) ? matrixData.lessons : [];
    if (filterLessonId === 'all') return all;
    return all.filter(l => String(l.id) === String(filterLessonId));
  }

  function matchesStatusFilter(student, visibleLessons) {
    if (filterStatus === 'all') return true;
    if (filterStatus === 'behind') return Boolean(student.is_behind);
    const cells = student.cells || {};
    if (filterLessonId !== 'all') {
      const c = cells[filterLessonId] || { status: 'not_started', is_reviewed: false };
      if (filterStatus === 'not_reviewed') return !c.is_reviewed;
      return c.status === filterStatus;
    }
    return visibleLessons.some(l => {
      const c = cells[l.id] || { status: 'not_started', is_reviewed: false };
      if (filterStatus === 'not_reviewed') return !c.is_reviewed;
      return c.status === filterStatus;
    });
  }

  function getFilteredAndSortedStudents(visibleLessons) {
    const allStudents = (matrixData && Array.isArray(matrixData.students)) ? matrixData.students : [];
    const qNorm = normalizeSearchText(searchQuery);

    const filtered = allStudents.filter(st => {
      if (qNorm) {
        const hay = `${normalizeSearchText(st.display_name)} ${normalizeSearchText(st.username)}`;
        if (!hay.includes(qNorm)) return false;
      }
      return matchesStatusFilter(st, visibleLessons);
    });

    filtered.sort((a, b) => {
      const nameA = cleanStr(a.display_name || a.username, 'Học viên');
      const nameB = cleanStr(b.display_name || b.username, 'Học viên');
      if (sortKey === 'name_asc') {
        return nameA.localeCompare(nameB, 'vi');
      }
      if (sortKey === 'reviewed_desc') {
        const d = Number(b.reviewed_count || 0) - Number(a.reviewed_count || 0);
        return d !== 0 ? d : nameA.localeCompare(nameB, 'vi');
      }
      if (sortKey === 'reviewed_asc') {
        const d = Number(a.reviewed_count || 0) - Number(b.reviewed_count || 0);
        return d !== 0 ? d : nameA.localeCompare(nameB, 'vi');
      }
      // behind_desc (mặc định): học viên chậm nhiều bài nhất lên đầu, sau đó ít bài đã ôn nhất
      const dBehind = Number(b.behind_count || 0) - Number(a.behind_count || 0);
      if (dBehind !== 0) return dBehind;
      const dRev = Number(a.reviewed_count || 0) - Number(b.reviewed_count || 0);
      return dRev !== 0 ? dRev : nameA.localeCompare(nameB, 'vi');
    });

    return filtered;
  }

  function renderSummary() {
    const host = el('lrm-summary-grid');
    if (!host || !matrixData) return;
    const sum = matrixData.summary || {};
    const totalStudents = Number(sum.total_students || 0);
    const openedLessons = Number(sum.total_opened_lessons || 0);
    const curNotRev = Number(sum.current_lesson_not_reviewed_count || 0);
    const behindCnt = Number(sum.behind_students_count || 0);
    const curTitle = cleanStr(sum.current_lesson_title, `Bài ${Number(sum.current_lesson_order || 1)}`);

    host.innerHTML = `
      <div class="lrm-stat-box">
        <div class="lrm-stat-label">Bài đã mở của lớp</div>
        <div class="lrm-stat-val">${openedLessons} bài</div>
        <div class="lrm-stat-sub">Hiện tại: ${escHtml(curTitle)}</div>
      </div>
      <div class="lrm-stat-box ${curNotRev > 0 ? 'is-warn' : 'is-ok'}">
        <div class="lrm-stat-label">Chưa làm bài ôn bài hiện tại</div>
        <div class="lrm-stat-val">${curNotRev} / ${totalStudents} HV</div>
        <div class="lrm-stat-sub">${curNotRev === 0 && totalStudents > 0 ? 'Cả lớp đã làm đủ!' : 'Cần nhắc hoàn thành'}</div>
      </div>
      <div class="lrm-stat-box ${behindCnt > 0 ? 'is-danger' : 'is-ok'}">
        <div class="lrm-stat-label">Học viên chậm tiến độ lớp</div>
        <div class="lrm-stat-val">${behindCnt} HV</div>
        <div class="lrm-stat-sub">Còn bài trước chưa làm bài ôn</div>
      </div>
    `;
  }

  function syncLessonDropdowns() {
    const lessons = (matrixData && Array.isArray(matrixData.lessons)) ? matrixData.lessons : [];
    const filterSel = el('lrm-filter-lesson');
    const pendingSel = el('lrm-pending-lesson-select');

    if (filterSel) {
      const prev = filterLessonId;
      filterSel.innerHTML = '<option value="all">Tất cả bài đã mở (' + lessons.length + ')</option>' +
        lessons.map(l => {
          const tag = l.is_current ? ' ★ Hiện tại' : '';
          return `<option value="${escHtml(l.id)}">Bài ${Number(l.order_index)}: ${escHtml(l.title_zh)}${tag}</option>`;
        }).join('');
      if (prev !== 'all' && lessons.some(l => String(l.id) === String(prev))) {
        filterSel.value = prev;
      } else {
        filterLessonId = 'all';
        filterSel.value = 'all';
      }
    }

    if (pendingSel) {
      if (lessons.length === 0) {
        pendingSel.innerHTML = '<option value="">Chưa có bài mở</option>';
        selectedPendingLessonId = '';
      } else {
        pendingSel.innerHTML = lessons.map(l => {
          const notRev = Number(l.not_reviewed_count || 0);
          const tag = l.is_current ? ' ★ Hiện tại' : '';
          return `<option value="${escHtml(l.id)}">Bài ${Number(l.order_index)}: ${escHtml(l.title_zh)}${tag} (${notRev} chưa làm)</option>`;
        }).join('');

        const existsPrev = selectedPendingLessonId && lessons.some(l => String(l.id) === String(selectedPendingLessonId));
        if (!existsPrev) {
          const cur = lessons.find(l => l.is_current) || lessons[lessons.length - 1];
          selectedPendingLessonId = cur ? String(cur.id) : '';
        }
        pendingSel.value = selectedPendingLessonId;
      }
    }
  }

  function renderPendingPanel() {
    const panel = el('lrm-pending-panel');
    const listEl = el('lrm-pending-list');
    const btnCopy = el('btn-lrm-copy-zalo');
    if (!panel || !listEl || !matrixData) return;

    const lessons = Array.isArray(matrixData.lessons) ? matrixData.lessons : [];
    const students = Array.isArray(matrixData.students) ? matrixData.students : [];

    if (lessons.length === 0 || students.length === 0) {
      panel.style.display = 'none';
      return;
    }
    panel.style.display = 'block';

    const targetLesson = lessons.find(l => String(l.id) === String(selectedPendingLessonId)) || lessons[lessons.length - 1];
    if (!targetLesson) {
      listEl.innerHTML = '';
      return;
    }

    const pendingStudents = students.filter(st => {
      const c = (st.cells && st.cells[targetLesson.id]) || { is_reviewed: false };
      return !c.is_reviewed;
    });

    if (btnCopy) {
      btnCopy.disabled = pendingStudents.length === 0;
      btnCopy.textContent = pendingStudents.length > 0
        ? `📋 Sao chép danh sách tên (${pendingStudents.length})`
        : '✅ Cả lớp đã làm đủ';
    }

    if (pendingStudents.length === 0) {
      listEl.innerHTML = `<div class="lrm-pending-empty">🎉 Tuyệt vời! Toàn bộ ${students.length} học viên trong lớp đều đã làm bài ôn Bài ${Number(targetLesson.order_index)}.</div>`;
      return;
    }

    listEl.innerHTML = pendingStudents.map(st => {
      const name = cleanStr(st.display_name || st.username, 'Học viên');
      const uname = cleanStr(st.username, '');
      const c = (st.cells && st.cells[targetLesson.id]) || { status: 'not_started' };
      const stNote = c.status === 'vocab_only' ? 'Đã học từ mới' : 'Chưa học';
      const behindBadge = st.is_behind
        ? `<span class="lrm-chip-behind">⚠️ Chậm ${Number(st.behind_count || 1)} bài trước</span>`
        : '';
      return `
        <button type="button" class="lrm-pending-pill" data-student-id="${escHtml(st.student_id)}" data-lesson-id="${escHtml(targetLesson.id)}">
          <span class="lrm-pending-pill-name">${escHtml(name)}</span>
          ${uname ? `<span class="lrm-pending-pill-user">@${escHtml(uname)}</span>` : ''}
          <span class="lrm-pending-pill-state">· ${escHtml(stNote)}</span>
          ${behindBadge}
        </button>
      `;
    }).join('');

    listEl.querySelectorAll('.lrm-pending-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        openCellDetailModal(btn.getAttribute('data-student-id'), btn.getAttribute('data-lesson-id'));
      });
    });
  }

  async function copyPendingNamesForZalo() {
    if (!matrixData) return;
    const lessons = Array.isArray(matrixData.lessons) ? matrixData.lessons : [];
    const students = Array.isArray(matrixData.students) ? matrixData.students : [];
    const targetLesson = lessons.find(l => String(l.id) === String(selectedPendingLessonId)) || lessons[lessons.length - 1];
    if (!targetLesson) return;

    const pendingStudents = students.filter(st => {
      const c = (st.cells && st.cells[targetLesson.id]) || { is_reviewed: false };
      return !c.is_reviewed;
    });
    if (pendingStudents.length === 0) return;

    const clsName = cleanStr(matrixData.class && matrixData.class.name, 'Lớp học');
    const lines = [
      `Nhắc hoàn thành bài ôn Bài ${Number(targetLesson.order_index)} (${cleanStr(targetLesson.title_zh)}) - Lớp ${clsName}:`,
      ...pendingStudents.map((st, idx) => {
        const name = cleanStr(st.display_name || st.username, 'Học viên');
        const uname = cleanStr(st.username, '');
        return `${idx + 1}. ${name}${uname ? ` (@${uname})` : ''}`;
      })
    ];
    const copyText = lines.join('\n');

    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(copyText);
        copied = true;
      }
    } catch (_) {
      copied = false;
    }

    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = copyText;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (_) {
        copied = false;
      }
    }

    const btnCopy = el('btn-lrm-copy-zalo');
    if (copied) {
      if (btnCopy) {
        const prevTxt = btnCopy.textContent;
        btnCopy.textContent = '✓ Đã sao chép để dán Zalo!';
        setTimeout(() => {
          if (btnCopy) btnCopy.textContent = prevTxt;
        }, 2200);
      }
    } else {
      showAlert('Không thể tự sao chép trên trình duyệt này. Vui lòng thử lại.', 'warning');
    }
  }

  function openCellDetailModal(studentId, lessonId) {
    const modal = el('modal-lrm-cell-detail');
    const titleEl = el('lrm-detail-title');
    const subEl = el('lrm-detail-subtitle');
    const bodyEl = el('lrm-detail-body');
    if (!modal || !bodyEl || !matrixData) return;

    const student = (matrixData.students || []).find(s => String(s.student_id) === String(studentId));
    const lesson = (matrixData.lessons || []).find(l => String(l.id) === String(lessonId));
    if (!student || !lesson) return;

    const cell = (student.cells && student.cells[lesson.id]) || {
      status: 'not_started',
      source: lesson.has_lesson_review ? 'lesson_review' : 'quiz',
      is_reviewed: false,
      is_completed: false,
      score_percent: 0,
      last_score_percent: 0,
      attempts_count: 0,
      words_learned_count: 0,
      total_words_count: Number(lesson.total_words || 0),
      is_vocab_completed: false,
      quiz_passed: false,
      highest_quiz_score: 0,
      xp_awarded_total: 0
    };
    const meta = getCellMeta(cell);
    const stName = cleanStr(student.display_name || student.username, 'Học viên');
    const stUser = cleanStr(student.username, '');

    if (titleEl) titleEl.textContent = `${stName}${stUser ? ` (@${stUser})` : ''}`;
    if (subEl) subEl.textContent = `Bài ${Number(lesson.order_index)}: ${cleanStr(lesson.title_zh)} ${lesson.title_vi ? `(${cleanStr(lesson.title_vi)})` : ''}`;

    const sourceLabel = cell.source === 'lesson_review'
      ? `Bài ôn cuối bài (${Number(lesson.review_questions_count || 0)} câu · Ngưỡng đạt ≥ ${Number(lesson.review_pass_score || 60)}%)`
      : 'Quiz cuối bài từ vựng (Ngưỡng đạt ≥ 80%)';

    bodyEl.innerHTML = `
      <div class="lrm-detail-status-row">
        <span class="lrm-legend-chip ${escHtml(meta.cssClass)}">${escHtml(meta.icon)} ${escHtml(meta.label)}</span>
        ${cell.is_behind_cell ? '<span class="lrm-chip-behind">⚠️ Chậm tiến độ lớp</span>' : ''}
      </div>

      <div class="lrm-detail-grid">
        <div class="lrm-detail-item">
          <span class="lrm-detail-k">Loại bài ôn đang tính</span>
          <strong class="lrm-detail-v">${escHtml(sourceLabel)}</strong>
        </div>
        <div class="lrm-detail-item">
          <span class="lrm-detail-k">Điểm cao nhất / Lần gần nhất</span>
          <strong class="lrm-detail-v">${cell.is_reviewed ? `${Number(cell.score_percent || 0)}%${cell.source === 'lesson_review' ? ` (gần nhất: ${Number(cell.last_score_percent || 0)}%)` : ''}` : 'Chưa làm'}</strong>
        </div>
        <div class="lrm-detail-item">
          <span class="lrm-detail-k">Số lần làm bài ôn</span>
          <strong class="lrm-detail-v">${Number(cell.attempts_count || 0)} lần</strong>
        </div>
        <div class="lrm-detail-item">
          <span class="lrm-detail-k">Thời điểm nộp gần nhất</span>
          <strong class="lrm-detail-v">${escHtml(formatFullDateTime(cell.last_submitted_at))}</strong>
        </div>
        <div class="lrm-detail-item">
          <span class="lrm-detail-k">Thời điểm hoàn thành</span>
          <strong class="lrm-detail-v">${escHtml(cell.is_completed ? formatFullDateTime(cell.completed_at) : 'Chưa hoàn thành')}</strong>
        </div>
        <div class="lrm-detail-item">
          <span class="lrm-detail-k">Học từ mới &amp; Quiz từ vựng</span>
          <strong class="lrm-detail-v">
            ${Number(cell.words_learned_count || 0)}/${Number(cell.total_words_count || 0)} từ
            ${cell.is_vocab_completed ? ' · Đã xong từ mới' : ''}
            ${cell.quiz_passed ? ` · Đạt Quiz (${Number(cell.highest_quiz_score || 0)}%)` : (Number(cell.highest_quiz_score || 0) > 0 ? ` · Quiz cao nhất ${Number(cell.highest_quiz_score)}%` : '')}
          </strong>
        </div>
        <div class="lrm-detail-item">
          <span class="lrm-detail-k">Lần học gần nhất</span>
          <strong class="lrm-detail-v">${escHtml(formatFullDateTime(cell.last_studied_at))}</strong>
        </div>
        <div class="lrm-detail-item">
          <span class="lrm-detail-k">Thời gian làm &amp; điểm từng lần</span>
          <span class="lrm-detail-note">Hệ thống hiện lưu tổng số lần làm, điểm cao nhất và điểm lần gần nhất (chưa lưu riêng thời lượng/điểm của từng lần làm cũ).</span>
        </div>
      </div>
    `;

    modal.classList.add('active');
  }

  function renderMatrixTable(visibleLessons, students) {
    const host = el('lrm-content-host');
    if (!host) return;

    if (visibleLessons.length === 0) {
      host.innerHTML = '<div class="lrm-empty-box">Chưa có bài học nào được mở trong lớp này.</div>';
      return;
    }
    if (students.length === 0) {
      host.innerHTML = '<div class="lrm-empty-box">Không có học viên nào khớp bộ lọc hiện tại.</div>';
      return;
    }

    const headCols = visibleLessons.map(l => {
      const rate = Number(l.reviewed_rate || 0);
      const revCnt = Number(l.reviewed_count || 0);
      const totCnt = Number((matrixData.summary && matrixData.summary.total_students) || 0);
      const srcTag = l.has_lesson_review ? 'Bài ôn' : 'Quiz';
      return `
        <th class="lrm-col-lesson ${l.is_current ? 'is-current-col' : ''}">
          <div class="lrm-col-head-top">
            <span class="lrm-col-order">Bài ${Number(l.order_index)}</span>
            ${l.is_current ? '<span class="lrm-col-cur-tag">Hiện tại</span>' : `<span class="lrm-col-src-tag">${srcTag}</span>`}
          </div>
          <div class="lrm-col-title" title="${escHtml(l.title_zh)} ${escHtml(l.title_vi)}">${escHtml(l.title_zh)}</div>
          <div class="lrm-col-rate-bar" title="Tỉ lệ lớp đã làm bài ôn: ${revCnt}/${totCnt} (${rate}%)">
            <div class="lrm-col-rate-fill" style="width: ${Math.min(100, Math.max(0, rate))}%;"></div>
          </div>
          <div class="lrm-col-rate-text">${rate}% (${revCnt}/${totCnt})</div>
        </th>
      `;
    }).join('');

    const bodyRows = students.map(st => {
      const name = cleanStr(st.display_name || st.username, 'Học viên');
      const uname = cleanStr(st.username, '');
      const cells = st.cells || {};
      const totalOpened = Number((matrixData.summary && matrixData.summary.total_opened_lessons) || visibleLessons.length);
      const revTotal = Number(st.reviewed_count || 0);

      const tdCells = visibleLessons.map(l => {
        const c = cells[l.id] || null;
        const meta = getCellMeta(c);
        return `
          <td class="lrm-cell-td">
            <button
              type="button"
              class="lrm-cell-btn ${escHtml(meta.cssClass)}"
              data-student-id="${escHtml(st.student_id)}"
              data-lesson-id="${escHtml(l.id)}"
              aria-label="${escHtml(name)} - Bài ${Number(l.order_index)}: ${escHtml(meta.label)} ${escHtml(meta.shortLine)}"
            >
              <span class="lrm-cell-main"><span aria-hidden="true">${escHtml(meta.icon)}</span> ${escHtml(meta.shortLine)}</span>
              ${meta.subLine ? `<span class="lrm-cell-sub">${escHtml(meta.subLine)}</span>` : ''}
            </button>
          </td>
        `;
      }).join('');

      return `
        <tr>
          <th scope="row" class="lrm-sticky-student">
            <div class="lrm-stu-name">${escHtml(name)}</div>
            <div class="lrm-stu-meta">
              ${uname ? `<span>@${escHtml(uname)}</span>` : ''}
              <span>· ${revTotal}/${totalOpened} bài</span>
            </div>
            ${st.is_behind ? `<div class="lrm-stu-behind-tag">⚠️ Chậm ${Number(st.behind_count)} bài</div>` : ''}
          </th>
          ${tdCells}
        </tr>
      `;
    }).join('');

    host.innerHTML = `
      <div class="lrm-table-scroll">
        <table class="lrm-matrix-table">
          <thead>
            <tr>
              <th class="lrm-sticky-student lrm-sticky-corner">Học viên (${students.length})</th>
              ${headCols}
            </tr>
          </thead>
          <tbody>
            ${bodyRows}
          </tbody>
        </table>
      </div>
    `;

    host.querySelectorAll('.lrm-cell-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        openCellDetailModal(btn.getAttribute('data-student-id'), btn.getAttribute('data-lesson-id'));
      });
    });
  }

  function renderStudentCards(visibleLessons, students) {
    const host = el('lrm-content-host');
    if (!host) return;

    if (visibleLessons.length === 0) {
      host.innerHTML = '<div class="lrm-empty-box">Chưa có bài học nào được mở trong lớp này.</div>';
      return;
    }
    if (students.length === 0) {
      host.innerHTML = '<div class="lrm-empty-box">Không có học viên nào khớp bộ lọc hiện tại.</div>';
      return;
    }

    const totalOpened = Number((matrixData.summary && matrixData.summary.total_opened_lessons) || visibleLessons.length);

    host.innerHTML = `<div class="lrm-cards-list">${students.map(st => {
      const name = cleanStr(st.display_name || st.username, 'Học viên');
      const uname = cleanStr(st.username, '');
      const cells = st.cells || {};
      const revTotal = Number(st.reviewed_count || 0);
      const pct = totalOpened > 0 ? Math.min(100, Math.round((revTotal / totalOpened) * 100)) : 0;

      const pillsHtml = visibleLessons.map(l => {
        const c = cells[l.id] || null;
        const meta = getCellMeta(c);
        return `
          <button
            type="button"
            class="lrm-card-pill ${escHtml(meta.cssClass)}"
            data-student-id="${escHtml(st.student_id)}"
            data-lesson-id="${escHtml(l.id)}"
            aria-label="Bài ${Number(l.order_index)}: ${escHtml(meta.label)}"
          >
            <span class="lrm-card-pill-b">B${Number(l.order_index)}</span>
            <span class="lrm-card-pill-st">${escHtml(meta.icon)} ${escHtml(meta.shortLine)}</span>
          </button>
        `;
      }).join('');

      return `
        <div class="lrm-student-card">
          <div class="lrm-student-card-top">
            <div>
              <div class="lrm-stu-name">${escHtml(name)}</div>
              ${uname ? `<div class="lrm-stu-meta">@${escHtml(uname)}</div>` : ''}
            </div>
            <div class="lrm-student-card-right">
              <span class="lrm-student-card-ratio">${revTotal}/${totalOpened} bài ôn (${pct}%)</span>
              ${st.is_behind ? `<span class="lrm-chip-behind">⚠️ Chậm ${Number(st.behind_count)} bài</span>` : ''}
            </div>
          </div>
          <div class="lrm-col-rate-bar" style="margin: 8px 0 10px;">
            <div class="lrm-col-rate-fill" style="width: ${pct}%;"></div>
          </div>
          <div class="lrm-card-pills-grid">${pillsHtml}</div>
        </div>
      `;
    }).join('')}</div>`;

    host.querySelectorAll('.lrm-card-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        openCellDetailModal(btn.getAttribute('data-student-id'), btn.getAttribute('data-lesson-id'));
      });
    });
  }

  function renderAll() {
    if (!matrixData) return;
    renderSummary();
    renderPendingPanel();
    const visibleLessons = getVisibleLessons();
    const students = getFilteredAndSortedStudents(visibleLessons);
    if (viewMode === 'cards') {
      renderStudentCards(visibleLessons, students);
    } else {
      renderMatrixTable(visibleLessons, students);
    }

    const btnMat = el('btn-lrm-view-matrix');
    const btnCard = el('btn-lrm-view-cards');
    if (btnMat) btnMat.classList.toggle('is-active', viewMode === 'matrix');
    if (btnCard) btnCard.classList.toggle('is-active', viewMode === 'cards');
  }

  function exportMatrixCsv() {
    if (!matrixData || !Array.isArray(matrixData.students) || matrixData.students.length === 0) {
      showAlert('Chưa có dữ liệu học viên để xuất CSV.', 'warning');
      return;
    }
    const visibleLessons = getVisibleLessons();
    const students = getFilteredAndSortedStudents(visibleLessons);
    const csvEsc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;

    const headers = [
      'Họ và tên',
      'Username',
      'Số bài đã làm ôn',
      'Tổng bài đã mở',
      'Số bài chậm tiến độ',
      ...visibleLessons.map(l => `Bài ${Number(l.order_index)}: ${cleanStr(l.title_zh)}`)
    ];

    const totalOpened = Number((matrixData.summary && matrixData.summary.total_opened_lessons) || visibleLessons.length);
    const lines = [
      headers.map(csvEsc).join(','),
      ...students.map(st => {
        const cells = st.cells || {};
        return [
          cleanStr(st.display_name || st.username, 'Học viên'),
          cleanStr(st.username, ''),
          Number(st.reviewed_count || 0),
          totalOpened,
          Number(st.behind_count || 0),
          ...visibleLessons.map(l => getCellMeta(cells[l.id]).csvLabel)
        ].map(csvEsc).join(',');
      })
    ];

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const clsSlug = normalizeSearchText(matrixData.class && matrixData.class.name || 'lop-hoc')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'lop-hoc';
    const dateStr = (window.DateTimeVN && typeof window.DateTimeVN.getTodayVnDateStr === 'function')
      ? window.DateTimeVN.getTodayVnDateStr()
      : new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `tien-do-bai-on_${clsSlug}_${dateStr}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function bindEventsOnce() {
    if (bound) return;
    bound = true;

    const btnMat = el('btn-lrm-view-matrix');
    const btnCard = el('btn-lrm-view-cards');
    const btnRefresh = el('btn-lrm-refresh');
    const btnCsv = el('btn-lrm-export-csv');
    const btnCopy = el('btn-lrm-copy-zalo');
    const searchInp = el('lrm-search-input');
    const lessonSel = el('lrm-filter-lesson');
    const statusSel = el('lrm-filter-status');
    const sortSel = el('lrm-sort-select');
    const pendingSel = el('lrm-pending-lesson-select');
    const detailModal = el('modal-lrm-cell-detail');

    if (btnMat) btnMat.addEventListener('click', () => { viewMode = 'matrix'; renderAll(); });
    if (btnCard) btnCard.addEventListener('click', () => { viewMode = 'cards'; renderAll(); });
    if (btnRefresh) btnRefresh.addEventListener('click', () => { if (currentClassId) void load(currentClassId); });
    if (btnCsv) btnCsv.addEventListener('click', exportMatrixCsv);
    if (btnCopy) btnCopy.addEventListener('click', () => void copyPendingNamesForZalo());

    if (searchInp) {
      searchInp.addEventListener('input', () => {
        searchQuery = searchInp.value || '';
        renderAll();
      });
    }
    if (lessonSel) {
      lessonSel.addEventListener('change', () => {
        filterLessonId = lessonSel.value || 'all';
        renderAll();
      });
    }
    if (statusSel) {
      statusSel.addEventListener('change', () => {
        filterStatus = statusSel.value || 'all';
        renderAll();
      });
    }
    if (sortSel) {
      sortSel.addEventListener('change', () => {
        sortKey = sortSel.value || 'behind_desc';
        renderAll();
      });
    }
    if (pendingSel) {
      pendingSel.addEventListener('change', () => {
        selectedPendingLessonId = pendingSel.value || '';
        renderPendingPanel();
      });
    }

    document.querySelectorAll('[data-close="modal-lrm-cell-detail"]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (detailModal) detailModal.classList.remove('active');
      });
    });
    if (detailModal) {
      detailModal.addEventListener('click', (e) => {
        if (e.target === detailModal) detailModal.classList.remove('active');
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && detailModal && detailModal.classList.contains('active')) {
        detailModal.classList.remove('active');
      }
    });
  }

  async function load(classId) {
    currentClassId = classId;
    bindEventsOnce();
    showAlert('');
    const host = el('lrm-content-host');
    if (host) {
      host.innerHTML = '<div class="lrm-loading-box">⏳ Đang tải ma trận tiến độ bài ôn...</div>';
    }

    try {
      if (!window.Admin || typeof window.Admin.getClassLessonReviewMatrix !== 'function') {
        throw new Error('Vui lòng tải lại trang để cập nhật phiên bản mới.');
      }
      matrixData = await window.Admin.getClassLessonReviewMatrix(classId);
      syncLessonDropdowns();
      renderAll();
    } catch (err) {
      console.error('Lỗi tải ma trận tiến độ bài ôn:', err);
      const isMissingRpc = err && (err.code === 'PGRST202' || (err.message && err.message.includes('Could not find the function')));
      const msg = isMissingRpc
        ? 'Chưa chạy file SQL Migration 47 (get_class_lesson_review_matrix) trên Supabase.'
        : ((err && err.message) ? err.message : 'Không tải được ma trận tiến độ bài ôn.');
      showAlert(msg, 'danger', () => load(classId));
      if (host) {
        host.innerHTML = `<div class="lrm-empty-box" style="color: var(--danger);">❌ ${escHtml(msg)}</div>`;
      }
    }
  }

  return {
    load,
    getCellMeta
  };
})();
