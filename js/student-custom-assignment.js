/**
 * GIAO DIỆN LÀM BÀI & KẾT QUẢ BÀI TẬP TỰ SOẠN (HỌC VIÊN + XEM TRƯỚC GIÁO VIÊN)
 * - Hỗ trợ 6 dạng: Trắc nghiệm, Đúng/Sai, Điền từ (gõ / ngân hàng từ / kéo thả),
 *   Dịch câu, Sắp xếp từ (chạm / kéo thả), Nối cặp (Quizlet Match)
 * - Tự lưu tiến độ nháp giữa chừng, đồng hồ đếm ngược, phản hồi tức thì (nếu bật),
 *   kết quả chi tiết, làm lại & ôn lại các câu sai.
 * - Tối ưu thao tác chạm trên điện thoại 375px; escape toàn bộ text người dùng.
 */
window.StudentCustomAssignment = (function () {
  'use strict';

  function S() {
    return window.CustomAssignmentShared;
  }

  let modalSession = {
    assignmentId: null,
    onSubmittedCallback: null,
    timerInterval: null,
    audioCleanupCallbacks: new Set()
  };

  function el(id) {
    return document.getElementById(id);
  }

  function stopRegisteredAudios() {
    modalSession.audioCleanupCallbacks.forEach(fn => {
      try { fn(); } catch (_) {}
    });
    modalSession.audioCleanupCallbacks.clear();
  }

  function clearActiveTimer() {
    if (modalSession.timerInterval) {
      clearInterval(modalSession.timerInterval);
      modalSession.timerInterval = null;
    }
    stopRegisteredAudios();
  }

  function formatCountdown(totalSec) {
    const s = Math.max(0, parseInt(totalSec, 10) || 0);
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    if (hrs > 0) {
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function formatVnTime(isoStr) {
    if (!isoStr) return '--';
    if (window.DateTimeVN && typeof window.DateTimeVN.formatDateTime === 'function') {
      return window.DateTimeVN.formatDateTime(isoStr, { fallback: '--' });
    }
    return '--';
  }

  // ---------------------------------------------------------------------------
  // TRÌNH CHƠI BÀI DÙNG CHUNG CHO HỌC VIÊN (LIVE) VÀ GIÁO VIÊN (PREVIEW)
  // ---------------------------------------------------------------------------
  function mountInteractivePlayer(rootContainer, {
    mode = 'live', // 'live' | 'preview' | 'mistake_review'
    title = 'Bài tập tự soạn',
    settings = {},
    questions = [],
    attemptId = null,
    initialDraft = {},
    initialDictationPlayCounts = {},
    initialRemainingSeconds = null,
    isLateAttempt = false,
    onExit = null,
    onCompleted = null
  }) {
    const shared = S();
    clearActiveTimer();

    // Tách bản lưu _checked (nếu server trả về ở chế độ immediate) khỏi draft câu trả lời
    const serverChecked = (initialDraft && initialDraft._checked) ? { ...initialDraft._checked } : {};
    const answers = { ...(initialDraft || {}) };
    delete answers._checked;

    const dictationStates = new Map(); // questionId -> state trình phát audio
    const cleanupSingleDictationState = (dState) => {
      if (!dState) return;
      if (dState.stallTimer) {
        clearTimeout(dState.stallTimer);
        dState.stallTimer = null;
      }
      if (dState.retryTimer) {
        clearTimeout(dState.retryTimer);
        dState.retryTimer = null;
      }
      if (dState.fetchAbortController) {
        try { dState.fetchAbortController.abort(); } catch (_) {}
        dState.fetchAbortController = null;
      }
      if (dState.onlineHandler) {
        try { window.removeEventListener('online', dState.onlineHandler); } catch (_) {}
        dState.onlineHandler = null;
      }
      if (dState.audio) {
        try {
          dState.audio._disposed = true;
          dState.audio.pause();
          dState.audio.removeAttribute('src');
          dState.audio.load();
        } catch (_) {}
        dState.audio = null;
      }
      if (dState.blobUrl) {
        try { URL.revokeObjectURL(dState.blobUrl); } catch (_) {}
        dState.blobUrl = '';
      }
      dState.isPlaying = false;
      dState.loadingUrl = false;
    };
    const registerAudioCleanup = () => {
      dictationStates.forEach(dState => cleanupSingleDictationState(dState));
    };
    modalSession.audioCleanupCallbacks.add(registerAudioCleanup);

    function pauseActiveDictationAudios() {
      dictationStates.forEach(dState => {
        if (dState.audio && !dState.audio.paused) {
          try { dState.audio.pause(); } catch (_) {}
          dState.isPlaying = false;
          if (dState.inFlightPlay) dState.isPausedMidPlay = true;
        }
      });
    }

    let currentIdx = 0;
    let activeBlankFocusIdx = 0;
    let activeMatchLeftId = null;
    let remainingSec = initialRemainingSeconds;
    let saveDraftTimer = null;
    let isSubmitting = false;

    const revealMode = settings.answer_reveal_mode || 'after_submit';
    if (mode === 'live' && window.StudyTimer) {
      window.StudyTimer.pushActivity('assignment_custom');
    }

    function scheduleDraftSave(immediateFlush = false) {
      if (mode !== 'live' || !attemptId) return;
      if (saveDraftTimer) clearTimeout(saveDraftTimer);

      const doSave = async () => {
        try {
          const statusEl = rootContainer.querySelector('.ca-save-status');
          if (statusEl) statusEl.textContent = '💾 Đang lưu nháp...';
          await window.Student.saveCustomAttemptDraft(attemptId, answers);
          if (statusEl) {
            const nowStr = window.DateTimeVN
              ? window.DateTimeVN.formatTime(new Date(), { withSeconds: true })
              : new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
            statusEl.textContent = `✓ Đã lưu nháp (${nowStr})`;
          }
        } catch (err) {
          const statusEl = rootContainer.querySelector('.ca-save-status');
          if (statusEl) statusEl.textContent = '⚠️ Chưa đồng bộ nháp';
        }
      };

      if (immediateFlush) {
        doSave();
      } else {
        saveDraftTimer = setTimeout(doSave, 700);
      }
    }

    function isQuestionAnswered(q) {
      const resp = answers[q.id];
      if (!resp) return false;
      if (q.question_type === 'mcq') return Array.isArray(resp.selected_option_ids) && resp.selected_option_ids.length > 0;
      if (q.question_type === 'true_false') return typeof resp.selected_boolean === 'boolean';
      if (q.question_type === 'fill_blank') return Array.isArray(resp.values) && resp.values.some(v => String(v || '').trim() !== '');
      if (q.question_type === 'translation') return String(resp.text || '').trim() !== '';
      if (q.question_type === 'word_order') return Array.isArray(resp.ordered_token_ids) && resp.ordered_token_ids.length > 0;
      if (q.question_type === 'matching') return Array.isArray(resp.matched_pairs) && resp.matched_pairs.length > 0;
      if (q.question_type === 'dictation') return String(resp.text || '').trim() !== '';
      return false;
    }

    if (mode === 'live' && remainingSec !== null && remainingSec !== undefined) {
      modalSession.timerInterval = setInterval(() => {
        remainingSec = Math.max(0, remainingSec - 1);
        const tEl = rootContainer.querySelector('.ca-timer-val');
        if (tEl) {
          tEl.textContent = formatCountdown(remainingSec);
          if (remainingSec <= 60) tEl.style.color = 'var(--danger)';
        }
        if (remainingSec <= 0) {
          clearActiveTimer();
          handleSubmitAttempt(true);
        }
      }, 1000);
    }

    function renderFrame() {
      const q = questions[currentIdx];
      if (!q) return;
      const tMeta = shared.QUESTION_TYPES[q.question_type] || { icon: '❓', shortLabel: q.question_type };
      const checkedInfo = serverChecked[q.id] || null;
      const isLockedAfterCheck = Boolean(checkedInfo);

      const answeredCount = questions.filter(isQuestionAnswered).length;
      const pctProgress = Math.round(((currentIdx + 1) / Math.max(1, questions.length)) * 100);

      rootContainer.innerHTML = `
        <div class="ca-player-wrap">
          <div class="ca-player-topbar">
            <div>
              <div style="font-size: 12px; color: var(--text-muted); font-weight: 700;">
                ${mode === 'preview' ? '👁️ CHẾ ĐỘ XEM TRƯỚC' : (mode === 'mistake_review' ? '🧠 ÔN LẠI CÁC CÂU SAI' : '🧩 LÀM BÀI TỰ SOẠN')}
              </div>
              <div style="font-weight: 800; font-size: 15px; color: var(--text-main);">${shared.escapeHtml(title)}</div>
            </div>
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              ${(mode === 'live' && remainingSec !== null) ? `
                <span class="ca-timer-pill">⏱️ <strong class="ca-timer-val">${formatCountdown(remainingSec)}</strong></span>
              ` : ''}
              ${mode === 'live' ? `<span class="ca-save-status" style="font-size: 11.5px; color: var(--text-muted);">💾 Tự lưu tiến độ</span>` : ''}
              ${onExit ? `<button type="button" class="btn btn-outline btn-sm ca-btn-exit-player" style="font-size: 12px;">Thoát</button>` : ''}
            </div>
          </div>

          ${(mode === 'live' && isLateAttempt) ? `
            <div class="late-makeup-banner" role="status">
              ⏰ <strong>Đang làm bù quá hạn:</strong> Tổng điểm của lượt làm này sẽ bị <strong>trừ 50%</strong> so với điểm đạt được.
            </div>
          ` : ''}

          <!-- Thanh tiến độ & bản đồ câu -->
          <div style="margin-bottom: 12px;">
            <div style="display: flex; justify-content: space-between; font-size: 12px; color: var(--text-muted); font-weight: 600; margin-bottom: 4px;">
              <span>Câu ${currentIdx + 1} / ${questions.length} (${tMeta.icon} ${shared.escapeHtml(tMeta.shortLabel)} · ${q.points || 1}đ)</span>
              <span>Đã làm: ${answeredCount}/${questions.length}</span>
            </div>
            <div class="progress-bar-container" style="height: 7px; margin: 0 0 8px 0;">
              <div class="progress-bar-fill" style="width: ${pctProgress}%;"></div>
            </div>
            <div class="ca-nav-dots">
              ${questions.map((item, di) => {
                const done = isQuestionAnswered(item);
                const chk = serverChecked[item.id];
                let extraCls = '';
                if (chk) extraCls = chk.is_correct ? 'is-right' : 'is-wrong';
                else if (done) extraCls = 'is-answered';
                return `<button type="button" class="ca-nav-dot ${di === currentIdx ? 'is-current' : ''} ${extraCls}" data-didx="${di}">${di + 1}</button>`;
              }).join('')}
            </div>
          </div>

          <div class="ca-play-alert alert"></div>

          <!-- Nội dung câu hỏi hiện tại -->
          <div class="ca-question-stage">
            <div class="ca-question-prompt-box" id="ca-stage-prompt"></div>
            <div id="ca-stage-body"></div>
          </div>

          <!-- Phản hồi tức thì (nếu bật immediate hoặc mistake_review) -->
          <div id="ca-immediate-feedback-box"></div>

          <!-- Điều hướng câu & Nộp bài -->
          <div class="ca-player-footer">
            <button type="button" class="btn btn-secondary ca-btn-prev-q" ${currentIdx === 0 ? 'disabled' : ''}>← Trước</button>
            <div style="display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; flex: 1;">
              ${((revealMode === 'immediate' || mode === 'mistake_review') && !isLockedAfterCheck) ? `
                <button type="button" class="btn btn-outline ca-btn-check-now">🔍 Kiểm tra câu này</button>
              ` : ''}
              ${currentIdx < questions.length - 1 ? `
                <button type="button" class="btn btn-primary ca-btn-next-q">Câu tiếp →</button>
              ` : `
                <button type="button" class="btn btn-primary ca-btn-submit-all">
                  ${mode === 'mistake_review' ? '✅ Hoàn thành ôn tập' : (mode === 'preview' ? '🏁 Xem kết quả thử' : '📤 Nộp bài & Chấm điểm')}
                </button>
              `}
            </div>
          </div>
        </div>
      `;

      const promptBox = rootContainer.querySelector('#ca-stage-prompt');
      const bodyHost = rootContainer.querySelector('#ca-stage-body');

      // Render câu hỏi tương ứng theo 6 dạng
      renderQuestionWidget(q, promptBox, bodyHost, isLockedAfterCheck);

      if (checkedInfo) {
        renderImmediateFeedbackBox(q, checkedInfo);
      }

      // Bind điều hướng
      rootContainer.querySelectorAll('.ca-nav-dot').forEach(btn => {
        btn.addEventListener('click', () => {
          pauseActiveDictationAudios();
          currentIdx = parseInt(btn.dataset.didx, 10);
          activeBlankFocusIdx = 0;
          activeMatchLeftId = null;
          scheduleDraftSave(true);
          renderFrame();
        });
      });

      const prevBtn = rootContainer.querySelector('.ca-btn-prev-q');
      if (prevBtn) prevBtn.addEventListener('click', () => {
        if (currentIdx > 0) {
          pauseActiveDictationAudios();
          currentIdx--;
          activeBlankFocusIdx = 0;
          activeMatchLeftId = null;
          scheduleDraftSave(true);
          renderFrame();
        }
      });

      const nextBtn = rootContainer.querySelector('.ca-btn-next-q');
      if (nextBtn) nextBtn.addEventListener('click', () => {
        if (currentIdx < questions.length - 1) {
          pauseActiveDictationAudios();
          currentIdx++;
          activeBlankFocusIdx = 0;
          activeMatchLeftId = null;
          scheduleDraftSave(true);
          renderFrame();
        }
      });

      const checkBtn = rootContainer.querySelector('.ca-btn-check-now');
      if (checkBtn) checkBtn.addEventListener('click', () => handleCheckCurrentQuestion(q, checkBtn));

      const submitBtn = rootContainer.querySelector('.ca-btn-submit-all');
      if (submitBtn) submitBtn.addEventListener('click', () => handleSubmitAttempt(false));

      const exitBtn = rootContainer.querySelector('.ca-btn-exit-player');
      if (exitBtn && onExit) exitBtn.addEventListener('click', () => {
        scheduleDraftSave(true);
        clearActiveTimer();
        registerAudioCleanup();
        onExit();
      });
    }

    function renderImmediateFeedbackBox(q, chk) {
      const box = rootContainer.querySelector('#ca-immediate-feedback-box');
      if (!box || !chk) return;
      let cls = 'is-wrong';
      let titleTxt = '❌ Chưa chính xác';
      if (chk.needs_manual_grading) {
        cls = 'is-pending';
        titleTxt = '⏳ Câu này sẽ được giáo viên chấm tay sau khi nộp';
      } else if (chk.is_correct) {
        cls = 'is-right';
        titleTxt = `✅ Chính xác! (+${chk.points_earned}/${q.points || 1}đ)`;
      } else if (q.question_type === 'dictation' && Number(chk.points_earned || 0) > 0) {
        cls = 'is-pending';
        const pct = (chk.detail && chk.detail.accuracy_percent !== undefined) ? chk.detail.accuracy_percent : 0;
        titleTxt = `🟡 Chính xác ${pct}% (+${chk.points_earned}/${q.points || 1}đ)`;
      }
      const expText = shared.safeStr(chk.explanation, '');
      const ansText = formatExpectedAnswerText(q, chk.answer_payload);
      const isDict = q.question_type === 'dictation';
      const isWordOrder = q.question_type === 'word_order';
      const woAnswersList = (isWordOrder && chk.answer_payload && typeof shared.getWordOrderAnswerDisplayList === 'function')
        ? shared.getWordOrderAnswerDisplayList(q, chk.answer_payload)
        : (isWordOrder && ansText ? [ansText] : []);
      const showWordOrderBox = isWordOrder && Boolean(chk.answer_payload) && (
        (!chk.is_correct && (woAnswersList.length > 0 || Boolean(ansText))) ||
        (chk.is_correct && woAnswersList.length >= 2)
      );

      let answerSectionHtml = '';
      if (showWordOrderBox) {
        const label = woAnswersList.length >= 2
          ? (chk.is_correct ? `Các đáp án đúng (${woAnswersList.length} cách):` : `Đáp án đúng (${woAnswersList.length} cách):`)
          : 'Đáp án đúng:';
        const woHtml = (typeof shared.renderWordOrderAnswersHtml === 'function')
          ? shared.renderWordOrderAnswersHtml(q, chk.answer_payload)
          : `<strong class="dict-prewrap">${shared.escapeHtml(ansText)}</strong>`;
        answerSectionHtml = `<div style="font-size: 13px; margin-top: 6px; margin-bottom: 4px;">${label} ${woHtml}</div>`;
      } else if (!chk.is_correct && ansText) {
        const ansRenderedHtml = (isDict && typeof shared.formatStructuredScriptHtml === 'function')
          ? shared.formatStructuredScriptHtml(ansText)
          : `<strong class="dict-prewrap">${shared.escapeHtml(ansText)}</strong>`;
        answerSectionHtml = `<div style="font-size: 13px; margin-top: 6px; margin-bottom: 4px;">Đáp án đúng: ${ansRenderedHtml}</div>`;
      }

      box.innerHTML = `
        <div class="ca-feedback-card ${cls}">
          <div style="font-weight: 800; margin-bottom: 4px;">${shared.escapeHtml(titleTxt)}</div>
          ${isDict ? '<div class="dict-align-slot"></div>' : ''}
          ${answerSectionHtml}
          ${expText ? `<div style="font-size: 13px; opacity: 0.95;">💡 ${shared.escapeHtml(expText)}</div>` : ''}
        </div>
      `;

      if (isDict && typeof shared.renderDictationComparison === 'function') {
        const slot = box.querySelector('.dict-align-slot');
        if (slot) {
          const det = (chk.detail && typeof chk.detail === 'object') ? chk.detail : {};
          const qp = q.question_payload || {};
          slot.appendChild(shared.renderDictationComparison({
            alignment: det.alignment,
            layout: det.layout || null,
            typingMode: det.matched_mode || qp.typing_mode || 'hanzi',
            canReveal: true,
            accuracyPercent: det.accuracy_percent,
            fallbackStudentText: shared.safeStr((answers[q.id] && answers[q.id].text), '')
          }));
        }
      }
    }

    function renderQuestionWidget(q, promptBox, bodyHost, isLocked) {
      const qp = q.question_payload || {};
      const curResp = answers[q.id] || {};

      if (q.question_type !== 'fill_blank') {
        promptBox.innerHTML = `<div class="ca-prompt-text">${shared.escapeHtml(q.prompt_text)}</div>`;
      }

      if (q.question_type === 'mcq') {
        const allowMulti = Boolean(qp.allow_multiple);
        const opts = Array.isArray(qp.options) ? qp.options : [];
        const selectedSet = new Set(Array.isArray(curResp.selected_option_ids) ? curResp.selected_option_ids : []);

        bodyHost.innerHTML = `
          <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 8px;">
            ${allowMulti ? '☑️ Có thể chọn nhiều đáp án đúng' : '🔘 Chọn một đáp án đúng'}
          </div>
          <div class="ca-options-grid">
            ${opts.map((opt, oi) => {
              const isSel = selectedSet.has(opt.id);
              return `
                <button type="button" class="ca-opt-btn ${isSel ? 'is-selected' : ''}" data-opt-id="${shared.escapeHtml(opt.id)}" ${isLocked ? 'disabled' : ''}>
                  <span class="ca-opt-letter">${String.fromCharCode(65 + oi)}</span>
                  <span class="ca-opt-label">${shared.escapeHtml(opt.text)}</span>
                </button>
              `;
            }).join('')}
          </div>
        `;

        if (!isLocked) {
          bodyHost.querySelectorAll('.ca-opt-btn').forEach(btn => btn.addEventListener('click', () => {
            const oid = btn.dataset.optId;
            if (allowMulti) {
              const set = new Set(Array.isArray(answers[q.id] && answers[q.id].selected_option_ids) ? answers[q.id].selected_option_ids : []);
              if (set.has(oid)) set.delete(oid); else set.add(oid);
              answers[q.id] = { selected_option_ids: Array.from(set) };
            } else {
              answers[q.id] = { selected_option_ids: [oid] };
            }
            scheduleDraftSave(false);
            renderFrame();
          }));
        }
        return;
      }

      if (q.question_type === 'true_false') {
        const sel = curResp.selected_boolean;
        bodyHost.innerHTML = `
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <button type="button" class="ca-tf-btn ${sel === true ? 'is-selected' : ''}" data-val="true" ${isLocked ? 'disabled' : ''}>✅ Đúng</button>
            <button type="button" class="ca-tf-btn ${sel === false ? 'is-selected' : ''}" data-val="false" ${isLocked ? 'disabled' : ''}>❌ Sai</button>
          </div>
        `;
        if (!isLocked) {
          bodyHost.querySelectorAll('.ca-tf-btn').forEach(btn => btn.addEventListener('click', () => {
            answers[q.id] = { selected_boolean: btn.dataset.val === 'true' };
            scheduleDraftSave(false);
            renderFrame();
          }));
        }
        return;
      }

      if (q.question_type === 'fill_blank') {
        const parts = String(q.prompt_text || '').split('___');
        const blankCount = Math.max(0, parts.length - 1);
        const vals = Array.isArray(curResp.values) ? [...curResp.values] : new Array(blankCount).fill('');
        while (vals.length < blankCount) vals.push('');

        const fbMode = qp.input_mode || 'both';
        const wordBank = Array.isArray(qp.word_bank) ? qp.word_bank : [];

        let sentenceHtml = '';
        for (let i = 0; i < parts.length; i++) {
          sentenceHtml += shared.escapeHtml(parts[i]);
          if (i < blankCount) {
            const val = shared.safeStr(vals[i], '');
            if (fbMode === 'word_bank') {
              sentenceHtml += `<button type="button" class="ca-blank-drop-btn ${i === activeBlankFocusIdx ? 'is-focused' : ''} ${val ? 'is-filled' : ''}" data-bidx="${i}" ${isLocked ? 'disabled' : ''}>${val ? shared.escapeHtml(val) + (isLocked ? '' : ' ×') : `Chỗ #${i + 1}`}</button>`;
            } else {
              sentenceHtml += `<input type="text" class="ca-blank-inline-input ${i === activeBlankFocusIdx ? 'is-focused' : ''}" data-bidx="${i}" value="${shared.escapeHtml(val)}" placeholder="Điền #${i + 1}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" ${isLocked ? 'disabled' : ''}>`;
            }
          }
        }
        promptBox.innerHTML = `<div class="ca-prompt-text" style="line-height: 2.1;">${sentenceHtml}</div>`;

        const flagsHints = [];
        if (qp.ignore_pinyin_tones) flagsHints.push('Chấp nhận Pinyin không dấu thanh');
        if (qp.ignore_case !== false) flagsHints.push('Không phân biệt hoa/thường');

        bodyHost.innerHTML = `
          ${flagsHints.length > 0 ? `<div style="font-size: 12px; color: var(--text-muted); margin-bottom: 10px;">💡 ${flagsHints.join(' · ')}</div>` : ''}
          ${(fbMode === 'word_bank' || fbMode === 'both') && wordBank.length > 0 ? `
            <div class="ca-wordbank-box">
              <div style="font-size: 12px; font-weight: 700; color: var(--text-muted); margin-bottom: 8px;">
                Ngân hàng từ (chạm để điền hoặc kéo thả vào chỗ trống #${Math.min(blankCount, activeBlankFocusIdx + 1)}):
              </div>
              <div class="ca-chip-pool">
                ${wordBank.map((w, wi) => `
                  <button type="button" class="ca-word-chip" draggable="${!isLocked}" data-word="${shared.escapeHtml(w)}" data-wi="${wi}" ${isLocked ? 'disabled' : ''}>
                    ${shared.escapeHtml(w)}
                  </button>
                `).join('')}
              </div>
            </div>
          ` : ''}
        `;

        if (!isLocked) {
          const writeBlankVal = (bi, val) => {
            const nextVals = Array.isArray(answers[q.id] && answers[q.id].values) ? [...answers[q.id].values] : new Array(blankCount).fill('');
            while (nextVals.length < blankCount) nextVals.push('');
            nextVals[bi] = val;
            answers[q.id] = { values: nextVals };
            scheduleDraftSave(false);
          };

          promptBox.querySelectorAll('.ca-blank-inline-input').forEach(inp => {
            const bi = parseInt(inp.dataset.bidx, 10);
            inp.addEventListener('focus', () => { activeBlankFocusIdx = bi; });
            inp.addEventListener('input', () => writeBlankVal(bi, inp.value));
            inp.addEventListener('dragover', (e) => e.preventDefault());
            inp.addEventListener('drop', (e) => {
              e.preventDefault();
              const droppedWord = e.dataTransfer.getData('text/plain');
              if (droppedWord) {
                writeBlankVal(bi, droppedWord);
                renderFrame();
              }
            });
          });

          promptBox.querySelectorAll('.ca-blank-drop-btn').forEach(btn => {
            const bi = parseInt(btn.dataset.bidx, 10);
            btn.addEventListener('click', () => {
              if (vals[bi]) {
                writeBlankVal(bi, '');
                activeBlankFocusIdx = bi;
              } else {
                activeBlankFocusIdx = bi;
              }
              renderFrame();
            });
            btn.addEventListener('dragover', (e) => e.preventDefault());
            btn.addEventListener('drop', (e) => {
              e.preventDefault();
              const droppedWord = e.dataTransfer.getData('text/plain');
              if (droppedWord) {
                writeBlankVal(bi, droppedWord);
                renderFrame();
              }
            });
          });

          bodyHost.querySelectorAll('.ca-word-chip').forEach(chip => {
            const wordText = chip.dataset.word;
            chip.addEventListener('dragstart', (e) => {
              e.dataTransfer.setData('text/plain', wordText);
            });
            chip.addEventListener('click', () => {
              const curVals = Array.isArray(answers[q.id] && answers[q.id].values) ? [...answers[q.id].values] : new Array(blankCount).fill('');
              let targetBi = (activeBlankFocusIdx >= 0 && activeBlankFocusIdx < blankCount) ? activeBlankFocusIdx : 0;
              if (curVals[targetBi]) {
                const firstEmpty = curVals.findIndex(v => !String(v || '').trim());
                if (firstEmpty >= 0) targetBi = firstEmpty;
              }
              writeBlankVal(targetBi, wordText);
              const nextEmpty = curVals.findIndex((v, idx) => idx !== targetBi && !String(v || '').trim());
              if (nextEmpty >= 0) activeBlankFocusIdx = nextEmpty;
              renderFrame();
            });
          });
        }
        return;
      }

      if (q.question_type === 'translation') {
        const dirLabel = qp.direction === 'zh_to_vi' ? '🇨🇳 → 🇻🇳 Dịch sang tiếng Việt' : '🇻🇳 → 🇨🇳 Dịch sang tiếng Trung';
        const val = shared.safeStr(curResp.text, '');
        bodyHost.innerHTML = `
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 8px;">
            <span class="import-badge-pill">${dirLabel}</span>
            ${qp.requires_manual_grading ? '<span class="import-badge-pill is-warn">👩‍🏫 Giáo viên sẽ chấm trực tiếp</span>' : '<span style="font-size: 12px; color: var(--text-muted);">Hỗ trợ gõ tiếng Trung & không bắt buộc dấu câu</span>'}
          </div>
          <textarea class="form-control ca-trans-textarea" rows="3" placeholder="Nhập câu dịch của bạn..." autocomplete="off" autocorrect="off" spellcheck="false" ${isLocked ? 'disabled' : ''} style="font-size: 16px; line-height: 1.5; font-family: 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', sans-serif;">${shared.escapeHtml(val)}</textarea>
        `;
        if (!isLocked) {
          const ta = bodyHost.querySelector('.ca-trans-textarea');
          if (ta) {
            ta.addEventListener('input', () => {
              answers[q.id] = { text: ta.value };
              scheduleDraftSave(false);
            });
          }
        }
        return;
      }

      if (q.question_type === 'word_order') {
        const pool = Array.isArray(qp.shuffled_tokens) ? qp.shuffled_tokens : [];
        const poolMap = new Map(pool.map(t => [t.id, t.text]));
        const pickedIds = Array.isArray(curResp.ordered_token_ids) ? curResp.ordered_token_ids : [];
        const pickedSet = new Set(pickedIds);

        bodyHost.innerHTML = `
          <div style="margin-bottom: 12px;">
            <div style="font-size: 12px; font-weight: 700; color: var(--text-muted); margin-bottom: 6px;">Câu bạn đang ghép (chạm mảnh để bỏ ra hoặc dùng ◀ ▶ đổi vị trí):</div>
            <div class="ca-word-tray">
              ${pickedIds.length === 0 ? '<span style="font-size: 13px; color: var(--text-light);">Chạm các mảnh từ ở bên dưới theo đúng thứ tự...</span>' : pickedIds.map((tid, pi) => `
                <div class="ca-tray-item">
                  ${(!isLocked && pi > 0) ? `<button type="button" class="ca-tray-step" data-pi="${pi}" data-dir="-1" title="Sang trái">◀</button>` : ''}
                  <button type="button" class="ca-tray-chip" data-pi="${pi}" ${isLocked ? 'disabled' : ''}>${shared.escapeHtml(poolMap.get(tid) || tid)}${isLocked ? '' : ' ×'}</button>
                  ${(!isLocked && pi < pickedIds.length - 1) ? `<button type="button" class="ca-tray-step" data-pi="${pi}" data-dir="1" title="Sang phải">▶</button>` : ''}
                </div>
              `).join('')}
            </div>
          </div>

          <div>
            <div style="font-size: 12px; font-weight: 700; color: var(--text-muted); margin-bottom: 6px;">Kho mảnh từ:</div>
            <div class="ca-chip-pool">
              ${pool.map(tok => {
                const isUsed = pickedSet.has(tok.id);
                return `
                  <button type="button" class="ca-word-chip ${isUsed ? 'is-used' : ''}" data-tid="${shared.escapeHtml(tok.id)}" ${isLocked || isUsed ? 'disabled' : ''}>
                    ${shared.escapeHtml(tok.text)}
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        `;

        if (!isLocked) {
          bodyHost.querySelectorAll('.ca-word-chip:not(.is-used)').forEach(btn => btn.addEventListener('click', () => {
            const nextIds = [...pickedIds, btn.dataset.tid];
            answers[q.id] = { ordered_token_ids: nextIds };
            scheduleDraftSave(false);
            renderFrame();
          }));
          bodyHost.querySelectorAll('.ca-tray-chip').forEach(btn => btn.addEventListener('click', () => {
            const pi = parseInt(btn.dataset.pi, 10);
            const nextIds = [...pickedIds];
            nextIds.splice(pi, 1);
            answers[q.id] = { ordered_token_ids: nextIds };
            scheduleDraftSave(false);
            renderFrame();
          }));
          bodyHost.querySelectorAll('.ca-tray-step').forEach(btn => btn.addEventListener('click', () => {
            const pi = parseInt(btn.dataset.pi, 10);
            const delta = parseInt(btn.dataset.dir, 10);
            const target = pi + delta;
            if (target < 0 || target >= pickedIds.length) return;
            const nextIds = [...pickedIds];
            [nextIds[pi], nextIds[target]] = [nextIds[target], nextIds[pi]];
            answers[q.id] = { ordered_token_ids: nextIds };
            scheduleDraftSave(false);
            renderFrame();
          }));
        }
        return;
      }

      if (q.question_type === 'matching') {
        const leftItems = Array.isArray(qp.left_items) ? qp.left_items : [];
        const rightItems = Array.isArray(qp.right_items) ? qp.right_items : [];
        const matchedPairs = Array.isArray(curResp.matched_pairs) ? curResp.matched_pairs : [];

        const pairColors = ['#1d4ed8', '#047857', '#b45309', '#be185d', '#6d28d9', '#0e7490', '#b91c1c', '#4d7c0f', '#c2410c', '#0f766e', '#7e22ce', '#334155'];
        const leftToColorIdx = new Map();
        const rightToColorIdx = new Map();
        const leftToPairNum = new Map();
        const rightToPairNum = new Map();
        matchedPairs.forEach((p, idx) => {
          leftToColorIdx.set(p.left_id, idx);
          rightToColorIdx.set(p.right_id, idx);
          leftToPairNum.set(p.left_id, idx + 1);
          rightToPairNum.set(p.right_id, idx + 1);
        });

        bodyHost.innerHTML = `
          <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 8px;">
            Chạm 1 thẻ ở <strong>Cột trái</strong> rồi chạm thẻ tương ứng ở <strong>Cột phải</strong> để nối (chạm thẻ đã nối để gỡ cặp).
          </div>
          <div class="ca-matching-grid">
            <div class="ca-matching-col">
              ${leftItems.map(item => {
                const pIdx = leftToColorIdx.get(item.id);
                const pNum = leftToPairNum.get(item.id);
                const isActive = activeMatchLeftId === item.id;
                const borderStyle = pIdx !== undefined ? `border-color: ${pairColors[pIdx % pairColors.length]};` : '';
                return `
                  <button type="button" class="ca-match-card ${isActive ? 'is-active' : ''} ${pNum ? 'is-paired' : ''}" style="${borderStyle}" data-side="left" data-id="${shared.escapeHtml(item.id)}" ${isLocked ? 'disabled' : ''}>
                    <span class="ca-match-text">${shared.escapeHtml(item.text)}</span>
                    ${pNum ? `<span class="ca-match-badge" style="background: ${pairColors[pIdx % pairColors.length]};">#${pNum}</span>` : ''}
                  </button>
                `;
              }).join('')}
            </div>
            <div class="ca-matching-col">
              ${rightItems.map(item => {
                const pIdx = rightToColorIdx.get(item.id);
                const pNum = rightToPairNum.get(item.id);
                const borderStyle = pIdx !== undefined ? `border-color: ${pairColors[pIdx % pairColors.length]};` : '';
                return `
                  <button type="button" class="ca-match-card ${pNum ? 'is-paired' : ''}" style="${borderStyle}" data-side="right" data-id="${shared.escapeHtml(item.id)}" ${isLocked ? 'disabled' : ''}>
                    <span class="ca-match-text">${shared.escapeHtml(item.text)}</span>
                    ${pNum ? `<span class="ca-match-badge" style="background: ${pairColors[pIdx % pairColors.length]};">#${pNum}</span>` : ''}
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        `;

        if (!isLocked) {
          bodyHost.querySelectorAll('.ca-match-card').forEach(card => card.addEventListener('click', () => {
            const side = card.dataset.side;
            const itemId = card.dataset.id;

            if (side === 'left') {
              if (leftToPairNum.has(itemId)) {
                answers[q.id] = { matched_pairs: matchedPairs.filter(p => p.left_id !== itemId) };
                activeMatchLeftId = null;
                scheduleDraftSave(false);
              } else {
                activeMatchLeftId = (activeMatchLeftId === itemId) ? null : itemId;
              }
              renderFrame();
              return;
            }

            // Click Right
            if (activeMatchLeftId) {
              const filtered = matchedPairs.filter(p => p.left_id !== activeMatchLeftId && p.right_id !== itemId);
              filtered.push({ left_id: activeMatchLeftId, right_id: itemId });
              answers[q.id] = { matched_pairs: filtered };
              activeMatchLeftId = null;
              scheduleDraftSave(false);
              renderFrame();
            } else if (rightToPairNum.has(itemId)) {
              answers[q.id] = { matched_pairs: matchedPairs.filter(p => p.right_id !== itemId) };
              scheduleDraftSave(false);
              renderFrame();
            }
          }));
        }
        return;
      }

      if (q.question_type === 'dictation') {
        const typingMode = qp.typing_mode || 'hanzi';
        const ignoreTones = Boolean(qp.ignore_pinyin_tones);
        const val = shared.safeStr(curResp.text, '');
        const modeHint = typingMode === 'pinyin'
          ? (ignoreTones ? '🔤 Gõ phiên âm Pinyin (không bắt buộc dấu thanh)' : '🔤 Gõ phiên âm Pinyin (có dấu thanh hoặc ü / v / u:)')
          : (typingMode === 'both'
            ? '🀄 Hoặc gõ Chữ Hán hoặc Pinyin (hệ thống chấm theo bên đúng hơn)'
            : '🀄 Gõ lại bằng Chữ Hán (hỗ trợ bàn phím Pinyin IME)');
        const placeholderTxt = typingMode === 'pinyin'
          ? 'Nghe và gõ phiên âm Pinyin vào đây...'
          : (typingMode === 'both' ? 'Nghe và gõ Chữ Hán hoặc Pinyin...' : 'Nghe và gõ lại câu tiếng Trung...');

        // 1) LUÔN dựng khung trình phát + ô gõ đáp án trước, độc lập hoàn toàn với lỗi audio
        bodyHost.innerHTML = `
          <div id="ca-dict-player-host" class="ca-dict-player-card"></div>
          <div class="ca-dict-input-card">
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px;">
              <span class="import-badge-pill">${shared.escapeHtml(modeHint)}</span>
              <span style="font-size: 11.5px; color: var(--text-muted);">Không bắt buộc dấu câu hay khoảng trắng</span>
            </div>
            <textarea
              class="form-control ca-dict-textarea"
              id="ca-dict-answer-input"
              rows="3"
              lang="zh-Hans"
              placeholder="${shared.escapeHtml(placeholderTxt)}"
              autocomplete="off"
              autocorrect="off"
              autocapitalize="off"
              spellcheck="false"
              ${isLocked ? 'disabled' : ''}
            >${shared.escapeHtml(val)}</textarea>
          </div>
        `;

        // Gắn sự kiện ô gõ ngay lập tức trước mọi xử lý âm thanh
        if (!isLocked) {
          const ta = bodyHost.querySelector('#ca-dict-answer-input');
          if (ta) {
            ta.addEventListener('input', () => {
              answers[q.id] = { text: ta.value };
              scheduleDraftSave(false);
            });
          }
        }

        // 2) Bọc toàn bộ logic trình phát âm thanh trong try/catch
        const playerHost = bodyHost.querySelector('#ca-dict-player-host');
        if (!playerHost) return;

        let prepareAndRenderPlayer = null;

        const renderAudioErrorBox = (customMsg) => {
          const msg = customMsg || 'Không tải được âm thanh. Bấm Thử lại, nếu vẫn lỗi hãy báo giáo viên.';
          playerHost.innerHTML = `
            <div class="ca-dict-error-box">
              <span>❌ ${shared.escapeHtml(msg)}</span>
              <button type="button" class="btn btn-outline btn-sm" id="btn-ca-dict-retry-audio">🔄 Thử lại</button>
            </div>
          `;
          const retryBtn = playerHost.querySelector('#btn-ca-dict-retry-audio');
          if (retryBtn) {
            retryBtn.addEventListener('click', () => {
              const st = dictationStates.get(q.id);
              const resumeAt = st ? Math.max(0, Number(st.currentTime || 0)) : 0;
              if (st) {
                st.errorMsg = '';
                st.inlineNotice = '';
                st.autoRetryCount = 0;
                st.signedUrl = '';
                st.signedUrlCreatedAt = 0;
                st.signedUrlExpiresAt = 0;
                st.pendingSeekTime = resumeAt;
              }
              if (typeof prepareAndRenderPlayer === 'function') {
                void prepareAndRenderPlayer({ forceRefresh: true, resumeTime: resumeAt });
              } else {
                renderFrame();
              }
            });
          }
        };

        try {
          const audioHelper = shared && shared.DictationAudioHelper ? shared.DictationAudioHelper : null;
          const rawSpeeds = Array.isArray(qp.playback_speeds)
            ? qp.playback_speeds.map(Number).filter(s => shared.DICTATION_SPEEDS.includes(s))
            : [];
          const speeds = rawSpeeds.length > 0 ? rawSpeeds : [0.75, 1];
          const rawMax = (qp.max_plays === '' || qp.max_plays === null || qp.max_plays === undefined) ? 3 : parseInt(qp.max_plays, 10);
          const maxPlays = (Number.isInteger(rawMax) && rawMax >= 0) ? rawMax : 3;

          let dState = dictationStates.get(q.id);
          if (!dState) {
            const initCount = (mode === 'live' && initialDictationPlayCounts && Number.isFinite(Number(initialDictationPlayCounts[q.id])))
              ? Math.max(0, parseInt(initialDictationPlayCounts[q.id], 10))
              : 0;
            dState = {
              playsUsed: initCount,
              maxPlays,
              selectedSpeed: speeds.includes(1) ? 1 : speeds[0],
              inFlightPlay: false,
              isPausedMidPlay: false,
              isPlaying: false,
              audio: null,
              currentTime: 0,
              duration: Number.isFinite(Number(qp.audio_duration_sec)) ? Number(qp.audio_duration_sec) : 0,
              signedUrl: '',
              signedUrlCreatedAt: 0,
              signedUrlExpiresAt: 0,
              signedUrlTtlSec: mode === 'preview' ? 600 : 180,
              blobUrl: '',
              forceStreamFallback: false,
              isScrubbing: false,
              scrubPreviewTime: 0,
              pendingSeekTime: null,
              loadingUrl: false,
              registeringPlay: false,
              autoRetryCount: 0,
              isRecovering: false,
              stallTimer: null,
              retryTimer: null,
              fetchAbortController: null,
              onlineHandler: null,
              errorMsg: '',
              inlineNotice: ''
            };
            dictationStates.set(q.id, dState);
          } else {
            dState.maxPlays = maxPlays;
            if (!speeds.includes(dState.selectedSpeed)) {
              dState.selectedSpeed = speeds.includes(1) ? 1 : speeds[0];
            }
          }

          const getEffectiveDuration = () => {
            if (dState.audio && Number.isFinite(dState.audio.duration) && dState.audio.duration > 0) {
              return dState.audio.duration;
            }
            if (Number.isFinite(dState.duration) && dState.duration > 0) {
              return dState.duration;
            }
            const fallback = Number(qp.audio_duration_sec);
            return (Number.isFinite(fallback) && fallback > 0) ? fallback : 0;
          };

          const clearTimersForState = () => {
            if (dState.stallTimer) {
              clearTimeout(dState.stallTimer);
              dState.stallTimer = null;
            }
            if (dState.retryTimer) {
              clearTimeout(dState.retryTimer);
              dState.retryTimer = null;
            }
            if (dState.onlineHandler) {
              try { window.removeEventListener('online', dState.onlineHandler); } catch (_) {}
              dState.onlineHandler = null;
            }
          };

          const needsProactiveStreamRefresh = () => {
            if (dState.blobUrl) return false;
            if (!dState.signedUrl) return true;
            if (audioHelper && typeof audioHelper.shouldProactivelyRefresh === 'function') {
              return audioHelper.shouldProactivelyRefresh(dState.signedUrlCreatedAt, dState.signedUrlTtlSec);
            }
            return dState.signedUrlExpiresAt <= Date.now() + 30000;
          };

          const fetchSignedAudioMeta = async (forceRefresh = false) => {
            const audioPath = shared.safeStr(qp.audio_path, '');
            if (!audioPath) {
              const missingErr = new Error('Không tìm thấy đường dẫn file âm thanh.');
              missingErr.httpStatus = 404;
              throw missingErr;
            }
            if (!forceRefresh && dState.signedUrl && !needsProactiveStreamRefresh()) {
              return {
                url: dState.signedUrl,
                createdAt: dState.signedUrlCreatedAt,
                expiresAt: dState.signedUrlExpiresAt,
                ttlSec: dState.signedUrlTtlSec
              };
            }
            let meta = null;
            if (mode === 'preview' && window.Admin) {
              if (typeof window.Admin.getDictationAudioPlayUrlMeta === 'function') {
                meta = await window.Admin.getDictationAudioPlayUrlMeta(audioPath, { forceRefresh });
              } else if (typeof window.Admin.getDictationAudioPlayUrl === 'function') {
                const url = await window.Admin.getDictationAudioPlayUrl(audioPath, { forceRefresh });
                const nowMs = Date.now();
                meta = url ? { url, createdAt: nowMs, expiresAt: nowMs + 600000, ttlSec: 600 } : null;
              }
            } else if (window.Student) {
              if (typeof window.Student.getDictationAudioSignedUrlMeta === 'function') {
                meta = await window.Student.getDictationAudioSignedUrlMeta(audioPath, { forceRefresh });
              } else if (typeof window.Student.getDictationAudioSignedUrl === 'function') {
                const url = await window.Student.getDictationAudioSignedUrl(audioPath, { forceRefresh });
                const nowMs = Date.now();
                meta = url ? { url, createdAt: nowMs, expiresAt: nowMs + 180000, ttlSec: 180 } : null;
              }
            }
            if (!meta || !meta.url) {
              throw new Error('Không tạo được liên kết phát âm thanh.');
            }
            dState.signedUrl = meta.url;
            dState.signedUrlCreatedAt = meta.createdAt || Date.now();
            dState.signedUrlTtlSec = meta.ttlSec || (mode === 'preview' ? 600 : 180);
            dState.signedUrlExpiresAt = meta.expiresAt || (dState.signedUrlCreatedAt + dState.signedUrlTtlSec * 1000);
            return meta;
          };

          const updateProgressDom = (overrideTime = null) => {
            if (!bodyHost.contains(playerHost)) return;
            const rangeEl = playerHost.querySelector('#ca-dict-progress-range');
            const timeLbl = playerHost.querySelector('.ca-dict-time-label');
            const dur = getEffectiveDuration();
            const rawCur = (overrideTime !== null)
              ? overrideTime
              : (dState.isScrubbing ? dState.scrubPreviewTime : (dState.currentTime || 0));
            const cur = Math.max(0, dur > 0 ? Math.min(dur, rawCur) : rawCur);
            const pct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;
            if (rangeEl) {
              if (dur > 0) rangeEl.max = dur.toFixed(2);
              if (overrideTime === null && !dState.isScrubbing) {
                rangeEl.value = cur.toFixed(2);
              }
              rangeEl.style.setProperty('--range-pct', `${pct.toFixed(1)}%`);
            }
            if (timeLbl) {
              timeLbl.textContent = `${shared.formatDurationSec(cur)} / ${shared.formatDurationSec(dur)}`;
            }
          };

          const scheduleAudioRecovery = ({
            err = null,
            mediaErrorCode = 0,
            isBlob = false,
            wasPlaying = false,
            resumeTime = 0
          } = {}) => {
            if (!bodyHost.contains(playerHost) || dState.isRecovering) return;
            clearTimersForState();

            const classified = audioHelper
              ? audioHelper.classifyAudioError({
                err,
                mediaErrorCode,
                isBlob,
                isOffline: typeof navigator !== 'undefined' && navigator.onLine === false
              })
              : {
                kind: 'generic',
                retryable: true,
                message: 'Không tải được âm thanh. Bấm Thử lại, nếu vẫn lỗi hãy báo giáo viên.',
                finalMessage: 'Không tải được âm thanh. Bấm Thử lại, nếu vẫn lỗi hãy báo giáo viên.'
              };

            console.error('[DictationAudio] Lỗi phát âm thanh:', {
              questionId: q.id,
              kind: classified.kind,
              httpStatus: classified.httpStatus || 0,
              mediaErrorCode,
              isBlob,
              online: typeof navigator !== 'undefined' ? navigator.onLine : true,
              resumeTime,
              autoRetryCount: dState.autoRetryCount,
              message: err && err.message ? err.message : ''
            });

            // Bảo toàn toàn bộ trạng thái lượt nghe & vị trí hiện tại (KHÔNG reset inFlightPlay hay currentTime)
            const safeResumeTime = Math.max(0, Number(resumeTime || dState.currentTime || 0));
            dState.currentTime = safeResumeTime;
            dState.pendingSeekTime = safeResumeTime;
            dState.isPlaying = false;
            if (dState.inFlightPlay) dState.isPausedMidPlay = true;

            if (!isBlob) {
              dState.signedUrl = '';
              dState.signedUrlCreatedAt = 0;
              dState.signedUrlExpiresAt = 0;
            }

            // Nếu đang mất mạng: báo "Mất kết nối mạng, đang thử lại..." và tự khôi phục ngay khi có mạng lại
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
              dState.inlineNotice = 'Mất kết nối mạng, đang thử lại...';
              dState.errorMsg = '';
              renderPlayerDom();
              const onBackOnline = () => {
                dState.onlineHandler = null;
                if (!bodyHost.contains(playerHost)) return;
                dState.autoRetryCount = 0;
                void prepareAndRenderPlayer({
                  forceRefresh: true,
                  resumeTime: safeResumeTime,
                  resumePlaying: wasPlaying
                });
              };
              dState.onlineHandler = onBackOnline;
              window.addEventListener('online', onBackOnline, { once: true });
              return;
            }

            // Thử tự động làm mới tối đa 2 lần với backoff ngắn trước khi hiện hộp lỗi đỏ
            if (classified.retryable && dState.autoRetryCount < 2) {
              dState.autoRetryCount += 1;
              dState.isRecovering = true;
              const backoffMs = dState.autoRetryCount === 1 ? 600 : 1500;
              dState.inlineNotice = classified.kind === 'network'
                ? 'Mất kết nối mạng, đang thử lại...'
                : `Đang tự làm mới âm thanh (lần ${dState.autoRetryCount}/2)...`;
              dState.errorMsg = '';
              renderPlayerDom();

              dState.retryTimer = setTimeout(() => {
                dState.retryTimer = null;
                dState.isRecovering = false;
                if (!bodyHost.contains(playerHost)) return;
                void prepareAndRenderPlayer({
                  forceRefresh: true,
                  resumeTime: safeResumeTime,
                  resumePlaying: wasPlaying
                });
              }, backoffMs);
              return;
            }

            // Đã hết số lần tự thử hoặc lỗi không thể tự phục hồi (phiên hết hạn / không có quyền / định dạng không hỗ trợ)
            dState.inlineNotice = '';
            dState.errorMsg = classified.finalMessage || 'Không tải được âm thanh. Bấm Thử lại, nếu vẫn lỗi hãy báo giáo viên.';
            renderPlayerDom();
          };

          const attachAudioElement = (url, { isBlob = false } = {}) => {
            if (dState.audio && !dState.audio._disposed && dState.audio.datasetUrl === url) return dState.audio;
            if (dState.audio) {
              try {
                dState.audio._disposed = true;
                dState.audio.pause();
                dState.audio.removeAttribute('src');
                dState.audio.load();
              } catch (_) {}
            }
            const audio = new Audio();
            audio.preload = 'auto';
            audio.setAttribute('playsinline', '');
            audio.datasetUrl = url;
            audio.datasetIsBlob = isBlob ? '1' : '0';
            audio._disposed = false;
            audio.src = url;
            audio.playbackRate = dState.selectedSpeed;

            const clearStallWatch = () => {
              if (dState.stallTimer) {
                clearTimeout(dState.stallTimer);
                dState.stallTimer = null;
              }
            };

            const armStallWatch = () => {
              if (isBlob || audio._disposed) return;
              clearStallWatch();
              dState.stallTimer = setTimeout(() => {
                dState.stallTimer = null;
                if (audio._disposed || dState.audio !== audio || audio.paused || audio.ended) return;
                scheduleAudioRecovery({
                  err: new Error('Audio stalled timeout'),
                  mediaErrorCode: 2,
                  isBlob: false,
                  wasPlaying: true,
                  resumeTime: Number(audio.currentTime || dState.currentTime || 0)
                });
              }, 8000);
            };

            const syncMetaDuration = () => {
              if (audio._disposed || dState.audio !== audio) return;
              if (Number.isFinite(audio.duration) && audio.duration > 0) {
                dState.duration = audio.duration;
              }
              if (dState.pendingSeekTime !== null && audio.readyState >= 1) {
                const target = dState.pendingSeekTime;
                dState.pendingSeekTime = null;
                try {
                  const effDur = getEffectiveDuration();
                  const clamped = Math.max(0, effDur > 0 ? Math.min(effDur, target) : target);
                  audio.currentTime = clamped;
                  dState.currentTime = clamped;
                } catch (_) {}
              }
              updateProgressDom();
            };

            audio.addEventListener('loadedmetadata', syncMetaDuration);
            audio.addEventListener('durationchange', syncMetaDuration);
            audio.addEventListener('canplay', clearStallWatch);
            audio.addEventListener('playing', () => {
              if (audio._disposed || dState.audio !== audio) return;
              clearStallWatch();
              dState.autoRetryCount = 0;
              dState.inlineNotice = '';
              dState.isPlaying = true;
              audio.playbackRate = dState.selectedSpeed;
              renderPlayerDom();
            });
            audio.addEventListener('waiting', armStallWatch);
            audio.addEventListener('stalled', armStallWatch);
            audio.addEventListener('timeupdate', () => {
              if (audio._disposed || dState.audio !== audio || dState.isScrubbing) return;
              clearStallWatch();
              dState.currentTime = Number(audio.currentTime || 0);
              if (Number.isFinite(audio.duration) && audio.duration > 0) {
                dState.duration = audio.duration;
              }
              updateProgressDom();
            });
            audio.addEventListener('play', () => {
              if (audio._disposed || dState.audio !== audio) return;
              dState.isPlaying = true;
              dState.inlineNotice = '';
              audio.playbackRate = dState.selectedSpeed;
              renderPlayerDom();
            });
            audio.addEventListener('pause', () => {
              if (audio._disposed || dState.audio !== audio) return;
              clearStallWatch();
              if (!audio.ended) {
                dState.isPlaying = false;
                if (dState.inFlightPlay) dState.isPausedMidPlay = true;
                renderPlayerDom();
              }
            });
            audio.addEventListener('ended', () => {
              if (audio._disposed || dState.audio !== audio) return;
              clearStallWatch();
              dState.isPlaying = false;
              dState.inFlightPlay = false;
              dState.isPausedMidPlay = false;
              dState.currentTime = 0;
              renderPlayerDom();
            });
            audio.addEventListener('error', () => {
              if (audio._disposed || dState.audio !== audio) return;
              clearStallWatch();
              const mediaErr = audio.error;
              const code = mediaErr ? Number(mediaErr.code || 0) : 0;
              const wasPlaying = Boolean(dState.isPlaying);
              const lastPos = Number(audio.currentTime || dState.currentTime || 0);
              scheduleAudioRecovery({
                err: new Error((mediaErr && mediaErr.message) || `MediaError code ${code}`),
                mediaErrorCode: code,
                isBlob,
                wasPlaying,
                resumeTime: lastPos
              });
            });

            dState.audio = audio;
            return audio;
          };

          const seekToTime = async (targetSec) => {
            if (isLocked || dState.loadingUrl || dState.registeringPlay) return;
            const dur = getEffectiveDuration();
            const clamped = Math.max(0, dur > 0 ? Math.min(dur, targetSec) : targetSec);
            dState.currentTime = clamped;
            dState.scrubPreviewTime = clamped;
            updateProgressDom(clamped);

            const wasPlaying = Boolean(dState.audio && !dState.audio.paused && !dState.audio.ended);

            // Nếu đang ở chế độ streaming dự phòng và URL đã qua > 60% thời hạn -> chủ động làm mới trước khi tua
            if (!dState.blobUrl && needsProactiveStreamRefresh()) {
              await prepareAndRenderPlayer({
                forceRefresh: true,
                resumeTime: clamped,
                resumePlaying: wasPlaying
              });
              return;
            }

            const audio = dState.audio;
            if (!audio) {
              dState.pendingSeekTime = clamped;
              return;
            }
            audio.playbackRate = dState.selectedSpeed;

            if (audio.readyState === 0) {
              dState.pendingSeekTime = clamped;
              return;
            }

            try {
              audio.currentTime = clamped;
            } catch (seekErr) {
              console.warn('[DictationAudio] Tua trực tiếp thất bại, tự làm mới nguồn phát:', seekErr);
              await prepareAndRenderPlayer({
                forceRefresh: true,
                resumeTime: clamped,
                resumePlaying: wasPlaying
              });
            }
          };

          const seekByDelta = (deltaSec) => {
            const base = dState.isScrubbing
              ? dState.scrubPreviewTime
              : ((dState.audio && dState.audio.readyState >= 1) ? Number(dState.audio.currentTime || dState.currentTime || 0) : (dState.currentTime || 0));
            void seekToTime(base + deltaSec);
          };

          const togglePlayPause = async () => {
            if (isLocked || dState.loadingUrl || dState.registeringPlay) return;
            if (dState.inFlightPlay) {
              if (dState.audio && !dState.audio.ended && dState.isPlaying) {
                dState.audio.pause();
                return;
              }
              // Tiếp tục phát đoạn đang tạm dừng -> KHÔNG gọi register_dictation_play
              // Nếu đang streaming mà URL quá 60% hạn hoặc audio đã mất -> tự làm mới trước khi phát tiếp
              if (!dState.audio || (!dState.blobUrl && needsProactiveStreamRefresh())) {
                await prepareAndRenderPlayer({
                  forceRefresh: true,
                  resumeTime: dState.currentTime,
                  resumePlaying: true
                });
                return;
              }
              dState.audio.playbackRate = dState.selectedSpeed;
              try {
                await dState.audio.play();
              } catch (playErr) {
                if (playErr && playErr.name === 'NotAllowedError') {
                  dState.inlineNotice = 'Chạm lại nút Tiếp tục để phát âm thanh.';
                  renderPlayerDom();
                  return;
                }
                scheduleAudioRecovery({
                  err: playErr,
                  mediaErrorCode: dState.audio && dState.audio.error ? Number(dState.audio.error.code || 0) : 0,
                  isBlob: Boolean(dState.blobUrl),
                  wasPlaying: true,
                  resumeTime: dState.currentTime
                });
              }
              return;
            }
            void beginNewPlay({ startTime: dState.currentTime });
          };

          const renderPlayerDom = () => {
            if (!bodyHost.contains(playerHost)) return;
            if (dState.errorMsg) {
              renderAudioErrorBox(dState.errorMsg);
              return;
            }

            // Giữ focus bàn phím khi render lại bên trong trình phát
            const activeEl = document.activeElement;
            let restoreTarget = null;
            if (activeEl && playerHost.contains(activeEl)) {
              if (activeEl.id) restoreTarget = { id: activeEl.id };
              else if (activeEl.dataset && activeEl.dataset.speed) restoreTarget = { speed: activeEl.dataset.speed };
              else if (activeEl.classList && activeEl.classList.contains('ca-dict-player-card-inner')) restoreTarget = { card: true };
            }

            const maxP = dState.maxPlays;
            const remaining = maxP > 0 ? Math.max(0, maxP - dState.playsUsed) : null;
            const canStartNewPlay = !isLocked && (mode === 'mistake_review' || maxP === 0 || dState.playsUsed < maxP);
            const isUnlimited = mode === 'mistake_review' || maxP === 0;

            let badgeText = '🔊 Nghe không giới hạn';
            let badgeExhausted = false;
            if (!isUnlimited) {
              if (dState.inFlightPlay && remaining === 0) {
                badgeText = '🎧 Đang ở lượt nghe cuối (tạm dừng vẫn nghe tiếp được)';
              } else if (remaining === 0) {
                badgeText = `🔒 Còn 0 / ${maxP} lần nghe`;
                badgeExhausted = true;
              } else {
                badgeText = `🎧 Còn ${remaining} / ${maxP} lần nghe`;
              }
            }

            const busyAudio = dState.loadingUrl || dState.registeringPlay;
            const playBtnDisabled = isLocked || busyAudio || (!dState.inFlightPlay && !canStartNewPlay);
            const seekBtnsDisabled = isLocked || busyAudio;
            const replayBtnDisabled = isLocked || busyAudio || !canStartNewPlay;

            let playLabel = '▶️ Phát';
            if (dState.loadingUrl) playLabel = '⏳ Đang tải âm thanh...';
            else if (dState.registeringPlay) playLabel = '⏳ Đang mở lượt...';
            else if (dState.isPlaying) playLabel = '⏸️ Tạm dừng';
            else if (dState.inFlightPlay && dState.isPausedMidPlay) playLabel = '▶️ Tiếp tục';
            else if (!canStartNewPlay) playLabel = '🔒 Hết lượt nghe';

            const dur = getEffectiveDuration();
            const displayCur = dState.isScrubbing ? dState.scrubPreviewTime : (dState.currentTime || 0);
            const cur = Math.max(0, dur > 0 ? Math.min(dur, displayCur) : displayCur);
            const pct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;

            playerHost.innerHTML = `
              <div class="ca-dict-player-card-inner" tabindex="0" aria-label="Trình phát âm thanh nghe viết, dùng phím cách để phát hoặc tạm dừng, phím mũi tên trái phải để tua 5 giây" style="outline: none;">
                <div class="ca-dict-player-top">
                  <span style="font-size: 13px; font-weight: 700; color: var(--text-main);">🎧 Trình phát âm thanh</span>
                  <span class="ca-dict-plays-badge ${badgeExhausted ? 'is-exhausted' : ''}">${shared.escapeHtml(badgeText)}</span>
                </div>

                <div class="ca-dict-controls-row">
                  <button type="button" class="btn btn-secondary ca-dict-seek-btn" id="btn-ca-dict-back5" aria-label="Tua lùi 5 giây" ${seekBtnsDisabled ? 'disabled' : ''}>
                    ⏪ -5 giây
                  </button>
                  <button type="button" class="btn btn-primary ca-dict-play-btn" id="btn-ca-dict-play" ${playBtnDisabled ? 'disabled' : ''}>
                    ${shared.escapeHtml(playLabel)}
                  </button>
                  <button type="button" class="btn btn-secondary ca-dict-seek-btn" id="btn-ca-dict-fwd5" aria-label="Tua tới 5 giây" ${seekBtnsDisabled ? 'disabled' : ''}>
                    +5 giây ⏩
                  </button>
                  <button type="button" class="btn btn-outline ca-dict-replay-btn" id="btn-ca-dict-replay" ${replayBtnDisabled ? 'disabled' : ''} title="Bắt đầu lượt nghe mới từ đầu">
                    🔁 Nghe lại từ đầu
                  </button>
                </div>

                <div class="ca-dict-progress-wrap">
                  <input
                    type="range"
                    class="ca-dict-progress-range"
                    id="ca-dict-progress-range"
                    aria-label="Thanh tiến trình âm thanh"
                    min="0"
                    max="${dur > 0 ? dur.toFixed(2) : 100}"
                    step="0.1"
                    value="${cur.toFixed(2)}"
                    style="--range-pct: ${pct.toFixed(1)}%;"
                    ${seekBtnsDisabled ? 'disabled' : ''}
                  >
                  <span class="ca-dict-time-label">${shared.escapeHtml(shared.formatDurationSec(cur))} / ${shared.escapeHtml(shared.formatDurationSec(dur))}</span>
                </div>
                <div class="ca-dict-seek-hint">Kéo thanh tiến trình hoặc bấm -5 giây / +5 giây để nghe lại đoạn bất kỳ.</div>

                <div class="ca-dict-speed-row">
                  <div class="ca-dict-speed-group">
                    <span style="font-size: 12px; font-weight: 700; color: var(--text-muted);">Tốc độ:</span>
                    ${speeds.map(sp => `
                      <button type="button" class="ca-dict-speed-btn ${Number(dState.selectedSpeed) === sp ? 'is-active' : ''}" data-speed="${sp}" ${isLocked ? 'disabled' : ''}>
                        ${sp}x
                      </button>
                    `).join('')}
                  </div>
                  ${dState.inlineNotice ? `<span style="font-size: 12px; color: var(--warning); font-weight: 600;">${shared.escapeHtml(dState.inlineNotice)}</span>` : ''}
                </div>
              </div>
            `;

            const playBtn = playerHost.querySelector('#btn-ca-dict-play');
            if (playBtn) playBtn.addEventListener('click', () => { void togglePlayPause(); });

            const back5Btn = playerHost.querySelector('#btn-ca-dict-back5');
            if (back5Btn) back5Btn.addEventListener('click', () => seekByDelta(-5));

            const fwd5Btn = playerHost.querySelector('#btn-ca-dict-fwd5');
            if (fwd5Btn) fwd5Btn.addEventListener('click', () => seekByDelta(5));

            const replayBtn = playerHost.querySelector('#btn-ca-dict-replay');
            if (replayBtn) {
              replayBtn.addEventListener('click', () => {
                if (dState.audio) {
                  try { dState.audio.pause(); } catch (_) {}
                }
                dState.inFlightPlay = false;
                dState.isPausedMidPlay = false;
                dState.isPlaying = false;
                dState.currentTime = 0;
                dState.pendingSeekTime = 0;
                void beginNewPlay({ startTime: 0 });
              });
            }

            const rangeEl = playerHost.querySelector('#ca-dict-progress-range');
            if (rangeEl) {
              rangeEl.addEventListener('pointerdown', () => {
                dState.isScrubbing = true;
                dState.scrubPreviewTime = Number(rangeEl.value) || 0;
              });
              rangeEl.addEventListener('touchstart', () => {
                dState.isScrubbing = true;
                dState.scrubPreviewTime = Number(rangeEl.value) || 0;
              }, { passive: true });
              rangeEl.addEventListener('input', () => {
                dState.isScrubbing = true;
                const val = Number(rangeEl.value) || 0;
                dState.scrubPreviewTime = val;
                updateProgressDom(val);
              });
              rangeEl.addEventListener('change', () => {
                const target = Number(rangeEl.value) || 0;
                dState.isScrubbing = false;
                void seekToTime(target);
              });
              const cancelScrub = () => {
                if (dState.isScrubbing) {
                  dState.isScrubbing = false;
                  updateProgressDom();
                }
              };
              rangeEl.addEventListener('pointercancel', cancelScrub);
              rangeEl.addEventListener('touchcancel', cancelScrub);
            }

            playerHost.querySelectorAll('.ca-dict-speed-btn').forEach(btn => {
              btn.addEventListener('click', () => {
                const sp = Number(btn.dataset.speed);
                if (!speeds.includes(sp)) return;
                dState.selectedSpeed = sp;
                if (dState.audio) {
                  dState.audio.playbackRate = sp;
                }
                renderPlayerDom();
              });
            });

            // Khôi phục tiêu điểm bàn phím nếu trước đó user đang điều khiển bằng phím
            if (restoreTarget) {
              let toFocus = null;
              if (restoreTarget.id) toFocus = playerHost.querySelector(`#${restoreTarget.id}`);
              else if (restoreTarget.speed) toFocus = playerHost.querySelector(`.ca-dict-speed-btn[data-speed="${restoreTarget.speed}"]`);
              else if (restoreTarget.card) toFocus = playerHost.querySelector('.ca-dict-player-card-inner');
              if (toFocus && !toFocus.disabled) {
                try { toFocus.focus({ preventScroll: true }); } catch (_) {}
              } else {
                const cardInner = playerHost.querySelector('.ca-dict-player-card-inner');
                if (cardInner) {
                  try { cardInner.focus({ preventScroll: true }); } catch (_) {}
                }
              }
            }
          };

          // Phím tắt chỉ hoạt động khi tiêu điểm đang nằm trong #ca-dict-player-host; KHÔNG bao giờ đụng ô gõ đáp án
          if (!playerHost.dataset.kbdBound) {
            playerHost.dataset.kbdBound = '1';
            playerHost.addEventListener('keydown', (e) => {
              const target = e.target;
              const tag = (target && target.tagName) ? target.tagName.toUpperCase() : '';
              if (tag === 'TEXTAREA' || tag === 'SELECT' || (target && target.isContentEditable)) return;
              if (tag === 'INPUT' && target.type !== 'range') return;

              if (e.key === 'ArrowLeft') {
                e.preventDefault();
                seekByDelta(-5);
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                seekByDelta(5);
              } else if (e.key === ' ' || e.code === 'Space') {
                if (tag === 'BUTTON') return; // nút bấm tự kích hoạt click
                e.preventDefault();
                void togglePlayPause();
              }
            });
          }

          const beginNewPlay = async ({ startTime = 0 } = {}) => {
            if (dState.registeringPlay || dState.loadingUrl || isLocked) return;
            const maxP = dState.maxPlays;
            if (mode !== 'mistake_review' && maxP > 0 && dState.playsUsed >= maxP) {
              dState.inFlightPlay = false;
              renderPlayerDom();
              return;
            }

            dState.inlineNotice = '';
            dState.errorMsg = '';
            const targetStart = Math.max(0, Number(startTime) || 0);

            // 1. Đảm bảo nguồn âm thanh sẵn sàng (ưu tiên Blob; nếu streaming đã >60% hạn thì tự làm mới trước)
            if (!dState.audio || (!dState.blobUrl && needsProactiveStreamRefresh())) {
              const ok = await prepareAndRenderPlayer({ forceRefresh: true, resumeTime: targetStart });
              if (!ok) return;
            }

            // 2. Đếm lượt nghe phía server cho live attempt (tách riêng lỗi mạng RPC khỏi lỗi tải âm thanh)
            if (mode === 'live' && attemptId) {
              try {
                dState.registeringPlay = true;
                renderPlayerDom();
                const reg = await window.Student.registerDictationPlay(attemptId, q.id);
                dState.registeringPlay = false;
                if (reg && typeof reg.plays_used === 'number') {
                  dState.playsUsed = reg.plays_used;
                }
                if (reg && reg.allowed === false) {
                  dState.inFlightPlay = false;
                  dState.isPausedMidPlay = false;
                  dState.inlineNotice = 'Bạn đã dùng hết số lần nghe cho câu này.';
                  renderPlayerDom();
                  return;
                }
              } catch (rpcErr) {
                console.error('[DictationAudio] Lỗi RPC register_dictation_play:', rpcErr);
                dState.registeringPlay = false;
                const isNet = audioHelper && audioHelper.isNetworkLikeError(rpcErr);
                if (isNet && dState.maxPlays === 0) {
                  // Bài nghe không giới hạn lượt -> lỗi mạng tạm thời trên RPC không chặn việc nghe file đã tải sẵn
                  dState.inlineNotice = 'Mất kết nối mạng, vẫn phát tiếp từ bản đã tải.';
                } else {
                  // Không hiện hộp lỗi âm thanh và không xóa bài gõ
                  dState.inlineNotice = isNet
                    ? 'Mất kết nối mạng, chưa ghi nhận được lượt nghe. Bấm Phát để thử lại.'
                    : ((shared && typeof shared.formatRpcError === 'function')
                      ? shared.formatRpcError(rpcErr, 'Chưa mở được lượt nghe, vui lòng bấm Phát để thử lại.')
                      : 'Chưa mở được lượt nghe, vui lòng bấm Phát để thử lại.');
                  renderPlayerDom();
                  return;
                }
              }
            } else if (mode === 'preview') {
              dState.playsUsed += 1;
            }

            dState.inFlightPlay = true;
            dState.isPausedMidPlay = false;
            dState.currentTime = targetStart;
            if (dState.audio) {
              try { dState.audio.currentTime = targetStart; } catch (_) { dState.pendingSeekTime = targetStart; }
              dState.audio.playbackRate = dState.selectedSpeed;
              try {
                await dState.audio.play();
              } catch (playErr) {
                if (playErr && playErr.name === 'NotAllowedError') {
                  // iOS Safari chặn play sau await -> giữ nguyên lượt đã đếm để học viên chạm Tiếp tục phát đồng bộ
                  dState.isPlaying = false;
                  dState.isPausedMidPlay = true;
                  dState.inlineNotice = 'Chạm nút "▶️ Tiếp tục" để phát âm thanh (đã giữ lượt).';
                  renderPlayerDom();
                  return;
                }
                scheduleAudioRecovery({
                  err: playErr,
                  mediaErrorCode: dState.audio && dState.audio.error ? Number(dState.audio.error.code || 0) : 0,
                  isBlob: Boolean(dState.blobUrl),
                  wasPlaying: true,
                  resumeTime: targetStart
                });
              }
            }
          };

          prepareAndRenderPlayer = async ({ forceRefresh = false, resumeTime = null, resumePlaying = false } = {}) => {
            if (!shared.safeStr(qp.audio_path, '')) {
              dState.errorMsg = 'Không có quyền nghe file này, hãy báo giáo viên';
              renderPlayerDom();
              return false;
            }

            // Đã có Blob hợp lệ và không ép làm mới -> dùng ngay không chạm mạng
            if (!forceRefresh && dState.blobUrl) {
              if (resumeTime !== null) {
                dState.pendingSeekTime = Math.max(0, Number(resumeTime) || 0);
                dState.currentTime = dState.pendingSeekTime;
              }
              const audio = attachAudioElement(dState.blobUrl, { isBlob: true });
              audio.playbackRate = dState.selectedSpeed;
              renderPlayerDom();
              if (resumePlaying) {
                try { await audio.play(); } catch (e) {
                  if (e && e.name === 'NotAllowedError') {
                    dState.isPlaying = false;
                    dState.isPausedMidPlay = Boolean(dState.inFlightPlay);
                    dState.inlineNotice = 'Chạm nút "▶️ Tiếp tục" để phát tiếp từ vị trí hiện tại.';
                    renderPlayerDom();
                  }
                }
              }
              return true;
            }

            if (dState.fetchAbortController) {
              try { dState.fetchAbortController.abort(); } catch (_) {}
              dState.fetchAbortController = null;
            }
            const abortCtrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
            dState.fetchAbortController = abortCtrl;
            dState.loadingUrl = true;
            dState.errorMsg = '';
            renderPlayerDom();

            const targetPos = resumeTime !== null ? Math.max(0, Number(resumeTime) || 0) : Math.max(0, Number(dState.currentTime || 0));

            try {
              const meta = await fetchSignedAudioMeta(forceRefresh);
              if (abortCtrl && abortCtrl.signal.aborted) return false;

              let attachedAudio = null;

              // Chiến lược chính: Tải toàn bộ file âm thanh 1 lần thành Blob -> tua/tạm dừng/phát lại không bao giờ hết hạn URL
              if (!dState.forceStreamFallback && audioHelper && typeof audioHelper.loadAudioAsBlobUrl === 'function') {
                try {
                  const blobRes = await audioHelper.loadAudioAsBlobUrl(meta.url, {
                    mimeHint: shared.safeStr(qp.audio_mime, ''),
                    pathHint: shared.safeStr(qp.audio_path, ''),
                    timeoutMs: 25000,
                    signal: abortCtrl ? abortCtrl.signal : null
                  });
                  if (abortCtrl && abortCtrl.signal.aborted) {
                    try { URL.revokeObjectURL(blobRes.blobUrl); } catch (_) {}
                    return false;
                  }
                  if (dState.blobUrl) {
                    try { URL.revokeObjectURL(dState.blobUrl); } catch (_) {}
                  }
                  dState.blobUrl = blobRes.blobUrl;
                  dState.pendingSeekTime = targetPos;
                  attachedAudio = attachAudioElement(blobRes.blobUrl, { isBlob: true });
                } catch (blobErr) {
                  if (abortCtrl && abortCtrl.signal.aborted) return false;
                  const blobClass = audioHelper.classifyAudioError({ err: blobErr });
                  // Lỗi xác thực / quyền truy cập -> không thể fallback stream, xử lý lỗi luôn
                  if (blobClass.kind === 'auth' || blobClass.kind === 'permission') {
                    throw blobErr;
                  }
                  // Dự phòng: chuyển sang phát trực tiếp từ signed URL kèm tự làm mới chủ động & phản xạ
                  console.warn('[DictationAudio] Tải Blob dự phòng chuyển sang streaming có tự làm mới:', blobErr);
                  dState.pendingSeekTime = targetPos;
                  attachedAudio = attachAudioElement(meta.url, { isBlob: false });
                }
              } else {
                dState.pendingSeekTime = targetPos;
                attachedAudio = attachAudioElement(meta.url, { isBlob: false });
              }

              dState.loadingUrl = false;
              dState.fetchAbortController = null;
              dState.autoRetryCount = 0;
              dState.inlineNotice = '';
              if (attachedAudio) {
                attachedAudio.playbackRate = dState.selectedSpeed;
                if (attachedAudio.readyState >= 1) {
                  try {
                    const effDur = getEffectiveDuration();
                    const clamped = Math.max(0, effDur > 0 ? Math.min(effDur, targetPos) : targetPos);
                    attachedAudio.currentTime = clamped;
                    dState.currentTime = clamped;
                    dState.pendingSeekTime = null;
                  } catch (_) {}
                }
              }
              renderPlayerDom();

              if (resumePlaying && attachedAudio) {
                try {
                  await attachedAudio.play();
                } catch (playErr) {
                  if (playErr && playErr.name === 'NotAllowedError') {
                    dState.isPlaying = false;
                    dState.isPausedMidPlay = Boolean(dState.inFlightPlay);
                    dState.inlineNotice = 'Chạm nút "▶️ Tiếp tục" để phát tiếp từ vị trí hiện tại.';
                    renderPlayerDom();
                  }
                }
              }
              return true;
            } catch (err) {
              if (abortCtrl && abortCtrl.signal.aborted) return false;
              dState.loadingUrl = false;
              dState.fetchAbortController = null;
              scheduleAudioRecovery({
                err,
                mediaErrorCode: 0,
                isBlob: false,
                wasPlaying: resumePlaying,
                resumeTime: targetPos
              });
              return false;
            }
          };

          renderPlayerDom();
          if (!dState.blobUrl && (!dState.audio || needsProactiveStreamRefresh())) {
            void prepareAndRenderPlayer({ forceRefresh: false });
          } else if (!dState.audio) {
            attachAudioElement(dState.blobUrl || dState.signedUrl, { isBlob: Boolean(dState.blobUrl) });
            renderPlayerDom();
          }
        } catch (outerErr) {
          console.error('[DictationAudio] Lỗi khởi tạo trình phát Nghe viết:', outerErr);
          renderAudioErrorBox('Không tải được âm thanh. Bấm Thử lại, nếu vẫn lỗi hãy báo giáo viên.');
        }
        return;
      }
    }

    async function handleCheckCurrentQuestion(q, btn) {
      const resp = answers[q.id] || {};
      if (mode === 'mistake_review' || mode === 'preview') {
        const res = shared.gradeQuestionClientPreview(q, resp);
        serverChecked[q.id] = {
          ...res,
          answer_payload: q.answer_payload,
          explanation: q.explanation
        };
        renderFrame();
        return;
      }

      try {
        btn.disabled = true;
        btn.textContent = '⏳ Đang kiểm tra...';
        const res = await window.Student.checkCustomQuestionImmediate(attemptId, q.id, resp);
        serverChecked[q.id] = res;
        renderFrame();
      } catch (err) {
        console.error('Lỗi kiểm tra câu hỏi tức thì:', err);
        const al = rootContainer.querySelector('.ca-play-alert');
        if (al) {
          al.className = 'alert alert-danger show ca-play-alert';
          al.textContent = (shared && typeof shared.formatRpcError === 'function')
            ? shared.formatRpcError(err, 'Không kiểm tra được câu hỏi. Vui lòng thử lại!')
            : 'Không kiểm tra được câu hỏi. Vui lòng thử lại!';
        }
        btn.disabled = false;
        btn.textContent = '🔍 Kiểm tra câu này';
      }
    }

    async function handleSubmitAttempt(autoTimedOut = false) {
      if (isSubmitting) return;

      if (mode === 'mistake_review') {
        clearActiveTimer();
        if (onCompleted) onCompleted();
        return;
      }

      if (!autoTimedOut) {
        const unanswered = questions.filter(q => !isQuestionAnswered(q)).length;
        if (unanswered > 0 && !confirm(`Bạn vẫn còn ${unanswered} câu chưa trả lời. Bạn có chắc muốn nộp bài ngay bây giờ?`)) {
          return;
        }
      }

      if (mode === 'preview') {
        clearActiveTimer();
        registerAudioCleanup();
        let earnedTotal = 0;
        let maxTotal = 0;
        let needsManual = false;
        const items = questions.map((q, idx) => {
          const g = shared.gradeQuestionClientPreview(q, answers[q.id] || {});
          const pts = Number(q.points || 1);
          maxTotal += pts;
          if (g.needs_manual_grading) needsManual = true;
          else earnedTotal += Number(g.points_earned || 0);
          return {
            question_id: q.id,
            question_order: idx + 1,
            question_type: q.question_type,
            prompt_text: q.prompt_text,
            points: pts,
            question_payload: q.question_payload,
            response_payload: answers[q.id] || {},
            is_correct: g.is_correct,
            points_earned: g.points_earned,
            needs_manual_grading: g.needs_manual_grading,
            answer_payload: q.answer_payload,
            explanation: q.explanation
          };
        });
        const pct = maxTotal > 0 ? Math.round((earnedTotal / maxTotal) * 100) : 100;
        const passPct = Number(settings.pass_score_percent ?? 60);
        const resultObj = {
          attempt: {
            id: 'preview',
            attempt_number: 1,
            total_score: Math.round(earnedTotal * 100) / 100,
            max_score: Math.round(maxTotal * 100) / 100,
            score_percent: pct,
            is_passed: !needsManual && pct >= passPct,
            needs_manual_grading: needsManual
          },
          assignment_title: title,
          pass_score_percent: passPct,
          can_reveal_answers: true,
          can_retry: true,
          items
        };
        renderResultScreen(rootContainer, resultObj, {
          isPreview: true,
          onRetryPreview: () => renderPreviewInContainer(rootContainer, { title, settings, questions }),
          onExit: onExit
        });
        return;
      }

      isSubmitting = true;
      const submitBtn = rootContainer.querySelector('.ca-btn-submit-all');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = '⏳ Đang nộp & chấm bài...';
      }

      try {
        clearActiveTimer();
        let result = await window.Student.submitCustomAssignmentAttempt(attemptId, answers);

        // Tự động gọi AI chấm lại các câu dịch gần đúng / đồng nghĩa (nếu có câu dịch bị 0đ dù học viên có gõ)
        const pendingAiTrans = Array.isArray(result && result.items)
          ? result.items.filter(it => {
            if (!it || it.question_type !== 'translation') return false;
            if (it.needs_manual_grading) return false;
            if (it.is_correct === true || Number(it.points_earned || 0) > 0) return false;
            const resp = (it.response_payload && typeof it.response_payload === 'object') ? it.response_payload : {};
            return typeof resp.text === 'string' && resp.text.trim().length > 0;
          })
          : [];

        if (
          pendingAiTrans.length > 0
          && result && result.attempt && result.attempt.id
          && window.Student && typeof window.Student.autoGradeStudentTranslations === 'function'
        ) {
          if (submitBtn) {
            submitBtn.textContent = `🤖 AI đang chấm ${pendingAiTrans.length} câu dịch...`;
          }
          const aiRes = await window.Student.autoGradeStudentTranslations({
            sourceScope: 'custom_assignment',
            attemptId: result.attempt.id
          });
          if (aiRes && aiRes._ai_error) {
            result = {
              ...result,
              _ai_notice: aiRes._ai_error
            };
          } else if (aiRes && Number(aiRes.applied_count || 0) > 0) {
            try {
              const refreshed = await window.Student.getCustomAttemptResult(result.attempt.id);
              if (refreshed && typeof refreshed === 'object') {
                const prevXp = Number(result.xp_awarded || 0);
                const deltaXp = Number(aiRes.xp_awarded_delta || 0);
                result = {
                  ...refreshed,
                  xp_awarded: prevXp + deltaXp
                };
              }
            } catch (refreshErr) {
              console.warn('Không tải lại được kết quả sau khi AI chấm:', refreshErr);
            }
          }
        }

        registerAudioCleanup();
        if (window.StudyTimer) {
          await window.StudyTimer.popActivity({ expectedActivity: 'assignment_custom', flush: true });
        }
        if (result.xp_awarded > 0 && window.XP && typeof window.XP.showXpToast === 'function') {
          window.XP.showXpToast(result.xp_awarded, 'Hoàn thành bài tập tự soạn');
        }
        renderResultScreen(rootContainer, result, {
          isPreview: false,
          onRetry: async () => openAssignmentModal(modalSession.assignmentId, { onSubmitted: modalSession.onSubmittedCallback }),
          onExit: () => {
            if (onCompleted) onCompleted(result);
            if (onExit) onExit();
          }
        });
        if (onCompleted) onCompleted(result);
      } catch (err) {
        console.error('Lỗi nộp bài tự soạn:', err);
        const al = rootContainer.querySelector('.ca-play-alert');
        if (al) {
          al.className = 'alert alert-danger show ca-play-alert';
          al.textContent = (shared && typeof shared.formatRpcError === 'function')
            ? shared.formatRpcError(err, 'Chưa nộp được bài. Tiến độ nháp của bạn vẫn được giữ — vui lòng thử lại!', 'Chưa nộp được bài.')
            : 'Chưa nộp được bài. Tiến độ nháp của bạn vẫn được giữ — vui lòng thử lại!';
        }
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = '🔄 Thử nộp lại';
        }
      } finally {
        isSubmitting = false;
      }
    }

    renderFrame();
  }

  function formatExpectedAnswerText(q, ans) {
    const shared = S();
    if (!ans) return '';
    const qp = q.question_payload || {};
    if (q.question_type === 'mcq') {
      const optMap = new Map((qp.options || []).map(o => [o.id, o.text]));
      return (ans.correct_option_ids || []).map(id => optMap.get(id) || id).join(', ');
    }
    if (q.question_type === 'true_false') {
      return ans.correct_boolean ? 'Đúng' : 'Sai';
    }
    if (q.question_type === 'fill_blank') {
      return (ans.blanks || []).map(b => (b.accepted || []).join(' / ')).join(' | ');
    }
    if (q.question_type === 'translation') {
      const acc = (ans.accepted_answers || []).filter(Boolean);
      if (acc.length <= 1) return acc[0] || '';
      return acc.some(s => String(s).includes('\n')) ? acc.join('\n— hoặc —\n') : acc.join(' / ');
    }
    if (q.question_type === 'word_order') {
      if (typeof shared.formatWordOrderAnswersText === 'function') {
        return shared.formatWordOrderAnswersText(q, ans);
      }
      if (ans.correct_sentence) return ans.correct_sentence;
      const tokMap = new Map((qp.shuffled_tokens || []).map(t => [t.id, t.text]));
      return (ans.correct_token_ids || []).map(id => tokMap.get(id) || '').join(' ');
    }
    if (q.question_type === 'matching') {
      return (ans.pairs || []).map(p => `${shared.safeStr(p.left_text)} → ${shared.safeStr(p.right_text)}`).join('; ');
    }
    if (q.question_type === 'dictation') {
      const mode = qp.typing_mode || 'hanzi';
      if (mode === 'pinyin') return shared.safeStr(ans.script_pinyin, shared.safeStr(ans.script_hanzi, ''));
      return shared.safeStr(ans.script_hanzi, '');
    }
    return '';
  }

  function formatStudentItemRespText(it) {
    const shared = S();
    const resp = it.response_payload || {};
    const qp = it.question_payload || {};
    if (it.question_type === 'mcq') {
      const optMap = new Map((qp.options || []).map(o => [o.id, o.text]));
      return (resp.selected_option_ids || []).map(id => optMap.get(id) || id).join(', ') || 'Chưa chọn';
    }
    if (it.question_type === 'true_false') {
      return resp.selected_boolean === true ? 'Đúng' : (resp.selected_boolean === false ? 'Sai' : 'Chưa chọn');
    }
    if (it.question_type === 'fill_blank') {
      return (resp.values || []).filter(v => String(v || '').trim() !== '').join(' | ') || 'Chưa điền';
    }
    if (it.question_type === 'translation') {
      return shared.safeStr(resp.text, 'Chưa trả lời');
    }
    if (it.question_type === 'dictation') {
      return shared.safeStr(resp.text, 'Chưa trả lời');
    }
    if (it.question_type === 'word_order') {
      const tokMap = new Map((qp.shuffled_tokens || qp._preview_shuffled_tokens || []).map(t => [t.id, t.text]));
      return (resp.ordered_token_ids || []).map(id => tokMap.get(id) || '').join(' ') || 'Chưa xếp';
    }
    if (it.question_type === 'matching') {
      const lMap = new Map((qp.left_items || qp._preview_left_items || []).map(x => [x.id, x.text]));
      const rMap = new Map((qp.right_items || qp._preview_right_items || []).map(x => [x.id, x.text]));
      return (resp.matched_pairs || []).map(p => `${lMap.get(p.left_id) || '?'} → ${rMap.get(p.right_id) || '?'}`).join('; ') || 'Chưa nối';
    }
    return '';
  }

  // ---------------------------------------------------------------------------
  // MÀN HÌNH KẾT QUẢ & ÔN LẠI CÂU SAI
  // ---------------------------------------------------------------------------
  function renderResultScreen(container, resultData, { isPreview = false, onRetry = null, onRetryPreview = null, onExit = null, focusPartId = null } = {}) {
    const shared = S();
    clearActiveTimer();
    const att = resultData.attempt || {};
    const items = Array.isArray(resultData.items) ? resultData.items : [];
    const wrongItems = items.filter(it => it.is_correct === false);
    const correctCnt = items.filter(it => it.is_correct === true).length;
    const correctedItems = items.filter(it => it && it.correction && it.correction.has_correction);
    const correctionsCount = !isPreview
      ? Number(resultData.corrections_count || correctedItems.length || 0)
      : 0;

    const isLateAtt = Boolean(att.is_late);
    const latePenaltyPct = Number(att.late_penalty_percent || (isLateAtt ? 50 : 0));
    const hasRawScore = isLateAtt && att.raw_score_percent !== null && att.raw_score_percent !== undefined;

    let heroIcon = '🎉';
    let heroTitle = att.is_passed ? 'Chúc mừng! Bạn đã đạt bài tập' : 'Đã nộp bài tập';
    if (att.needs_manual_grading) {
      heroIcon = '⏳';
      heroTitle = isLateAtt
        ? 'Đã nộp bù quá hạn — đang chờ cô giáo chấm câu tự luận'
        : 'Đã nộp bài — đang chờ cô giáo chấm câu tự luận';
    } else if (isLateAtt && !att.is_passed) {
      heroIcon = '⏰';
      heroTitle = 'Đã nộp bù bài quá hạn (bị trừ 50% điểm)';
    } else if (!att.is_passed) {
      heroIcon = '💪';
      heroTitle = `Chưa đạt ngưỡng ${resultData.pass_score_percent || 60}% — Cố gắng thêm nhé!`;
    }

    container.innerHTML = `
      <div class="ca-result-wrap">
        <div class="ca-result-hero">
          <div style="font-size: 38px; line-height: 1.1; margin-bottom: 6px;">${heroIcon}</div>
          <h3 style="margin: 0 0 6px 0; font-size: 18px; color: var(--text-main);">${shared.escapeHtml(heroTitle)}</h3>
          ${isLateAtt ? `
            <div style="margin-bottom: 6px;">
              <span class="late-penalty-pill">⏰ Nộp muộn (-${latePenaltyPct}% điểm)</span>
            </div>
          ` : ''}
          <div style="font-size: 32px; font-weight: 900; color: ${att.is_passed ? 'var(--success)' : 'var(--primary)'};">
            ${att.score_percent ?? 0}%
          </div>
          <div style="font-size: 13.5px; color: var(--text-muted); margin-top: 4px;">
            Điểm số: <strong>${att.total_score ?? 0} / ${att.max_score ?? 0}</strong> · Đúng hoàn toàn <strong>${correctCnt}/${items.length}</strong> câu
            ${hasRawScore ? `<br><span class="late-score-breakdown">Điểm gốc trước khi trừ: <strong>${att.raw_score_percent}%</strong> (${att.raw_total_score ?? 0}/${att.max_score ?? 0}đ) → Trừ ${latePenaltyPct}% nộp muộn → <strong>${att.score_percent ?? 0}%</strong></span>` : ''}
            ${resultData.xp_awarded > 0 ? `<br><span style="color: var(--accent-gold); font-weight: 800;">⚡ Nhận thưởng +${resultData.xp_awarded} XP</span>` : ''}
          </div>
          ${resultData.reveal_notice ? `
            <div style="margin-top: 10px; padding: 8px 12px; border-radius: 8px; background: var(--warning-bg); color: var(--warning); font-size: 12.5px;">
              🔒 ${shared.escapeHtml(resultData.reveal_notice)}
            </div>
          ` : ''}
          ${resultData._ai_notice ? `
            <div style="margin-top: 8px; padding: 8px 12px; border-radius: 8px; background: var(--warning-bg); color: var(--warning); font-size: 12px;">
              🤖 Chưa tự chấm AI được: ${shared.escapeHtml(resultData._ai_notice)}
            </div>
          ` : ''}
        </div>

        <div style="display: flex; gap: 10px; flex-wrap: wrap; margin: 14px 0;">
          ${(wrongItems.length > 0 && resultData.can_reveal_answers) ? `
            <button type="button" id="btn-ca-review-wrong" class="btn btn-outline" style="flex: 1; min-width: 170px;">🧠 Ôn lại ${wrongItems.length} câu sai</button>
          ` : ''}
          ${(isPreview && onRetryPreview) ? `
            <button type="button" id="btn-ca-retry-preview" class="btn btn-primary" style="flex: 1; min-width: 150px;">🔄 Làm thử lại</button>
          ` : ''}
          ${(!isPreview && resultData.can_retry && onRetry) ? `
            <button type="button" id="btn-ca-retry-real" class="btn btn-primary" style="flex: 1; min-width: 150px;">
              🔄 ${resultData.is_past_due ? 'Làm bù lại (-50% điểm)' : 'Làm lại'} (${resultData.attempts_remaining !== null ? 'còn ' + resultData.attempts_remaining + ' lượt' : 'không giới hạn'})
            </button>
          ` : ''}
        </div>

        ${correctionsCount > 0 ? `
          <div class="corr-filter-bar" role="group" aria-label="Lọc phần cô đã sửa">
            <button type="button" class="corr-filter-btn is-active" data-corr-filter="all" aria-pressed="true">
              Xem tất cả (${items.length})
            </button>
            <button type="button" class="corr-filter-btn" data-corr-filter="corrected" aria-pressed="false">
              ✏️ Chỉ xem phần cô sửa (${correctionsCount})
            </button>
          </div>
        ` : ''}

        <div class="ca-result-items-list" style="display: flex; flex-direction: column; gap: 10px;">
          ${items.map((it, itemIdx) => {
            const tMeta = shared.QUESTION_TYPES[it.question_type] || { icon: '❓', shortLabel: it.question_type };
            const isDict = it.question_type === 'dictation';
            const accPct = (it.detail && it.detail.accuracy_percent !== undefined && it.detail.accuracy_percent !== null)
              ? Number(it.detail.accuracy_percent)
              : null;

            const corr = (!isPreview && it.correction && typeof it.correction === 'object') ? it.correction : null;
            const hasCorr = Boolean(corr && corr.has_correction);
            const hasPtsDiff = Boolean(hasCorr && corr.points_changed && corr.old_points !== null && corr.old_points !== undefined && corr.new_points !== null && corr.new_points !== undefined);
            const ptsDiffHtml = hasPtsDiff
              ? `<span class="corr-score-diff" aria-label="Điểm sửa từ ${corr.old_points} thành ${corr.new_points} trên ${it.points}">${corr.old_points} → ${corr.new_points}/${it.points}đ</span>`
              : '';
            const corrBadgeHtml = hasCorr
              ? `<span class="corr-badge-pill">✏️ Cô đã sửa</span>`
              : '';
            const cleanTeacherNote = shared.safeStr(it.teacher_feedback || (corr && corr.note) || '', '').trim();
            const isAiNote = cleanTeacherNote.startsWith('🤖');
            const teacherNoteHtml = cleanTeacherNote
              ? (hasCorr
                ? `<div class="corr-teacher-note-box tn-prewrap"><span class="corr-teacher-note-label">✏️ Cô ghi:</span> <span class="corr-teacher-note-text">${shared.escapeHtml(cleanTeacherNote)}</span></div>`
                : (isAiNote
                  ? `<div class="tn-prewrap" style="font-size: 12.5px; color: var(--primary); margin-top: 6px; font-weight: 600;">${shared.escapeHtml(cleanTeacherNote)}</div>`
                  : `<div class="tn-prewrap" style="font-size: 12.5px; color: var(--primary); margin-top: 6px;">💬 Nhận xét của giáo viên: ${shared.escapeHtml(cleanTeacherNote)}</div>`))
              : '';

            let stBadge = '<span class="import-badge-pill is-warn">⏳ Chờ chấm</span>';
            if (it.is_correct === true) {
              stBadge = `<span class="import-badge-pill is-highlight">✅ ${isDict ? 'Chính xác 100%' : 'Đúng'} (+${it.points_earned}đ)</span>`;
            } else if (isDict && Number(it.points_earned || 0) > 0) {
              stBadge = `<span class="import-badge-pill is-warn">🟡 Chính xác ${accPct ?? 0}% (${it.points_earned}/${it.points}đ)</span>`;
            } else if (Number(it.points_earned || 0) > 0) {
              stBadge = `<span class="import-badge-pill is-warn">🌓 Gần đúng (+${it.points_earned}/${it.points}đ)</span>`;
            } else if (it.is_correct === false) {
              stBadge = `<span class="import-badge-pill" style="background: var(--danger-bg); color: var(--danger); border-color: var(--danger-border);">❌ ${isDict && accPct !== null ? `Sai · ${accPct}%` : 'Sai'} (${it.points_earned}/${it.points}đ)</span>`;
            }

            if (isDict) {
              const qp = it.question_payload || {};
              const ans = resultData.can_reveal_answers ? (it.answer_payload || {}) : null;
              const exp = resultData.can_reveal_answers ? shared.safeStr(it.explanation, '') : '';
              const audioPath = shared.safeStr(qp.audio_path, '');
              const variants = (ans && Array.isArray(ans.accepted_variants)) ? ans.accepted_variants.filter(Boolean) : [];

              return `
                <div class="ca-result-item-card${hasCorr ? ' corr-item-highlight' : ''}" id="ca-res-part-${shared.escapeHtml(it.question_id)}" data-question-id="${shared.escapeHtml(it.question_id)}" data-has-correction="${hasCorr ? '1' : '0'}" style="border: 1px solid var(--border-color); border-radius: var(--radius-sm); padding: 12px 14px; background: var(--bg-subtle);">
                  <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px;">
                    <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                      <span class="ca-q-badge">${tMeta.icon} Câu ${it.question_order}: ${shared.escapeHtml(tMeta.shortLabel)}</span>
                      ${corrBadgeHtml}
                      ${ptsDiffHtml}
                    </div>
                    ${stBadge}
                  </div>
                  <div style="font-weight: 700; font-size: 14px; color: var(--text-main); margin-bottom: 6px;">${shared.escapeHtml(it.prompt_text)}</div>
                  <div style="font-size: 12.5px; color: var(--text-muted); margin-bottom: 2px;">Bài bạn đã gõ:</div>
                  <div class="dict-align-slot" data-dict-res-idx="${itemIdx}"></div>

                  ${resultData.can_reveal_answers ? `
                    <div style="margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--border-color); display: flex; flex-direction: column; gap: 4px;">
                      ${ans && ans.script_hanzi ? `<div style="font-size: 13.5px; color: var(--success);"><strong>Script chuẩn:</strong> ${typeof shared.formatStructuredScriptHtml === 'function' ? shared.formatStructuredScriptHtml(ans.script_hanzi) : `<span class="dict-prewrap">${shared.escapeHtml(ans.script_hanzi)}</span>`}</div>` : ''}
                      ${variants.length > 0 ? `<div style="font-size: 12.5px; color: var(--text-muted);"><strong>Đáp án thay thế:</strong> <span class="dict-prewrap">${shared.escapeHtml(variants.join(' / '))}</span></div>` : ''}
                      ${ans && ans.script_pinyin ? `<div style="font-size: 12.5px; color: var(--text-main);"><strong>Phiên âm:</strong> <span class="dict-prewrap">${shared.escapeHtml(ans.script_pinyin)}</span></div>` : ''}
                      ${ans && ans.meaning_vi ? `<div style="font-size: 12.5px; color: var(--text-muted);"><strong>Nghĩa:</strong> ${shared.escapeHtml(ans.meaning_vi)}</div>` : ''}
                      ${exp ? `<div class="tn-prewrap" style="font-size: 12.5px; color: var(--text-muted);">💡 ${shared.escapeHtml(exp)}</div>` : ''}
                      ${audioPath ? `
                        <div class="ca-dict-res-audio-wrap" style="margin-top: 4px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                          <button type="button" class="btn btn-outline btn-sm ca-dict-res-replay-btn" data-audio-path="${shared.escapeHtml(audioPath)}">🔊 Nghe lại âm thanh</button>
                          <div class="ca-dict-res-audio-slot" style="flex: 1 1 200px;"></div>
                        </div>
                      ` : ''}
                    </div>
                  ` : ''}

                  ${teacherNoteHtml}
                </div>
              `;
            }

            const canReveal = Boolean(resultData.can_reveal_answers);
            const yourAns = formatStudentItemRespText(it);
            const rightAns = canReveal ? formatExpectedAnswerText(it, it.answer_payload) : '';
            const exp = canReveal ? shared.safeStr(it.explanation, '') : '';
            const woRightHtml = (() => {
              if (!canReveal) return '';
              if (it.question_type === 'word_order' && it.answer_payload) {
                const woList = (typeof shared.getWordOrderAnswerDisplayList === 'function')
                  ? shared.getWordOrderAnswerDisplayList(it, it.answer_payload)
                  : (rightAns ? [rightAns] : []);
                if (woList.length === 0 && !rightAns) return '';
                const label = woList.length >= 2 ? `Đáp án đúng (${woList.length} cách):` : 'Đáp án đúng:';
                const inner = (typeof shared.renderWordOrderAnswersHtml === 'function')
                  ? shared.renderWordOrderAnswersHtml(it, it.answer_payload)
                  : `<strong>${shared.escapeHtml(rightAns)}</strong>`;
                return `<div style="font-size: 13px; color: var(--success); margin-top: 3px;">${label} ${inner}</div>`;
              }
              return rightAns ? `<div style="font-size: 13px; color: var(--success); margin-top: 3px;">Đáp án đúng: <strong class="tn-prewrap">${shared.escapeHtml(rightAns)}</strong></div>` : '';
            })();

            return `
              <div class="ca-result-item-card${hasCorr ? ' corr-item-highlight' : ''}" id="ca-res-part-${shared.escapeHtml(it.question_id)}" data-question-id="${shared.escapeHtml(it.question_id)}" data-has-correction="${hasCorr ? '1' : '0'}" style="border: 1px solid var(--border-color); border-radius: var(--radius-sm); padding: 12px 14px; background: var(--bg-subtle);">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px;">
                  <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                    <span class="ca-q-badge">${tMeta.icon} Câu ${it.question_order}: ${shared.escapeHtml(tMeta.shortLabel)}</span>
                    ${corrBadgeHtml}
                    ${ptsDiffHtml}
                  </div>
                  ${stBadge}
                </div>
                <div class="tn-prewrap" style="font-weight: 700; font-size: 14px; color: var(--text-main); margin-bottom: 6px;">${shared.escapeHtml(it.prompt_text)}</div>
                <div style="font-size: 13px; color: var(--text-main);">Câu trả lời của bạn: <strong class="tn-prewrap">${shared.escapeHtml(yourAns)}</strong></div>
                ${woRightHtml}
                ${exp ? `<div class="tn-prewrap" style="font-size: 12.5px; color: var(--text-muted); margin-top: 4px;">💡 ${shared.escapeHtml(exp)}</div>` : ''}
                ${teacherNoteHtml}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    // Bộ lọc "Chỉ xem phần cô sửa" / "Xem tất cả"
    const filterBtns = container.querySelectorAll('.corr-filter-btn[data-corr-filter]');
    if (filterBtns.length > 0) {
      filterBtns.forEach(btn => {
        btn.addEventListener('click', () => {
          const mode = btn.getAttribute('data-corr-filter');
          filterBtns.forEach(b => {
            const active = b === btn;
            b.classList.toggle('is-active', active);
            b.setAttribute('aria-pressed', active ? 'true' : 'false');
          });
          container.querySelectorAll('.ca-result-item-card').forEach(card => {
            const isCorr = card.getAttribute('data-has-correction') === '1';
            card.style.display = (mode === 'corrected' && !isCorr) ? 'none' : '';
          });
        });
      });
    }

    // Tự cuộn đến phần cô đã sửa khi học viên mở từ popup thông báo
    if (focusPartId || (correctionsCount > 0 && focusPartId !== null)) {
      const targetEl = (focusPartId && container.querySelector(`#ca-res-part-${CSS && CSS.escape ? CSS.escape(focusPartId) : focusPartId}`))
        || container.querySelector('.ca-result-item-card.corr-item-highlight');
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

    // Gắn phần tử so sánh dùng chung bằng DOM API (createElement + textContent)
    if (typeof shared.renderDictationComparison === 'function') {
      const canReveal = Boolean(resultData.can_reveal_answers);
      container.querySelectorAll('.dict-align-slot[data-dict-res-idx]').forEach(slot => {
        const idx = parseInt(slot.dataset.dictResIdx, 10);
        const it = items[idx];
        if (!it || it.question_type !== 'dictation') return;
        const det = (it.detail && typeof it.detail === 'object') ? it.detail : {};
        const qp = it.question_payload || {};
        const rawStudentResp = (it.response_payload && typeof it.response_payload === 'object' && typeof it.response_payload.text === 'string')
          ? it.response_payload.text
          : formatStudentItemRespText(it);
        slot.appendChild(shared.renderDictationComparison({
          alignment: det.alignment,
          layout: canReveal ? (det.layout || null) : null,
          typingMode: det.matched_mode || qp.typing_mode || 'hanzi',
          canReveal,
          accuracyPercent: det.accuracy_percent,
          fallbackStudentText: rawStudentResp
        }));
      });
    }

    // Nghe lại âm thanh ở màn hình kết quả (ưu tiên Blob-first, không tính vào lượt nghe)
    container.querySelectorAll('.ca-dict-res-replay-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const audioPath = btn.dataset.audioPath;
        const wrap = btn.closest('.ca-dict-res-audio-wrap');
        const slot = wrap && wrap.querySelector('.ca-dict-res-audio-slot');
        if (!audioPath || !slot) return;
        const audioHelper = shared && shared.DictationAudioHelper ? shared.DictationAudioHelper : null;
        try {
          btn.disabled = true;
          btn.textContent = '⏳ Đang tải âm thanh...';
          let url = '';
          if (isPreview && window.Admin && typeof window.Admin.getDictationAudioPlayUrl === 'function') {
            url = await window.Admin.getDictationAudioPlayUrl(audioPath, { forceRefresh: true });
          } else if (window.Student && typeof window.Student.getDictationAudioSignedUrl === 'function') {
            url = await window.Student.getDictationAudioSignedUrl(audioPath, { forceRefresh: true });
          }
          if (!url) throw new Error('Không lấy được đường dẫn âm thanh.');

          let playSrc = url;
          let revokableBlobUrl = '';
          if (audioHelper && typeof audioHelper.loadAudioAsBlobUrl === 'function') {
            try {
              const bRes = await audioHelper.loadAudioAsBlobUrl(url, { pathHint: audioPath, timeoutMs: 25000 });
              playSrc = bRes.blobUrl;
              revokableBlobUrl = bRes.blobUrl;
            } catch (bErr) {
              console.warn('[DictationAudio] Kết quả fallback sang stream URL:', bErr);
            }
          }

          btn.style.display = 'none';
          slot.innerHTML = `<audio controls autoplay preload="auto" playsinline src="${shared.escapeHtml(playSrc)}" style="width: 100%; height: 38px;"></audio>`;
          const audioEl = slot.querySelector('audio');
          if (audioEl) {
            modalSession.audioCleanupCallbacks.add(() => {
              try { audioEl.pause(); audioEl.removeAttribute('src'); audioEl.load(); } catch (_) {}
              if (revokableBlobUrl) {
                try { URL.revokeObjectURL(revokableBlobUrl); } catch (_) {}
                revokableBlobUrl = '';
              }
            });
          }
        } catch (err) {
          console.error('[DictationAudio] Lỗi tải âm thanh nghe lại kết quả:', err);
          const classified = audioHelper ? audioHelper.classifyAudioError({ err }) : null;
          btn.disabled = false;
          btn.textContent = '🔄 Thử nghe lại';
          slot.innerHTML = `<span style="font-size: 12px; color: var(--danger);">${shared.escapeHtml((classified && classified.finalMessage) || 'Không tải được âm thanh.')}</span>`;
        }
      });
    });

    const wrongBtn = container.querySelector('#btn-ca-review-wrong');
    if (wrongBtn) {
      wrongBtn.addEventListener('click', () => {
        // Đưa câu sai vào trình làm lại tại chỗ (không ảnh hưởng điểm đã nộp)
        const reviewQs = wrongItems.map(it => {
          const qp = { ...(it.question_payload || {}) };
          if (it.question_type === 'word_order') {
            qp._preview_shuffled_tokens = qp.shuffled_tokens || [];
          }
          if (it.question_type === 'matching') {
            qp._preview_left_items = qp.left_items || [];
            qp._preview_right_items = qp.right_items || [];
          }
          return {
            id: it.question_id,
            question_type: it.question_type,
            prompt_text: it.prompt_text,
            points: it.points,
            question_payload: qp,
            answer_payload: it.answer_payload,
            explanation: it.explanation
          };
        });
        mountInteractivePlayer(container, {
          mode: 'mistake_review',
          title: `Ôn câu sai: ${resultData.assignment_title || ''}`,
          settings: { answer_reveal_mode: 'immediate' },
          questions: reviewQs,
          onCompleted: () => renderResultScreen(container, resultData, { isPreview, onRetry, onRetryPreview, onExit }),
          onExit: () => renderResultScreen(container, resultData, { isPreview, onRetry, onRetryPreview, onExit })
        });
      });
    }

    const rPrevBtn = container.querySelector('#btn-ca-retry-preview');
    if (rPrevBtn && onRetryPreview) rPrevBtn.addEventListener('click', onRetryPreview);

    const rRealBtn = container.querySelector('#btn-ca-retry-real');
    if (rRealBtn && onRetry) rRealBtn.addEventListener('click', onRetry);
  }

  // ---------------------------------------------------------------------------
  // API XEM TRƯỚC DÀNH CHO BƯỚC 4 TRÌNH SOẠN GIÁO VIÊN
  // ---------------------------------------------------------------------------
  function renderPreviewInContainer(hostEl, { title, settings, questions }) {
    const shared = S();
    if (!hostEl) return;

    const prepared = questions.map((orig, idx) => {
      const q = JSON.parse(JSON.stringify(orig));
      q.id = orig.id || `prev_${idx}_${Date.now()}`;
      if (q.question_type === 'mcq' && settings.shuffle_options) {
        q.question_payload.options = shared.shuffleArray(q.question_payload.options || []);
      }
      if (q.question_type === 'fill_blank' && Array.isArray(q.question_payload.word_bank)) {
        q.question_payload.word_bank = shared.shuffleArray(q.question_payload.word_bank);
      }
      if (q.question_type === 'word_order') {
        if (!q.question_payload || typeof q.question_payload !== 'object') q.question_payload = {};
        if (!q.answer_payload || typeof q.answer_payload !== 'object') q.answer_payload = {};
        if (typeof shared.prepareQuestionForSave === 'function') {
          const prepQ = shared.prepareQuestionForSave(q);
          if (prepQ && prepQ.answer_payload) q.answer_payload = prepQ.answer_payload;
        }
        const pool = [...(q.answer_payload.tokens || []), ...(q.answer_payload.distractor_tokens || [])];
        q.question_payload.shuffled_tokens = shared.shuffleArray(pool);
      }
      if (q.question_type === 'matching') {
        const pairs = q.answer_payload.pairs || [];
        const lItems = pairs.map((p, pi) => ({ id: `L${pi + 1}`, text: p.left_text }));
        const rItems = pairs.map((p, pi) => ({ id: `R${pi + 1}`, text: p.right_text }));
        q.question_payload.left_items = shared.shuffleArray(lItems);
        q.question_payload.right_items = shared.shuffleArray(rItems);
        q.question_payload._preview_left_items = q.question_payload.left_items;
        q.question_payload._preview_right_items = q.question_payload.right_items;
      }
      return q;
    });

    const finalList = settings.shuffle_questions ? shared.shuffleArray(prepared) : prepared;

    mountInteractivePlayer(hostEl, {
      mode: 'preview',
      title,
      settings,
      questions: finalList
    });
  }

  // ---------------------------------------------------------------------------
  // MỞ MODAL LÀM BÀI PHÍA HỌC VIÊN (DASHBOARD & LESSON)
  // ---------------------------------------------------------------------------
  async function openAssignmentModal(assignmentId, { onSubmitted = null, attemptId = null, focusPartId = null } = {}) {
    const shared = S();
    const modal = el('modal-custom-assignment-player');
    const titleEl = el('ca-player-modal-title');
    const subEl = el('ca-player-modal-sub');
    const bodyEl = el('ca-player-stage-root');
    if (!modal || !bodyEl) return;

    clearActiveTimer();
    modalSession.assignmentId = assignmentId;
    modalSession.onSubmittedCallback = onSubmitted;

    if (titleEl) titleEl.textContent = '🧩 Bài tập tự soạn';
    if (subEl) subEl.textContent = 'Đang tải thông tin bài tập...';
    bodyEl.innerHTML = '<div style="text-align: center; padding: 40px; color: var(--text-muted);">⏳ Đang tải bài tập từ máy chủ...</div>';
    modal.classList.add('active');

    try {
      const session = await window.Student.getCustomAssignmentSession(assignmentId);
      if (attemptId) {
        try {
          const a = session.assignment || {};
          if (titleEl) titleEl.textContent = `🧩 ${a.title || 'Bài tập tự soạn'}`;
          if (subEl) subEl.textContent = a.description || 'Kết quả chấm điểm từ cô giáo.';
          const res = await window.Student.getCustomAttemptResult(attemptId);
          renderResultScreen(bodyEl, res, {
            isPreview: false,
            focusPartId,
            onRetry: async () => openAssignmentModal(assignmentId, { onSubmitted })
          });
          return;
        } catch (detailErr) {
          console.warn('Không mở thẳng được lượt làm bài, chuyển sang trang tổng quan:', detailErr);
        }
      }
      renderSessionOverview(bodyEl, titleEl, subEl, session);
    } catch (err) {
      console.error('Lỗi tải bài tập tự soạn:', err);
      if (subEl) subEl.textContent = '';
      const friendly = (shared && typeof shared.formatRpcError === 'function')
        ? shared.formatRpcError(err, 'Không thể tải bài tập này.')
        : 'Không thể tải bài tập này.';
      bodyEl.innerHTML = `
        <div style="text-align: center; padding: 32px; color: var(--danger);">
          ❌ ${shared.escapeHtml(friendly)}
          <div style="margin-top: 12px;"><button type="button" id="btn-ca-retry-load" class="btn btn-outline btn-sm">🔄 Thử lại</button></div>
        </div>
      `;
      const retry = el('btn-ca-retry-load');
      if (retry) retry.addEventListener('click', () => openAssignmentModal(assignmentId, { onSubmitted, attemptId, focusPartId }));
    }
  }

  function renderSessionOverview(bodyEl, titleEl, subEl, session) {
    const shared = S();
    const a = session.assignment || {};
    const cfg = a.custom_settings || {};
    const active = session.active_attempt;
    const past = Array.isArray(session.past_attempts) ? session.past_attempts : [];

    if (titleEl) titleEl.textContent = `🧩 ${a.title || 'Bài tập tự soạn'}`;
    if (subEl) subEl.textContent = a.description || 'Hoàn thành các câu hỏi bên dưới trước hạn chót.';

    // Nếu đang có lượt làm dở (kể cả đang làm bù quá hạn) -> cho phép tiếp tục
    const hasDraftInProgress = Boolean(active && session.questions && session.questions.length > 0);
    const isPastDue = Boolean(a.is_past_due);
    const latePenaltyPct = Number(a.late_penalty_percent || (isPastDue ? 50 : 0));

    const maxAttText = session.max_attempts ? `${session.attempts_used} / ${session.max_attempts} lượt` : `${session.attempts_used} lượt (không giới hạn)`;
    const timeText = cfg.time_limit_minutes ? `${cfg.time_limit_minutes} phút` : 'Không giới hạn';

    const startBtnLabel = hasDraftInProgress
      ? (isPastDue ? `⏩ Tiếp tục làm bù Lần ${active.attempt_number} (-${latePenaltyPct}% điểm)` : `⏩ Tiếp tục làm Lần ${active.attempt_number}`)
      : (isPastDue
        ? `▶️ ${session.attempts_used > 0 ? 'Làm bù lượt mới' : 'Bắt đầu làm bù quá hạn'} (-${latePenaltyPct}% điểm)`
        : `▶️ ${session.attempts_used > 0 ? 'Làm lại lượt mới' : 'Bắt đầu làm bài'}`);

    bodyEl.innerHTML = `
      <div style="display: flex; flex-direction: column; gap: 14px;">
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 10px;">
          <div class="ca-stat-mini"><div class="ca-stat-label">Số câu & Điểm</div><div class="ca-stat-val">${a.total_questions || 0} câu · ${a.total_points || 0}đ</div></div>
          <div class="ca-stat-mini"><div class="ca-stat-label">Thời gian</div><div class="ca-stat-val">${timeText}</div></div>
          <div class="ca-stat-mini"><div class="ca-stat-label">Số lượt</div><div class="ca-stat-val">${maxAttText}</div></div>
          <div class="ca-stat-mini"><div class="ca-stat-label">Ngưỡng đạt & XP</div><div class="ca-stat-val">≥ ${cfg.pass_score_percent ?? 60}% · +${a.reward_xp || 30} XP</div></div>
        </div>

        <div style="font-size: 13px; color: var(--text-muted); padding: 10px 12px; border-radius: var(--radius-sm); background: var(--bg-subtle); border: 1px solid var(--border-color);">
          ⏰ Hạn chót: <strong style="color: ${isPastDue ? 'var(--danger)' : 'var(--text-main)'};">${formatVnTime(a.due_date)}${isPastDue ? ' (Đã quá hạn)' : ''}</strong>
          ${a.lesson_label ? ` · 📖 ${shared.escapeHtml(a.lesson_label)}` : ''}
        </div>

        ${isPastDue ? `
          <div class="late-makeup-banner" role="note">
            ⏰ <strong>Bài tập đã quá hạn nộp:</strong> Bạn vẫn có thể làm bài bù, nhưng tổng điểm của lượt nộp muộn sẽ bị <strong>trừ ${latePenaltyPct}%</strong> (bài đã đạt đúng hạn trước đó không bị ảnh hưởng).
          </div>
        ` : ''}

        ${session.best_attempt ? `
          <div style="padding: 12px 14px; border-radius: var(--radius-sm); background: ${session.best_attempt.is_passed ? 'var(--success-bg)' : 'var(--warning-bg)'}; border: 1px solid ${session.best_attempt.is_passed ? 'var(--success-border)' : 'var(--warning-border)'}; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
            <div>
              <strong>🏆 Thành tích tốt nhất: ${session.best_attempt.score_percent}/100</strong> (${session.best_attempt.total_score}/${session.best_attempt.max_score}đ)
              ${session.best_attempt.is_late ? ` <span class="late-penalty-pill">⏰ Muộn (-${session.best_attempt.late_penalty_percent || 50}%${session.best_attempt.raw_score_percent != null ? ` · gốc ${session.best_attempt.raw_score_percent}%` : ''})</span>` : ''}
            </div>
            <button type="button" class="btn btn-outline btn-sm ca-btn-view-past" data-att-id="${shared.escapeHtml(session.best_attempt.id)}">🔍 Xem kết quả chi tiết</button>
          </div>
        ` : ''}

        ${hasDraftInProgress ? `
          <div style="padding: 12px 14px; border-radius: var(--radius-sm); background: var(--primary-light); border: 1px solid var(--primary-border); font-size: 13.5px;">
            💾 Bạn đang làm dở <strong>Lần ${active.attempt_number}</strong> (tiến độ đã được tự lưu). Bấm tiếp tục để làm tiếp từ nơi bạn dừng lại!
          </div>
        ` : ''}

        <div id="ca-session-action-alert" class="alert"></div>

        <div>
          ${session.can_start ? `
            <button type="button" id="btn-ca-start-or-resume" class="btn btn-primary btn-block" style="min-height: 46px; font-size: 15px;">
              ${startBtnLabel}
            </button>
          ` : `
            <div style="padding: 12px; border-radius: var(--radius-sm); background: var(--danger-bg); border: 1px solid var(--danger-border); color: var(--danger); font-size: 13.5px; text-align: center; font-weight: 600;">
              ⛔ Bạn đã dùng hết số lượt làm bài cho phép.
            </div>
          `}
        </div>

        ${past.length > 0 ? `
          <div>
            <div style="font-weight: 700; font-size: 13px; color: var(--text-muted); margin-bottom: 6px;">Lịch sử các lần đã nộp:</div>
            <div style="display: flex; flex-direction: column; gap: 6px;">
              ${past.map(p => `
                <div style="display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; border: 1px solid var(--border-color); border-radius: 8px; background: var(--bg-card); font-size: 13px; flex-wrap: wrap; gap: 8px;">
                  <div>
                    <strong>Lần ${p.attempt_number}</strong> · ${p.score_percent}/100 (${p.total_score}/${p.max_score}đ)
                    ${p.is_late ? ` · <span class="late-penalty-pill">⏰ Muộn (-${p.late_penalty_percent || 50}%${p.raw_score_percent != null ? `, gốc ${p.raw_score_percent}%` : ''})</span>` : ''}
                    ${p.needs_manual_grading ? ' · <span style="color: var(--warning);">Chờ chấm câu dịch</span>' : (p.is_passed ? ' · <span style="color: var(--success);">Đạt</span>' : '')}
                  </div>
                  <button type="button" class="btn btn-outline btn-sm ca-btn-view-past" data-att-id="${shared.escapeHtml(p.id)}" style="font-size: 12px;">Xem chi tiết</button>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}
      </div>
    `;

    const startBtn = el('btn-ca-start-or-resume');
    if (startBtn) {
      startBtn.addEventListener('click', async () => {
        try {
          startBtn.disabled = true;
          startBtn.textContent = '⏳ Đang mở bài làm...';
          const startedSession = await window.Student.startOrResumeCustomAttempt(a.id);
          const att = startedSession.active_attempt;
          if (!att || !startedSession.questions || startedSession.questions.length === 0) {
            throw new Error('Không khởi tạo được phiên làm bài.');
          }
          mountInteractivePlayer(bodyEl, {
            mode: 'live',
            title: startedSession.assignment.title,
            settings: startedSession.assignment.custom_settings || {},
            questions: startedSession.questions,
            attemptId: att.id,
            initialDraft: att.draft_answers || {},
            initialDictationPlayCounts: att.dictation_play_counts || {},
            initialRemainingSeconds: att.remaining_seconds,
            isLateAttempt: Boolean(att.is_late || (startedSession.assignment && startedSession.assignment.is_past_due)),
            onCompleted: () => {
              if (typeof modalSession.onSubmittedCallback === 'function') {
                modalSession.onSubmittedCallback();
              }
            },
            onExit: () => {
              const m = el('modal-custom-assignment-player');
              if (m) m.classList.remove('active');
            }
          });
        } catch (err) {
          console.error('Lỗi bắt đầu/khôi phục lượt làm bài:', err);
          const al = el('ca-session-action-alert');
          if (al) {
            al.className = 'alert alert-danger show';
            al.textContent = (shared && typeof shared.formatRpcError === 'function')
              ? shared.formatRpcError(err, 'Không thể bắt đầu lượt làm bài.')
              : 'Không thể bắt đầu lượt làm bài.';
          }
          startBtn.disabled = false;
          startBtn.textContent = startBtnLabel;
        }
      });
    }

    bodyEl.querySelectorAll('.ca-btn-view-past').forEach(btn => {
      btn.addEventListener('click', async () => {
        const attId = btn.dataset.attId;
        bodyEl.innerHTML = '<div style="text-align: center; padding: 36px; color: var(--text-muted);">⏳ Đang tải kết quả chi tiết...</div>';
        try {
          const res = await window.Student.getCustomAttemptResult(attId);
          renderResultScreen(bodyEl, res, {
            isPreview: false,
            onRetry: async () => openAssignmentModal(a.id, { onSubmitted: modalSession.onSubmittedCallback })
          });
        } catch (err) {
          console.error('Lỗi tải kết quả chi tiết:', err);
          const friendly = (shared && typeof shared.formatRpcError === 'function')
            ? shared.formatRpcError(err, 'Không tải được kết quả.')
            : 'Không tải được kết quả.';
          bodyEl.innerHTML = `<div style="padding: 24px; color: var(--danger);">❌ ${shared.escapeHtml(friendly)}</div>`;
        }
      });
    });
  }

  function closePlayerModal() {
    clearActiveTimer();
    if (window.StudyTimer) {
      void window.StudyTimer.popActivity({ expectedActivity: 'assignment_custom', flush: true });
    }
    const modal = el('modal-custom-assignment-player');
    if (modal) modal.classList.remove('active');
  }

  function bindGlobalClose() {
    document.querySelectorAll('[data-close="modal-custom-assignment-player"]').forEach(btn => {
      btn.addEventListener('click', closePlayerModal);
    });
  }

  return {
    openAssignmentModal,
    renderPreviewInContainer,
    closePlayerModal,
    bindGlobalClose
  };
})();
