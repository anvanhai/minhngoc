/**
 * MODULE TRÌNH SOẠN & THỐNG KÊ / CHẤM TAY BÀI TẬP TỰ SOẠN (GIÁO VIÊN / ADMIN)
 * Tích hợp với modal #modal-create-assignment và #modal-view-submissions trên admin/class-detail.html
 */
window.AdminCustomAssignment = (function () {
  'use strict';

  function S() {
    return window.CustomAssignmentShared;
  }

  let state = {
    classId: null,
    lessons: [],
    onSavedCallback: null,
    editingAssignmentId: null,
    draftAssignmentId: null,
    questionsLocked: false,
    attemptCount: 0,
    alreadyPublished: false,
    step: 1,
    questions: [],
    collapsedSet: new WeakSet(),
    sessionUploadedPaths: new Set(),
    pendingDeletePaths: new Set(),
    dictAudioUrlMap: new Map()
  };

  const dictUploadTasks = new WeakMap(); // questionObj -> { pct, cancelFn, errorMsg, warningMsg, fileName }

  function isAudioPathUsedElsewhere(audioPath, excludeQuestion = null) {
    if (!audioPath) return false;
    return state.questions.some(q => q !== excludeQuestion && q && q.question_type === 'dictation' && q.question_payload && q.question_payload.audio_path === audioPath);
  }

  async function releaseRemovedDictationPath(audioPath, excludeQuestion = null) {
    if (!audioPath || isAudioPathUsedElsewhere(audioPath, excludeQuestion)) return;
    if (state.sessionUploadedPaths.has(audioPath)) {
      state.sessionUploadedPaths.delete(audioPath);
      try {
        if (window.Admin && typeof window.Admin.deleteDictationAudioPaths === 'function') {
          await window.Admin.deleteDictationAudioPaths([audioPath]);
        }
      } catch (e) {
        console.warn('Không xóa được file audio nháp trên Storage:', e);
      }
    } else {
      state.pendingDeletePaths.add(audioPath);
    }
  }

  async function cleanupUnsavedAudio() {
    // Hủy mọi upload đang chạy
    state.questions.forEach(q => {
      const task = dictUploadTasks.get(q);
      if (task && typeof task.cancelFn === 'function') {
        try { task.cancelFn(); } catch (_) {}
      }
    });
    if (state.sessionUploadedPaths.size > 0 && window.Admin && typeof window.Admin.deleteDictationAudioPaths === 'function') {
      const paths = Array.from(state.sessionUploadedPaths);
      state.sessionUploadedPaths.clear();
      try {
        await window.Admin.deleteDictationAudioPaths(paths);
      } catch (e) {
        console.warn('Không dọn được audio chưa lưu:', e);
      }
    }
    state.pendingDeletePaths.clear();
  }

  function probeAudioFileForDictation(file) {
    const shared = S();
    return new Promise((resolve, reject) => {
      if (!file) {
        reject(new Error('Không tìm thấy file âm thanh.'));
        return;
      }
      const name = file.name || 'audio.mp3';
      const ext = (name.split('.').pop() || '').toLowerCase();
      if (!shared.DICTATION_ALLOWED_EXTS.includes(ext)) {
        reject(new Error(`File "${name}": Chỉ hỗ trợ mp3, m4a, wav, aac, ogg hoặc webm.`));
        return;
      }
      if (file.size > shared.LIMITS.DICTATION_MAX_FILE_BYTES) {
        reject(new Error(`File "${name}" (${(file.size / (1024 * 1024)).toFixed(2)}MB) vượt quá giới hạn tối đa 5MB.`));
        return;
      }

      const objUrl = URL.createObjectURL(file);
      const audio = new Audio();
      let settled = false;
      const done = (err, durationSec = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { audio.src = ''; } catch (_) {}
        URL.revokeObjectURL(objUrl);
        if (err) {
          reject(err);
          return;
        }
        resolve({
          file,
          name,
          ext,
          durationSec: durationSec !== null ? Math.round(durationSec * 100) / 100 : null,
          isSafariWarn: shared.DICTATION_SAFARI_WARN_EXTS.includes(ext)
        });
      };

      const timer = setTimeout(() => {
        done(new Error(`Không đọc được thời lượng file "${name}". Vui lòng kiểm tra file âm thanh hợp lệ.`));
      }, 10000);

      audio.preload = 'metadata';
      audio.onloadedmetadata = () => {
        const dur = Number(audio.duration);
        if (!Number.isFinite(dur) || dur <= 0) {
          done(new Error(`File "${name}" không có dữ liệu âm thanh hợp lệ.`));
          return;
        }
        done(null, dur);
      };
      audio.onerror = () => {
        done(new Error(`Trình duyệt không giải mã được file "${name}". Hãy thử định dạng MP3 hoặc M4A.`));
      };
      audio.src = objUrl;
    });
  }

  let qObserver = null;
  let activeNavIdx = 0;
  let scrollTrackBound = false;
  let scrollTrackRaf = null;

  function isQuestionCollapsed(q) {
    return Boolean(q && typeof q === 'object' && state.collapsedSet.has(q));
  }

  function setQuestionCollapsed(q, collapsed) {
    if (!q || typeof q !== 'object') return;
    if (collapsed) state.collapsedSet.add(q);
    else state.collapsedSet.delete(q);
  }

  // State của modal sinh nhanh từ vựng
  let genState = {
    mode: 'warehouse', // 'warehouse' | 'lesson'
    page: 1,
    pageSize: 15,
    totalPages: 1,
    currentRows: [],
    selectedMap: new Map(), // id -> vocab row
    generatedDrafts: [],
    debounceTimer: null
  };

  function el(id) {
    return document.getElementById(id);
  }

  function getDueDatePicker() {
    return window.__assignDueDatePicker || null;
  }

  function setAssignDueDateValue(isoStr) {
    const picker = getDueDatePicker();
    if (picker) {
      if (isoStr) picker.setIso(isoStr, { emit: true });
      else picker.setDefaultFuture({ emit: true });
      return;
    }
    const hidden = el('assign-due-date');
    if (hidden) {
      hidden.value = window.DateTimeVN
        ? (isoStr ? window.DateTimeVN.toServerIso(isoStr) : window.DateTimeVN.getDefaultFutureDeadlineIso())
        : (isoStr || '');
    }
  }

  function showModalAlert(msg, type = 'danger') {
    const box = el('assign-modal-alert');
    if (!box) return;
    if (!msg) {
      box.className = 'alert';
      box.textContent = '';
      return;
    }
    box.className = `alert alert-${type} show`;
    box.textContent = msg;
  }

  function updateCountsHeader() {
    const qEl = el('ca-total-q');
    const pEl = el('ca-total-pts');
    const totalPts = state.questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
    if (qEl) qEl.textContent = String(state.questions.length);
    if (pEl) pEl.textContent = String(Math.round(totalPts * 100) / 100);
  }

  function readSettingsFromDom() {
    const timeRaw = el('ca-set-time-limit') ? el('ca-set-time-limit').value.trim() : '';
    const maxAttRaw = el('ca-set-max-attempts') ? el('ca-set-max-attempts').value.trim() : '';
    return {
      shuffle_questions: Boolean(el('ca-set-shuffle-q') && el('ca-set-shuffle-q').checked),
      shuffle_options: Boolean(el('ca-set-shuffle-opt') && el('ca-set-shuffle-opt').checked),
      time_limit_minutes: timeRaw === '' ? null : parseInt(timeRaw, 10),
      max_attempts: maxAttRaw === '' ? null : parseInt(maxAttRaw, 10),
      pass_score_percent: parseInt((el('ca-set-pass-score') && el('ca-set-pass-score').value) || '60', 10),
      answer_reveal_mode: (el('ca-set-reveal-mode') && el('ca-set-reveal-mode').value) || 'after_submit'
    };
  }

  function writeSettingsToDom(settings = {}) {
    if (el('ca-set-shuffle-q')) el('ca-set-shuffle-q').checked = Boolean(settings.shuffle_questions);
    if (el('ca-set-shuffle-opt')) el('ca-set-shuffle-opt').checked = Boolean(settings.shuffle_options);
    if (el('ca-set-time-limit')) {
      el('ca-set-time-limit').value = (settings.time_limit_minutes !== null && settings.time_limit_minutes !== undefined)
        ? String(settings.time_limit_minutes)
        : '';
    }
    if (el('ca-set-max-attempts')) {
      el('ca-set-max-attempts').value = (settings.max_attempts !== null && settings.max_attempts !== undefined)
        ? String(settings.max_attempts)
        : '';
    }
    if (el('ca-set-pass-score')) {
      el('ca-set-pass-score').value = String(settings.pass_score_percent ?? 60);
      el('ca-set-pass-score').disabled = state.questionsLocked;
    }
    if (el('ca-set-reveal-mode')) {
      el('ca-set-reveal-mode').value = settings.answer_reveal_mode || 'after_submit';
    }
  }

  function setModeActive(isCustom) {
    const card = el('modal-create-assignment-card');
    const stepper = el('custom-wizard-stepper');
    const step1Next = el('custom-step1-next-bar');
    const oldFooter = el('assign-old-footer-actions');
    const caFooter = el('ca-footer-actions');
    const step1General = el('ca-step1-general-wrap');
    const s2 = el('custom-wizard-step-2');
    const s3 = el('custom-wizard-step-3');
    const s4 = el('custom-wizard-step-4');
    const modalBody = el('ca-modal-body');

    if (card) {
      card.style.maxWidth = '';
      card.style.width = '';
      card.classList.toggle('is-custom-mode', Boolean(isCustom));
    }
    if (stepper) stepper.style.display = isCustom ? 'flex' : 'none';
    if (step1Next) step1Next.style.display = isCustom ? 'flex' : 'none';
    if (oldFooter) oldFooter.style.display = isCustom ? 'none' : 'flex';
    if (caFooter) caFooter.style.display = isCustom ? 'flex' : 'none';

    if (!isCustom) {
      disconnectNavObserver();
      if (modalBody) {
        modalBody.classList.remove('is-step-2');
        modalBody.scrollTop = 0;
      }
      if (step1General) step1General.style.display = 'block';
      if (s2) s2.style.display = 'none';
      if (s3) s3.style.display = 'none';
      if (s4) s4.style.display = 'none';
      if (el('custom-locked-banner')) el('custom-locked-banner').style.display = 'none';
    } else {
      goToStep(state.step || 1);
    }
  }

  function goToStep(stepNum) {
    const prevStep = state.step;
    state.step = Math.max(1, Math.min(4, stepNum));
    const step1General = el('ca-step1-general-wrap');
    const step1Next = el('custom-step1-next-bar');
    const s2 = el('custom-wizard-step-2');
    const s3 = el('custom-wizard-step-3');
    const s4 = el('custom-wizard-step-4');
    const modalBody = el('ca-modal-body');

    if (step1General) step1General.style.display = state.step === 1 ? 'block' : 'none';
    if (step1Next) step1Next.style.display = state.step === 1 ? 'flex' : 'none';
    if (s2) s2.style.display = state.step === 2 ? 'block' : 'none';
    if (s3) s3.style.display = state.step === 3 ? 'block' : 'none';
    if (s4) s4.style.display = state.step === 4 ? 'block' : 'none';

    if (modalBody) {
      modalBody.classList.toggle('is-step-2', state.step === 2);
      if (prevStep !== state.step) {
        modalBody.scrollTop = 0;
      }
    }

    document.querySelectorAll('.ca-step-btn').forEach(btn => {
      const s = parseInt(btn.getAttribute('data-step'), 10);
      btn.classList.toggle('is-active', s === state.step);
      btn.classList.toggle('is-done', s < state.step);
    });

    const prevBtn = el('btn-ca-prev-step');
    const nextBtn = el('btn-ca-next-step');
    const draftBtn = el('btn-ca-save-draft');
    const pubBtn = el('btn-ca-publish');

    if (prevBtn) prevBtn.style.display = state.step > 1 ? 'inline-flex' : 'none';
    if (nextBtn) nextBtn.style.display = state.step < 4 ? 'inline-flex' : 'none';
    if (draftBtn) {
      draftBtn.style.display = (state.questionsLocked && state.alreadyPublished) ? 'none' : 'inline-flex';
    }
    if (pubBtn) {
      pubBtn.textContent = (state.editingAssignmentId && state.alreadyPublished) ? '💾 Lưu cập nhật' : '🚀 Giao ngay cho lớp';
    }

    if (state.step === 2) {
      renderQuestionsBuilder();
    } else {
      disconnectNavObserver();
      if (state.step === 4) {
        renderStep4SummaryAndValidation();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // RENDER & CHỈNH SỬA DANH SÁCH CÂU HỎI (BƯỚC 2)
  // ---------------------------------------------------------------------------
  function buildQuestionSummaryLine(q) {
    const shared = S();
    const tMeta = shared.QUESTION_TYPES[q.question_type] || { icon: '❓', shortLabel: q.question_type };
    const prompt = shared.escapeHtml(shared.safeStr(q.prompt_text, '(Chưa nhập đề bài)'));
    return `${tMeta.icon} [${tMeta.shortLabel}] ${prompt}`;
  }

  function renderMcqEditorBody(q, idx) {
    const shared = S();
    const qp = q.question_payload || {};
    const ap = q.answer_payload || {};
    const options = Array.isArray(qp.options) ? qp.options : [];
    const correctSet = new Set(Array.isArray(ap.correct_option_ids) ? ap.correct_option_ids : []);
    const allowMultiple = Boolean(qp.allow_multiple);
    const inputType = allowMultiple ? 'checkbox' : 'radio';
    const disabledAttr = state.questionsLocked ? 'disabled' : '';

    return `
      <div style="margin-bottom: 10px;">
        <label style="display: inline-flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer;">
          <input type="checkbox" class="ca-mcq-multi" data-idx="${idx}" ${allowMultiple ? 'checked' : ''} ${disabledAttr}>
          Cho phép chọn nhiều đáp án đúng
        </label>
      </div>
      <div style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 8px;">
        ${options.map((opt, oi) => `
          <div class="ca-mcq-opt-row">
            <input type="${inputType}" name="ca_mcq_correct_${idx}" class="ca-mcq-correct" data-idx="${idx}" data-opt-id="${shared.escapeHtml(opt.id)}" ${correctSet.has(opt.id) ? 'checked' : ''} ${disabledAttr} title="Đánh dấu đáp án đúng" style="width: 18px; height: 18px; flex-shrink: 0;">
            <span style="font-weight: 700; min-width: 20px; color: var(--primary); flex-shrink: 0;">${String.fromCharCode(65 + oi)}.</span>
            <input type="text" class="form-control ca-mcq-opt-text" data-idx="${idx}" data-oi="${oi}" value="${shared.escapeHtml(opt.text)}" placeholder="Nội dung lựa chọn ${String.fromCharCode(65 + oi)}" maxlength="${shared.LIMITS.OPTION}" ${disabledAttr}>
            ${(!state.questionsLocked && options.length > 2) ? `<button type="button" class="btn btn-outline btn-sm ca-mcq-del-opt" data-idx="${idx}" data-oi="${oi}" style="color: var(--danger); padding: 4px 10px; min-height: 36px; min-width: 36px; flex-shrink: 0;">&times;</button>` : ''}
          </div>
        `).join('')}
      </div>
      ${(!state.questionsLocked && options.length < 6) ? `
        <button type="button" class="btn btn-outline btn-sm ca-mcq-add-opt" data-idx="${idx}" style="font-size: 12px;">➕ Thêm lựa chọn (${options.length}/6)</button>
      ` : ''}
    `;
  }

  function renderTrueFalseEditorBody(q, idx) {
    const ap = q.answer_payload || {};
    const isTrue = ap.correct_boolean !== false;
    const disabledAttr = state.questionsLocked ? 'disabled' : '';
    return `
      <div style="display: flex; gap: 12px; flex-wrap: wrap;">
        <label style="display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border: 1px solid var(--border-color); border-radius: var(--radius-sm); cursor: pointer;">
          <input type="radio" name="ca_tf_${idx}" class="ca-tf-radio" data-idx="${idx}" value="true" ${isTrue ? 'checked' : ''} ${disabledAttr}>
          <strong>✅ Đúng</strong>
        </label>
        <label style="display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border: 1px solid var(--border-color); border-radius: var(--radius-sm); cursor: pointer;">
          <input type="radio" name="ca_tf_${idx}" class="ca-tf-radio" data-idx="${idx}" value="false" ${!isTrue ? 'checked' : ''} ${disabledAttr}>
          <strong>❌ Sai</strong>
        </label>
      </div>
    `;
  }

  function syncFillBlanksArray(q) {
    const shared = S();
    const blankCount = Math.max(0, Math.min(shared.LIMITS.MAX_BLANKS, shared.countBlanksInPrompt(q.prompt_text)));
    if (!q.answer_payload) q.answer_payload = { blanks: [] };
    if (!Array.isArray(q.answer_payload.blanks)) q.answer_payload.blanks = [];
    while (q.answer_payload.blanks.length < blankCount) {
      q.answer_payload.blanks.push({ accepted: [] });
    }
    if (q.answer_payload.blanks.length > blankCount && blankCount > 0) {
      q.answer_payload.blanks = q.answer_payload.blanks.slice(0, blankCount);
    }
    if (!q.question_payload) q.question_payload = {};
    q.question_payload.blank_count = blankCount;
  }

  function renderFillBlankEditorBody(q, idx) {
    const shared = S();
    syncFillBlanksArray(q);
    const qp = q.question_payload || {};
    const blanks = (q.answer_payload && q.answer_payload.blanks) || [];
    const wordBankText = Array.isArray(qp.word_bank) ? qp.word_bank.join(' | ') : '';
    const disabledAttr = state.questionsLocked ? 'disabled' : '';
    const mode = qp.input_mode || 'both';

    return `
      <div style="margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
        <span style="font-size: 12.5px; color: var(--text-muted);">Dùng ký hiệu <code>___</code> (3 dấu gạch dưới) trong đề bài để đánh dấu mỗi chỗ trống (hiện có <strong>${blanks.length}</strong> chỗ trống).</span>
        ${!state.questionsLocked ? `<button type="button" class="btn btn-outline btn-sm ca-fb-insert-blank" data-idx="${idx}" style="font-size: 12px;">➕ Chèn chỗ trống ___</button>` : ''}
      </div>

      ${blanks.length === 0 ? `
        <div style="padding: 10px; border-radius: 6px; background: var(--warning-bg); color: var(--warning); font-size: 12.5px; margin-bottom: 10px;">
          ⚠️ Đề bài hiện chưa có dấu <code>___</code> nào. Hãy chèn <code>___</code> vào đề bài ở trên để thiết lập đáp án.
        </div>
      ` : `
        <div style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px;">
          ${blanks.map((b, bi) => `
            <div>
              <label style="font-size: 12px; font-weight: 700; display: block; margin-bottom: 4px;">Đáp án chấp nhận cho Chỗ trống #${bi + 1} (mỗi đáp án 1 dòng hoặc ngăn cách bởi dấu <code>|</code>):</label>
              <textarea class="form-control ca-fb-blank-ans" data-idx="${idx}" data-bi="${bi}" rows="2" placeholder="Ví dụ: nǐ hǎo | 你好" ${disabledAttr} style="font-size: 13px;">${shared.escapeHtml((b.accepted || []).join('\n'))}</textarea>
            </div>
          `).join('')}
        </div>
      `}

      <div style="display: flex; flex-wrap: wrap; gap: 14px; margin-bottom: 10px; padding: 8px 10px; background: var(--bg-card); border-radius: 6px; border: 1px solid var(--border-color);">
        <label style="display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; cursor: pointer;">
          <input type="checkbox" class="ca-fb-opt" data-key="ignore_case" data-idx="${idx}" ${qp.ignore_case !== false ? 'checked' : ''} ${disabledAttr}> Bỏ qua hoa/thường
        </label>
        <label style="display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; cursor: pointer;">
          <input type="checkbox" class="ca-fb-opt" data-key="ignore_pinyin_tones" data-idx="${idx}" ${qp.ignore_pinyin_tones ? 'checked' : ''} ${disabledAttr}> Chấp nhận Pinyin không dấu thanh (vd: ni hao = nǐ hǎo)
        </label>
        <label style="display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; cursor: pointer;">
          <input type="checkbox" class="ca-fb-opt" data-key="ignore_extra_spaces" data-idx="${idx}" ${qp.ignore_extra_spaces !== false ? 'checked' : ''} ${disabledAttr}> Bỏ qua khoảng trắng thừa
        </label>
      </div>

      <div class="form-group" style="margin-bottom: 8px;">
        <label style="font-size: 12.5px; font-weight: 700; display: block; margin-bottom: 4px;">Chế độ điền cho học viên:</label>
        <select class="form-control ca-fb-mode" data-idx="${idx}" ${disabledAttr} style="height: 36px; font-size: 13px;">
          <option value="both" ${mode === 'both' ? 'selected' : ''}>Cả hai: Gõ trực tiếp hoặc Chạm/Kéo từ ngân hàng từ</option>
          <option value="word_bank" ${mode === 'word_bank' ? 'selected' : ''}>Chỉ chọn/kéo từ Ngân hàng từ</option>
          <option value="typing" ${mode === 'typing' ? 'selected' : ''}>Chỉ gõ từ bàn phím</option>
        </select>
      </div>

      ${(mode === 'word_bank' || mode === 'both') ? `
        <div class="form-group" style="margin-bottom: 0;">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 4px;">
            <label style="font-size: 12.5px; font-weight: 700;">Ngân hàng từ (gồm đáp án đúng + từ gây nhiễu, ngăn cách bằng <code>|</code>):</label>
            ${!state.questionsLocked ? `<button type="button" class="btn btn-outline btn-sm ca-fb-fill-bank" data-idx="${idx}" style="font-size: 11px;">✨ Tự lấy từ đáp án đúng</button>` : ''}
          </div>
          <input type="text" class="form-control ca-fb-bank-input" data-idx="${idx}" value="${shared.escapeHtml(wordBankText)}" placeholder="Ví dụ: nǐ hǎo | xièxie | zàijiàn" ${disabledAttr} style="height: 36px; font-size: 13px;">
        </div>
      ` : ''}
    `;
  }

  function renderTranslationEditorBody(q, idx) {
    const shared = S();
    const qp = q.question_payload || {};
    const ap = q.answer_payload || {};
    const dir = qp.direction || 'vi_to_zh';
    const manual = Boolean(qp.requires_manual_grading);
    const disabledAttr = state.questionsLocked ? 'disabled' : '';
    const accepted = (Array.isArray(ap.accepted_answers) && ap.accepted_answers.length > 0)
      ? ap.accepted_answers
      : [''];

    return `
      <div class="ca-tr-grid">
        <div>
          <label style="font-size: 12px; font-weight: 700; display: block; margin-bottom: 4px;">Hướng dịch:</label>
          <select class="form-control ca-tr-dir" data-idx="${idx}" ${disabledAttr} style="height: 36px; font-size: 13px;">
            <option value="vi_to_zh" ${dir === 'vi_to_zh' ? 'selected' : ''}>Việt → Trung</option>
            <option value="zh_to_vi" ${dir === 'zh_to_vi' ? 'selected' : ''}>Trung → Việt</option>
          </select>
        </div>
        <div style="display: flex; align-items: flex-end; padding-bottom: 6px;">
          <label style="display: inline-flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer;">
            <input type="checkbox" class="ca-tr-manual" data-idx="${idx}" ${manual ? 'checked' : ''} ${disabledAttr}>
            <strong>Cần giáo viên chấm tay</strong>
          </label>
        </div>
      </div>
      <div>
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px;">
          <label style="font-size: 12px; font-weight: 700; margin: 0;">
            ${manual ? 'Đáp án gợi ý để hiện sau khi chấm (tùy chọn):' : 'Đáp án đúng (Enter để xuống dòng nếu dịch nhiều câu):'}
          </label>
          ${!state.questionsLocked ? `<button type="button" class="btn btn-outline btn-sm ca-tr-add-ans" data-idx="${idx}" style="font-size: 12px; padding: 3px 10px; min-height: 32px;">➕ Thêm cách dịch đúng khác</button>` : ''}
        </div>
        <div style="display: flex; flex-direction: column; gap: 8px;">
          ${accepted.map((ansVal, aIdx) => `
            <div style="display: flex; gap: 6px; align-items: flex-start;">
              <textarea class="form-control ca-tr-ans-item" data-idx="${idx}" data-aidx="${aIdx}" rows="2" placeholder="${aIdx === 0 ? 'Nhập đáp án chuẩn (có thể nhấn Enter để xuống dòng nếu đề có nhiều câu)...' : `Cách dịch đúng thay thế #${aIdx + 1}...`}" ${disabledAttr} style="font-size: 13.5px; line-height: 1.45; resize: vertical;">${shared.escapeHtml(ansVal || '')}</textarea>
              ${(!state.questionsLocked && accepted.length > 1) ? `<button type="button" class="btn btn-outline btn-sm ca-tr-del-ans" data-idx="${idx}" data-aidx="${aIdx}" title="Xóa phương án này" style="color: var(--danger); border-color: var(--danger-border); min-height: 36px; flex-shrink: 0;">×</button>` : ''}
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  function renderWordOrderEditorBody(q, idx) {
    const shared = S();
    const ap = q.answer_payload || {};
    const tokens = Array.isArray(ap.tokens) ? ap.tokens : [];
    const distractors = Array.isArray(ap.distractor_tokens) ? ap.distractor_tokens : [];
    const altSentences = (Array.isArray(ap.accepted_sentences) && ap.accepted_sentences.length > 0)
      ? ap.accepted_sentences
      : (Array.isArray(ap.accepted_arrangements)
        ? ap.accepted_arrangements.map(a => a && a.sentence).filter(Boolean)
        : []);
    const disabledAttr = state.questionsLocked ? 'disabled' : '';

    return `
      <div style="margin-bottom: 10px;">
        <label style="font-size: 12px; font-weight: 700; display: block; margin-bottom: 4px;">Nhập câu đúng hoàn chỉnh (có thể cách sẵn bằng dấu cách hoặc gõ liền rồi bấm Tách):</label>
        <div class="ca-wo-row">
          <input type="text" class="form-control ca-wo-sentence" data-idx="${idx}" value="${shared.escapeHtml(ap.correct_sentence || '')}" placeholder="Ví dụ: 我 已经 习惯 这儿 的 生活 了" ${disabledAttr} style="height: 36px; font-size: 14px; font-family: 'PingFang SC', 'Microsoft YaHei', sans-serif;">
          ${!state.questionsLocked ? `<button type="button" class="btn btn-outline btn-sm ca-wo-split-btn" data-idx="${idx}" style="white-space: nowrap; min-height: 36px; flex-shrink: 0;">✂️ Tách mảnh</button>` : ''}
        </div>
      </div>

      <div style="margin-bottom: 10px;">
        <label style="font-size: 12px; font-weight: 700; display: block; margin-bottom: 4px;">Các mảnh theo thứ tự đúng (hoặc sửa tay cách tách bằng dấu <code>|</code>):</label>
        <input type="text" class="form-control ca-wo-tokens-edit" data-idx="${idx}" value="${shared.escapeHtml(tokens.map(t => t.text).join(' | '))}" placeholder="Ví dụ: 我 | 已经 | 习惯 | 了" ${disabledAttr} style="height: 36px; font-size: 13px; margin-bottom: 6px;">
        <div class="ca-wo-token-badges" data-role="wo-token-badges">
          ${tokens.map((t, ti) => `<span class="import-badge-pill">${ti + 1}. ${shared.escapeHtml(t.text)}</span>`).join('')}
        </div>
      </div>

      <div style="margin-bottom: 10px;">
        <label style="font-size: 12px; font-weight: 700; display: block; margin-bottom: 4px;">Mảnh gây nhiễu thêm vào (tùy chọn, ngăn cách bởi dấu <code>|</code>):</label>
        <input type="text" class="form-control ca-wo-distractors" data-idx="${idx}" value="${shared.escapeHtml(distractors.map(t => t.text).join(' | '))}" placeholder="Ví dụ: 吗 | 没 | 很" ${disabledAttr} style="height: 36px; font-size: 13px;">
      </div>

      <div>
        <label style="font-size: 12px; font-weight: 700; display: block; margin-bottom: 4px;">Các cách sắp xếp đúng khác (tùy chọn — mỗi câu một dòng, dùng các mảnh từ ở trên):</label>
        <textarea class="form-control ca-wo-alt-sentences" data-idx="${idx}" rows="2" placeholder="Ví dụ (mỗi dòng 1 câu đúng khác):&#10;今天 | 我 | 去 | 学校&#10;今天我去学校" ${disabledAttr} style="font-size: 13.5px; font-family: 'PingFang SC', 'Microsoft YaHei', sans-serif;">${shared.escapeHtml(altSentences.join('\n'))}</textarea>
      </div>
    `;
  }

  function renderMatchingEditorBody(q, idx) {
    const shared = S();
    const pairs = (q.answer_payload && Array.isArray(q.answer_payload.pairs)) ? q.answer_payload.pairs : [];
    const disabledAttr = state.questionsLocked ? 'disabled' : '';

    return `
      <div style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 8px;">
        ${pairs.map((p, pi) => `
          <div class="ca-match-row">
            <input type="text" class="form-control ca-match-left" data-idx="${idx}" data-pi="${pi}" value="${shared.escapeHtml(p.left_text)}" placeholder="Vế trái #${pi + 1} (vd: 打篮球)" maxlength="${shared.LIMITS.OPTION}" ${disabledAttr} style="height: 36px; font-size: 13px;">
            <input type="text" class="form-control ca-match-right" data-idx="${idx}" data-pi="${pi}" value="${shared.escapeHtml(p.right_text)}" placeholder="Vế phải #${pi + 1} (vd: Chơi bóng rổ)" maxlength="${shared.LIMITS.OPTION}" ${disabledAttr} style="height: 36px; font-size: 13px;">
            ${(!state.questionsLocked && pairs.length > 2) ? `<button type="button" class="btn btn-outline btn-sm ca-match-del-pair" data-idx="${idx}" data-pi="${pi}" style="color: var(--danger); padding: 4px 10px; min-height: 36px; min-width: 36px;">&times;</button>` : '<span></span>'}
          </div>
        `).join('')}
      </div>
      ${(!state.questionsLocked && pairs.length < 12) ? `
        <button type="button" class="btn btn-outline btn-sm ca-match-add-pair" data-idx="${idx}" style="font-size: 12px; min-height: 36px;">➕ Thêm cặp nối (${pairs.length}/12)</button>
      ` : ''}
    `;
  }

  function renderDictationEditorBody(q, idx) {
    const shared = S();
    const qp = q.question_payload || {};
    const ap = q.answer_payload || {};
    const disabledAttr = state.questionsLocked ? 'disabled' : '';
    const audioPath = shared.safeStr(qp.audio_path, '');
    const durLabel = shared.formatDurationSec(qp.audio_duration_sec);
    const task = dictUploadTasks.get(q) || null;
    const isUploading = Boolean(task && task.uploading);
    const extFromPath = audioPath ? (audioPath.split('.').pop() || '').toLowerCase() : '';
    const isSafariWarn = (task && task.warningMsg) || (extFromPath && shared.DICTATION_SAFARI_WARN_EXTS.includes(extFromPath));
    const signedUrl = audioPath ? (state.dictAudioUrlMap.get(audioPath) || '') : '';

    const typingMode = qp.typing_mode || 'hanzi';
    const pinyinRequired = typingMode === 'pinyin' || typingMode === 'both';
    const maxPlays = (qp.max_plays === null || qp.max_plays === undefined || qp.max_plays === '') ? 3 : Number(qp.max_plays);
    const speeds = Array.isArray(qp.playback_speeds) ? qp.playback_speeds.map(Number) : [0.75, 1];
    const ignoreTones = Boolean(qp.ignore_pinyin_tones);
    const scriptHanzi = ap.script_hanzi || '';
    const scriptPinyin = ap.script_pinyin || '';
    const meaningVi = ap.meaning_vi || '';
    const variantsText = Array.isArray(ap.accepted_variants) ? ap.accepted_variants.join('\n') : '';

    return `
      <div class="ca-dict-editor-box">
        <!-- 1. File âm thanh -->
        <div class="ca-dict-audio-zone ${audioPath ? 'has-audio' : ''}">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 8px;">
            <span style="font-size: 12.5px; font-weight: 700; color: var(--text-main);">
              🔊 File âm thanh * <span style="font-weight: 500; color: var(--text-muted);">(mp3, m4a, wav, aac · ≤ 5MB)</span>
            </span>
            ${audioPath ? `<span class="import-badge-pill">⏱️ Thời lượng: ${shared.escapeHtml(durLabel)}</span>` : ''}
          </div>

          <input type="file" class="ca-dict-file-input" data-idx="${idx}" accept=".mp3,.m4a,.wav,.aac,.ogg,.webm,audio/*" style="display: none;">

          ${audioPath ? `
            <div class="ca-dict-audio-bar">
              ${signedUrl
                ? `<audio controls preload="metadata" class="ca-dict-admin-audio" data-audio-path="${shared.escapeHtml(audioPath)}" src="${shared.escapeHtml(signedUrl)}"></audio>`
                : `<button type="button" class="btn btn-outline btn-sm ca-dict-load-preview" data-idx="${idx}">▶️ Nạp trình nghe thử</button>`}
              ${!state.questionsLocked ? `
                <button type="button" class="btn btn-outline btn-sm ca-dict-pick-btn" data-idx="${idx}" ${isUploading ? 'disabled' : ''}>🔄 Thay file</button>
                <button type="button" class="btn btn-outline btn-sm ca-dict-remove-audio" data-idx="${idx}" ${isUploading ? 'disabled' : ''} style="color: var(--danger); border-color: var(--danger-border);">🗑️ Xóa file</button>
              ` : ''}
            </div>
          ` : `
            <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
              ${!state.questionsLocked ? `<button type="button" class="btn btn-primary btn-sm ca-dict-pick-btn" data-idx="${idx}" ${isUploading ? 'disabled' : ''}>📁 Chọn &amp; tải file âm thanh lên</button>` : '<span style="font-size: 12.5px; color: var(--text-muted);">Chưa có file âm thanh.</span>'}
            </div>
          `}

          ${isUploading ? `
            <div class="ca-upload-progress-wrap">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 5px; font-size: 12px; font-weight: 700;">
                <span>⏳ Đang tải "${shared.escapeHtml(task.fileName || 'audio')}" (${task.pct || 0}%)...</span>
                <button type="button" class="btn btn-outline btn-sm ca-dict-cancel-upload" data-idx="${idx}" style="color: var(--danger); border-color: var(--danger-border); padding: 2px 10px; height: 28px;">✖ Hủy</button>
              </div>
              <div class="ca-upload-progress-track"><div class="ca-upload-progress-fill" style="width: ${task.pct || 0}%;"></div></div>
            </div>
          ` : ''}

          ${isSafariWarn ? `
            <div style="margin-top: 8px; padding: 8px 10px; border-radius: 6px; background: var(--warning-bg); border: 1px solid var(--warning-border); color: var(--warning); font-size: 12px;">
              ⚠️ Safari trên iPhone có thể không phát được định dạng .ogg / .webm. Khuyến nghị dùng .mp3 hoặc .m4a.
            </div>
          ` : ''}

          ${(task && task.errorMsg) ? `
            <div style="margin-top: 8px; padding: 8px 10px; border-radius: 6px; background: var(--danger-bg); border: 1px solid var(--danger-border); color: var(--danger); font-size: 12px;">
              ❌ ${shared.escapeHtml(task.errorMsg)}
            </div>
          ` : ''}
        </div>

        <!-- 2. Script chuẩn & Phiên âm -->
        <div class="ca-dict-script-grid">
          <div>
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
              <label style="font-size: 12px; font-weight: 700;">Script chữ Hán (bắt buộc) *</label>
              <span class="ca-dict-char-count" data-role="dict-hanzi-cnt">${scriptHanzi.length}/${shared.LIMITS.DICTATION_SCRIPT}</span>
            </div>
            <textarea class="form-control ca-dict-hanzi" data-idx="${idx}" rows="3" maxlength="${shared.LIMITS.DICTATION_SCRIPT}" placeholder="Nhập câu chữ Hán chuẩn (tối đa 400 ký tự)..." ${disabledAttr} style="font-size: 14px; font-family: 'PingFang SC', 'Microsoft YaHei', sans-serif;">${shared.escapeHtml(scriptHanzi)}</textarea>
          </div>
          <div>
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
              <label style="font-size: 12px; font-weight: 700;">Phiên âm Pinyin ${pinyinRequired ? '<span style="color: var(--danger);">*</span>' : '(tùy chọn)'}</label>
              <span class="ca-dict-char-count" data-role="dict-pinyin-cnt">${scriptPinyin.length}/${shared.LIMITS.DICTATION_SCRIPT}</span>
            </div>
            <textarea class="form-control ca-dict-pinyin" data-idx="${idx}" rows="3" maxlength="${shared.LIMITS.DICTATION_SCRIPT}" placeholder="${pinyinRequired ? 'Bắt buộc nhập phiên âm (vd: jīntiān tiānqì hěn hǎo)...' : 'Tùy chọn: để hiện ở màn hình kết quả...'}" ${disabledAttr} style="font-size: 13.5px;">${shared.escapeHtml(scriptPinyin)}</textarea>
          </div>
        </div>

        <div class="ca-dict-script-grid">
          <div>
            <label style="font-size: 12px; font-weight: 700; display: block; margin-bottom: 4px;">Nghĩa tiếng Việt (tùy chọn):</label>
            <input type="text" class="form-control ca-dict-meaning" data-idx="${idx}" value="${shared.escapeHtml(meaningVi)}" maxlength="${shared.LIMITS.DICTATION_MEANING}" placeholder="Nghĩa tiếng Việt hiện sau khi nộp bài..." ${disabledAttr} style="height: 36px; font-size: 13px;">
          </div>
          <div>
            <label style="font-size: 12px; font-weight: 700; display: block; margin-bottom: 4px;">Đáp án thay thế (mỗi dòng 1 câu, tối đa 20 dòng × 400 ký tự):</label>
            <textarea class="form-control ca-dict-variants" data-idx="${idx}" rows="2" placeholder="Ví dụ:&#10;今天2月&#10;今天二月份" ${disabledAttr} style="font-size: 13px;">${shared.escapeHtml(variantsText)}</textarea>
          </div>
        </div>

        <!-- 3. Cài đặt riêng từng câu -->
        <div class="ca-dict-settings-grid">
          <div>
            <label style="font-size: 12px; font-weight: 700; display: block; margin-bottom: 4px;">Số lần nghe tối đa (0 = không giới hạn):</label>
            <input type="number" class="form-control ca-dict-max-plays" data-idx="${idx}" min="0" max="50" value="${maxPlays}" ${disabledAttr} style="height: 36px; font-size: 13px;">
          </div>
          <div>
            <label style="font-size: 12px; font-weight: 700; display: block; margin-bottom: 4px;">Chế độ gõ của học viên:</label>
            <select class="form-control ca-dict-mode" data-idx="${idx}" ${disabledAttr} style="height: 36px; font-size: 13px;">
              <option value="hanzi" ${typingMode === 'hanzi' ? 'selected' : ''}>Chữ Hán (Mặc định)</option>
              <option value="pinyin" ${typingMode === 'pinyin' ? 'selected' : ''}>Pinyin (Bắt buộc có phiên âm)</option>
              <option value="both" ${typingMode === 'both' ? 'selected' : ''}>Cả hai (Lấy bên đúng hơn)</option>
            </select>
          </div>
          <div>
            <label style="font-size: 12px; font-weight: 700; display: block; margin-bottom: 6px;">Tốc độ phát cho phép:</label>
            <div style="display: flex; gap: 10px; flex-wrap: wrap; align-items: center;">
              ${shared.DICTATION_SPEEDS.map(sp => `
                <label style="display: inline-flex; align-items: center; gap: 4px; font-size: 12.5px; cursor: pointer;">
                  <input type="checkbox" class="ca-dict-speed" data-idx="${idx}" value="${sp}" ${speeds.includes(sp) ? 'checked' : ''} ${disabledAttr}> ${sp}x
                </label>
              `).join('')}
            </div>
          </div>
          <div style="display: flex; align-items: center;">
            <label style="display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; cursor: pointer;">
              <input type="checkbox" class="ca-dict-ignore-tones" data-idx="${idx}" ${ignoreTones ? 'checked' : ''} ${disabledAttr}>
              Bỏ qua dấu thanh khi chấm pinyin
            </label>
          </div>
        </div>
      </div>
    `;
  }

  function disconnectNavObserver() {
    if (qObserver) {
      qObserver.disconnect();
      qObserver = null;
    }
    if (scrollTrackRaf !== null) {
      cancelAnimationFrame(scrollTrackRaf);
      scrollTrackRaf = null;
    }
  }

  function formatCompactCardErrors(qErrs) {
    const unique = [];
    const seen = new Set();
    (Array.isArray(qErrs) ? qErrs : []).forEach(msg => {
      const clean = String(msg || '').trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      unique.push(clean);
    });
    return {
      total: unique.length,
      visible: unique.slice(0, 3),
      extraCount: Math.max(0, unique.length - 3)
    };
  }

  function renderCardErrorHtml(qErrs) {
    const shared = S();
    const info = formatCompactCardErrors(qErrs);
    if (info.total === 0) return '';
    const itemsHtml = info.visible.map(err => `<li>${shared.escapeHtml(err)}</li>`).join('');
    const extraHtml = info.extraCount > 0
      ? `<div style="margin-top: 3px; font-weight: 700;">và ${info.extraCount} lỗi khác</div>`
      : '';
    return `
      <div class="ca-q-body-errors">
        <ul>${itemsHtml}</ul>
        ${extraHtml}
      </div>
    `;
  }

  function renderTypeEditorHtml(q, idx) {
    if (q.question_type === 'mcq') return renderMcqEditorBody(q, idx);
    if (q.question_type === 'true_false') return renderTrueFalseEditorBody(q, idx);
    if (q.question_type === 'fill_blank') return renderFillBlankEditorBody(q, idx);
    if (q.question_type === 'translation') return renderTranslationEditorBody(q, idx);
    if (q.question_type === 'word_order') return renderWordOrderEditorBody(q, idx);
    if (q.question_type === 'matching') return renderMatchingEditorBody(q, idx);
    if (q.question_type === 'dictation') return renderDictationEditorBody(q, idx);
    return '';
  }

  function renderSingleQuestionCardHtml(q, idx) {
    const shared = S();
    const isCollapsed = isQuestionCollapsed(q);
    const qErrs = shared.validateQuestion(q, idx);
    const tMeta = shared.QUESTION_TYPES[q.question_type] || { icon: '❓', shortLabel: q.question_type };
    const disabledAttr = state.questionsLocked ? 'disabled' : '';
    const typeEditorHtml = isCollapsed ? '' : renderTypeEditorHtml(q, idx);

    return `
      <div class="ca-q-card ${isCollapsed ? 'is-collapsed' : 'is-expanded'} ${qErrs.length > 0 ? 'has-error' : ''}" data-qidx="${idx}" draggable="${!state.questionsLocked && isCollapsed ? 'true' : 'false'}">
        <div class="ca-q-header" data-toggle-idx="${idx}">
          <div class="ca-q-header-main">
            <span class="ca-q-badge">${tMeta.icon} Câu ${idx + 1}: ${shared.escapeHtml(tMeta.shortLabel)}</span>
            <span class="ca-q-points-chip" data-role="points-chip">${Number(q.points || 1)}đ</span>
            <span class="ca-q-status-chip ${qErrs.length > 0 ? 'is-warn' : 'is-ok'}" data-role="status-chip">${qErrs.length > 0 ? '⚠️ Thiếu thông tin' : '✓ Đủ ý'}</span>
            <div class="ca-q-preview-title" data-role="preview-title">${shared.escapeHtml(shared.safeStr(q.prompt_text, '(Chưa nhập đề bài)'))}</div>
          </div>
          <div class="ca-q-header-actions">
            ${!state.questionsLocked ? `
              <button type="button" class="btn btn-outline btn-sm ca-q-action-btn ca-q-collapsed-hide-sm ca-q-move-up" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''} title="Đưa lên">▲</button>
              <button type="button" class="btn btn-outline btn-sm ca-q-action-btn ca-q-collapsed-hide-sm ca-q-move-down" data-idx="${idx}" ${idx === state.questions.length - 1 ? 'disabled' : ''} title="Đưa xuống">▼</button>
              <button type="button" class="btn btn-outline btn-sm ca-q-action-btn ca-q-collapsed-hide-sm ca-q-dup" data-idx="${idx}" title="Nhân bản câu">📋</button>
              <button type="button" class="btn btn-outline btn-sm ca-q-action-btn ca-q-del" data-idx="${idx}" title="Xóa câu" style="color: var(--danger); border-color: var(--danger-border);">🗑️</button>
            ` : ''}
            <button type="button" class="btn btn-outline btn-sm ca-q-action-btn ca-q-toggle" data-idx="${idx}">${isCollapsed ? 'Mở' : 'Thu gọn'}</button>
          </div>
        </div>

        ${!isCollapsed ? `
          <div class="ca-q-body">
            <div data-role="error-host">${renderCardErrorHtml(qErrs)}</div>
            <div class="ca-q-prompt-row">
              <div>
                <label style="font-size: 12px; font-weight: 700; display: block; margin-bottom: 4px;">Đề bài / Câu hỏi *</label>
                <textarea class="form-control ca-q-prompt" data-idx="${idx}" rows="2" maxlength="${shared.LIMITS.PROMPT}" placeholder="Nhập câu hỏi, tiếng Trung hoặc mệnh đề..." ${disabledAttr} style="font-size: 14px;">${shared.escapeHtml(q.prompt_text)}</textarea>
              </div>
              <div>
                <label style="font-size: 12px; font-weight: 700; display: block; margin-bottom: 4px;">Điểm</label>
                <input type="number" step="0.5" min="0.5" max="100" class="form-control ca-q-points" data-idx="${idx}" value="${Number(q.points || 1)}" ${disabledAttr} style="height: 40px;">
              </div>
            </div>

            <div data-role="type-editor-host">${typeEditorHtml}</div>

            <div style="margin-top: 12px; padding-top: 10px; border-top: 1px dashed var(--border-color);">
              <label style="font-size: 12px; font-weight: 700; display: block; margin-bottom: 4px;">Giải thích sau khi làm (tùy chọn — Enter để xuống dòng):</label>
              <textarea class="form-control tn-auto-textarea ca-q-explanation" data-idx="${idx}" rows="3" data-max-len="${shared.LIMITS.EXPLANATION}" placeholder="Giải thích ngữ pháp, nghĩa từ hoặc mẹo nhớ..." ${disabledAttr}>${shared.escapeHtml(q.explanation || '')}</textarea>
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }

  function updateToolbarCollapseButtons() {
    const btnCol = el('btn-ca-collapse-all');
    const btnExp = el('btn-ca-expand-all');
    const total = state.questions.length;
    let collapsedCount = 0;
    state.questions.forEach(q => {
      if (isQuestionCollapsed(q)) collapsedCount++;
    });
    if (btnCol) btnCol.disabled = (total === 0 || collapsedCount === total);
    if (btnExp) btnExp.disabled = (total === 0 || collapsedCount === 0);
  }

  function setActiveNavPill(idx) {
    activeNavIdx = idx;
    const pillsHost = el('ca-builder-nav-pills');
    if (!pillsHost) return;
    let activePillEl = null;
    pillsHost.querySelectorAll('.ca-q-pill').forEach(pill => {
      const pIdx = parseInt(pill.dataset.qidx, 10);
      const isMatch = pIdx === idx;
      pill.classList.toggle('is-in-view', isMatch);
      if (isMatch) activePillEl = pill;
    });
    if (activePillEl) {
      const hostLeft = pillsHost.scrollLeft;
      const hostRight = hostLeft + pillsHost.clientWidth;
      const pillLeft = activePillEl.offsetLeft;
      const pillRight = pillLeft + activePillEl.offsetWidth;
      if (pillLeft < hostLeft + 6) {
        pillsHost.scrollLeft = Math.max(0, pillLeft - 10);
      } else if (pillRight > hostRight - 6) {
        pillsHost.scrollLeft = pillRight - pillsHost.clientWidth + 10;
      }
    }
  }

  function updateInViewQuestionFromScroll() {
    const modalBody = el('ca-modal-body');
    const container = el('ca-questions-list');
    if (!modalBody || !container || state.questions.length === 0) return;
    const toolbar = el('ca-step2-toolbar');
    const stickyBottom = toolbar ? toolbar.getBoundingClientRect().bottom : modalBody.getBoundingClientRect().top;
    const cards = Array.from(container.querySelectorAll('.ca-q-card'));
    if (cards.length === 0) return;

    let bestIdx = 0;
    let foundVisible = false;
    for (let i = 0; i < cards.length; i++) {
      const r = cards[i].getBoundingClientRect();
      if (r.bottom > stickyBottom + 10) {
        bestIdx = parseInt(cards[i].dataset.qidx || String(i), 10);
        foundVisible = true;
        break;
      }
    }
    if (!foundVisible) {
      const lastCard = cards[cards.length - 1];
      bestIdx = parseInt(lastCard.dataset.qidx || String(cards.length - 1), 10);
    }
    if (bestIdx !== activeNavIdx) {
      setActiveNavPill(bestIdx);
    }
  }

  function setupNavObserver() {
    disconnectNavObserver();
    const modalBody = el('ca-modal-body');
    const container = el('ca-questions-list');
    if (!modalBody || !container || state.questions.length === 0) return;

    if (!scrollTrackBound) {
      scrollTrackBound = true;
      modalBody.addEventListener('scroll', () => {
        if (state.step !== 2 || scrollTrackRaf !== null) return;
        scrollTrackRaf = requestAnimationFrame(() => {
          scrollTrackRaf = null;
          updateInViewQuestionFromScroll();
        });
      }, { passive: true });
    }

    if (typeof IntersectionObserver === 'function') {
      const toolbar = el('ca-step2-toolbar');
      const stickyH = (toolbar && toolbar.offsetHeight) ? toolbar.offsetHeight : 0;
      qObserver = new IntersectionObserver(() => {
        updateInViewQuestionFromScroll();
      }, {
        root: modalBody,
        rootMargin: `-${stickyH + 4}px 0px -30% 0px`,
        threshold: [0, 0.1, 0.25, 0.5]
      });
      container.querySelectorAll('.ca-q-card').forEach(card => qObserver.observe(card));
    }
    updateInViewQuestionFromScroll();
  }

  function renderNavPills() {
    const strip = el('ca-builder-nav-strip');
    const pillsHost = el('ca-builder-nav-pills');
    if (!strip || !pillsHost) return;
    if (state.questions.length === 0) {
      strip.style.display = 'none';
      pillsHost.innerHTML = '';
      return;
    }
    const shared = S();
    strip.style.display = 'flex';
    const clampedActive = Math.max(0, Math.min(state.questions.length - 1, activeNavIdx));
    activeNavIdx = clampedActive;

    pillsHost.innerHTML = state.questions.map((q, idx) => {
      const qErrs = shared.validateQuestion(q, idx);
      const tMeta = shared.QUESTION_TYPES[q.question_type] || { shortLabel: q.question_type };
      const hasErr = qErrs.length > 0;
      const isCur = idx === clampedActive;
      const tip = `Câu ${idx + 1} (${shared.escapeHtml(tMeta.shortLabel)})${hasErr ? ' - Thiếu thông tin' : ' - Đủ ý'}`;
      return `<button type="button" class="ca-q-pill ${hasErr ? 'has-warning' : ''} ${isCur ? 'is-in-view' : ''}" data-qidx="${idx}" title="${tip}">${idx + 1}</button>`;
    }).join('');

    pillsHost.querySelectorAll('.ca-q-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.qidx, 10);
        if (!isNaN(idx)) {
          scrollToQuestion(idx, { behavior: 'smooth' });
        }
      });
    });
  }

  function scrollToQuestion(idx, { behavior = 'smooth', focusPrompt = false, highlightError = false } = {}) {
    const modalBody = el('ca-modal-body');
    const container = el('ca-questions-list');
    if (!container) return;
    const card = container.querySelector(`.ca-q-card[data-qidx="${idx}"]`);
    if (!card) return;

    if (modalBody) {
      const toolbar = el('ca-step2-toolbar');
      const stickyH = (toolbar && toolbar.offsetHeight) ? toolbar.offsetHeight : 0;
      const bodyRect = modalBody.getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      const targetTop = Math.max(0, modalBody.scrollTop + (cardRect.top - bodyRect.top) - stickyH - 10);
      if (typeof modalBody.scrollTo === 'function') {
        modalBody.scrollTo({ top: targetTop, behavior });
      } else {
        modalBody.scrollTop = targetTop;
      }
    } else if (typeof card.scrollIntoView === 'function') {
      card.scrollIntoView({ behavior, block: 'nearest' });
    }

    setActiveNavPill(idx);

    if (highlightError) {
      card.classList.remove('is-error-focus');
      void card.offsetWidth;
      card.classList.add('is-error-focus');
      clearTimeout(card._errFlashTimer);
      card._errFlashTimer = setTimeout(() => {
        card.classList.remove('is-error-focus');
      }, 2200);
    }

    if (focusPrompt) {
      const promptInp = card.querySelector('.ca-q-prompt');
      if (promptInp && !promptInp.disabled) {
        try {
          promptInp.focus({ preventScroll: true });
          const len = promptInp.value.length;
          if (typeof promptInp.setSelectionRange === 'function') {
            promptInp.setSelectionRange(len, len);
          }
        } catch (e) {}
      }
    }
  }

  function syncQuestionValidationUi(idx) {
    const container = el('ca-questions-list');
    const shared = S();
    const q = state.questions[idx];
    if (!container || !q) return;

    const card = container.querySelector(`.ca-q-card[data-qidx="${idx}"]`);
    if (!card) return;

    const modalBody = el('ca-modal-body');
    const activeEl = document.activeElement;
    const activeInsideCard = Boolean(activeEl && card.contains(activeEl));
    const prevTop = activeInsideCard ? activeEl.getBoundingClientRect().top : null;

    const qErrs = shared.validateQuestion(q, idx);
    card.classList.toggle('has-error', qErrs.length > 0);

    const statusEl = card.querySelector('[data-role="status-chip"]');
    if (statusEl) {
      statusEl.className = `ca-q-status-chip ${qErrs.length > 0 ? 'is-warn' : 'is-ok'}`;
      statusEl.textContent = qErrs.length > 0 ? '⚠️ Thiếu thông tin' : '✓ Đủ ý';
    }

    const previewEl = card.querySelector('[data-role="preview-title"]');
    if (previewEl) {
      previewEl.textContent = shared.safeStr(q.prompt_text, '(Chưa nhập đề bài)');
    }

    const ptsEl = card.querySelector('[data-role="points-chip"]');
    if (ptsEl) {
      ptsEl.textContent = `${q.points || 1}đ`;
    }

    const errHost = card.querySelector('[data-role="error-host"]');
    if (errHost) {
      errHost.innerHTML = renderCardErrorHtml(qErrs);
    }

    const pill = document.querySelector(`#ca-builder-nav-pills .ca-q-pill[data-qidx="${idx}"]`);
    if (pill) {
      const tMeta = shared.QUESTION_TYPES[q.question_type] || { shortLabel: q.question_type };
      pill.classList.toggle('has-warning', qErrs.length > 0);
      pill.title = `Câu ${idx + 1} (${tMeta.shortLabel})${qErrs.length > 0 ? ' - Thiếu thông tin' : ' - Đủ ý'}`;
    }

    if (activeInsideCard && modalBody && prevTop !== null) {
      const nextTop = activeEl.getBoundingClientRect().top;
      const deltaY = nextTop - prevTop;
      if (Math.abs(deltaY) > 0.5) {
        modalBody.scrollTop += deltaY;
      }
    }
  }

  function refreshTypeBodyInPlace(idx) {
    const container = el('ca-questions-list');
    const modalBody = el('ca-modal-body');
    const q = state.questions[idx];
    if (!container || !q) return;

    const card = container.querySelector(`.ca-q-card[data-qidx="${idx}"]`);
    if (!card) return;
    const typeHost = card.querySelector('[data-role="type-editor-host"]');
    if (!typeHost) return;

    const prevScrollTop = modalBody ? modalBody.scrollTop : 0;
    typeHost.innerHTML = renderTypeEditorHtml(q, idx);
    bindTypeEditorEvents(typeHost);
    syncQuestionValidationUi(idx);
    if (modalBody) modalBody.scrollTop = prevScrollTop;
  }

  function rerenderSingleCard(idx) {
    const container = el('ca-questions-list');
    const modalBody = el('ca-modal-body');
    const q = state.questions[idx];
    if (!container || !q) return;
    const oldCard = container.querySelector(`.ca-q-card[data-qidx="${idx}"]`);
    if (!oldCard) return;

    const prevScrollTop = modalBody ? modalBody.scrollTop : 0;
    const temp = document.createElement('div');
    temp.innerHTML = renderSingleQuestionCardHtml(q, idx).trim();
    const newCard = temp.firstElementChild;
    if (!newCard) return;

    container.replaceChild(newCard, oldCard);
    bindCardElementEvents(newCard);
    updateToolbarCollapseButtons();
    if (qObserver) {
      qObserver.unobserve(oldCard);
      qObserver.observe(newCard);
    }
    if (modalBody) modalBody.scrollTop = prevScrollTop;
    updateInViewQuestionFromScroll();
  }

  function findFirstInvalidQuestionIndex() {
    const shared = S();
    for (let i = 0; i < state.questions.length; i++) {
      if (shared.validateQuestion(state.questions[i], i).length > 0) {
        return i;
      }
    }
    return -1;
  }

  function focusFirstInvalidQuestion(errIdx) {
    const shared = S();
    const q = state.questions[errIdx];
    if (!q) return;
    const errs = shared.validateQuestion(q, errIdx);
    const wasCollapsed = isQuestionCollapsed(q);
    if (wasCollapsed) {
      setQuestionCollapsed(q, false);
      rerenderSingleCard(errIdx);
    }
    syncQuestionValidationUi(errIdx);
    showModalAlert(errs[0] || `Câu ${errIdx + 1} còn thiếu thông tin. Vui lòng hoàn thiện trước khi tiếp tục!`);
    scrollToQuestion(errIdx, { behavior: 'smooth', highlightError: true });
  }

  function renderQuestionsBuilder(opts = {}) {
    const container = el('ca-questions-list');
    if (!container) return;
    const modalBody = el('ca-modal-body');
    const prevScrollTop = modalBody ? modalBody.scrollTop : 0;
    updateCountsHeader();
    updateToolbarCollapseButtons();

    if (state.questions.length === 0) {
      disconnectNavObserver();
      renderNavPills();
      container.innerHTML = `
        <div style="text-align: center; padding: 28px 16px; border: 1.5px dashed var(--border-color); border-radius: var(--radius-sm); color: var(--text-muted); font-size: 13.5px;">
          Chưa có câu hỏi nào. Bấm các nút <strong>+ Trắc nghiệm / Đúng-Sai / Điền từ...</strong> hoặc <strong>⚡ Sinh nhanh từ từ vựng</strong> ở trên để bắt đầu!
        </div>
      `;
      return;
    }

    container.innerHTML = state.questions.map((q, idx) => renderSingleQuestionCardHtml(q, idx)).join('');
    bindQuestionCardEvents(container);
    renderNavPills();
    setupNavObserver();

    if (opts.preserveScroll && modalBody) {
      const maxScroll = Math.max(0, modalBody.scrollHeight - modalBody.clientHeight);
      modalBody.scrollTop = Math.min(prevScrollTop, maxScroll);
      updateInViewQuestionFromScroll();
    }
  }

  function bindCardElementEvents(card) {
    if (!card) return;
    const shared = S();
    const container = el('ca-questions-list');

    const header = card.querySelector('.ca-q-header');
    const toggleBtn = card.querySelector('.ca-q-toggle');
    const handleToggle = () => {
      const idx = parseInt(card.dataset.qidx, 10);
      const q = state.questions[idx];
      if (!q) return;
      setQuestionCollapsed(q, !isQuestionCollapsed(q));
      rerenderSingleCard(idx);
    };

    if (toggleBtn) {
      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        handleToggle();
      });
    }
    if (header) {
      header.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        if (card.classList.contains('is-collapsed')) {
          handleToggle();
        }
      });
    }

    const moveUpBtn = card.querySelector('.ca-q-move-up');
    if (moveUpBtn) {
      moveUpBtn.addEventListener('click', () => {
        const i = parseInt(moveUpBtn.dataset.idx, 10);
        if (i <= 0 || state.questionsLocked) return;
        [state.questions[i - 1], state.questions[i]] = [state.questions[i], state.questions[i - 1]];
        renderQuestionsBuilder({ preserveScroll: true });
        scrollToQuestion(i - 1, { behavior: 'smooth' });
      });
    }

    const moveDownBtn = card.querySelector('.ca-q-move-down');
    if (moveDownBtn) {
      moveDownBtn.addEventListener('click', () => {
        const i = parseInt(moveDownBtn.dataset.idx, 10);
        if (i >= state.questions.length - 1 || state.questionsLocked) return;
        [state.questions[i + 1], state.questions[i]] = [state.questions[i], state.questions[i + 1]];
        renderQuestionsBuilder({ preserveScroll: true });
        scrollToQuestion(i + 1, { behavior: 'smooth' });
      });
    }

    const dupBtn = card.querySelector('.ca-q-dup');
    if (dupBtn) {
      dupBtn.addEventListener('click', () => {
        if (state.questionsLocked || state.questions.length >= shared.MAX_QUESTIONS) {
          if (state.questions.length >= shared.MAX_QUESTIONS) showModalAlert(`Đã đạt giới hạn tối đa ${shared.MAX_QUESTIONS} câu mỗi bài!`);
          return;
        }
        const i = parseInt(dupBtn.dataset.idx, 10);
        const clone = JSON.parse(JSON.stringify(state.questions[i]));
        state.questions.splice(i + 1, 0, clone);
        renderQuestionsBuilder({ preserveScroll: true });
        scrollToQuestion(i + 1, { behavior: 'smooth', focusPrompt: true });
      });
    }

    const delBtn = card.querySelector('.ca-q-del');
    if (delBtn) {
      delBtn.addEventListener('click', () => {
        if (state.questionsLocked) return;
        const i = parseInt(delBtn.dataset.idx, 10);
        const targetQ = state.questions[i];
        if (targetQ && targetQ.question_type === 'dictation') {
          const task = dictUploadTasks.get(targetQ);
          if (task && typeof task.cancelFn === 'function') {
            try { task.cancelFn(); } catch (_) {}
          }
          const oldPath = targetQ.question_payload && targetQ.question_payload.audio_path;
          state.questions.splice(i, 1);
          if (oldPath) void releaseRemovedDictationPath(oldPath, targetQ);
        } else {
          state.questions.splice(i, 1);
        }
        renderQuestionsBuilder({ preserveScroll: true });
      });
    }

    if (container && !state.questionsLocked) {
      if (card.getAttribute('draggable') === 'true') {
        card.addEventListener('dragstart', () => { container._dragSrcIdx = parseInt(card.dataset.qidx, 10); });
        card.addEventListener('dragend', () => { container._dragSrcIdx = null; });
      }
      card.addEventListener('dragover', (e) => { e.preventDefault(); });
      card.addEventListener('drop', (e) => {
        e.preventDefault();
        const srcIdx = container._dragSrcIdx;
        container._dragSrcIdx = null;
        const targetIdx = parseInt(card.dataset.qidx, 10);
        if (srcIdx === null || srcIdx === undefined || isNaN(targetIdx) || srcIdx === targetIdx || state.questionsLocked) return;
        const moved = state.questions.splice(srcIdx, 1)[0];
        state.questions.splice(targetIdx, 0, moved);
        renderQuestionsBuilder({ preserveScroll: true });
        scrollToQuestion(targetIdx, { behavior: 'smooth' });
      });
    }

    const promptInp = card.querySelector('.ca-q-prompt');
    if (promptInp) {
      promptInp.addEventListener('input', () => {
        const i = parseInt(promptInp.dataset.idx, 10);
        const q = state.questions[i];
        if (!q) return;
        const prevBlanks = shared.countBlanksInPrompt(q.prompt_text);
        q.prompt_text = promptInp.value;
        if (q.question_type === 'fill_blank' && shared.countBlanksInPrompt(q.prompt_text) !== prevBlanks) {
          syncFillBlanksArray(q);
          refreshTypeBodyInPlace(i);
          return;
        }
        syncQuestionValidationUi(i);
      });
    }

    const ptsInp = card.querySelector('.ca-q-points');
    if (ptsInp) {
      ptsInp.addEventListener('input', () => {
        const i = parseInt(ptsInp.dataset.idx, 10);
        if (!state.questions[i]) return;
        state.questions[i].points = parseFloat(ptsInp.value) || 1;
        updateCountsHeader();
        syncQuestionValidationUi(i);
      });
    }

    const expInp = card.querySelector('.ca-q-explanation');
    if (expInp) {
      expInp.addEventListener('input', () => {
        const i = parseInt(expInp.dataset.idx, 10);
        if (!state.questions[i]) return;
        state.questions[i].explanation = expInp.value;
        syncQuestionValidationUi(i);
      });
      if (window.Admin && typeof window.Admin.attachMultilineNoteFields === 'function') {
        window.Admin.attachMultilineNoteFields(card, { maxLen: shared.LIMITS.EXPLANATION });
      }
    }

    const typeHost = card.querySelector('[data-role="type-editor-host"]');
    if (typeHost) bindTypeEditorEvents(typeHost);
  }

  function bindTypeEditorEvents(scope) {
    if (!scope) return;
    const shared = S();

    // MCQ events
    scope.querySelectorAll('.ca-mcq-multi').forEach(chk => chk.addEventListener('change', () => {
      const i = parseInt(chk.dataset.idx, 10);
      const q = state.questions[i];
      q.question_payload.allow_multiple = chk.checked;
      if (!chk.checked && q.answer_payload.correct_option_ids.length > 1) {
        q.answer_payload.correct_option_ids = [q.answer_payload.correct_option_ids[0]];
      }
      refreshTypeBodyInPlace(i);
    }));

    scope.querySelectorAll('.ca-mcq-correct').forEach(inp => inp.addEventListener('change', () => {
      const i = parseInt(inp.dataset.idx, 10);
      const q = state.questions[i];
      const optId = inp.dataset.optId;
      if (q.question_payload.allow_multiple) {
        const set = new Set(q.answer_payload.correct_option_ids || []);
        if (inp.checked) set.add(optId);
        else set.delete(optId);
        q.answer_payload.correct_option_ids = Array.from(set);
      } else {
        q.answer_payload.correct_option_ids = [optId];
      }
      syncQuestionValidationUi(i);
    }));

    scope.querySelectorAll('.ca-mcq-opt-text').forEach(inp => inp.addEventListener('input', () => {
      const i = parseInt(inp.dataset.idx, 10);
      const oi = parseInt(inp.dataset.oi, 10);
      state.questions[i].question_payload.options[oi].text = inp.value;
      syncQuestionValidationUi(i);
    }));

    scope.querySelectorAll('.ca-mcq-add-opt').forEach(b => b.addEventListener('click', () => {
      const i = parseInt(b.dataset.idx, 10);
      const opts = state.questions[i].question_payload.options;
      if (opts.length >= 6) return;
      opts.push({ id: `opt_${Date.now()}_${opts.length + 1}`, text: '' });
      refreshTypeBodyInPlace(i);
    }));

    scope.querySelectorAll('.ca-mcq-del-opt').forEach(b => b.addEventListener('click', () => {
      const i = parseInt(b.dataset.idx, 10);
      const oi = parseInt(b.dataset.oi, 10);
      const q = state.questions[i];
      if (q.question_payload.options.length <= 2) return;
      const removed = q.question_payload.options.splice(oi, 1)[0];
      q.answer_payload.correct_option_ids = (q.answer_payload.correct_option_ids || []).filter(id => id !== removed.id);
      if (q.answer_payload.correct_option_ids.length === 0) {
        q.answer_payload.correct_option_ids = [q.question_payload.options[0].id];
      }
      refreshTypeBodyInPlace(i);
    }));

    // True/False
    scope.querySelectorAll('.ca-tf-radio').forEach(r => r.addEventListener('change', () => {
      const i = parseInt(r.dataset.idx, 10);
      state.questions[i].answer_payload.correct_boolean = (r.value === 'true');
      syncQuestionValidationUi(i);
    }));

    // Fill Blank
    scope.querySelectorAll('.ca-fb-insert-blank').forEach(b => b.addEventListener('click', () => {
      const i = parseInt(b.dataset.idx, 10);
      const q = state.questions[i];
      q.prompt_text = (q.prompt_text || '').trimEnd() + (q.prompt_text ? ' ___' : '___');
      const card = scope.closest('.ca-q-card');
      const promptInp = card ? card.querySelector('.ca-q-prompt') : null;
      if (promptInp) promptInp.value = q.prompt_text;
      syncFillBlanksArray(q);
      refreshTypeBodyInPlace(i);
      if (promptInp) {
        try { promptInp.focus({ preventScroll: true }); } catch (e) {}
      }
    }));

    scope.querySelectorAll('.ca-fb-blank-ans').forEach(ta => ta.addEventListener('input', () => {
      const i = parseInt(ta.dataset.idx, 10);
      const bi = parseInt(ta.dataset.bi, 10);
      const list = ta.value.split(/[\n|]+/).map(x => x.trim()).filter(Boolean);
      state.questions[i].answer_payload.blanks[bi] = { accepted: list };
      syncQuestionValidationUi(i);
    }));

    scope.querySelectorAll('.ca-fb-opt').forEach(chk => chk.addEventListener('change', () => {
      const i = parseInt(chk.dataset.idx, 10);
      state.questions[i].question_payload[chk.dataset.key] = chk.checked;
      syncQuestionValidationUi(i);
    }));

    scope.querySelectorAll('.ca-fb-mode').forEach(sel => sel.addEventListener('change', () => {
      const i = parseInt(sel.dataset.idx, 10);
      state.questions[i].question_payload.input_mode = sel.value;
      refreshTypeBodyInPlace(i);
    }));

    scope.querySelectorAll('.ca-fb-bank-input').forEach(inp => inp.addEventListener('input', () => {
      const i = parseInt(inp.dataset.idx, 10);
      state.questions[i].question_payload.word_bank = inp.value.split(/[\n|]+/).map(x => x.trim()).filter(Boolean);
      syncQuestionValidationUi(i);
    }));

    scope.querySelectorAll('.ca-fb-fill-bank').forEach(b => b.addEventListener('click', () => {
      const i = parseInt(b.dataset.idx, 10);
      const q = state.questions[i];
      const existing = new Set((q.question_payload.word_bank || []).map(x => x.trim()).filter(Boolean));
      (q.answer_payload.blanks || []).forEach(bl => {
        if (bl.accepted && bl.accepted[0]) existing.add(bl.accepted[0].trim());
      });
      q.question_payload.word_bank = Array.from(existing);
      refreshTypeBodyInPlace(i);
    }));

    // Translation
    scope.querySelectorAll('.ca-tr-dir').forEach(sel => sel.addEventListener('change', () => {
      const i = parseInt(sel.dataset.idx, 10);
      state.questions[i].question_payload.direction = sel.value;
    }));
    scope.querySelectorAll('.ca-tr-manual').forEach(chk => chk.addEventListener('change', () => {
      const i = parseInt(chk.dataset.idx, 10);
      state.questions[i].question_payload.requires_manual_grading = chk.checked;
      refreshTypeBodyInPlace(i);
    }));
    scope.querySelectorAll('.ca-tr-ans-item').forEach(ta => ta.addEventListener('input', () => {
      const i = parseInt(ta.dataset.idx, 10);
      const aIdx = parseInt(ta.dataset.aidx, 10);
      const q = state.questions[i];
      if (!q) return;
      if (!q.answer_payload) q.answer_payload = {};
      if (!Array.isArray(q.answer_payload.accepted_answers) || q.answer_payload.accepted_answers.length === 0) {
        q.answer_payload.accepted_answers = [''];
      }
      q.answer_payload.accepted_answers[aIdx] = ta.value;
      syncQuestionValidationUi(i);
    }));
    scope.querySelectorAll('.ca-tr-add-ans').forEach(btn => btn.addEventListener('click', () => {
      const i = parseInt(btn.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      if (!q.answer_payload) q.answer_payload = {};
      if (!Array.isArray(q.answer_payload.accepted_answers) || q.answer_payload.accepted_answers.length === 0) {
        q.answer_payload.accepted_answers = [''];
      }
      q.answer_payload.accepted_answers.push('');
      refreshTypeBodyInPlace(i);
    }));
    scope.querySelectorAll('.ca-tr-del-ans').forEach(btn => btn.addEventListener('click', () => {
      const i = parseInt(btn.dataset.idx, 10);
      const aIdx = parseInt(btn.dataset.aidx, 10);
      const q = state.questions[i];
      if (!q || !q.answer_payload || !Array.isArray(q.answer_payload.accepted_answers)) return;
      if (q.answer_payload.accepted_answers.length > 1) {
        q.answer_payload.accepted_answers.splice(aIdx, 1);
        refreshTypeBodyInPlace(i);
      }
    }));

    // Word Order
    scope.querySelectorAll('.ca-wo-sentence').forEach(inp => inp.addEventListener('input', () => {
      const i = parseInt(inp.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      if (!q.answer_payload) q.answer_payload = {};
      q.answer_payload.correct_sentence = inp.value;
      delete q.answer_payload.accepted_arrangements;
      syncQuestionValidationUi(i);
    }));
    scope.querySelectorAll('.ca-wo-split-btn').forEach(b => b.addEventListener('click', () => {
      const i = parseInt(b.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      if (!q.answer_payload) q.answer_payload = {};
      const parts = shared.tokenizeSentenceForWordOrder(q.answer_payload.correct_sentence || '');
      q.answer_payload.tokens = parts.map((txt, ti) => ({ id: `t_${ti + 1}`, text: txt }));
      delete q.answer_payload.accepted_arrangements;
      refreshTypeBodyInPlace(i);
    }));
    scope.querySelectorAll('.ca-wo-tokens-edit').forEach(inp => inp.addEventListener('input', () => {
      const i = parseInt(inp.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      if (!q.answer_payload) q.answer_payload = {};
      const parts = inp.value.split('|').map(x => x.trim()).filter(Boolean);
      const tokens = parts.map((txt, ti) => ({ id: `t_${ti + 1}`, text: txt }));
      q.answer_payload.tokens = tokens;
      delete q.answer_payload.accepted_arrangements;
      const badgeHost = scope.querySelector('[data-role="wo-token-badges"]');
      if (badgeHost) {
        badgeHost.innerHTML = tokens.map((t, ti) => `<span class="import-badge-pill">${ti + 1}. ${shared.escapeHtml(t.text)}</span>`).join('');
      }
      syncQuestionValidationUi(i);
    }));
    scope.querySelectorAll('.ca-wo-distractors').forEach(inp => inp.addEventListener('input', () => {
      const i = parseInt(inp.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      if (!q.answer_payload) q.answer_payload = {};
      const parts = inp.value.split('|').map(x => x.trim()).filter(Boolean);
      q.answer_payload.distractor_tokens = parts.map((txt, ti) => ({ id: `d_${ti + 1}`, text: txt }));
      delete q.answer_payload.accepted_arrangements;
      syncQuestionValidationUi(i);
    }));
    scope.querySelectorAll('.ca-wo-alt-sentences').forEach(ta => ta.addEventListener('input', () => {
      const i = parseInt(ta.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      if (!q.answer_payload) q.answer_payload = {};
      q.answer_payload.accepted_sentences = ta.value.split('\n').map(x => x.trim()).filter(Boolean);
      delete q.answer_payload.accepted_arrangements;
      syncQuestionValidationUi(i);
    }));

    // Matching
    scope.querySelectorAll('.ca-match-left').forEach(inp => inp.addEventListener('input', () => {
      const i = parseInt(inp.dataset.idx, 10);
      const pi = parseInt(inp.dataset.pi, 10);
      state.questions[i].answer_payload.pairs[pi].left_text = inp.value;
      syncQuestionValidationUi(i);
    }));
    scope.querySelectorAll('.ca-match-right').forEach(inp => inp.addEventListener('input', () => {
      const i = parseInt(inp.dataset.idx, 10);
      const pi = parseInt(inp.dataset.pi, 10);
      state.questions[i].answer_payload.pairs[pi].right_text = inp.value;
      syncQuestionValidationUi(i);
    }));
    scope.querySelectorAll('.ca-match-add-pair').forEach(b => b.addEventListener('click', () => {
      const i = parseInt(b.dataset.idx, 10);
      const pairs = state.questions[i].answer_payload.pairs;
      if (pairs.length >= 12) return;
      pairs.push({ left_text: '', right_text: '' });
      refreshTypeBodyInPlace(i);
    }));
    scope.querySelectorAll('.ca-match-del-pair').forEach(b => b.addEventListener('click', () => {
      const i = parseInt(b.dataset.idx, 10);
      const pi = parseInt(b.dataset.pi, 10);
      const pairs = state.questions[i].answer_payload.pairs;
      if (pairs.length <= 2) return;
      pairs.splice(pi, 1);
      refreshTypeBodyInPlace(i);
    }));

    // Dictation (Nghe viết)
    async function loadSignedUrlForDictationQuestion(q, idx) {
      const ap = q && q.question_payload && q.question_payload.audio_path;
      if (!ap || !window.Admin || typeof window.Admin.getDictationAudioPlayUrl !== 'function') return;
      try {
        const url = await window.Admin.getDictationAudioPlayUrl(ap);
        if (url) {
          state.dictAudioUrlMap.set(ap, url);
          refreshTypeBodyInPlace(idx);
        }
      } catch (err) {
        dictUploadTasks.set(q, {
          ...(dictUploadTasks.get(q) || {}),
          errorMsg: err.message || 'Không tải được đường dẫn nghe thử audio.'
        });
        refreshTypeBodyInPlace(idx);
      }
    }

    scope.querySelectorAll('.ca-dict-load-preview').forEach(b => b.addEventListener('click', () => {
      const i = parseInt(b.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      b.disabled = true;
      b.textContent = '⏳ Đang nạp...';
      void loadSignedUrlForDictationQuestion(q, i);
    }));

    // Tự động làm mới signed URL khi trình nghe thử phía giáo viên gặp lỗi hết hạn
    scope.querySelectorAll('.ca-dict-admin-audio').forEach(audioEl => {
      audioEl.addEventListener('error', async () => {
        if (audioEl.dataset.retried === '1') return;
        const ap = audioEl.dataset.audioPath;
        if (!ap || !window.Admin || typeof window.Admin.getDictationAudioPlayUrl !== 'function') return;
        audioEl.dataset.retried = '1';
        const resumeAt = Number(audioEl.currentTime || 0);
        try {
          const freshUrl = await window.Admin.getDictationAudioPlayUrl(ap, { forceRefresh: true });
          if (freshUrl) {
            state.dictAudioUrlMap.set(ap, freshUrl);
            audioEl.src = freshUrl;
            audioEl.addEventListener('loadedmetadata', () => {
              if (resumeAt > 0) {
                try { audioEl.currentTime = resumeAt; } catch (_) {}
              }
            }, { once: true });
            audioEl.load();
          }
        } catch (err) {
          console.error('[DictationAudio] Làm mới audio nghe thử giáo viên thất bại:', err);
        }
      });
    });

    scope.querySelectorAll('.ca-dict-pick-btn').forEach(b => b.addEventListener('click', () => {
      const i = parseInt(b.dataset.idx, 10);
      const fileInput = scope.querySelector(`.ca-dict-file-input[data-idx="${i}"]`);
      if (fileInput) {
        fileInput.value = '';
        fileInput.click();
      }
    }));

    scope.querySelectorAll('.ca-dict-file-input').forEach(inp => inp.addEventListener('change', async () => {
      const i = parseInt(inp.dataset.idx, 10);
      const q = state.questions[i];
      const file = inp.files && inp.files[0];
      if (!q || !file) return;
      const scopeAssignId = state.editingAssignmentId || state.draftAssignmentId;
      if (!state.classId || !scopeAssignId) {
        dictUploadTasks.set(q, { errorMsg: 'Thiếu mã lớp học hoặc mã bài tập để tải audio lên.' });
        refreshTypeBodyInPlace(i);
        return;
      }

      const prevTask = dictUploadTasks.get(q);
      if (prevTask && typeof prevTask.cancelFn === 'function') {
        try { prevTask.cancelFn(); } catch (_) {}
      }

      dictUploadTasks.set(q, { uploading: true, pct: 0, fileName: file.name, errorMsg: '', warningMsg: '' });
      refreshTypeBodyInPlace(i);

      try {
        const probe = await probeAudioFileForDictation(file);
        const curTask = dictUploadTasks.get(q) || {};
        curTask.warningMsg = probe.isSafariWarn
          ? 'Safari trên iPhone có thể không phát được định dạng .ogg / .webm.'
          : '';
        dictUploadTasks.set(q, curTask);

        const uploaded = await window.Admin.uploadDictationAudio({
          classId: state.classId,
          assignmentId: scopeAssignId,
          file: probe.file,
          onProgress: (pct) => {
            const t = dictUploadTasks.get(q);
            if (!t || !t.uploading) return;
            t.pct = pct;
            const liveIdx = state.questions.indexOf(q);
            const card = liveIdx >= 0 ? document.querySelector(`.ca-q-card[data-qidx="${liveIdx}"]`) : null;
            const fill = card && card.querySelector('.ca-upload-progress-fill');
            if (fill) fill.style.width = `${pct}%`;
          },
          onRegisterCancel: (cancelFn) => {
            const t = dictUploadTasks.get(q);
            if (t) t.cancelFn = cancelFn;
          }
        });

        const oldPath = q.question_payload && q.question_payload.audio_path;
        state.sessionUploadedPaths.add(uploaded.path);
        q.question_payload = {
          ...(q.question_payload || {}),
          audio_path: uploaded.path,
          audio_duration_sec: probe.durationSec,
          audio_mime: uploaded.mime
        };

        try {
          const signedUrl = await window.Admin.getDictationAudioPlayUrl(uploaded.path);
          if (signedUrl) state.dictAudioUrlMap.set(uploaded.path, signedUrl);
        } catch (_) {}

        dictUploadTasks.set(q, { uploading: false, pct: 100, warningMsg: curTask.warningMsg, errorMsg: '' });
        const liveIdx = state.questions.indexOf(q);
        if (liveIdx >= 0) refreshTypeBodyInPlace(liveIdx);

        if (oldPath && oldPath !== uploaded.path) {
          void releaseRemovedDictationPath(oldPath, q);
        }
      } catch (err) {
        const liveIdx = state.questions.indexOf(q);
        if (err && err.aborted) {
          dictUploadTasks.set(q, { uploading: false, pct: 0, errorMsg: '' });
        } else {
          dictUploadTasks.set(q, {
            uploading: false,
            pct: 0,
            errorMsg: (err && err.message) ? err.message : 'Không tải được file âm thanh lên.'
          });
        }
        if (liveIdx >= 0) refreshTypeBodyInPlace(liveIdx);
      }
    }));

    scope.querySelectorAll('.ca-dict-cancel-upload').forEach(b => b.addEventListener('click', () => {
      const i = parseInt(b.dataset.idx, 10);
      const q = state.questions[i];
      const t = q && dictUploadTasks.get(q);
      if (t && typeof t.cancelFn === 'function') {
        t.cancelFn();
      }
    }));

    scope.querySelectorAll('.ca-dict-remove-audio').forEach(b => b.addEventListener('click', async () => {
      if (state.questionsLocked) return;
      const i = parseInt(b.dataset.idx, 10);
      const q = state.questions[i];
      if (!q || !q.question_payload || !q.question_payload.audio_path) return;
      const oldPath = q.question_payload.audio_path;
      q.question_payload.audio_path = '';
      q.question_payload.audio_duration_sec = null;
      q.question_payload.audio_mime = '';
      dictUploadTasks.delete(q);
      refreshTypeBodyInPlace(i);
      await releaseRemovedDictationPath(oldPath, q);
    }));

    scope.querySelectorAll('.ca-dict-hanzi').forEach(ta => ta.addEventListener('input', () => {
      const i = parseInt(ta.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      if (!q.answer_payload) q.answer_payload = {};
      q.answer_payload.script_hanzi = ta.value;
      const card = scope.closest('.ca-q-card');
      const cnt = card && card.querySelector('[data-role="dict-hanzi-cnt"]');
      if (cnt) cnt.textContent = `${ta.value.length}/${shared.LIMITS.DICTATION_SCRIPT}`;
      syncQuestionValidationUi(i);
    }));

    scope.querySelectorAll('.ca-dict-pinyin').forEach(ta => ta.addEventListener('input', () => {
      const i = parseInt(ta.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      if (!q.answer_payload) q.answer_payload = {};
      q.answer_payload.script_pinyin = ta.value;
      const card = scope.closest('.ca-q-card');
      const cnt = card && card.querySelector('[data-role="dict-pinyin-cnt"]');
      if (cnt) cnt.textContent = `${ta.value.length}/${shared.LIMITS.DICTATION_SCRIPT}`;
      syncQuestionValidationUi(i);
    }));

    scope.querySelectorAll('.ca-dict-meaning').forEach(inp => inp.addEventListener('input', () => {
      const i = parseInt(inp.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      if (!q.answer_payload) q.answer_payload = {};
      q.answer_payload.meaning_vi = inp.value;
      syncQuestionValidationUi(i);
    }));

    scope.querySelectorAll('.ca-dict-variants').forEach(ta => ta.addEventListener('input', () => {
      const i = parseInt(ta.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      if (!q.answer_payload) q.answer_payload = {};
      q.answer_payload.accepted_variants = ta.value.split('\n').map(x => x.trim()).filter(Boolean);
      syncQuestionValidationUi(i);
    }));

    scope.querySelectorAll('.ca-dict-max-plays').forEach(inp => inp.addEventListener('input', () => {
      const i = parseInt(inp.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      const val = inp.value.trim();
      q.question_payload.max_plays = val === '' ? '' : parseInt(val, 10);
      syncQuestionValidationUi(i);
    }));

    scope.querySelectorAll('.ca-dict-mode').forEach(sel => sel.addEventListener('change', () => {
      const i = parseInt(sel.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      q.question_payload.typing_mode = sel.value;
      refreshTypeBodyInPlace(i);
    }));

    scope.querySelectorAll('.ca-dict-speed').forEach(chk => chk.addEventListener('change', () => {
      const i = parseInt(chk.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      const checked = Array.from(scope.querySelectorAll(`.ca-dict-speed[data-idx="${i}"]:checked`))
        .map(elChk => Number(elChk.value))
        .sort((a, b) => a - b);
      q.question_payload.playback_speeds = checked;
      syncQuestionValidationUi(i);
    }));

    scope.querySelectorAll('.ca-dict-ignore-tones').forEach(chk => chk.addEventListener('change', () => {
      const i = parseInt(chk.dataset.idx, 10);
      const q = state.questions[i];
      if (!q) return;
      q.question_payload.ignore_pinyin_tones = chk.checked;
      syncQuestionValidationUi(i);
    }));
  }

  function bindQuestionCardEvents(container) {
    container.querySelectorAll('.ca-q-card').forEach(card => {
      bindCardElementEvents(card);
    });
  }

  // ---------------------------------------------------------------------------
  // BƯỚC 4: TỔNG QUAN KIỂM TRA & XEM TRƯỚC NHƯ HỌC VIÊN
  // ---------------------------------------------------------------------------
  function renderStep4SummaryAndValidation() {
    const shared = S();
    const title = (el('assign-title') && el('assign-title').value.trim()) || '';
    const picker = getDueDatePicker();
    const dueState = picker ? picker.getValidationState() : null;
    const dueDate = dueState ? dueState.iso : ((el('assign-due-date') && el('assign-due-date').value) || '');
    const rewardXp = (el('assign-xp') && el('assign-xp').value) || 30;
    const settings = readSettingsFromDom();

    const checkPublish = shared.validateCustomAssignment({
      title,
      dueDate,
      rewardXp,
      settings,
      questions: state.questions,
      isPublished: true
    });
    if (dueState && (!dueState.valid || dueState.blocked)) {
      checkPublish.valid = false;
      checkPublish.errors.unshift(dueState.errorText || 'Hạn chót đã qua rồi, hãy chọn lại');
    }

    const valBox = el('ca-validation-summary');
    if (valBox) {
      if (checkPublish.valid) {
        valBox.innerHTML = `
          <div style="padding: 12px 14px; border-radius: var(--radius-sm); background: var(--success-bg); border: 1px solid var(--success-border); color: var(--success); font-size: 13.5px; font-weight: 600;">
            ✅ Bài tập hợp lệ và sẵn sàng giao! Gồm <strong>${state.questions.length} câu hỏi</strong> · Tổng <strong>${Math.round(state.questions.reduce((s, q) => s + Number(q.points || 1), 0) * 100) / 100} điểm</strong>.
          </div>
        `;
      } else {
        valBox.innerHTML = `
          <div style="padding: 12px 14px; border-radius: var(--radius-sm); background: var(--danger-bg); border: 1px solid var(--danger-border); color: var(--danger); font-size: 13px;">
            <div style="font-weight: 700; margin-bottom: 6px;">⚠️ Vui lòng kiểm tra lại các lỗi sau trước khi Giao ngay (hoặc chọn Lưu nháp để hoàn thiện sau):</div>
            <ul style="margin: 0 0 0 18px; padding: 0;">${checkPublish.errors.map(err => `<li>${shared.escapeHtml(err)}</li>`).join('')}</ul>
          </div>
        `;
      }
    }

    const overviewCard = el('ca-overview-card');
    if (overviewCard) {
      const revealLabels = {
        immediate: 'Hiện đáp án ngay sau mỗi câu',
        after_submit: 'Hiện đáp án sau khi nộp bài',
        after_due: 'Chỉ hiện đáp án sau hạn chót',
        never: 'Không hiển thị đáp án'
      };
      const dueSummaryText = (dueDate && window.DateTimeVN)
        ? window.DateTimeVN.formatDeadlineSummary(dueDate)
        : (dueDate || '(Chưa chọn)');
      overviewCard.innerHTML = `
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; font-size: 13px;">
          <div><span style="color: var(--text-muted);">Tiêu đề:</span><br><strong>${shared.escapeHtml(title || '(Chưa đặt)')}</strong></div>
          <div><span style="color: var(--text-muted);">Hạn nộp (24 giờ VN):</span><br><strong>${shared.escapeHtml(dueSummaryText)}</strong></div>
          <div><span style="color: var(--text-muted);">Xáo trộn:</span><br><strong>${settings.shuffle_questions ? 'Xáo câu' : 'Giữ câu'} · ${settings.shuffle_options ? 'Xáo đáp án' : 'Giữ đáp án'}</strong></div>
          <div><span style="color: var(--text-muted);">Thời gian & Lượt:</span><br><strong>${settings.time_limit_minutes ? settings.time_limit_minutes + ' phút' : 'Không giới hạn'} · ${settings.max_attempts ? settings.max_attempts + ' lượt' : 'Vô hạn lượt'}</strong></div>
          <div><span style="color: var(--text-muted);">Ngưỡng đạt & Đáp án:</span><br><strong>≥ ${settings.pass_score_percent}% · ${shared.escapeHtml(revealLabels[settings.answer_reveal_mode] || '')}</strong></div>
        </div>
      `;
    }
  }

  function launchInlineStudentPreview() {
    const shared = S();
    const host = el('ca-preview-inline-host');
    if (!host) return;
    showModalAlert('');
    if (state.questions.length === 0) {
      showModalAlert('Hãy thêm ít nhất 1 câu hỏi ở Bước 2 để xem trước!');
      return;
    }
    if (!window.StudentCustomAssignment || typeof window.StudentCustomAssignment.renderPreviewInContainer !== 'function') {
      showModalAlert('Chưa nạp xong giao diện xem trước học viên!');
      return;
    }

    const settings = readSettingsFromDom();
    const title = (el('assign-title') && el('assign-title').value.trim()) || 'Xem trước bài tập';
    const picker = getDueDatePicker();
    const dueState = picker ? picker.getValidationState() : null;
    const dueDate = (dueState && dueState.iso) || (el('assign-due-date') && el('assign-due-date').value) || new Date(Date.now() + 86400000).toISOString();
    const rewardXp = (el('assign-xp') && el('assign-xp').value) || 30;

    if (shared && typeof shared.validateCustomAssignment === 'function') {
      const check = shared.validateCustomAssignment({
        title,
        dueDate,
        rewardXp,
        settings,
        questions: state.questions,
        isPublished: true
      });
      if (!check.valid) {
        showModalAlert(check.errors.slice(0, 3).join(' '));
        const firstErrIdx = state.questionsLocked ? -1 : findFirstInvalidQuestionIndex();
        if (firstErrIdx !== -1) {
          if (state.step !== 2) goToStep(2);
          focusFirstInvalidQuestion(firstErrIdx);
        }
        return;
      }
    }

    const preparedQuestions = (shared && typeof shared.prepareQuestionsForSave === 'function')
      ? shared.prepareQuestionsForSave(state.questions)
      : state.questions;

    host.style.display = 'block';
    window.StudentCustomAssignment.renderPreviewInContainer(host, {
      title,
      settings,
      questions: preparedQuestions
    });
  }

  // ---------------------------------------------------------------------------
  // LƯU NHÁP / GIAO NGAY LÊN SUPABASE RPC
  // ---------------------------------------------------------------------------
  async function handleSaveCustomAssignment(isPublished) {
    const shared = S();
    showModalAlert('');

    const title = (el('assign-title') && el('assign-title').value.trim()) || '';
    const lessonId = (el('assign-lesson') && el('assign-lesson').value) || null;
    const picker = getDueDatePicker();
    const dueState = picker ? picker.getValidationState() : null;
    const dueDateRaw = dueState ? dueState.iso : ((el('assign-due-date') && el('assign-due-date').value) || '');
    const rewardXp = (el('assign-xp') && el('assign-xp').value) || 30;
    const description = (el('assign-desc') && el('assign-desc').value.trim()) || '';
    const settings = readSettingsFromDom();

    if (dueState && (!dueState.valid || (isPublished && dueState.blocked))) {
      showModalAlert(dueState.errorText || 'Hạn chót đã qua rồi, hãy chọn lại');
      if (state.step !== 1) goToStep(1);
      picker.focus();
      return;
    }

    const check = shared.validateCustomAssignment({
      title,
      dueDate: dueDateRaw,
      rewardXp,
      settings,
      questions: state.questions,
      isPublished
    });

    if (!check.valid) {
      showModalAlert(check.errors.slice(0, 3).join(' '));
      const firstErrIdx = state.questionsLocked ? -1 : findFirstInvalidQuestionIndex();
      if (firstErrIdx !== -1) {
        if (state.step !== 2) goToStep(2);
        focusFirstInvalidQuestion(firstErrIdx);
      } else if ((!title || !dueDateRaw) && state.step !== 1) {
        goToStep(1);
        if (!title && el('assign-title')) {
          try { el('assign-title').focus(); } catch (e) {}
        } else if (picker) {
          picker.focus();
        }
      }
      return;
    }

    const anyUploading = state.questions.some(q => {
      const t = dictUploadTasks.get(q);
      return Boolean(t && t.uploading);
    });
    if (anyUploading) {
      showModalAlert('Đang có file âm thanh đang tải lên. Vui lòng đợi hoàn tất hoặc hủy trước khi lưu!');
      return;
    }

    const serverDueIso = window.DateTimeVN
      ? window.DateTimeVN.toServerIso(dueDateRaw)
      : new Date(dueDateRaw).toISOString();

    if (isPublished && window.DateTimeVN && typeof window.DateTimeVN.openAssignConfirmModal === 'function') {
      const classNameEl = el('class-detail-name');
      const totalPts = Math.round(state.questions.reduce((s, q) => s + Number(q.points || 1), 0) * 100) / 100;
      const confirmed = await window.DateTimeVN.openAssignConfirmModal({
        title,
        className: classNameEl ? classNameEl.textContent.trim() : '',
        dueIso: serverDueIso,
        rewardXp: parseInt(rewardXp || 30, 10),
        extraLine: `${state.questions.length} câu hỏi · Tổng ${totalPts} điểm`,
        confirmLabel: state.editingAssignmentId ? '💾 Xác nhận lưu & giao bài' : '🚀 Xác nhận giao ngay'
      });
      if (!confirmed) return;
    }

    const draftBtn = el('btn-ca-save-draft');
    const pubBtn = el('btn-ca-publish');
    try {
      if (draftBtn) draftBtn.disabled = true;
      if (pubBtn) pubBtn.disabled = true;
      if (pubBtn && isPublished) pubBtn.textContent = '⏳ Đang giao bài...';
      if (draftBtn && !isPublished) draftBtn.textContent = '⏳ Đang lưu nháp...';

      const preparedQuestions = (shared && typeof shared.prepareQuestionsForSave === 'function')
        ? shared.prepareQuestionsForSave(state.questions)
        : state.questions;

      const res = await window.Admin.upsertCustomAssignment({
        assignmentId: state.editingAssignmentId,
        classId: state.classId,
        lessonId,
        title,
        description,
        dueDate: serverDueIso,
        rewardXp: parseInt(rewardXp || 30, 10),
        isPublished,
        customSettings: settings,
        questions: preparedQuestions,
        metadataOnly: Boolean(state.questionsLocked),
        clientAssignmentId: state.editingAssignmentId ? null : state.draftAssignmentId
      });

      // Các file vừa tải lên trong phiên này đã gắn vào bài trên DB -> không dọn nữa
      state.sessionUploadedPaths.clear();
      // Xóa các file audio cũ bị thay thế/bỏ ra bằng Storage API sau khi lưu DB thành công
      if (state.pendingDeletePaths.size > 0 && window.Admin && typeof window.Admin.deleteDictationAudioPaths === 'function') {
        const toDelete = Array.from(state.pendingDeletePaths).filter(p => !isAudioPathUsedElsewhere(p, null));
        state.pendingDeletePaths.clear();
        if (toDelete.length > 0) {
          try {
            await window.Admin.deleteDictationAudioPaths(toDelete);
          } catch (delAudioErr) {
            console.warn('Đã lưu bài nhưng dọn audio cũ chưa hoàn tất:', delAudioErr);
          }
        }
      }

      const modal = el('modal-create-assignment');
      if (modal) modal.classList.remove('active');

      if (typeof state.onSavedCallback === 'function') {
        await state.onSavedCallback(isPublished
          ? `Đã giao bài tập tự soạn "${title}" cho cả lớp!`
          : `Đã lưu bản nháp "${title}" (học viên chưa thấy cho tới khi bấm Giao ngay).`, res);
      }
    } catch (err) {
      console.error('Lỗi lưu bài tập tự soạn:', err);
      const friendly = (shared && typeof shared.formatRpcError === 'function')
        ? shared.formatRpcError(err, 'Chưa lưu được bài. Vui lòng thử lại!', 'Chưa lưu được bài.')
        : 'Chưa lưu được bài. Vui lòng thử lại!';
      showModalAlert(friendly);
    } finally {
      if (draftBtn) {
        draftBtn.disabled = false;
        draftBtn.textContent = '💾 Lưu nháp';
      }
      if (pubBtn) {
        pubBtn.disabled = false;
        pubBtn.textContent = (state.editingAssignmentId && state.alreadyPublished) ? '💾 Lưu cập nhật' : '🚀 Giao ngay cho lớp';
      }
    }
  }

  // ---------------------------------------------------------------------------
  // MODAL SINH NHANH TỪ TỪ VỰNG (KHO TỪ VỰNG & BÀI HỌC X)
  // ---------------------------------------------------------------------------
  function showGenAlert(msg, type = 'danger') {
    const box = el('ca-gen-alert');
    if (!box) return;
    if (!msg) {
      box.className = 'alert';
      box.textContent = '';
      return;
    }
    box.className = `alert alert-${type} show`;
    box.textContent = msg;
  }

  function updateGenSelectionCounter() {
    const shared = S();
    const count = genState.selectedMap.size;
    if (el('ca-gen-selected-count')) {
      el('ca-gen-selected-count').textContent = `Đã chọn: ${count} từ`;
    }
    const pageCheckboxes = Array.from(document.querySelectorAll('.chk-ca-gen-vocab'));
    if (el('chk-ca-gen-page-all')) {
      el('chk-ca-gen-page-all').checked = pageCheckboxes.length > 0 && pageCheckboxes.every(c => c.checked);
    }
    if (el('ca-gen-count') && count > 0) {
      const curVal = parseInt(el('ca-gen-count').value, 10);
      if (!curVal || curVal > count) el('ca-gen-count').value = String(Math.min(count, Math.max(1, shared.MAX_QUESTIONS - state.questions.length)));
    }
  }

  async function loadGenWarehousePage() {
    const tbody = el('ca-gen-table-body');
    if (!tbody) return;
    const shared = S();
    showGenAlert('');
    tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 20px; color: var(--text-muted);">⏳ Đang tải kho từ vựng (phân trang server)...</td></tr>';

    try {
      const hskLevel = el('ca-gen-hsk') ? el('ca-gen-hsk').value : 'all';
      const search = el('ca-gen-search') ? el('ca-gen-search').value.trim() : '';
      const sortBy = el('ca-gen-sort') ? el('ca-gen-sort').value : 'sort_order';

      const res = await window.Admin.getVocabularies({
        hskLevel,
        search,
        sortBy,
        page: genState.page,
        limit: genState.pageSize
      });

      genState.currentRows = Array.isArray(res && res.data) ? res.data : [];
      const total = Number((res && res.total) || 0);
      genState.totalPages = Math.max(1, Number((res && res.totalPages) || 1));

      if (el('ca-gen-page-info')) {
        const from = total === 0 ? 0 : (genState.page - 1) * genState.pageSize + 1;
        const to = Math.min(genState.page * genState.pageSize, total);
        el('ca-gen-page-info').textContent = total === 0 ? 'Không tìm thấy từ nào' : `Hiển thị ${from}–${to} / ${total.toLocaleString('vi-VN')} từ`;
      }
      if (el('ca-gen-page-indicator')) el('ca-gen-page-indicator').textContent = `Trang ${genState.page} / ${genState.totalPages}`;
      if (el('btn-ca-gen-prev')) el('btn-ca-gen-prev').disabled = genState.page <= 1;
      if (el('btn-ca-gen-next')) el('btn-ca-gen-next').disabled = genState.page >= genState.totalPages;

      if (genState.currentRows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 20px; color: var(--text-muted);">Không có từ vựng nào khớp điều kiện lọc.</td></tr>';
        updateGenSelectionCounter();
        return;
      }

      tbody.innerHTML = genState.currentRows.map((w, i) => {
        const checked = genState.selectedMap.has(w.id);
        const stt = (w.sort_order !== null && w.sort_order !== undefined) ? w.sort_order : ((genState.page - 1) * genState.pageSize + i + 1);
        return `
          <tr>
            <td style="text-align: center;"><input type="checkbox" class="chk-ca-gen-vocab" value="${shared.escapeHtml(w.id)}" ${checked ? 'checked' : ''} style="width: 16px; height: 16px;"></td>
            <td style="text-align: center; font-weight: 700; color: var(--text-muted);">${stt}</td>
            <td style="font-size: 16px; font-weight: 800; color: var(--primary); font-family: 'PingFang SC', 'Microsoft YaHei', sans-serif;">${shared.escapeHtml(w.hanzi)}</td>
            <td>${shared.escapeHtml(w.pinyin)}</td>
            <td>${shared.escapeHtml(w.meaning_vi)}</td>
            <td><span class="badge-hsk badge-hsk-${Number(w.hsk_level || 1)}">HSK ${Number(w.hsk_level || 1)}</span></td>
          </tr>
        `;
      }).join('');

      tbody.querySelectorAll('.chk-ca-gen-vocab').forEach((chk, i) => {
        chk.addEventListener('change', () => {
          const row = genState.currentRows[i];
          if (!row) return;
          if (chk.checked) genState.selectedMap.set(row.id, row);
          else genState.selectedMap.delete(row.id);
          updateGenSelectionCounter();
        });
      });

      updateGenSelectionCounter();
    } catch (err) {
      console.error('Lỗi tải kho từ vựng sinh câu hỏi:', err);
      tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 20px; color: var(--danger);">Lỗi tải từ vựng từ server.</td></tr>';
      showGenAlert(err.message || 'Không thể tải kho từ vựng.');
    }
  }

  function renderGeneratedPreviewList() {
    const sec = el('ca-gen-preview-section');
    const listEl = el('ca-gen-preview-list');
    const commitBtn = el('btn-ca-gen-commit');
    if (!sec || !listEl) return;
    const shared = S();

    if (genState.generatedDrafts.length === 0) {
      sec.style.display = 'none';
      if (commitBtn) commitBtn.disabled = true;
      return;
    }

    sec.style.display = 'block';
    const checkedCount = genState.generatedDrafts.filter(x => x._keep !== false).length;
    if (commitBtn) {
      commitBtn.disabled = checkedCount === 0;
      commitBtn.textContent = `➕ Thêm (${checkedCount}) câu vào bài tập`;
    }

    listEl.innerHTML = genState.generatedDrafts.map((q, gi) => {
      const tMeta = shared.QUESTION_TYPES[q.question_type] || { icon: '❓', shortLabel: q.question_type };
      let answerNote = '';
      if (q.question_type === 'mcq') {
        const opts = (q.question_payload.options || []).map((o, oi) => {
          const isOk = (q.answer_payload.correct_option_ids || []).includes(o.id);
          return `${String.fromCharCode(65 + oi)}. ${shared.escapeHtml(o.text)}${isOk ? ' ✅' : ''}`;
        }).join(' · ');
        answerNote = `<div style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">${opts}</div>`;
      } else if (q.question_type === 'fill_blank') {
        const ans = ((q.answer_payload.blanks && q.answer_payload.blanks[0] && q.answer_payload.blanks[0].accepted) || []).join(', ');
        answerNote = `<div style="font-size: 12px; color: var(--success); margin-top: 4px;">Đáp án: ${shared.escapeHtml(ans)}</div>`;
      } else if (q.question_type === 'matching') {
        const pairs = (q.answer_payload.pairs || []).map(p => `${shared.escapeHtml(p.left_text)} = ${shared.escapeHtml(p.right_text)}`).join(' · ');
        answerNote = `<div style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">${pairs}</div>`;
      }

      return `
        <div style="border: 1px solid var(--border-color); border-radius: 8px; padding: 10px 12px; background: var(--bg-card); min-width: 0;">
          <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px;">
            <input type="checkbox" class="ca-gen-draft-keep" data-gi="${gi}" ${q._keep !== false ? 'checked' : ''} style="width: 16px; height: 16px;">
            <span class="ca-q-badge">${tMeta.icon} Câu sinh #${gi + 1}: ${shared.escapeHtml(tMeta.shortLabel)}</span>
          </div>
          <input type="text" class="form-control ca-gen-draft-prompt" data-gi="${gi}" value="${shared.escapeHtml(q.prompt_text)}" style="height: 34px; font-size: 13px;">
          ${answerNote}
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('.ca-gen-draft-keep').forEach(chk => chk.addEventListener('change', () => {
      const gi = parseInt(chk.dataset.gi, 10);
      genState.generatedDrafts[gi]._keep = chk.checked;
      renderGeneratedPreviewList();
    }));

    listEl.querySelectorAll('.ca-gen-draft-prompt').forEach(inp => inp.addEventListener('input', () => {
      const gi = parseInt(inp.dataset.gi, 10);
      genState.generatedDrafts[gi].prompt_text = inp.value;
    }));
  }

  function openVocabGeneratorModal() {
    if (state.questionsLocked) {
      showModalAlert('Bài đã có học viên làm nên đã khóa sửa câu hỏi.');
      return;
    }
    const modal = el('modal-ca-vocab-generator');
    if (!modal) return;
    showGenAlert('');
    genState.page = 1;
    genState.selectedMap = new Map();
    genState.generatedDrafts = [];
    if (el('ca-gen-search')) el('ca-gen-search').value = '';
    if (el('ca-gen-hsk')) el('ca-gen-hsk').value = 'all';
    if (el('ca-gen-sort')) el('ca-gen-sort').value = 'sort_order';
    if (el('ca-gen-lesson-status')) el('ca-gen-lesson-status').textContent = '';

    // Nạp dropdown bài học của lớp
    const lessonSel = el('ca-gen-lesson-select');
    if (lessonSel) {
      lessonSel.innerHTML = '<option value="">-- Chọn bài học --</option>' +
        (state.lessons || []).map(l => `<option value="${S().escapeHtml(l.id)}">Bài ${l.order_index}: ${S().escapeHtml(l.title_zh)} (${S().escapeHtml(l.title_vi || '')})</option>`).join('');
      const chosenAssignLesson = el('assign-lesson') ? el('assign-lesson').value : '';
      if (chosenAssignLesson) lessonSel.value = chosenAssignLesson;
    }

    renderGeneratedPreviewList();
    modal.classList.add('active');
    loadGenWarehousePage();
  }

  // ---------------------------------------------------------------------------
  // MỞ TRÌNH SOẠN (TẠO MỚI HOẶC CHỈNH SỬA BÀI TỰ SOẠN)
  // ---------------------------------------------------------------------------
  function resetCustomWizardState({ classId, lessons, onSaved }) {
    const shared = S();
    void cleanupUnsavedAudio();
    state.classId = classId;
    state.lessons = lessons || [];
    state.onSavedCallback = onSaved || null;
    state.editingAssignmentId = null;
    state.draftAssignmentId = (shared && typeof shared.generateUuidV4 === 'function') ? shared.generateUuidV4() : null;
    state.questionsLocked = false;
    state.attemptCount = 0;
    state.alreadyPublished = false;
    state.step = 1;
    state.questions = [];
    state.collapsedSet = new WeakSet();
    state.sessionUploadedPaths = new Set();
    state.pendingDeletePaths = new Set();
    state.dictAudioUrlMap = new Map();
    activeNavIdx = 0;
    disconnectNavObserver();

    if (el('custom-locked-banner')) el('custom-locked-banner').style.display = 'none';
    if (el('ca-preview-inline-host')) {
      el('ca-preview-inline-host').style.display = 'none';
      el('ca-preview-inline-host').innerHTML = '';
    }
    writeSettingsToDom({
      shuffle_questions: false,
      shuffle_options: false,
      time_limit_minutes: null,
      max_attempts: 1,
      pass_score_percent: 60,
      answer_reveal_mode: 'after_submit'
    });
    updateCountsHeader();
  }

  async function openEditCustomAssignment(assignmentId, { classId, lessons, onSaved }) {
    resetCustomWizardState({ classId, lessons, onSaved });
    const modal = el('modal-create-assignment');
    const titleHeader = el('assign-modal-title');
    if (titleHeader) titleHeader.textContent = 'Chỉnh sửa Bài tập Tự soạn';
    showModalAlert('');

    const assignTypeSelect = el('assign-type');
    if (assignTypeSelect) {
      assignTypeSelect.value = 'custom';
      assignTypeSelect.disabled = true;
    }

    setModeActive(true);
    if (modal) modal.classList.add('active');

    try {
      const data = await window.Admin.getCustomAssignmentEditor(assignmentId);
      const assign = data.assignment;
      state.editingAssignmentId = assign.id;
      state.draftAssignmentId = assign.id;
      state.questionsLocked = Boolean(data.questions_locked);
      state.attemptCount = Number(data.attempt_count || 0);
      state.alreadyPublished = Boolean(assign.is_published);
      state.questions = (data.questions || []).map(q => ({
        question_type: q.question_type,
        prompt_text: q.prompt_text,
        points: Number(q.points || 1),
        explanation: q.explanation || '',
        question_payload: q.question_payload || {},
        answer_payload: q.answer_payload || {},
        source_vocabulary_ids: q.source_vocabulary_ids || []
      }));
      state.collapsedSet = new WeakSet();
      activeNavIdx = 0;

      // Nạp trước signed URL nghe thử cho các câu Nghe viết hiện có
      state.questions.forEach((q, qIdx) => {
        const ap = q && q.question_type === 'dictation' && q.question_payload && q.question_payload.audio_path;
        if (ap && window.Admin && typeof window.Admin.getDictationAudioPlayUrl === 'function') {
          window.Admin.getDictationAudioPlayUrl(ap).then(url => {
            if (url) {
              state.dictAudioUrlMap.set(ap, url);
              if (state.step === 2 && state.questions[qIdx] === q) {
                refreshTypeBodyInPlace(qIdx);
              }
            }
          }).catch(() => {});
        }
      });

      if (el('assign-title')) el('assign-title').value = assign.title || '';
      if (el('assign-lesson')) el('assign-lesson').value = assign.lesson_id || '';
      setAssignDueDateValue(assign.due_date);
      if (el('assign-xp')) el('assign-xp').value = String(assign.reward_xp ?? 30);
      if (el('assign-desc')) el('assign-desc').value = assign.description || '';

      writeSettingsToDom(assign.custom_settings || {});
      updateCountsHeader();

      if (state.questionsLocked && el('custom-locked-banner')) {
        el('custom-locked-banner').style.display = 'block';
        el('custom-locked-banner').textContent = `🔒 Bài tập này đã có ${state.attemptCount} lượt học viên làm bài — danh sách câu hỏi, đáp án và ngưỡng đạt đã được khóa để bảo toàn điểm cũ. Bạn vẫn sửa được tiêu đề, hướng dẫn, gia hạn hạn chót, tăng số lượt hoặc đổi chế độ xem đáp án.`;
      }

      goToStep(1);
    } catch (err) {
      console.error('Lỗi tải bài tự soạn để sửa:', err);
      const shared = S();
      const friendly = (shared && typeof shared.formatRpcError === 'function')
        ? shared.formatRpcError(err, 'Không thể tải dữ liệu bài tập tự soạn!', 'Chưa mở được bài để sửa.')
        : 'Không thể tải dữ liệu bài tập tự soạn!';
      showModalAlert(friendly);
    }
  }

  // ---------------------------------------------------------------------------
  // MODAL KẾT QUẢ LỚP, THỐNG KÊ TỪNG CÂU & CHẤM TAY CÂU DỊCH
  // ---------------------------------------------------------------------------
  async function openCustomResultsModal(assignId, assignTitle) {
    const shared = S();
    const modal = el('modal-view-submissions');
    const titleEl = el('view-submissions-title');
    const subEl = el('view-submissions-subtitle');
    const bodyEl = el('submissions-list-container');
    const hintEl = el('view-submissions-footer-hint');
    if (!modal || !bodyEl) return;

    if (titleEl) titleEl.textContent = `Kết quả bài tự soạn: ${assignTitle}`;
    if (subEl) subEl.textContent = 'Tổng hợp điểm học viên, thống kê độ khó từng câu & chấm tay câu dịch';
    if (hintEl) hintEl.textContent = 'Mẹo: Bấm vào từng học viên để xem bài làm chi tiết hoặc chấm tay câu dịch.';

    bodyEl.innerHTML = '<div style="text-align: center; padding: 36px; color: var(--text-muted);">⏳ Đang tải bảng điểm & thống kê...</div>';
    modal.classList.add('active');

    let statsData = null;
    let activeTab = 'students'; // 'students' | 'questions'
    let searchTerm = '';

    async function fetchAndRender() {
      bodyEl.innerHTML = '<div style="text-align: center; padding: 36px; color: var(--text-muted);">⏳ Đang tải bảng điểm & thống kê...</div>';
      try {
        statsData = await window.Admin.getCustomAssignmentResultsAndStats(assignId);
        if (!statsData || typeof statsData !== 'object') {
          throw new Error('Dữ liệu kết quả trả về không hợp lệ.');
        }
        renderOverview();
      } catch (err) {
        if (shared && typeof shared.logRpcError === 'function') {
          shared.logRpcError('Tải kết quả bài tự soạn', err);
        } else {
          console.error('Lỗi tải kết quả bài tự soạn:', err);
        }
        const friendly = (shared && typeof shared.formatRpcError === 'function')
          ? shared.formatRpcError(err, 'Không tải được dữ liệu kết quả.', 'Chưa tải được kết quả.')
          : 'Không tải được dữ liệu kết quả.';
        bodyEl.innerHTML = `
          <div style="text-align: center; padding: 28px; color: var(--danger);">
            <div style="font-weight: 600; line-height: 1.5;">❌ ${shared.escapeHtml(friendly)}</div>
            <div style="font-size: 12px; color: var(--text-muted); margin-top: 6px;">Mở Console (F12) để xem chi tiết kỹ thuật nếu cần hỗ trợ.</div>
            <div style="margin-top: 12px;"><button type="button" class="btn btn-outline btn-sm" id="btn-ca-retry-res">🔄 Thử lại</button></div>
          </div>
        `;
        const retry = el('btn-ca-retry-res');
        if (retry) retry.addEventListener('click', fetchAndRender);
      }
    }

    function renderOverview() {
      if (!statsData || typeof statsData !== 'object') return;
      const students = Array.isArray(statsData.students) ? statsData.students.filter(s => s && typeof s === 'object') : [];
      const qStats = Array.isArray(statsData.question_stats) ? statsData.question_stats.filter(q => q && typeof q === 'object') : [];
      const passPct = (statsData.assignment && Number.isFinite(Number(statsData.assignment.pass_score_percent)))
        ? Number(statsData.assignment.pass_score_percent)
        : 60;

      const submittedStudents = students.filter(s => Number(s.attempts_used || 0) > 0);
      const pendingManualCount = students.filter(s => Boolean(s.needs_manual_grading)).length;
      const validScores = submittedStudents
        .map(s => Number(s.best_score_percent))
        .filter(n => Number.isFinite(n));
      const avgScore = validScores.length > 0
        ? Math.round(validScores.reduce((acc, n) => acc + n, 0) / validScores.length)
        : 0;

      // Tìm câu khó nhất (tỷ lệ đúng thấp nhất trong các câu đã có người trả lời)
      const answeredQs = qStats.filter(q => q.correct_rate !== null && q.correct_rate !== undefined && Number.isFinite(Number(q.correct_rate)));
      let hardestId = null;
      if (answeredQs.length > 0) {
        const sortedHard = [...answeredQs].sort((a, b) => Number(a.correct_rate) - Number(b.correct_rate));
        hardestId = sortedHard[0].question_id;
      }

      const filteredStudents = students.filter(s => {
        if (!searchTerm) return true;
        const q = searchTerm.toLowerCase();
        return shared.safeStr(s.display_name).toLowerCase().includes(q)
          || shared.safeStr(s.username).toLowerCase().includes(q);
      });

      const noSubmissionsBanner = submittedStudents.length === 0
        ? `<div style="padding: 12px 14px; border-radius: var(--radius-sm); background: var(--bg-subtle); border: 1px dashed var(--border-color); color: var(--text-muted); font-size: 13px; margin-bottom: 12px; text-align: center;">
             📭 Chưa có học viên nào nộp bài.
           </div>`
        : '';

      bodyEl.innerHTML = `
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 10px; margin-bottom: 14px;">
          <div class="ca-stat-mini"><div class="ca-stat-label">Đã làm bài</div><div class="ca-stat-val">${submittedStudents.length} / ${students.length}</div></div>
          <div class="ca-stat-mini"><div class="ca-stat-label">Điểm TB lớp</div><div class="ca-stat-val" style="color: var(--primary);">${submittedStudents.length ? avgScore + '/100' : '—'}</div></div>
          <div class="ca-stat-mini"><div class="ca-stat-label">Ngưỡng đạt</div><div class="ca-stat-val">${passPct}%</div></div>
          <div class="ca-stat-mini"><div class="ca-stat-label">Chờ chấm tay</div><div class="ca-stat-val" style="color: ${pendingManualCount > 0 ? 'var(--warning)' : 'var(--success)'};">${pendingManualCount} HV</div></div>
        </div>

        <div style="display: flex; gap: 8px; flex-wrap: wrap; justify-content: space-between; align-items: center; margin-bottom: 14px;">
          <div style="display: flex; gap: 8px;">
            <button type="button" class="btn btn-sm ${activeTab === 'students' ? 'btn-primary' : 'btn-outline'} ca-res-tab" data-tab="students">👥 Bảng điểm học viên (${students.length})</button>
            <button type="button" class="btn btn-sm ${activeTab === 'questions' ? 'btn-primary' : 'btn-outline'} ca-res-tab" data-tab="questions">📊 Thống kê từng câu (${qStats.length})</button>
          </div>
          ${activeTab === 'students' && students.length > 0 ? `<input type="text" id="ca-res-search" class="form-control" value="${shared.escapeHtml(searchTerm)}" placeholder="🔍 Tìm tên hoặc @username..." style="max-width: 240px; height: 34px; font-size: 13px;">` : ''}
        </div>

        ${activeTab === 'students' ? `
          ${noSubmissionsBanner}
          ${students.length === 0 ? '' : `
            <div class="table-responsive">
              <table class="data-table" style="font-size: 13px;">
                <thead>
                  <tr>
                    <th>Học viên</th>
                    <th>Trạng thái</th>
                    <th>Số lượt</th>
                    <th>Điểm cao nhất</th>
                    <th>Nộp gần nhất</th>
                    <th style="text-align: right;">Chi tiết / Chấm tay</th>
                  </tr>
                </thead>
                <tbody>
                  ${filteredStudents.length === 0 ? '<tr><td colspan="6" style="text-align: center; padding: 24px; color: var(--text-muted);">Không có học viên phù hợp.</td></tr>' : filteredStudents.map(st => {
                    try {
                      const name = shared.safeStr(st.display_name, 'Học viên');
                      const uname = shared.safeStr(st.username, '');
                      const attemptsUsed = Number(st.attempts_used || 0);
                      let badge = '<span class="badge-status" style="background: rgba(148,163,184,0.2); color: var(--text-muted);">⚪ Chưa làm</span>';
                      if (st.status === 'pending_manual') badge = '<span class="badge-status badge-paused">🟡 Chờ chấm câu dịch</span>';
                      else if (st.status === 'passed') badge = '<span class="badge-status badge-ongoing">🟢 Đạt</span>';
                      else if (st.status === 'failed_attempt') badge = '<span class="badge-status" style="background: rgba(251,191,36,0.18); color: var(--warning);">🟠 Chưa đạt ngưỡng</span>';

                      const hasValidPct = st.best_score_percent !== null && st.best_score_percent !== undefined && Number.isFinite(Number(st.best_score_percent));
                      const lateCellHtml = st.best_is_late
                        ? `<div><span class="late-penalty-pill">⏰ Muộn (-${Number(st.best_late_penalty_percent || 50)}%${st.best_raw_score_percent != null ? ` · gốc ${st.best_raw_score_percent}%` : ''})</span></div>`
                        : '';
                      const scoreCell = attemptsUsed > 0 && hasValidPct
                        ? `<strong>${Number(st.best_score_percent)}/100</strong> <span style="font-size: 11.5px; color: var(--text-muted);">(${st.best_total_score ?? 0}/${st.best_max_score ?? 0}đ)</span>${lateCellHtml}`
                        : (attemptsUsed > 0 ? '<span style="color: var(--danger);">Dữ liệu lỗi</span>' : '<span style="color: var(--text-muted);">—</span>');

                      let submittedTime = '—';
                      if (st.last_submitted_at) {
                        submittedTime = window.DateTimeVN
                          ? window.DateTimeVN.formatDateTime(st.last_submitted_at, { fallback: '—' })
                          : '—';
                      }

                      return `
                        <tr>
                          <td>
                            <div style="font-weight: 700; color: var(--text-main);">${shared.escapeHtml(name)}</div>
                            ${uname ? `<div style="font-size: 11.5px; color: var(--text-muted);">@${shared.escapeHtml(uname)}</div>` : ''}
                          </td>
                          <td>${badge}</td>
                          <td>${attemptsUsed}</td>
                          <td>${scoreCell}</td>
                          <td style="font-size: 12px; color: var(--text-muted);">${shared.escapeHtml(submittedTime)}</td>
                          <td style="text-align: right;">
                            ${st.best_attempt_id ? `
                              <button type="button" class="btn btn-sm ${st.needs_manual_grading ? 'btn-primary' : 'btn-outline'} ca-btn-open-attempt" data-attempt-id="${shared.escapeHtml(st.best_attempt_id)}">
                                ${st.needs_manual_grading ? '✍️ Chấm tay' : '🔍 Xem bài làm'}
                              </button>
                            ` : '<span style="font-size: 12px; color: var(--text-light);">—</span>'}
                          </td>
                        </tr>
                      `;
                    } catch (rowErr) {
                      console.warn('Lỗi render dòng học viên:', rowErr, st);
                      return '<tr><td colspan="6" style="color: var(--danger); font-size: 12.5px;">⚠️ Dữ liệu bài nộp của học viên này bị lỗi.</td></tr>';
                    }
                  }).join('')}
                </tbody>
              </table>
            </div>
          `}
        ` : `
          <div style="display: flex; flex-direction: column; gap: 10px;">
            ${qStats.length === 0 ? '<div style="text-align: center; padding: 28px; color: var(--text-muted);">Bài tập này chưa có câu hỏi nào.</div>' : qStats.map(qs => {
              try {
                const rateNum = (qs.correct_rate !== null && qs.correct_rate !== undefined && Number.isFinite(Number(qs.correct_rate)))
                  ? Number(qs.correct_rate)
                  : null;
                const isHardest = qs.question_id === hardestId && rateNum !== null && rateNum < 100;
                const tMeta = shared.QUESTION_TYPES[qs.question_type] || { icon: '❓', shortLabel: shared.safeStr(qs.question_type, 'Câu hỏi') };
                const rateColor = rateNum === null ? 'var(--text-muted)' : (rateNum >= 70 ? 'var(--success)' : (rateNum >= 40 ? 'var(--warning)' : 'var(--danger)'));
                const topWrong = (qs.top_wrong_option && typeof qs.top_wrong_option === 'object') ? qs.top_wrong_option : null;
                const isDictationStat = qs.question_type === 'dictation';
                const avgAcc = (qs.avg_accuracy_percent !== null && qs.avg_accuracy_percent !== undefined && Number.isFinite(Number(qs.avg_accuracy_percent)))
                  ? Number(qs.avg_accuracy_percent)
                  : null;
                const exhaustedPlaysCount = Number.isFinite(Number(qs.exhausted_plays_count)) ? Number(qs.exhausted_plays_count) : 0;
                const topMissedChars = Array.isArray(qs.top_missed_chars) ? qs.top_missed_chars : [];
                return `
                  <div style="border: 1px solid ${isHardest ? 'var(--danger-border)' : 'var(--border-color)'}; border-radius: var(--radius-sm); padding: 12px 14px; background: var(--bg-subtle);">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap;">
                      <div style="flex: 1; min-width: 220px;">
                        <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-bottom: 4px;">
                          <span class="ca-q-badge">${tMeta.icon} Câu ${qs.question_order ?? '?'}: ${shared.escapeHtml(tMeta.shortLabel)}</span>
                          ${isHardest ? '<span class="import-badge-pill is-warn">🔥 Câu khó nhất</span>' : ''}
                          ${Number(qs.pending_manual_count || 0) > 0 ? `<span class="import-badge-pill is-warn">⏳ ${Number(qs.pending_manual_count)} bài chờ chấm</span>` : ''}
                        </div>
                        <div style="font-weight: 700; font-size: 13.5px; color: var(--text-main);">${shared.escapeHtml(shared.safeStr(qs.prompt_text, '(Không có nội dung câu hỏi)'))}</div>
                        ${topWrong && topWrong.option_text ? `
                          <div style="font-size: 12px; color: var(--danger); margin-top: 4px;">
                            ❌ Đáp án sai được chọn nhiều nhất: <strong>"${shared.escapeHtml(topWrong.option_text)}"</strong> (${Number(topWrong.pick_count || 0)} lượt)
                          </div>
                        ` : ''}
                        ${isDictationStat ? `
                          <div style="display: flex; flex-wrap: wrap; gap: 10px; margin-top: 6px; font-size: 12px; color: var(--text-muted);">
                            <span>🎯 Chính xác TB: <strong style="color: var(--text-main);">${avgAcc !== null ? avgAcc + '%' : '—'}</strong></span>
                            <span>🔊 Nghe hết lượt: <strong style="color: ${exhaustedPlaysCount > 0 ? 'var(--warning)' : 'var(--text-main)'};">${exhaustedPlaysCount} học viên</strong></span>
                          </div>
                          ${topMissedChars.length > 0 ? `
                            <div style="font-size: 11.5px; color: var(--danger); margin-top: 6px;">❌ Chữ Hán sai / thiếu nhiều nhất:</div>
                            <div class="ca-missed-chars-list">
                              ${topMissedChars.map(mc => {
                                const ch = shared.safeStr(mc?.char, '?');
                                const missCnt = Number(mc?.miss_count || 0);
                                const subCnt = Number(mc?.sub_count || 0);
                                const delCnt = Number(mc?.del_count || 0);
                                return `<span class="ca-missed-char-chip" title="Sai: ${subCnt}, Thiếu: ${delCnt}">${shared.escapeHtml(ch)} <span style="opacity:0.85;">(${missCnt})</span></span>`;
                              }).join('')}
                            </div>
                          ` : ''}
                        ` : ''}
                      </div>
                      <div style="text-align: right; min-width: 110px;">
                        <div style="font-size: 20px; font-weight: 800; color: ${rateColor};">${rateNum !== null ? rateNum + '%' : '—'}</div>
                        <div style="font-size: 11.5px; color: var(--text-muted);">${Number(qs.correct_count || 0)} đúng / ${Number(qs.total_responses || 0)} lượt</div>
                        ${isDictationStat && avgAcc !== null ? `<div style="font-size: 11px; color: var(--text-muted);">Chính xác TB: ${avgAcc}%</div>` : ''}
                      </div>
                    </div>
                  </div>
                `;
              } catch (qErr) {
                console.warn('Lỗi render thống kê câu:', qErr, qs);
                return '<div style="border: 1px solid var(--danger-border); border-radius: var(--radius-sm); padding: 10px 14px; color: var(--danger); font-size: 12.5px;">⚠️ Dữ liệu thống kê câu hỏi bị lỗi.</div>';
              }
            }).join('')}
          </div>
        `}
      `;

      bodyEl.querySelectorAll('.ca-res-tab').forEach(btn => btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        renderOverview();
      }));

      const searchInp = el('ca-res-search');
      if (searchInp) {
        searchInp.addEventListener('input', () => {
          searchTerm = searchInp.value.trim();
          renderOverview();
        });
      }

      bodyEl.querySelectorAll('.ca-btn-open-attempt').forEach(btn => btn.addEventListener('click', () => {
        openStudentAttemptDetailView(btn.dataset.attemptId);
      }));
    }

    async function openStudentAttemptDetailView(attemptId) {
      bodyEl.innerHTML = '<div style="text-align: center; padding: 36px; color: var(--text-muted);">⏳ Đang tải chi tiết bài làm của học viên...</div>';
      try {
        const detail = await window.Admin.getTeacherAttemptDetail(attemptId);
        if (!detail || typeof detail !== 'object') {
          throw new Error('Dữ liệu chi tiết bài làm không hợp lệ.');
        }
        const st = (detail.student && typeof detail.student === 'object') ? detail.student : {};
        const att = (detail.attempt && typeof detail.attempt === 'object') ? detail.attempt : {};
        const attempts = Array.isArray(detail.student_attempts) ? detail.student_attempts.filter(a => a && typeof a === 'object') : [];
        const items = Array.isArray(detail.items) ? detail.items : [];

        const stName = shared.safeStr(st.display_name, 'Học viên');
        const stUser = shared.safeStr(st.username, '');
        const transItems = items.filter(it => it && it.question_type === 'translation');
        const answeredTransItems = transItems.filter(it => {
          const r = (it.response_payload && typeof it.response_payload === 'object') ? it.response_payload : {};
          return typeof r.text === 'string' && r.text.trim().length > 0;
        });
        const needReviewTransItems = answeredTransItems.filter(it => {
          const maxP = Number.isFinite(Number(it.points)) ? Number(it.points) : 1;
          const earnedP = Number.isFinite(Number(it.points_earned)) ? Number(it.points_earned) : 0;
          return Boolean(it.needs_manual_grading) || (!it.is_correct && earnedP < maxP);
        });
        const aiTargetItems = needReviewTransItems.length > 0 ? needReviewTransItems : answeredTransItems;

        bodyEl.innerHTML = `
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px solid var(--border-color);">
            <div>
              <button type="button" id="btn-ca-back-to-class" class="btn btn-outline btn-sm" style="margin-bottom: 6px;">← Quay lại danh sách lớp</button>
              <div style="font-size: 16px; font-weight: 800; color: var(--text-main);">
                ${shared.escapeHtml(stName)} ${stUser ? `<span style="font-size: 13px; color: var(--text-muted); font-weight: 500;">(@${shared.escapeHtml(stUser)})</span>` : ''}
              </div>
            </div>
            <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
              ${attempts.length > 1 ? `
                <select id="ca-teacher-attempt-switch" class="form-control" style="width: auto; height: 36px; font-size: 13px;">
                  ${attempts.map(a => `<option value="${shared.escapeHtml(a.id)}" ${a.id === att.id ? 'selected' : ''}>Lần ${a.attempt_number ?? '?'}: ${a.score_percent ?? 0}/100${a.is_late ? ' (Muộn -50%)' : ''}${a.needs_manual_grading ? ' (Chờ chấm)' : ''}</option>`).join('')}
                </select>
              ` : ''}
              <div style="padding: 6px 12px; border-radius: 8px; background: var(--bg-subtle); font-weight: 800; font-size: 15px;">
                Tổng: <span style="color: var(--primary);">${att.score_percent ?? 0}/100</span> (${att.total_score ?? 0}/${att.max_score ?? 0}đ)
                ${att.is_late ? `<div style="font-size: 11.5px; font-weight: 700; color: var(--warning); margin-top: 2px;">⏰ Nộp muộn (-${att.late_penalty_percent || 50}%${att.raw_score_percent != null ? ` · điểm gốc ${att.raw_score_percent}% / ${att.raw_total_score ?? 0}đ` : ''})</div>` : ''}
              </div>
            </div>
          </div>

          ${answeredTransItems.length > 0 ? `
            <div class="ai-review-toolbar" id="ca-ai-trans-toolbar">
              <div class="ai-review-toolbar-info">
                <strong>🤖 Trợ lý AI rà soát câu dịch (Cách B — Gợi ý để giáo viên duyệt)</strong>
                <span class="ai-review-toolbar-sub">Chỉ rà câu dịch chưa đạt tối đa, gom lô 1 lần gọi + bộ nhớ đệm để tiết kiệm token. AI không tự lưu điểm.</span>
              </div>
              <div class="ai-review-toolbar-actions">
                <button type="button" id="btn-ca-ai-review-trans" class="btn btn-outline btn-sm ai-review-trigger-btn">
                  🤖 AI rà soát câu dịch (${aiTargetItems.length} câu)
                </button>
                <button type="button" id="btn-ca-ai-apply-all" class="btn btn-primary btn-sm ai-review-apply-all-btn" style="display: none;">
                  ✨ Áp dụng tất cả gợi ý
                </button>
              </div>
            </div>
            <div id="ca-ai-trans-status" class="ai-review-status" aria-live="polite" style="display: none;"></div>
          ` : ''}

          <div id="ca-manual-grade-alert" class="alert"></div>

          <div style="display: flex; flex-direction: column; gap: 10px;">
            ${items.length === 0
              ? '<div style="text-align: center; padding: 24px; color: var(--text-muted);">Không có câu hỏi nào trong lượt làm bài này.</div>'
              : items.map((it, idx) => renderTeacherItemReviewHtmlSafe(it, idx)).join('')}
          </div>

          ${items.length > 0 ? `
            <div class="corr-teacher-savebar" style="margin-top: 16px;">
              <div id="ca-corr-live-preview" class="corr-teacher-preview" aria-live="polite"></div>
              <div class="corr-teacher-savebar-actions">
                <label class="corr-notif-toggle">
                  <input type="checkbox" id="ca-corr-send-notif" checked>
                  <span>Gửi thông báo cho học viên</span>
                </label>
                <button type="button" id="btn-ca-save-manual-grades" class="btn btn-primary" style="min-height: 44px;">💾 Lưu điểm &amp; ghi chú</button>
              </div>
            </div>
          ` : ''}
        `;

        const backBtn = el('btn-ca-back-to-class');
        if (backBtn) backBtn.addEventListener('click', fetchAndRender);

        if (typeof shared.renderDictationComparison === 'function') {
          bodyEl.querySelectorAll('.dict-align-slot[data-dict-teacher-idx]').forEach(slot => {
            const idx = parseInt(slot.dataset.dictTeacherIdx, 10);
            const it = items[idx];
            if (!it || it.question_type !== 'dictation') return;
            const det = (it.detail && typeof it.detail === 'object' && !Array.isArray(it.detail)) ? it.detail : {};
            const qp = (it.question_payload && typeof it.question_payload === 'object') ? it.question_payload : {};
            const resp = (it.response_payload && typeof it.response_payload === 'object') ? it.response_payload : {};
            slot.appendChild(shared.renderDictationComparison({
              alignment: det.alignment,
              layout: det.layout || null,
              typingMode: det.matched_mode || qp.typing_mode || 'hanzi',
              canReveal: true,
              accuracyPercent: det.accuracy_percent,
              fallbackStudentText: shared.safeStr(resp.text, '')
            }));
          });
        }

        const sw = el('ca-teacher-attempt-switch');
        if (sw) sw.addEventListener('change', () => openStudentAttemptDetailView(sw.value));

        const normTeacherNote = (v) => String(v || '').trim().replace(/\s+/g, ' ');

        function collectCustomGradeChanges() {
          const toSubmit = [];
          const changedLabels = [];
          let hasPendingManual = false;
          bodyEl.querySelectorAll('.ca-manual-grade-row').forEach(row => {
            const qid = row.dataset.qid;
            const ptsInput = row.querySelector('.ca-manual-pts');
            const fbInput = row.querySelector('.ca-manual-fb');
            const parsedMax = parseFloat(row.dataset.maxPts || '1');
            const maxPts = Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 1;
            const origPts = Number.isFinite(parseFloat(row.dataset.origPts || '0')) ? parseFloat(row.dataset.origPts || '0') : 0;
            const origFb = normTeacherNote(row.dataset.origFb || '');
            const needsManual = row.dataset.needsManual === '1';
            const partLabel = row.dataset.partLabel || 'Câu hỏi';

            const parsedPts = ptsInput ? parseFloat(ptsInput.value) : origPts;
            const clampedPts = Math.max(0, Math.min(maxPts, Number.isFinite(parsedPts) ? parsedPts : origPts));
            const normMultiline = (window.Admin && typeof window.Admin.normalizeMultilineNote === 'function')
              ? window.Admin.normalizeMultilineNote(fbInput ? fbInput.value : '', 2000)
              : { text: fbInput ? fbInput.value.trim() : '', isOverLimit: false, length: 0, maxLen: 2000 };
            const newFbRaw = normMultiline.text;
            const newFbNorm = normTeacherNote(newFbRaw);

            const ptsChanged = Math.abs(clampedPts - origPts) > 0.001;
            const fbChanged = newFbNorm !== origFb;
            if (needsManual) hasPendingManual = true;

            if (ptsChanged || fbChanged || needsManual) {
              toSubmit.push({
                question_id: qid,
                points_awarded: clampedPts,
                is_correct: clampedPts >= maxPts,
                teacher_feedback: newFbRaw,
                _overLimit: normMultiline.isOverLimit,
                _len: normMultiline.length,
                _maxLen: normMultiline.maxLen,
                _partLabel: partLabel
              });
            }
            if (ptsChanged || fbChanged) {
              changedLabels.push(partLabel);
            }
          });
          return { toSubmit, changedLabels, hasPendingManual };
        }

        function updateCustomCorrectionsPreview() {
          const previewEl = el('ca-corr-live-preview');
          const notifChk = el('ca-corr-send-notif');
          if (!previewEl) return;
          const { changedLabels, hasPendingManual } = collectCustomGradeChanges();
          const sendNotif = notifChk ? notifChk.checked : true;

          previewEl.textContent = '';
          const summarySpan = document.createElement('span');
          if (changedLabels.length > 0) {
            const shown = changedLabels.slice(0, 4).join(', ');
            const extra = changedLabels.length > 4 ? ` và ${changedLabels.length - 4} phần khác` : '';
            summarySpan.textContent = sendNotif
              ? `Học viên sẽ được báo: ${changedLabels.length} phần đã sửa (${shown}${extra}).`
              : `Đã sửa ${changedLabels.length} phần (${shown}${extra}) — đang tắt thông báo cho học viên.`;
            previewEl.classList.toggle('is-active', true);
          } else if (hasPendingManual) {
            summarySpan.textContent = sendNotif
              ? 'Bài có câu chờ chấm tay — bấm Lưu để chốt điểm và báo học viên.'
              : 'Bài có câu chờ chấm tay — đang tắt thông báo cho học viên.';
            previewEl.classList.toggle('is-active', true);
          } else {
            summarySpan.textContent = 'Chưa có thay đổi điểm hoặc ghi chú nào. Bấm "✏️ Sửa điểm / Ghi chú" trên câu bất kỳ để sửa.';
            previewEl.classList.toggle('is-active', false);
          }
          previewEl.appendChild(summarySpan);
        }

        bodyEl.querySelectorAll('.btn-ca-toggle-edit').forEach(toggleBtn => {
          toggleBtn.addEventListener('click', () => {
            const qid = toggleBtn.dataset.qid;
            const panel = bodyEl.querySelector(`.ca-manual-grade-panel[data-qid="${qid}"]`);
            if (!panel) return;
            const isHidden = panel.hidden;
            panel.hidden = !isHidden;
            toggleBtn.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
            toggleBtn.textContent = isHidden ? '▲ Ẩn khung sửa' : '✏️ Sửa điểm / Ghi chú';
            if (isHidden) {
              if (window.Admin && typeof window.Admin.attachMultilineNoteFields === 'function') {
                window.Admin.attachMultilineNoteFields(panel, { maxLen: 2000 });
              }
              const fbInp = panel.querySelector('.ca-manual-fb');
              if (fbInp) fbInp.focus();
            }
          });
        });

        if (window.Admin && typeof window.Admin.attachMultilineNoteFields === 'function') {
          window.Admin.attachMultilineNoteFields(bodyEl, { maxLen: 2000 });
        }

        bodyEl.querySelectorAll('.ca-manual-pts, .ca-manual-fb').forEach(inp => {
          inp.addEventListener('input', updateCustomCorrectionsPreview);
        });
        const sendNotifChk = el('ca-corr-send-notif');
        if (sendNotifChk) sendNotifChk.addEventListener('change', updateCustomCorrectionsPreview);
        updateCustomCorrectionsPreview();

        // Gắn luồng AI rà soát câu dịch (Cách B: gợi ý điểm + nhận xét để giáo viên duyệt)
        const aiBtn = el('btn-ca-ai-review-trans');
        const aiApplyAllBtn = el('btn-ca-ai-apply-all');
        const aiStatusEl = el('ca-ai-trans-status');
        let latestAiSuggestions = new Map();

        function getVerdictMeta(verdict) {
          if (verdict === 'exact_meaning') return { cls: 'is-exact', label: '✅ Đúng nghĩa tương đương' };
          if (verdict === 'nearly_correct') return { cls: 'is-nearly', label: '🌓 Gần đúng (sai nhẹ)' };
          if (verdict === 'partial') return { cls: 'is-partial', label: '🟡 Đúng một phần' };
          return { cls: 'is-wrong', label: '❌ Chưa đạt' };
        }

        function applySingleAiSuggestion(qid, sug) {
          if (!qid || !sug) return false;
          const panel = bodyEl.querySelector(`.ca-manual-grade-panel[data-qid="${qid}"]`);
          const row = bodyEl.querySelector(`.ca-manual-grade-row[data-qid="${qid}"]`);
          if (!row) return false;
          if (panel && panel.hidden) {
            panel.hidden = false;
            const toggleBtn = bodyEl.querySelector(`.btn-ca-toggle-edit[data-qid="${qid}"]`);
            if (toggleBtn) {
              toggleBtn.setAttribute('aria-expanded', 'true');
              toggleBtn.textContent = '▲ Ẩn khung sửa';
            }
          }
          const ptsInp = row.querySelector('.ca-manual-pts');
          const fbInp = row.querySelector('.ca-manual-fb');
          if (ptsInp && Number.isFinite(Number(sug.suggested_points))) {
            ptsInp.value = String(sug.suggested_points);
            ptsInp.dispatchEvent(new Event('input', { bubbles: true }));
          }
          if (fbInp && sug.reason_vi) {
            const curFb = String(fbInp.value || '').trim();
            if (!curFb || curFb.startsWith('[Gợi ý AI] ')) {
              fbInp.value = sug.reason_vi;
              fbInp.dispatchEvent(new Event('input', { bubbles: true }));
            }
          }
          const cardEl = bodyEl.querySelector(`.ai-suggest-slot[data-ai-qid="${qid}"] .ai-suggest-card`);
          if (cardEl) cardEl.classList.add('is-applied');
          return true;
        }

        function renderAiSuggestionIntoSlot(qid, sug) {
          const slot = bodyEl.querySelector(`.ai-suggest-slot[data-ai-qid="${qid}"]`);
          if (!slot || !sug) return;
          const vMeta = getVerdictMeta(sug.verdict);
          slot.textContent = '';

          const card = document.createElement('div');
          card.className = `ai-suggest-card ${vMeta.cls}`;

          const head = document.createElement('div');
          head.className = 'ai-suggest-head';

          const badge = document.createElement('span');
          badge.className = `ai-verdict-pill ${vMeta.cls}`;
          badge.textContent = vMeta.label;
          head.appendChild(badge);

          const ptsTag = document.createElement('strong');
          ptsTag.className = 'ai-suggest-pts';
          ptsTag.textContent = `Gợi ý: ${sug.suggested_points}/${sug.max_points}đ`;
          head.appendChild(ptsTag);

          if (sug.from_cache) {
            const cachePill = document.createElement('span');
            cachePill.className = 'ai-cache-pill';
            cachePill.textContent = '⚡ Từ bộ nhớ đệm (0 token)';
            head.appendChild(cachePill);
          }

          card.appendChild(head);

          const reasonEl = document.createElement('div');
          reasonEl.className = 'ai-suggest-reason';
          reasonEl.textContent = `🤖 ${sug.reason_vi || 'Cần giáo viên kiểm tra thêm.'}`;
          card.appendChild(reasonEl);

          const actions = document.createElement('div');
          actions.className = 'ai-suggest-actions';

          const applyBtn = document.createElement('button');
          applyBtn.type = 'button';
          applyBtn.className = 'btn btn-outline btn-sm ai-suggest-apply-btn';
          applyBtn.textContent = '✅ Áp dụng gợi ý vào ô chấm';
          applyBtn.addEventListener('click', () => {
            if (applySingleAiSuggestion(qid, sug)) {
              applyBtn.textContent = '✓ Đã điền (nhớ bấm Lưu bên dưới)';
            }
          });
          actions.appendChild(applyBtn);
          card.appendChild(actions);

          slot.appendChild(card);
        }

        async function runCustomAiTranslationReview() {
          if (!aiBtn || aiTargetItems.length === 0) return;
          const origTxt = aiBtn.textContent;
          aiBtn.disabled = true;
          aiBtn.textContent = '⏳ AI đang rà soát câu dịch...';
          if (aiStatusEl) {
            aiStatusEl.style.display = 'block';
            aiStatusEl.className = 'ai-review-status is-loading';
            aiStatusEl.textContent = `⏳ Đang phân tích ${aiTargetItems.length} câu dịch...`;
          }

          try {
            const payloadItems = aiTargetItems.map(it => {
              const qp = (it.question_payload && typeof it.question_payload === 'object') ? it.question_payload : {};
              const ans = (it.answer_payload && typeof it.answer_payload === 'object') ? it.answer_payload : {};
              const resp = (it.response_payload && typeof it.response_payload === 'object') ? it.response_payload : {};
              return {
                question_id: it.question_id,
                prompt_text: shared.safeStr(it.prompt_text, ''),
                direction: qp.direction || 'vi_to_zh',
                accepted_answers: Array.isArray(ans.accepted_answers) ? ans.accepted_answers : [],
                student_answer: typeof resp.text === 'string' ? resp.text : '',
                max_points: Number.isFinite(Number(it.points)) ? Number(it.points) : 1
              };
            });

            const res = await window.Admin.aiReviewTranslations({
              sourceScope: 'custom_assignment',
              items: payloadItems
            });

            latestAiSuggestions = new Map();
            const results = Array.isArray(res && res.results) ? res.results : [];
            results.forEach(sug => {
              if (!sug || !sug.question_id) return;
              latestAiSuggestions.set(sug.question_id, sug);
              renderAiSuggestionIntoSlot(sug.question_id, sug);
            });

            const stats = (res && res.stats) || {};
            if (aiStatusEl) {
              aiStatusEl.style.display = 'block';
              aiStatusEl.className = 'ai-review-status is-success';
              aiStatusEl.textContent = `✅ Đã có gợi ý AI cho ${results.length} câu (${Number(stats.cache_hits || 0)} từ bộ nhớ đệm · ${Number(stats.ai_called || 0)} gọi AI). Xem từng câu rồi bấm Áp dụng và Lưu để xác nhận.`;
            }
            if (aiApplyAllBtn && results.length > 0) {
              aiApplyAllBtn.style.display = 'inline-flex';
            }
          } catch (aiErr) {
            console.error('Lỗi AI rà soát câu dịch (bài tự soạn):', aiErr);
            if (aiStatusEl) {
              aiStatusEl.style.display = 'block';
              aiStatusEl.className = 'ai-review-status is-error';
              aiStatusEl.textContent = '';
              const msgSpan = document.createElement('span');
              msgSpan.textContent = `❌ ${aiErr && aiErr.message ? aiErr.message : 'Không gọi được AI lúc này.'}`;
              aiStatusEl.appendChild(msgSpan);
              const retryBtn = document.createElement('button');
              retryBtn.type = 'button';
              retryBtn.className = 'btn btn-outline btn-sm';
              retryBtn.style.marginLeft = '8px';
              retryBtn.textContent = '🔄 Thử lại';
              retryBtn.addEventListener('click', runCustomAiTranslationReview);
              aiStatusEl.appendChild(retryBtn);
            }
          } finally {
            aiBtn.disabled = false;
            aiBtn.textContent = origTxt;
          }
        }

        if (aiBtn) {
          aiBtn.addEventListener('click', runCustomAiTranslationReview);
        }
        if (aiApplyAllBtn) {
          aiApplyAllBtn.addEventListener('click', () => {
            let applied = 0;
            latestAiSuggestions.forEach((sug, qid) => {
              if (applySingleAiSuggestion(qid, sug)) applied += 1;
            });
            if (aiStatusEl && applied > 0) {
              aiStatusEl.style.display = 'block';
              aiStatusEl.className = 'ai-review-status is-success';
              aiStatusEl.textContent = `✨ Đã điền gợi ý AI vào ${applied} câu dịch. Hãy kiểm tra lại rồi bấm "💾 Lưu điểm & ghi chú" ở cuối hộp thoại để chốt điểm.`;
            }
          });
        }

        const saveBtn = el('btn-ca-save-manual-grades');
        if (saveBtn) {
          saveBtn.addEventListener('click', async () => {
            const { toSubmit, changedLabels } = collectCustomGradeChanges();
            const sendNotif = sendNotifChk ? sendNotifChk.checked : true;
            const overItem = toSubmit.find(x => x._overLimit);
            if (overItem) {
              const al = el('ca-manual-grade-alert');
              if (al) {
                al.className = 'alert alert-danger show';
                al.textContent = `Ghi chú của ${overItem._partLabel} vượt quá ${overItem._maxLen} ký tự (${overItem._len}/${overItem._maxLen}). Vui lòng rút gọn trước khi lưu.`;
              }
              return;
            }
            const cleanSubmit = toSubmit.map(({ _overLimit, _len, _maxLen, _partLabel, ...rest }) => rest);
            if (cleanSubmit.length === 0) {
              const al = el('ca-manual-grade-alert');
              if (al) {
                al.className = 'alert alert-info show';
                al.textContent = 'Chưa có thay đổi điểm hoặc ghi chú nào để lưu.';
              }
              return;
            }
            try {
              saveBtn.disabled = true;
              saveBtn.textContent = '⏳ Đang lưu...';
              const gradeRes = await window.Admin.gradeCustomAttemptAnswers(att.id, cleanSubmit, {
                sendNotification: sendNotif
              });
              await openStudentAttemptDetailView(att.id);
              const al = el('ca-manual-grade-alert');
              if (al) {
                al.className = 'alert alert-success show';
                const changesCount = (gradeRes && Number.isFinite(Number(gradeRes.changes_count)))
                  ? Number(gradeRes.changes_count)
                  : changedLabels.length;
                if (gradeRes && gradeRes.pending_manual_count > 0) {
                  al.textContent = '✅ Đã lưu điểm và ghi chú câu này (bài vẫn còn câu khác chờ chấm hoàn tất).';
                } else if (!sendNotif) {
                  al.textContent = changesCount > 0
                    ? `✅ Đã lưu ${changesCount} phần đã sửa (không gửi thông báo cho học viên).`
                    : '✅ Đã lưu điểm và ghi chú (không gửi thông báo cho học viên).';
                } else if (changesCount > 0 && gradeRes && gradeRes.notification_sent !== false) {
                  al.textContent = `✅ Đã chấm và báo cho học viên: ${changesCount} phần được sửa!`;
                } else if (gradeRes && gradeRes.notification_sent === false) {
                  al.textContent = '✅ Đã lưu điểm (không có thay đổi mới nên không gửi thêm thông báo).';
                } else {
                  al.textContent = '✅ Đã chấm và gửi thông báo cho học viên!';
                }
              }
            } catch (err) {
              if (shared && typeof shared.logRpcError === 'function') {
                shared.logRpcError('Lưu điểm chấm tay', err);
              } else {
                console.error('Lỗi lưu điểm chấm tay:', err);
              }
              const al = el('ca-manual-grade-alert');
              if (al) {
                al.className = 'alert alert-danger show';
                al.textContent = (shared && typeof shared.formatRpcError === 'function')
                  ? shared.formatRpcError(err, 'Chưa lưu được điểm chấm tay. Vui lòng thử lại!', 'Chưa lưu được điểm.')
                  : 'Chưa lưu được điểm chấm tay. Vui lòng thử lại!';
              }
              saveBtn.disabled = false;
              saveBtn.textContent = '💾 Lưu điểm & ghi chú';
            }
          });
        }
      } catch (err) {
        if (shared && typeof shared.logRpcError === 'function') {
          shared.logRpcError('Tải chi tiết bài làm học viên', err);
        } else {
          console.error('Lỗi tải chi tiết bài làm học viên:', err);
        }
        const friendly = (shared && typeof shared.formatRpcError === 'function')
          ? shared.formatRpcError(err, 'Không tải được bài làm học viên.', 'Chưa mở được bài làm.')
          : 'Không tải được bài làm học viên.';
        bodyEl.innerHTML = `
          <div style="padding: 24px; text-align: center; color: var(--danger);">
            <div style="font-weight: 600;">❌ ${shared.escapeHtml(friendly)}</div>
            <div style="margin-top: 12px; display: flex; gap: 8px; justify-content: center;">
              <button type="button" class="btn btn-outline btn-sm" id="btn-ca-back-on-err">← Quay lại danh sách lớp</button>
              <button type="button" class="btn btn-outline btn-sm" id="btn-ca-retry-attempt">🔄 Thử lại</button>
            </div>
          </div>
        `;
        const backErr = el('btn-ca-back-on-err');
        if (backErr) backErr.addEventListener('click', fetchAndRender);
        const retryAtt = el('btn-ca-retry-attempt');
        if (retryAtt) retryAtt.addEventListener('click', () => openStudentAttemptDetailView(attemptId));
      }
    }

    function renderTeacherItemReviewHtmlSafe(it, idx) {
      try {
        if (!it || typeof it !== 'object') {
          return `<div style="border: 1px solid var(--danger-border); border-radius: var(--radius-sm); padding: 12px 14px; color: var(--danger); font-size: 13px;">⚠️ Câu ${idx + 1}: Dữ liệu bài làm bị lỗi.</div>`;
        }
        return renderTeacherItemReviewHtml(it, idx);
      } catch (itemErr) {
        console.warn('Lỗi render chi tiết câu hỏi:', itemErr, it);
        return `<div style="border: 1px solid var(--danger-border); border-radius: var(--radius-sm); padding: 12px 14px; color: var(--danger); font-size: 13px;">⚠️ Câu ${shared.escapeHtml(String((it && it.question_order) || (idx + 1)))}: Dữ liệu câu trả lời bị lỗi, không thể hiển thị.</div>`;
      }
    }

    function renderTeacherItemReviewHtml(it, itemIdx = 0) {
      const shared = S();
      const tMeta = shared.QUESTION_TYPES[it.question_type] || { icon: '❓', shortLabel: shared.safeStr(it.question_type, 'Câu hỏi') };
      const resp = (it.response_payload && typeof it.response_payload === 'object' && !Array.isArray(it.response_payload)) ? it.response_payload : {};
      const ans = (it.answer_payload && typeof it.answer_payload === 'object' && !Array.isArray(it.answer_payload)) ? it.answer_payload : {};
      const qp = (it.question_payload && typeof it.question_payload === 'object' && !Array.isArray(it.question_payload)) ? it.question_payload : {};

      let studentRespText = 'Chưa trả lời';
      let expectedText = '';

      if (it.question_type === 'mcq') {
        const opts = Array.isArray(qp.options) ? qp.options.filter(o => o && typeof o === 'object') : [];
        const optMap = new Map(opts.map(o => [o.id, o.text]));
        const selIds = Array.isArray(resp.selected_option_ids) ? resp.selected_option_ids : [];
        const corIds = Array.isArray(ans.correct_option_ids) ? ans.correct_option_ids : [];
        studentRespText = selIds.map(id => optMap.get(id) ?? id).join(', ') || 'Chưa chọn';
        expectedText = corIds.map(id => optMap.get(id) ?? id).join(', ');
      } else if (it.question_type === 'true_false') {
        studentRespText = resp.selected_boolean === true ? 'Đúng' : (resp.selected_boolean === false ? 'Sai' : 'Chưa chọn');
        if (typeof ans.correct_boolean === 'boolean') {
          expectedText = ans.correct_boolean ? 'Đúng' : 'Sai';
        }
      } else if (it.question_type === 'fill_blank') {
        const vals = Array.isArray(resp.values) ? resp.values : [];
        const blanks = Array.isArray(ans.blanks) ? ans.blanks : [];
        studentRespText = vals.map(v => shared.safeStr(v, '')).join(' | ') || 'Chưa điền';
        expectedText = blanks.map(b => (b && Array.isArray(b.accepted) ? b.accepted : []).join(' / ')).join(' | ');
      } else if (it.question_type === 'translation') {
        studentRespText = (typeof resp.text === 'string' && resp.text.trim()) ? resp.text : 'Chưa trả lời';
        const acc = Array.isArray(ans.accepted_answers) ? ans.accepted_answers.filter(Boolean) : [];
        const hasMultiline = acc.some(s => String(s).includes('\n'));
        expectedText = acc.length <= 1
          ? (acc[0] || '')
          : (hasMultiline ? acc.join('\n— hoặc —\n') : acc.join(' / '));
      } else if (it.question_type === 'word_order') {
        const toks = Array.isArray(qp.shuffled_tokens) ? qp.shuffled_tokens.filter(t => t && typeof t === 'object') : [];
        const tokMap = new Map(toks.map(t => [t.id, t.text]));
        const ordIds = Array.isArray(resp.ordered_token_ids) ? resp.ordered_token_ids : [];
        const ansToks = Array.isArray(ans.tokens) ? ans.tokens.filter(t => t && typeof t === 'object') : [];
        studentRespText = ordIds.map(id => tokMap.get(id) || '').join(' ').trim() || 'Chưa xếp';
        expectedText = (typeof shared.formatWordOrderAnswersText === 'function')
          ? shared.formatWordOrderAnswersText(it, ans)
          : (shared.safeStr(ans.correct_sentence, '') || ansToks.map(t => t.text).join(' '));
      } else if (it.question_type === 'matching') {
        const lItems = Array.isArray(qp.left_items) ? qp.left_items.filter(x => x && typeof x === 'object') : [];
        const rItems = Array.isArray(qp.right_items) ? qp.right_items.filter(x => x && typeof x === 'object') : [];
        const lMap = new Map(lItems.map(x => [x.id, x.text]));
        const rMap = new Map(rItems.map(x => [x.id, x.text]));
        const mPairs = Array.isArray(resp.matched_pairs) ? resp.matched_pairs.filter(p => p && typeof p === 'object') : [];
        const aPairs = Array.isArray(ans.pairs) ? ans.pairs.filter(p => p && typeof p === 'object') : [];
        studentRespText = mPairs.map(p => `${lMap.get(p.left_id) || '?'} → ${rMap.get(p.right_id) || '?'}`).join('; ') || 'Chưa nối';
        expectedText = aPairs.map(p => `${p.left_text || '?'} → ${p.right_text || '?'}`).join('; ');
      } else if (it.question_type === 'dictation') {
        studentRespText = shared.safeStr(resp.text, '').trim() || 'Chưa trả lời';
        expectedText = shared.safeStr(ans.script_hanzi, '').trim();
      }

      const maxPts = Number.isFinite(Number(it.points)) ? Number(it.points) : 1;
      const earnedPts = Number.isFinite(Number(it.points_earned)) ? Number(it.points_earned) : 0;

      const statusBadge = it.needs_manual_grading
        ? '<span class="import-badge-pill is-warn">⏳ Chờ giáo viên chấm</span>'
        : (it.is_correct
          ? `<span class="import-badge-pill is-highlight">✅ +${earnedPts}/${maxPts}đ</span>`
          : (earnedPts > 0
            ? `<span class="import-badge-pill is-warn">🌓 +${earnedPts}/${maxPts}đ</span>`
            : `<span class="import-badge-pill" style="background: var(--danger-bg); color: var(--danger); border-color: var(--danger-border);">❌ ${earnedPts}/${maxPts}đ</span>`));

      let dictationExtraHtml = '';
      if (it.question_type === 'dictation') {
        const detail = (it.detail && typeof it.detail === 'object' && !Array.isArray(it.detail)) ? it.detail : null;
        const acc = (detail && detail.accuracy_percent !== null && detail.accuracy_percent !== undefined && Number.isFinite(Number(detail.accuracy_percent)))
          ? Number(detail.accuracy_percent)
          : null;
        const playsUsed = (detail && detail.plays_used !== null && detail.plays_used !== undefined && Number.isFinite(Number(detail.plays_used)))
          ? Number(detail.plays_used)
          : null;
        const maxPlays = (detail && detail.max_plays !== null && detail.max_plays !== undefined && Number.isFinite(Number(detail.max_plays)))
          ? Number(detail.max_plays)
          : (Number.isFinite(Number(qp.max_plays)) ? Number(qp.max_plays) : null);
        const matchedMode = detail ? shared.safeStr(detail.matched_mode, '') : '';
        const scriptPinyin = shared.safeStr(ans.script_pinyin, '').trim();
        const meaningVi = shared.safeStr(ans.meaning_vi, '').trim();
        const variants = Array.isArray(ans.accepted_variants)
          ? ans.accepted_variants.map(v => shared.safeStr(v, '').trim()).filter(Boolean)
          : [];

        const playsCount = playsUsed !== null ? playsUsed : 0;
        const playsText = (maxPlays === null || maxPlays === 0)
          ? `${playsCount} lượt (không giới hạn)`
          : `${playsCount}/${maxPlays} lượt`;

        dictationExtraHtml = `
          <div style="margin-top: 8px; display: flex; flex-direction: column; gap: 6px;">
            <div style="display: flex; flex-wrap: wrap; gap: 8px; font-size: 12px; color: var(--text-muted);">
              <span>🎯 Độ chính xác: <strong style="color: var(--text-main);">${acc !== null ? acc + '%' : '—'}</strong></span>
              <span>🔊 Số lần đã nghe: <strong style="color: var(--text-main);">${shared.escapeHtml(playsText)}</strong></span>
              ${matchedMode ? `<span>🔎 Khớp theo: <strong style="color: var(--text-main);">${matchedMode === 'pinyin' ? 'Pinyin' : 'Hán tự'}</strong></span>` : ''}
            </div>
            <div class="dict-align-slot" data-dict-teacher-idx="${itemIdx}"></div>
            ${scriptPinyin ? `<div style="font-size: 12px; color: var(--text-muted);">Pinyin chuẩn: <strong style="color: var(--text-main);">${shared.escapeHtml(scriptPinyin)}</strong></div>` : ''}
            ${meaningVi ? `<div style="font-size: 12px; color: var(--text-muted);">Nghĩa tiếng Việt: <span style="color: var(--text-main);">${shared.escapeHtml(meaningVi)}</span></div>` : ''}
            ${variants.length > 0 ? `<div style="font-size: 12px; color: var(--text-muted);">Đáp án chấp nhận thêm: <span style="color: var(--text-main);">${shared.escapeHtml(variants.join(' | '))}</span></div>` : ''}
          </div>
        `;
      }

      const existingFb = shared.safeStr(it.teacher_feedback, '').trim();
      const hasManualEdit = Boolean(existingFb) || (it.manual_points !== null && it.manual_points !== undefined);
      const isDefaultOpen = Boolean(it.needs_manual_grading) || it.question_type === 'translation' || hasManualEdit;
      const partLabel = `Câu ${it.question_order ?? (itemIdx + 1)} · ${tMeta.shortLabel}`;

      const woDisplayList = (it.question_type === 'word_order' && typeof shared.getWordOrderAnswerDisplayList === 'function')
        ? shared.getWordOrderAnswerDisplayList(it, ans)
        : (it.question_type === 'word_order' && expectedText ? [expectedText] : []);
      const expectedAnswerHtml = (() => {
        if (!expectedText && woDisplayList.length === 0) return '';
        if (it.question_type === 'word_order') {
          const label = woDisplayList.length >= 2
            ? `Đáp án chuẩn (${woDisplayList.length} cách):`
            : 'Đáp án chuẩn:';
          const bodyHtml = (typeof shared.renderWordOrderAnswersHtml === 'function')
            ? shared.renderWordOrderAnswersHtml(it, ans)
            : `<span class="dict-prewrap">${shared.escapeHtml(expectedText)}</span>`;
          return `<div style="font-size: 12.5px; color: var(--success);"><span style="color: var(--text-muted);">${label}</span> ${bodyHtml}</div>`;
        }
        if (it.question_type === 'dictation' && typeof shared.formatStructuredScriptHtml === 'function') {
          return `<div style="font-size: 12.5px; color: var(--success);"><span style="color: var(--text-muted);">Đáp án chuẩn:</span> ${shared.formatStructuredScriptHtml(expectedText)}</div>`;
        }
        return `<div style="font-size: 12.5px; color: var(--success);"><span style="color: var(--text-muted);">Đáp án chuẩn:</span> <span class="dict-prewrap">${shared.escapeHtml(expectedText)}</span></div>`;
      })();

      return `
        <div style="border: 1px solid var(--border-color); border-radius: var(--radius-sm); padding: 12px 14px; background: var(--bg-subtle);">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px;">
            <span class="ca-q-badge">${tMeta.icon} Câu ${it.question_order ?? '?'}: ${shared.escapeHtml(tMeta.shortLabel)}</span>
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              ${hasManualEdit ? '<span class="corr-badge-inline">✏️ Đã sửa/ghi chú</span>' : ''}
              ${statusBadge}
            </div>
          </div>
          <div style="font-weight: 700; font-size: 13.5px; color: var(--text-main); margin-bottom: 6px;">${shared.escapeHtml(shared.safeStr(it.prompt_text, ''))}</div>
          <div style="font-size: 13px; margin-bottom: 4px;"><span style="color: var(--text-muted);">Học viên trả lời:</span> <strong class="dict-prewrap">${shared.escapeHtml(studentRespText)}</strong></div>
          ${expectedAnswerHtml}
          ${dictationExtraHtml}
          ${!isDefaultOpen ? `
            <div style="margin-top: 8px;">
              <button type="button" class="btn btn-outline btn-sm btn-ca-toggle-edit" data-qid="${shared.escapeHtml(it.question_id)}" aria-expanded="false" style="min-height: 36px; font-size: 12px;">
                ✏️ Sửa điểm / Ghi chú
              </button>
            </div>
          ` : ''}
          <div class="ca-manual-grade-panel" data-qid="${shared.escapeHtml(it.question_id)}" ${isDefaultOpen ? '' : 'hidden'}>
            ${it.question_type === 'translation' ? `<div class="ai-suggest-slot" data-ai-qid="${shared.escapeHtml(it.question_id)}"></div>` : ''}
            <div class="ca-manual-grade-row" data-qid="${shared.escapeHtml(it.question_id)}" data-max-pts="${maxPts}" data-orig-pts="${earnedPts}" data-orig-fb="${shared.escapeHtml(existingFb)}" data-needs-manual="${it.needs_manual_grading ? '1' : '0'}" data-part-label="${shared.escapeHtml(partLabel)}">
              <div>
                <label style="font-size: 11.5px; font-weight: 700; display: block; margin-bottom: 2px;">Chấm điểm (0–${maxPts}):</label>
                <input type="number" step="0.25" min="0" max="${maxPts}" class="form-control ca-manual-pts" value="${earnedPts}" style="min-height: 38px; font-size: 14px;">
              </div>
              <div>
                <label style="font-size: 11.5px; font-weight: 700; display: block; margin-bottom: 2px;">Sửa lỗi / ghi chú cho học viên (tùy chọn — Enter để xuống dòng):</label>
                <textarea class="form-control tn-auto-textarea ca-manual-fb" rows="3" data-max-len="2000" placeholder="Ghi lỗi sai, cách sửa đúng hoặc lời giải thích...">${shared.escapeHtml(existingFb)}</textarea>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    await fetchAndRender();
  }

  // ---------------------------------------------------------------------------
  // KHỞI TẠO SỰ KIỆN CỐ ĐỊNH TRÊN DOM
  // ---------------------------------------------------------------------------
  function initOnce() {
    document.querySelectorAll('.ca-step-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        showModalAlert('');
        const target = parseInt(btn.getAttribute('data-step'), 10);
        if (!isNaN(target)) goToStep(target);
      });
    });

    if (el('btn-ca-to-step2')) el('btn-ca-to-step2').addEventListener('click', () => goToStep(2));
    if (el('btn-ca-prev-step')) el('btn-ca-prev-step').addEventListener('click', () => {
      showModalAlert('');
      goToStep(state.step - 1);
    });
    if (el('btn-ca-next-step')) el('btn-ca-next-step').addEventListener('click', () => {
      showModalAlert('');
      if (state.step === 2 && !state.questionsLocked) {
        const firstErrIdx = findFirstInvalidQuestionIndex();
        if (firstErrIdx !== -1) {
          focusFirstInvalidQuestion(firstErrIdx);
          return;
        }
      }
      goToStep(state.step + 1);
    });

    if (el('btn-ca-collapse-all')) {
      el('btn-ca-collapse-all').addEventListener('click', () => {
        state.questions.forEach(q => setQuestionCollapsed(q, true));
        renderQuestionsBuilder({ preserveScroll: true });
      });
    }
    if (el('btn-ca-expand-all')) {
      el('btn-ca-expand-all').addEventListener('click', () => {
        state.collapsedSet = new WeakSet();
        renderQuestionsBuilder({ preserveScroll: true });
      });
    }

    if (el('btn-ca-save-draft')) el('btn-ca-save-draft').addEventListener('click', () => handleSaveCustomAssignment(false));
    if (el('btn-ca-publish')) el('btn-ca-publish').addEventListener('click', () => handleSaveCustomAssignment(true));
    if (el('btn-ca-launch-preview')) el('btn-ca-launch-preview').addEventListener('click', launchInlineStudentPreview);

    document.querySelectorAll('.btn-ca-add-q').forEach(btn => {
      btn.addEventListener('click', () => {
        if (state.questionsLocked) return;
        const shared = S();
        if (state.questions.length >= shared.MAX_QUESTIONS) {
          showModalAlert(`Đã đạt giới hạn tối đa ${shared.MAX_QUESTIONS} câu hỏi mỗi bài!`);
          return;
        }
        const qType = btn.getAttribute('data-qtype');
        const newQ = shared.makeEmptyQuestion(qType);
        state.questions.push(newQ);
        const newIdx = state.questions.length - 1;
        renderQuestionsBuilder({ preserveScroll: true });
        scrollToQuestion(newIdx, { behavior: 'smooth', focusPrompt: true });
      });
    });

    // Events Modal Sinh nhanh từ từ vựng
    if (el('btn-ca-open-vocab-gen')) el('btn-ca-open-vocab-gen').addEventListener('click', openVocabGeneratorModal);
    document.querySelectorAll('[data-close="modal-ca-vocab-generator"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const m = el('modal-ca-vocab-generator');
        if (m) m.classList.remove('active');
      });
    });

    if (el('ca-gen-tab-warehouse')) {
      el('ca-gen-tab-warehouse').addEventListener('click', () => {
        genState.mode = 'warehouse';
        if (el('ca-gen-pane-warehouse')) el('ca-gen-pane-warehouse').style.display = 'block';
        if (el('ca-gen-pane-lesson')) el('ca-gen-pane-lesson').style.display = 'none';
        el('ca-gen-tab-warehouse').className = 'btn btn-sm btn-primary';
        if (el('ca-gen-tab-lesson')) el('ca-gen-tab-lesson').className = 'btn btn-sm btn-outline';
      });
    }
    if (el('ca-gen-tab-lesson')) {
      el('ca-gen-tab-lesson').addEventListener('click', () => {
        genState.mode = 'lesson';
        if (el('ca-gen-pane-warehouse')) el('ca-gen-pane-warehouse').style.display = 'none';
        if (el('ca-gen-pane-lesson')) el('ca-gen-pane-lesson').style.display = 'block';
        el('ca-gen-tab-lesson').className = 'btn btn-sm btn-primary';
        if (el('ca-gen-tab-warehouse')) el('ca-gen-tab-warehouse').className = 'btn btn-sm btn-outline';
      });
    }

    if (el('btn-ca-gen-search')) el('btn-ca-gen-search').addEventListener('click', () => { genState.page = 1; loadGenWarehousePage(); });
    if (el('ca-gen-search')) {
      el('ca-gen-search').addEventListener('input', () => {
        clearTimeout(genState.debounceTimer);
        genState.debounceTimer = setTimeout(() => { genState.page = 1; loadGenWarehousePage(); }, 300);
      });
    }
    if (el('ca-gen-hsk')) el('ca-gen-hsk').addEventListener('change', () => { genState.page = 1; loadGenWarehousePage(); });
    if (el('ca-gen-sort')) el('ca-gen-sort').addEventListener('change', () => { genState.page = 1; loadGenWarehousePage(); });
    if (el('btn-ca-gen-prev')) el('btn-ca-gen-prev').addEventListener('click', () => { if (genState.page > 1) { genState.page--; loadGenWarehousePage(); } });
    if (el('btn-ca-gen-next')) el('btn-ca-gen-next').addEventListener('click', () => { if (genState.page < genState.totalPages) { genState.page++; loadGenWarehousePage(); } });

    const setPageChecked = (checked) => {
      document.querySelectorAll('.chk-ca-gen-vocab').forEach((chk, i) => {
        chk.checked = checked;
        const row = genState.currentRows[i];
        if (!row) return;
        if (checked) genState.selectedMap.set(row.id, row);
        else genState.selectedMap.delete(row.id);
      });
      updateGenSelectionCounter();
    };
    if (el('chk-ca-gen-page-all')) el('chk-ca-gen-page-all').addEventListener('change', (e) => setPageChecked(e.target.checked));
    if (el('btn-ca-gen-select-page')) el('btn-ca-gen-select-page').addEventListener('click', () => setPageChecked(true));
    if (el('btn-ca-gen-clear-sel')) {
      el('btn-ca-gen-clear-sel').addEventListener('click', () => {
        genState.selectedMap.clear();
        setPageChecked(false);
      });
    }

    if (el('btn-ca-gen-select-range')) {
      el('btn-ca-gen-select-range').addEventListener('click', async () => {
        showGenAlert('');
        const fromPos = parseInt((el('ca-gen-range-from') && el('ca-gen-range-from').value) || '1', 10);
        const toPos = parseInt((el('ca-gen-range-to') && el('ca-gen-range-to').value) || '10', 10);
        const btn = el('btn-ca-gen-select-range');
        try {
          btn.disabled = true;
          btn.textContent = '⏳ Đang chọn...';
          const words = await window.Admin.getVocabulariesByPositionRange({
            hskLevel: el('ca-gen-hsk') ? el('ca-gen-hsk').value : 'all',
            search: el('ca-gen-search') ? el('ca-gen-search').value.trim() : '',
            sortBy: el('ca-gen-sort') ? el('ca-gen-sort').value : 'sort_order',
            fromPos,
            toPos
          });
          words.forEach(w => genState.selectedMap.set(w.id, w));
          await loadGenWarehousePage();
          showGenAlert(`Đã chọn thêm ${words.length} từ trong khoảng #${fromPos}–#${toPos}!`, 'success');
        } catch (err) {
          showGenAlert(err.message || 'Không chọn được khoảng từ.');
        } finally {
          btn.disabled = false;
          btn.textContent = '☑️ Chọn khoảng';
        }
      });
    }

    if (el('btn-ca-gen-load-lesson')) {
      el('btn-ca-gen-load-lesson').addEventListener('click', async () => {
        showGenAlert('');
        const lId = el('ca-gen-lesson-select') ? el('ca-gen-lesson-select').value : '';
        if (!lId) {
          showGenAlert('Vui lòng chọn một bài học trước!');
          return;
        }
        const btn = el('btn-ca-gen-load-lesson');
        try {
          btn.disabled = true;
          btn.textContent = '⏳ Đang nạp...';
          const links = await window.Admin.getLessonVocabularies(lId);
          const vocabs = (links || []).map(item => item.vocabulary).filter(Boolean);
          if (vocabs.length === 0) {
            showGenAlert('Bài học này chưa có từ vựng nào!');
            return;
          }
          vocabs.forEach(v => genState.selectedMap.set(v.id, v));
          updateGenSelectionCounter();
          if (el('ca-gen-lesson-status')) {
            el('ca-gen-lesson-status').textContent = `✅ Đã nạp ${vocabs.length} từ từ bài học vào danh sách chọn (tổng đang chọn ${genState.selectedMap.size} từ).`;
          }
        } catch (err) {
          showGenAlert(err.message || 'Không tải được từ vựng của bài học.');
        } finally {
          btn.disabled = false;
          btn.textContent = '📥 Chọn toàn bộ từ bài này';
        }
      });
    }

    if (el('btn-ca-gen-generate')) {
      el('btn-ca-gen-generate').addEventListener('click', async () => {
        showGenAlert('');
        const shared = S();
        const selectedVocabs = Array.from(genState.selectedMap.values());
        if (selectedVocabs.length === 0) {
          showGenAlert('Vui lòng chọn ít nhất 1 từ vựng từ Kho hoặc từ Bài học!');
          return;
        }
        const fmt = el('ca-gen-format') ? el('ca-gen-format').value : 'mixed';
        const reqCount = parseInt((el('ca-gen-count') && el('ca-gen-count').value) || String(selectedVocabs.length), 10);
        const btn = el('btn-ca-gen-generate');

        try {
          btn.disabled = true;
          btn.textContent = '⏳ Đang sinh câu hỏi...';
          const poolRes = await window.Admin.getVocabDistractorPool(selectedVocabs.map(v => v.id));
          const generated = shared.generateQuickQuestions({
            selectedVocabs: (poolRes && poolRes.selected && poolRes.selected.length > 0) ? poolRes.selected : selectedVocabs,
            distractorPool: (poolRes && poolRes.distractor_pool) || [],
            questionFormat: fmt,
            count: reqCount
          });
          genState.generatedDrafts = generated.map(q => ({ ...q, _keep: true }));
          renderGeneratedPreviewList();
        } catch (err) {
          console.error('Lỗi sinh câu hỏi nhanh từ vựng:', err);
          const friendly = (shared && typeof shared.formatRpcError === 'function')
            ? shared.formatRpcError(err, 'Chưa sinh được câu hỏi từ kho từ vựng. Vui lòng thử lại!')
            : 'Chưa sinh được câu hỏi từ kho từ vựng. Vui lòng thử lại!';
          showGenAlert(friendly);
        } finally {
          btn.disabled = false;
          btn.textContent = '⚡ Sinh câu hỏi xem trước';
        }
      });
    }

    if (el('btn-ca-gen-commit')) {
      el('btn-ca-gen-commit').addEventListener('click', () => {
        const shared = S();
        const toAdd = genState.generatedDrafts
          .filter(q => q._keep !== false)
          .map(({ _keep, ...cleanQ }) => cleanQ);

        const roomLeft = shared.MAX_QUESTIONS - state.questions.length;
        if (toAdd.length > roomLeft) {
          showGenAlert(`Chỉ còn thêm được tối đa ${roomLeft} câu nữa (giới hạn ${shared.MAX_QUESTIONS} câu/bài). Hãy bỏ bớt câu không cần.`);
          return;
        }
        const firstNewIdx = state.questions.length;
        state.questions.push(...toAdd);
        const m = el('modal-ca-vocab-generator');
        if (m) m.classList.remove('active');
        renderQuestionsBuilder({ preserveScroll: true });
        if (toAdd.length > 0) {
          scrollToQuestion(firstNewIdx, { behavior: 'smooth', focusPrompt: true });
        }
      });
    }

    // -------------------------------------------------------------------------
    // MODAL THÊM NHANH NHIỀU CÂU NGHE VIẾT
    // -------------------------------------------------------------------------
    let bulkDictState = {
      probedFiles: [], // [{ file, name, ext, durationSec, isSafariWarn, error }]
      uploading: false,
      cancelled: false,
      activeCancelFn: null
    };

    function showBulkDictAlert(msg, type = 'danger') {
      const box = el('ca-bulk-dict-alert');
      if (!box) return;
      if (!msg) {
        box.className = 'alert';
        box.textContent = '';
        return;
      }
      box.className = `alert alert-${type} show`;
      box.textContent = msg;
    }

    function getBulkScriptLines() {
      const raw = el('ca-bulk-dict-scripts') ? el('ca-bulk-dict-scripts').value : '';
      return raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    }

    function renderBulkDictPreview() {
      const shared = S();
      const files = bulkDictState.probedFiles;
      const lines = getBulkScriptLines();
      const statusEl = el('ca-bulk-dict-match-status');
      const previewEl = el('ca-bulk-dict-preview');
      const submitBtn = el('btn-ca-bulk-dict-submit');

      const hasInvalidFile = files.some(f => Boolean(f.error));
      const roomLeft = shared.MAX_QUESTIONS - state.questions.length;
      const invalidLine = lines.findIndex(l => l.length > shared.LIMITS.DICTATION_SCRIPT || !shared.normDictation(l, 'hanzi', false));
      const countMatch = files.length > 0 && files.length === lines.length;
      const overMax = files.length > roomLeft;

      if (statusEl) {
        if (files.length === 0 && lines.length === 0) {
          statusEl.style.color = 'var(--text-muted)';
          statusEl.textContent = 'Chưa chọn file âm thanh và script.';
        } else if (!countMatch) {
          statusEl.style.color = 'var(--danger)';
          statusEl.textContent = `⚠️ Số file (${files.length}) và số dòng script (${lines.length}) CHƯA KHỚP! Hãy điều chỉnh để bằng nhau trước khi tạo.`;
        } else if (hasInvalidFile) {
          statusEl.style.color = 'var(--danger)';
          statusEl.textContent = '❌ Có file âm thanh không hợp lệ (quá 5MB hoặc sai định dạng).';
        } else if (invalidLine !== -1) {
          statusEl.style.color = 'var(--danger)';
          statusEl.textContent = `❌ Dòng script #${invalidLine + 1} không hợp lệ (quá ${shared.LIMITS.DICTATION_SCRIPT} ký tự hoặc rỗng sau chuẩn hóa).`;
        } else if (overMax) {
          statusEl.style.color = 'var(--danger)';
          statusEl.textContent = `❌ Chỉ còn thêm được tối đa ${roomLeft} câu nữa trong bài tập này.`;
        } else {
          statusEl.style.color = 'var(--success)';
          statusEl.textContent = `✅ Đã khớp ${files.length} file với ${lines.length} dòng script — sẵn sàng tải lên & tạo câu hỏi!`;
        }
      }

      if (submitBtn) {
        const canSubmit = !bulkDictState.uploading && countMatch && !hasInvalidFile && invalidLine === -1 && !overMax;
        submitBtn.disabled = !canSubmit;
        submitBtn.textContent = `🎧 Tải lên & Tạo (${countMatch ? files.length : 0}) câu Nghe viết`;
      }

      if (!previewEl) return;
      const rowCount = Math.max(files.length, lines.length);
      if (rowCount === 0) {
        previewEl.innerHTML = '';
        return;
      }

      const rows = [];
      for (let i = 0; i < rowCount; i++) {
        const f = files[i] || null;
        const line = lines[i] || '';
        const lineTooLong = line.length > shared.LIMITS.DICTATION_SCRIPT;
        const lineEmptyNorm = line && !shared.normDictation(line, 'hanzi', false);
        const rowBad = !f || !line || Boolean(f.error) || lineTooLong || lineEmptyNorm;

        const fileCol = !f
          ? '<span style="color: var(--danger);">[Thiếu file]</span>'
          : (f.error
            ? `<span style="color: var(--danger);">❌ ${shared.escapeHtml(f.name)}: ${shared.escapeHtml(f.error)}</span>`
            : `<span>🔊 <strong>${shared.escapeHtml(f.name)}</strong> <span style="color: var(--text-muted);">(${shared.formatDurationSec(f.durationSec)})</span>${f.isSafariWarn ? ' <span title="Safari trên iPhone có thể không phát được">⚠️</span>' : ''}</span>`);

        const lineCol = !line
          ? '<span style="color: var(--danger);">[Thiếu dòng script]</span>'
          : `<span style="${lineTooLong || lineEmptyNorm ? 'color: var(--danger);' : ''}">${shared.escapeHtml(line)}${lineTooLong ? ` (quá ${shared.LIMITS.DICTATION_SCRIPT} ký tự)` : ''}</span>`;

        rows.push(`
          <div class="ca-dict-bulk-row ${rowBad ? 'is-invalid' : ''}">
            <strong style="color: var(--primary);">#${i + 1}</strong>
            <div style="min-width: 0; overflow-wrap: anywhere;">${fileCol}</div>
            <div style="min-width: 0; overflow-wrap: anywhere;">${lineCol}</div>
          </div>
        `);
      }
      previewEl.innerHTML = rows.join('');
    }

    function openBulkDictationModal() {
      if (state.questionsLocked) {
        showModalAlert('Bài đã có học viên làm nên đã khóa sửa câu hỏi.');
        return;
      }
      const m = el('modal-ca-bulk-dictation');
      if (!m) return;
      showBulkDictAlert('');
      bulkDictState = { probedFiles: [], uploading: false, cancelled: false, activeCancelFn: null };
      if (el('ca-bulk-dict-files')) el('ca-bulk-dict-files').value = '';
      if (el('ca-bulk-dict-scripts')) el('ca-bulk-dict-scripts').value = '';
      if (el('ca-bulk-dict-progress-wrap')) el('ca-bulk-dict-progress-wrap').style.display = 'none';
      renderBulkDictPreview();
      m.classList.add('active');
    }

    if (el('btn-ca-open-bulk-dictation')) {
      el('btn-ca-open-bulk-dictation').addEventListener('click', openBulkDictationModal);
    }

    document.querySelectorAll('[data-close="modal-ca-bulk-dictation"]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (bulkDictState.uploading) {
          bulkDictState.cancelled = true;
          if (typeof bulkDictState.activeCancelFn === 'function') bulkDictState.activeCancelFn();
        }
        const m = el('modal-ca-bulk-dictation');
        if (m) m.classList.remove('active');
      });
    });

    if (el('ca-bulk-dict-files')) {
      el('ca-bulk-dict-files').addEventListener('change', async (e) => {
        showBulkDictAlert('');
        const rawFiles = Array.from((e.target && e.target.files) || []);
        rawFiles.sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true, sensitivity: 'base' }));

        const statusEl = el('ca-bulk-dict-match-status');
        if (statusEl && rawFiles.length > 0) {
          statusEl.style.color = 'var(--text-muted)';
          statusEl.textContent = `⏳ Đang kiểm tra định dạng & thời lượng ${rawFiles.length} file...`;
        }

        const results = [];
        for (const f of rawFiles) {
          try {
            const info = await probeAudioFileForDictation(f);
            results.push(info);
          } catch (err) {
            results.push({ file: f, name: f.name, error: err.message || 'File không hợp lệ' });
          }
        }
        bulkDictState.probedFiles = results;
        renderBulkDictPreview();
      });
    }

    if (el('ca-bulk-dict-scripts')) {
      el('ca-bulk-dict-scripts').addEventListener('input', () => {
        showBulkDictAlert('');
        renderBulkDictPreview();
      });
    }

    if (el('btn-ca-bulk-dict-cancel-upload')) {
      el('btn-ca-bulk-dict-cancel-upload').addEventListener('click', () => {
        bulkDictState.cancelled = true;
        if (typeof bulkDictState.activeCancelFn === 'function') {
          bulkDictState.activeCancelFn();
        }
      });
    }

    if (el('btn-ca-bulk-dict-submit')) {
      el('btn-ca-bulk-dict-submit').addEventListener('click', async () => {
        const shared = S();
        const files = bulkDictState.probedFiles;
        const lines = getBulkScriptLines();
        if (files.length === 0 || files.length !== lines.length) return;

        const scopeAssignId = state.editingAssignmentId || state.draftAssignmentId;
        if (!state.classId || !scopeAssignId) {
          showBulkDictAlert('Thiếu mã lớp học hoặc mã bài tập.');
          return;
        }

        const typingMode = (el('ca-bulk-dict-mode') && el('ca-bulk-dict-mode').value) || 'hanzi';
        const maxPlaysRaw = parseInt((el('ca-bulk-dict-max-plays') && el('ca-bulk-dict-max-plays').value) || '3', 10);
        const maxPlays = Number.isInteger(maxPlaysRaw) ? Math.max(0, Math.min(50, maxPlaysRaw)) : 3;
        const ptsRaw = parseFloat((el('ca-bulk-dict-points') && el('ca-bulk-dict-points').value) || '1');
        const pts = Number.isFinite(ptsRaw) && ptsRaw > 0 && ptsRaw <= 100 ? ptsRaw : 1;

        showBulkDictAlert('');
        bulkDictState.uploading = true;
        bulkDictState.cancelled = false;
        const submitBtn = el('btn-ca-bulk-dict-submit');
        const progWrap = el('ca-bulk-dict-progress-wrap');
        const progLabel = el('ca-bulk-dict-progress-label');
        const progBar = el('ca-bulk-dict-progress-bar');
        if (submitBtn) submitBtn.disabled = true;
        if (progWrap) progWrap.style.display = 'block';

        const uploadedBatch = [];
        try {
          for (let i = 0; i < files.length; i++) {
            if (bulkDictState.cancelled) {
              const abortErr = new Error('Đã hủy tải lên hàng loạt.');
              abortErr.aborted = true;
              throw abortErr;
            }
            const fInfo = files[i];
            if (progLabel) progLabel.textContent = `⏳ Đang tải file ${i + 1}/${files.length}: ${fInfo.name}...`;
            const up = await window.Admin.uploadDictationAudio({
              classId: state.classId,
              assignmentId: scopeAssignId,
              file: fInfo.file,
              onProgress: (pct) => {
                if (progBar) {
                  const overall = Math.round(((i + pct / 100) / files.length) * 100);
                  progBar.style.width = `${overall}%`;
                }
              },
              onRegisterCancel: (fn) => {
                bulkDictState.activeCancelFn = fn;
              }
            });
            uploadedBatch.push({ up, fInfo, script: lines[i] });
          }

          const newQuestions = uploadedBatch.map(({ up, fInfo, script }) => {
            state.sessionUploadedPaths.add(up.path);
            const qObj = shared.makeEmptyQuestion('dictation');
            qObj.points = pts;
            qObj.question_payload = {
              ...qObj.question_payload,
              audio_path: up.path,
              audio_duration_sec: fInfo.durationSec,
              audio_mime: up.mime,
              max_plays: maxPlays,
              typing_mode: typingMode
            };
            qObj.answer_payload = {
              ...qObj.answer_payload,
              script_hanzi: script
            };
            if (fInfo.isSafariWarn) {
              dictUploadTasks.set(qObj, {
                uploading: false,
                pct: 100,
                warningMsg: 'Safari trên iPhone có thể không phát được định dạng .ogg / .webm.',
                errorMsg: ''
              });
            }
            return qObj;
          });

          const firstNewIdx = state.questions.length;
          state.questions.push(...newQuestions);

          // Nạp trước URL nghe thử cho các câu vừa thêm
          newQuestions.forEach((nq, offset) => {
            const p = nq.question_payload.audio_path;
            window.Admin.getDictationAudioPlayUrl(p).then(url => {
              if (url) {
                state.dictAudioUrlMap.set(p, url);
                if (state.step === 2 && state.questions[firstNewIdx + offset] === nq) {
                  refreshTypeBodyInPlace(firstNewIdx + offset);
                }
              }
            }).catch(() => {});
          });

          const m = el('modal-ca-bulk-dictation');
          if (m) m.classList.remove('active');
          renderQuestionsBuilder({ preserveScroll: true });
          if (newQuestions.length > 0) {
            scrollToQuestion(firstNewIdx, { behavior: 'smooth', focusPrompt: false });
          }
        } catch (err) {
          // Dọn các file đã lỡ tải lên trong lô bị lỗi/hủy
          if (uploadedBatch.length > 0 && window.Admin && typeof window.Admin.deleteDictationAudioPaths === 'function') {
            void window.Admin.deleteDictationAudioPaths(uploadedBatch.map(x => x.up.path)).catch(() => {});
          }
          if (err && err.aborted) {
            showBulkDictAlert('Đã hủy tải lên và dọn các file tạm vừa tải.', 'warning');
          } else {
            showBulkDictAlert((err && err.message) ? err.message : 'Lỗi khi tải file âm thanh hàng loạt.');
          }
        } finally {
          bulkDictState.uploading = false;
          bulkDictState.activeCancelFn = null;
          if (progWrap) progWrap.style.display = 'none';
          if (progBar) progBar.style.width = '0%';
          renderBulkDictPreview();
        }
      });
    }
  }

  return {
    initOnce,
    resetCustomWizardState,
    setModeActive,
    openEditCustomAssignment,
    openCustomResultsModal,
    cleanupUnsavedAudio
  };
})();
