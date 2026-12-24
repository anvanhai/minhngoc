/**
 * MINH NGỌC HSK - QUẢN TRỊ VIÊN: CHẤM BÀI NÓI & GHI ÂM
 */

document.addEventListener('DOMContentLoaded', async function () {
  const pageAlert = document.getElementById('page-alert');
  const filterClass = document.getElementById('filter-class');
  const filterStatus = document.getElementById('filter-status');
  const btnRefreshGrading = document.getElementById('btn-refresh-grading');
  const gradingListContainer = document.getElementById('grading-list-container');
  const badgePendingCount = document.getElementById('badge-pending-count');
  const cardListenedMap = new Map();

  function showAlert(msg, type = 'danger') {
    if (!pageAlert) return;
    pageAlert.className = `alert alert-${type} show`;
    pageAlert.textContent = msg;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // 1. Kiểm tra xác thực quyền Admin / Giáo viên (bọc try/catch đảm bảo header không bị kẹt)
  let authData = null;
  try {
    authData = await window.Auth.requireAuth(['admin', 'teacher'], '../index.html');
    if (!authData) return;
    window.Auth.renderNavbarUserInfo(authData.profile);
  } catch (authErr) {
    console.error('Lỗi xác thực quyền truy cập trang chấm bài:', authErr);
    const displayNameEl = document.querySelector('.user-display-name');
    if (displayNameEl) displayNameEl.textContent = 'Chưa đăng nhập';
    if (gradingListContainer) {
      gradingListContainer.innerHTML = `
        <div class="card" style="text-align: center; padding: 36px 20px; color: var(--danger);">
          <div style="font-size: 32px; margin-bottom: 8px;">⚠️</div>
          <div style="font-weight: 700; font-size: 16px; margin-bottom: 6px;">Không thể xác thực quyền Quản trị / Giáo viên</div>
          <div style="font-size: 13px; color: var(--text-muted); margin-bottom: 16px;">${authErr.message || authErr}</div>
          <a href="../index.html" class="btn btn-primary btn-sm">Đăng nhập lại</a>
        </div>
      `;
    }
    return;
  }

  // 2. Nạp danh sách lớp học vào dropdown bộ lọc
  try {
    const classes = await window.Admin.getClasses();
    filterClass.innerHTML = '<option value="">-- Tất cả các lớp học --</option>' +
      (classes || []).map(c => `<option value="${c.id}">${c.name} (${c.level})</option>`).join('');

    // Đọc tham số URL (nếu dẫn từ trang chi tiết lớp sang)
    const urlParams = new URLSearchParams(window.location.search);
    const paramClass = urlParams.get('classId');
    const paramStatus = urlParams.get('status');
    if (paramClass) filterClass.value = paramClass;
    if (paramStatus) filterStatus.value = paramStatus;
  } catch (err) {
    console.warn('Lỗi nạp danh sách lớp học:', err);
  }

  // Hàm đếm số lượng bài chờ chấm chính xác từ DB
  async function updatePendingCount(classId) {
    try {
      const db = window.getDb ? window.getDb() : null;
      if (!db || !badgePendingCount) return;
      let query = db
        .from('recording_submissions')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'submitted');

      if (classId && classId !== 'all') {
        query = query.eq('class_id', classId);
      }
      const { count, error } = await query;
      if (!error && count !== null) {
        badgePendingCount.textContent = count;
      }
    } catch (e) {
      console.warn('Lỗi cập nhật số bài chờ chấm:', e);
    }
  }

  // 3. Tải và hiển thị danh sách bài ghi âm
  async function loadRecordings() {
    gradingListContainer.innerHTML = `
      <div style="text-align: center; padding: 48px; color: var(--text-muted);">
        <div style="font-size: 28px; margin-bottom: 8px;">⏳</div>
        <div>Đang tải danh sách bài tập ghi âm...</div>
      </div>
    `;

    // Bản đồ lưu danh sách nhiều file nhận xét giọng nói theo từng card
    const MAX_VOICE_FEEDBACKS = 10;
    const MAX_VOICE_BYTES = 5 * 1024 * 1024;
    const MAX_VOICE_SECONDS = 120;
    const ALLOWED_VOICE_EXTS = new Set(['mp3', 'm4a', 'mp4', 'wav', 'aac', 'ogg', 'webm']);
    const cardVoiceListMap = new Map();
    const cardOrigVoiceSigMap = new Map();
    const activeRecordersMap = new Map();
    const activeUploadAbortMap = new Map();
    const cardSessionOrphansMap = new Map();
    let localVoiceSeq = 0;

    function nextLocalVoiceId() {
      localVoiceSeq += 1;
      return `lv-${Date.now().toString(36)}-${localVoiceSeq}`;
    }

    function pickSupportedRecorderMime() {
      if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
        return '';
      }
      const candidates = [
        'audio/mp4',
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus'
      ];
      for (let i = 0; i < candidates.length; i++) {
        try {
          if (MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
        } catch (_) { /* ignore */ }
      }
      return '';
    }

    function isSafariRiskAudio(mime, name) {
      const m = String(mime || '').toLowerCase();
      const n = String(name || '').toLowerCase();
      return m.includes('ogg') || m.includes('webm') || n.endsWith('.ogg') || n.endsWith('.webm');
    }

    function getFileExtension(name) {
      const n = String(name || '').toLowerCase().trim();
      const idx = n.lastIndexOf('.');
      return idx >= 0 ? n.slice(idx + 1) : '';
    }

    function probeAudioDurationSec(blobOrFile) {
      return new Promise((resolve) => {
        if (!blobOrFile || typeof URL === 'undefined' || typeof Audio === 'undefined') {
          resolve(0);
          return;
        }
        let tempUrl = '';
        let done = false;
        const finish = (sec) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (tempUrl) {
            try { URL.revokeObjectURL(tempUrl); } catch (_) { /* ignore */ }
          }
          resolve(Number.isFinite(sec) && sec > 0 ? Math.round(sec) : 0);
        };
        const timer = setTimeout(() => finish(0), 3000);
        try {
          tempUrl = URL.createObjectURL(blobOrFile);
          const audio = new Audio();
          audio.preload = 'metadata';
          audio.onloadedmetadata = () => finish(audio.duration);
          audio.onerror = () => finish(0);
          audio.src = tempUrl;
        } catch (_) {
          finish(0);
        }
      });
    }

    function buildVoiceSignature(items) {
      return JSON.stringify((items || []).map((it, idx) => ({
        p: idx + 1,
        path: it.storage_path || it.localId,
        label: String(it.label || '').trim()
      })));
    }

    function formatDuration(sec) {
      const m = String(Math.floor(sec / 60)).padStart(2, '0');
      const s = String(sec % 60).padStart(2, '0');
      return `${m}:${s}`;
    }

    function escapeHtml(str) {
      return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function normTeacherNote(str) {
      return String(str == null ? '' : str).trim().replace(/\s+/g, ' ');
    }

    try {
      const classId = filterClass.value || null;
      const status = filterStatus.value || 'submitted';

      // Chạy song song: Lấy danh sách bài nộp và cập nhật số bài chờ chấm
      const [list] = await Promise.all([
        window.Admin.getRecordingsForGrading({ classId, status }),
        updatePendingCount(classId)
      ]);

      if (!list || list.length === 0) {
        const isFilterPending = (status === 'submitted');
        gradingListContainer.innerHTML = `
          <div class="card" style="text-align: center; padding: 48px 20px; color: var(--text-muted);">
            <div style="font-size: 36px; margin-bottom: 12px;">🎉</div>
            <div style="font-size: 16px; font-weight: 700; color: var(--text-main); margin-bottom: 6px;">
              ${isFilterPending ? 'Chưa có bài nộp nào cần chấm!' : 'Không có bài ghi âm nào theo bộ lọc hiện tại!'}
            </div>
            <div style="font-size: 13px;">
              ${isFilterPending ? 'Toàn bộ bài tập ghi âm của học sinh đã được chấm xong hoặc chưa có bài mới.' : 'Hãy chọn bộ lọc khác để xem lại các bài nộp.'}
            </div>
          </div>
        `;
        return;
      }

      const safeItems = Array.isArray(list) ? list : [];
      const validRecs = [];

      gradingListContainer.innerHTML = safeItems.map((rec, recIdx) => {
        try {
          if (!rec || typeof rec !== 'object' || !rec.id) {
            throw new Error(`Dữ liệu bài nộp không hợp lệ ở vị trí #${recIdx + 1}`);
          }
          const student = rec.student || {};
          const studentName = student.display_name || student.username || 'Học sinh';
          const studentUsername = student.username ? `@${student.username}` : '';
          const className = rec.class
            ? `${rec.class.name || 'Lớp học'}${rec.class.level ? ` (${rec.class.level})` : ''}`
            : 'Lớp học';
          const assignTitle = rec.assignment
            ? (rec.assignment.title || 'Bài tập ghi âm')
            : (rec.lesson ? `Bài ${rec.lesson.order_index || ''}: ${rec.lesson.title_zh || ''}` : 'Bài tập ghi âm');
          const rewardXp = rec.assignment ? (rec.assignment.reward_xp || 30) : 30;
          const submittedDate = rec.created_at
            ? (window.DateTimeVN
              ? window.DateTimeVN.formatDateTime(rec.created_at)
              : new Date(rec.created_at).toLocaleString('vi-VN'))
            : 'Chưa rõ';

          const isGraded = (rec.status === 'graded');
          const isLateRec = Boolean(
            rec.is_late
            || (rec.assignment && rec.assignment.due_date && rec.created_at && new Date(rec.created_at) > new Date(rec.assignment.due_date))
          );
          const latePenaltyPct = Number(rec.late_penalty_percent || (isLateRec ? 50 : 0));
          const supplementCount = Number(rec.supplement_count || 0);
          const currentScore = (rec.score !== null && rec.score !== undefined) ? rec.score : '';
          // Khi chấm lại bài nộp muộn, hiển thị lại điểm gốc (raw_score) trong ô nhập để không bị trừ 50% hai lần
          const inputPrefillScore = (isLateRec && rec.raw_score !== null && rec.raw_score !== undefined)
            ? rec.raw_score
            : currentScore;
          const previewFinalScore = (isLateRec && inputPrefillScore !== '' && !Number.isNaN(Number(inputPrefillScore)))
            ? Math.round(Number(inputPrefillScore) * 0.5)
            : null;
          const currentComment = rec.teacher_comment || '';
          const takes = Array.isArray(rec.recordings) ? rec.recordings.filter(t => t && typeof t === 'object') : [];
          const normalizedVoices = typeof window.normalizeFeedbackAudiosList === 'function'
            ? window.normalizeFeedbackAudiosList(rec.feedback_audios, rec.teacher_audio_url, rec.teacher_audio_mime, rec.teacher_audio_duration)
            : (Array.isArray(rec.feedback_audios) ? rec.feedback_audios : []);
          rec.feedback_audios = normalizedVoices;
          validRecs.push(rec);

          // Khởi tạo / khôi phục tập hợp theo dõi tiến độ nghe
          const listenedSet = cardListenedMap.get(rec.id) || new Set();
          cardListenedMap.set(rec.id, listenedSet);
          const allListened = takes.length > 0 && listenedSet.size >= takes.length;
          const safeRecId = escapeHtml(rec.id);

          return `
          <div class="grading-card" id="rec-card-${safeRecId}" data-student-id="${escapeHtml(rec.student_id || '')}" style="${isGraded ? 'opacity: 0.95;' : 'border-left: 4px solid var(--primary);'}">
            <!-- Thông tin học sinh & Lớp học -->
            <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 10px; margin-bottom: 12px;">
              <div>
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <strong style="font-size: 16px; color: var(--text-main);">${escapeHtml(studentName)}</strong>
                  ${studentUsername ? `<span style="font-size: 12px; color: var(--text-muted); font-weight: 500;">(${escapeHtml(studentUsername)})</span>` : ''}
                  <span class="badge-status ${isGraded ? 'badge-ongoing' : 'badge-paused'}">
                    ${isGraded ? '🟢 Đã chấm' : '🟡 Chờ chấm'}
                  </span>
                  ${isLateRec ? `<span class="late-penalty-pill">⏰ Nộp muộn (-${latePenaltyPct}% điểm)</span>` : ''}
                  ${supplementCount > 0 ? `<span class="spk-supplement-pill">➕ Có ${supplementCount} bản ghi bù</span>` : ''}
                </div>
                <div style="font-size: 13px; color: var(--text-muted); margin-top: 4px;">
                  Lớp: <strong>${escapeHtml(className)}</strong> · Bài: <strong>${escapeHtml(assignTitle)}</strong> · Nộp lúc: ${escapeHtml(submittedDate)}
                </div>
              </div>

              <div style="text-align: right;">
                <span style="font-size: 12px; color: var(--text-muted);">Thưởng tối đa:</span>
                <strong style="color: #ca8a04; font-size: 14px;">+${escapeHtml(rewardXp)} XP</strong>
              </div>
            </div>

            <!-- Đề bài câu tiếng Trung -->
            <div style="background: var(--bg-subtle); border-radius: var(--radius-sm); padding: 12px 16px; margin-bottom: 14px; border: 1px solid var(--border-color);">
              <div style="font-size: 11px; font-weight: 700; color: var(--text-muted); text-transform: uppercase; margin-bottom: 4px;">
                Đề bài luyện đọc tiếng Trung:
              </div>
              <div style="font-size: 18px; font-weight: 800; color: var(--text-main); font-family: 'PingFang SC', sans-serif; overflow-wrap: anywhere;">
                ${escapeHtml(rec.prompt_text || 'Bài đọc tiếng Trung')}
              </div>
              ${rec.prompt_pinyin ? `
                <div style="font-size: 14px; color: var(--primary); font-family: sans-serif; margin-top: 2px; overflow-wrap: anywhere;">
                  ${escapeHtml(rec.prompt_pinyin)}
                </div>
              ` : ''}
            </div>

            <!-- Danh sách các bản ghi âm của học sinh (Multiple Takes) -->
            <div style="background: var(--bg-subtle); border-radius: var(--radius-sm); padding: 12px 14px; margin-bottom: 14px; border: 1px solid var(--border-color);">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; flex-wrap: wrap; gap: 6px;">
                <div style="font-size: 13px; font-weight: 700; color: var(--text-main);">
                  🎙️ Các bản ghi âm của học sinh (${takes.length} bản):
                </div>
                <div style="font-size: 12px; color: var(--text-muted);">
                  Tiến độ nghe: <strong id="listened-counter-${safeRecId}" style="color: ${allListened ? '#16a34a' : 'var(--primary)'};">${listenedSet.size}/${takes.length}</strong>
                </div>
              </div>

              <div id="takes-list-${safeRecId}" style="display: flex; flex-direction: column; gap: 8px;">
                ${takes.map((take, tIdx) => {
                  const isTakeListened = listenedSet.has(tIdx);
                  const safeTakeId = escapeHtml(take.id || tIdx);
                  const takeTrackKey = `grading:take:${safeRecId}:${safeTakeId}`;
                  const takePos = Number(take.position) || (tIdx + 1);
                  const takeDur = Number(take.duration_seconds || 0);
                  return `
                    <div class="take-grading-item" id="take-item-${safeTakeId}" style="flex-direction: column; align-items: stretch; gap: 8px;">
                      <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
                        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                          <strong style="font-size: 13px; color: var(--text-main);">Bản ghi ${takePos}</strong>
                          ${take.is_supplement ? '<span class="spk-supplement-pill">➕ Nộp bù</span>' : ''}
                          ${takeDur > 0 ? `
                            <span style="font-size: 11px; background: rgba(59, 130, 246, 0.15); color: var(--primary); padding: 2px 6px; border-radius: 4px; font-weight: 600;">
                              ${formatDuration(takeDur)}
                            </span>
                          ` : ''}
                          <span id="badge-listened-${safeRecId}-${tIdx}" style="font-size: 11px; color: ${isTakeListened ? '#16a34a' : 'var(--text-muted)'}; font-weight: ${isTakeListened ? '700' : '400'}; font-style: ${isTakeListened ? 'normal' : 'italic'};">
                            ${isTakeListened ? '🟢 Đã nghe' : '⚪ Chưa nghe'}
                          </span>
                        </div>
                        <button type="button" class="btn btn-outline btn-sm btn-delete-take-admin" data-rec-id="${safeRecId}" data-take-id="${safeTakeId}" data-track-key="${takeTrackKey}" data-url="${escapeHtml(take.storage_path || '')}" style="color: var(--danger); border-color: var(--danger-border); font-size: 11px; padding: 3px 8px; min-height: 36px;" title="Xóa bản ghi này">
                          🗑️ Xóa bản
                        </button>
                      </div>
                      <div class="rec-player-slot" data-rp-kind="take" data-rp-key="${takeTrackKey}" data-rec-id="${safeRecId}" data-take-idx="${tIdx}" data-url="${escapeHtml(take.storage_path || '')}" data-mime="${escapeHtml(take.mime_type || '')}" data-dur="${takeDur}"></div>
                      ${take.id && !String(take.id).startsWith('legacy-') ? `
                        <div class="corr-take-note-wrap">
                          <label class="corr-take-note-label" for="take-note-${safeTakeId}">✏️ Ghi chú sửa lỗi cho Bản ghi ${takePos} (tùy chọn — Enter để xuống dòng):</label>
                          <textarea id="take-note-${safeTakeId}" class="form-control tn-auto-textarea input-take-note" rows="3" data-max-len="2000" data-rec-id="${safeRecId}" data-take-id="${safeTakeId}" data-orig-note="${escapeHtml(take.teacher_note || '')}" data-take-label="Bản ghi ${takePos}" placeholder="Ví dụ:&#10;- Lỗi thanh 3 ở từ thứ hai&#10;- Cần đọc rõ âm bật hơi hơn...">${escapeHtml(take.teacher_note || '')}</textarea>
                        </div>
                      ` : ''}
                    </div>
                  `;
                }).join('')}
              </div>

              <!-- Thanh công cụ âm thanh bổ trợ -->
              <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 10px; border-top: 1px dashed var(--border-color); padding-top: 10px;">
                ${rec.sample_audio_url ? `
                  <div class="rec-player-slot" data-rp-kind="sample" data-rp-key="grading:sample:${safeRecId}" data-rec-id="${safeRecId}" data-url="${escapeHtml(rec.sample_audio_url)}" data-title="🔊 Audio đọc mẫu"></div>
                ` : ''}
                <div style="display: flex; justify-content: flex-end;">
                  <button type="button" class="btn btn-outline btn-sm btn-delete-recording" data-id="${safeRecId}" data-url="${escapeHtml(rec.audio_url || '')}" style="color: var(--danger); border-color: var(--danger-border); font-size: 11px; padding: 4px 10px; min-height: 36px;" title="Xóa toàn bộ bài nộp này">
                    🗑️ Xóa toàn bộ bài nộp
                  </button>
                </div>
              </div>
            </div>

            <!-- Form chấm điểm & nhận xét (Hỗ trợ cả Chữ & Giọng nói) -->
            <form class="form-grade-recording" data-id="${safeRecId}" data-is-graded="${isGraded ? '1' : '0'}" data-is-late="${isLateRec ? '1' : '0'}" data-orig-score="${isGraded ? escapeHtml(inputPrefillScore) : ''}" data-orig-comment="${escapeHtml(currentComment)}" data-has-voice="${normalizedVoices.length > 0 ? '1' : '0'}">
              <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; align-items: start;">
                <div class="form-group" style="margin-bottom: 0;">
                  <label class="form-label" style="font-size: 12px; font-weight: 700;">${isLateRec ? 'Điểm gốc (0 - 100 · tự trừ 50%) *' : 'Điểm số (0 - 100) *'}</label>
                  <input type="number" min="0" max="100" class="form-control input-score" required value="${escapeHtml(inputPrefillScore)}" placeholder="Ví dụ: 85" style="font-weight: 700; font-size: 16px;">
                  ${isLateRec ? `
                    <div class="late-grade-preview" id="late-grade-preview-${safeRecId}">
                      ${previewFinalScore !== null
                        ? `⏰ Nộp muộn (-50%) → Học viên nhận: <strong>${previewFinalScore}/100</strong>`
                        : '⏰ Nộp muộn: hệ thống sẽ tự trừ 50% điểm gốc khi lưu.'}
                    </div>
                  ` : ''}
                </div>

                <div class="form-group" style="margin-bottom: 0;">
                  <label class="form-label" style="font-size: 12px; font-weight: 700;">
                    Lời nhận xét bằng chữ <span style="font-weight: normal; color: var(--text-muted);">(Enter để xuống dòng · tùy chọn nếu đã ghi âm)</span>
                  </label>
                  <textarea class="form-control tn-auto-textarea input-comment" rows="3" data-max-len="2000" placeholder="Ví dụ:&#10;- Phát âm thanh 1 và 4 rất tốt&#10;- Chú ý uốn lưỡi chữ 'zh' ở câu 2...">${escapeHtml(currentComment)}</textarea>
                </div>
              </div>

              <!-- Khung nhận xét bằng giọng nói của cô giáo (hỗ trợ tối đa 10 bản ghi) -->
              <div class="teacher-voice-box mvf-box" data-rec-id="${safeRecId}">
                <div class="mvf-header">
                  <div class="mvf-title">
                    🎙️ Nhận xét bằng giọng nói của cô giáo
                    <span id="mvf-count-${safeRecId}" class="mvf-count-badge">(${normalizedVoices.length}/10)</span>
                  </div>
                  <div id="mvf-saved-badge-${safeRecId}" class="mvf-saved-badge" style="${normalizedVoices.length > 0 ? '' : 'display:none;'}">
                    🟢 Nghe lại các lời nhận xét đã lưu
                  </div>
                </div>

                <div id="mvf-list-${safeRecId}" class="mvf-list" aria-live="polite"></div>

                <div id="mvf-recorder-status-${safeRecId}" class="mvf-recorder-status" style="display: none;">
                  <span id="mvf-recorder-label-${safeRecId}" class="mvf-recorder-label">🔴 Đang thu âm lời nhận xét...</span>
                  <span id="teacher-timer-${safeRecId}" class="mvf-timer">00:00 / 02:00</span>
                  <button type="button" class="btn btn-danger btn-sm btn-stop-teacher-voice mvf-action-btn" data-id="${safeRecId}">
                    ⏹️ Dừng thu âm
                  </button>
                </div>

                <div id="mvf-upload-bar-${safeRecId}" class="mvf-upload-bar" style="display: none;">
                  <span id="mvf-upload-text-${safeRecId}" class="mvf-upload-text">⏳ Đang tải tệp âm thanh lên...</span>
                  <button type="button" class="btn btn-outline btn-sm btn-cancel-voice-upload mvf-action-btn" data-id="${safeRecId}">
                    ⏹️ Hủy tải lên
                  </button>
                </div>

                <div class="mvf-toolbar">
                  <button type="button" class="btn btn-outline btn-sm btn-start-teacher-voice mvf-action-btn" data-id="${safeRecId}">
                    ➕ Thu thêm lời nhận xét
                  </button>
                  <button type="button" class="btn btn-outline btn-sm btn-upload-teacher-voice mvf-action-btn" data-id="${safeRecId}">
                    📁 Tải file âm thanh lên
                  </button>
                  <input type="file" id="mvf-file-input-${safeRecId}" class="mvf-file-input" data-id="${safeRecId}" multiple accept=".mp3,.m4a,.mp4,.wav,.aac,.ogg,.webm,audio/*" style="display:none;">
                  <span class="mvf-hint">Tối đa 10 bản · mỗi bản tối đa 2 phút &amp; 5MB (.mp3, .m4a, .wav, .aac, .ogg, .webm)</span>
                </div>
              </div>

              <!-- Tóm tắt thay đổi + Nút Lưu kết quả -->
              <div class="corr-teacher-savebar" style="margin-top: 12px;">
                <div id="rec-corr-preview-${safeRecId}" class="corr-teacher-preview" aria-live="polite"></div>
                <div class="corr-teacher-savebar-actions">
                  <label class="corr-notif-toggle">
                    <input type="checkbox" class="input-send-notif" data-rec-id="${safeRecId}" checked>
                    <span>Gửi thông báo cho học viên</span>
                  </label>
                  <button type="submit" class="btn btn-primary btn-submit-grade" style="min-height: 44px; padding: 0 20px;">
                    💾 ${isGraded ? 'Cập nhật điểm &amp; Nhận xét' : 'Lưu kết quả &amp; Thưởng XP'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        `;
        } catch (cardErr) {
          console.error('Lỗi hiển thị một bài nộp ghi âm:', rec && rec.id, cardErr, cardErr && cardErr.stack);
          return `
            <div class="grading-card grading-card-error" style="border-left: 4px solid var(--danger); display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;">
              <div style="font-size: 13.5px; color: var(--danger); font-weight: 600;">
                ⚠️ Không hiển thị được bài này
              </div>
              <button type="button" class="btn btn-outline btn-sm btn-retry-single-card" style="min-height: 40px;">
                🔄 Thử lại
              </button>
            </div>
          `;
        }
      }).join('');

      gradingListContainer.querySelectorAll('.btn-retry-single-card').forEach(btn => {
        btn.addEventListener('click', loadRecordings);
      });

      // Khởi tạo trình phát dùng chung (giữ nguyên âm thanh đang chạy nếu chỉ làm mới danh sách)
      const activeTrackKeys = new Set();
      const playerInstances = new Map();
      const resolveStrictUrl = (rawPath) => (
        window.Admin && typeof window.Admin.getAudioPlayUrlStrict === 'function'
          ? window.Admin.getAudioPlayUrlStrict(rawPath)
          : window.Admin.getAudioPlayUrl(rawPath)
      );

      document.querySelectorAll('.rec-player-slot[data-rp-key]').forEach(slot => {
        const trackKey = slot.dataset.rpKey;
        const kind = slot.dataset.rpKind;
        const rawUrl = slot.dataset.url;
        if (!trackKey || !rawUrl || !window.RecordingPlayer) return;

        activeTrackKeys.add(trackKey);
        const recId = slot.dataset.recId;
        const takeIdx = parseInt(slot.dataset.takeIdx, 10);
        const initialDuration = parseFloat(slot.dataset.dur || '0') || 0;
        const mimeType = slot.dataset.mime || '';
        const title = slot.dataset.title || '';

        const playerCtrl = window.RecordingPlayer.createRecordingPlayer(slot, {
          trackKey,
          scope: 'admin-grading',
          rawPath: rawUrl,
          mimeType,
          initialDuration,
          title,
          resolveUrl: resolveStrictUrl,
          onEnded: () => {
            if (kind !== 'take') return;
            const listenedSet = cardListenedMap.get(recId) || new Set();
            listenedSet.add(takeIdx);
            cardListenedMap.set(recId, listenedSet);

            const badgeEl = document.getElementById(`badge-listened-${recId}-${takeIdx}`);
            if (badgeEl) {
              badgeEl.textContent = '🟢 Đã nghe';
              badgeEl.style.color = '#16a34a';
              badgeEl.style.fontWeight = '700';
              badgeEl.style.fontStyle = 'normal';
            }
            const takes = list.find(r => r.id === recId)?.recordings || [];
            const counterEl = document.getElementById(`listened-counter-${recId}`);
            if (counterEl) {
              counterEl.textContent = `${listenedSet.size}/${takes.length}`;
              if (listenedSet.size >= takes.length) {
                counterEl.style.color = '#16a34a';
              }
            }
          }
        });
        if (playerCtrl) playerInstances.set(trackKey, playerCtrl);
      });

      if (window.RecordingPlayer) {
        window.RecordingPlayer.pruneScope('admin-grading', activeTrackKeys);
      }

      // Gắn sự kiện xóa một bản ghi con (take)
      document.querySelectorAll('.btn-delete-take-admin').forEach(btn => {
        btn.addEventListener('click', async () => {
          const takeId = btn.dataset.takeId;
          const storagePath = btn.dataset.url;
          const tKey = btn.dataset.trackKey;

          if (confirm('Bạn có chắc chắn muốn xóa bản ghi này? File âm thanh trong Storage sẽ bị xóa để giải phóng dung lượng.')) {
            try {
              btn.disabled = true;
              btn.textContent = 'Đang xóa...';
              if (tKey && playerInstances.has(tKey)) {
                playerInstances.get(tKey).destroy();
              }
              await window.Admin.deleteRecordingTake(takeId, storagePath);
              showAlert('Đã xóa bản ghi thành công!', 'success');
              const itemRow = document.getElementById(`take-item-${takeId}`);
              if (itemRow) itemRow.remove();
            } catch (err) {
              alert('Lỗi xóa bản ghi: ' + (err.message || err));
              btn.disabled = false;
              btn.textContent = '🗑️ Xóa bản';
            }
          }
        });
      });

      // Khởi tạo danh sách nhiều bản ghi nhận xét giọng nói cho từng bài nộp (chịu lỗi theo từng bài)
      validRecs.forEach(rec => {
        try {
          const normalized = typeof window.normalizeFeedbackAudiosList === 'function'
            ? window.normalizeFeedbackAudiosList(rec.feedback_audios, rec.teacher_audio_url, rec.teacher_audio_mime, rec.teacher_audio_duration)
            : (Array.isArray(rec.feedback_audios) ? rec.feedback_audios : []);
          const seeded = normalized.map(fa => ({
            localId: nextLocalVoiceId(),
            id: fa.id || null,
            storage_path: fa.storage_path || '',
            mime_type: fa.mime_type || 'audio/webm',
            duration_seconds: Number(fa.duration_seconds || 0),
            label: fa.label || '',
            blob: null,
            objectUrl: '',
            source: 'saved',
            status: 'saved',
            progress: 100,
            errorMsg: '',
            isSafariRisk: isSafariRiskAudio(fa.mime_type, fa.storage_path)
          }));
          cardVoiceListMap.set(rec.id, seeded);
          cardOrigVoiceSigMap.set(rec.id, buildVoiceSignature(seeded));
        } catch (seedErr) {
          console.error('Lỗi khởi tạo danh sách nhận xét giọng nói cho bài:', rec && rec.id, seedErr, seedErr && seedErr.stack);
          cardVoiceListMap.set(rec.id, []);
          cardOrigVoiceSigMap.set(rec.id, '[]');
        }
      });

      function stopActiveRecorder(recId) {
        const ctx = activeRecordersMap.get(recId);
        if (!ctx) return;
        if (ctx.timer) {
          clearInterval(ctx.timer);
          ctx.timer = null;
        }
        try {
          if (ctx.recorder && ctx.recorder.state === 'recording') {
            ctx.recorder.stop();
          }
        } catch (_) { /* ignore */ }
      }

      async function startRecordingForCard(recId, targetLocalId = null) {
        if (activeRecordersMap.has(recId)) {
          showAlert('Bài này đang thu âm. Vui lòng bấm Dừng thu âm trước.', 'warning');
          return;
        }
        const items = cardVoiceListMap.get(recId) || [];
        if (!targetLocalId && items.length >= MAX_VOICE_FEEDBACKS) {
          showAlert(`Mỗi bài chấm chỉ hỗ trợ tối đa ${MAX_VOICE_FEEDBACKS} lời nhận xét bằng giọng nói.`, 'warning');
          return;
        }

        const statusRow = document.getElementById(`mvf-recorder-status-${recId}`);
        const labelEl = document.getElementById(`mvf-recorder-label-${recId}`);
        const timerEl = document.getElementById(`teacher-timer-${recId}`);
        const startBtn = document.querySelector(`.btn-start-teacher-voice[data-id="${recId}"]`);
        const uploadBtn = document.querySelector(`.btn-upload-teacher-voice[data-id="${recId}"]`);

        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const mimeType = pickSupportedRecorderMime();
          const mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
          const chunks = [];
          let elapsedSec = 0;

          mediaRecorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) chunks.push(e.data);
          };

          mediaRecorder.onstop = () => {
            try { stream.getTracks().forEach(t => t.stop()); } catch (_) { /* ignore */ }
            const ctx = activeRecordersMap.get(recId);
            if (ctx && ctx.timer) clearInterval(ctx.timer);
            activeRecordersMap.delete(recId);

            if (statusRow) statusRow.style.display = 'none';
            if (timerEl) timerEl.textContent = '00:00 / 02:00';

            const finalMime = mediaRecorder.mimeType || mimeType || 'audio/webm';
            const blob = new Blob(chunks, { type: finalMime });

            if (!blob || blob.size <= 0) {
              showAlert('Bản thu âm bị trống (0 byte). Vui lòng kiểm tra micro và thử thu lại.', 'danger');
              renderVoiceListForCard(recId);
              return;
            }
            if (blob.size > MAX_VOICE_BYTES) {
              showAlert('Dung lượng bản thu vượt quá 5MB. Vui lòng thu âm ngắn hơn (tối đa 2 phút).', 'danger');
              renderVoiceListForCard(recId);
              return;
            }

            const objectUrl = URL.createObjectURL(blob);
            const curItems = cardVoiceListMap.get(recId) || [];
            const durSec = Math.max(1, Math.min(MAX_VOICE_SECONDS, elapsedSec));

            if (targetLocalId) {
              const target = curItems.find(it => it.localId === targetLocalId);
              if (target) {
                if (target.objectUrl) {
                  try { URL.revokeObjectURL(target.objectUrl); } catch (_) { /* ignore */ }
                }
                target.storage_path = '';
                target.blob = blob;
                target.objectUrl = objectUrl;
                target.mime_type = finalMime;
                target.duration_seconds = durSec;
                target.source = 'recorded';
                target.status = 'draft';
                target.progress = 0;
                target.errorMsg = '';
                target.isSafariRisk = isSafariRiskAudio(finalMime, '');
              }
            } else {
              curItems.push({
                localId: nextLocalVoiceId(),
                id: null,
                storage_path: '',
                mime_type: finalMime,
                duration_seconds: durSec,
                label: '',
                blob,
                objectUrl,
                source: 'recorded',
                status: 'draft',
                progress: 0,
                errorMsg: '',
                isSafariRisk: isSafariRiskAudio(finalMime, '')
              });
            }

            cardVoiceListMap.set(recId, curItems);
            renderVoiceListForCard(recId);
            updateRecordingPreview(recId);
          };

          const targetIdx = targetLocalId ? items.findIndex(it => it.localId === targetLocalId) : -1;
          if (labelEl) {
            labelEl.textContent = targetIdx >= 0
              ? `🔴 Đang thu lại lời nhận xét #${targetIdx + 1}...`
              : `🔴 Đang thu lời nhận xét #${items.length + 1}...`;
          }
          if (statusRow) statusRow.style.display = 'flex';
          if (timerEl) timerEl.textContent = '00:00 / 02:00';
          if (startBtn) startBtn.disabled = true;
          if (uploadBtn) uploadBtn.disabled = true;

          mediaRecorder.start(250);
          const timerInterval = setInterval(() => {
            elapsedSec += 1;
            if (timerEl) timerEl.textContent = `${formatDuration(elapsedSec)} / 02:00`;
            if (elapsedSec >= MAX_VOICE_SECONDS) {
              clearInterval(timerInterval);
              if (mediaRecorder.state === 'recording') mediaRecorder.stop();
            }
          }, 1000);

          activeRecordersMap.set(recId, {
            recorder: mediaRecorder,
            stream,
            timer: timerInterval,
            targetLocalId
          });
        } catch (micErr) {
          console.error('Lỗi truy cập Microphone giáo viên:', micErr);
          showAlert('Không thể truy cập Microphone: ' + (micErr.message || micErr), 'danger');
          renderVoiceListForCard(recId);
        }
      }

      async function handleUploadFilesSelected(recId, fileList) {
        const files = Array.from(fileList || []);
        if (files.length === 0) return;

        const items = cardVoiceListMap.get(recId) || [];
        const errors = [];
        let addedCount = 0;

        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          if (items.length >= MAX_VOICE_FEEDBACKS) {
            errors.push(`Đã đạt giới hạn tối đa ${MAX_VOICE_FEEDBACKS} lời nhận xét cho mỗi bài.`);
            break;
          }
          const ext = getFileExtension(f.name);
          const mime = String(f.type || '').toLowerCase();
          if (!ALLOWED_VOICE_EXTS.has(ext) && !mime.startsWith('audio/')) {
            errors.push(`"${f.name}": định dạng không được hỗ trợ (chỉ nhận .mp3, .m4a, .wav, .aac, .ogg, .webm).`);
            continue;
          }
          if (!f.size || f.size <= 0) {
            errors.push(`"${f.name}": tệp trống (0 byte).`);
            continue;
          }
          if (f.size > MAX_VOICE_BYTES) {
            errors.push(`"${f.name}": dung lượng vượt quá 5MB.`);
            continue;
          }

          const probedSec = await probeAudioDurationSec(f);
          if (probedSec > MAX_VOICE_SECONDS) {
            errors.push(`"${f.name}": thời lượng ${formatDuration(probedSec)} vượt quá giới hạn 2 phút.`);
            continue;
          }

          const objectUrl = URL.createObjectURL(f);
          const defaultLabel = String(f.name || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 120);
          items.push({
            localId: nextLocalVoiceId(),
            id: null,
            storage_path: '',
            mime_type: mime || (ext === 'mp3' ? 'audio/mpeg' : ext === 'wav' ? 'audio/wav' : ext === 'ogg' ? 'audio/ogg' : ext === 'm4a' || ext === 'mp4' ? 'audio/mp4' : 'audio/webm'),
            duration_seconds: probedSec,
            label: defaultLabel,
            blob: f,
            objectUrl,
            source: 'uploaded',
            status: 'draft',
            progress: 0,
            errorMsg: '',
            isSafariRisk: isSafariRiskAudio(mime, f.name)
          });
          addedCount += 1;
        }

        cardVoiceListMap.set(recId, items);
        renderVoiceListForCard(recId);
        updateRecordingPreview(recId);

        if (errors.length > 0) {
          showAlert(`Một số tệp không thể thêm: ${errors.join(' · ')}`, addedCount > 0 ? 'warning' : 'danger');
        }
      }

      function renderVoiceListForCard(recId) {
        const container = document.getElementById(`mvf-list-${recId}`);
        const countEl = document.getElementById(`mvf-count-${recId}`);
        const savedBadgeEl = document.getElementById(`mvf-saved-badge-${recId}`);
        const startBtn = document.querySelector(`.btn-start-teacher-voice[data-id="${recId}"]`);
        const uploadBtn = document.querySelector(`.btn-upload-teacher-voice[data-id="${recId}"]`);
        if (!container) return;

        const items = cardVoiceListMap.get(recId) || [];
        const isRecording = activeRecordersMap.has(recId);
        const isUploading = activeUploadAbortMap.has(recId);

        if (countEl) countEl.textContent = `(${items.length}/${MAX_VOICE_FEEDBACKS})`;
        if (savedBadgeEl) {
          const savedCount = items.filter(it => it.source === 'saved' && it.storage_path).length;
          savedBadgeEl.style.display = savedCount > 0 ? '' : 'none';
          savedBadgeEl.textContent = savedCount > 1
            ? `🟢 Đã lưu ${savedCount} lời nhận xét trên máy chủ`
            : '🟢 Đã lưu lời nhận xét trên máy chủ';
        }
        if (startBtn) {
          startBtn.disabled = isRecording || isUploading || items.length >= MAX_VOICE_FEEDBACKS;
          startBtn.textContent = items.length > 0 ? '➕ Thu thêm lời nhận xét' : '🎙️ Thu âm lời nhận xét';
        }
        if (uploadBtn) {
          uploadBtn.disabled = isRecording || isUploading || items.length >= MAX_VOICE_FEEDBACKS;
        }

        // Dọn dẹp player cũ của riêng danh sách nhận xét thuộc card này trước khi vẽ lại
        container.querySelectorAll('.rec-player-slot[data-rp-key]').forEach(slot => {
          const k = slot.dataset.rpKey;
          if (k && playerInstances.has(k)) {
            playerInstances.get(k).destroy();
            playerInstances.delete(k);
          }
        });
        container.textContent = '';

        if (items.length === 0) {
          const emptyEl = document.createElement('div');
          emptyEl.className = 'mvf-empty';
          emptyEl.textContent = 'Chưa có lời nhận xét bằng giọng nói. Bấm "Thu âm lời nhận xét" hoặc "Tải file âm thanh lên" để thêm.';
          container.appendChild(emptyEl);
          return;
        }

        items.forEach((item, idx) => {
          const row = document.createElement('div');
          row.className = 'mvf-item' + (item.status === 'error' ? ' is-error' : item.source !== 'saved' ? ' is-draft' : '');
          row.dataset.localId = item.localId;

          // Dòng tiêu đề + số thứ tự + nhãn trạng thái
          const topRow = document.createElement('div');
          topRow.className = 'mvf-item-top';

          const numBadge = document.createElement('span');
          numBadge.className = 'mvf-num-badge';
          numBadge.textContent = `#${idx + 1}`;
          topRow.appendChild(numBadge);

          const labelInput = document.createElement('input');
          labelInput.type = 'text';
          labelInput.className = 'form-control mvf-label-input';
          labelInput.maxLength = 120;
          labelInput.value = item.label || '';
          labelInput.placeholder = 'Tiêu đề ngắn (VD: Lỗi thanh điệu, Mẫu đọc lại)...';
          labelInput.setAttribute('aria-label', `Tiêu đề lời nhận xét số ${idx + 1}`);
          labelInput.disabled = isUploading;
          labelInput.addEventListener('input', () => {
            item.label = labelInput.value;
            updateRecordingPreview(recId);
          });
          topRow.appendChild(labelInput);

          const statusPill = document.createElement('span');
          statusPill.className = 'mvf-status-pill';
          if (item.status === 'uploading') {
            statusPill.classList.add('is-uploading');
            statusPill.textContent = `Đang tải ${item.progress || 0}%`;
          } else if (item.status === 'error') {
            statusPill.classList.add('is-error');
            statusPill.textContent = 'Lỗi tải lên';
          } else if (item.source === 'saved') {
            statusPill.classList.add('is-saved');
            statusPill.textContent = 'Đã lưu';
          } else if (item.storage_path) {
            statusPill.classList.add('is-uploaded');
            statusPill.textContent = 'Đã tải lên · chờ lưu';
          } else {
            statusPill.classList.add('is-draft');
            statusPill.textContent = item.source === 'uploaded' ? 'Tệp mới · chưa lưu' : 'Bản thu mới · chưa lưu';
          }
          topRow.appendChild(statusPill);
          row.appendChild(topRow);

          if (item.isSafariRisk) {
            const safariWarn = document.createElement('div');
            safariWarn.className = 'mvf-safari-warn';
            safariWarn.textContent = '⚠️ Định dạng OGG/WebM có thể không phát được trên Safari iPhone. Nên ưu tiên MP3 hoặc M4A nếu tải tệp lên.';
            row.appendChild(safariWarn);
          }

          // Trình phát xem trước (đã lưu từ DB dùng RecordingPlayer, bản nháp cục bộ dùng <audio>)
          const playerWrap = document.createElement('div');
          playerWrap.className = 'mvf-player-wrap';
          if (item.storage_path && !item.blob && window.RecordingPlayer) {
            const slot = document.createElement('div');
            const trackKey = `grading:voice:${recId}:${item.localId}`;
            slot.className = 'rec-player-slot';
            slot.dataset.rpKind = 'teacher-voice';
            slot.dataset.rpKey = trackKey;
            slot.dataset.recId = recId;
            playerWrap.appendChild(slot);
            const ctrl = window.RecordingPlayer.createRecordingPlayer(slot, {
              trackKey,
              scope: 'admin-grading',
              rawPath: item.storage_path,
              mimeType: item.mime_type || '',
              initialDuration: item.duration_seconds || 0,
              title: item.label || `Lời nhận xét ${idx + 1}`,
              resolveUrl: resolveStrictUrl
            });
            if (ctrl) playerInstances.set(trackKey, ctrl);
          } else if (item.objectUrl) {
            const audioEl = document.createElement('audio');
            audioEl.controls = true;
            audioEl.preload = 'metadata';
            audioEl.className = 'mvf-draft-audio';
            audioEl.src = item.objectUrl;
            playerWrap.appendChild(audioEl);
          }
          row.appendChild(playerWrap);

          // Thanh tiến trình khi đang tải lên
          if (item.status === 'uploading') {
            const progWrap = document.createElement('div');
            progWrap.className = 'mvf-progress';
            const progBar = document.createElement('div');
            progBar.className = 'mvf-progress-bar';
            progBar.style.width = `${Math.max(8, Math.min(100, item.progress || 15))}%`;
            progWrap.appendChild(progBar);
            row.appendChild(progWrap);
          }

          // Báo lỗi tải lên kèm nút Thử lại file này
          if (item.status === 'error' && item.errorMsg) {
            const errBox = document.createElement('div');
            errBox.className = 'mvf-item-error';
            const errTxt = document.createElement('span');
            errTxt.textContent = item.errorMsg;
            errBox.appendChild(errTxt);

            const retryBtn = document.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'btn btn-outline btn-sm mvf-retry-btn';
            retryBtn.textContent = '🔄 Thử lại';
            retryBtn.addEventListener('click', () => {
              const form = document.querySelector(`.form-grade-recording[data-id="${recId}"]`);
              if (form) form.requestSubmit();
            });
            errBox.appendChild(retryBtn);
            row.appendChild(errBox);
          }

          // Hàng nút thao tác: Lên, Xuống, Thu lại, Xóa
          const actionsRow = document.createElement('div');
          actionsRow.className = 'mvf-item-actions';

          const btnUp = document.createElement('button');
          btnUp.type = 'button';
          btnUp.className = 'btn btn-outline btn-sm mvf-ctrl-btn';
          btnUp.textContent = '▲ Lên';
          btnUp.disabled = idx === 0 || isRecording || isUploading;
          btnUp.setAttribute('aria-label', `Di chuyển lời nhận xét ${idx + 1} lên trên`);
          btnUp.addEventListener('click', () => {
            if (idx <= 0) return;
            const tmp = items[idx - 1];
            items[idx - 1] = items[idx];
            items[idx] = tmp;
            renderVoiceListForCard(recId);
            updateRecordingPreview(recId);
          });

          const btnDown = document.createElement('button');
          btnDown.type = 'button';
          btnDown.className = 'btn btn-outline btn-sm mvf-ctrl-btn';
          btnDown.textContent = '▼ Xuống';
          btnDown.disabled = idx >= items.length - 1 || isRecording || isUploading;
          btnDown.setAttribute('aria-label', `Di chuyển lời nhận xét ${idx + 1} xuống dưới`);
          btnDown.addEventListener('click', () => {
            if (idx >= items.length - 1) return;
            const tmp = items[idx + 1];
            items[idx + 1] = items[idx];
            items[idx] = tmp;
            renderVoiceListForCard(recId);
            updateRecordingPreview(recId);
          });

          const btnRerecord = document.createElement('button');
          btnRerecord.type = 'button';
          btnRerecord.className = 'btn btn-outline btn-sm mvf-ctrl-btn';
          btnRerecord.textContent = '🔄 Thu lại';
          btnRerecord.disabled = isRecording || isUploading;
          btnRerecord.addEventListener('click', () => startRecordingForCard(recId, item.localId));

          const btnDel = document.createElement('button');
          btnDel.type = 'button';
          btnDel.className = 'btn btn-outline btn-sm mvf-ctrl-btn mvf-ctrl-danger';
          btnDel.textContent = '🗑️ Xóa';
          btnDel.disabled = isRecording || isUploading;
          btnDel.addEventListener('click', async () => {
            if (item.source === 'saved' && !confirm(`Xóa lời nhận xét #${idx + 1}? Tệp cũ sẽ được gỡ khỏi Storage sau khi bấm Lưu kết quả.`)) {
              return;
            }
            // Nếu tệp mới đã lỡ tải lên Storage trong phiên lỗi trước đó, dọn ngay bằng Storage API
            if (item.source !== 'saved' && item.storage_path) {
              try {
                if (window.Admin && typeof window.Admin.deleteTeacherVoiceFeedbackFiles === 'function') {
                  await window.Admin.deleteTeacherVoiceFeedbackFiles([item.storage_path]);
                }
              } catch (_) { /* ignore */ }
            }
            if (item.objectUrl) {
              try { URL.revokeObjectURL(item.objectUrl); } catch (_) { /* ignore */ }
            }
            const nextItems = items.filter(it => it.localId !== item.localId);
            cardVoiceListMap.set(recId, nextItems);
            renderVoiceListForCard(recId);
            updateRecordingPreview(recId);
          });

          actionsRow.appendChild(btnUp);
          actionsRow.appendChild(btnDown);
          actionsRow.appendChild(btnRerecord);
          actionsRow.appendChild(btnDel);
          row.appendChild(actionsRow);

          container.appendChild(row);
        });
      }

      // Gắn sự kiện nút Thu thêm, Dừng thu, Tải file lên và Hủy tải lên
      document.querySelectorAll('.btn-start-teacher-voice').forEach(btn => {
        btn.addEventListener('click', () => startRecordingForCard(btn.dataset.id, null));
      });

      document.querySelectorAll('.btn-stop-teacher-voice').forEach(btn => {
        btn.addEventListener('click', () => stopActiveRecorder(btn.dataset.id));
      });

      document.querySelectorAll('.btn-upload-teacher-voice').forEach(btn => {
        btn.addEventListener('click', () => {
          const recId = btn.dataset.id;
          const fileInput = document.getElementById(`mvf-file-input-${recId}`);
          if (fileInput) {
            fileInput.value = '';
            fileInput.click();
          }
        });
      });

      document.querySelectorAll('.mvf-file-input').forEach(inp => {
        inp.addEventListener('change', async () => {
          const recId = inp.dataset.id;
          if (inp.files && inp.files.length > 0) {
            await handleUploadFilesSelected(recId, inp.files);
          }
          inp.value = '';
        });
      });

      document.querySelectorAll('.btn-cancel-voice-upload').forEach(btn => {
        btn.addEventListener('click', () => {
          const recId = btn.dataset.id;
          const ctrl = activeUploadAbortMap.get(recId);
          if (ctrl) ctrl.abort();
        });
      });

      // Vẽ danh sách lời nhận xét ban đầu cho từng card (bọc try/catch độc lập theo từng bài)
      validRecs.forEach(rec => {
        try {
          renderVoiceListForCard(rec.id);
        } catch (voiceRenderErr) {
          console.error('Lỗi vẽ khung nhận xét giọng nói cho bài:', rec && rec.id, voiceRenderErr, voiceRenderErr && voiceRenderErr.stack);
        }
      });

      function updateRecordingPreview(recId) {
        const previewEl = document.getElementById(`rec-corr-preview-${recId}`);
        const form = document.querySelector(`.form-grade-recording[data-id="${recId}"]`);
        if (!previewEl || !form) return;

        const isGraded = form.dataset.isGraded === '1';
        const origScore = form.dataset.origScore;
        const origComment = normTeacherNote(form.dataset.origComment || '');
        const scoreInput = form.querySelector('.input-score');
        const commentInput = form.querySelector('.input-comment');
        const sendNotifInput = form.querySelector('.input-send-notif');
        const sendNotif = sendNotifInput ? sendNotifInput.checked : true;

        const curScoreStr = scoreInput ? String(scoreInput.value).trim() : '';
        const curComment = normTeacherNote(commentInput ? commentInput.value : '');
        const curVoices = cardVoiceListMap.get(recId) || [];
        const origVoiceSig = cardOrigVoiceSigMap.get(recId) || '[]';
        const curVoiceSig = buildVoiceSignature(curVoices);
        const voiceChanged = curVoiceSig !== origVoiceSig;

        const changedParts = [];
        document.querySelectorAll(`.input-take-note[data-rec-id="${recId}"]`).forEach(inp => {
          const origN = normTeacherNote(inp.dataset.origNote || '');
          const curN = normTeacherNote(inp.value);
          if (curN !== origN && curN.length > 0) {
            changedParts.push(inp.dataset.takeLabel || 'Bản ghi');
          } else if (curN !== origN && origN.length > 0) {
            changedParts.push(`${inp.dataset.takeLabel || 'Bản ghi'} (xóa ghi chú)`);
          }
        });

        const scoreChanged = isGraded && curScoreStr !== '' && String(parseInt(curScoreStr, 10)) !== String(origScore);
        const commentChanged = curComment !== origComment && (curComment.length > 0 || isGraded);

        if (scoreChanged) changedParts.push('Điểm tổng');
        if (commentChanged) changedParts.push('Nhận xét chung');
        if (voiceChanged) {
          changedParts.push(curVoices.length > 0
            ? `Nhận xét giọng nói (${curVoices.length} bản)`
            : 'Xóa nhận xét giọng nói');
        }

        previewEl.textContent = '';
        if (!sendNotif) {
          previewEl.textContent = changedParts.length > 0
            ? `Đã sửa ${changedParts.length} phần (${changedParts.join(', ')}) — đang tắt thông báo cho học viên.`
            : 'Đang tắt thông báo — điểm và ghi chú vẫn được lưu nhưng học viên không nhận popup.';
          previewEl.classList.toggle('is-active', changedParts.length > 0);
          return;
        }

        if (changedParts.length > 0) {
          previewEl.textContent = `Học viên sẽ được báo: ${changedParts.length} phần đã sửa (${changedParts.join(', ')}).`;
          previewEl.classList.toggle('is-active', true);
        } else if (!isGraded) {
          previewEl.textContent = 'Học viên sẽ nhận thông báo bài ghi âm đã được chấm xong.';
          previewEl.classList.toggle('is-active', true);
        } else {
          previewEl.textContent = 'Chưa có thay đổi nào so với lần chấm trước (nếu bấm lưu sẽ không gửi lại thông báo).';
          previewEl.classList.toggle('is-active', false);
        }
      }

      if (window.Admin && typeof window.Admin.attachMultilineNoteFields === 'function') {
        window.Admin.attachMultilineNoteFields(gradingListContainer, { maxLen: 2000 });
      }

      document.querySelectorAll('.form-grade-recording').forEach(form => {
        const recId = form.dataset.id;
        const scoreInput = form.querySelector('.input-score');
        const commentInput = form.querySelector('.input-comment');
        const sendNotifInput = form.querySelector('.input-send-notif');
        if (scoreInput) scoreInput.addEventListener('input', () => updateRecordingPreview(recId));
        if (commentInput) commentInput.addEventListener('input', () => updateRecordingPreview(recId));
        if (sendNotifInput) sendNotifInput.addEventListener('change', () => updateRecordingPreview(recId));
        document.querySelectorAll(`.input-take-note[data-rec-id="${recId}"]`).forEach(inp => {
          inp.addEventListener('input', () => updateRecordingPreview(recId));
        });
        updateRecordingPreview(recId);
      });

      // Gắn sự kiện gửi Chấm điểm & Nhận xét
      if (window.Admin && typeof window.Admin.attachMultilineNoteFields === 'function') {
        window.Admin.attachMultilineNoteFields(gradingListContainer, { maxLen: 2000 });
      }

      document.querySelectorAll('.form-grade-recording').forEach(form => {
        if (form.dataset.isLate === '1') {
          const scoreInp = form.querySelector('.input-score');
          const previewBox = document.getElementById(`late-grade-preview-${form.dataset.id}`);
          if (scoreInp && previewBox) {
            scoreInp.addEventListener('input', () => {
              const rawVal = parseInt(scoreInp.value, 10);
              if (Number.isFinite(rawVal) && rawVal >= 0 && rawVal <= 100) {
                const fin = Math.round(rawVal * 0.5);
                previewBox.innerHTML = `⏰ Nộp muộn (-50%) → Học viên nhận: <strong>${fin}/100</strong>`;
              } else {
                previewBox.textContent = '⏰ Nộp muộn: hệ thống sẽ tự trừ 50% điểm gốc khi lưu.';
              }
            });
          }
        }
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const recId = form.dataset.id;
          const scoreInput = form.querySelector('.input-score');
          const commentInput = form.querySelector('.input-comment');
          const sendNotifInput = form.querySelector('.input-send-notif');
          const submitBtn = form.querySelector('.btn-submit-grade');

          const score = parseInt(scoreInput.value, 10);
          const normFn = (window.Admin && typeof window.Admin.normalizeMultilineNote === 'function')
            ? window.Admin.normalizeMultilineNote
            : (v => ({ text: String(v || '').trim(), length: String(v || '').trim().length, maxLen: 2000, isOverLimit: String(v || '').trim().length > 2000 }));

          const normComment = normFn(commentInput ? commentInput.value : '', 2000);
          if (normComment.isOverLimit) {
            showAlert(`Lời nhận xét chung vượt quá ${normComment.maxLen} ký tự (${normComment.length}/${normComment.maxLen}). Vui lòng rút gọn trước khi lưu.`, 'danger');
            if (commentInput) commentInput.focus();
            return;
          }
          const comment = normComment.text;
          const sendNotification = sendNotifInput ? sendNotifInput.checked : true;
          const takeNotes = [];
          let overTakeErr = '';
          document.querySelectorAll(`.input-take-note[data-rec-id="${recId}"]`).forEach(inp => {
            if (overTakeErr || !inp.dataset.takeId) return;
            const normTake = normFn(inp.value, 2000);
            if (normTake.isOverLimit) {
              overTakeErr = `Ghi chú ${inp.dataset.takeLabel || 'bản ghi'} vượt quá ${normTake.maxLen} ký tự (${normTake.length}/${normTake.maxLen}).`;
              inp.focus();
              return;
            }
            takeNotes.push({
              id: inp.dataset.takeId,
              recording_id: inp.dataset.takeId,
              teacher_note: normTake.text
            });
          });
          if (overTakeErr) {
            showAlert(overTakeErr, 'danger');
            return;
          }

          if (activeRecordersMap.has(recId)) {
            showAlert('Đang thu âm lời nhận xét. Vui lòng bấm "Dừng thu âm" trước khi lưu bài chấm.', 'warning');
            return;
          }

          const voiceItems = cardVoiceListMap.get(recId) || [];
          for (let vi = 0; vi < voiceItems.length; vi++) {
            const lbl = String(voiceItems[vi].label || '').trim();
            if (lbl.length > 120) {
              showAlert(`Tiêu đề lời nhận xét #${vi + 1} vượt quá 120 ký tự.`, 'danger');
              return;
            }
          }

          const originalBtnHtml = submitBtn ? submitBtn.innerHTML : '💾 Lưu điểm';
          const uploadBarEl = document.getElementById(`mvf-upload-bar-${recId}`);
          const uploadTextEl = document.getElementById(`mvf-upload-text-${recId}`);
          const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : { signal: { aborted: false }, abort() { this.signal.aborted = true; } };
          const newlyUploadedItems = [];
          let uploadPhaseFailed = false;
          let wasCancelled = false;

          try {
            submitBtn.disabled = true;
            submitBtn.textContent = '⏳ Đang lưu...';

            // 1. Tải tuần tự mọi tệp âm thanh mới lên Storage trước (nguyên tắc nguyên tử: lỗi bất kỳ tệp nào thì dừng, KHÔNG lưu điểm)
            const pendingUploads = voiceItems.filter(it => !it.storage_path && it.blob);
            if (pendingUploads.length > 0) {
              activeUploadAbortMap.set(recId, abortCtrl);
              if (uploadBarEl) uploadBarEl.style.display = 'flex';
              const teacherId = authData.user ? authData.user.id : 'teacher';

              for (let uIdx = 0; uIdx < pendingUploads.length; uIdx++) {
                const item = pendingUploads[uIdx];
                if (abortCtrl.signal.aborted) {
                  wasCancelled = true;
                  uploadPhaseFailed = true;
                  break;
                }
                const humanPos = voiceItems.indexOf(item) + 1;
                item.status = 'uploading';
                item.progress = 15;
                item.errorMsg = '';
                if (uploadTextEl) {
                  uploadTextEl.textContent = `⏳ Đang tải tệp ${uIdx + 1}/${pendingUploads.length} (mục #${humanPos})...`;
                }
                submitBtn.textContent = `⏳ Tải âm thanh ${uIdx + 1}/${pendingUploads.length}...`;
                renderVoiceListForCard(recId);

                try {
                  const uploadRes = await window.Admin.uploadTeacherVoiceFeedback(
                    item.blob,
                    teacherId,
                    recId,
                    {
                      signal: abortCtrl.signal,
                      onProgress: (pct) => {
                        item.progress = pct;
                      }
                    }
                  );
                  item.storage_path = uploadRes.path;
                  item.mime_type = uploadRes.mime_type;
                  item.status = 'uploaded';
                  item.progress = 100;
                  item.errorMsg = '';
                  newlyUploadedItems.push(item);
                  const orphans = cardSessionOrphansMap.get(recId) || [];
                  orphans.push(uploadRes.path);
                  cardSessionOrphansMap.set(recId, orphans);
                } catch (upErr) {
                  uploadPhaseFailed = true;
                  if (upErr && upErr.name === 'AbortError') {
                    wasCancelled = true;
                    item.status = 'draft';
                    item.progress = 0;
                    item.errorMsg = '';
                  } else {
                    item.status = 'error';
                    item.progress = 0;
                    item.errorMsg = 'Không tải được tệp lên: ' + (upErr && upErr.message ? upErr.message : String(upErr));
                  }
                  break;
                }
              }

              activeUploadAbortMap.delete(recId);
              if (uploadBarEl) uploadBarEl.style.display = 'none';

              if (uploadPhaseFailed) {
                if (wasCancelled && newlyUploadedItems.length > 0) {
                  const toClean = newlyUploadedItems.map(it => it.storage_path).filter(Boolean);
                  try {
                    await window.Admin.deleteTeacherVoiceFeedbackFiles(toClean);
                  } catch (_) { /* ignore */ }
                  newlyUploadedItems.forEach(it => {
                    it.storage_path = '';
                    it.status = 'draft';
                    it.progress = 0;
                  });
                }
                renderVoiceListForCard(recId);
                showAlert(
                  wasCancelled
                    ? 'Đã hủy tải tệp âm thanh lên. Điểm và nhận xét vẫn được giữ nguyên trên màn hình, chưa lưu lên máy chủ.'
                    : 'Tải tệp âm thanh thất bại — chưa lưu điểm để tránh mất dữ liệu. Vui lòng bấm "Thử lại" trên tệp bị lỗi hoặc xóa tệp đó rồi lưu lại.',
                  wasCancelled ? 'warning' : 'danger'
                );
                return;
              }
            }

            // 2. Tất cả tệp đã có storage_path hợp lệ -> gọi RPC lưu kết quả chấm điểm & danh sách nhận xét giọng nói
            const feedbackAudiosPayload = voiceItems.map((it, idx) => ({
              position: idx + 1,
              storage_path: it.storage_path,
              mime_type: it.mime_type || 'audio/webm',
              duration_seconds: Math.max(0, Math.round(Number(it.duration_seconds || 0))),
              label: String(it.label || '').trim() || null
            }));

            submitBtn.textContent = '⏳ Đang lưu điểm & XP...';
            let res;
            try {
              res = await window.Admin.gradeRecording({
                recordingId: recId,
                submissionId: recId,
                score,
                comment,
                feedbackAudios: feedbackAudiosPayload,
                takeNotes,
                sendNotification
              });
            } catch (rpcErr) {
              // Dọn các tệp vừa tải lên trong lượt này nếu RPC lưu điểm thất bại để tránh tệp mồ côi
              if (newlyUploadedItems.length > 0) {
                const toClean = newlyUploadedItems.map(it => it.storage_path).filter(Boolean);
                try {
                  await window.Admin.deleteTeacherVoiceFeedbackFiles(toClean);
                } catch (_) { /* ignore */ }
                newlyUploadedItems.forEach(it => {
                  it.storage_path = '';
                  it.status = 'draft';
                  it.progress = 0;
                });
                renderVoiceListForCard(recId);
              }
              throw rpcErr;
            }

            // 3. Sau khi DB đã lưu thành công -> xóa các tệp nhận xét cũ đã bị giáo viên gỡ bỏ bằng Storage API
            const removedPaths = (res && Array.isArray(res.removed_storage_paths)) ? res.removed_storage_paths : [];
            if (removedPaths.length > 0 && window.Admin && typeof window.Admin.deleteTeacherVoiceFeedbackFiles === 'function') {
              try {
                await window.Admin.deleteTeacherVoiceFeedbackFiles(removedPaths);
              } catch (cleanErr) {
                console.warn('Không thể dọn tệp nhận xét cũ trong Storage:', cleanErr);
              }
            }

            // Thu hồi mọi objectUrl tạm của card này
            voiceItems.forEach(it => {
              if (it && it.objectUrl) {
                try { URL.revokeObjectURL(it.objectUrl); } catch (_) { /* ignore */ }
              }
            });
            cardVoiceListMap.delete(recId);
            cardSessionOrphansMap.delete(recId);

            const xpBonus = (res && res.xp_awarded > 0)
              ? ` (+${res.xp_awarded} XP cho học sinh)`
              : (res && res.already_rewarded ? ' (Điểm XP đã được tính trước đó)' : '');
            const changesCount = (res && Number.isFinite(Number(res.changes_count))) ? Number(res.changes_count) : 0;
            const voiceSavedCount = feedbackAudiosPayload.length;
            const voiceSuffix = voiceSavedCount > 0 ? ` · ${voiceSavedCount} lời nhận xét giọng nói` : '';
            const finalScoreOut = (res && res.score !== undefined && res.score !== null) ? Number(res.score) : score;
            const lateScoreSummary = (res && res.is_late)
              ? `${finalScoreOut}/100 (gốc ${res.raw_score ?? score} · -50% nộp muộn)`
              : `${finalScoreOut}/100`;
            let summaryMsg = '';
            if (!sendNotification) {
              summaryMsg = `Đã lưu điểm ${lateScoreSummary}${voiceSuffix}${xpBonus} (không gửi thông báo cho học viên).`;
            } else if (changesCount > 0 && res && res.notification_sent !== false) {
              summaryMsg = `Đã chấm và báo cho học viên: ${changesCount} phần được sửa — Điểm: ${lateScoreSummary}${voiceSuffix}${xpBonus}.`;
            } else if (res && res.notification_sent === false) {
              summaryMsg = `Đã lưu điểm ${lateScoreSummary}${voiceSuffix}${xpBonus} (không có thay đổi mới nên không gửi thêm thông báo).`;
            } else {
              summaryMsg = `Đã chấm và gửi thông báo cho học viên — Điểm: ${lateScoreSummary}${voiceSuffix}${xpBonus}.`;
            }
            showAlert(summaryMsg, 'success');

            // Tải lại từ DB để giáo viên nghe lại trực tiếp các lời nhận xét đã lưu
            await loadRecordings();

          } catch (err) {
            activeUploadAbortMap.delete(recId);
            if (uploadBarEl) uploadBarEl.style.display = 'none';
            console.error('Lỗi khi chấm bài ghi âm:', err);
            let errMsg = err.message || err || 'Lỗi không xác định khi lưu điểm';
            if (typeof errMsg === 'string' && errMsg.includes('xp_transactions_source_type_check')) {
              errMsg = 'Ràng buộc loại giao dịch điểm XP chưa hợp lệ (xp_transactions_source_type_check). Vui lòng dán file supabase/22_expand_xp_transactions_source_types.sql vào Supabase SQL Editor và nhấn Run để mở rộng danh sách loại điểm.';
            }
            showAlert(`Lỗi khi chấm bài: ${errMsg}`, 'danger');
            alert(`Lỗi khi chấm bài: ${errMsg}`);
          } finally {
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.innerHTML = originalBtnHtml;
            }
          }
        });
      });

      // Gắn sự kiện xóa toàn bộ bản ghi để giải phóng Storage
      document.querySelectorAll('.btn-delete-recording').forEach(btn => {
        btn.addEventListener('click', async () => {
          const recId = btn.dataset.id;
          const audioUrl = btn.dataset.url;
          if (confirm('Bạn có chắc chắn muốn xóa toàn bộ bài nộp này? Mọi file âm thanh của học sinh và nhận xét của giáo viên sẽ bị xóa khỏi Storage để giải phóng dung lượng.')) {
            try {
              btn.disabled = true;
              btn.textContent = 'Đang xóa...';
              await window.Admin.deleteRecordingFile(recId, audioUrl);
              showAlert('Đã xóa toàn bộ bài ghi âm thành công!', 'success');
              const card = document.getElementById(`rec-card-${recId}`);
              if (card) card.remove();
              if (window.RecordingPlayer) {
                const remainingKeys = new Set();
                gradingListContainer.querySelectorAll('.rec-player-slot[data-rp-key]').forEach(s => {
                  if (s.dataset.rpKey) remainingKeys.add(s.dataset.rpKey);
                });
                window.RecordingPlayer.pruneScope('admin-grading', remainingKeys);
              }
              updatePendingCount(filterClass.value || null);
            } catch (err) {
              alert('Lỗi xóa bản ghi: ' + (err.message || err));
              btn.disabled = false;
              btn.textContent = '🗑️ Xóa bản ghi';
            }
          }
        });
      });

      // Nếu có tham số submissionId hoặc studentId trên URL -> Tự động cuộn tới bài đó và làm nổi bật
      const urlParams = new URLSearchParams(window.location.search);
      const targetSubId = urlParams.get('submissionId');
      const targetStudentId = urlParams.get('studentId');
      if (targetSubId) {
        const card = document.getElementById(`rec-card-${targetSubId}`);
        if (card) {
          card.scrollIntoView({ behavior: 'smooth', block: 'center' });
          card.style.outline = '3px solid var(--primary)';
          card.style.transition = 'outline 0.3s ease';
          setTimeout(() => { card.style.outline = 'none'; }, 4000);
        }
      } else if (targetStudentId) {
        const firstCard = gradingListContainer.querySelector(`[data-student-id="${targetStudentId}"]`);
        if (firstCard) {
          firstCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
          firstCard.style.outline = '3px solid var(--primary)';
          firstCard.style.transition = 'outline 0.3s ease';
          setTimeout(() => { firstCard.style.outline = 'none'; }, 4000);
        }
      }

    } catch (err) {
      console.error('Lỗi chi tiết khi tải bài ghi âm:', err, err && err.stack);
      gradingListContainer.innerHTML = `
        <div class="card" style="color: var(--danger); text-align: center; padding: 36px 20px;">
          <div style="font-size: 32px; margin-bottom: 8px;">⚠️</div>
          <div style="font-weight: 700; font-size: 16px; margin-bottom: 6px;">Không thể tải danh sách bài tập ghi âm</div>
          <div style="font-size: 13px; color: var(--text-muted); margin-bottom: 16px;">Đã xảy ra sự cố kết nối hoặc dữ liệu tạm thời. Vui lòng bấm Thử lại hoặc tải lại trang.</div>
          <button type="button" class="btn btn-outline btn-sm btn-retry-load" style="margin: 0 auto; display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 18px;">
            🔄 Thử lại
          </button>
        </div>
      `;
      const btnRetry = gradingListContainer.querySelector('.btn-retry-load');
      if (btnRetry) {
        btnRetry.addEventListener('click', loadRecordings);
      }
    }
  }

  // Bắt sự kiện lọc
  filterClass.addEventListener('change', loadRecordings);
  filterStatus.addEventListener('change', loadRecordings);
  btnRefreshGrading.addEventListener('click', loadRecordings);

  // Tải lần đầu
  await loadRecordings();
});
