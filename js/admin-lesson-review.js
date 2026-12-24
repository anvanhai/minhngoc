/**
 * TRÌNH SOẠN BÀI ÔN CUỐI BÀI HỌC (GIÁO VIÊN / ADMIN — TRONG QUẢN LÝ GIÁO TRÌNH)
 * - Gắn trực tiếp vào từng bài học, KHÔNG tạo assignment, KHÔNG deadline, KHÔNG thông báo.
 * - Hỗ trợ đủ 10 dạng câu hỏi, chỉnh XP, giải thích sau trả lời, upload audio / TTS,
 *   kéo/đổi thứ tự câu hỏi, bật/tắt Hiển thị bài ôn (Nháp/Xuất bản), Xem trước như học viên.
 */
window.AdminLessonReview = (function () {
  'use strict';

  function S() {
    return window.LessonReviewShared;
  }

  function el(id) {
    return document.getElementById(id);
  }

  let state = {
    lessonId: null,
    lesson: null,
    curriculumTitle: '',
    title: '',
    description: '',
    isPublished: false,
    passScorePercent: 60,
    questions: [],
    collapsedSet: new WeakSet(),
    onSaved: null,
    isDirty: false,
    isSaving: false
  };

  let modalBound = false;
  const audioPreviewUrlCache = new Map();

  function showAlert(msg, type = 'danger') {
    const box = el('lr-editor-alert');
    if (!box) return;
    if (!msg) {
      box.className = 'alert';
      box.textContent = '';
      return;
    }
    box.className = `alert alert-${type} show`;
    box.textContent = msg;
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function setDirty(flag = true) {
    state.isDirty = flag;
    updateHeaderStats();
  }

  function updateHeaderStats() {
    const shared = S();
    const qCountEl = el('lr-stat-q-count');
    const xpEl = el('lr-stat-total-xp');
    const statusPill = el('lr-publish-status-pill');
    const totalQ = state.questions.length;
    const totalXp = state.questions.reduce((acc, q) => acc + Math.max(0, parseInt(q.reward_xp ?? 5, 10) || 0), 0);

    if (qCountEl) qCountEl.textContent = String(totalQ);
    if (xpEl) xpEl.textContent = String(totalXp);
    if (statusPill) {
      if (state.isPublished) {
        statusPill.className = 'lr-pub-pill is-published';
        statusPill.textContent = '🟢 Đang hiển thị ở Tab 5';
      } else {
        statusPill.className = 'lr-pub-pill is-draft';
        statusPill.textContent = '🟡 Bản nháp (Ẩn với học viên)';
      }
    }

    const typeCountsEl = el('lr-editor-quick-hint');
    if (typeCountsEl && shared) {
      typeCountsEl.textContent = totalQ === 0
        ? 'Chọn một dạng bài bên dưới để thêm câu hỏi đầu tiên:'
        : `Đã soạn ${totalQ} câu hỏi · Tổng +${totalXp} XP · Thêm nhanh câu hỏi mới:`;
    }
  }

  function normalizeLoadedQuestions(serverQuestions) {
    const shared = S();
    return (Array.isArray(serverQuestions) ? serverQuestions : []).map(q => {
      const type = q.question_type || 'mcq_single';
      const empty = shared.createEmptyQuestion(type);
      const qp = (q.question_payload && typeof q.question_payload === 'object') ? { ...empty.question_payload, ...q.question_payload } : { ...empty.question_payload };
      const ap = (q.answer_payload && typeof q.answer_payload === 'object') ? { ...empty.answer_payload, ...q.answer_payload } : { ...empty.answer_payload };
      return {
        id: q.id || null,
        question_type: type,
        prompt_text: shared.safeStr(q.prompt_text, ''),
        reward_xp: q.reward_xp !== undefined && q.reward_xp !== null ? parseInt(q.reward_xp, 10) : 5,
        explanation: shared.safeStr(q.explanation, ''),
        question_payload: qp,
        answer_payload: ap
      };
    });
  }

  function renderAllQuestionCards() {
    const shared = S();
    const listEl = el('lr-editor-questions-list');
    if (!listEl || !shared) return;

    if (!state.questions.length) {
      listEl.innerHTML = `
        <div class="lr-empty-editor">
          <div style="font-size: 38px; margin-bottom: 10px;">📝</div>
          <div style="font-weight: 700; font-size: 16px; color: var(--text-main); margin-bottom: 6px;">
            Bài học này chưa có câu ôn cuối bài nào
          </div>
          <p style="font-size: 13.5px; color: var(--text-muted); max-width: 520px; margin: 0 auto 14px; line-height: 1.5;">
            Bấm vào 1 trong <strong>10 dạng câu hỏi</strong> ở thanh công cụ phía trên để tự soạn, hoặc bấm <strong>"✨ Tạo nhanh từ từ vựng bài"</strong> để tạo bộ câu hỏi mẫu ngay lập tức.
          </p>
        </div>
      `;
      updateHeaderStats();
      return;
    }

    listEl.innerHTML = state.questions.map((q, idx) => buildQuestionCardHtml(q, idx)).join('');
    bindQuestionListEvents();
    updateHeaderStats();
    hydrateAudioPreviews();
  }

  function renderSpecificQuestionCard(qIdx) {
    const listEl = el('lr-editor-questions-list');
    if (!listEl || !state.questions[qIdx]) return;
    renderAllQuestionCards();
    const targetCard = listEl.querySelector(`.lr-ed-card[data-qidx="${qIdx}"]`);
    if (targetCard) {
      targetCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function buildQuestionCardHtml(q, qIdx) {
    const shared = S();
    const esc = shared.escapeHtml;
    const tMeta = shared.QUESTION_TYPES[q.question_type] || shared.QUESTION_TYPES.mcq_single;
    const collapsed = state.collapsedSet.has(q);
    const totalQ = state.questions.length;

    const typeOptions = shared.QUESTION_TYPE_LIST.map(t =>
      `<option value="${t.key}" ${t.key === q.question_type ? 'selected' : ''}>${t.icon} ${t.num}. ${t.label}</option>`
    ).join('');

    const fillPromptTool = (q.question_type === 'fill_blank' || (q.question_type === 'listening' && q.question_payload && q.question_payload.listening_mode === 'fill_blank'))
      ? `<button type="button" class="btn btn-outline btn-sm lr-ed-insert-blank" data-qidx="${qIdx}" style="font-size: 11.5px; padding: 2px 8px;">➕ Chèn chỗ trống ___</button>`
      : '';

    const promptPlaceholder = q.question_type === 'fill_blank'
      ? 'Nhập câu chứa chỗ trống ___ (ví dụ: 我___去北京，他___去上海。)'
      : 'Nhập nội dung câu hỏi / yêu cầu cho học viên...';

    return `
      <div class="lr-ed-card ${collapsed ? 'is-collapsed' : ''}" data-qidx="${qIdx}">
        <div class="lr-ed-card-header">
          <div class="lr-ed-card-title-group">
            <span class="lr-ed-q-badge">Câu ${qIdx + 1}</span>
            <select class="form-control lr-ed-type-select" data-qidx="${qIdx}" title="Đổi dạng câu hỏi">
              ${typeOptions}
            </select>
          </div>
          <div class="lr-ed-card-actions">
            <div class="lr-ed-xp-inline" title="Điểm XP mặc định khi làm đúng câu này">
              <span>⚡</span>
              <input type="number" class="form-control lr-ed-xp-input" data-qidx="${qIdx}" min="0" max="500" value="${Number.isFinite(Number(q.reward_xp)) ? q.reward_xp : 5}">
              <span>XP</span>
            </div>
            <button type="button" class="btn btn-outline btn-sm lr-ed-move" data-qidx="${qIdx}" data-dir="-1" ${qIdx === 0 ? 'disabled' : ''} title="Đưa lên">▲</button>
            <button type="button" class="btn btn-outline btn-sm lr-ed-move" data-qidx="${qIdx}" data-dir="1" ${qIdx === totalQ - 1 ? 'disabled' : ''} title="Đưa xuống">▼</button>
            <button type="button" class="btn btn-outline btn-sm lr-ed-dup" data-qidx="${qIdx}" title="Nhân bản câu hỏi">📄</button>
            <button type="button" class="btn btn-outline btn-sm lr-ed-toggle-collapse" data-qidx="${qIdx}" title="${collapsed ? 'Mở rộng' : 'Thu gọn'}">${collapsed ? '▸' : '▾'}</button>
            <button type="button" class="btn btn-outline btn-sm lr-ed-del" data-qidx="${qIdx}" style="color: var(--danger); border-color: #fca5a5;" title="Xóa câu hỏi">🗑️</button>
          </div>
        </div>

        ${collapsed ? `
          <div class="lr-ed-collapsed-preview">
            <strong>${tMeta.icon} ${esc(tMeta.label)}:</strong> ${esc(q.prompt_text || '(Chưa nhập đề bài)')}
          </div>
        ` : `
          <div class="lr-ed-card-body">
            <div class="form-group" style="margin-bottom: 10px;">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 4px; flex-wrap: wrap;">
                <label class="form-label" style="margin: 0; font-size: 13px;">Đề bài / Câu hỏi *</label>
                ${fillPromptTool}
              </div>
              <textarea class="form-control lr-ed-prompt" data-qidx="${qIdx}" rows="2" placeholder="${esc(promptPlaceholder)}">${esc(q.prompt_text)}</textarea>
            </div>

            <div class="lr-ed-subeditor">
              ${buildTypeSpecificEditorHtml(q, qIdx)}
            </div>

            <div class="form-group" style="margin: 10px 0 0 0;">
              <label class="form-label" style="font-size: 12.5px; color: var(--text-muted);">💡 Giải thích đáp án (Enter để xuống dòng · hiển thị ngay sau khi học viên kiểm tra)</label>
              <textarea class="form-control tn-auto-textarea lr-ed-explanation" data-qidx="${qIdx}" rows="3" data-max-len="2000" placeholder="Ví dụ: Cấu trúc '太……了' dùng để biểu thị mức độ cao...">${esc(q.explanation)}</textarea>
            </div>
          </div>
        `}
      </div>
    `;
  }

  function buildTypeSpecificEditorHtml(q, qIdx) {
    const shared = S();
    const esc = shared.escapeHtml;
    const qp = q.question_payload || {};
    const ap = q.answer_payload || {};

    switch (q.question_type) {
      case 'mcq_single':
      case 'mcq_multi': {
        const isMulti = q.question_type === 'mcq_multi';
        const opts = Array.isArray(qp.options) ? qp.options : [];
        const corrSet = isMulti
          ? new Set(Array.isArray(ap.correct_option_ids) ? ap.correct_option_ids : [])
          : new Set(ap.correct_option_id ? [ap.correct_option_id] : []);
        return `
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; flex-wrap: wrap; gap: 6px;">
            <span style="font-size: 12.5px; font-weight: 700; color: var(--text-main);">
              ${isMulti ? '☑️ Các lựa chọn (tích tất cả đáp án đúng)' : '🔘 Các lựa chọn (chọn 1 đáp án đúng)'}
            </span>
            ${opts.length < 6 ? `<button type="button" class="btn btn-outline btn-sm lr-ed-add-opt" data-qidx="${qIdx}" style="font-size: 12px; padding: 2px 8px;">➕ Thêm lựa chọn</button>` : ''}
          </div>
          <div style="display: flex; flex-direction: column; gap: 7px;">
            ${opts.map((opt, oIdx) => {
              const oid = opt.id || String.fromCharCode(65 + oIdx);
              const isChecked = corrSet.has(oid);
              return `
                <div class="lr-ed-opt-row">
                  <label class="lr-ed-corr-toggle" title="Đánh dấu đáp án đúng">
                    <input type="${isMulti ? 'checkbox' : 'radio'}" name="lr-corr-${qIdx}" class="lr-ed-opt-corr" data-qidx="${qIdx}" data-oid="${esc(oid)}" ${isChecked ? 'checked' : ''}>
                    <span class="lr-ed-opt-letter">${esc(oid)}</span>
                  </label>
                  <input type="text" class="form-control lr-ed-opt-text" data-qidx="${qIdx}" data-oidx="${oIdx}" value="${esc(opt.text)}" placeholder="Nội dung lựa chọn ${esc(oid)}...">
                  ${opts.length > 2 ? `<button type="button" class="btn btn-outline btn-sm lr-ed-del-opt" data-qidx="${qIdx}" data-oidx="${oIdx}" title="Xóa lựa chọn" style="color: var(--danger);">×</button>` : ''}
                </div>
              `;
            }).join('')}
          </div>
        `;
      }

      case 'true_false': {
        const val = Boolean(ap.correct_boolean);
        return `
          <div style="font-size: 12.5px; font-weight: 700; color: var(--text-main); margin-bottom: 8px;">⚖️ Đáp án đúng của nhận định trên:</div>
          <div style="display: flex; gap: 10px; flex-wrap: wrap;">
            <button type="button" class="btn btn-sm ${val === true ? 'btn-primary' : 'btn-outline'} lr-ed-tf-pick" data-qidx="${qIdx}" data-val="true" style="min-width: 130px; height: 40px;">✅ Đúng (True)</button>
            <button type="button" class="btn btn-sm ${val === false ? 'btn-primary' : 'btn-outline'} lr-ed-tf-pick" data-qidx="${qIdx}" data-val="false" style="min-width: 130px; height: 40px;">❌ Sai (False)</button>
          </div>
        `;
      }

      case 'fill_blank': {
        return `
          <div class="lr-ed-blanks-subbox" data-qidx="${qIdx}">
            ${buildFillBlankSubHtml(q, qIdx, false)}
          </div>
        `;
      }

      case 'matching': {
        const pairs = Array.isArray(ap.pairs) ? ap.pairs : [];
        return `
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; flex-wrap: wrap; gap: 6px;">
            <span style="font-size: 12.5px; font-weight: 700; color: var(--text-main);">🔗 Danh sách cặp nối (2–12 cặp — hệ thống tự xáo trộn khi làm bài)</span>
            ${pairs.length < 12 ? `<button type="button" class="btn btn-outline btn-sm lr-ed-add-pair" data-qidx="${qIdx}" style="font-size: 12px; padding: 2px 8px;">➕ Thêm cặp nối</button>` : ''}
          </div>
          <div style="display: flex; flex-direction: column; gap: 7px;">
            ${pairs.map((p, pIdx) => `
              <div class="lr-ed-pair-row">
                <span class="lr-ed-mini-idx">#${pIdx + 1}</span>
                <input type="text" class="form-control lr-ed-pair-left" data-qidx="${qIdx}" data-pidx="${pIdx}" value="${esc(p.left_text)}" placeholder="Cột trái (Chữ Hán / Pinyin / Câu...)">
                <span style="color: var(--text-muted); font-weight: 700;">⇄</span>
                <input type="text" class="form-control lr-ed-pair-right" data-qidx="${qIdx}" data-pidx="${pIdx}" value="${esc(p.right_text)}" placeholder="Cột phải (Nghĩa tiếng Việt / Đáp án...)">
                ${pairs.length > 2 ? `<button type="button" class="btn btn-outline btn-sm lr-ed-del-pair" data-qidx="${qIdx}" data-pidx="${pIdx}" style="color: var(--danger);">×</button>` : ''}
              </div>
            `).join('')}
          </div>
        `;
      }

      case 'ordering': {
        const items = Array.isArray(ap.items) ? ap.items : [];
        return `
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; flex-wrap: wrap; gap: 6px;">
            <span style="font-size: 12.5px; font-weight: 700; color: var(--text-main);">📶 Nhập các mục theo ĐÚNG THỨ TỰ từ 1 → ${items.length}</span>
            ${items.length < 12 ? `<button type="button" class="btn btn-outline btn-sm lr-ed-add-order-item" data-qidx="${qIdx}" style="font-size: 12px; padding: 2px 8px;">➕ Thêm mục</button>` : ''}
          </div>
          <div style="display: flex; flex-direction: column; gap: 7px;">
            ${items.map((it, iIdx) => `
              <div class="lr-ed-pair-row">
                <span class="lr-ed-mini-idx">${iIdx + 1}</span>
                <input type="text" class="form-control lr-ed-order-text" data-qidx="${qIdx}" data-iidx="${iIdx}" value="${esc(it.text)}" placeholder="Bước / Câu thứ ${iIdx + 1} theo đúng trình tự...">
                <button type="button" class="btn btn-outline btn-sm lr-ed-order-step" data-qidx="${qIdx}" data-iidx="${iIdx}" data-dir="-1" ${iIdx === 0 ? 'disabled' : ''}>▲</button>
                <button type="button" class="btn btn-outline btn-sm lr-ed-order-step" data-qidx="${qIdx}" data-iidx="${iIdx}" data-dir="1" ${iIdx === items.length - 1 ? 'disabled' : ''}>▼</button>
                ${items.length > 2 ? `<button type="button" class="btn btn-outline btn-sm lr-ed-del-order-item" data-qidx="${qIdx}" data-iidx="${iIdx}" style="color: var(--danger);">×</button>` : ''}
              </div>
            `).join('')}
          </div>
        `;
      }

      case 'word_order': {
        const tokens = Array.isArray(ap.tokens) ? ap.tokens : [];
        const distractors = Array.isArray(ap.distractor_tokens) ? ap.distractor_tokens : [];
        const altSentences = (Array.isArray(ap.accepted_sentences) && ap.accepted_sentences.length > 0)
          ? ap.accepted_sentences
          : (Array.isArray(ap.accepted_arrangements)
            ? ap.accepted_arrangements.map(a => a && a.sentence).filter(Boolean)
            : []);
        return `
          <div style="margin-bottom: 10px;">
            <label class="form-label" style="font-size: 12.5px;">🧩 Câu tiếng Trung đáp án hoàn chỉnh (có thể dùng "/" hoặc khoảng trắng để tự tách mảnh) *</label>
            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
              <input type="text" class="form-control lr-ed-wo-sentence" data-qidx="${qIdx}" value="${esc(ap.correct_sentence || '')}" placeholder="Ví dụ: 我 / 很 / 喜欢 / 学习 / 汉语。" style="flex: 1; min-width: 200px;">
              <button type="button" class="btn btn-outline btn-sm lr-ed-wo-split" data-qidx="${qIdx}">⚡ Tách mảnh tự động</button>
            </div>
          </div>
          <div style="margin-bottom: 10px;">
            <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 5px;">
              Các mảnh theo đúng thứ tự (${tokens.length} mảnh):
            </div>
            <div class="lr-ed-token-list">
              ${tokens.length === 0
                ? '<span style="font-size: 12px; color: var(--text-muted); font-style: italic;">Nhập câu ở trên và bấm "Tách mảnh tự động" (hoặc thêm từng mảnh)</span>'
                : tokens.map((tk, tIdx) => `
                  <span class="lr-ed-token-pill">
                    <span>${esc(tk.text)}</span>
                    <button type="button" class="lr-ed-wo-del-tok" data-qidx="${qIdx}" data-kind="correct" data-tidx="${tIdx}" title="Xóa mảnh">×</button>
                  </span>
                `).join('')}
            </div>
            <div style="display: flex; gap: 6px; margin-top: 6px; flex-wrap: wrap;">
              <input type="text" class="form-control lr-ed-wo-new-tok" data-qidx="${qIdx}" placeholder="Thêm 1 mảnh từ..." style="max-width: 200px; height: 32px; font-size: 12.5px;">
              <button type="button" class="btn btn-outline btn-sm lr-ed-wo-add-tok" data-qidx="${qIdx}" data-kind="correct" style="height: 32px; font-size: 12px;">➕ Thêm mảnh</button>
            </div>
          </div>
          <div style="margin-bottom: 10px;">
            <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 5px;">Mảnh gây nhiễu (tuỳ chọn):</div>
            <div class="lr-ed-token-list">
              ${distractors.map((tk, tIdx) => `
                <span class="lr-ed-token-pill is-distractor">
                  <span>${esc(tk.text)}</span>
                  <button type="button" class="lr-ed-wo-del-tok" data-qidx="${qIdx}" data-kind="distractor" data-tidx="${tIdx}">×</button>
                </span>
              `).join('')}
            </div>
            <div style="display: flex; gap: 6px; margin-top: 6px; flex-wrap: wrap;">
              <input type="text" class="form-control lr-ed-wo-new-dist" data-qidx="${qIdx}" placeholder="Thêm mảnh gây nhiễu..." style="max-width: 200px; height: 32px; font-size: 12.5px;">
              <button type="button" class="btn btn-outline btn-sm lr-ed-wo-add-tok" data-qidx="${qIdx}" data-kind="distractor" style="height: 32px; font-size: 12px;">➕ Thêm nhiễu</button>
            </div>
          </div>
          <div>
            <label class="form-label" style="font-size: 12px; color: var(--text-muted); margin-bottom: 4px;">Các cách sắp xếp đúng khác (tuỳ chọn — mỗi câu 1 dòng, dùng cùng các mảnh từ ở trên):</label>
            <textarea class="form-control lr-ed-wo-alt-sentences" data-qidx="${qIdx}" rows="2" placeholder="Ví dụ (mỗi dòng 1 câu đúng khác):&#10;今天 / 我 / 去 / 学校&#10;今天我去学校" style="font-size: 13.5px; font-family: 'PingFang SC', 'Microsoft YaHei', sans-serif;">${esc(altSentences.join('\n'))}</textarea>
          </div>
        `;
      }

      case 'translation': {
        const dir = qp.direction || 'vi_to_zh';
        const accepted = Array.isArray(ap.accepted_answers) && ap.accepted_answers.length ? ap.accepted_answers : [''];
        return `
          <div class="form-group" style="margin-bottom: 10px;">
            <label class="form-label" style="font-size: 12.5px;">🌐 Chiều dịch</label>
            <select class="form-control lr-ed-trans-dir" data-qidx="${qIdx}" style="max-width: 260px;">
              <option value="vi_to_zh" ${dir === 'vi_to_zh' ? 'selected' : ''}>Việt → Trung (Chữ Hán)</option>
              <option value="zh_to_vi" ${dir === 'zh_to_vi' ? 'selected' : ''}>Trung → Việt</option>
            </select>
          </div>
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; flex-wrap: wrap; gap: 6px;">
            <span style="font-size: 12.5px; font-weight: 700;">Các đáp án dịch mẫu chấp nhận được * (Enter để xuống dòng nếu dịch nhiều câu)</span>
            <button type="button" class="btn btn-outline btn-sm lr-ed-add-trans-ans" data-qidx="${qIdx}" style="font-size: 12px; padding: 2px 8px;">➕ Thêm phương án dịch</button>
          </div>
          <div style="display: flex; flex-direction: column; gap: 6px;">
            ${accepted.map((ans, aIdx) => `
              <div style="display: flex; gap: 6px; align-items: flex-start;">
                <textarea class="form-control lr-ed-trans-ans-inp" data-qidx="${qIdx}" data-aidx="${aIdx}" rows="2" placeholder="Phương án dịch đúng #${aIdx + 1} (Enter để xuống dòng)..." style="resize: vertical; line-height: 1.45;">${esc(ans)}</textarea>
                ${accepted.length > 1 ? `<button type="button" class="btn btn-outline btn-sm lr-ed-del-trans-ans" data-qidx="${qIdx}" data-aidx="${aIdx}" style="color: var(--danger); min-height: 36px; flex-shrink: 0;">×</button>` : ''}
              </div>
            `).join('')}
          </div>
        `;
      }

      case 'short_essay': {
        const kwArr = Array.isArray(ap.keywords) ? ap.keywords : [];
        return `
          <div class="form-group" style="margin-bottom: 10px;">
            <label class="form-label" style="font-size: 12.5px;">📘 Đáp án mẫu / Gợi ý chuẩn để học viên đối chiếu *</label>
            <textarea class="form-control lr-ed-essay-sample" data-qidx="${qIdx}" rows="3" placeholder="Nhập câu trả lời mẫu hoặc dàn ý ngắn gọn...">${esc(ap.sample_answer || '')}</textarea>
          </div>
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px;">
            <div class="form-group" style="margin: 0;">
              <label class="form-label" style="font-size: 12px; color: var(--text-muted);">Gợi ý viết câu (tuỳ chọn)</label>
              <input type="text" class="form-control lr-ed-essay-hint" data-qidx="${qIdx}" value="${esc(qp.hint || '')}" placeholder="Ví dụ: Dùng từ nối 因为...所以...">
            </div>
            <div class="form-group" style="margin: 0;">
              <label class="form-label" style="font-size: 12px; color: var(--text-muted);">Từ khóa gợi ý (ngăn cách bằng dấu ; hoặc |)</label>
              <input type="text" class="form-control lr-ed-essay-kw" data-qidx="${qIdx}" value="${esc(kwArr.join(' | '))}" placeholder="Ví dụ: 因为 | 所以 | 明天">
            </div>
          </div>
        `;
      }

      case 'listening': {
        const lmode = qp.listening_mode === 'fill_blank' ? 'fill_blank' : 'mcq_single';
        const src = qp.audio_source || 'tts';
        const opts = Array.isArray(qp.options) ? qp.options : [
          { id: 'A', text: '' }, { id: 'B', text: '' }, { id: 'C', text: '' }, { id: 'D', text: '' }
        ];
        const corrId = ap.correct_option_id || (opts[0] ? opts[0].id : 'A');
        const audioPath = shared.safeStr(qp.audio_path, '');
        const audioUrl = shared.safeStr(qp.audio_url, '');
        const cachedAudioUrl = audioPreviewUrlCache.get(audioPath) || '';

        return `
          <div class="lr-ed-listening-cfg">
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; margin-bottom: 10px;">
              <div>
                <label class="form-label" style="font-size: 12px;">Kiểu câu hỏi Nghe</label>
                <select class="form-control lr-ed-listen-mode" data-qidx="${qIdx}">
                  <option value="mcq_single" ${lmode === 'mcq_single' ? 'selected' : ''}>🔘 Nghe & chọn đáp án đúng</option>
                  <option value="fill_blank" ${lmode === 'fill_blank' ? 'selected' : ''}>✍️ Nghe & điền đáp án</option>
                </select>
              </div>
              <div>
                <label class="form-label" style="font-size: 12px;">Nguồn âm thanh</label>
                <select class="form-control lr-ed-listen-src" data-qidx="${qIdx}">
                  <option value="tts" ${src === 'tts' ? 'selected' : ''}>🗣️ Văn bản TTS (Đọc zh-CN)</option>
                  <option value="upload" ${src === 'upload' ? 'selected' : ''}>📁 Tải file audio lên (.mp3, .m4a...)</option>
                  <option value="url" ${src === 'url' ? 'selected' : ''}>🔗 Dán link file audio (URL)</option>
                </select>
              </div>
            </div>

            ${src === 'tts' ? `
              <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 10px;">
                <input type="text" class="form-control lr-ed-listen-tts" data-qidx="${qIdx}" value="${esc(qp.tts_text || '')}" placeholder="Nhập chữ Hán để hệ thống đọc (ví dụ: 今天天气很好)" style="flex: 1; min-width: 220px;">
                <select class="form-control lr-ed-listen-rate" data-qidx="${qIdx}" style="width: 115px;">
                  <option value="0.7" ${Number(qp.tts_rate) === 0.7 ? 'selected' : ''}>0.7x Chậm</option>
                  <option value="0.9" ${(!qp.tts_rate || Number(qp.tts_rate) === 0.9) ? 'selected' : ''}>0.9x Chuẩn</option>
                  <option value="1.0" ${Number(qp.tts_rate) === 1.0 ? 'selected' : ''}>1.0x Nhanh</option>
                </select>
                <button type="button" class="btn btn-outline btn-sm lr-ed-listen-test-tts" data-qidx="${qIdx}">🔊 Nghe thử</button>
              </div>
            ` : (src === 'upload' ? `
              <div style="padding: 10px; border: 1px dashed var(--border-color); border-radius: 8px; margin-bottom: 10px; background: var(--bg-card);">
                <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                  <input type="file" accept="audio/*" class="lr-ed-listen-file" data-qidx="${qIdx}" style="font-size: 12.5px; max-width: 100%;">
                  <span class="lr-ed-upload-status" data-qidx="${qIdx}" style="font-size: 12px; color: var(--text-muted);">
                    ${audioPath ? '✅ Đã có file audio trên Storage' : 'Chọn file .mp3, .m4a, .wav (≤ 15MB)'}
                  </span>
                </div>
                ${audioPath ? `
                  <div style="margin-top: 8px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                    <audio class="lr-ed-audio-preview" data-path="${esc(audioPath)}" controls preload="metadata" ${cachedAudioUrl ? `src="${esc(cachedAudioUrl)}"` : ''} style="height: 36px; max-width: 100%;"></audio>
                    <button type="button" class="btn btn-outline btn-sm lr-ed-listen-del-file" data-qidx="${qIdx}" style="color: var(--danger); font-size: 12px;">🗑️ Gỡ file</button>
                  </div>
                ` : ''}
              </div>
            ` : `
              <div style="display: flex; gap: 8px; flex-direction: column; margin-bottom: 10px;">
                <input type="url" class="form-control lr-ed-listen-url" data-qidx="${qIdx}" value="${esc(audioUrl)}" placeholder="https://.../audio.mp3">
                ${audioUrl ? `<audio controls src="${esc(audioUrl)}" style="height: 36px; max-width: 100%;"></audio>` : ''}
              </div>
            `)}

            ${src !== 'tts' ? `
              <div class="form-group" style="margin-bottom: 10px;">
                <label class="form-label" style="font-size: 12px; color: var(--text-muted);">Lời thoại / Transcript (tuỳ chọn — hiện sau khi học viên kiểm tra)</label>
                <input type="text" class="form-control lr-ed-listen-transcript" data-qidx="${qIdx}" value="${esc(ap.transcript || '')}" placeholder="Nội dung chữ Hán của đoạn nghe...">
              </div>
            ` : ''}

            ${lmode === 'mcq_single' ? `
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; flex-wrap: wrap; gap: 6px;">
                <span style="font-size: 12.5px; font-weight: 700;">🔘 Các đáp án lựa chọn (chọn 1 đáp án đúng)</span>
                ${opts.length < 6 ? `<button type="button" class="btn btn-outline btn-sm lr-ed-add-opt" data-qidx="${qIdx}" style="font-size: 12px; padding: 2px 8px;">➕ Thêm lựa chọn</button>` : ''}
              </div>
              <div style="display: flex; flex-direction: column; gap: 7px;">
                ${opts.map((opt, oIdx) => {
                  const oid = opt.id || String.fromCharCode(65 + oIdx);
                  return `
                    <div class="lr-ed-opt-row">
                      <label class="lr-ed-corr-toggle">
                        <input type="radio" name="lr-corr-${qIdx}" class="lr-ed-opt-corr" data-qidx="${qIdx}" data-oid="${esc(oid)}" ${corrId === oid ? 'checked' : ''}>
                        <span class="lr-ed-opt-letter">${esc(oid)}</span>
                      </label>
                      <input type="text" class="form-control lr-ed-opt-text" data-qidx="${qIdx}" data-oidx="${oIdx}" value="${esc(opt.text)}" placeholder="Lựa chọn ${esc(oid)}...">
                      ${opts.length > 2 ? `<button type="button" class="btn btn-outline btn-sm lr-ed-del-opt" data-qidx="${qIdx}" data-oidx="${oIdx}" style="color: var(--danger);">×</button>` : ''}
                    </div>
                  `;
                }).join('')}
              </div>
            ` : `
              <div class="lr-ed-blanks-subbox" data-qidx="${qIdx}">
                ${buildFillBlankSubHtml(q, qIdx, true)}
              </div>
            `}
          </div>
        `;
      }

      default:
        return '';
    }
  }

  function buildFillBlankSubHtml(q, qIdx, allowZeroMarkers = false) {
    const shared = S();
    const esc = shared.escapeHtml;
    const qp = q.question_payload || {};
    const ap = q.answer_payload || {};
    const detected = shared.countBlankMarkers(q.prompt_text);
    const blankCount = allowZeroMarkers ? Math.max(1, detected) : detected;

    if (!allowZeroMarkers && detected === 0) {
      return `
        <div class="alert alert-warning show" style="margin: 0; font-size: 12.5px;">
          ⚠️ Hãy chèn ít nhất một cụm <code>___</code> (3 dấu gạch dưới) vào ô Đề bài phía trên để đánh dấu chỗ trống!
        </div>
      `;
    }

    const blanks = Array.isArray(ap.blanks) ? ap.blanks : [];
    const bankText = Array.isArray(qp.word_bank) ? qp.word_bank.join(' | ') : '';
    const inputMode = qp.input_mode || 'typing';

    const blankCards = Array.from({ length: blankCount }).map((_, bIdx) => {
      const bObj = blanks[bIdx] || { index: bIdx, accepted: [''] };
      const acc = (Array.isArray(bObj.accepted) && bObj.accepted.length) ? bObj.accepted : [''];
      return `
        <div class="lr-ed-blank-item">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px; gap: 6px;">
            <span style="font-size: 12px; font-weight: 700; color: var(--primary);">Đáp án đúng cho chỗ trống #${bIdx + 1}</span>
            <button type="button" class="btn btn-outline btn-sm lr-ed-add-blank-acc" data-qidx="${qIdx}" data-bidx="${bIdx}" style="font-size: 11px; padding: 2px 7px;">➕ Thêm đáp án phụ</button>
          </div>
          <div style="display: flex; flex-direction: column; gap: 5px;">
            ${acc.map((val, aIdx) => `
              <div style="display: flex; gap: 6px; align-items: center;">
                <input type="text" class="form-control lr-ed-blank-acc-inp" data-qidx="${qIdx}" data-bidx="${bIdx}" data-aidx="${aIdx}" value="${esc(val)}" placeholder="Đáp án chấp nhận #${aIdx + 1}...">
                ${acc.length > 1 ? `<button type="button" class="btn btn-outline btn-sm lr-ed-del-blank-acc" data-qidx="${qIdx}" data-bidx="${bIdx}" data-aidx="${aIdx}" style="color: var(--danger);">×</button>` : ''}
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }).join('');

    return `
      <div style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px;">
        ${blankCards}
      </div>
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 10px; margin-bottom: 8px;">
        <div>
          <label class="form-label" style="font-size: 12px;">Cách học viên trả lời</label>
          <select class="form-control lr-ed-fb-mode" data-qidx="${qIdx}">
            <option value="typing" ${inputMode === 'typing' ? 'selected' : ''}>⌨️ Tự gõ đáp án</option>
            <option value="word_bank" ${inputMode === 'word_bank' ? 'selected' : ''}>🧩 Chọn từ ngân hàng từ</option>
            <option value="both" ${inputMode === 'both' ? 'selected' : ''}>🔀 Cả gõ và gợi ý ngân hàng từ</option>
          </select>
        </div>
        <div>
          <label class="form-label" style="font-size: 12px;">Từ gợi ý / gây nhiễu (ngăn cách bằng |)</label>
          <input type="text" class="form-control lr-ed-fb-bank" data-qidx="${qIdx}" value="${esc(bankText)}" placeholder="Ví dụ: 喜欢 | 讨厌 | 觉得">
        </div>
      </div>
      <div style="display: flex; gap: 14px; flex-wrap: wrap; font-size: 12.5px; color: var(--text-muted);">
        <label style="display: inline-flex; align-items: center; gap: 5px; cursor: pointer;">
          <input type="checkbox" class="lr-ed-fb-opt" data-qidx="${qIdx}" data-key="ignore_case" ${qp.ignore_case !== false ? 'checked' : ''}> Không phân biệt HOA/thường
        </label>
        <label style="display: inline-flex; align-items: center; gap: 5px; cursor: pointer;">
          <input type="checkbox" class="lr-ed-fb-opt" data-qidx="${qIdx}" data-key="ignore_pinyin_tones" ${qp.ignore_pinyin_tones ? 'checked' : ''}> Bỏ qua thanh điệu Pinyin
        </label>
        <label style="display: inline-flex; align-items: center; gap: 5px; cursor: pointer;">
          <input type="checkbox" class="lr-ed-fb-opt" data-qidx="${qIdx}" data-key="ignore_extra_spaces" ${qp.ignore_extra_spaces !== false ? 'checked' : ''}> Bỏ khoảng trắng thừa
        </label>
      </div>
    `;
  }

  function syncFillBlankBoxOnly(qIdx) {
    const q = state.questions[qIdx];
    if (!q) return;
    const box = document.querySelector(`.lr-ed-blanks-subbox[data-qidx="${qIdx}"]`);
    if (!box) return;
    const allowZero = q.question_type === 'listening';
    box.innerHTML = buildFillBlankSubHtml(q, qIdx, allowZero);
    bindFillBlankBoxEvents(box);
  }

  async function hydrateAudioPreviews() {
    const audioEls = document.querySelectorAll('#lr-editor-questions-list .lr-ed-audio-preview[data-path]');
    for (const aEl of audioEls) {
      const p = aEl.dataset.path;
      if (!p || aEl.getAttribute('src')) continue;
      if (audioPreviewUrlCache.has(p)) {
        aEl.src = audioPreviewUrlCache.get(p);
        continue;
      }
      if (window.Admin && typeof window.Admin.getLessonReviewAudioUrl === 'function') {
        try {
          const url = await window.Admin.getLessonReviewAudioUrl(p);
          if (url) {
            audioPreviewUrlCache.set(p, url);
            aEl.src = url;
          }
        } catch (_) {}
      }
    }
  }

  function bindFillBlankBoxEvents(container) {
    container.querySelectorAll('.lr-ed-blank-acc-inp').forEach(inp => {
      inp.addEventListener('input', () => {
        const q = state.questions[parseInt(inp.dataset.qidx, 10)];
        if (!q) return;
        const bIdx = parseInt(inp.dataset.bidx, 10);
        const aIdx = parseInt(inp.dataset.aidx, 10);
        if (!Array.isArray(q.answer_payload.blanks)) q.answer_payload.blanks = [];
        while (q.answer_payload.blanks.length <= bIdx) {
          q.answer_payload.blanks.push({ index: q.answer_payload.blanks.length, accepted: [''] });
        }
        q.answer_payload.blanks[bIdx].accepted[aIdx] = inp.value;
        setDirty(true);
      });
    });

    container.querySelectorAll('.lr-ed-add-blank-acc').forEach(btn => {
      btn.addEventListener('click', () => {
        const qIdx = parseInt(btn.dataset.qidx, 10);
        const bIdx = parseInt(btn.dataset.bidx, 10);
        const q = state.questions[qIdx];
        if (!q) return;
        if (!Array.isArray(q.answer_payload.blanks)) q.answer_payload.blanks = [];
        while (q.answer_payload.blanks.length <= bIdx) {
          q.answer_payload.blanks.push({ index: q.answer_payload.blanks.length, accepted: [''] });
        }
        q.answer_payload.blanks[bIdx].accepted.push('');
        setDirty(true);
        syncFillBlankBoxOnly(qIdx);
      });
    });

    container.querySelectorAll('.lr-ed-del-blank-acc').forEach(btn => {
      btn.addEventListener('click', () => {
        const qIdx = parseInt(btn.dataset.qidx, 10);
        const bIdx = parseInt(btn.dataset.bidx, 10);
        const aIdx = parseInt(btn.dataset.aidx, 10);
        const q = state.questions[qIdx];
        if (!q || !q.answer_payload.blanks || !q.answer_payload.blanks[bIdx]) return;
        q.answer_payload.blanks[bIdx].accepted.splice(aIdx, 1);
        setDirty(true);
        syncFillBlankBoxOnly(qIdx);
      });
    });

    container.querySelectorAll('.lr-ed-fb-mode').forEach(sel => {
      sel.addEventListener('change', () => {
        const q = state.questions[parseInt(sel.dataset.qidx, 10)];
        if (q) { q.question_payload.input_mode = sel.value; setDirty(true); }
      });
    });

    container.querySelectorAll('.lr-ed-fb-bank').forEach(inp => {
      inp.addEventListener('input', () => {
        const q = state.questions[parseInt(inp.dataset.qidx, 10)];
        if (q) {
          q.question_payload.word_bank = inp.value.split(/[|;]+/).map(x => x.trim()).filter(Boolean);
          setDirty(true);
        }
      });
    });

    container.querySelectorAll('.lr-ed-fb-opt').forEach(chk => {
      chk.addEventListener('change', () => {
        const q = state.questions[parseInt(chk.dataset.qidx, 10)];
        if (q) {
          q.question_payload[chk.dataset.key] = chk.checked;
          setDirty(true);
        }
      });
    });
  }

  function bindQuestionListEvents() {
    const listEl = el('lr-editor-questions-list');
    if (!listEl) return;
    const shared = S();

    // Common header controls
    listEl.querySelectorAll('.lr-ed-type-select').forEach(sel => {
      sel.addEventListener('change', () => {
        const qIdx = parseInt(sel.dataset.qidx, 10);
        const oldQ = state.questions[qIdx];
        if (!oldQ) return;
        const nextType = sel.value;
        const fresh = shared.createEmptyQuestion(nextType);
        fresh.id = oldQ.id;
        fresh.prompt_text = oldQ.prompt_text;
        fresh.reward_xp = oldQ.reward_xp;
        fresh.explanation = oldQ.explanation;
        if (
          (oldQ.question_type === 'mcq_single' || oldQ.question_type === 'mcq_multi') &&
          (nextType === 'mcq_single' || nextType === 'mcq_multi') &&
          oldQ.question_payload && Array.isArray(oldQ.question_payload.options) && oldQ.question_payload.options.length >= 2
        ) {
          fresh.question_payload.options = JSON.parse(JSON.stringify(oldQ.question_payload.options));
          if (nextType === 'mcq_multi' && oldQ.answer_payload && oldQ.answer_payload.correct_option_id) {
            fresh.answer_payload.correct_option_ids = [oldQ.answer_payload.correct_option_id];
          } else if (nextType === 'mcq_single' && oldQ.answer_payload && Array.isArray(oldQ.answer_payload.correct_option_ids) && oldQ.answer_payload.correct_option_ids[0]) {
            fresh.answer_payload.correct_option_id = oldQ.answer_payload.correct_option_ids[0];
          }
        }
        state.questions[qIdx] = fresh;
        setDirty(true);
        renderAllQuestionCards();
      });
    });

    listEl.querySelectorAll('.lr-ed-xp-input').forEach(inp => {
      inp.addEventListener('input', () => {
        const q = state.questions[parseInt(inp.dataset.qidx, 10)];
        if (q) {
          const val = parseInt(inp.value, 10);
          q.reward_xp = Number.isFinite(val) ? Math.max(0, Math.min(500, val)) : 0;
          setDirty(true);
        }
      });
    });

    listEl.querySelectorAll('.lr-ed-move').forEach(btn => {
      btn.addEventListener('click', () => {
        const qIdx = parseInt(btn.dataset.qidx, 10);
        const dir = parseInt(btn.dataset.dir, 10);
        const target = qIdx + dir;
        if (target < 0 || target >= state.questions.length) return;
        const tmp = state.questions[qIdx];
        state.questions[qIdx] = state.questions[target];
        state.questions[target] = tmp;
        setDirty(true);
        renderSpecificQuestionCard(target);
      });
    });

    listEl.querySelectorAll('.lr-ed-dup').forEach(btn => {
      btn.addEventListener('click', () => {
        const qIdx = parseInt(btn.dataset.qidx, 10);
        const src = state.questions[qIdx];
        if (!src || state.questions.length >= shared.MAX_QUESTIONS) return;
        const clone = JSON.parse(JSON.stringify(src));
        clone.id = null;
        state.questions.splice(qIdx + 1, 0, clone);
        setDirty(true);
        renderSpecificQuestionCard(qIdx + 1);
      });
    });

    listEl.querySelectorAll('.lr-ed-toggle-collapse').forEach(btn => {
      btn.addEventListener('click', () => {
        const qIdx = parseInt(btn.dataset.qidx, 10);
        const q = state.questions[qIdx];
        if (!q) return;
        if (state.collapsedSet.has(q)) state.collapsedSet.delete(q);
        else state.collapsedSet.add(q);
        renderAllQuestionCards();
      });
    });

    listEl.querySelectorAll('.lr-ed-del').forEach(btn => {
      btn.addEventListener('click', () => {
        const qIdx = parseInt(btn.dataset.qidx, 10);
        if (!confirm(`Xóa Câu ${qIdx + 1}?`)) return;
        state.questions.splice(qIdx, 1);
        setDirty(true);
        renderAllQuestionCards();
      });
    });

    // Prompt & explanation
    listEl.querySelectorAll('.lr-ed-prompt').forEach(ta => {
      ta.addEventListener('input', () => {
        const qIdx = parseInt(ta.dataset.qidx, 10);
        const q = state.questions[qIdx];
        if (!q) return;
        q.prompt_text = ta.value;
        setDirty(true);
        if (q.question_type === 'fill_blank' || (q.question_type === 'listening' && q.question_payload.listening_mode === 'fill_blank')) {
          syncFillBlankBoxOnly(qIdx);
        }
      });
    });

    listEl.querySelectorAll('.lr-ed-insert-blank').forEach(btn => {
      btn.addEventListener('click', () => {
        const qIdx = parseInt(btn.dataset.qidx, 10);
        const q = state.questions[qIdx];
        const ta = listEl.querySelector(`.lr-ed-prompt[data-qidx="${qIdx}"]`);
        if (!q || !ta) return;
        const start = ta.selectionStart ?? ta.value.length;
        const end = ta.selectionEnd ?? ta.value.length;
        const nextVal = ta.value.slice(0, start) + '___' + ta.value.slice(end);
        ta.value = nextVal;
        q.prompt_text = nextVal;
        ta.focus();
        ta.setSelectionRange(start + 3, start + 3);
        setDirty(true);
        syncFillBlankBoxOnly(qIdx);
      });
    });

    listEl.querySelectorAll('.lr-ed-explanation').forEach(ta => {
      ta.addEventListener('input', () => {
        const q = state.questions[parseInt(ta.dataset.qidx, 10)];
        if (q) { q.explanation = ta.value; setDirty(true); }
      });
    });
    if (window.Admin && typeof window.Admin.attachMultilineNoteFields === 'function') {
      window.Admin.attachMultilineNoteFields(listEl, { maxLen: 2000 });
      const lrDesc = el('lr-ed-desc');
      if (lrDesc && lrDesc.parentNode) {
        window.Admin.attachMultilineNoteFields(lrDesc.parentNode, { maxLen: 2000 });
      }
    }

    // MCQ Single & Multi & Listening MCQ options
    listEl.querySelectorAll('.lr-ed-opt-corr').forEach(inp => {
      inp.addEventListener('change', () => {
        const qIdx = parseInt(inp.dataset.qidx, 10);
        const q = state.questions[qIdx];
        if (!q) return;
        const oid = inp.dataset.oid;
        if (q.question_type === 'mcq_multi') {
          const set = new Set(Array.isArray(q.answer_payload.correct_option_ids) ? q.answer_payload.correct_option_ids : []);
          if (inp.checked) set.add(oid);
          else set.delete(oid);
          q.answer_payload.correct_option_ids = Array.from(set);
        } else {
          if (inp.checked) q.answer_payload.correct_option_id = oid;
        }
        setDirty(true);
      });
    });

    listEl.querySelectorAll('.lr-ed-opt-text').forEach(inp => {
      inp.addEventListener('input', () => {
        const q = state.questions[parseInt(inp.dataset.qidx, 10)];
        const oIdx = parseInt(inp.dataset.oidx, 10);
        if (q && q.question_payload.options && q.question_payload.options[oIdx]) {
          q.question_payload.options[oIdx].text = inp.value;
          setDirty(true);
        }
      });
    });

    listEl.querySelectorAll('.lr-ed-add-opt').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = state.questions[parseInt(btn.dataset.qidx, 10)];
        if (!q) return;
        if (!Array.isArray(q.question_payload.options)) q.question_payload.options = [];
        if (q.question_payload.options.length >= 6) return;
        const usedIds = new Set(q.question_payload.options.map(o => o.id));
        const nextId = ['A', 'B', 'C', 'D', 'E', 'F'].find(ch => !usedIds.has(ch)) || String.fromCharCode(65 + q.question_payload.options.length);
        q.question_payload.options.push({ id: nextId, text: '' });
        setDirty(true);
        renderAllQuestionCards();
      });
    });

    listEl.querySelectorAll('.lr-ed-del-opt').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = state.questions[parseInt(btn.dataset.qidx, 10)];
        const oIdx = parseInt(btn.dataset.oidx, 10);
        if (!q || !Array.isArray(q.question_payload.options) || q.question_payload.options.length <= 2) return;
        const removed = q.question_payload.options.splice(oIdx, 1)[0];
        if (removed) {
          if (q.answer_payload.correct_option_id === removed.id) {
            q.answer_payload.correct_option_id = q.question_payload.options[0] ? q.question_payload.options[0].id : '';
          }
          if (Array.isArray(q.answer_payload.correct_option_ids)) {
            q.answer_payload.correct_option_ids = q.answer_payload.correct_option_ids.filter(id => id !== removed.id);
          }
        }
        setDirty(true);
        renderAllQuestionCards();
      });
    });

    // True / False
    listEl.querySelectorAll('.lr-ed-tf-pick').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = state.questions[parseInt(btn.dataset.qidx, 10)];
        if (q) {
          q.answer_payload.correct_boolean = (btn.dataset.val === 'true');
          setDirty(true);
          renderAllQuestionCards();
        }
      });
    });

    // Fill blank boxes
    listEl.querySelectorAll('.lr-ed-blanks-subbox').forEach(box => bindFillBlankBoxEvents(box));

    // Matching
    listEl.querySelectorAll('.lr-ed-pair-left').forEach(inp => {
      inp.addEventListener('input', () => {
        const q = state.questions[parseInt(inp.dataset.qidx, 10)];
        const pIdx = parseInt(inp.dataset.pidx, 10);
        if (q && q.answer_payload.pairs && q.answer_payload.pairs[pIdx]) {
          q.answer_payload.pairs[pIdx].left_text = inp.value;
          setDirty(true);
        }
      });
    });
    listEl.querySelectorAll('.lr-ed-pair-right').forEach(inp => {
      inp.addEventListener('input', () => {
        const q = state.questions[parseInt(inp.dataset.qidx, 10)];
        const pIdx = parseInt(inp.dataset.pidx, 10);
        if (q && q.answer_payload.pairs && q.answer_payload.pairs[pIdx]) {
          q.answer_payload.pairs[pIdx].right_text = inp.value;
          setDirty(true);
        }
      });
    });
    listEl.querySelectorAll('.lr-ed-add-pair').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = state.questions[parseInt(btn.dataset.qidx, 10)];
        if (!q) return;
        if (!Array.isArray(q.answer_payload.pairs)) q.answer_payload.pairs = [];
        if (q.answer_payload.pairs.length >= 12) return;
        const n = q.answer_payload.pairs.length + 1;
        q.answer_payload.pairs.push({ left_id: `L${n}`, right_id: `R${n}`, left_text: '', right_text: '' });
        setDirty(true);
        renderAllQuestionCards();
      });
    });
    listEl.querySelectorAll('.lr-ed-del-pair').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = state.questions[parseInt(btn.dataset.qidx, 10)];
        const pIdx = parseInt(btn.dataset.pidx, 10);
        if (q && q.answer_payload.pairs && q.answer_payload.pairs.length > 2) {
          q.answer_payload.pairs.splice(pIdx, 1);
          setDirty(true);
          renderAllQuestionCards();
        }
      });
    });

    // Ordering
    listEl.querySelectorAll('.lr-ed-order-text').forEach(inp => {
      inp.addEventListener('input', () => {
        const q = state.questions[parseInt(inp.dataset.qidx, 10)];
        const iIdx = parseInt(inp.dataset.iidx, 10);
        if (q && q.answer_payload.items && q.answer_payload.items[iIdx]) {
          q.answer_payload.items[iIdx].text = inp.value;
          setDirty(true);
        }
      });
    });
    listEl.querySelectorAll('.lr-ed-order-step').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = state.questions[parseInt(btn.dataset.qidx, 10)];
        const iIdx = parseInt(btn.dataset.iidx, 10);
        const dir = parseInt(btn.dataset.dir, 10);
        if (!q || !Array.isArray(q.answer_payload.items)) return;
        const target = iIdx + dir;
        if (target < 0 || target >= q.answer_payload.items.length) return;
        const tmp = q.answer_payload.items[iIdx];
        q.answer_payload.items[iIdx] = q.answer_payload.items[target];
        q.answer_payload.items[target] = tmp;
        setDirty(true);
        renderAllQuestionCards();
      });
    });
    listEl.querySelectorAll('.lr-ed-add-order-item').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = state.questions[parseInt(btn.dataset.qidx, 10)];
        if (!q) return;
        if (!Array.isArray(q.answer_payload.items)) q.answer_payload.items = [];
        if (q.answer_payload.items.length >= 12) return;
        q.answer_payload.items.push({ id: `O${q.answer_payload.items.length + 1}`, text: '' });
        setDirty(true);
        renderAllQuestionCards();
      });
    });
    listEl.querySelectorAll('.lr-ed-del-order-item').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = state.questions[parseInt(btn.dataset.qidx, 10)];
        const iIdx = parseInt(btn.dataset.iidx, 10);
        if (q && q.answer_payload.items && q.answer_payload.items.length > 2) {
          q.answer_payload.items.splice(iIdx, 1);
          setDirty(true);
          renderAllQuestionCards();
        }
      });
    });

    // Word Order
    listEl.querySelectorAll('.lr-ed-wo-sentence').forEach(inp => {
      inp.addEventListener('input', () => {
        const q = state.questions[parseInt(inp.dataset.qidx, 10)];
        if (q) {
          if (!q.answer_payload) q.answer_payload = {};
          q.answer_payload.correct_sentence = inp.value;
          delete q.answer_payload.accepted_arrangements;
          setDirty(true);
        }
      });
    });
    listEl.querySelectorAll('.lr-ed-wo-split').forEach(btn => {
      btn.addEventListener('click', () => {
        const qIdx = parseInt(btn.dataset.qidx, 10);
        const q = state.questions[qIdx];
        if (!q) return;
        const parts = shared.autoSplitChineseTokens(q.answer_payload.correct_sentence || '');
        if (parts.length < 2) {
          showAlert('Hãy nhập câu tiếng Trung dài ít nhất 2 từ/chữ để tách mảnh!', 'warning');
          return;
        }
        q.answer_payload.tokens = parts.map((txt, idx) => ({ id: `T${idx + 1}`, text: txt }));
        delete q.answer_payload.accepted_arrangements;
        setDirty(true);
        renderAllQuestionCards();
      });
    });
    listEl.querySelectorAll('.lr-ed-wo-add-tok').forEach(btn => {
      btn.addEventListener('click', () => {
        const qIdx = parseInt(btn.dataset.qidx, 10);
        const kind = btn.dataset.kind;
        const q = state.questions[qIdx];
        if (!q) return;
        const inp = listEl.querySelector(kind === 'distractor' ? `.lr-ed-wo-new-dist[data-qidx="${qIdx}"]` : `.lr-ed-wo-new-tok[data-qidx="${qIdx}"]`);
        const txt = inp ? inp.value.trim() : '';
        if (!txt) return;
        if (!q.answer_payload) q.answer_payload = {};
        if (kind === 'distractor') {
          if (!Array.isArray(q.answer_payload.distractor_tokens)) q.answer_payload.distractor_tokens = [];
          q.answer_payload.distractor_tokens.push({ id: shared.uid('D'), text: txt });
        } else {
          if (!Array.isArray(q.answer_payload.tokens)) q.answer_payload.tokens = [];
          q.answer_payload.tokens.push({ id: shared.uid('T'), text: txt });
        }
        delete q.answer_payload.accepted_arrangements;
        setDirty(true);
        renderAllQuestionCards();
      });
    });
    listEl.querySelectorAll('.lr-ed-wo-del-tok').forEach(btn => {
      btn.addEventListener('click', () => {
        const qIdx = parseInt(btn.dataset.qidx, 10);
        const kind = btn.dataset.kind;
        const tIdx = parseInt(btn.dataset.tidx, 10);
        const q = state.questions[qIdx];
        if (!q) return;
        if (!q.answer_payload) q.answer_payload = {};
        if (kind === 'distractor' && Array.isArray(q.answer_payload.distractor_tokens)) {
          q.answer_payload.distractor_tokens.splice(tIdx, 1);
        } else if (Array.isArray(q.answer_payload.tokens)) {
          q.answer_payload.tokens.splice(tIdx, 1);
        }
        delete q.answer_payload.accepted_arrangements;
        setDirty(true);
        renderAllQuestionCards();
      });
    });
    listEl.querySelectorAll('.lr-ed-wo-alt-sentences').forEach(ta => {
      ta.addEventListener('input', () => {
        const q = state.questions[parseInt(ta.dataset.qidx, 10)];
        if (!q) return;
        if (!q.answer_payload) q.answer_payload = {};
        q.answer_payload.accepted_sentences = ta.value.split('\n').map(x => x.trim()).filter(Boolean);
        delete q.answer_payload.accepted_arrangements;
        setDirty(true);
      });
    });

    // Translation
    listEl.querySelectorAll('.lr-ed-trans-dir').forEach(sel => {
      sel.addEventListener('change', () => {
        const q = state.questions[parseInt(sel.dataset.qidx, 10)];
        if (q) { q.question_payload.direction = sel.value; setDirty(true); }
      });
    });
    listEl.querySelectorAll('.lr-ed-trans-ans-inp').forEach(inp => {
      inp.addEventListener('input', () => {
        const q = state.questions[parseInt(inp.dataset.qidx, 10)];
        const aIdx = parseInt(inp.dataset.aidx, 10);
        if (q && Array.isArray(q.answer_payload.accepted_answers)) {
          q.answer_payload.accepted_answers[aIdx] = inp.value;
          setDirty(true);
        }
      });
    });
    listEl.querySelectorAll('.lr-ed-add-trans-ans').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = state.questions[parseInt(btn.dataset.qidx, 10)];
        if (!q) return;
        if (!Array.isArray(q.answer_payload.accepted_answers)) q.answer_payload.accepted_answers = [''];
        q.answer_payload.accepted_answers.push('');
        setDirty(true);
        renderAllQuestionCards();
      });
    });
    listEl.querySelectorAll('.lr-ed-del-trans-ans').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = state.questions[parseInt(btn.dataset.qidx, 10)];
        const aIdx = parseInt(btn.dataset.aidx, 10);
        if (q && Array.isArray(q.answer_payload.accepted_answers) && q.answer_payload.accepted_answers.length > 1) {
          q.answer_payload.accepted_answers.splice(aIdx, 1);
          setDirty(true);
          renderAllQuestionCards();
        }
      });
    });

    // Short Essay
    listEl.querySelectorAll('.lr-ed-essay-sample').forEach(ta => {
      ta.addEventListener('input', () => {
        const q = state.questions[parseInt(ta.dataset.qidx, 10)];
        if (q) { q.answer_payload.sample_answer = ta.value; setDirty(true); }
      });
    });
    listEl.querySelectorAll('.lr-ed-essay-hint').forEach(inp => {
      inp.addEventListener('input', () => {
        const q = state.questions[parseInt(inp.dataset.qidx, 10)];
        if (q) { q.question_payload.hint = inp.value; setDirty(true); }
      });
    });
    listEl.querySelectorAll('.lr-ed-essay-kw').forEach(inp => {
      inp.addEventListener('input', () => {
        const q = state.questions[parseInt(inp.dataset.qidx, 10)];
        if (q) {
          q.answer_payload.keywords = inp.value.split(/[;|]+/).map(x => x.trim()).filter(Boolean);
          setDirty(true);
        }
      });
    });

    // Listening
    listEl.querySelectorAll('.lr-ed-listen-mode').forEach(sel => {
      sel.addEventListener('change', () => {
        const q = state.questions[parseInt(sel.dataset.qidx, 10)];
        if (!q) return;
        q.question_payload.listening_mode = sel.value;
        if (sel.value === 'mcq_single' && (!Array.isArray(q.question_payload.options) || q.question_payload.options.length < 2)) {
          q.question_payload.options = [
            { id: 'A', text: '' }, { id: 'B', text: '' }, { id: 'C', text: '' }, { id: 'D', text: '' }
          ];
          q.answer_payload.correct_option_id = 'A';
        } else if (sel.value === 'fill_blank' && (!Array.isArray(q.answer_payload.blanks) || q.answer_payload.blanks.length === 0)) {
          q.answer_payload.blanks = [{ index: 0, accepted: [''] }];
        }
        setDirty(true);
        renderAllQuestionCards();
      });
    });

    listEl.querySelectorAll('.lr-ed-listen-src').forEach(sel => {
      sel.addEventListener('change', () => {
        const q = state.questions[parseInt(sel.dataset.qidx, 10)];
        if (q) {
          q.question_payload.audio_source = sel.value;
          setDirty(true);
          renderAllQuestionCards();
        }
      });
    });

    listEl.querySelectorAll('.lr-ed-listen-tts').forEach(inp => {
      inp.addEventListener('input', () => {
        const q = state.questions[parseInt(inp.dataset.qidx, 10)];
        if (q) {
          q.question_payload.tts_text = inp.value;
          setDirty(true);
        }
      });
    });

    listEl.querySelectorAll('.lr-ed-listen-rate').forEach(sel => {
      sel.addEventListener('change', () => {
        const q = state.questions[parseInt(sel.dataset.qidx, 10)];
        if (q) { q.question_payload.tts_rate = parseFloat(sel.value) || 0.9; setDirty(true); }
      });
    });

    listEl.querySelectorAll('.lr-ed-listen-test-tts').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = state.questions[parseInt(btn.dataset.qidx, 10)];
        const txt = q && q.question_payload ? shared.safeStr(q.question_payload.tts_text).trim() : '';
        if (!txt) {
          showAlert('Hãy nhập văn bản tiếng Trung trước khi bấm Nghe thử TTS!', 'warning');
          return;
        }
        if (window.XP && typeof window.XP.speakChinese === 'function') {
          window.XP.speakChinese(txt, Number(q.question_payload.tts_rate) || 0.9);
        } else {
          showAlert('Trình duyệt chưa nạp module đọc tiếng Trung XP.', 'warning');
        }
      });
    });

    listEl.querySelectorAll('.lr-ed-listen-file').forEach(inp => {
      inp.addEventListener('change', async () => {
        const qIdx = parseInt(inp.dataset.qidx, 10);
        const q = state.questions[qIdx];
        const file = inp.files && inp.files[0];
        if (!q || !file || !state.lessonId) return;

        const stEl = listEl.querySelector(`.lr-ed-upload-status[data-qidx="${qIdx}"]`);
        if (stEl) stEl.textContent = '⏳ Đang tải file lên Supabase Storage...';
        inp.disabled = true;

        try {
          const uploaded = await window.Admin.uploadLessonReviewAudio(state.lessonId, file);
          q.question_payload.audio_source = 'upload';
          q.question_payload.audio_path = uploaded.path;
          setDirty(true);
          renderAllQuestionCards();
        } catch (err) {
          showAlert(shared.formatRpcError(err, 'Không tải được file âm thanh lên.'), 'danger');
          if (stEl) stEl.textContent = '❌ Tải file thất bại';
          inp.disabled = false;
        }
      });
    });

    listEl.querySelectorAll('.lr-ed-listen-del-file').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = state.questions[parseInt(btn.dataset.qidx, 10)];
        if (q) {
          q.question_payload.audio_path = '';
          setDirty(true);
          renderAllQuestionCards();
        }
      });
    });

    listEl.querySelectorAll('.lr-ed-listen-url').forEach(inp => {
      inp.addEventListener('input', () => {
        const q = state.questions[parseInt(inp.dataset.qidx, 10)];
        if (q) { q.question_payload.audio_url = inp.value.trim(); setDirty(true); }
      });
    });

    listEl.querySelectorAll('.lr-ed-listen-transcript').forEach(inp => {
      inp.addEventListener('input', () => {
        const q = state.questions[parseInt(inp.dataset.qidx, 10)];
        if (q) { q.answer_payload.transcript = inp.value; setDirty(true); }
      });
    });
  }

  function addQuestion(type) {
    const shared = S();
    if (!shared) return;
    if (state.questions.length >= shared.MAX_QUESTIONS) {
      showAlert(`Mỗi bài ôn chỉ tối đa ${shared.MAX_QUESTIONS} câu hỏi.`, 'warning');
      return;
    }
    showAlert('');
    state.questions.push(shared.createEmptyQuestion(type));
    setDirty(true);
    renderSpecificQuestionCard(state.questions.length - 1);
  }

  async function handleQuickGenerateFromVocabs() {
    const shared = S();
    const btn = el('lr-btn-quick-vocab');
    if (!state.lessonId || !shared || !btn) return;
    const orig = btn.innerHTML;
    try {
      btn.disabled = true;
      btn.textContent = '⏳ Đang đọc từ vựng...';
      const vocabs = await window.Admin.getLessonVocabularies(state.lessonId);
      if (!vocabs || vocabs.length < 2) {
        showAlert('Bài học cần có ít nhất 2 từ vựng trong mục "Từ vựng" để tạo nhanh câu hỏi.', 'warning');
        return;
      }
      const generated = shared.generateDraftQuestionsFromVocabs(vocabs);
      if (!generated.length) {
        showAlert('Chưa tạo được câu hỏi từ danh sách từ vựng hiện có.', 'warning');
        return;
      }
      if (state.questions.length + generated.length > shared.MAX_QUESTIONS) {
        showAlert(`Số câu sau khi tạo sẽ vượt quá giới hạn ${shared.MAX_QUESTIONS} câu.`, 'warning');
        return;
      }
      state.questions.push(...generated);
      setDirty(true);
      showAlert(`✨ Đã thêm nhanh ${generated.length} câu hỏi từ từ vựng bài học! Hãy kiểm tra và chỉnh sửa lại theo ý muốn.`, 'success');
      renderAllQuestionCards();
    } catch (err) {
      showAlert(shared.formatRpcError(err, 'Không tải được từ vựng bài học.'), 'danger');
    } finally {
      btn.disabled = false;
      btn.innerHTML = orig;
    }
  }

  function handleOpenPreview() {
    const shared = S();
    if (!shared) return;
    const prepared = shared.prepareQuestionsForSave(state.questions);
    if (prepared.length === 0) {
      showAlert('Hãy thêm ít nhất 1 câu hỏi trước khi xem trước giao diện học viên!', 'warning');
      return;
    }
    const check = shared.validateReviewBeforeSave({
      title: state.title || 'Bài ôn cuối bài',
      passScorePercent: state.passScorePercent,
      isPublished: false,
      questions: prepared
    });
    if (!check.valid) {
      if (Number.isInteger(check.questionIndex)) {
        state.collapsedSet.delete(state.questions[check.questionIndex]);
        renderSpecificQuestionCard(check.questionIndex);
      }
      showAlert(check.message, 'danger');
      return;
    }

    const previewModal = el('modal-lesson-review-preview');
    const previewTitle = el('lr-preview-modal-title');
    const previewRoot = el('lr-preview-stage-root');
    if (!previewModal || !previewRoot) return;

    if (previewTitle) previewTitle.textContent = `👁️ Xem trước: ${state.title || 'Bài ôn cuối bài'}`;
    const previewQuestions = shared.buildPreviewQuestions(prepared);
    const totalXp = prepared.reduce((acc, q) => acc + Number(q.reward_xp || 0), 0);

    shared.mountLessonReviewPlayer(previewRoot, {
      mode: 'preview',
      lessonId: state.lessonId,
      review: {
        title: state.title || 'Bài ôn cuối bài',
        description: state.description,
        pass_score_percent: state.passScorePercent,
        total_questions: previewQuestions.length,
        total_reward_xp: totalXp
      },
      questions: previewQuestions,
      resolveAudioUrl: path => window.Admin.getLessonReviewAudioUrl(path)
    });

    previewModal.classList.add('active');
  }

  async function handleSaveReview() {
    const shared = S();
    if (!shared || !state.lessonId || state.isSaving) return;

    const prepared = shared.prepareQuestionsForSave(state.questions);
    const check = shared.validateReviewBeforeSave({
      title: state.title,
      passScorePercent: state.passScorePercent,
      isPublished: state.isPublished,
      questions: prepared
    });

    if (!check.valid) {
      if (Number.isInteger(check.questionIndex) && state.questions[check.questionIndex]) {
        state.collapsedSet.delete(state.questions[check.questionIndex]);
        renderSpecificQuestionCard(check.questionIndex);
      }
      showAlert(check.message, 'danger');
      return;
    }

    const btnSave = el('lr-btn-save');
    const orig = btnSave ? btnSave.innerHTML : '💾 Lưu bài ôn';
    state.isSaving = true;
    if (btnSave) {
      btnSave.disabled = true;
      btnSave.textContent = '⏳ Đang lưu bài ôn...';
    }

    try {
      showAlert('');
      const res = await window.Admin.adminUpsertLessonReview({
        lessonId: state.lessonId,
        title: state.title.trim(),
        description: state.description,
        isPublished: state.isPublished,
        passScorePercent: state.passScorePercent,
        questions: prepared
      });

      // Đồng bộ lại ID thật từ server
      const fresh = await window.Admin.adminGetLessonReview(state.lessonId);
      state.questions = normalizeLoadedQuestions(fresh.questions);
      state.isDirty = false;
      renderAllQuestionCards();

      const msg = res && res.is_published
        ? `✅ Đã lưu và HIỂN THỊ bài ôn (${res.total_questions} câu · +${res.total_reward_xp} XP) trong Tab 5 của bài học!`
        : `💾 Đã lưu bản nháp bài ôn (${res ? res.total_questions : prepared.length} câu). Bật "Hiển thị bài ôn" khi bạn sẵn sàng mở cho học viên.`;
      showAlert(msg, 'success');

      if (typeof state.onSaved === 'function') {
        await state.onSaved(res);
      }
    } catch (err) {
      console.error('Lỗi lưu bài ôn cuối bài:', err);
      showAlert(shared.formatRpcError(err, 'Không lưu được bài ôn cuối bài.'), 'danger');
    } finally {
      state.isSaving = false;
      if (btnSave) {
        btnSave.disabled = false;
        btnSave.innerHTML = orig;
      }
    }
  }

  function bindGlobalModalControls() {
    if (modalBound) return;
    modalBound = true;

    const modalEditor = el('modal-lesson-review-editor');
    const modalPreview = el('modal-lesson-review-preview');

    document.querySelectorAll('[data-close="modal-lesson-review-editor"]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (state.isDirty && !confirm('Bạn có thay đổi chưa lưu trong Bài ôn cuối bài. Đóng hộp thoại này?')) {
          return;
        }
        if (modalEditor) modalEditor.classList.remove('active');
      });
    });

    document.querySelectorAll('[data-close="modal-lesson-review-preview"]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (modalPreview) modalPreview.classList.remove('active');
        const root = el('lr-preview-stage-root');
        if (root) root.innerHTML = '';
      });
    });

    const titleInp = el('lr-ed-title');
    if (titleInp) titleInp.addEventListener('input', () => { state.title = titleInp.value; setDirty(true); });

    const descInp = el('lr-ed-desc');
    if (descInp) descInp.addEventListener('input', () => { state.description = descInp.value; setDirty(true); });

    const passInp = el('lr-ed-pass');
    if (passInp) passInp.addEventListener('input', () => {
      state.passScorePercent = Math.max(0, Math.min(100, parseInt(passInp.value || '60', 10) || 0));
      setDirty(true);
    });

    const pubChk = el('lr-ed-published');
    if (pubChk) pubChk.addEventListener('change', () => {
      state.isPublished = pubChk.checked;
      setDirty(true);
    });

    const btnQuickVocab = el('lr-btn-quick-vocab');
    if (btnQuickVocab) btnQuickVocab.addEventListener('click', handleQuickGenerateFromVocabs);

    const btnPreview = el('lr-btn-preview');
    if (btnPreview) btnPreview.addEventListener('click', handleOpenPreview);

    const btnSave = el('lr-btn-save');
    if (btnSave) btnSave.addEventListener('click', handleSaveReview);

    // Quick add bar 10 types
    const quickAddBar = el('lr-quick-add-bar');
    if (quickAddBar && S()) {
      quickAddBar.innerHTML = S().QUESTION_TYPE_LIST.map(t => `
        <button type="button" class="btn btn-outline btn-sm lr-quick-add-btn" data-type="${t.key}" title="${S().escapeHtml(t.desc)}">
          ${t.icon} ${t.num}. ${t.shortLabel}
        </button>
      `).join('');

      quickAddBar.querySelectorAll('.lr-quick-add-btn').forEach(btn => {
        btn.addEventListener('click', () => addQuestion(btn.dataset.type));
      });
    }
  }

  async function openEditor(lessonId, { lesson = null, curriculumTitle = '', onSaved = null } = {}) {
    bindGlobalModalControls();
    const shared = S();
    const modal = el('modal-lesson-review-editor');
    const modalTitle = el('lr-modal-header-title');
    const modalMeta = el('lr-modal-header-meta');
    const listEl = el('lr-editor-questions-list');
    if (!modal || !shared) return;

    state.lessonId = lessonId;
    state.lesson = lesson;
    state.curriculumTitle = curriculumTitle;
    state.onSaved = onSaved;
    state.questions = [];
    state.isDirty = false;
    showAlert('');

    if (modalTitle) {
      modalTitle.textContent = lesson
        ? `📝 Bài ôn cuối Bài ${lesson.order_index}: ${lesson.title_zh}`
        : '📝 Soạn Bài Ôn Cuối Bài Học';
    }
    if (modalMeta) {
      modalMeta.textContent = lesson
        ? `${lesson.title_vi} · Giáo trình: ${curriculumTitle || ''} · Không giao lớp, không hạn nộp`
        : 'Gắn trực tiếp với bài học';
    }
    if (listEl) {
      listEl.innerHTML = '<div style="text-align:center; padding: 36px; color: var(--text-muted);">⏳ Đang tải nội dung bài ôn...</div>';
    }

    modal.classList.add('active');

    try {
      const data = await window.Admin.adminGetLessonReview(lessonId);
      const rev = data.review || {};
      const l = data.lesson || lesson || {};

      state.title = rev.title || `Bài ôn cuối Bài ${l.order_index || ''}: ${l.title_zh || ''}`.trim();
      state.description = shared.safeStr(rev.description, '');
      state.isPublished = Boolean(rev.is_published);
      state.passScorePercent = rev.pass_score_percent !== undefined ? rev.pass_score_percent : 60;
      state.questions = normalizeLoadedQuestions(data.questions);
      state.isDirty = false;

      if (el('lr-ed-title')) el('lr-ed-title').value = state.title;
      if (el('lr-ed-desc')) el('lr-ed-desc').value = state.description;
      if (el('lr-ed-pass')) el('lr-ed-pass').value = String(state.passScorePercent);
      if (el('lr-ed-published')) el('lr-ed-published').checked = state.isPublished;

      renderAllQuestionCards();
    } catch (err) {
      console.error('Lỗi tải trình soạn bài ôn:', err);
      showAlert(shared.formatRpcError(err, 'Không thể tải dữ liệu bài ôn cuối bài.'), 'danger');
      if (listEl) listEl.innerHTML = '';
    }
  }

  return {
    openEditor
  };
})();
