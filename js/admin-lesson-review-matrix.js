/**
 * MODULE MA TRẬN TIẾN ĐỘ BÀI ÔN CUỐI BÀI CHO GIÁO VIÊN (admin/class-detail.html)
 * - Dữ liệu qua 1 RPC duy nhất: get_class_lesson_review_matrix(p_class_id)
 * - Tách bạch hoàn toàn:
 *     + Bài ôn cuối bài (Tab 5 — lesson_reviews + lesson_review_progress)
 *     + Quiz từ vựng (Tab 3 — lesson_progress)
 * - Tuyệt đối KHÔNG lấy Quiz từ vựng thay thế cho Bài ôn cuối bài; bài chưa có bài ôn KHÔNG tính học viên chậm.
 * - Hỗ trợ bộ lọc "Hiển thị" (Bài ôn / Quiz từ vựng / Cả hai), lọc theo bài, trạng thái, tìm kiếm không dấu,
 *   sắp xếp, danh sách "Chưa làm bài ôn theo bài" sao chép nhắn Zalo, xuất CSV UTF-8 BOM tách riêng cột Bài ôn & Quiz,
 *   chế độ Bảng (sticky cột tên + dòng tổng kết cuối cột) & Thẻ (mobile 375px).
 */

window.AdminLessonReviewMatrix = (function () {
  let bound = false;
  let currentClassId = null;
  let matrixData = null;
  let viewMode = (typeof window !== 'undefined' && window.innerWidth <= 640) ? 'cards' : 'matrix';
  let displayMode = 'review'; // 'review' | 'quiz' | 'both'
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

  /**
   * Chuẩn hóa dữ liệu RPC sang schema v2 tách riêng Bài ôn & Quiz.
   * Kể cả khi DB chưa kịp chạy Migration 49 (vẫn trả schema v1 của Migration 47),
   * hàm vẫn loại bỏ nhánh dự phòng Quiz để không bao giờ trộn nhầm Quiz thành Bài ôn.
   */
  function normalizeMatrixData(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (Number(raw.schema_version) >= 2) {
      return raw;
    }

    const rawLessons = Array.isArray(raw.lessons) ? raw.lessons : [];
    const rawStudents = Array.isArray(raw.students) ? raw.students : [];
    const totalStudents = rawStudents.length;

    const lessonMap = new Map();
    const lessons = rawLessons.map(l => {
      const hasReview = Boolean(l.has_lesson_review);
      const qCnt = Number(l.review_questions_count || 0);
      const cfgStatus = hasReview ? 'published' : (qCnt > 0 ? 'draft' : 'none');
      const obj = {
        id: l.id,
        order_index: Number(l.order_index || 0),
        title_zh: cleanStr(l.title_zh, ''),
        title_vi: cleanStr(l.title_vi, ''),
        is_current: Boolean(l.is_current),
        is_prior_to_current: Boolean(l.is_prior_to_current),
        has_lesson_review: hasReview,
        review_config_status: cfgStatus,
        review_pass_score: Number(l.review_pass_score || 60),
        review_questions_count: qCnt,
        quiz_pass_score: Number(l.quiz_pass_score || 80),
        total_words: Number(l.total_words || 0),
        total_students_count: totalStudents,
        review_done_count: 0,
        review_passed_count: 0,
        review_not_done_count: 0,
        review_done_rate: hasReview ? 0 : null,
        quiz_done_count: 0,
        quiz_passed_count: 0,
        quiz_done_rate: 0
      };
      lessonMap.set(String(l.id), obj);
      return obj;
    });

    const students = rawStudents.map(st => {
      const rawCells = (st && st.cells && typeof st.cells === 'object') ? st.cells : {};
      const nextCells = {};
      let reviewableCnt = 0;
      let revDoneCnt = 0;
      let revPassedCnt = 0;
      let quizDoneCnt = 0;
      let quizPassedCnt = 0;
      let behindCnt = 0;

      lessons.forEach(l => {
        const old = rawCells[l.id] || {};
        const hasReview = l.has_lesson_review;
        if (hasReview) reviewableCnt += 1;

        const isRevSource = hasReview && old.source !== 'quiz';
        const revAttempts = isRevSource ? Number(old.attempts_count || 0) : 0;
        const revDone = hasReview && (revAttempts > 0 || Boolean(old.is_reviewed && isRevSource));
        const revPassed = hasReview && Boolean(old.is_completed && isRevSource);
        const revStatus = !hasReview
          ? 'no_review'
          : (revPassed ? 'passed' : (revDone ? 'attempted' : 'not_done'));

        const quizHighest = Number(old.highest_quiz_score || 0);
        const quizPassed = Boolean(old.quiz_passed);
        const quizDone = quizPassed || quizHighest > 0;
        const wordsLearned = Number(old.words_learned_count || 0);
        const vocabCompleted = Boolean(old.is_vocab_completed);
        const quizStatus = quizPassed
          ? 'passed'
          : (quizHighest > 0 ? 'attempted' : ((vocabCompleted || wordsLearned > 0) ? 'vocab_only' : 'not_started'));

        const isBehindCell = Boolean(l.is_prior_to_current && hasReview && !revDone);

        if (revDone) {
          revDoneCnt += 1;
          l.review_done_count += 1;
        }
        if (revPassed) {
          revPassedCnt += 1;
          l.review_passed_count += 1;
        }
        if (quizDone) {
          quizDoneCnt += 1;
          l.quiz_done_count += 1;
        }
        if (quizPassed) {
          quizPassedCnt += 1;
          l.quiz_passed_count += 1;
        }
        if (isBehindCell) behindCnt += 1;

        nextCells[l.id] = {
          has_lesson_review: hasReview,
          review_config_status: l.review_config_status,
          review_status: revStatus,
          review_done: revDone,
          review_passed: revPassed,
          review_best_score: isRevSource ? Number(old.score_percent || 0) : 0,
          review_last_score: isRevSource ? Number(old.last_score_percent || 0) : 0,
          review_attempts_count: revAttempts,
          review_completed_at: isRevSource ? (old.completed_at || null) : null,
          review_last_submitted_at: isRevSource ? (old.last_submitted_at || null) : null,
          review_xp_awarded: isRevSource ? Number(old.xp_awarded_total || 0) : 0,
          is_behind_cell: isBehindCell,
          quiz_status: quizStatus,
          quiz_done: quizDone,
          quiz_passed: quizPassed,
          quiz_highest_score: quizHighest,
          quiz_completed_at: (!isRevSource ? (old.completed_at || null) : null),
          words_learned_count: wordsLearned,
          total_words_count: Math.max(l.total_words, Number(old.total_words_count || 0)),
          is_vocab_completed: vocabCompleted,
          last_studied_at: old.last_studied_at || null
        };
      });

      return {
        student_id: st.student_id,
        display_name: cleanStr(st.display_name, 'Học viên'),
        username: cleanStr(st.username, ''),
        joined_at: st.joined_at || null,
        reviewable_lessons_count: reviewableCnt,
        review_done_count: revDoneCnt,
        review_passed_count: revPassedCnt,
        quiz_done_count: quizDoneCnt,
        quiz_passed_count: quizPassedCnt,
        behind_count: behindCnt,
        is_behind: behindCnt > 0,
        cells: nextCells
      };
    });

    lessons.forEach(l => {
      l.review_not_done_count = l.has_lesson_review ? Math.max(0, totalStudents - l.review_done_count) : 0;
      l.review_done_rate = (l.has_lesson_review && totalStudents > 0)
        ? Math.round((l.review_done_count / totalStudents) * 100)
        : null;
      l.quiz_done_rate = totalStudents > 0 ? Math.round((l.quiz_done_count / totalStudents) * 100) : 0;
    });

    const curLesson = lessons.find(l => l.is_current) || null;
    const reviewableCount = lessons.filter(l => l.has_lesson_review).length;
    const draftCount = lessons.filter(l => l.review_config_status === 'draft').length;
    const withoutCount = lessons.filter(l => !l.has_lesson_review).length;
    const behindStudents = students.filter(s => s.is_behind).length;

    return {
      schema_version: 2,
      _normalized_from_legacy: true,
      class: raw.class || {},
      summary: {
        total_students: totalStudents,
        total_opened_lessons: lessons.length,
        opened_reviewable_lessons_count: reviewableCount,
        opened_draft_review_lessons_count: draftCount,
        opened_without_review_count: withoutCount,
        current_lesson_id: curLesson ? curLesson.id : (raw.summary && raw.summary.current_lesson_id) || null,
        current_lesson_order: curLesson ? curLesson.order_index : Number((raw.summary && raw.summary.current_lesson_order) || 1),
        current_lesson_title: curLesson
          ? `Bài ${curLesson.order_index}: ${curLesson.title_zh}`
          : cleanStr(raw.summary && raw.summary.current_lesson_title, ''),
        current_lesson_has_review: Boolean(curLesson && curLesson.has_lesson_review),
        current_lesson_not_reviewed_count: curLesson ? curLesson.review_not_done_count : 0,
        behind_students_count: behindStudents
      },
      lessons,
      students
    };
  }

  /**
   * Trạng thái hiển thị cho BÀI ÔN CUỐI BÀI (3 trạng thái phân biệt rõ bằng chữ + biểu tượng):
   *   1. Đã làm bài ôn (Đạt / Chưa đạt theo ngưỡng của bài)
   *   2. Chưa làm bài ôn (bài CÓ bài ôn nhưng học viên chưa làm)
   *   3. Bài này chưa có bài ôn (KHÔNG tính là chậm)
   */
  function getReviewCellMeta(cell, lesson) {
    const hasReview = Boolean(
      (lesson && lesson.has_lesson_review)
      || (cell && cell.has_lesson_review)
    );
    const cfgStatus = (lesson && lesson.review_config_status)
      || (cell && cell.review_config_status)
      || (hasReview ? 'published' : 'none');

    if (!hasReview) {
      const isDraft = cfgStatus === 'draft';
      const draftQ = Number((lesson && lesson.review_questions_count) || 0);
      return {
        status: 'no_review',
        cssClass: 'is-no-review',
        icon: isDraft ? '📝' : '⊘',
        label: isDraft ? 'Bài ôn đang nháp' : 'Bài này chưa có bài ôn',
        shortLine: isDraft ? 'Chưa xuất bản' : 'Chưa có bài ôn',
        subLine: isDraft && draftQ > 0 ? `Nháp (${draftQ} câu)` : '',
        csvLabel: isDraft ? `Chưa xuất bản (Bản nháp ${draftQ} câu)` : 'Bài này chưa có bài ôn'
      };
    }

    const c = cell || {};
    const st = c.review_status || (c.review_passed ? 'passed' : (c.review_done ? 'attempted' : 'not_done'));

    if (st === 'passed') {
      const score = Number(c.review_best_score || 0);
      const att = Number(c.review_attempts_count || 1);
      const dateTxt = formatShortDate(c.review_completed_at || c.review_last_submitted_at);
      return {
        status: 'passed',
        cssClass: 'is-completed',
        icon: '✓',
        label: 'Đã làm bài ôn · Đạt',
        shortLine: `${score}% · Đạt`,
        subLine: `${att} lần${dateTxt ? ' · ' + dateTxt : ''}`,
        csvLabel: `Đã làm - Đạt (${score}%, ${att} lần${dateTxt ? ', ' + dateTxt : ''})`
      };
    }

    if (st === 'attempted') {
      const score = Number(c.review_best_score || 0);
      const att = Number(c.review_attempts_count || 1);
      const dateTxt = formatShortDate(c.review_last_submitted_at);
      return {
        status: 'attempted',
        cssClass: 'is-reviewed',
        icon: '◐',
        label: 'Đã làm bài ôn · Chưa đạt',
        shortLine: `${score}% · Chưa đạt`,
        subLine: `${att} lần${dateTxt ? ' · ' + dateTxt : ''}`,
        csvLabel: `Đã làm - Chưa đạt (${score}%, ${att} lần${dateTxt ? ', ' + dateTxt : ''})`
      };
    }

    return {
      status: 'not_done',
      cssClass: c.is_behind_cell ? 'is-not-done is-behind-cell' : 'is-not-done',
      icon: '○',
      label: 'Chưa làm bài ôn',
      shortLine: 'Chưa làm',
      subLine: c.is_behind_cell ? '⚠️ Chậm bài ôn' : 'Chưa nộp',
      csvLabel: c.is_behind_cell ? 'Chưa làm bài ôn (Chậm tiến độ)' : 'Chưa làm bài ôn'
    };
  }

  /**
   * Trạng thái hiển thị riêng cho QUIZ TỪ VỰNG (thông tin phụ, không bao giờ thay bài ôn)
   */
  function getQuizCellMeta(cell) {
    const c = cell || {};
    const st = c.quiz_status || (c.quiz_passed ? 'passed' : (Number(c.quiz_highest_score || 0) > 0 ? 'attempted' : 'not_started'));
    const score = Number(c.quiz_highest_score || 0);
    const dateTxt = formatShortDate(c.quiz_completed_at || c.last_studied_at);

    if (st === 'passed') {
      return {
        status: 'passed',
        cssClass: 'is-quiz-passed',
        icon: '✓',
        label: 'Quiz đạt',
        shortLine: `Quiz ${score}%`,
        subLine: dateTxt || 'Đã đạt Quiz',
        chipText: `Quiz ${score}%`,
        csvLabel: `Đạt Quiz (${score}%${dateTxt ? ', ' + dateTxt : ''})`
      };
    }
    if (st === 'attempted') {
      return {
        status: 'attempted',
        cssClass: 'is-quiz-attempted',
        icon: '◐',
        label: 'Quiz chưa đạt',
        shortLine: `Quiz ${score}%`,
        subLine: 'Chưa đạt Quiz',
        chipText: `Quiz ${score}%`,
        csvLabel: `Đã làm Quiz - Chưa đạt (${score}%)`
      };
    }
    if (st === 'vocab_only') {
      return {
        status: 'vocab_only',
        cssClass: 'is-vocab',
        icon: '📖',
        label: 'Đã học từ mới',
        shortLine: 'Đã học từ',
        subLine: 'Chưa Quiz',
        chipText: '',
        csvLabel: 'Đã học từ mới (Chưa làm Quiz)'
      };
    }
    return {
      status: 'not_started',
      cssClass: 'is-empty',
      icon: '—',
      label: 'Chưa làm Quiz',
      shortLine: 'Chưa Quiz',
      subLine: '',
      chipText: '',
      csvLabel: 'Chưa làm Quiz'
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
    const targetLessons = (filterLessonId !== 'all')
      ? visibleLessons.filter(l => String(l.id) === String(filterLessonId))
      : visibleLessons;

    if (targetLessons.length === 0) return false;

    return targetLessons.some(l => {
      const c = cells[l.id] || {};
      const rMeta = getReviewCellMeta(c, l);
      const qMeta = getQuizCellMeta(c);
      if (filterStatus === 'not_done') return l.has_lesson_review && !c.review_done;
      if (filterStatus === 'passed') return rMeta.status === 'passed';
      if (filterStatus === 'attempted') return rMeta.status === 'attempted';
      if (filterStatus === 'no_review') return !l.has_lesson_review;
      if (filterStatus === 'quiz_passed') return qMeta.status === 'passed';
      if (filterStatus === 'quiz_not_done') return !c.quiz_done;
      return true;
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
      const doneA = displayMode === 'quiz' ? Number(a.quiz_done_count || 0) : Number(a.review_done_count || 0);
      const doneB = displayMode === 'quiz' ? Number(b.quiz_done_count || 0) : Number(b.review_done_count || 0);
      if (sortKey === 'reviewed_desc') {
        const d = doneB - doneA;
        return d !== 0 ? d : nameA.localeCompare(nameB, 'vi');
      }
      if (sortKey === 'reviewed_asc') {
        const d = doneA - doneB;
        return d !== 0 ? d : nameA.localeCompare(nameB, 'vi');
      }
      // behind_desc (mặc định): học viên chậm bài ôn nhiều nhất lên đầu, sau đó ít bài ôn đã làm nhất
      const dBehind = Number(b.behind_count || 0) - Number(a.behind_count || 0);
      if (dBehind !== 0) return dBehind;
      const dRev = Number(a.review_done_count || 0) - Number(b.review_done_count || 0);
      return dRev !== 0 ? dRev : nameA.localeCompare(nameB, 'vi');
    });

    return filtered;
  }

  function renderLegend() {
    const host = el('lrm-legend');
    if (!host) return;
    if (displayMode === 'quiz') {
      host.innerHTML = `
        <span class="lrm-legend-chip is-quiz-passed">✓ Đạt Quiz từ vựng</span>
        <span class="lrm-legend-chip is-quiz-attempted">◐ Đã làm Quiz (chưa đạt)</span>
        <span class="lrm-legend-chip is-vocab">📖 Đã học từ mới</span>
        <span class="lrm-legend-chip is-empty">— Chưa làm Quiz</span>
      `;
      return;
    }
    const extraBoth = displayMode === 'both'
      ? '<span class="lrm-legend-chip is-quiz-chip">📝 Chip nhỏ bên dưới: điểm Quiz từ vựng (tham khảo)</span>'
      : '<span class="lrm-legend-chip is-quiz-chip">📝 Chip phụ: Quiz từ vựng (không thay thế bài ôn)</span>';
    host.innerHTML = `
      <span class="lrm-legend-chip is-completed">✓ Đã đạt bài ôn</span>
      <span class="lrm-legend-chip is-reviewed">◐ Đã làm (chưa đạt)</span>
      <span class="lrm-legend-chip is-not-done">○ Chưa làm bài ôn</span>
      <span class="lrm-legend-chip is-no-review">⊘ Bài chưa có bài ôn</span>
      <span class="lrm-legend-chip is-behind">⚠️ Chậm bài ôn</span>
      ${extraBoth}
    `;
  }

  function renderSummary() {
    const host = el('lrm-summary-grid');
    if (!host || !matrixData) return;
    const sum = matrixData.summary || {};
    const totalStudents = Number(sum.total_students || 0);
    const openedLessons = Number(sum.total_opened_lessons || 0);
    const reviewableLessons = Number(sum.opened_reviewable_lessons_count || 0);
    const draftLessons = Number(sum.opened_draft_review_lessons_count || 0);
    const curHasReview = Boolean(sum.current_lesson_has_review);
    const curNotRev = Number(sum.current_lesson_not_reviewed_count || 0);
    const behindCnt = Number(sum.behind_students_count || 0);
    const curTitle = cleanStr(sum.current_lesson_title, `Bài ${Number(sum.current_lesson_order || 1)}`);

    const subCoverage = draftLessons > 0
      ? `${reviewableLessons}/${openedLessons} bài đã mở có bài ôn (${draftLessons} bài đang nháp)`
      : `${reviewableLessons}/${openedLessons} bài đã mở có bài ôn`;

    const curCardClass = !curHasReview ? '' : (curNotRev > 0 ? 'is-warn' : 'is-ok');
    const curCardVal = !curHasReview ? 'Chưa có bài ôn' : `${curNotRev} / ${totalStudents} HV`;
    const curCardSub = !curHasReview
      ? `${curTitle} chưa có bài ôn xuất bản`
      : (curNotRev === 0 && totalStudents > 0 ? `${curTitle} · Cả lớp đã làm đủ!` : `${curTitle} · Cần nhắc hoàn thành`);

    host.innerHTML = `
      <div class="lrm-stat-box">
        <div class="lrm-stat-label">Bài có bài ôn cuối bài</div>
        <div class="lrm-stat-val">${reviewableLessons} / ${openedLessons} bài</div>
        <div class="lrm-stat-sub">${escHtml(subCoverage)}</div>
      </div>
      <div class="lrm-stat-box ${curCardClass}">
        <div class="lrm-stat-label">Chưa làm bài ôn bài hiện tại</div>
        <div class="lrm-stat-val">${escHtml(curCardVal)}</div>
        <div class="lrm-stat-sub">${escHtml(curCardSub)}</div>
      </div>
      <div class="lrm-stat-box ${behindCnt > 0 ? 'is-danger' : 'is-ok'}">
        <div class="lrm-stat-label">Học viên chậm bài ôn</div>
        <div class="lrm-stat-val">${behindCnt} HV</div>
        <div class="lrm-stat-sub">${reviewableLessons === 0 ? 'Chưa có bài ôn nào được xuất bản' : 'Chỉ tính trên các bài trước CÓ bài ôn'}</div>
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
          const curTag = l.is_current ? ' ★ Hiện tại' : '';
          const revTag = l.has_lesson_review
            ? ` · Ôn (${Number(l.review_questions_count || 0)} câu)`
            : (l.review_config_status === 'draft' ? ' · Bản nháp' : ' · Chưa có bài ôn');
          return `<option value="${escHtml(l.id)}">Bài ${Number(l.order_index)}: ${escHtml(l.title_zh)}${curTag}${revTag}</option>`;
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
          const curTag = l.is_current ? ' ★ Hiện tại' : '';
          const statusSuffix = l.has_lesson_review
            ? ` (${Number(l.review_not_done_count || 0)} chưa làm bài ôn)`
            : (l.review_config_status === 'draft' ? ' (Bản nháp — chưa xuất bản)' : ' (Chưa có bài ôn)');
          return `<option value="${escHtml(l.id)}">Bài ${Number(l.order_index)}: ${escHtml(l.title_zh)}${curTag}${statusSuffix}</option>`;
        }).join('');

        const existsPrev = selectedPendingLessonId && lessons.some(l => String(l.id) === String(selectedPendingLessonId));
        if (!existsPrev) {
          // Ưu tiên bài hiện tại NẾU có bài ôn; nếu không thì chọn bài gần nhất CÓ bài ôn; cuối cùng mới chọn bài cuối
          const cur = lessons.find(l => l.is_current && l.has_lesson_review);
          const latestReviewable = [...lessons].reverse().find(l => l.has_lesson_review);
          const fallback = lessons.find(l => l.is_current) || lessons[lessons.length - 1];
          const picked = cur || latestReviewable || fallback;
          selectedPendingLessonId = picked ? String(picked.id) : '';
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

    // Bài chưa có bài ôn => không tính học viên chưa làm & không copy danh sách
    if (!targetLesson.has_lesson_review) {
      if (btnCopy) {
        btnCopy.disabled = true;
        btnCopy.textContent = '⊘ Bài này chưa có bài ôn';
      }
      const draftMsg = targetLesson.review_config_status === 'draft'
        ? `Bài ${Number(targetLesson.order_index)} đã soạn ${Number(targetLesson.review_questions_count || 0)} câu nhưng đang ở chế độ Bản nháp (chưa xuất bản cho học viên). Học viên không bị tính chậm cho bài này.`
        : `Bài ${Number(targetLesson.order_index)} chưa có bài ôn cuối bài nên học viên không thể làm và không bị tính chậm tiến độ.`;
      listEl.innerHTML = `<div class="lrm-pending-empty lrm-pending-no-review">⊘ ${escHtml(draftMsg)}</div>`;
      return;
    }

    const pendingStudents = students.filter(st => {
      const c = (st.cells && st.cells[targetLesson.id]) || { review_done: false };
      return !c.review_done;
    });

    if (btnCopy) {
      btnCopy.disabled = pendingStudents.length === 0;
      btnCopy.textContent = pendingStudents.length > 0
        ? `📋 Sao chép danh sách tên (${pendingStudents.length})`
        : '✅ Cả lớp đã làm đủ bài ôn';
    }

    if (pendingStudents.length === 0) {
      listEl.innerHTML = `<div class="lrm-pending-empty">🎉 Tuyệt vời! Toàn bộ ${students.length} học viên trong lớp đều đã làm bài ôn Bài ${Number(targetLesson.order_index)}.</div>`;
      return;
    }

    listEl.innerHTML = pendingStudents.map(st => {
      const name = cleanStr(st.display_name || st.username, 'Học viên');
      const uname = cleanStr(st.username, '');
      const c = (st.cells && st.cells[targetLesson.id]) || {};
      const quizNote = c.quiz_passed
        ? `Đã Quiz ${Number(c.quiz_highest_score || 0)}%`
        : (c.is_vocab_completed || Number(c.words_learned_count || 0) > 0 ? 'Đã học từ mới' : 'Chưa làm');
      const behindBadge = st.is_behind
        ? `<span class="lrm-chip-behind">⚠️ Chậm ${Number(st.behind_count || 1)} bài ôn</span>`
        : '';
      return `
        <button type="button" class="lrm-pending-pill" data-student-id="${escHtml(st.student_id)}" data-lesson-id="${escHtml(targetLesson.id)}">
          <span class="lrm-pending-pill-name">${escHtml(name)}</span>
          ${uname ? `<span class="lrm-pending-pill-user">@${escHtml(uname)}</span>` : ''}
          <span class="lrm-pending-pill-state">· ${escHtml(quizNote)}</span>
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
    if (!targetLesson || !targetLesson.has_lesson_review) return;

    const pendingStudents = students.filter(st => {
      const c = (st.cells && st.cells[targetLesson.id]) || { review_done: false };
      return !c.review_done;
    });
    if (pendingStudents.length === 0) return;

    const clsName = cleanStr(matrixData.class && matrixData.class.name, 'Lớp học');
    const lines = [
      `Nhắc hoàn thành bài ôn cuối bài — Bài ${Number(targetLesson.order_index)} (${cleanStr(targetLesson.title_zh)}) - Lớp ${clsName}:`,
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

    const cell = (student.cells && student.cells[lesson.id]) || {};
    const revMeta = getReviewCellMeta(cell, lesson);
    const quizMeta = getQuizCellMeta(cell);
    const stName = cleanStr(student.display_name || student.username, 'Học viên');
    const stUser = cleanStr(student.username, '');

    if (titleEl) titleEl.textContent = `${stName}${stUser ? ` (@${stUser})` : ''}`;
    if (subEl) subEl.textContent = `Bài ${Number(lesson.order_index)}: ${cleanStr(lesson.title_zh)} ${lesson.title_vi ? `(${cleanStr(lesson.title_vi)})` : ''}`;

    const reviewBlockHtml = lesson.has_lesson_review
      ? `
        <div class="lrm-detail-section">
          <div class="lrm-detail-section-head">
            <span>🎯 Bài ôn cuối bài</span>
            <span class="lrm-legend-chip ${escHtml(revMeta.cssClass)}">${escHtml(revMeta.icon)} ${escHtml(revMeta.label)}</span>
          </div>
          <div class="lrm-detail-grid">
            <div class="lrm-detail-item">
              <span class="lrm-detail-k">Cấu hình bài ôn</span>
              <strong class="lrm-detail-v">${Number(lesson.review_questions_count || 0)} câu · Ngưỡng đạt ≥ ${Number(lesson.review_pass_score || 60)}%</strong>
            </div>
            <div class="lrm-detail-item">
              <span class="lrm-detail-k">Điểm cao nhất / Lần gần nhất</span>
              <strong class="lrm-detail-v">${cell.review_done ? `${Number(cell.review_best_score || 0)}% (gần nhất: ${Number(cell.review_last_score || 0)}%)` : 'Chưa làm bài ôn'}</strong>
            </div>
            <div class="lrm-detail-item">
              <span class="lrm-detail-k">Số lần làm bài ôn</span>
              <strong class="lrm-detail-v">${Number(cell.review_attempts_count || 0)} lần</strong>
            </div>
            <div class="lrm-detail-item">
              <span class="lrm-detail-k">Thời điểm nộp gần nhất</span>
              <strong class="lrm-detail-v">${escHtml(formatFullDateTime(cell.review_last_submitted_at))}</strong>
            </div>
            <div class="lrm-detail-item">
              <span class="lrm-detail-k">Thời điểm hoàn thành (đạt ngưỡng)</span>
              <strong class="lrm-detail-v">${escHtml(cell.review_passed ? formatFullDateTime(cell.review_completed_at) : 'Chưa đạt ngưỡng')}</strong>
            </div>
            <div class="lrm-detail-item">
              <span class="lrm-detail-k">Lịch sử từng lần làm</span>
              <span class="lrm-detail-note">Hệ thống hiện lưu tổng số lần làm, điểm cao nhất và điểm lần gần nhất.</span>
            </div>
          </div>
        </div>
      `
      : `
        <div class="lrm-detail-section">
          <div class="lrm-detail-section-head">
            <span>🎯 Bài ôn cuối bài</span>
            <span class="lrm-legend-chip is-no-review">${escHtml(revMeta.icon)} ${escHtml(revMeta.label)}</span>
          </div>
          <div class="lrm-detail-no-review-box">
            ${lesson.review_config_status === 'draft'
              ? `Bài này đã soạn ${Number(lesson.review_questions_count || 0)} câu nhưng đang ở trạng thái <strong>Bản nháp</strong> (chưa xuất bản cho học viên). Học viên không bị tính chậm cho bài này.`
              : 'Bài này chưa có bài ôn cuối bài nên học viên chưa có phần bài ôn để làm (không tính là chậm tiến độ).'}
          </div>
        </div>
      `;

    const quizScoreText = cell.quiz_done
      ? `${Number(cell.quiz_highest_score || 0)}% (${cell.quiz_passed ? 'Đạt' : 'Chưa đạt'} · Ngưỡng ≥ ${Number(lesson.quiz_pass_score || 80)}%)`
      : `Chưa làm Quiz (Ngưỡng ≥ ${Number(lesson.quiz_pass_score || 80)}%)`;

    const quizBlockHtml = `
      <div class="lrm-detail-section">
        <div class="lrm-detail-section-head">
          <span>📝 Quiz từ vựng &amp; Học từ mới</span>
          <span class="lrm-legend-chip ${escHtml(quizMeta.cssClass)}">${escHtml(quizMeta.icon)} ${escHtml(quizMeta.label)}</span>
        </div>
        <div class="lrm-detail-grid">
          <div class="lrm-detail-item">
            <span class="lrm-detail-k">Điểm Quiz từ vựng cao nhất</span>
            <strong class="lrm-detail-v">${escHtml(quizScoreText)}</strong>
          </div>
          <div class="lrm-detail-item">
            <span class="lrm-detail-k">Tiến độ học từ mới</span>
            <strong class="lrm-detail-v">${Number(cell.words_learned_count || 0)}/${Number(cell.total_words_count || lesson.total_words || 0)} từ${cell.is_vocab_completed ? ' · Đã xong từ mới' : ''}</strong>
          </div>
          <div class="lrm-detail-item">
            <span class="lrm-detail-k">Thời điểm đạt Quiz</span>
            <strong class="lrm-detail-v">${escHtml(cell.quiz_passed ? formatFullDateTime(cell.quiz_completed_at) : 'Chưa đạt')}</strong>
          </div>
          <div class="lrm-detail-item">
            <span class="lrm-detail-k">Lần học gần nhất</span>
            <strong class="lrm-detail-v">${escHtml(formatFullDateTime(cell.last_studied_at))}</strong>
          </div>
        </div>
      </div>
    `;

    const translationReviewSlotHtml = (lesson.has_lesson_review && cell.review_done)
      ? `
        <div class="lrm-detail-section" id="lrm-trans-review-section">
          <div class="lrm-detail-section-head">
            <span>🌐 Câu dịch trong bài ôn &amp; AI rà soát (Cách B)</span>
          </div>
          <div id="lrm-trans-review-body" class="lrm-detail-note">⏳ Đang tải các câu dịch học viên đã làm...</div>
        </div>
      `
      : '';

    bodyEl.innerHTML = `
      ${cell.is_behind_cell ? '<div class="lrm-detail-status-row"><span class="lrm-chip-behind">⚠️ Chậm tiến độ bài ôn của lớp</span></div>' : ''}
      ${reviewBlockHtml}
      ${translationReviewSlotHtml}
      ${quizBlockHtml}
    `;

    modal.classList.add('active');

    if (lesson.has_lesson_review && cell.review_done) {
      void loadLessonReviewTranslationsPanel(student.student_id, lesson.id);
    }
  }

  async function loadLessonReviewTranslationsPanel(studentId, lessonId) {
    const host = el('lrm-trans-review-body');
    if (!host) return;
    if (!window.Admin || typeof window.Admin.adminGetStudentLessonReviewDetail !== 'function') {
      host.textContent = 'Chức năng xem chi tiết câu dịch bài ôn chưa được nạp.';
      return;
    }

    host.textContent = '⏳ Đang tải các câu dịch học viên đã làm...';
    try {
      const detail = await window.Admin.adminGetStudentLessonReviewDetail(studentId, lessonId);
      if (!detail || !detail.has_submission) {
        host.textContent = 'Học viên chưa có dữ liệu câu trả lời cho bài ôn này.';
        return;
      }

      const allItems = Array.isArray(detail.items) ? detail.items : [];
      const transItems = allItems.filter(it => it && it.question_type === 'translation');
      if (transItems.length === 0) {
        host.textContent = 'Bài ôn này không có câu hỏi dịch nghĩa nào.';
        return;
      }

      const answeredTrans = transItems.filter(it => {
        const resp = (it.student_response && typeof it.student_response === 'object') ? it.student_response : {};
        return typeof resp.text === 'string' && resp.text.trim().length > 0;
      });
      const targetAiItems = answeredTrans.filter(it => !it.is_correct || Number(it.xp_earned || 0) < Number(it.reward_xp || 5));
      const aiItemsToReview = targetAiItems.length > 0 ? targetAiItems : answeredTrans;

      host.innerHTML = `
        ${aiItemsToReview.length > 0 ? `
          <div class="ai-review-toolbar" style="margin-bottom: 10px;">
            <div class="ai-review-toolbar-info">
              <strong>🤖 AI rà soát câu dịch bài ôn (${aiItemsToReview.length} câu)</strong>
              <span class="ai-review-toolbar-sub">AI chấm gợi ý để giáo viên kiểm tra và bấm Lưu duyệt điểm.</span>
            </div>
            <div class="ai-review-toolbar-actions">
              <button type="button" id="btn-lrm-ai-review" class="btn btn-outline btn-sm ai-review-trigger-btn">
                🤖 AI rà soát câu dịch
              </button>
              <button type="button" id="btn-lrm-ai-apply-all" class="btn btn-primary btn-sm ai-review-apply-all-btn" style="display: none;">
                ✨ Áp dụng tất cả
              </button>
            </div>
          </div>
          <div id="lrm-ai-status" class="ai-review-status" aria-live="polite" style="display: none;"></div>
        ` : ''}

        <div id="lrm-trans-save-alert" class="alert" style="margin-bottom: 8px;"></div>

        <div class="lrm-trans-list">
          ${transItems.map(it => {
            const resp = (it.student_response && typeof it.student_response === 'object') ? it.student_response : {};
            const ans = (it.answer_payload && typeof it.answer_payload === 'object') ? it.answer_payload : {};
            const stText = (typeof resp.text === 'string' && resp.text.trim()) ? resp.text.trim() : 'Chưa trả lời';
            const accList = Array.isArray(ans.accepted_answers) ? ans.accepted_answers.filter(Boolean) : [];
            const maxXp = Math.max(0, Number(it.reward_xp || 5));
            const curXp = Math.max(0, Math.min(maxXp, Number(it.xp_earned || 0)));
            const curFb = cleanStr(it.teacher_feedback, '');
            const statusPill = it.is_correct
              ? `<span class="import-badge-pill is-highlight">✅ ${curXp}/${maxXp} XP</span>`
              : (curXp > 0
                ? `<span class="import-badge-pill is-warn">🌓 ${curXp}/${maxXp} XP</span>`
                : `<span class="import-badge-pill" style="background: var(--danger-bg); color: var(--danger); border-color: var(--danger-border);">❌ ${curXp}/${maxXp} XP</span>`);
            return `
              <div class="lrm-trans-card" data-lrm-qid="${escHtml(it.question_id)}" data-max-xp="${maxXp}">
                <div class="lrm-trans-card-head">
                  <strong>Câu ${Number(it.question_order || 1)} · Dịch nghĩa</strong>
                  ${statusPill}
                </div>
                <div class="lrm-trans-prompt">${escHtml(cleanStr(it.prompt_text, ''))}</div>
                <div class="lrm-trans-row"><span>Học viên dịch:</span> <strong class="tn-prewrap">${escHtml(stText)}</strong></div>
                ${accList.length > 0 ? `<div class="lrm-trans-row is-expected"><span>Đáp án chuẩn:</span> <span class="tn-prewrap">${escHtml(accList.join(' / '))}</span></div>` : ''}
                <div class="ai-suggest-slot" data-lrm-ai-qid="${escHtml(it.question_id)}"></div>
                <div class="lrm-trans-grade-inputs">
                  <label class="lrm-trans-xp-field">
                    <span>Điểm XP (0–${maxXp}):</span>
                    <input type="number" min="0" max="${maxXp}" step="1" class="form-control lrm-trans-xp-inp" value="${curXp}">
                  </label>
                  <label class="lrm-trans-fb-field">
                    <span>Ghi chú sửa lỗi (tùy chọn):</span>
                    <input type="text" maxlength="300" class="form-control lrm-trans-fb-inp" value="${escHtml(curFb)}" placeholder="VD: Đúng ý chính, chỉ nhầm lượng từ...">
                  </label>
                </div>
              </div>
            `;
          }).join('')}
        </div>

        <div class="lrm-trans-footer">
          <button type="button" id="btn-lrm-save-trans-grades" class="btn btn-primary" style="min-height: 44px;">
            💾 Lưu điểm duyệt bài ôn
          </button>
        </div>
      `;

      const aiBtn = el('btn-lrm-ai-review');
      const applyAllBtn = el('btn-lrm-ai-apply-all');
      const statusBox = el('lrm-ai-status');
      const saveBtn = el('btn-lrm-save-trans-grades');
      const saveAlert = el('lrm-trans-save-alert');
      let latestMap = new Map();

      function getVerdictMetaLrm(verdict) {
        if (verdict === 'exact_meaning') return { cls: 'is-exact', label: '✅ Đúng nghĩa tương đương' };
        if (verdict === 'nearly_correct') return { cls: 'is-nearly', label: '🌓 Gần đúng (sai nhẹ)' };
        if (verdict === 'partial') return { cls: 'is-partial', label: '🟡 Đúng một phần' };
        return { cls: 'is-wrong', label: '❌ Chưa đạt' };
      }

      function applyLrmSuggestion(qid, sug) {
        const card = host.querySelector(`.lrm-trans-card[data-lrm-qid="${qid}"]`);
        if (!card || !sug) return false;
        const xpInp = card.querySelector('.lrm-trans-xp-inp');
        const fbInp = card.querySelector('.lrm-trans-fb-inp');
        if (xpInp && Number.isFinite(Number(sug.suggested_points))) {
          xpInp.value = String(Math.round(Number(sug.suggested_points)));
        }
        if (fbInp && sug.reason_vi && !String(fbInp.value || '').trim()) {
          fbInp.value = sug.reason_vi;
        }
        const sugCard = card.querySelector('.ai-suggest-card');
        if (sugCard) sugCard.classList.add('is-applied');
        return true;
      }

      async function runLrmAiReview() {
        if (!aiBtn || aiItemsToReview.length === 0) return;
        const origTxt = aiBtn.textContent;
        aiBtn.disabled = true;
        aiBtn.textContent = '⏳ AI đang rà soát...';
        if (statusBox) {
          statusBox.style.display = 'block';
          statusBox.className = 'ai-review-status is-loading';
          statusBox.textContent = `⏳ Đang phân tích ${aiItemsToReview.length} câu dịch bài ôn...`;
        }
        try {
          const payloadItems = aiItemsToReview.map(it => {
            const qp = (it.question_payload && typeof it.question_payload === 'object') ? it.question_payload : {};
            const ans = (it.answer_payload && typeof it.answer_payload === 'object') ? it.answer_payload : {};
            const resp = (it.student_response && typeof it.student_response === 'object') ? it.student_response : {};
            return {
              question_id: it.question_id,
              prompt_text: cleanStr(it.prompt_text, ''),
              direction: qp.direction || 'vi_to_zh',
              accepted_answers: Array.isArray(ans.accepted_answers) ? ans.accepted_answers : [],
              student_answer: typeof resp.text === 'string' ? resp.text : '',
              max_points: Math.max(1, Number(it.reward_xp || 5))
            };
          });

          const res = await window.Admin.aiReviewTranslations({
            sourceScope: 'lesson_review',
            items: payloadItems
          });

          latestMap = new Map();
          const results = Array.isArray(res && res.results) ? res.results : [];
          results.forEach(sug => {
            if (!sug || !sug.question_id) return;
            latestMap.set(sug.question_id, sug);
            const slot = host.querySelector(`.ai-suggest-slot[data-lrm-ai-qid="${sug.question_id}"]`);
            if (!slot) return;
            const vm = getVerdictMetaLrm(sug.verdict);
            slot.textContent = '';

            const box = document.createElement('div');
            box.className = `ai-suggest-card ${vm.cls}`;

            const head = document.createElement('div');
            head.className = 'ai-suggest-head';

            const pill = document.createElement('span');
            pill.className = `ai-verdict-pill ${vm.cls}`;
            pill.textContent = vm.label;
            head.appendChild(pill);

            const pts = document.createElement('strong');
            pts.className = 'ai-suggest-pts';
            pts.textContent = `Gợi ý: ${sug.suggested_points}/${sug.max_points} XP`;
            head.appendChild(pts);

            if (sug.from_cache) {
              const cp = document.createElement('span');
              cp.className = 'ai-cache-pill';
              cp.textContent = '⚡ Từ bộ nhớ đệm (0 token)';
              head.appendChild(cp);
            }
            box.appendChild(head);

            const rDiv = document.createElement('div');
            rDiv.className = 'ai-suggest-reason';
            rDiv.textContent = `🤖 ${sug.reason_vi || 'Cần giáo viên kiểm tra thêm.'}`;
            box.appendChild(rDiv);

            const act = document.createElement('div');
            act.className = 'ai-suggest-actions';
            const btnApply = document.createElement('button');
            btnApply.type = 'button';
            btnApply.className = 'btn btn-outline btn-sm ai-suggest-apply-btn';
            btnApply.textContent = '✅ Áp dụng gợi ý';
            btnApply.addEventListener('click', () => {
              if (applyLrmSuggestion(sug.question_id, sug)) {
                btnApply.textContent = '✓ Đã điền (bấm Lưu bên dưới)';
              }
            });
            act.appendChild(btnApply);
            box.appendChild(act);
            slot.appendChild(box);
          });

          const stats = (res && res.stats) || {};
          if (statusBox) {
            statusBox.style.display = 'block';
            statusBox.className = 'ai-review-status is-success';
            statusBox.textContent = `✅ AI đã gợi ý ${results.length} câu (${Number(stats.cache_hits || 0)} từ bộ nhớ đệm · ${Number(stats.ai_called || 0)} gọi AI). Hãy bấm Áp dụng và Lưu duyệt điểm.`;
          }
          if (applyAllBtn && results.length > 0) applyAllBtn.style.display = 'inline-flex';
        } catch (aiErr) {
          console.error('Lỗi AI rà soát câu dịch bài ôn:', aiErr);
          if (statusBox) {
            statusBox.style.display = 'block';
            statusBox.className = 'ai-review-status is-error';
            statusBox.textContent = '';
            const sp = document.createElement('span');
            sp.textContent = `❌ ${aiErr && aiErr.message ? aiErr.message : 'Không gọi được AI lúc này.'}`;
            statusBox.appendChild(sp);
            const rt = document.createElement('button');
            rt.type = 'button';
            rt.className = 'btn btn-outline btn-sm';
            rt.style.marginLeft = '8px';
            rt.textContent = '🔄 Thử lại';
            rt.addEventListener('click', runLrmAiReview);
            statusBox.appendChild(rt);
          }
        } finally {
          aiBtn.disabled = false;
          aiBtn.textContent = origTxt;
        }
      }

      if (aiBtn) aiBtn.addEventListener('click', runLrmAiReview);
      if (applyAllBtn) {
        applyAllBtn.addEventListener('click', () => {
          let cnt = 0;
          latestMap.forEach((sug, qid) => {
            if (applyLrmSuggestion(qid, sug)) cnt += 1;
          });
          if (statusBox && cnt > 0) {
            statusBox.style.display = 'block';
            statusBox.className = 'ai-review-status is-success';
            statusBox.textContent = `✨ Đã điền gợi ý cho ${cnt} câu. Bấm "💾 Lưu điểm duyệt bài ôn" để chốt.`;
          }
        });
      }

      if (saveBtn) {
        saveBtn.addEventListener('click', async () => {
          const grades = [];
          host.querySelectorAll('.lrm-trans-card').forEach(card => {
            const qid = card.getAttribute('data-lrm-qid');
            const maxXp = Math.max(0, Number(card.getAttribute('data-max-xp') || 5));
            const xpInp = card.querySelector('.lrm-trans-xp-inp');
            const fbInp = card.querySelector('.lrm-trans-fb-inp');
            const valXp = Math.max(0, Math.min(maxXp, Math.round(Number(xpInp ? xpInp.value : 0) || 0)));
            grades.push({
              question_id: qid,
              xp_earned: valXp,
              is_correct: maxXp > 0 ? (valXp >= maxXp) : false,
              teacher_feedback: fbInp ? String(fbInp.value || '').trim() : ''
            });
          });

          const origHtml = saveBtn.textContent;
          saveBtn.disabled = true;
          saveBtn.textContent = '⏳ Đang lưu điểm...';
          try {
            const res = await window.Admin.adminGradeLessonReviewAnswers(studentId, lessonId, grades);
            if (saveAlert) {
              saveAlert.className = 'alert alert-success show';
              const xpTxt = (res && Number(res.xp_delta || 0) > 0) ? ` (+${Number(res.xp_delta)} XP cho học viên)` : '';
              saveAlert.textContent = `✅ Đã duyệt điểm bài ôn: ${Number((res && res.best_score_percent) || 0)}%${xpTxt}.`;
            }
            if (currentClassId) {
              await load(currentClassId);
            }
          } catch (saveErr) {
            console.error('Lỗi lưu điểm duyệt bài ôn:', saveErr);
            if (saveAlert) {
              saveAlert.className = 'alert alert-danger show';
              saveAlert.textContent = `❌ Chưa lưu được điểm duyệt bài ôn: ${saveErr && saveErr.message ? saveErr.message : 'Vui lòng thử lại.'}`;
            }
          } finally {
            saveBtn.disabled = false;
            saveBtn.textContent = origHtml;
          }
        });
      }
    } catch (err) {
      console.error('Lỗi tải chi tiết câu dịch bài ôn:', err);
      const code = String((err && err.code) || '');
      const msg = String((err && err.message) || '');
      host.textContent = '';
      const span = document.createElement('span');
      if (code === 'PGRST202' || msg.includes('admin_get_student_lesson_review_detail')) {
        span.textContent = '⚠️ Cần chạy file supabase/53_ai_translation_review_and_cache.sql trên Supabase SQL Editor để xem và duyệt câu dịch của bài ôn.';
      } else {
        span.textContent = '⚠️ Không tải được chi tiết câu dịch bài ôn.';
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'btn btn-outline btn-sm';
        retryBtn.style.marginLeft = '8px';
        retryBtn.textContent = '🔄 Thử lại';
        retryBtn.addEventListener('click', () => void loadLessonReviewTranslationsPanel(studentId, lessonId));
        host.appendChild(span);
        host.appendChild(retryBtn);
        return;
      }
      host.appendChild(span);
    }
  }

  function renderCellInnerHtml(cell, lesson) {
    const revMeta = getReviewCellMeta(cell, lesson);
    const quizMeta = getQuizCellMeta(cell);

    if (displayMode === 'quiz') {
      return {
        cssClass: quizMeta.cssClass,
        ariaLabel: `Quiz từ vựng: ${quizMeta.label} ${quizMeta.shortLine}`,
        html: `
          <span class="lrm-cell-main"><span aria-hidden="true">${escHtml(quizMeta.icon)}</span> ${escHtml(quizMeta.shortLine)}</span>
          ${quizMeta.subLine ? `<span class="lrm-cell-sub">${escHtml(quizMeta.subLine)}</span>` : ''}
        `
      };
    }

    const quizChipHtml = (cell && cell.quiz_done)
      ? `<span class="lrm-cell-quiz-chip ${cell.quiz_passed ? 'is-pass' : ''}">Quiz ${Number(cell.quiz_highest_score || 0)}%</span>`
      : (displayMode === 'both' ? '<span class="lrm-cell-quiz-chip is-muted">Chưa Quiz</span>' : '');

    return {
      cssClass: revMeta.cssClass,
      ariaLabel: `Bài ôn: ${revMeta.label} ${revMeta.shortLine}${cell && cell.quiz_done ? `, Quiz ${Number(cell.quiz_highest_score || 0)}%` : ''}`,
      html: `
        <span class="lrm-cell-main"><span aria-hidden="true">${escHtml(revMeta.icon)}</span> ${escHtml(revMeta.shortLine)}</span>
        ${revMeta.subLine ? `<span class="lrm-cell-sub">${escHtml(revMeta.subLine)}</span>` : ''}
        ${quizChipHtml}
      `
    };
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

    const totCnt = Number((matrixData.summary && matrixData.summary.total_students) || students.length || 0);

    const headCols = visibleLessons.map(l => {
      const isQuizOnly = displayMode === 'quiz';
      let colTypeTag = '';
      if (isQuizOnly) {
        colTypeTag = '<span class="lrm-col-src-tag is-quiz">📝 Quiz</span>';
      } else if (l.has_lesson_review) {
        colTypeTag = `<span class="lrm-col-src-tag is-review" title="${Number(l.review_questions_count || 0)} câu · Ngưỡng ≥ ${Number(l.review_pass_score || 60)}%">🎯 Ôn</span>`;
      } else if (l.review_config_status === 'draft') {
        colTypeTag = `<span class="lrm-col-src-tag is-draft" title="Đã soạn ${Number(l.review_questions_count || 0)} câu nhưng chưa xuất bản">📝 Nháp</span>`;
      } else {
        colTypeTag = '<span class="lrm-col-src-tag is-none">⊘ Chưa có bài ôn</span>';
      }

      const rateVal = isQuizOnly
        ? Number(l.quiz_done_rate || 0)
        : (l.has_lesson_review ? Number(l.review_done_rate || 0) : null);
      const doneCnt = isQuizOnly
        ? Number(l.quiz_done_count || 0)
        : Number(l.review_done_count || 0);

      const barHtml = rateVal !== null
        ? `
          <div class="lrm-col-rate-bar" title="${isQuizOnly ? 'Đã làm Quiz' : 'Đã làm bài ôn'}: ${doneCnt}/${totCnt} HV (${rateVal}%)">
            <div class="lrm-col-rate-fill ${isQuizOnly ? 'is-quiz-fill' : ''}" style="width: ${Math.min(100, Math.max(0, rateVal))}%;"></div>
          </div>
          <div class="lrm-col-rate-text">${rateVal}% (${doneCnt}/${totCnt})</div>
        `
        : '<div class="lrm-col-rate-text is-muted">Chưa có bài ôn</div>';

      return `
        <th class="lrm-col-lesson ${l.is_current ? 'is-current-col' : ''} ${(!l.has_lesson_review && !isQuizOnly) ? 'is-no-review-col' : ''}">
          <div class="lrm-col-head-top">
            <span class="lrm-col-order">Bài ${Number(l.order_index)}</span>
            ${l.is_current ? '<span class="lrm-col-cur-tag">Hiện tại</span>' : ''}
          </div>
          <div class="lrm-col-tag-row">${colTypeTag}</div>
          <div class="lrm-col-title" title="${escHtml(l.title_zh)} ${escHtml(l.title_vi)}">${escHtml(l.title_zh)}</div>
          ${barHtml}
        </th>
      `;
    }).join('');

    const bodyRows = students.map(st => {
      const name = cleanStr(st.display_name || st.username, 'Học viên');
      const uname = cleanStr(st.username, '');
      const cells = st.cells || {};
      const reviewableCnt = Number(st.reviewable_lessons_count ?? (matrixData.summary && matrixData.summary.opened_reviewable_lessons_count) ?? 0);
      const revDone = Number(st.review_done_count || 0);
      const quizDone = Number(st.quiz_done_count || 0);
      const totalOpened = Number((matrixData.summary && matrixData.summary.total_opened_lessons) || visibleLessons.length);

      const ratioText = displayMode === 'quiz'
        ? `Quiz ${quizDone}/${totalOpened} bài`
        : (reviewableCnt > 0 ? `Ôn ${revDone}/${reviewableCnt} bài` : 'Chưa có bài ôn');

      const tdCells = visibleLessons.map(l => {
        const c = cells[l.id] || null;
        const rendered = renderCellInnerHtml(c, l);
        return `
          <td class="lrm-cell-td ${(!l.has_lesson_review && displayMode !== 'quiz') ? 'is-no-review-td' : ''}">
            <button
              type="button"
              class="lrm-cell-btn ${escHtml(rendered.cssClass)}"
              data-student-id="${escHtml(st.student_id)}"
              data-lesson-id="${escHtml(l.id)}"
              aria-label="${escHtml(name)} - Bài ${Number(l.order_index)}: ${escHtml(rendered.ariaLabel)}"
            >
              ${rendered.html}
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
              <span>· ${escHtml(ratioText)}</span>
            </div>
            ${st.is_behind ? `<div class="lrm-stu-behind-tag">⚠️ Chậm ${Number(st.behind_count)} bài ôn</div>` : ''}
          </th>
          ${tdCells}
        </tr>
      `;
    }).join('');

    // Dòng tổng kết dưới mỗi cột (tổng học viên đã làm trên toàn bộ HV active của lớp)
    const footCols = visibleLessons.map(l => {
      if (displayMode === 'quiz') {
        return `<td class="lrm-foot-td"><strong>${Number(l.quiz_done_count || 0)}/${totCnt}</strong><span>đã Quiz</span></td>`;
      }
      if (displayMode === 'both') {
        const revLine = l.has_lesson_review
          ? `<strong>Ôn: ${Number(l.review_done_count || 0)}/${totCnt}</strong>`
          : '<span class="lrm-foot-muted">Chưa có ôn</span>';
        const qLine = `<span>Quiz: ${Number(l.quiz_done_count || 0)}/${totCnt}</span>`;
        return `<td class="lrm-foot-td">${revLine}${qLine}</td>`;
      }
      if (!l.has_lesson_review) {
        return '<td class="lrm-foot-td"><span class="lrm-foot-muted">—</span></td>';
      }
      return `<td class="lrm-foot-td"><strong>${Number(l.review_done_count || 0)}/${totCnt}</strong><span>đã làm ôn</span></td>`;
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
          <tfoot>
            <tr class="lrm-foot-row">
              <th scope="row" class="lrm-sticky-student lrm-sticky-foot">Tổng kết lớp (${totCnt} HV)</th>
              ${footCols}
            </tr>
          </tfoot>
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
      const reviewableCnt = Number(st.reviewable_lessons_count ?? (matrixData.summary && matrixData.summary.opened_reviewable_lessons_count) ?? 0);
      const revDone = Number(st.review_done_count || 0);
      const quizDone = Number(st.quiz_done_count || 0);

      const pct = displayMode === 'quiz'
        ? (totalOpened > 0 ? Math.min(100, Math.round((quizDone / totalOpened) * 100)) : 0)
        : (reviewableCnt > 0 ? Math.min(100, Math.round((revDone / reviewableCnt) * 100)) : 0);

      const ratioLabel = displayMode === 'quiz'
        ? `Quiz ${quizDone}/${totalOpened} bài (${pct}%)`
        : (reviewableCnt > 0 ? `${revDone}/${reviewableCnt} bài ôn (${pct}%)` : 'Chưa có bài ôn');

      const pillsHtml = visibleLessons.map(l => {
        const c = cells[l.id] || null;
        const revMeta = getReviewCellMeta(c, l);
        const quizMeta = getQuizCellMeta(c);
        const pillCls = displayMode === 'quiz' ? quizMeta.cssClass : revMeta.cssClass;
        const mainTxt = displayMode === 'quiz'
          ? `${quizMeta.icon} ${quizMeta.shortLine}`
          : `${revMeta.icon} ${revMeta.shortLine}`;
        const quizSub = (displayMode !== 'quiz' && c && c.quiz_done)
          ? `<span class="lrm-card-pill-quiz">Quiz ${Number(c.quiz_highest_score || 0)}%</span>`
          : '';
        return `
          <button
            type="button"
            class="lrm-card-pill ${escHtml(pillCls)}"
            data-student-id="${escHtml(st.student_id)}"
            data-lesson-id="${escHtml(l.id)}"
            aria-label="Bài ${Number(l.order_index)}: ${escHtml(displayMode === 'quiz' ? quizMeta.label : revMeta.label)}"
          >
            <span class="lrm-card-pill-b">B${Number(l.order_index)}</span>
            <span class="lrm-card-pill-st">${escHtml(mainTxt)}</span>
            ${quizSub}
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
              <span class="lrm-student-card-ratio">${escHtml(ratioLabel)}</span>
              ${st.is_behind ? `<span class="lrm-chip-behind">⚠️ Chậm ${Number(st.behind_count)} bài ôn</span>` : ''}
            </div>
          </div>
          <div class="lrm-col-rate-bar" style="margin: 8px 0 10px;">
            <div class="lrm-col-rate-fill ${displayMode === 'quiz' ? 'is-quiz-fill' : ''}" style="width: ${pct}%;"></div>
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
    renderLegend();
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

  function buildCsvLines(data, visibleLessons, students) {
    const csvEsc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const reviewableTotal = Number((data.summary && data.summary.opened_reviewable_lessons_count) || 0);
    const openedTotal = Number((data.summary && data.summary.total_opened_lessons) || visibleLessons.length);

    const lessonHeaders = [];
    visibleLessons.forEach(l => {
      const prefix = `Bài ${Number(l.order_index)}: ${cleanStr(l.title_zh)}`;
      lessonHeaders.push(`${prefix} (Bài ôn)`);
      lessonHeaders.push(`${prefix} (Quiz từ vựng)`);
    });

    const headers = [
      'Họ và tên',
      'Username',
      'Bài ôn đã làm',
      'Tổng bài có bài ôn',
      'Số bài ôn bị chậm',
      'Quiz từ vựng đã làm',
      'Tổng bài đã mở',
      ...lessonHeaders
    ];

    const rows = students.map(st => {
      const cells = st.cells || {};
      const perLessonVals = [];
      visibleLessons.forEach(l => {
        const c = cells[l.id] || null;
        perLessonVals.push(getReviewCellMeta(c, l).csvLabel);
        perLessonVals.push(getQuizCellMeta(c).csvLabel);
      });
      return [
        cleanStr(st.display_name || st.username, 'Học viên'),
        cleanStr(st.username, ''),
        Number(st.review_done_count || 0),
        reviewableTotal,
        Number(st.behind_count || 0),
        Number(st.quiz_done_count || 0),
        openedTotal,
        ...perLessonVals
      ].map(csvEsc).join(',');
    });

    return [headers.map(csvEsc).join(','), ...rows];
  }

  function exportMatrixCsv() {
    if (!matrixData || !Array.isArray(matrixData.students) || matrixData.students.length === 0) {
      showAlert('Chưa có dữ liệu học viên để xuất CSV.', 'warning');
      return;
    }
    const visibleLessons = getVisibleLessons();
    const students = getFilteredAndSortedStudents(visibleLessons);
    const lines = buildCsvLines(matrixData, visibleLessons, students);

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
    const displaySel = el('lrm-filter-display');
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
    if (displaySel) {
      displaySel.addEventListener('change', () => {
        displayMode = displaySel.value || 'review';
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
      const raw = await window.Admin.getClassLessonReviewMatrix(classId);
      matrixData = normalizeMatrixData(raw);
      syncLessonDropdowns();
      renderAll();
    } catch (err) {
      console.error('Lỗi tải ma trận tiến độ bài ôn:', err);
      const isMissingRpc = err && (err.code === 'PGRST202' || (err.message && err.message.includes('Could not find the function')));
      const msg = isMissingRpc
        ? 'Chưa chạy file SQL Migration 49 (get_class_lesson_review_matrix) trên Supabase.'
        : ((err && err.message) ? err.message : 'Không tải được ma trận tiến độ bài ôn.');
      showAlert(msg, 'danger', () => load(classId));
      if (host) {
        host.innerHTML = `<div class="lrm-empty-box" style="color: var(--danger);">❌ ${escHtml(msg)}</div>`;
      }
    }
  }

  return {
    load,
    normalizeMatrixData,
    getReviewCellMeta,
    getQuizCellMeta,
    buildCsvLines
  };
})();
