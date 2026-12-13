/**
 * MODULE NGÀY GIỜ CHUẨN 24 GIỜ THEO MÚI GIỜ VIỆT NAM (Asia/Ho_Chi_Minh · UTC+7)
 * - Độc lập hoàn toàn với múi giờ hệ điều hành / trình duyệt của người dùng.
 * - Định dạng hiển thị thống nhất toàn hệ thống: "HH:mm dd/MM/yyyy" (hourCycle: h23, không bao giờ "24:00" hay "SA/CH").
 * - Cung cấp bộ chọn 24 giờ dùng chung thay thế mọi <input type="datetime-local"> và hộp thoại xác nhận trước khi giao bài.
 */

(function (globalScope) {
  const VN_TIME_ZONE = 'Asia/Ho_Chi_Minh';
  const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
  const ONE_MINUTE_MS = 60 * 1000;
  const ONE_HOUR_MS = 60 * ONE_MINUTE_MS;
  const ONE_DAY_MS = 24 * ONE_HOUR_MS;
  const WEEKDAY_NAMES_VI = [
    'Chủ Nhật',
    'Thứ Hai',
    'Thứ Ba',
    'Thứ Tư',
    'Thứ Năm',
    'Thứ Sáu',
    'Thứ Bảy'
  ];

  let pickerIdSeq = 0;

  function pad2(num) {
    return String(Math.floor(Math.abs(Number(num) || 0))).padStart(2, '0');
  }

  function pad4(num) {
    return String(Math.floor(Math.abs(Number(num) || 0))).padStart(4, '0');
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Kiểm tra ngày dương lịch hợp lệ (chống 30/02, 31/04, giờ > 23, phút > 59...)
   */
  function isValidCalendarParts(year, month, day, hour = 0, minute = 0, second = 0) {
    if (!Number.isInteger(year) || year < 1970 || year > 2100) return false;
    if (!Number.isInteger(month) || month < 1 || month > 12) return false;
    if (!Number.isInteger(day) || day < 1 || day > 31) return false;
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) return false;
    if (!Number.isInteger(minute) || minute < 0 || minute > 59) return false;
    if (!Number.isInteger(second) || second < 0 || second > 59) return false;

    const probe = new Date(Date.UTC(year, month - 1, day));
    return (
      probe.getUTCFullYear() === year &&
      probe.getUTCMonth() === month - 1 &&
      probe.getUTCDate() === day
    );
  }

  /**
   * Chuyển các thành phần ngày giờ Việt Nam (UTC+7) thành đối tượng Date chuẩn UTC
   */
  function createVnDate({ year, month, day, hour = 0, minute = 0, second = 0 }) {
    const y = Number(year);
    const m = Number(month);
    const d = Number(day);
    const h = Number(hour);
    const min = Number(minute);
    const s = Number(second);
    if (!isValidCalendarParts(y, m, d, h, min, s)) return null;
    const utcMs = Date.UTC(y, m - 1, d, h, min, s) - VN_OFFSET_MS;
    const dt = new Date(utcMs);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  /**
   * Chuyển các thành phần ngày giờ Việt Nam thành chuỗi ISO-8601 có múi giờ +07:00
   * Ví dụ: "2026-12-14T22:00:00+07:00"
   */
  function buildVnIso({ year, month, day, hour = 0, minute = 0, second = 0 }) {
    const y = Number(year);
    const m = Number(month);
    const d = Number(day);
    const h = Number(hour);
    const min = Number(minute);
    const s = Number(second);
    if (!isValidCalendarParts(y, m, d, h, min, s)) return '';
    return `${pad4(y)}-${pad2(m)}-${pad2(d)}T${pad2(h)}:${pad2(min)}:${pad2(s)}+07:00`;
  }

  /**
   * Parse đầu vào bất kỳ (Date, timestamp, ISO có múi giờ, chuỗi YYYY-MM-DD hoặc YYYY-MM-DDTHH:mm không múi giờ -> hiểu là UTC+7)
   */
  function toDate(input) {
    if (input === null || input === undefined || input === '') return null;
    if (input instanceof Date) {
      return Number.isNaN(input.getTime()) ? null : new Date(input.getTime());
    }
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) return null;
      const dt = new Date(input);
      return Number.isNaN(dt.getTime()) ? null : dt;
    }
    if (typeof input === 'string') {
      const s = input.trim();
      if (!s) return null;

      // Dạng ngày thuần YYYY-MM-DD -> 00:00:00+07:00
      const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
      if (dateOnly) {
        return createVnDate({
          year: parseInt(dateOnly[1], 10),
          month: parseInt(dateOnly[2], 10),
          day: parseInt(dateOnly[3], 10),
          hour: 0,
          minute: 0,
          second: 0
        });
      }

      // Dạng YYYY-MM-DDTHH:mm hoặc YYYY-MM-DD HH:mm(:ss) KHÔNG có offset -> luôn hiểu là giờ Việt Nam UTC+7
      const localNoTz = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
      if (localNoTz) {
        return createVnDate({
          year: parseInt(localNoTz[1], 10),
          month: parseInt(localNoTz[2], 10),
          day: parseInt(localNoTz[3], 10),
          hour: parseInt(localNoTz[4], 10),
          minute: parseInt(localNoTz[5], 10),
          second: localNoTz[6] ? parseInt(localNoTz[6], 10) : 0
        });
      }

      const parsed = new Date(s);
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    }
    return null;
  }

  /**
   * Trích xuất các thành phần ngày/giờ/thứ theo giờ Việt Nam (Asia/Ho_Chi_Minh) bằng Intl.DateTimeFormat hourCycle 'h23'
   */
  function getVnParts(input) {
    const dt = toDate(input);
    if (!dt) return null;

    const dtf = new Intl.DateTimeFormat('en-GB', {
      timeZone: VN_TIME_ZONE,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    const map = {};
    dtf.formatToParts(dt).forEach(part => {
      if (part.type !== 'literal') map[part.type] = part.value;
    });

    const year = parseInt(map.year, 10);
    const month = parseInt(map.month, 10);
    const day = parseInt(map.day, 10);
    // An toàn tuyệt đối nếu engine cũ trả '24' lúc nửa đêm
    const rawHour = parseInt(map.hour, 10);
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = parseInt(map.minute, 10);
    const second = parseInt(map.second, 10);

    // Tính thứ trong tuần theo đúng ngày lịch Việt Nam (0 = Chủ Nhật .. 6 = Thứ Bảy)
    const weekdayIndex = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    const weekdayName = WEEKDAY_NAMES_VI[weekdayIndex] || '';

    return {
      year,
      month,
      day,
      hour,
      minute,
      second,
      dateInputValue: `${pad4(year)}-${pad2(month)}-${pad2(day)}`,
      weekdayIndex,
      weekdayName,
      isoVn: `${pad4(year)}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}+07:00`,
      isoUtc: dt.toISOString(),
      ms: dt.getTime()
    };
  }

  /**
   * Định dạng chuẩn hệ thống: "HH:mm dd/MM/yyyy" (24 giờ, Asia/Ho_Chi_Minh)
   */
  function formatDateTime(input, options = {}) {
    const { withSeconds = false, fallback = '--' } = options || {};
    const p = getVnParts(input);
    if (!p) return fallback;
    const timeStr = withSeconds
      ? `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`
      : `${pad2(p.hour)}:${pad2(p.minute)}`;
    return `${timeStr} ${pad2(p.day)}/${pad2(p.month)}/${pad4(p.year)}`;
  }

  /**
   * Định dạng ngày: "dd/MM/yyyy" theo giờ Việt Nam
   */
  function formatDate(input, options = {}) {
    const { fallback = '--' } = options || {};
    const p = getVnParts(input);
    if (!p) return fallback;
    return `${pad2(p.day)}/${pad2(p.month)}/${pad4(p.year)}`;
  }

  /**
   * Định dạng giờ 24h: "HH:mm" (hoặc "HH:mm:ss") theo giờ Việt Nam
   */
  function formatTime(input, options = {}) {
    const { withSeconds = false, fallback = '--' } = options || {};
    const p = getVnParts(input);
    if (!p) return fallback;
    return withSeconds
      ? `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`
      : `${pad2(p.hour)}:${pad2(p.minute)}`;
  }

  /**
   * Thứ trong tuần theo giờ Việt Nam (ví dụ: "Thứ Bảy", "Chủ Nhật")
   */
  function formatWeekday(input) {
    const p = getVnParts(input);
    return p ? p.weekdayName : '';
  }

  /**
   * Mô tả khoảng thời gian còn lại hoặc đã quá hạn so với hiện tại
   */
  function formatRelativeDelta(targetInput, nowInput = new Date()) {
    const target = toDate(targetInput);
    const now = toDate(nowInput) || new Date();
    if (!target) {
      return { valid: false, isPast: false, isWithinOneHour: false, diffMs: 0, text: '' };
    }

    const diffMs = target.getTime() - now.getTime();
    const isPast = diffMs <= 0;
    const isWithinOneHour = !isPast && diffMs < ONE_HOUR_MS;
    const absMs = Math.abs(diffMs);

    const totalMinutes = Math.floor(absMs / ONE_MINUTE_MS);
    const days = Math.floor(totalMinutes / (60 * 24));
    const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
    const mins = totalMinutes % 60;

    let span = '';
    if (days > 0) {
      span = hours > 0 ? `${days} ngày ${hours} giờ` : `${days} ngày`;
    } else if (hours > 0) {
      span = mins > 0 ? `${hours} giờ ${mins} phút` : `${hours} giờ`;
    } else if (mins > 0) {
      span = `${mins} phút`;
    } else {
      span = 'dưới 1 phút';
    }

    return {
      valid: true,
      isPast,
      isWithinOneHour,
      diffMs,
      text: isPast ? `đã quá hạn ${span}` : `còn ${span}`
    };
  }

  /**
   * Dòng xác nhận hạn chót đầy đủ bằng chữ:
   * Ví dụ: "22:00 Thứ Bảy 14/12/2026 · còn 2 ngày 3 giờ"
   */
  function formatDeadlineSummary(targetInput, nowInput = new Date()) {
    const p = getVnParts(targetInput);
    if (!p) return '';
    const rel = formatRelativeDelta(targetInput, nowInput);
    const base = `${pad2(p.hour)}:${pad2(p.minute)} ${p.weekdayName} ${pad2(p.day)}/${pad2(p.month)}/${pad4(p.year)}`;
    return rel.text ? `${base} · ${rel.text}` : base;
  }

  /**
   * Cộng số ngày lịch (theo lịch Việt Nam) và đặt giờ phút cụ thể
   */
  function addVnDaysAtTime(daysToAdd, hour = 22, minute = 0, nowInput = new Date()) {
    const nowP = getVnParts(nowInput) || getVnParts(new Date());
    const shifted = new Date(Date.UTC(nowP.year, nowP.month - 1, nowP.day + Number(daysToAdd || 0)));
    return buildVnIso({
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour,
      minute,
      second: 0
    });
  }

  /**
   * Mặc định hạn nộp luôn nằm trong TƯƠNG LAI theo giờ Việt Nam: Ngày mai 22:00
   */
  function getDefaultFutureDeadlineIso(nowInput = new Date()) {
    return addVnDaysAtTime(1, 22, 0, nowInput);
  }

  /**
   * Tính thời điểm Chủ Nhật 22:00 sắp tới theo giờ Việt Nam
   */
  function getNextSunday22Iso(nowInput = new Date()) {
    const now = toDate(nowInput) || new Date();
    const p = getVnParts(now);
    // weekdayIndex: 0 = Chủ Nhật, 1 = Thứ Hai ... 6 = Thứ Bảy
    let daysUntilSun = (7 - p.weekdayIndex) % 7;
    if (daysUntilSun === 0) {
      // Hôm nay là Chủ Nhật: nếu đã từ 22:00 trở đi thì nhảy sang Chủ Nhật tuần sau
      const tonight22 = createVnDate({
        year: p.year,
        month: p.month,
        day: p.day,
        hour: 22,
        minute: 0,
        second: 0
      });
      if (!tonight22 || tonight22.getTime() <= now.getTime()) {
        daysUntilSun = 7;
      }
    }
    return addVnDaysAtTime(daysUntilSun, 22, 0, now);
  }

  /**
   * Tạo chuỗi ISO gửi lên server (timestamptz) từ mọi đầu vào (Date, ISO, YYYY-MM-DDTHH:mm)
   */
  function toServerIso(input) {
    const p = getVnParts(input);
    return p ? p.isoVn : '';
  }

  /**
   * Kiểm tra đã quá hạn so với hiện tại chưa
   */
  function isPastDue(input, nowInput = new Date()) {
    const dt = toDate(input);
    const now = toDate(nowInput) || new Date();
    if (!dt) return false;
    return now.getTime() > dt.getTime();
  }

  /**
   * Lấy ngày YYYY-MM-DD hiện tại theo giờ Việt Nam
   */
  function getTodayVnDateStr(nowInput = new Date()) {
    const p = getVnParts(nowInput) || getVnParts(new Date());
    return p.dateInputValue;
  }

  // ===========================================================================
  // BỘ CHỌN NGÀY GIỜ 24 GIỜ DÙNG CHUNG (THAY THẾ HOÀN TOÀN datetime-local)
  // ===========================================================================
  function mountPicker(containerEl, options = {}) {
    if (!containerEl) return null;
    const uid = ++pickerIdSeq;
    const hiddenInputId = options.hiddenInputId || `dtvn-hidden-${uid}`;
    const labelPrefix = options.labelPrefix || 'Hạn nộp';
    const allowPastOverride = options.allowPastOverride !== false;
    const onChange = typeof options.onChange === 'function' ? options.onChange : null;

    const hourOptionsHtml = Array.from({ length: 24 }, (_, h) => {
      const hh = pad2(h);
      return `<option value="${hh}">${hh}</option>`;
    }).join('');

    const minutePresetSteps = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'];
    const minuteDatalistId = `dtvn-min-list-${uid}`;

    containerEl.innerHTML = `
      <div class="dtvn-picker" id="dtvn-picker-wrap-${uid}">
        <input type="hidden" id="${escapeHtml(hiddenInputId)}" value="">
        <div class="dtvn-inputs-row">
          <div class="dtvn-field dtvn-field-date">
            <label class="dtvn-sublabel" for="dtvn-date-${uid}">Ngày</label>
            <input type="date" id="dtvn-date-${uid}" class="form-control dtvn-date-input" required>
          </div>
          <div class="dtvn-field dtvn-field-time">
            <label class="dtvn-sublabel" for="dtvn-hour-${uid}">Giờ : Phút <span class="dtvn-badge-24h">24 giờ</span></label>
            <div class="dtvn-time-group">
              <select id="dtvn-hour-${uid}" class="form-control dtvn-hour-select" aria-label="Chọn giờ theo định dạng 24 giờ (00 đến 23)">
                ${hourOptionsHtml}
              </select>
              <span class="dtvn-time-colon" aria-hidden="true">:</span>
              <input
                type="text"
                inputmode="numeric"
                maxlength="2"
                id="dtvn-minute-${uid}"
                class="form-control dtvn-minute-input"
                list="${minuteDatalistId}"
                value="00"
                placeholder="00"
                aria-label="Chọn hoặc nhập phút (00 đến 59)"
              >
              <datalist id="${minuteDatalistId}">
                ${minutePresetSteps.map(m => `<option value="${m}"></option>`).join('')}
              </datalist>
            </div>
          </div>
        </div>

        <div class="dtvn-presets" role="group" aria-label="Chọn nhanh hạn chót">
          <button type="button" class="dtvn-preset-btn" data-preset="today22">Hôm nay 22:00</button>
          <button type="button" class="dtvn-preset-btn" data-preset="tomorrow22">Ngày mai 22:00</button>
          <button type="button" class="dtvn-preset-btn" data-preset="plus3d">+3 ngày</button>
          <button type="button" class="dtvn-preset-btn" data-preset="weekend">Cuối tuần (CN 22:00)</button>
        </div>

        <div class="dtvn-preview" id="dtvn-preview-${uid}" aria-live="polite"></div>

        ${allowPastOverride ? `
          <label class="dtvn-past-override" id="dtvn-past-override-wrap-${uid}" style="display: none;">
            <input type="checkbox" id="dtvn-past-override-${uid}">
            <span>Tôi cố ý đặt hạn chót trong quá khứ</span>
          </label>
        ` : ''}
      </div>
    `;

    const wrapEl = containerEl.querySelector(`#dtvn-picker-wrap-${uid}`);
    const hiddenEl = containerEl.querySelector(`#${hiddenInputId}`);
    const dateEl = containerEl.querySelector(`#dtvn-date-${uid}`);
    const hourEl = containerEl.querySelector(`#dtvn-hour-${uid}`);
    const minuteEl = containerEl.querySelector(`#dtvn-minute-${uid}`);
    const previewEl = containerEl.querySelector(`#dtvn-preview-${uid}`);
    const pastWrapEl = containerEl.querySelector(`#dtvn-past-override-wrap-${uid}`);
    const pastCheckEl = containerEl.querySelector(`#dtvn-past-override-${uid}`);

    function parseMinuteValue() {
      const raw = String(minuteEl ? minuteEl.value : '').trim();
      if (raw === '') return NaN;
      if (!/^\d{1,2}$/.test(raw)) return NaN;
      const num = parseInt(raw, 10);
      return (num >= 0 && num <= 59) ? num : NaN;
    }

    function readCurrentIso() {
      const dVal = String(dateEl ? dateEl.value : '').trim();
      const mDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dVal);
      if (!mDate) return '';
      const hVal = parseInt(hourEl ? hourEl.value : '', 10);
      const minVal = parseMinuteValue();
      if (!Number.isInteger(hVal) || hVal < 0 || hVal > 23) return '';
      if (!Number.isInteger(minVal) || minVal < 0 || minVal > 59) return '';
      return buildVnIso({
        year: parseInt(mDate[1], 10),
        month: parseInt(mDate[2], 10),
        day: parseInt(mDate[3], 10),
        hour: hVal,
        minute: minVal,
        second: 0
      });
    }

    function getValidationState(nowInput = new Date()) {
      const iso = readCurrentIso();
      if (!iso) {
        return {
          valid: false,
          isPast: false,
          isWithinOneHour: false,
          allowPastConfirmed: false,
          blocked: true,
          iso: '',
          summaryText: '',
          errorText: 'Vui lòng chọn ngày hợp lệ, giờ từ 00–23 và phút từ 00–59.'
        };
      }
      const rel = formatRelativeDelta(iso, nowInput);
      const summaryText = formatDeadlineSummary(iso, nowInput);
      const allowPastConfirmed = Boolean(pastCheckEl && pastCheckEl.checked);
      const blocked = rel.isPast && !allowPastConfirmed;
      return {
        valid: true,
        isPast: rel.isPast,
        isWithinOneHour: rel.isWithinOneHour,
        allowPastConfirmed,
        blocked,
        iso,
        summaryText,
        errorText: blocked ? 'Hạn chót đã qua rồi, hãy chọn lại' : ''
      };
    }

    function syncView({ emit = false } = {}) {
      const st = getValidationState();
      if (hiddenEl) hiddenEl.value = st.iso;

      if (wrapEl) {
        wrapEl.classList.toggle('is-error', !st.valid || st.blocked);
        wrapEl.classList.toggle('is-warning', st.valid && !st.blocked && (st.isWithinOneHour || (st.isPast && st.allowPastConfirmed)));
      }

      if (pastWrapEl) {
        pastWrapEl.style.display = (st.valid && st.isPast) ? 'flex' : 'none';
        if (!st.isPast && pastCheckEl) {
          pastCheckEl.checked = false;
        }
      }

      if (previewEl) {
        if (!st.valid) {
          previewEl.className = 'dtvn-preview is-danger';
          previewEl.textContent = `❌ ${st.errorText}`;
        } else if (st.isPast) {
          previewEl.className = 'dtvn-preview is-danger';
          previewEl.textContent = st.allowPastConfirmed
            ? `⚠️ Đã xác nhận đặt trong quá khứ — ${labelPrefix}: ${st.summaryText}`
            : `❌ Hạn chót đã qua rồi, hãy chọn lại (${st.summaryText})`;
        } else if (st.isWithinOneHour) {
          previewEl.className = 'dtvn-preview is-warning';
          previewEl.textContent = `⚠️ Hạn rất gấp (dưới 1 giờ) — ${labelPrefix}: ${st.summaryText}`;
        } else {
          previewEl.className = 'dtvn-preview is-ok';
          previewEl.textContent = `📅 ${labelPrefix}: ${st.summaryText}`;
        }
      }

      if (emit && onChange) {
        try {
          onChange(st);
        } catch (err) {
          console.warn('Lỗi callback onChange DateTimeVN:', err);
        }
      }
      return st;
    }

    function setIso(isoOrDate, { emit = true } = {}) {
      const p = getVnParts(isoOrDate) || getVnParts(getDefaultFutureDeadlineIso());
      if (!p) return;
      if (dateEl) dateEl.value = p.dateInputValue;
      if (hourEl) hourEl.value = pad2(p.hour);
      if (minuteEl) minuteEl.value = pad2(p.minute);
      if (pastCheckEl) pastCheckEl.checked = false;
      syncView({ emit });
    }

    function setDefaultFuture({ emit = true } = {}) {
      setIso(getDefaultFutureDeadlineIso(), { emit });
    }

    function normalizeMinuteInput() {
      if (!minuteEl) return;
      const raw = String(minuteEl.value || '').trim();
      if (raw === '') {
        minuteEl.value = '00';
      } else if (/^\d{1,2}$/.test(raw)) {
        const n = Math.min(59, Math.max(0, parseInt(raw, 10)));
        minuteEl.value = pad2(n);
      }
      syncView({ emit: true });
    }

    if (dateEl) {
      dateEl.addEventListener('change', () => {
        if (pastCheckEl) pastCheckEl.checked = false;
        syncView({ emit: true });
      });
      dateEl.addEventListener('input', () => syncView({ emit: true }));
    }

    if (hourEl) {
      hourEl.addEventListener('change', () => {
        if (pastCheckEl) pastCheckEl.checked = false;
        syncView({ emit: true });
      });
    }

    if (minuteEl) {
      minuteEl.addEventListener('input', () => {
        // Chỉ cho phép nhập số
        const digits = String(minuteEl.value || '').replace(/\D+/g, '').slice(0, 2);
        if (minuteEl.value !== digits) minuteEl.value = digits;
        if (pastCheckEl) pastCheckEl.checked = false;
        syncView({ emit: true });
      });
      minuteEl.addEventListener('blur', normalizeMinuteInput);
      minuteEl.addEventListener('change', normalizeMinuteInput);
      minuteEl.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const cur = Number.isInteger(parseMinuteValue()) ? parseMinuteValue() : 0;
          const step = e.key === 'ArrowUp' ? 5 : -5;
          const next = (cur + step + 60) % 60;
          minuteEl.value = pad2(next);
          if (pastCheckEl) pastCheckEl.checked = false;
          syncView({ emit: true });
        }
      });
    }

    if (pastCheckEl) {
      pastCheckEl.addEventListener('change', () => syncView({ emit: true }));
    }

    containerEl.querySelectorAll('.dtvn-preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const preset = btn.getAttribute('data-preset');
        const now = new Date();
        let targetIso = '';
        if (preset === 'today22') {
          targetIso = addVnDaysAtTime(0, 22, 0, now);
        } else if (preset === 'tomorrow22') {
          targetIso = addVnDaysAtTime(1, 22, 0, now);
        } else if (preset === 'plus3d') {
          targetIso = addVnDaysAtTime(3, 22, 0, now);
        } else if (preset === 'weekend') {
          targetIso = getNextSunday22Iso(now);
        }
        if (targetIso) setIso(targetIso, { emit: true });
      });
    });

    // Khởi tạo giá trị mặc định trong tương lai (Ngày mai 22:00)
    if (options.initialIso) {
      setIso(options.initialIso, { emit: false });
    } else {
      setDefaultFuture({ emit: false });
    }

    return {
      getIso: () => readCurrentIso(),
      setIso,
      setDefaultFuture,
      getValidationState,
      refresh: () => syncView({ emit: true }),
      focus: () => {
        if (dateEl) {
          try { dateEl.focus(); } catch (_) {}
        }
      }
    };
  }

  // ===========================================================================
  // HỘP THOẠI XÁC NHẬN TÓM TẮT TRƯỚC KHI GIAO BÀI
  // ===========================================================================
  function openAssignConfirmModal({
    title = '',
    className = '',
    dueIso = '',
    rewardXp = 30,
    extraLine = '',
    confirmLabel = 'Xác nhận giao bài'
  } = {}) {
    return new Promise((resolve) => {
      if (typeof document === 'undefined' || !document.body) {
        resolve(true);
        return;
      }

      const MODAL_ID = 'modal-dtvn-assign-confirm';
      let overlay = document.getElementById(MODAL_ID);
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = MODAL_ID;
        overlay.className = 'modal-overlay dtvn-confirm-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-labelledby', 'dtvn-confirm-title');
        overlay.innerHTML = `
          <div class="modal-card dtvn-confirm-card">
            <div class="modal-header">
              <h3 class="modal-title" id="dtvn-confirm-title">📋 Xác nhận thông tin giao bài</h3>
              <button type="button" class="modal-close" id="dtvn-confirm-close-x" aria-label="Đóng">&times;</button>
            </div>
            <div class="modal-body" id="dtvn-confirm-body"></div>
            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" id="dtvn-confirm-cancel">Quay lại chỉnh sửa</button>
              <button type="button" class="btn btn-primary" id="dtvn-confirm-ok">Xác nhận giao bài</button>
            </div>
          </div>
        `;
        document.body.appendChild(overlay);
      }

      const bodyEl = document.getElementById('dtvn-confirm-body');
      const btnCancel = document.getElementById('dtvn-confirm-cancel');
      const btnCloseX = document.getElementById('dtvn-confirm-close-x');
      const btnOk = document.getElementById('dtvn-confirm-ok');

      const rel = formatRelativeDelta(dueIso);
      const summaryStr = formatDeadlineSummary(dueIso) || formatDateTime(dueIso);
      const xpVal = Number.isFinite(Number(rewardXp)) ? Number(rewardXp) : 30;

      let noticeHtml = '';
      if (rel.isPast) {
        noticeHtml = `
          <div class="dtvn-confirm-warn is-danger">
            ⚠️ <strong>Lưu ý:</strong> Hạn nộp này đã ở trong quá khứ (${escapeHtml(rel.text)}). Học viên vào sẽ thấy bài đã quá hạn ngay lập tức.
          </div>
        `;
      } else if (rel.isWithinOneHour) {
        noticeHtml = `
          <div class="dtvn-confirm-warn is-warning">
            ⚠️ <strong>Cảnh báo:</strong> Hạn nộp chỉ ${escapeHtml(rel.text)} — học viên có thể không kịp hoàn thành.
          </div>
        `;
      }

      if (bodyEl) {
        bodyEl.innerHTML = `
          ${noticeHtml}
          <div class="dtvn-confirm-summary">
            <div class="dtvn-confirm-row">
              <span class="dtvn-confirm-label">Tên bài tập</span>
              <strong class="dtvn-confirm-val">${escapeHtml(title || '(Chưa đặt tên)')}</strong>
            </div>
            ${className ? `
              <div class="dtvn-confirm-row">
                <span class="dtvn-confirm-label">Lớp học</span>
                <strong class="dtvn-confirm-val">${escapeHtml(className)}</strong>
              </div>
            ` : ''}
            <div class="dtvn-confirm-row">
              <span class="dtvn-confirm-label">Hạn nộp (24 giờ VN)</span>
              <strong class="dtvn-confirm-val ${rel.isPast ? 'is-danger' : (rel.isWithinOneHour ? 'is-warning' : 'is-ok')}">${escapeHtml(summaryStr)}</strong>
            </div>
            <div class="dtvn-confirm-row">
              <span class="dtvn-confirm-label">Thưởng hoàn thành</span>
              <strong class="dtvn-confirm-val">+${xpVal} XP</strong>
            </div>
            ${extraLine ? `
              <div class="dtvn-confirm-row">
                <span class="dtvn-confirm-label">Chi tiết</span>
                <strong class="dtvn-confirm-val">${escapeHtml(extraLine)}</strong>
              </div>
            ` : ''}
          </div>
        `;
      }

      if (btnOk) btnOk.textContent = confirmLabel || 'Xác nhận giao bài';

      let settled = false;
      function finish(result) {
        if (settled) return;
        settled = true;
        overlay.classList.remove('active');
        document.removeEventListener('keydown', onEsc);
        resolve(result);
      }

      function onEsc(e) {
        if (e.key === 'Escape') finish(false);
      }

      if (btnCancel) btnCancel.onclick = () => finish(false);
      if (btnCloseX) btnCloseX.onclick = () => finish(false);
      if (btnOk) btnOk.onclick = () => finish(true);
      overlay.onclick = (e) => {
        if (e.target === overlay) finish(false);
      };
      document.addEventListener('keydown', onEsc);

      overlay.classList.add('active');
      if (btnOk) {
        try { btnOk.focus(); } catch (_) {}
      }
    });
  }

  const DateTimeVN = {
    VN_TIME_ZONE,
    VN_OFFSET_MS,
    isValidCalendarParts,
    createVnDate,
    buildVnIso,
    toDate,
    getVnParts,
    formatDateTime,
    formatDate,
    formatTime,
    formatWeekday,
    formatRelativeDelta,
    formatDeadlineSummary,
    addVnDaysAtTime,
    getDefaultFutureDeadlineIso,
    getNextSunday22Iso,
    toServerIso,
    isPastDue,
    getTodayVnDateStr,
    mountPicker,
    openAssignConfirmModal
  };

  if (typeof globalScope !== 'undefined') {
    globalScope.DateTimeVN = DateTimeVN;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = DateTimeVN;
  }
})(typeof window !== 'undefined' ? window : globalThis);
