/**
 * MODULE DÙNG CHUNG CHO BÀI TẬP TỰ SOẠN (CUSTOM ASSIGNMENTS - QUIZLET / QUIZIZZ)
 * Dùng cho:
 *  - Trình soạn câu hỏi giáo viên (admin-custom-assignment.js)
 *  - Màn hình làm bài & kết quả học viên (student-custom-assignment.js)
 *  - Unit tests chuẩn hóa / sinh câu hỏi / kiểm tra hợp lệ
 */
(function (global) {
  'use strict';

  const MAX_QUESTIONS = 100;
  const MAX_WORD_ORDER_ALTERNATIVES = 20;
  const LIMITS = {
    TITLE: 250,
    DESCRIPTION: 2000,
    PROMPT: 2000,
    OPTION: 300,
    EXPLANATION: 2000,
    ANSWER_ITEM: 400,
    MIN_OPTIONS: 2,
    MAX_OPTIONS: 6,
    MIN_PAIRS: 2,
    MAX_PAIRS: 12,
    MAX_BLANKS: 10,
    MAX_TOKENS: 40,
    MAX_WORD_ORDER_ALTERNATIVES,
    DICTATION_SCRIPT: 400,
    DICTATION_MEANING: 500,
    DICTATION_MAX_VARIANTS: 20,
    DICTATION_MAX_PLAYS: 50,
    DICTATION_MAX_FILE_BYTES: 5 * 1024 * 1024
  };

  const DICTATION_ALLOWED_EXTS = ['mp3', 'm4a', 'wav', 'aac', 'ogg', 'webm'];
  const DICTATION_SAFARI_WARN_EXTS = ['ogg', 'webm'];
  const DICTATION_SPEEDS = [0.75, 1, 1.25];

  const QUESTION_TYPES = {
    mcq: {
      key: 'mcq',
      icon: '🔘',
      label: 'Trắc nghiệm',
      shortLabel: 'Trắc nghiệm',
      desc: '2–6 lựa chọn, chọn một hoặc nhiều đáp án đúng'
    },
    true_false: {
      key: 'true_false',
      icon: '⚖️',
      label: 'Đúng / Sai',
      shortLabel: 'Đúng / Sai',
      desc: 'Khẳng định đúng hoặc sai'
    },
    fill_blank: {
      key: 'fill_blank',
      icon: '✍️',
      label: 'Điền từ vào chỗ trống',
      shortLabel: 'Điền từ',
      desc: 'Đánh dấu ___ trong câu; hỗ trợ gõ hoặc chọn ngân hàng từ'
    },
    translation: {
      key: 'translation',
      icon: '🌐',
      label: 'Dịch câu',
      shortLabel: 'Dịch câu',
      desc: 'Việt→Trung hoặc Trung→Việt; nhiều đáp án hoặc chờ giáo viên chấm'
    },
    word_order: {
      key: 'word_order',
      icon: '🧩',
      label: 'Sắp xếp từ thành câu',
      shortLabel: 'Sắp xếp từ',
      desc: 'Tách mảnh tự động/thủ công, thêm mảnh gây nhiễu'
    },
    matching: {
      key: 'matching',
      icon: '🔗',
      label: 'Nối cặp (Quizlet Match)',
      shortLabel: 'Nối cặp',
      desc: 'Nối đúng 2–12 cặp Hán tự - Nghĩa hoặc cặp tự do'
    },
    dictation: {
      key: 'dictation',
      icon: '🎧',
      label: 'Nghe viết',
      shortLabel: 'Nghe viết',
      desc: 'Nghe file âm thanh và gõ lại chữ Hán hoặc Pinyin'
    }
  };

  function safeStr(val, fallback = '') {
    if (val === null || val === undefined) return fallback;
    const s = String(val);
    const trimmed = s.trim();
    if (!trimmed || trimmed.toLowerCase() === 'undefined' || trimmed.toLowerCase() === 'null') {
      return fallback;
    }
    return s;
  }

  function escapeHtml(str) {
    return safeStr(str, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function logRpcError(context, err) {
    const e = err && typeof err === 'object' ? err : { message: err ? String(err) : 'Unknown error' };
    console.error(`[CustomAssignment] ${context || 'Lỗi RPC'}:`, {
      message: e.message || null,
      code: e.code || null,
      details: e.details || null,
      hint: e.hint || null,
      status: e.status ?? e.statusCode ?? null,
      error: err
    });
  }

  function formatRpcError(err, fallbackMsg = 'Đã xảy ra lỗi khi kết nối máy chủ. Vui lòng thử lại!', actionPrefix = '') {
    const raw = (err && (err.message || err.details || err.hint))
      ? String(err.message || err.details || err.hint)
      : (err ? String(err) : '');
    const code = (err && err.code) ? String(err.code).trim() : '';
    const lower = raw.toLowerCase();
    const prefix = actionPrefix ? `${actionPrefix.trim()} ` : '';

    if (
      code === 'PGRST202' ||
      code === '42883' ||
      lower.includes('could not find the function') ||
      lower.includes('in the schema cache')
    ) {
      return `${prefix}Lỗi SQL/DB (${code || 'SCHEMA'}): Hệ thống chưa cập nhật hàm xử lý trên cơ sở dữ liệu, hãy chạy Migration SQL mới nhất và tải lại schema.`;
    }
    if (
      code === '42P01' ||
      code === '42703' ||
      (lower.includes('relation') && lower.includes('does not exist')) ||
      (lower.includes('column') && lower.includes('does not exist'))
    ) {
      return `${prefix}Lỗi SQL/DB (${code || 'SCHEMA'}): Cấu trúc bảng/cột trên cơ sở dữ liệu chưa đồng bộ, hãy chạy lại Migration SQL.`;
    }
    if (
      lower.includes('failed to fetch') ||
      lower.includes('networkerror') ||
      lower.includes('network request failed') ||
      lower.includes('load failed') ||
      lower.includes('network') ||
      lower.includes('timeout') ||
      lower.includes('internet_disconnected')
    ) {
      return `${prefix}Lỗi kết nối: Không thể kết nối tới máy chủ. Vui lòng kiểm tra mạng và thử lại.`;
    }
    if (
      code === '42501' ||
      code === 'PGRST301' ||
      code === 'PGRST302' ||
      lower.includes('jwt expired') ||
      lower.includes('not authenticated') ||
      lower.includes('row-level security') ||
      lower.includes('permission denied') ||
      lower.includes('insufficient_privilege')
    ) {
      return `${prefix}Lỗi quyền truy cập: Phiên đăng nhập đã hết hạn hoặc bạn không có quyền xem dữ liệu lớp này. Vui lòng đăng nhập lại.`;
    }
    if (raw && /[^\x00-\x7F]/.test(raw)) {
      if (lower.includes('không có quyền') || lower.includes('chưa đăng nhập') || lower.includes('phụ trách')) {
        return `Lỗi quyền truy cập: ${raw}`;
      }
      return raw;
    }
    if (code) {
      return `${prefix}Lỗi SQL/DB (mã ${code}): ${raw || 'Truy vấn cơ sở dữ liệu gặp sự cố.'}`;
    }
    return fallbackMsg;
  }

  function toHalfWidth(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .normalize('NFC')
      .replace(/\u3000|\u00A0/g, ' ')
      .replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
  }

  const PINYIN_STRIP_MAP = {
    'ā': 'a', 'á': 'a', 'ǎ': 'a', 'à': 'a',
    'ē': 'e', 'é': 'e', 'ě': 'e', 'è': 'e',
    'ī': 'i', 'í': 'i', 'ǐ': 'i', 'ì': 'i',
    'ō': 'o', 'ó': 'o', 'ǒ': 'o', 'ò': 'o',
    'ū': 'u', 'ú': 'u', 'ǔ': 'u', 'ù': 'u',
    'ǖ': 'u', 'ǘ': 'u', 'ǚ': 'u', 'ǜ': 'u', 'ü': 'u',
    'Ā': 'A', 'Á': 'A', 'Ǎ': 'A', 'À': 'A',
    'Ē': 'E', 'É': 'E', 'Ě': 'E', 'È': 'E',
    'Ī': 'I', 'Í': 'I', 'Ǐ': 'I', 'Ì': 'I',
    'Ō': 'O', 'Ó': 'O', 'Ǒ': 'O', 'Ò': 'O',
    'Ū': 'U', 'Ú': 'U', 'Ǔ': 'U', 'Ù': 'U',
    'Ǖ': 'U', 'Ǘ': 'U', 'Ǚ': 'U', 'Ǜ': 'U', 'Ü': 'U'
  };

  function normFillBlank(val, opts = {}) {
    const ignoreCase = opts.ignoreCase !== false;
    const ignorePinyinTones = Boolean(opts.ignorePinyinTones);
    const ignoreExtraSpaces = opts.ignoreExtraSpaces !== false;

    let res = toHalfWidth(val || '').replace(/[\uFEFF\u200B\u200C\u200D\u2060]/g, '');
    res = ignoreExtraSpaces ? res.trim().replace(/\s+/g, ' ') : res.trim();
    if (ignoreCase) res = res.toLowerCase();
    if (ignorePinyinTones) {
      res = Array.from(res).map(ch => PINYIN_STRIP_MAP[ch] || ch).join('');
    }
    return res;
  }

  function normTranslation(val, direction = 'vi_to_zh') {
    let res = toHalfWidth(val || '')
      .replace(/[\uFEFF\u200B\u200C\u200D\u2060]/g, '')
      .toLowerCase()
      .replace(/[.,?!;:'"“”‘’。，？！、：；（）()\[\]{}\-—…·~/`]+/g, ' ');
    const hasCjk = /[\u4E00-\u9FFF\u3400-\u4DBF]/.test(res);
    if (direction === 'vi_to_zh' || hasCjk) {
      return res.replace(/\s+/g, '');
    }
    return res.trim().replace(/\s+/g, ' ');
  }

  function normDictation(val, mode = 'hanzi', ignorePinyinTones = false) {
    let res = toHalfWidth(val || '')
      .replace(/[\uFEFF\u200B\u200C\u200D\u2060]/g, '')
      .normalize('NFC')
      .toLowerCase();

    // Bỏ nhãn người nói ("A:", "B:", "甲：", "乙：", "男：", "女：", ...) TRƯỚC bước u: -> ü và bỏ dấu câu
    // Chạy 2 lượt để xử lý nhãn liền nhau như "A:B: ..."; không cắt nhầm "lu:" hay "testA:..."
    const speakerLabelRe = /(^|[\s。！？!?；;])[a-z甲乙丙丁男女][:：]/g;
    res = res.replace(speakerLabelRe, '$1').replace(speakerLabelRe, '$1');

    // Thứ tự bắt buộc: đổi u: và v -> ü TRƯỚC khi xóa dấu câu (để giữ nguyên ':')
    if (mode === 'pinyin') {
      res = res.replace(/u:/g, 'ü').replace(/v/g, 'ü');
    }

    res = res
      .replace(/[.,?!;:'"“”‘’。，？！、：；（）()\[\]{}\-—…·~/`\\《》〈〉「」『』【】•_+=*&^%$#@|<>]+/g, '')
      .replace(/\s+/g, '');

    if (mode === 'pinyin' && ignorePinyinTones) {
      res = Array.from(res).map(ch => PINYIN_STRIP_MAP[ch] || ch).join('');
    }
    return res;
  }

  const DICT_PUNCT_CHAR_RE = /^[.,?!;:'"“”‘’。，？！、：；（）()\[\]{}\-—…·~/`\\《》〈〉「」『』【】•_+=*&^%$#@|<>]$/;
  const DICT_SPEAKER_CHAR_RE = /^[a-z甲乙丙丁男女]$/;
  const DICT_BOUNDARY_PUNCT_RE = /^[。！？!?；;]$/;

  /**
   * Phân tích cấu trúc gốc của script Nghe viết (bản JS tương đương _ca_dictation_layout trong SQL).
   * Trả về mảng phần tử theo đúng thứ tự gốc:
   *   { t: 'c', ch, ri } (ký tự được chấm, ri = chỉ số trong chuỗi chuẩn hóa)
   *   { t: 'p', ch }     (dấu câu không chấm)
   *   { t: 's', label }  (nhãn người nói không chấm)
   *   { t: 'sp' }        (khoảng trắng)
   *   { t: 'br' }        (xuống dòng)
   */
  function buildDictationLayout(script, mode = 'hanzi', ignorePinyinTones = false) {
    const effMode = (mode === 'pinyin') ? 'pinyin' : 'hanzi';
    const raw = String(script == null ? '' : script)
      .replace(/[\uFEFF\u200B\u200C\u200D\u2060]/g, '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .normalize('NFC');

    const rawChars = Array.from(raw);
    const len = rawChars.length;
    if (len === 0) return [];

    const hwChars = Array.from(toHalfWidth(raw));
    const tokens = [];
    let i = 0;
    let ri = 0;
    let atBoundary = true;

    while (i < len) {
      const ch = rawChars[i];
      const hw = hwChars[i] !== undefined ? hwChars[i] : ch;

      if (ch === '\n') {
        tokens.push({ t: 'br' });
        atBoundary = true;
        i += 1;
        continue;
      }

      if (/^\s$/.test(hw)) {
        tokens.push({ t: 'sp' });
        atBoundary = true;
        i += 1;
        continue;
      }

      if (atBoundary && i + 1 < len) {
        const nextHw = hwChars[i + 1] !== undefined ? hwChars[i + 1] : rawChars[i + 1];
        if (DICT_SPEAKER_CHAR_RE.test(hw.toLowerCase()) && nextHw === ':') {
          tokens.push({ t: 's', label: ch });
          atBoundary = true;
          i += 2;
          continue;
        }
      }

      if (effMode === 'pinyin' && hw.toLowerCase() === 'u' && i + 1 < len) {
        const nextHw = hwChars[i + 1] !== undefined ? hwChars[i + 1] : rawChars[i + 1];
        if (nextHw === ':') {
          tokens.push({ t: 'c', ch: 'ü', ri });
          ri += 1;
          atBoundary = false;
          i += 2;
          continue;
        }
      }

      if (DICT_PUNCT_CHAR_RE.test(hw)) {
        tokens.push({ t: 'p', ch });
        atBoundary = DICT_BOUNDARY_PUNCT_RE.test(hw) || DICT_BOUNDARY_PUNCT_RE.test(ch);
        i += 1;
        continue;
      }

      tokens.push({ t: 'c', ch, ri });
      ri += 1;
      atBoundary = false;
      i += 1;
    }

    return tokens;
  }

  /**
   * Định dạng tóm tắt văn bản script chuẩn (Đáp án chuẩn / Script chuẩn) giữ nguyên xuống dòng
   * và nhãn người nói dạng nhãn nhỏ (escape HTML toàn bộ nội dung).
   */
  function formatStructuredScriptHtml(rawScript) {
    const str = String(rawScript == null ? '' : rawScript)
      .replace(/[\uFEFF\u200B\u200C\u200D\u2060]/g, '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .trim();
    if (!str) return '';

    const tokens = buildDictationLayout(str, 'hanzi', false);
    const hasSpeaker = tokens.some(tok => tok.t === 's');
    if (!hasSpeaker) {
      return `<span class="dict-prewrap">${escapeHtml(str)}</span>`;
    }

    // Nhóm theo từng hàng (mỗi nhãn người nói hoặc xuống dòng bắt đầu 1 hàng mới)
    const rows = [];
    let cur = null;
    const ensureRow = () => {
      if (!cur) {
        cur = { label: '', text: '' };
        rows.push(cur);
      }
      return cur;
    };

    tokens.forEach(tok => {
      if (tok.t === 'br') {
        if (cur && (cur.label || cur.text.trim())) {
          cur = null;
        }
        return;
      }
      if (tok.t === 's') {
        cur = { label: tok.label, text: '' };
        rows.push(cur);
        return;
      }
      const r = ensureRow();
      if (tok.t === 'sp') {
        if (r.text.length > 0) r.text += ' ';
      } else if (tok.t === 'c' || tok.t === 'p') {
        r.text += tok.ch;
      }
    });

    return `<div class="dict-script-summary">${rows.map(r => {
      const lblHtml = r.label
        ? `<span class="dict-label is-inline">${escapeHtml(r.label)}:</span>`
        : '<span class="dict-label is-inline is-empty" aria-hidden="true"></span>';
      return `<div class="dict-script-summary-row">${lblHtml}<span class="dict-prewrap">${escapeHtml(r.text.trim())}</span></div>`;
    }).join('')}</div>`;
  }

  function makeLegendChip(dotClass, labelText) {
    const item = document.createElement('span');
    item.className = 'dict-legend-item';
    const dot = document.createElement('span');
    dot.className = `dict-legend-swatch ${dotClass}`;
    dot.setAttribute('aria-hidden', 'true');
    const txt = document.createElement('span');
    txt.textContent = labelText;
    item.appendChild(dot);
    item.appendChild(txt);
    return item;
  }

  /**
   * Chia mảng token của học viên theo đúng các dòng học viên đã gõ (KHÔNG dùng thông tin của script).
   */
  function splitStudentTokensByLines(tokens, rawStudentText, effMode) {
    const raw = String(rawStudentText == null ? '' : rawStudentText)
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n');
    if (!raw.includes('\n') || !Array.isArray(tokens) || tokens.length === 0) {
      return [tokens];
    }
    const rawLines = raw.split('\n');
    const lineCounts = rawLines.map(line => Array.from(normDictation(line, effMode, false)).length);
    const total = lineCounts.reduce((acc, n) => acc + n, 0);
    if (total !== tokens.length) {
      return [tokens];
    }
    const groups = [];
    let offset = 0;
    lineCounts.forEach(cnt => {
      if (cnt > 0) {
        groups.push(tokens.slice(offset, offset + cnt));
        offset += cnt;
      }
    });
    return groups.length > 0 ? groups : [tokens];
  }

  /**
   * Nhóm mảng layout thành từng hàng hiển thị (mỗi nhãn người nói hoặc xuống dòng bắt đầu 1 hàng mới).
   */
  function groupLayoutIntoRows(layout) {
    const rows = [];
    let current = null;
    const startRow = (speakerLabel = '') => {
      current = { speakerLabel, tokens: [] };
      rows.push(current);
      return current;
    };

    layout.forEach(tok => {
      if (!tok || typeof tok !== 'object') return;
      if (tok.t === 'br') {
        if (current && (current.speakerLabel || current.tokens.length > 0)) {
          current = null;
        }
        return;
      }
      if (tok.t === 's') {
        startRow(safeStr(tok.label, ''));
        return;
      }
      if (!current) startRow('');
      // Bỏ khoảng trắng đầu hàng (ví dụ ngay sau "A:" hoặc sau xuống dòng)
      if (tok.t === 'sp' && current.tokens.length === 0) {
        return;
      }
      current.tokens.push(tok);
    });

    // Cắt khoảng trắng dư ở cuối mỗi hàng
    rows.forEach(r => {
      while (r.tokens.length > 0 && r.tokens[r.tokens.length - 1].t === 'sp') {
        r.tokens.pop();
      }
    });

    return rows.filter(r => r.speakerLabel || r.tokens.length > 0);
  }

  /**
   * Dựng khối DOM so sánh bài gõ Nghe viết (dùng chung cho học viên, giáo viên và xem trước).
   * Bắt buộc dựng hoàn toàn bằng createElement + textContent; khi !canReveal tuyệt đối không gắn
   * chữ đúng hay thông tin cấu trúc script (nhãn, dấu câu, số lượt thoại) vào DOM.
   */
  function renderDictationComparison({
    alignment = [],
    layout = null,
    typingMode = 'hanzi',
    canReveal = true,
    accuracyPercent = null,
    fallbackStudentText = ''
  } = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'dict-compare-wrap';

    const allowReveal = Boolean(canReveal);
    const rawAlign = Array.isArray(alignment)
      ? alignment.filter(tok => tok && typeof tok === 'object')
      : [];

    let effMode = typingMode || 'hanzi';
    if (effMode !== 'hanzi' && effMode !== 'pinyin') {
      const sampleText = rawAlign
        .map(t => safeStr(t.got, safeStr(t.ch, '')))
        .join('') + safeStr(fallbackStudentText, '');
      effMode = /[\u4E00-\u9FFF\u3400-\u4DBF]/.test(sampleText) ? 'hanzi' : 'pinyin';
    }
    const isPinyin = effMode === 'pinyin';

    if (rawAlign.length === 0) {
      const emptyBox = document.createElement('div');
      emptyBox.className = 'dict-compare-empty dict-prewrap';
      const fallback = safeStr(fallbackStudentText, '').trim();
      emptyBox.textContent = fallback || '(Chưa nhập câu trả lời)';
      wrap.appendChild(emptyBox);
      return wrap;
    }

    const okCount = rawAlign.filter(tok => tok.op === 'match' || tok.op === 'ok').length;
    const computedAcc = Math.round((okCount / rawAlign.length) * 100);
    const hasNumericAcc = (accuracyPercent !== null && accuracyPercent !== undefined && Number.isFinite(Number(accuracyPercent)));
    const effAcc = hasNumericAcc ? Number(accuracyPercent) : computedAcc;
    const isDivergent = (effAcc < 30) || (computedAcc < 30);

    // Ánh xạ tuần tự alignment -> chỉ số ký tự tham chiếu (ri) & danh sách ins đi kèm
    const refOps = [];
    const insBeforeFirst = [];
    const insAfter = new Map(); // prevRi -> Array<tok>
    rawAlign.forEach(tok => {
      const op = tok.op;
      if (op === 'match' || op === 'sub' || op === 'del') {
        refOps.push(tok);
      } else if (op === 'ins') {
        if (refOps.length === 0) {
          insBeforeFirst.push(tok);
        } else {
          const prevRi = refOps.length - 1;
          if (!insAfter.has(prevRi)) insAfter.set(prevRi, []);
          insAfter.get(prevRi).push(tok);
        }
      }
    });

    // Kiểm tra chéo layout CHỈ KHI allowReveal === true
    let validLayout = null;
    if (allowReveal && Array.isArray(layout) && layout.length > 0) {
      const layoutCharCount = layout.filter(tok => tok && tok.t === 'c').length;
      if (layoutCharCount === refOps.length) {
        validLayout = layout;
      } else {
        console.warn('[Dictation] Lệch số ký tự giữa layout và alignment — dùng hiển thị dự phòng:', {
          layoutCharCount,
          refCount: refOps.length
        });
      }
    }

    const hasLayoutMeta = Boolean(
      allowReveal && validLayout && validLayout.some(tok => tok && (tok.t === 's' || tok.t === 'p'))
    );

    const appendLegend = () => {
      const legend = document.createElement('div');
      legend.className = 'dict-compare-legend';
      legend.appendChild(makeLegendChip('is-correct', 'Xanh: đúng'));
      legend.appendChild(makeLegendChip('is-wrong', 'Xám gạch ngang: sai hoặc thừa'));
      if (allowReveal) {
        legend.appendChild(makeLegendChip('is-missing', 'Viền nét đứt: chưa gõ được'));
      }
      wrap.appendChild(legend);

      if (hasLayoutMeta) {
        const metaNote = document.createElement('div');
        metaNote.className = 'dict-meta-note';
        metaNote.textContent = 'Dấu câu và nhãn người nói không bị chấm.';
        wrap.appendChild(metaNote);
      }
    };

    const appendStudentTokenLine = (targetParent, tokensLine) => {
      if (isPinyin) {
        const pyFlow = document.createElement('div');
        pyFlow.className = 'dict-pinyin-flow';
        let pOk = null;
        let pBuf = '';
        const flushPy = () => {
          if (!pBuf) return;
          const span = document.createElement('span');
          span.className = pOk ? 'dict-py-tok is-correct' : 'dict-py-tok is-wrong-got';
          span.textContent = pBuf;
          span.setAttribute('aria-label', pOk ? 'đúng' : 'sai hoặc thừa');
          pyFlow.appendChild(span);
          pBuf = '';
        };
        tokensLine.forEach(t => {
          if (pOk !== t.ok) {
            flushPy();
            pOk = t.ok;
          }
          pBuf += t.ch;
        });
        flushPy();
        targetParent.appendChild(pyFlow);
      } else {
        const tilesRow = document.createElement('div');
        tilesRow.className = 'dict-tiles-row';
        tokensLine.forEach(t => {
          const tile = document.createElement('span');
          tile.className = t.ok ? 'dict-tile is-correct' : 'dict-tile is-wrong-got';
          tile.textContent = t.ch;
          tile.setAttribute('aria-label', t.ok ? 'đúng' : (t.kind === 'extra' ? 'thừa' : 'sai'));
          tilesRow.appendChild(tile);
        });
        targetParent.appendChild(tilesRow);
      }
    };

    // Hàm dựng hàng có cấu trúc từ validLayout (dùng chung cho chế độ thường >=30% và hàng Đáp án của <30%)
    const buildStructuredContainer = ({ divergentAnswerOnly = false } = {}) => {
      const rows = groupLayoutIntoRows(validLayout);
      const hasAnySpeaker = rows.some(r => r.speakerLabel);
      const rowsWrap = document.createElement('div');
      rowsWrap.className = 'dict-rows-list';

      const isAsciiAlnum = (s) => /^[A-Za-z0-9]$/.test(s || '');

      rows.forEach(r => {
        const rowEl = document.createElement('div');
        rowEl.className = 'dict-row';

        if (hasAnySpeaker) {
          const lbl = document.createElement('span');
          if (r.speakerLabel) {
            lbl.className = 'dict-label';
            lbl.textContent = `${r.speakerLabel}:`;
            lbl.setAttribute('aria-label', `Người nói ${r.speakerLabel}`);
          } else {
            lbl.className = 'dict-label is-empty';
            lbl.setAttribute('aria-hidden', 'true');
          }
          rowEl.appendChild(lbl);
        }

        const contentEl = document.createElement('div');
        contentEl.className = `dict-row-content ${isPinyin ? 'dict-pinyin-flow' : 'dict-tiles-row'}`;

        if (isPinyin) {
          let pendingKind = '';
          let pendingText = '';
          const flushPy = () => {
            if (!pendingKind || !pendingText) return;
            const span = document.createElement('span');
            if (pendingKind === 'correct') {
              span.className = 'dict-py-tok is-correct';
              span.textContent = pendingText;
              span.setAttribute('aria-label', 'đúng');
            } else if (pendingKind === 'missing') {
              span.className = 'dict-py-tok is-missing';
              span.textContent = pendingText;
              span.setAttribute('aria-label', divergentAnswerOnly ? `chưa gõ được ${pendingText}` : `thiếu ${pendingText}`);
            } else if (pendingKind === 'extra') {
              span.className = 'dict-py-tok is-extra';
              span.textContent = pendingText;
              span.setAttribute('aria-label', 'thừa');
            }
            contentEl.appendChild(span);
            pendingKind = '';
            pendingText = '';
          };
          const pushPy = (kind, text) => {
            if (!text) return;
            if (pendingKind !== kind) {
              flushPy();
              pendingKind = kind;
            }
            pendingText += text;
          };

          r.tokens.forEach(tok => {
            if (tok.t === 'sp') {
              flushPy();
              const sp = document.createElement('span');
              sp.className = 'dict-space';
              sp.textContent = ' ';
              sp.setAttribute('aria-hidden', 'true');
              contentEl.appendChild(sp);
              return;
            }
            if (tok.t === 'p') {
              flushPy();
              const punct = document.createElement('span');
              punct.className = 'dict-punct';
              punct.textContent = safeStr(tok.ch, '');
              punct.setAttribute('aria-hidden', 'true');
              contentEl.appendChild(punct);
              return;
            }
            if (tok.t === 'c') {
              const ri = Number(tok.ri);
              const dispCh = safeStr(tok.ch, '');
              const opTok = refOps[ri];
              if (!opTok) return;

              if (!divergentAnswerOnly && ri === 0 && insBeforeFirst.length > 0) {
                insBeforeFirst.forEach(insTok => pushPy('extra', safeStr(insTok.got, '')));
              }

              if (divergentAnswerOnly) {
                if (opTok.op === 'match') {
                  pushPy('correct', dispCh || safeStr(opTok.ch, ''));
                } else {
                  pushPy('missing', dispCh || safeStr(opTok.ch, ''));
                }
                return;
              }

              if (opTok.op === 'match') {
                pushPy('correct', dispCh || safeStr(opTok.ch, ''));
              } else if (opTok.op === 'del') {
                pushPy('missing', dispCh || safeStr(opTok.ch, ''));
              } else if (opTok.op === 'sub') {
                flushPy();
                const gotCh = safeStr(opTok.got, '');
                const expCh = dispCh || safeStr(opTok.ch, '');
                const pair = document.createElement('span');
                pair.className = 'dict-py-pair';
                const wrongEl = document.createElement('span');
                wrongEl.className = 'dict-py-tok is-wrong-got';
                wrongEl.textContent = gotCh;
                wrongEl.setAttribute('aria-label', `sai, đáp án là ${expCh}`);
                pair.appendChild(wrongEl);
                if (expCh) {
                  const fixEl = document.createElement('span');
                  fixEl.className = 'dict-py-tok is-correct-fix';
                  fixEl.textContent = expCh;
                  fixEl.setAttribute('aria-hidden', 'true');
                  pair.appendChild(fixEl);
                }
                contentEl.appendChild(pair);
              }

              if (insAfter.has(ri)) {
                insAfter.get(ri).forEach(insTok => pushPy('extra', safeStr(insTok.got, '')));
              }
            }
          });
          flushPy();
        } else {
          r.tokens.forEach((tok, idxInRow) => {
            if (tok.t === 'sp') {
              const prevTok = r.tokens[idxInRow - 1];
              const nextTok = r.tokens[idxInRow + 1];
              if (prevTok && nextTok && prevTok.t === 'c' && nextTok.t === 'c'
                  && isAsciiAlnum(prevTok.ch) && isAsciiAlnum(nextTok.ch)) {
                const sp = document.createElement('span');
                sp.className = 'dict-space';
                sp.textContent = ' ';
                sp.setAttribute('aria-hidden', 'true');
                contentEl.appendChild(sp);
              }
              return;
            }
            if (tok.t === 'p') {
              const punct = document.createElement('span');
              punct.className = 'dict-punct';
              punct.textContent = safeStr(tok.ch, '');
              punct.setAttribute('aria-hidden', 'true');
              contentEl.appendChild(punct);
              return;
            }
            if (tok.t === 'c') {
              const ri = Number(tok.ri);
              const dispCh = safeStr(tok.ch, '');
              const opTok = refOps[ri];
              if (!opTok) return;

              if (!divergentAnswerOnly && ri === 0 && insBeforeFirst.length > 0) {
                insBeforeFirst.forEach(insTok => {
                  const gotCh = safeStr(insTok.got, '');
                  if (!gotCh) return;
                  const extraEl = document.createElement('span');
                  extraEl.className = 'dict-tile is-extra';
                  extraEl.textContent = gotCh;
                  extraEl.setAttribute('aria-label', 'thừa');
                  contentEl.appendChild(extraEl);
                });
              }

              if (divergentAnswerOnly) {
                const tile = document.createElement('span');
                const matched = (opTok.op === 'match');
                const showCh = dispCh || safeStr(opTok.ch, '');
                tile.className = matched ? 'dict-tile is-correct' : 'dict-tile is-missing';
                tile.textContent = showCh;
                tile.setAttribute('aria-label', matched ? 'đúng' : `chưa gõ được ${showCh}`);
                contentEl.appendChild(tile);
                return;
              }

              if (opTok.op === 'match') {
                const el = document.createElement('span');
                el.className = 'dict-tile is-correct';
                el.textContent = dispCh || safeStr(opTok.ch, '');
                el.setAttribute('aria-label', 'đúng');
                contentEl.appendChild(el);
              } else if (opTok.op === 'del') {
                const expCh = dispCh || safeStr(opTok.ch, '');
                const el = document.createElement('span');
                el.className = 'dict-tile is-missing';
                el.textContent = expCh;
                el.setAttribute('aria-label', `thiếu ${expCh}`);
                contentEl.appendChild(el);
              } else if (opTok.op === 'sub') {
                const gotCh = safeStr(opTok.got, '');
                const expCh = dispCh || safeStr(opTok.ch, '');
                const pair = document.createElement('span');
                pair.className = 'dict-tile-pair';
                const wrongEl = document.createElement('span');
                wrongEl.className = 'dict-tile is-wrong-got';
                wrongEl.textContent = gotCh;
                wrongEl.setAttribute('aria-label', `sai, đáp án là ${expCh}`);
                pair.appendChild(wrongEl);
                if (expCh) {
                  const fixEl = document.createElement('span');
                  fixEl.className = 'dict-tile is-correct-fix';
                  fixEl.textContent = expCh;
                  fixEl.setAttribute('aria-hidden', 'true');
                  pair.appendChild(fixEl);
                }
                contentEl.appendChild(pair);
              }

              if (insAfter.has(ri)) {
                insAfter.get(ri).forEach(insTok => {
                  const gotCh = safeStr(insTok.got, '');
                  if (!gotCh) return;
                  const extraEl = document.createElement('span');
                  extraEl.className = 'dict-tile is-extra';
                  extraEl.textContent = gotCh;
                  extraEl.setAttribute('aria-label', 'thừa');
                  contentEl.appendChild(extraEl);
                });
              }
            }
          });
        }

        rowEl.appendChild(contentEl);
        rowsWrap.appendChild(rowEl);
      });

      return rowsWrap;
    };

    if (isDivergent) {
      const note = document.createElement('div');
      note.className = 'dict-divergent-note';
      note.textContent = 'Bài làm khác nhiều so với đáp án nên không so từng chữ.';
      wrap.appendChild(note);

      // Hàng 1: Bài làm của bạn — chữ khớp = xanh, chữ sai/thừa = xám + gạch ngang rõ; giữ xuống dòng của học viên
      const studentTokens = [];
      rawAlign.forEach(tok => {
        if (tok.op === 'match' || tok.op === 'ok') {
          const ch = safeStr(tok.ch, '');
          if (ch) studentTokens.push({ ch, ok: true });
        } else if (tok.op === 'wrong') {
          const ch = safeStr(tok.ch, '');
          if (ch) studentTokens.push({ ch, ok: false, kind: 'wrong' });
        } else if (tok.op === 'sub') {
          const got = safeStr(tok.got, '');
          if (got) studentTokens.push({ ch: got, ok: false, kind: 'wrong' });
        } else if (tok.op === 'ins') {
          const got = safeStr(tok.got, '');
          if (got) studentTokens.push({ ch: got, ok: false, kind: 'extra' });
        }
      });

      const rowStudent = document.createElement('div');
      rowStudent.className = 'dict-divergent-row';
      const lblStudent = document.createElement('div');
      lblStudent.className = 'dict-divergent-label';
      lblStudent.textContent = 'Bài làm của bạn';
      rowStudent.appendChild(lblStudent);

      const fallbackStr = safeStr(fallbackStudentText, '').trim();
      const displayTokens = studentTokens.length > 0
        ? studentTokens
        : (fallbackStr ? Array.from(fallbackStr.replace(/\s+/g, '')).map(ch => ({ ch, ok: false, kind: 'wrong' })) : []);

      if (displayTokens.length === 0) {
        const emptyRow = document.createElement('div');
        emptyRow.className = 'dict-compare-empty';
        emptyRow.textContent = '(Bỏ trống)';
        rowStudent.appendChild(emptyRow);
      } else {
        const studentLineGroups = splitStudentTokensByLines(displayTokens, fallbackStudentText, effMode);
        if (studentLineGroups.length > 1) {
          const linesWrap = document.createElement('div');
          linesWrap.className = 'dict-rows-list';
          studentLineGroups.forEach(lineTokens => {
            const lineEl = document.createElement('div');
            lineEl.className = 'dict-row';
            appendStudentTokenLine(lineEl, lineTokens);
            linesWrap.appendChild(lineEl);
          });
          rowStudent.appendChild(linesWrap);
        } else {
          appendStudentTokenLine(rowStudent, displayTokens);
        }
      }
      wrap.appendChild(rowStudent);

      // Hàng 2: Đáp án (CHỈ vẽ khi allowReveal === true)
      if (allowReveal) {
        if (validLayout) {
          const rowAns = document.createElement('div');
          rowAns.className = 'dict-divergent-row';
          const lblAns = document.createElement('div');
          lblAns.className = 'dict-divergent-label is-answer';
          lblAns.textContent = 'Đáp án';
          rowAns.appendChild(lblAns);
          rowAns.appendChild(buildStructuredContainer({ divergentAnswerOnly: true }));
          wrap.appendChild(rowAns);
        } else {
          const expectedTokens = [];
          rawAlign.forEach(tok => {
            if (tok.op === 'match') {
              const ch = safeStr(tok.ch, '');
              if (ch) expectedTokens.push({ ch, matched: true });
            } else if (tok.op === 'sub' || tok.op === 'del') {
              const ch = safeStr(tok.ch, '');
              if (ch) expectedTokens.push({ ch, matched: false });
            }
          });

          if (expectedTokens.length > 0) {
            const rowAns = document.createElement('div');
            rowAns.className = 'dict-divergent-row';
            const lblAns = document.createElement('div');
            lblAns.className = 'dict-divergent-label is-answer';
            lblAns.textContent = 'Đáp án';
            rowAns.appendChild(lblAns);

            if (isPinyin) {
              const pyFlow = document.createElement('div');
              pyFlow.className = 'dict-pinyin-flow';
              let aMatch = null;
              let aBuf = '';
              const flushPyAns = () => {
                if (!aBuf) return;
                const span = document.createElement('span');
                span.className = aMatch ? 'dict-py-tok is-correct' : 'dict-py-tok is-missing';
                span.textContent = aBuf;
                span.setAttribute('aria-label', aMatch ? 'đúng' : `chưa gõ được ${aBuf}`);
                pyFlow.appendChild(span);
                aBuf = '';
              };
              expectedTokens.forEach(t => {
                if (aMatch !== t.matched) {
                  flushPyAns();
                  aMatch = t.matched;
                }
                aBuf += t.ch;
              });
              flushPyAns();
              rowAns.appendChild(pyFlow);
            } else {
              const tilesRow = document.createElement('div');
              tilesRow.className = 'dict-tiles-row';
              expectedTokens.forEach(t => {
                const tile = document.createElement('span');
                tile.className = t.matched ? 'dict-tile is-correct' : 'dict-tile is-missing';
                tile.textContent = t.ch;
                tile.setAttribute('aria-label', t.matched ? 'đúng' : `chưa gõ được ${t.ch}`);
                tilesRow.appendChild(tile);
              });
              rowAns.appendChild(tilesRow);
            }
            wrap.appendChild(rowAns);
          }
        }
      }

      appendLegend();
      return wrap;
    }

    // Chế độ so từng chữ (>= 30%):
    // 1) Nếu KHÔNG được xem đáp án -> chỉ vẽ bài học viên (giữ xuống dòng của học viên), tuyệt đối không dùng layout
    if (!allowReveal) {
      const hiddenTokens = [];
      rawAlign.forEach(tok => {
        if (tok.op === 'match' || tok.op === 'ok') {
          const ch = safeStr(tok.ch, '');
          if (ch) hiddenTokens.push({ ch, ok: true });
        } else if (tok.op === 'wrong') {
          const ch = safeStr(tok.ch, '');
          if (ch) hiddenTokens.push({ ch, ok: false, kind: 'wrong' });
        } else if (tok.op === 'sub' || tok.op === 'ins') {
          const got = safeStr(tok.got, '');
          if (got) hiddenTokens.push({ ch: got, ok: false, kind: tok.op === 'ins' ? 'extra' : 'wrong' });
        }
      });

      if (hiddenTokens.length === 0) {
        const emptyBox = document.createElement('div');
        emptyBox.className = 'dict-compare-empty';
        emptyBox.textContent = '(Trống)';
        wrap.appendChild(emptyBox);
        return wrap;
      }

      const lineGroups = splitStudentTokensByLines(hiddenTokens, fallbackStudentText, effMode);
      if (lineGroups.length > 1) {
        const linesWrap = document.createElement('div');
        linesWrap.className = 'dict-rows-list';
        lineGroups.forEach(lineTokens => {
          const lineEl = document.createElement('div');
          lineEl.className = 'dict-row';
          appendStudentTokenLine(lineEl, lineTokens);
          linesWrap.appendChild(lineEl);
        });
        wrap.appendChild(linesWrap);
      } else {
        appendStudentTokenLine(wrap, hiddenTokens);
      }
      appendLegend();
      return wrap;
    }

    // 2) Nếu ĐƯỢC xem đáp án và có layout khớp -> dựng theo đúng cấu trúc script gốc
    if (validLayout) {
      wrap.appendChild(buildStructuredContainer({ divergentAnswerOnly: false }));
      appendLegend();
      return wrap;
    }

    // 3) Dự phòng khi không có layout hoặc lệch số ký tự: dải ô phẳng như trước đây
    const flowEl = document.createElement('div');
    flowEl.className = isPinyin ? 'dict-pinyin-flow' : 'dict-tiles-row';

    if (isPinyin) {
      // Gom nhóm cùng trạng thái (correct, wrong, missing, extra) để chữ Pinyin hiển thị liền mạch, không bị rời từng chữ cái
      let pendingKind = '';
      let pendingText = '';
      const flushPending = () => {
        if (!pendingKind || !pendingText) return;
        const el = document.createElement('span');
        if (pendingKind === 'correct') {
          el.className = 'dict-py-tok is-correct';
          el.textContent = pendingText;
          el.setAttribute('aria-label', 'đúng');
        } else if (pendingKind === 'wrong') {
          el.className = 'dict-py-tok is-wrong-got';
          el.textContent = pendingText;
          el.setAttribute('aria-label', 'sai');
        } else if (pendingKind === 'missing') {
          el.className = 'dict-py-tok is-missing';
          el.textContent = pendingText;
          el.setAttribute('aria-label', `thiếu ${pendingText}`);
        } else if (pendingKind === 'extra') {
          el.className = 'dict-py-tok is-extra';
          el.textContent = pendingText;
          el.setAttribute('aria-label', 'thừa');
        }
        flowEl.appendChild(el);
        pendingKind = '';
        pendingText = '';
      };

      rawAlign.forEach(tok => {
        const op = tok.op;
        if (op === 'match' || op === 'ok') {
          const ch = safeStr(tok.ch, '');
          if (!ch) return;
          if (pendingKind !== 'correct') { flushPending(); pendingKind = 'correct'; }
          pendingText += ch;
        } else if (op === 'wrong') {
          const gotCh = safeStr(tok.ch, '');
          if (!gotCh) return;
          if (pendingKind !== 'wrong') { flushPending(); pendingKind = 'wrong'; }
          pendingText += gotCh;
        } else if (op === 'del') {
          if (!allowReveal) return;
          const expCh = safeStr(tok.ch, '');
          if (!expCh) return;
          if (pendingKind !== 'missing') { flushPending(); pendingKind = 'missing'; }
          pendingText += expCh;
        } else if (op === 'ins') {
          const gotCh = safeStr(tok.got, '');
          if (!gotCh) return;
          if (pendingKind !== 'extra') { flushPending(); pendingKind = 'extra'; }
          pendingText += gotCh;
        } else if (op === 'sub') {
          const gotCh = safeStr(tok.got, '');
          const expCh = safeStr(tok.ch, '');
          if (!allowReveal) {
            if (!gotCh) return;
            if (pendingKind !== 'wrong') { flushPending(); pendingKind = 'wrong'; }
            pendingText += gotCh;
            return;
          }
          flushPending();
          const pair = document.createElement('span');
          pair.className = 'dict-py-pair';
          const wrongEl = document.createElement('span');
          wrongEl.className = 'dict-py-tok is-wrong-got';
          wrongEl.textContent = gotCh;
          wrongEl.setAttribute('aria-label', `sai, đáp án là ${expCh}`);
          pair.appendChild(wrongEl);
          if (expCh) {
            const fixEl = document.createElement('span');
            fixEl.className = 'dict-py-tok is-correct-fix';
            fixEl.textContent = expCh;
            fixEl.setAttribute('aria-hidden', 'true');
            pair.appendChild(fixEl);
          }
          flowEl.appendChild(pair);
        }
      });
      flushPending();
    } else {
      rawAlign.forEach(tok => {
        const op = tok.op;
        if (op === 'match' || op === 'ok') {
          const ch = safeStr(tok.ch, '');
          if (!ch) return;
          const el = document.createElement('span');
          el.className = 'dict-tile is-correct';
          el.textContent = ch;
          el.setAttribute('aria-label', 'đúng');
          flowEl.appendChild(el);
          return;
        }

        if (op === 'wrong') {
          // Dữ liệu ẩn đáp án: ch chứa ký tự học viên gõ; tuyệt đối không có đáp án
          const gotCh = safeStr(tok.ch, '');
          if (!gotCh) return;
          const el = document.createElement('span');
          el.className = 'dict-tile is-wrong-got';
          el.textContent = gotCh;
          el.setAttribute('aria-label', 'sai');
          flowEl.appendChild(el);
          return;
        }

        if (op === 'sub') {
          const gotCh = safeStr(tok.got, '');
          const expCh = safeStr(tok.ch, '');
          if (!allowReveal) {
            if (!gotCh) return;
            const el = document.createElement('span');
            el.className = 'dict-tile is-wrong-got';
            el.textContent = gotCh;
            el.setAttribute('aria-label', 'sai');
            flowEl.appendChild(el);
            return;
          }
          const pair = document.createElement('span');
          pair.className = 'dict-tile-pair';

          const wrongEl = document.createElement('span');
          wrongEl.className = 'dict-tile is-wrong-got';
          wrongEl.textContent = gotCh;
          wrongEl.setAttribute('aria-label', `sai, đáp án là ${expCh}`);
          pair.appendChild(wrongEl);

          if (expCh) {
            const fixEl = document.createElement('span');
            fixEl.className = 'dict-tile is-correct-fix';
            fixEl.textContent = expCh;
            fixEl.setAttribute('aria-hidden', 'true');
            pair.appendChild(fixEl);
          }
          flowEl.appendChild(pair);
          return;
        }

        if (op === 'del') {
          if (!allowReveal) return;
          const expCh = safeStr(tok.ch, '');
          if (!expCh) return;
          const el = document.createElement('span');
          el.className = 'dict-tile is-missing';
          el.textContent = expCh;
          el.setAttribute('aria-label', `thiếu ${expCh}`);
          flowEl.appendChild(el);
          return;
        }

        if (op === 'ins') {
          const gotCh = safeStr(tok.got, '');
          if (!gotCh) return;
          const el = document.createElement('span');
          el.className = 'dict-tile is-extra';
          el.textContent = gotCh;
          el.setAttribute('aria-label', 'thừa');
          flowEl.appendChild(el);
        }
      });
    }

    if (flowEl.childNodes.length === 0) {
      const emptyBox = document.createElement('div');
      emptyBox.className = 'dict-compare-empty';
      const fallback = safeStr(fallbackStudentText, '').trim();
      emptyBox.textContent = fallback || '(Trống)';
      wrap.appendChild(emptyBox);
      return wrap;
    }

    wrap.appendChild(flowEl);
    appendLegend();

    return wrap;
  }

  function levenshteinAlignJs(refStr, gotStr) {
    const refChars = Array.from(String(refStr || ''));
    const gotChars = Array.from(String(gotStr || ''));
    const m = refChars.length;
    const n = gotChars.length;

    if (m === 0 && n === 0) return { distance: 0, alignment: [] };
    if (m === 0) {
      return { distance: n, alignment: gotChars.map(ch => ({ op: 'ins', got: ch })) };
    }
    if (n === 0) {
      return { distance: m, alignment: refChars.map(ch => ({ op: 'del', ch })) };
    }

    const dp = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
    const dir = Array.from({ length: m + 1 }, () => new Uint8Array(n + 1));
    for (let j = 0; j <= n; j++) {
      dp[0][j] = j;
      dir[0][j] = 4; // ins
    }
    for (let i = 1; i <= m; i++) {
      dp[i][0] = i;
      dir[i][0] = 3; // del
      for (let j = 1; j <= n; j++) {
        const cost = refChars[i - 1] === gotChars[j - 1] ? 0 : 1;
        const diag = dp[i - 1][j - 1] + cost;
        const up = dp[i - 1][j] + 1;
        const left = dp[i][j - 1] + 1;
        const best = Math.min(diag, up, left);
        dp[i][j] = best;
        if (best === diag) dir[i][j] = cost === 0 ? 1 : 2;
        else if (best === up) dir[i][j] = 3;
        else dir[i][j] = 4;
      }
    }

    const alignment = [];
    let i = m;
    let j = n;
    while (i > 0 || j > 0) {
      const code = dir[i][j];
      if (code === 1) {
        alignment.push({ op: 'match', ch: refChars[i - 1] });
        i--;
        j--;
      } else if (code === 2) {
        alignment.push({ op: 'sub', ch: refChars[i - 1], got: gotChars[j - 1] });
        i--;
        j--;
      } else if (code === 3) {
        alignment.push({ op: 'del', ch: refChars[i - 1] });
        i--;
      } else {
        alignment.push({ op: 'ins', got: gotChars[j - 1] });
        j--;
      }
    }
    alignment.reverse();
    return { distance: dp[m][n], alignment };
  }

  function formatDurationSec(sec) {
    const n = Number(sec);
    if (!Number.isFinite(n) || n < 0) return '--:--';
    const total = Math.round(n);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function generateUuidV4() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : ((r & 0x3) | 0x8);
      return v.toString(16);
    });
  }

  function countBlanksInPrompt(promptText) {
    const matches = String(promptText || '').match(/___/g);
    return matches ? matches.length : 0;
  }

  function tokenizeSentenceForWordOrder(sentence) {
    const raw = toHalfWidth(sentence || '').trim();
    if (!raw) return [];

    // Nếu người dùng đã gõ khoảng trắng rõ ràng -> ưu tiên tách theo khoảng trắng
    if (/\s+/.test(raw)) {
      return raw.split(/\s+/).map(s => s.trim()).filter(Boolean).slice(0, LIMITS.MAX_TOKENS);
    }

    // Nếu là chuỗi tiếng Trung viết liền -> tách từng chữ Hán nhưng giữ cụm chữ Latin/số nguyên vẹn
    const tokens = [];
    const regex = /[\u4E00-\u9FFF\u3400-\u4DBF]|[A-Za-z0-9āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]+|[。？！，、：；,.?!]/g;
    let m;
    while ((m = regex.exec(raw)) !== null) {
      tokens.push(m[0]);
      if (tokens.length >= LIMITS.MAX_TOKENS) break;
    }
    return tokens;
  }

  function normWordOrderTokenText(val) {
    if (val === null || val === undefined) return '';
    return toHalfWidth(String(val))
      .replace(/[\uFEFF\u200B\u200C\u200D\u2060]/g, '')
      .trim();
  }

  function normWordOrderCompact(val) {
    return normWordOrderTokenText(val).replace(/\s+/g, '').toLowerCase();
  }

  function formatWordOrderTokensSentence(tokens) {
    const arr = Array.isArray(tokens) ? tokens : [];
    const parts = [];
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      const txt = normWordOrderTokenText(typeof item === 'string' ? item : (item && item.text));
      if (txt) parts.push(txt);
    }
    let out = '';
    let prev = '';
    for (let i = 0; i < parts.length; i++) {
      const cur = parts[i];
      if (!out) {
        out = cur;
      } else if (/[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(cur)) {
        out += ' ' + cur;
      } else {
        out += cur;
      }
      prev = cur;
    }
    return out;
  }

  function cleanWordOrderRawDisplaySentence(raw) {
    const trimmed = normWordOrderTokenText(raw);
    if (!trimmed) return '';
    if (trimmed.includes('|')) {
      return formatWordOrderTokensSentence(trimmed.split('|'));
    }
    if (trimmed.includes('/')) {
      return formatWordOrderTokensSentence(trimmed.split('/'));
    }
    return trimmed;
  }

  function resolveWordOrderArrangementTokens(rawSentence, primaryTokens, distractorTokens) {
    const raw = normWordOrderTokenText(rawSentence);
    if (!raw) return null;

    const pList = (Array.isArray(primaryTokens) ? primaryTokens : [])
      .map((t, i) => ({
        id: safeStr(t && t.id, `tok_${i + 1}`),
        text: normWordOrderTokenText(t && t.text),
        compactText: normWordOrderTokenText(t && t.text).replace(/\s+/g, '')
      }))
      .filter(t => t.text !== '');

    const dList = (Array.isArray(distractorTokens) ? distractorTokens : [])
      .map((t, i) => ({
        id: safeStr(t && t.id, `dist_${i + 1}`),
        text: normWordOrderTokenText(t && t.text),
        compactText: normWordOrderTokenText(t && t.text).replace(/\s+/g, '')
      }))
      .filter(t => t.text !== '');

    const pool = [...pList, ...dList];
    if (pool.length === 0) return null;

    function matchExactParts(parts) {
      if (!Array.isArray(parts) || parts.length === 0) return null;
      const used = new Array(pool.length).fill(false);
      const matched = [];
      for (let i = 0; i < parts.length; i++) {
        const part = normWordOrderTokenText(parts[i]);
        if (!part) continue;
        let hitIdx = -1;
        for (let j = 0; j < pool.length; j++) {
          if (!used[j] && pool[j].text === part) {
            hitIdx = j;
            break;
          }
        }
        if (hitIdx < 0) return null;
        used[hitIdx] = true;
        matched.push({ id: pool[hitIdx].id, text: pool[hitIdx].text });
      }
      return matched.length > 0 ? matched : null;
    }

    if (raw.includes('|') && !pool.some(t => t.text.includes('|'))) {
      return matchExactParts(raw.split('|').map(normWordOrderTokenText).filter(Boolean));
    }

    if (raw.includes('/') && !pool.some(t => t.text.includes('/'))) {
      return matchExactParts(raw.split('/').map(normWordOrderTokenText).filter(Boolean));
    }

    if (/\s+/.test(raw)) {
      const wsRes = matchExactParts(raw.split(/\s+/).map(normWordOrderTokenText).filter(Boolean));
      if (wsRes) return wsRes;
    }

    const compact = raw.replace(/\s+/g, '');
    if (!compact) return null;

    const used = new Array(pool.length).fill(false);
    const chosen = [];

    function backtrack(pos) {
      if (pos === compact.length) {
        return chosen.length > 0;
      }
      const triedCompact = new Set();
      for (let i = 0; i < pool.length; i++) {
        if (used[i]) continue;
        const ct = pool[i].compactText;
        if (!ct || triedCompact.has(ct)) continue;
        triedCompact.add(ct);
        if (compact.startsWith(ct, pos)) {
          used[i] = true;
          chosen.push({ id: pool[i].id, text: pool[i].text });
          if (backtrack(pos + ct.length)) return true;
          chosen.pop();
          used[i] = false;
        }
      }
      return false;
    }

    if (backtrack(0)) {
      return chosen.slice();
    }
    return null;
  }

  function validateDirectAcceptedArrangements(arrangements, primaryTokens, distractorTokens, label) {
    const errors = [];
    if (!Array.isArray(arrangements)) {
      errors.push(`${label} (Sắp xếp từ): Danh sách accepted_arrangements không đúng định dạng mảng.`);
      return errors;
    }
    if (arrangements.length > LIMITS.MAX_WORD_ORDER_ALTERNATIVES) {
      errors.push(`${label} (Sắp xếp từ): Tối đa ${LIMITS.MAX_WORD_ORDER_ALTERNATIVES} cách sắp xếp đúng bổ sung.`);
    }

    const pool = [...primaryTokens, ...distractorTokens]
      .map((t, i) => ({
        id: safeStr(t && t.id, `tok_${i + 1}`),
        text: normWordOrderTokenText(t && t.text)
      }))
      .filter(t => t.text !== '');

    const idToText = new Map();
    const maxCountById = new Map();
    const maxCountByText = new Map();
    pool.forEach(t => {
      idToText.set(t.id, t.text);
      maxCountById.set(t.id, (maxCountById.get(t.id) || 0) + 1);
      maxCountByText.set(t.text, (maxCountByText.get(t.text) || 0) + 1);
    });

    arrangements.forEach((arr, idx) => {
      if (!arr || typeof arr !== 'object') {
        errors.push(`${label} (Sắp xếp từ): Phương án sắp xếp #${idx + 1} không hợp lệ.`);
        return;
      }
      const hasIds = Array.isArray(arr.token_ids) && arr.token_ids.length > 0;
      const hasTokens = Array.isArray(arr.tokens) && arr.tokens.length > 0;
      const rawSent = normWordOrderTokenText(arr.sentence);

      if (hasIds) {
        const usedIds = new Map();
        let bad = false;
        const resolvedTexts = [];
        for (let j = 0; j < arr.token_ids.length; j++) {
          const id = String(arr.token_ids[j] || '');
          if (!idToText.has(id)) {
            bad = true;
            break;
          }
          const nextCnt = (usedIds.get(id) || 0) + 1;
          if (nextCnt > (maxCountById.get(id) || 0)) {
            bad = true;
            break;
          }
          usedIds.set(id, nextCnt);
          resolvedTexts.push(idToText.get(id));
        }
        if (bad) {
          errors.push(`${label} (Sắp xếp từ): Phương án sắp xếp #${idx + 1} chứa mảnh từ không thuộc danh sách mảnh của câu.`);
          return;
        }
        if (hasTokens) {
          const arrTexts = arr.tokens.map(t => normWordOrderTokenText(typeof t === 'string' ? t : (t && t.text)));
          if (arrTexts.length !== resolvedTexts.length || arrTexts.some((t, j) => t !== resolvedTexts[j])) {
            errors.push(`${label} (Sắp xếp từ): Phương án sắp xếp #${idx + 1} có nội dung mảnh từ không khớp token_ids.`);
          }
        }
      } else if (hasTokens) {
        const usedTexts = new Map();
        let bad = false;
        for (let j = 0; j < arr.tokens.length; j++) {
          const txt = normWordOrderTokenText(typeof arr.tokens[j] === 'string' ? arr.tokens[j] : (arr.tokens[j] && arr.tokens[j].text));
          if (!txt || !maxCountByText.has(txt)) {
            bad = true;
            break;
          }
          const nextCnt = (usedTexts.get(txt) || 0) + 1;
          if (nextCnt > (maxCountByText.get(txt) || 0)) {
            bad = true;
            break;
          }
          usedTexts.set(txt, nextCnt);
        }
        if (bad) {
          errors.push(`${label} (Sắp xếp từ): Phương án sắp xếp #${idx + 1} chứa mảnh từ không thuộc danh sách mảnh của câu.`);
        }
      } else if (rawSent) {
        if (!resolveWordOrderArrangementTokens(rawSent, primaryTokens, distractorTokens)) {
          errors.push(`${label} (Sắp xếp từ): Cách sắp xếp bổ sung "${rawSent}" không thể ghép từ danh sách mảnh từ và mảnh gây nhiễu hiện có.`);
        }
      } else {
        errors.push(`${label} (Sắp xếp từ): Phương án sắp xếp #${idx + 1} bị rỗng.`);
      }
    });

    return errors;
  }

  function getWordOrderValidArrangements(qOrAnswerPayload, questionPayload) {
    const isQ = Boolean(
      qOrAnswerPayload &&
      typeof qOrAnswerPayload === 'object' &&
      (Object.prototype.hasOwnProperty.call(qOrAnswerPayload, 'answer_payload') ||
       Object.prototype.hasOwnProperty.call(qOrAnswerPayload, 'question_type'))
    );
    const ap = isQ ? (qOrAnswerPayload.answer_payload || {}) : (qOrAnswerPayload || {});
    const qp = questionPayload || (isQ ? (qOrAnswerPayload.question_payload || {}) : {});

    const shuffledTokens = Array.isArray(qp.shuffled_tokens)
      ? qp.shuffled_tokens
      : (Array.isArray(qp._preview_shuffled_tokens) ? qp._preview_shuffled_tokens : []);
    const rawPrimary = Array.isArray(ap.tokens) ? ap.tokens : [];
    const rawDistractors = Array.isArray(ap.distractor_tokens) ? ap.distractor_tokens : [];

    const idMap = new Map();
    shuffledTokens.forEach((t, idx) => {
      if (!t) return;
      const id = safeStr(t.id, `pool_${idx + 1}`);
      const text = normWordOrderTokenText(t.text);
      if (text) idMap.set(id, { id, text });
    });
    rawPrimary.forEach((t, idx) => {
      if (!t) return;
      const id = safeStr(t.id, `tok_${idx + 1}`);
      const text = normWordOrderTokenText(t.text);
      if (text && !idMap.has(id)) idMap.set(id, { id, text });
    });
    rawDistractors.forEach((t, idx) => {
      if (!t) return;
      const id = safeStr(t.id, `dist_${idx + 1}`);
      const text = normWordOrderTokenText(t.text);
      if (text && !idMap.has(id)) idMap.set(id, { id, text });
    });

    const resolvePrimary = rawPrimary.length > 0 ? rawPrimary : shuffledTokens;
    const resolveDistractors = rawPrimary.length > 0 ? rawDistractors : [];

    const result = [];
    const seenSeq = new Set();
    const seenCompact = new Set();

    function pushCandidate(tokenObjs, fallbackSentence) {
      const cleanObjs = (Array.isArray(tokenObjs) ? tokenObjs : [])
        .map(t => ({
          id: safeStr(t && t.id, ''),
          text: normWordOrderTokenText(typeof t === 'string' ? t : (t && t.text))
        }))
        .filter(t => t.text !== '');
      const tokenTexts = cleanObjs.map(t => t.text);
      const tokenIds = cleanObjs.map(t => t.id).filter(Boolean);
      const sentence = tokenTexts.length > 0
        ? formatWordOrderTokensSentence(tokenTexts)
        : cleanWordOrderRawDisplaySentence(fallbackSentence);
      if (!sentence && tokenTexts.length === 0) return;

      const seqKey = tokenTexts.length > 0 ? tokenTexts.join('\u0001') : '';
      const compactKey = normWordOrderCompact(sentence);
      if (seqKey ? seenSeq.has(seqKey) : (compactKey && seenCompact.has(compactKey))) {
        return;
      }
      if (seqKey) seenSeq.add(seqKey);
      if (compactKey) seenCompact.add(compactKey);
      result.push({
        sentence,
        token_ids: tokenIds,
        tokens: tokenTexts
      });
    }

    // 1. Primary arrangement (luôn đứng đầu)
    let primaryTokenObjs = null;
    if (rawPrimary.length > 0) {
      primaryTokenObjs = rawPrimary.map((t, i) => ({
        id: safeStr(t && t.id, `tok_${i + 1}`),
        text: normWordOrderTokenText(t && t.text)
      })).filter(t => t.text !== '');
    } else if (Array.isArray(ap.correct_token_ids) && ap.correct_token_ids.length > 0 && idMap.size > 0) {
      const mapped = ap.correct_token_ids.map(id => idMap.get(String(id))).filter(Boolean);
      if (mapped.length > 0) primaryTokenObjs = mapped;
    } else if (normWordOrderTokenText(ap.correct_sentence)) {
      primaryTokenObjs = resolveWordOrderArrangementTokens(ap.correct_sentence, resolvePrimary, resolveDistractors);
    }
    pushCandidate(primaryTokenObjs, ap.correct_sentence || '');

    // 2. accepted_arrangements
    if (Array.isArray(ap.accepted_arrangements)) {
      ap.accepted_arrangements.forEach(arr => {
        if (!arr || typeof arr !== 'object') return;
        let tokObjs = null;
        if (Array.isArray(arr.token_ids) && arr.token_ids.length > 0 && idMap.size > 0) {
          const mapped = arr.token_ids.map(id => idMap.get(String(id))).filter(Boolean);
          if (mapped.length === arr.token_ids.length) tokObjs = mapped;
        }
        if (!tokObjs && Array.isArray(arr.tokens) && arr.tokens.length > 0) {
          const arrIds = Array.isArray(arr.token_ids) ? arr.token_ids : [];
          tokObjs = arr.tokens.map((t, idx) => ({
            id: safeStr(arrIds[idx], ''),
            text: normWordOrderTokenText(typeof t === 'string' ? t : (t && t.text))
          })).filter(t => t.text !== '');
        }
        if (!tokObjs && normWordOrderTokenText(arr.sentence)) {
          tokObjs = resolveWordOrderArrangementTokens(arr.sentence, resolvePrimary, resolveDistractors);
        }
        pushCandidate(tokObjs, arr.sentence || '');
      });
    }

    // 3. accepted_sentences (fallback hoặc chưa biên dịch sang accepted_arrangements)
    if (Array.isArray(ap.accepted_sentences)) {
      ap.accepted_sentences.forEach(rawAlt => {
        const s = normWordOrderTokenText(rawAlt);
        if (!s) return;
        const resolved = resolveWordOrderArrangementTokens(s, resolvePrimary, resolveDistractors);
        pushCandidate(resolved, s);
      });
    }

    return result;
  }

  function getWordOrderAnswerDisplayList(q, ans) {
    const arrs = ans
      ? getWordOrderValidArrangements(ans, q && q.question_payload)
      : getWordOrderValidArrangements(q);
    return arrs.map(a => a.sentence).filter(Boolean);
  }

  function formatWordOrderAnswersText(q, ans) {
    const list = getWordOrderAnswerDisplayList(q, ans);
    if (list.length === 0) return '';
    if (list.length === 1) return list[0];
    return list.join(' / ');
  }

  function renderWordOrderAnswersHtml(q, ans, opts) {
    const list = getWordOrderAnswerDisplayList(q, ans);
    if (list.length === 0) return '';
    if (list.length === 1) {
      return `<strong>${escapeHtml(list[0])}</strong>`;
    }
    const extraCls = (opts && opts.listClass) ? ` ${escapeHtml(opts.listClass)}` : '';
    return `<ul class="ca-wo-multi-answers${extraCls}">${list.map((s, idx) =>
      `<li class="ca-wo-multi-answer-item"><span class="ca-wo-alt-idx">Cách ${idx + 1}:</span> <strong>${escapeHtml(s)}</strong></li>`
    ).join('')}</ul>`;
  }

  function prepareQuestionForSave(q) {
    if (!q || typeof q !== 'object') return q;
    const qp = (q.question_payload && typeof q.question_payload === 'object') ? { ...q.question_payload } : {};
    const ap = (q.answer_payload && typeof q.answer_payload === 'object') ? { ...q.answer_payload } : {};

    if (q.question_type === 'translation') {
      const cleanedAcc = (Array.isArray(ap.accepted_answers) ? ap.accepted_answers : [])
        .map(x => String(x == null ? '' : x).replace(/\r\n?/g, '\n').trim())
        .filter(Boolean);
      return {
        ...q,
        question_payload: qp,
        answer_payload: { ...ap, accepted_answers: cleanedAcc }
      };
    }

    if (q.question_type !== 'word_order') {
      return { ...q, question_payload: qp, answer_payload: ap };
    }

    const tokens = (Array.isArray(ap.tokens) ? ap.tokens : [])
      .map((t, idx) => ({
        id: safeStr(t && t.id, `tok_${idx + 1}`),
        text: normWordOrderTokenText(t && t.text)
      }))
      .filter(t => t.text !== '');

    const distractors = (Array.isArray(ap.distractor_tokens) ? ap.distractor_tokens : [])
      .map((t, idx) => ({
        id: safeStr(t && t.id, `dist_${idx + 1}`),
        text: normWordOrderTokenText(t && t.text)
      }))
      .filter(t => t.text !== '');

    const correctSentence = safeStr(ap.correct_sentence, '').trim() || formatWordOrderTokensSentence(tokens);
    const nextAp = {
      ...ap,
      correct_sentence: correctSentence,
      tokens,
      distractor_tokens: distractors
    };

    const rawAcceptedSentences = Array.isArray(ap.accepted_sentences)
      ? ap.accepted_sentences.map(s => safeStr(s, '').trim()).filter(Boolean)
      : [];

    if (rawAcceptedSentences.length > 0) {
      // Giữ nguyên các chuỗi thầy/cô nhập (kể cả chuỗi lỗi) để validateQuestion bắt lỗi thay vì âm thầm loại bỏ
      nextAp.accepted_sentences = rawAcceptedSentences;

      const seenSeq = new Set();
      const primSeq = tokens.map(t => t.text).join('\u0001');
      if (primSeq) seenSeq.add(primSeq);

      const resolvedList = [];
      rawAcceptedSentences.forEach(alt => {
        const resolved = resolveWordOrderArrangementTokens(alt, tokens, distractors);
        if (!resolved || resolved.length === 0) return;
        const seqKey = resolved.map(t => t.text).join('\u0001');
        if (seenSeq.has(seqKey)) return;
        seenSeq.add(seqKey);
        resolvedList.push({
          sentence: formatWordOrderTokensSentence(resolved),
          token_ids: resolved.map(t => t.id),
          tokens: resolved.map(t => t.text)
        });
      });
      nextAp.accepted_arrangements = resolvedList;
    } else {
      delete nextAp.accepted_sentences;
      if (Array.isArray(ap.accepted_arrangements) && ap.accepted_arrangements.length > 0) {
        nextAp.accepted_arrangements = ap.accepted_arrangements;
      } else {
        delete nextAp.accepted_arrangements;
      }
    }

    return {
      ...q,
      question_payload: {
        ...qp,
        distractor_count: distractors.length
      },
      answer_payload: nextAp
    };
  }

  function prepareQuestionsForSave(list) {
    return (Array.isArray(list) ? list : []).map(prepareQuestionForSave);
  }

  function makeEmptyQuestion(questionType = 'mcq') {
    const type = QUESTION_TYPES[questionType] ? questionType : 'mcq';
    if (type === 'mcq') {
      return {
        question_type: 'mcq',
        prompt_text: '',
        points: 1,
        explanation: '',
        source_vocabulary_ids: [],
        question_payload: {
          allow_multiple: false,
          options: [
            { id: 'opt_1', text: '' },
            { id: 'opt_2', text: '' },
            { id: 'opt_3', text: '' },
            { id: 'opt_4', text: '' }
          ]
        },
        answer_payload: {
          correct_option_ids: ['opt_1']
        }
      };
    }
    if (type === 'true_false') {
      return {
        question_type: 'true_false',
        prompt_text: '',
        points: 1,
        explanation: '',
        source_vocabulary_ids: [],
        question_payload: {},
        answer_payload: { correct_boolean: true }
      };
    }
    if (type === 'fill_blank') {
      return {
        question_type: 'fill_blank',
        prompt_text: 'Điền từ thích hợp vào chỗ trống: ___',
        points: 1,
        explanation: '',
        source_vocabulary_ids: [],
        question_payload: {
          input_mode: 'both',
          blank_count: 1,
          word_bank: [],
          ignore_case: true,
          ignore_pinyin_tones: true,
          ignore_extra_spaces: true
        },
        answer_payload: {
          blanks: [{ accepted: [] }]
        }
      };
    }
    if (type === 'translation') {
      return {
        question_type: 'translation',
        prompt_text: '',
        points: 1,
        explanation: '',
        source_vocabulary_ids: [],
        question_payload: {
          direction: 'vi_to_zh',
          requires_manual_grading: false
        },
        answer_payload: {
          accepted_answers: []
        }
      };
    }
    if (type === 'word_order') {
      return {
        question_type: 'word_order',
        prompt_text: 'Sắp xếp các mảnh sau thành câu tiếng Trung hoàn chỉnh:',
        points: 1,
        explanation: '',
        source_vocabulary_ids: [],
        question_payload: {
          distractor_count: 0
        },
        answer_payload: {
          correct_sentence: '',
          tokens: [],
          distractor_tokens: []
        }
      };
    }
    if (type === 'dictation') {
      return {
        question_type: 'dictation',
        prompt_text: 'Nghe đoạn âm thanh và gõ lại những gì bạn nghe được:',
        points: 1,
        explanation: '',
        source_vocabulary_ids: [],
        question_payload: {
          audio_path: '',
          audio_duration_sec: null,
          audio_mime: '',
          max_plays: 3,
          playback_speeds: [0.75, 1],
          typing_mode: 'hanzi',
          ignore_pinyin_tones: false
        },
        answer_payload: {
          script_hanzi: '',
          script_pinyin: '',
          meaning_vi: '',
          accepted_variants: []
        }
      };
    }
    return {
      question_type: 'matching',
      prompt_text: 'Nối các cặp tương ứng bên dưới:',
      points: 1,
      explanation: '',
      source_vocabulary_ids: [],
      question_payload: {},
      answer_payload: {
        pairs: [
          { left_text: '', right_text: '' },
          { left_text: '', right_text: '' },
          { left_text: '', right_text: '' }
        ]
      }
    };
  }

  function validateQuestion(q, idx = 0) {
    const errors = [];
    const label = `Câu ${idx + 1}`;
    if (!q || typeof q !== 'object') {
      return [`${label}: Dữ liệu câu hỏi không hợp lệ.`];
    }

    const qType = q.question_type;
    if (!QUESTION_TYPES[qType]) {
      errors.push(`${label}: Dạng câu hỏi không hợp lệ.`);
      return errors;
    }

    const prompt = String(q.prompt_text || '').trim();
    if (!prompt) {
      errors.push(`${label}: Chưa nhập đề bài câu hỏi.`);
    } else if (prompt.length > LIMITS.PROMPT) {
      errors.push(`${label}: Đề bài vượt quá ${LIMITS.PROMPT} ký tự.`);
    }

    const points = Number(q.points);
    if (!Number.isFinite(points) || points <= 0 || points > 100) {
      errors.push(`${label}: Điểm câu hỏi phải lớn hơn 0 và tối đa 100.`);
    }

    const explanation = String(q.explanation || '').trim();
    if (explanation.length > LIMITS.EXPLANATION) {
      errors.push(`${label}: Phần giải thích vượt quá ${LIMITS.EXPLANATION} ký tự.`);
    }

    const qp = q.question_payload || {};
    const ap = q.answer_payload || {};

    if (qType === 'mcq') {
      const options = Array.isArray(qp.options) ? qp.options : [];
      if (options.length < LIMITS.MIN_OPTIONS || options.length > LIMITS.MAX_OPTIONS) {
        errors.push(`${label} (Trắc nghiệm): Phải có từ ${LIMITS.MIN_OPTIONS} đến ${LIMITS.MAX_OPTIONS} lựa chọn.`);
      }
      const seenTexts = new Set();
      options.forEach((opt, oi) => {
        const txt = String((opt && opt.text) || '').trim();
        if (!txt) {
          errors.push(`${label} (Trắc nghiệm): Lựa chọn ${String.fromCharCode(65 + oi)} đang để trống.`);
        } else if (txt.length > LIMITS.OPTION) {
          errors.push(`${label} (Trắc nghiệm): Lựa chọn ${String.fromCharCode(65 + oi)} vượt quá ${LIMITS.OPTION} ký tự.`);
        } else {
          const normKey = txt.toLowerCase();
          if (seenTexts.has(normKey)) {
            errors.push(`${label} (Trắc nghiệm): Các lựa chọn bị trùng lặp ("${txt}").`);
          }
          seenTexts.add(normKey);
        }
      });

      const optionIds = new Set(options.map(o => o.id));
      const correctIds = (Array.isArray(ap.correct_option_ids) ? ap.correct_option_ids : []).filter(id => optionIds.has(id));
      if (correctIds.length === 0) {
        errors.push(`${label} (Trắc nghiệm): Chưa chọn đáp án đúng.`);
      } else if (!qp.allow_multiple && correctIds.length > 1) {
        errors.push(`${label} (Trắc nghiệm): Chưa bật chế độ nhiều đáp án nhưng đang chọn ${correctIds.length} đáp án đúng.`);
      }
    } else if (qType === 'true_false') {
      if (typeof ap.correct_boolean !== 'boolean') {
        errors.push(`${label} (Đúng/Sai): Chưa chọn đáp án Đúng hoặc Sai.`);
      }
    } else if (qType === 'fill_blank') {
      const blankCount = countBlanksInPrompt(prompt);
      if (blankCount === 0) {
        errors.push(`${label} (Điền từ): Đề bài phải có ít nhất một dấu chỗ trống "___".`);
      } else if (blankCount > LIMITS.MAX_BLANKS) {
        errors.push(`${label} (Điền từ): Tối đa ${LIMITS.MAX_BLANKS} chỗ trống mỗi câu.`);
      }

      const blanks = Array.isArray(ap.blanks) ? ap.blanks : [];
      if (blankCount > 0 && blanks.length !== blankCount) {
        errors.push(`${label} (Điền từ): Số chỗ trống trong câu (${blankCount}) chưa khớp số ô đáp án (${blanks.length}).`);
      }

      blanks.forEach((b, bi) => {
        const acc = (Array.isArray(b && b.accepted) ? b.accepted : []).map(x => String(x || '').trim()).filter(Boolean);
        if (acc.length === 0) {
          errors.push(`${label} (Điền từ): Chỗ trống #${bi + 1} chưa có đáp án chấp nhận.`);
        } else if (acc.some(a => a.length > LIMITS.ANSWER_ITEM)) {
          errors.push(`${label} (Điền từ): Đáp án chỗ trống #${bi + 1} vượt quá ${LIMITS.ANSWER_ITEM} ký tự.`);
        }
      });

      if ((qp.input_mode === 'word_bank' || qp.input_mode === 'both') && blanks.length > 0) {
        const wb = (Array.isArray(qp.word_bank) ? qp.word_bank : []).map(x => String(x || '').trim()).filter(Boolean);
        if (wb.length < blanks.length) {
          errors.push(`${label} (Điền từ): Chế độ Ngân hàng từ cần ít nhất ${blanks.length} từ trong ngân hàng từ.`);
        }
      }
    } else if (qType === 'translation') {
      const manual = Boolean(qp.requires_manual_grading);
      const accepted = (Array.isArray(ap.accepted_answers) ? ap.accepted_answers : []).map(x => String(x || '').trim()).filter(Boolean);
      if (!manual && accepted.length === 0) {
        errors.push(`${label} (Dịch câu): Cần nhập ít nhất 1 đáp án được chấp nhận hoặc bật "Cần giáo viên chấm".`);
      }
      if (accepted.some(a => a.length > LIMITS.ANSWER_ITEM * 2)) {
        errors.push(`${label} (Dịch câu): Đáp án tham khảo quá dài.`);
      }
    } else if (qType === 'word_order') {
      const tokens = (Array.isArray(ap.tokens) ? ap.tokens : []).filter(t => normWordOrderTokenText(t && t.text) !== '');
      if (tokens.length < 2) {
        errors.push(`${label} (Sắp xếp từ): Câu phải có ít nhất 2 mảnh từ hợp lệ.`);
      }
      const distractors = (Array.isArray(ap.distractor_tokens) ? ap.distractor_tokens : []).filter(t => normWordOrderTokenText(t && t.text) !== '');
      if (tokens.length + distractors.length > LIMITS.MAX_TOKENS) {
        errors.push(`${label} (Sắp xếp từ): Tổng số mảnh từ + gây nhiễu không vượt quá ${LIMITS.MAX_TOKENS}.`);
      }

      const rawAccepted = Array.isArray(ap.accepted_sentences)
        ? ap.accepted_sentences.map(x => String(x || '').trim()).filter(Boolean)
        : [];

      if (rawAccepted.length > LIMITS.MAX_WORD_ORDER_ALTERNATIVES) {
        errors.push(`${label} (Sắp xếp từ): Tối đa ${LIMITS.MAX_WORD_ORDER_ALTERNATIVES} cách sắp xếp đúng bổ sung.`);
      }

      rawAccepted.forEach((alt, altIdx) => {
        if (alt.length > LIMITS.ANSWER_ITEM) {
          errors.push(`${label} (Sắp xếp từ): Cách sắp xếp bổ sung #${altIdx + 1} vượt quá ${LIMITS.ANSWER_ITEM} ký tự.`);
        } else if (tokens.length >= 2) {
          const resolved = resolveWordOrderArrangementTokens(alt, tokens, distractors);
          if (!resolved) {
            errors.push(`${label} (Sắp xếp từ): Cách sắp xếp bổ sung "${alt}" không thể ghép từ danh sách mảnh từ và mảnh gây nhiễu hiện có.`);
          }
        }
      });

      if (ap.accepted_arrangements !== undefined && ap.accepted_arrangements !== null && tokens.length >= 2) {
        errors.push(...validateDirectAcceptedArrangements(ap.accepted_arrangements, tokens, distractors, label));
      }
    } else if (qType === 'matching') {
      const pairs = Array.isArray(ap.pairs) ? ap.pairs : [];
      if (pairs.length < LIMITS.MIN_PAIRS || pairs.length > LIMITS.MAX_PAIRS) {
        errors.push(`${label} (Nối cặp): Phải có từ ${LIMITS.MIN_PAIRS} đến ${LIMITS.MAX_PAIRS} cặp nối.`);
      }
      const leftSet = new Set();
      const rightSet = new Set();
      pairs.forEach((p, pi) => {
        const l = String((p && p.left_text) || '').trim();
        const r = String((p && p.right_text) || '').trim();
        if (!l || !r) {
          errors.push(`${label} (Nối cặp): Cặp #${pi + 1} chưa nhập đủ hai vế.`);
        } else {
          if (l.length > LIMITS.OPTION || r.length > LIMITS.OPTION) {
            errors.push(`${label} (Nối cặp): Nội dung cặp #${pi + 1} vượt quá ${LIMITS.OPTION} ký tự.`);
          }
          const lk = l.toLowerCase();
          const rk = r.toLowerCase();
          if (leftSet.has(lk)) {
            errors.push(`${label} (Nối cặp): Vế trái bị trùng ("${l}").`);
          }
          if (rightSet.has(rk)) {
            errors.push(`${label} (Nối cặp): Vế phải bị trùng ("${r}").`);
          }
          leftSet.add(lk);
          rightSet.add(rk);
        }
      });
    } else if (qType === 'dictation') {
      const audioPath = String(qp.audio_path || '').trim();
      if (!audioPath) {
        errors.push(`${label} (Nghe viết): Chưa tải lên file âm thanh.`);
      }

      const maxPlays = (qp.max_plays === '' || qp.max_plays === null || qp.max_plays === undefined) ? 3 : Number(qp.max_plays);
      if (!Number.isInteger(maxPlays) || maxPlays < 0 || maxPlays > LIMITS.DICTATION_MAX_PLAYS) {
        errors.push(`${label} (Nghe viết): Số lần nghe tối đa phải là số nguyên từ 0 đến ${LIMITS.DICTATION_MAX_PLAYS}.`);
      }

      const speeds = Array.isArray(qp.playback_speeds) ? qp.playback_speeds.map(Number).filter(v => DICTATION_SPEEDS.includes(v)) : [];
      if (speeds.length === 0) {
        errors.push(`${label} (Nghe viết): Phải bật ít nhất một tốc độ phát (0.75x, 1x hoặc 1.25x).`);
      }

      const typingMode = qp.typing_mode || 'hanzi';
      if (!['hanzi', 'pinyin', 'both'].includes(typingMode)) {
        errors.push(`${label} (Nghe viết): Chế độ gõ không hợp lệ.`);
      }

      const ignoreTones = Boolean(qp.ignore_pinyin_tones);
      const scriptHanzi = String(ap.script_hanzi || '').trim();
      if (!scriptHanzi) {
        errors.push(`${label} (Nghe viết): Chưa nhập script chữ Hán.`);
      } else if (scriptHanzi.length > LIMITS.DICTATION_SCRIPT) {
        errors.push(`${label} (Nghe viết): Script chữ Hán vượt quá ${LIMITS.DICTATION_SCRIPT} ký tự.`);
      } else if (!normDictation(scriptHanzi, 'hanzi', false)) {
        errors.push(`${label} (Nghe viết): Script chữ Hán rỗng sau khi bỏ dấu câu và khoảng trắng.`);
      }

      const scriptPinyin = String(ap.script_pinyin || '').trim();
      if (scriptPinyin.length > LIMITS.DICTATION_SCRIPT) {
        errors.push(`${label} (Nghe viết): Phiên âm Pinyin vượt quá ${LIMITS.DICTATION_SCRIPT} ký tự.`);
      } else if ((typingMode === 'pinyin' || typingMode === 'both') && (!scriptPinyin || !normDictation(scriptPinyin, 'pinyin', ignoreTones))) {
        errors.push(`${label} (Nghe viết): Chế độ ${typingMode === 'pinyin' ? 'Pinyin' : 'Cả hai'} bắt buộc phải nhập phiên âm Pinyin hợp lệ trong script.`);
      }

      const meaningVi = String(ap.meaning_vi || '').trim();
      if (meaningVi.length > LIMITS.DICTATION_MEANING) {
        errors.push(`${label} (Nghe viết): Nghĩa tiếng Việt vượt quá ${LIMITS.DICTATION_MEANING} ký tự.`);
      }

      const variants = (Array.isArray(ap.accepted_variants) ? ap.accepted_variants : []).map(x => String(x || '').trim()).filter(Boolean);
      if (variants.length > LIMITS.DICTATION_MAX_VARIANTS) {
        errors.push(`${label} (Nghe viết): Tối đa ${LIMITS.DICTATION_MAX_VARIANTS} đáp án thay thế.`);
      }
      variants.forEach((vText, vi) => {
        if (vText.length > LIMITS.DICTATION_SCRIPT) {
          errors.push(`${label} (Nghe viết): Đáp án thay thế #${vi + 1} vượt quá ${LIMITS.DICTATION_SCRIPT} ký tự.`);
        } else {
          const effMode = typingMode === 'pinyin'
            ? 'pinyin'
            : (typingMode === 'hanzi' ? 'hanzi' : (/[\u4E00-\u9FFF\u3400-\u4DBF]/.test(vText) ? 'hanzi' : 'pinyin'));
          if (!normDictation(vText, effMode, ignoreTones)) {
            errors.push(`${label} (Nghe viết): Đáp án thay thế #${vi + 1} rỗng sau chuẩn hóa.`);
          }
        }
      });
    }

    return errors;
  }

  function validateCustomAssignment({ title, dueDate, rewardXp, settings, questions, isPublished = true }) {
    const errors = [];
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) {
      errors.push('Vui lòng nhập tiêu đề bài tập.');
    } else if (cleanTitle.length > LIMITS.TITLE) {
      errors.push(`Tiêu đề bài tập không vượt quá ${LIMITS.TITLE} ký tự.`);
    }

    if (!dueDate) {
      errors.push('Vui lòng chọn hạn chót nộp bài.');
    }

    const xpNum = Number(rewardXp);
    if (!Number.isFinite(xpNum) || xpNum < 0 || xpNum > 10000) {
      errors.push('Thưởng XP phải từ 0 đến 10.000.');
    }

    const s = settings || {};
    if (s.time_limit_minutes !== null && s.time_limit_minutes !== undefined && s.time_limit_minutes !== '') {
      const t = Number(s.time_limit_minutes);
      if (!Number.isInteger(t) || t < 1 || t > 300) {
        errors.push('Giới hạn thời gian làm bài phải từ 1 đến 300 phút.');
      }
    }
    if (s.max_attempts !== null && s.max_attempts !== undefined && s.max_attempts !== '') {
      const m = Number(s.max_attempts);
      if (!Number.isInteger(m) || m < 1 || m > 100) {
        errors.push('Số lần làm bài phải từ 1 đến 100.');
      }
    }
    const passPct = Number(s.pass_score_percent ?? 60);
    if (!Number.isFinite(passPct) || passPct < 0 || passPct > 100) {
      errors.push('Ngưỡng đạt (%) phải từ 0 đến 100.');
    }

    const list = Array.isArray(questions) ? questions : [];
    if (list.length > MAX_QUESTIONS) {
      errors.push(`Mỗi bài tập chỉ được tối đa ${MAX_QUESTIONS} câu hỏi (hiện có ${list.length} câu).`);
    }
    if (isPublished && list.length === 0) {
      errors.push('Bài tập giao ngay phải có ít nhất 1 câu hỏi.');
    }

    list.forEach((q, idx) => {
      errors.push(...validateQuestion(q, idx));
    });

    return {
      valid: errors.length === 0,
      errors
    };
  }

  function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  /**
   * Chấm nháp ngay trên trình duyệt CHỈ dùng cho chế độ "Xem trước như học viên" của giáo viên
   */
  function gradeQuestionClientPreview(q, response) {
    const pts = Number(q.points || 1);
    const qp = q.question_payload || {};
    const ap = q.answer_payload || {};
    const resp = response || {};

    if (q.question_type === 'mcq') {
      const exp = [...new Set(ap.correct_option_ids || [])].sort();
      const got = [...new Set(resp.selected_option_ids || [])].sort();
      const ok = exp.length > 0 && exp.length === got.length && exp.every((v, i) => v === got[i]);
      return { is_correct: ok, points_earned: ok ? pts : 0, needs_manual_grading: false };
    }
    if (q.question_type === 'true_false') {
      const ok = typeof resp.selected_boolean === 'boolean' && resp.selected_boolean === ap.correct_boolean;
      return { is_correct: ok, points_earned: ok ? pts : 0, needs_manual_grading: false };
    }
    if (q.question_type === 'fill_blank') {
      const blanks = Array.isArray(ap.blanks) ? ap.blanks : [];
      const values = Array.isArray(resp.values) ? resp.values : [];
      const normOpts = {
        ignoreCase: qp.ignore_case !== false,
        ignorePinyinTones: Boolean(qp.ignore_pinyin_tones),
        ignoreExtraSpaces: qp.ignore_extra_spaces !== false
      };
      let hitCount = 0;
      const blankResults = blanks.map((b, i) => {
        const uNorm = normFillBlank(values[i] || '', normOpts);
        const uNormV = normOpts.ignorePinyinTones ? uNorm.replace(/v/g, 'u') : uNorm;
        const ok = Boolean(uNorm) && (b.accepted || []).some(acc => {
          const aNorm = normFillBlank(acc, normOpts);
          if (!aNorm) return false;
          return uNorm === aNorm || (normOpts.ignorePinyinTones && uNormV === aNorm.replace(/v/g, 'u'));
        });
        if (ok) hitCount++;
        return ok;
      });
      const allOk = blanks.length > 0 && hitCount === blanks.length;
      return { is_correct: allOk, points_earned: allOk ? pts : 0, needs_manual_grading: false, blank_results: blankResults };
    }
    if (q.question_type === 'translation') {
      if (qp.requires_manual_grading) {
        return { is_correct: null, points_earned: 0, needs_manual_grading: true };
      }
      const dir = qp.direction || 'vi_to_zh';
      const uNorm = normTranslation(resp.text || '', dir);
      const ok = Boolean(uNorm) && (ap.accepted_answers || []).some(acc => normTranslation(acc, dir) === uNorm);
      return { is_correct: ok, points_earned: ok ? pts : 0, needs_manual_grading: false };
    }
    if (q.question_type === 'word_order') {
      const tokens = Array.isArray(ap.tokens) ? ap.tokens : [];
      const distractors = Array.isArray(ap.distractor_tokens) ? ap.distractor_tokens : [];
      const shuffledPool = (Array.isArray(qp.shuffled_tokens) && qp.shuffled_tokens.length > 0)
        ? qp.shuffled_tokens
        : (Array.isArray(qp._preview_shuffled_tokens) && qp._preview_shuffled_tokens.length > 0
          ? qp._preview_shuffled_tokens
          : [...tokens, ...distractors]);

      const gotIds = Array.isArray(resp.ordered_token_ids) ? resp.ordered_token_ids : [];
      if (gotIds.length === 0) {
        return { is_correct: false, points_earned: 0, needs_manual_grading: false };
      }

      const poolMap = new Map();
      const maxCounts = new Map();
      shuffledPool.forEach(t => {
        if (!t || !t.id) return;
        const id = String(t.id);
        poolMap.set(id, normWordOrderTokenText(t.text));
        maxCounts.set(id, (maxCounts.get(id) || 0) + 1);
      });

      const usedCounts = new Map();
      const userTexts = [];
      for (let i = 0; i < gotIds.length; i++) {
        const tid = String(gotIds[i] || '');
        if (!poolMap.has(tid)) {
          return { is_correct: false, points_earned: 0, needs_manual_grading: false };
        }
        const nextCnt = (usedCounts.get(tid) || 0) + 1;
        if (nextCnt > (maxCounts.get(tid) || 0)) {
          return { is_correct: false, points_earned: 0, needs_manual_grading: false };
        }
        usedCounts.set(tid, nextCnt);
        userTexts.push(poolMap.get(tid));
      }

      const resolvePrimary = tokens.length > 0 ? tokens : shuffledPool;
      const resolveDistractors = tokens.length > 0 ? distractors : [];
      const candidateArrays = [];
      const compactFallbacks = [];

      // 1. Primary arrangement
      if (tokens.length > 0) {
        const prim = tokens.map(t => normWordOrderTokenText(t && t.text)).filter(Boolean);
        if (prim.length > 0) candidateArrays.push(prim);
      } else if (Array.isArray(ap.correct_token_ids) && ap.correct_token_ids.length > 0) {
        const prim = ap.correct_token_ids.map(id => poolMap.get(String(id))).filter(x => x !== undefined);
        if (prim.length === ap.correct_token_ids.length && prim.length > 0) candidateArrays.push(prim);
      } else if (normWordOrderTokenText(ap.correct_sentence)) {
        const resolvedPrim = resolveWordOrderArrangementTokens(ap.correct_sentence, resolvePrimary, resolveDistractors);
        if (resolvedPrim) candidateArrays.push(resolvedPrim.map(t => t.text));
        else if (!String(ap.correct_sentence).includes('|')) compactFallbacks.push(normWordOrderCompact(ap.correct_sentence));
      }

      // 2. accepted_arrangements
      if (Array.isArray(ap.accepted_arrangements)) {
        ap.accepted_arrangements.forEach(arr => {
          if (!arr || typeof arr !== 'object') return;
          if (Array.isArray(arr.tokens) && arr.tokens.length > 0) {
            const arrTexts = arr.tokens.map(t => normWordOrderTokenText(typeof t === 'string' ? t : (t && t.text))).filter(Boolean);
            if (arrTexts.length > 0) candidateArrays.push(arrTexts);
          } else if (Array.isArray(arr.token_ids) && arr.token_ids.length > 0) {
            const mapped = arr.token_ids.map(id => poolMap.get(String(id))).filter(x => x !== undefined);
            if (mapped.length === arr.token_ids.length && mapped.length > 0) candidateArrays.push(mapped);
          } else if (normWordOrderTokenText(arr.sentence)) {
            const resolved = resolveWordOrderArrangementTokens(arr.sentence, resolvePrimary, resolveDistractors);
            if (resolved) candidateArrays.push(resolved.map(t => t.text));
          }
        });
      }

      // 3. accepted_sentences (fallback cho fixture trực tiếp hoặc chưa có accepted_arrangements)
      if (Array.isArray(ap.accepted_sentences)) {
        ap.accepted_sentences.forEach(rawAlt => {
          const s = normWordOrderTokenText(rawAlt);
          if (!s) return;
          const resolved = resolveWordOrderArrangementTokens(s, resolvePrimary, resolveDistractors);
          if (resolved) {
            candidateArrays.push(resolved.map(t => t.text));
          } else if (!s.includes('|')) {
            compactFallbacks.push(normWordOrderCompact(s));
          }
        });
      }

      let ok = candidateArrays.some(cand =>
        cand.length > 0 &&
        userTexts.length === cand.length &&
        userTexts.every((t, idx) => t === cand[idx])
      );

      if (!ok && compactFallbacks.length > 0) {
        const userCompact = normWordOrderCompact(userTexts.join(''));
        ok = Boolean(userCompact) && compactFallbacks.includes(userCompact);
      }

      return { is_correct: ok, points_earned: ok ? pts : 0, needs_manual_grading: false };
    }
    if (q.question_type === 'matching') {
      const pairs = Array.isArray(ap.pairs) ? ap.pairs : [];
      const matched = Array.isArray(resp.matched_pairs) ? resp.matched_pairs : [];
      const leftItems = qp._preview_left_items || [];
      const rightItems = qp._preview_right_items || [];
      const lMap = new Map(leftItems.map(x => [x.id, x.text]));
      const rMap = new Map(rightItems.map(x => [x.id, x.text]));
      let correctPairs = 0;
      const seenL = new Set();
      const seenR = new Set();
      matched.forEach(mp => {
        if (!mp || seenL.has(mp.left_id) || seenR.has(mp.right_id)) return;
        seenL.add(mp.left_id);
        seenR.add(mp.right_id);
        const lt = String(lMap.get(mp.left_id) || '').trim();
        const rt = String(rMap.get(mp.right_id) || '').trim();
        const hit = pairs.some(p => (p.left_text || '').trim() === lt && (p.right_text || '').trim() === rt);
        if (hit) correctPairs++;
      });
      const allOk = pairs.length > 0 && correctPairs === pairs.length;
      const earned = pairs.length > 0 ? Math.round((pts * correctPairs / pairs.length) * 100) / 100 : 0;
      return { is_correct: allOk, points_earned: earned, needs_manual_grading: false };
    }
    if (q.question_type === 'dictation') {
      const typingMode = qp.typing_mode || 'hanzi';
      const ignoreTones = Boolean(qp.ignore_pinyin_tones);
      const rawInput = String(resp.text || '');
      const inpHanzi = normDictation(rawInput, 'hanzi', false);
      const inpPinyin = normDictation(rawInput, 'pinyin', ignoreTones);

      const candidates = [];
      if (typingMode === 'hanzi') {
        candidates.push({ raw: ap.script_hanzi || '', mode: 'hanzi', target: 'main' });
      } else if (typingMode === 'pinyin') {
        candidates.push({ raw: ap.script_pinyin || '', mode: 'pinyin', target: 'main' });
      } else {
        candidates.push({ raw: ap.script_hanzi || '', mode: 'hanzi', target: 'main' });
        if (String(ap.script_pinyin || '').trim()) {
          candidates.push({ raw: ap.script_pinyin || '', mode: 'pinyin', target: 'main' });
        }
      }
      (Array.isArray(ap.accepted_variants) ? ap.accepted_variants : []).forEach(v => {
        const s = String(v || '').trim();
        if (!s) return;
        const m = typingMode === 'pinyin'
          ? 'pinyin'
          : (typingMode === 'hanzi' ? 'hanzi' : (/[\u4E00-\u9FFF\u3400-\u4DBF]/.test(s) ? 'hanzi' : 'pinyin'));
        candidates.push({ raw: s, mode: m, target: 'variant' });
      });

      let best = null;
      for (const c of candidates) {
        const normRef = normDictation(c.raw, c.mode, ignoreTones);
        if (!normRef) continue;
        const refLen = Array.from(normRef).length;
        const normInp = c.mode === 'pinyin' ? inpPinyin : inpHanzi;
        const { distance, alignment } = levenshteinAlignJs(normRef, normInp);
        const acc = Math.max(0, 1 - distance / refLen);
        if (!best || acc > best.acc || (acc === best.acc && distance < best.distance)) {
          best = { acc, distance, refLen, mode: c.mode, target: c.target, raw: c.raw, alignment };
        }
        if (distance === 0) break;
      }

      if (!best) {
        return {
          is_correct: false,
          points_earned: 0,
          needs_manual_grading: false,
          detail: { accuracy_percent: 0, distance: 0, ref_length: 0, matched_mode: typingMode, matched_target: 'main', alignment: [], layout: [] }
        };
      }
      const earned = Math.min(pts, Math.max(0, Math.round(best.acc * pts * 100) / 100));
      const accPct = Math.min(100, Math.max(0, Math.round(best.acc * 100)));
      return {
        is_correct: best.distance === 0,
        points_earned: earned,
        needs_manual_grading: false,
        detail: {
          accuracy_percent: accPct,
          distance: best.distance,
          ref_length: best.refLen,
          matched_mode: best.mode,
          matched_target: best.target,
          alignment: best.alignment,
          layout: buildDictationLayout(best.raw, best.mode, ignoreTones)
        }
      };
    }
    return { is_correct: false, points_earned: 0, needs_manual_grading: false };
  }

  /**
   * Sinh nhanh câu hỏi từ danh sách từ vựng & pool đáp án nhiễu cùng HSK / cùng loại từ
   * questionFormat: 'mcq_vi' | 'mcq_hanzi' | 'fill_hanzi' | 'fill_pinyin' | 'matching' | 'mixed'
   */
  function pickSmartDistractors(targetWord, allCandidates, fieldName, needed = 3) {
    const targetVal = String(targetWord[fieldName] || '').trim().toLowerCase();
    const seenVals = new Set([targetVal]);
    const samePosSameHsk = [];
    const sameHsk = [];
    const fallbackPool = [];

    const normPos = (p) => String(p || '').trim().toLowerCase();
    const targetPos = normPos(targetWord.part_of_speech);

    for (const cand of allCandidates) {
      if (!cand || cand.id === targetWord.id) continue;
      const rawVal = String(cand[fieldName] || '').trim();
      if (!rawVal) continue;
      const key = rawVal.toLowerCase();
      if (seenVals.has(key)) continue;

      if (cand.hsk_level === targetWord.hsk_level && targetPos && normPos(cand.part_of_speech) === targetPos) {
        samePosSameHsk.push(rawVal);
      } else if (cand.hsk_level === targetWord.hsk_level) {
        sameHsk.push(rawVal);
      } else {
        fallbackPool.push(rawVal);
      }
    }

    const picked = [];
    const appendFrom = (arr) => {
      for (const val of shuffleArray(arr)) {
        if (picked.length >= needed) break;
        const key = val.toLowerCase();
        if (!seenVals.has(key)) {
          seenVals.add(key);
          picked.push(val);
        }
      }
    };

    appendFrom(samePosSameHsk);
    appendFrom(sameHsk);
    appendFrom(fallbackPool);
    return picked;
  }

  function generateQuickQuestions({ selectedVocabs, distractorPool = [], questionFormat = 'mixed', count = 10 }) {
    const vocabs = Array.isArray(selectedVocabs) ? selectedVocabs.filter(v => v && v.hanzi && v.meaning_vi) : [];
    if (vocabs.length === 0) return [];

    // Kết hợp nguồn lọc đáp án nhiễu: ưu tiên pool server + từ đang chọn
    const mergedMap = new Map();
    [...distractorPool, ...vocabs].forEach(w => {
      if (w && w.id) mergedMap.set(w.id, w);
    });
    const allCandidates = Array.from(mergedMap.values());

    if (questionFormat === 'matching') {
      // Chia thành từng nhóm 4–6 cặp cho mỗi câu Nối cặp kiểu Quizlet Match
      const shuffled = shuffleArray(vocabs);
      const maxQuestionsWanted = Math.max(1, Math.min(20, parseInt(count, 10) || Math.ceil(shuffled.length / 5)));
      const questions = [];
      const pairBatchSize = Math.min(6, Math.max(2, Math.ceil(shuffled.length / maxQuestionsWanted)));

      for (let i = 0; i < shuffled.length && questions.length < maxQuestionsWanted; i += pairBatchSize) {
        let slice = shuffled.slice(i, i + pairBatchSize);
        if (slice.length === 1 && questions.length > 0 && questions[questions.length - 1].answer_payload.pairs.length < 12) {
          questions[questions.length - 1].answer_payload.pairs.push({
            left_text: `${slice[0].hanzi} (${slice[0].pinyin || ''})`.trim(),
            right_text: slice[0].meaning_vi
          });
          questions[questions.length - 1].source_vocabulary_ids.push(slice[0].id);
          continue;
        }
        if (slice.length < 2) {
          // Bổ sung 1 từ cùng HSK nếu người dùng chỉ chọn 1 từ để tạo Matching
          const extra = allCandidates.find(c => c.id !== slice[0].id);
          if (extra) slice.push(extra);
        }
        if (slice.length >= 2) {
          questions.push({
            question_type: 'matching',
            prompt_text: 'Nối chữ Hán ở cột trái với nghĩa tiếng Việt đúng ở cột phải:',
            points: 1,
            explanation: slice.map(w => `${w.hanzi} (${w.pinyin}): ${w.meaning_vi}`).join(' · '),
            source_vocabulary_ids: slice.map(w => w.id),
            question_payload: {},
            answer_payload: {
              pairs: slice.map(w => ({
                left_text: w.hanzi,
                right_text: w.meaning_vi
              }))
            }
          });
        }
      }
      return questions;
    }

    const targetCount = Math.min(vocabs.length, Math.max(1, Math.min(MAX_QUESTIONS, parseInt(count, 10) || vocabs.length)));
    const chosenWords = shuffleArray(vocabs).slice(0, targetCount);
    const mixedFormats = ['mcq_vi', 'mcq_hanzi', 'fill_hanzi', 'fill_pinyin'];
    const generated = [];

    for (let i = 0; i < chosenWords.length; i++) {
      const w = chosenWords[i];
      const fmt = questionFormat === 'mixed' ? mixedFormats[i % mixedFormats.length] : questionFormat;

      if (fmt === 'mcq_vi') {
        const distractors = pickSmartDistractors(w, allCandidates, 'meaning_vi', 3);
        const optionsText = shuffleArray([w.meaning_vi, ...distractors]);
        const options = optionsText.map((txt, oi) => ({ id: `opt_${oi + 1}`, text: txt }));
        const correctOpt = options.find(o => o.text === w.meaning_vi);
        if (options.length >= 2 && correctOpt) {
          generated.push({
            question_type: 'mcq',
            prompt_text: `Từ "${w.hanzi}" (${w.pinyin}) có nghĩa tiếng Việt là gì?`,
            points: 1,
            explanation: `${w.hanzi} (${w.pinyin}) = ${w.meaning_vi}${w.example_hanzi ? ` · Ví dụ: ${w.example_hanzi}` : ''}`,
            source_vocabulary_ids: [w.id],
            question_payload: { allow_multiple: false, options },
            answer_payload: { correct_option_ids: [correctOpt.id] }
          });
          continue;
        }
      }

      if (fmt === 'mcq_hanzi') {
        const distractors = pickSmartDistractors(w, allCandidates, 'hanzi', 3);
        const optionsText = shuffleArray([w.hanzi, ...distractors]);
        const options = optionsText.map((txt, oi) => ({ id: `opt_${oi + 1}`, text: txt }));
        const correctOpt = options.find(o => o.text === w.hanzi);
        if (options.length >= 2 && correctOpt) {
          generated.push({
            question_type: 'mcq',
            prompt_text: `Chọn chữ Hán đúng cho nghĩa "${w.meaning_vi}" (${w.pinyin}):`,
            points: 1,
            explanation: `${w.hanzi} (${w.pinyin}) = ${w.meaning_vi}`,
            source_vocabulary_ids: [w.id],
            question_payload: { allow_multiple: false, options },
            answer_payload: { correct_option_ids: [correctOpt.id] }
          });
          continue;
        }
      }

      if (fmt === 'fill_hanzi') {
        const distractors = pickSmartDistractors(w, allCandidates, 'hanzi', 3);
        generated.push({
          question_type: 'fill_blank',
          prompt_text: `Hãy nhập hoặc chọn chữ Hán có nghĩa "${w.meaning_vi}" (Pinyin: ${w.pinyin}): ___`,
          points: 1,
          explanation: `Đáp án đúng là ${w.hanzi} (${w.pinyin}).`,
          source_vocabulary_ids: [w.id],
          question_payload: {
            input_mode: 'both',
            blank_count: 1,
            word_bank: shuffleArray([w.hanzi, ...distractors]),
            ignore_case: true,
            ignore_pinyin_tones: false,
            ignore_extra_spaces: true
          },
          answer_payload: {
            blanks: [{ accepted: [w.hanzi] }]
          }
        });
        continue;
      }

      // fill_pinyin (mặc định fallback)
      const distractors = pickSmartDistractors(w, allCandidates, 'pinyin', 3);
      generated.push({
        question_type: 'fill_blank',
        prompt_text: `Gõ phiên âm Pinyin cho từ "${w.hanzi}" (nghĩa: ${w.meaning_vi}): ___`,
        points: 1,
        explanation: `${w.hanzi} đọc là "${w.pinyin}" (có thể gõ có dấu hoặc không dấu thanh).`,
        source_vocabulary_ids: [w.id],
        question_payload: {
          input_mode: 'both',
          blank_count: 1,
          word_bank: shuffleArray([w.pinyin, ...distractors]),
          ignore_case: true,
          ignore_pinyin_tones: true,
          ignore_extra_spaces: true
        },
        answer_payload: {
          blanks: [{ accepted: [w.pinyin] }]
        }
      });
    }

    return generated;
  }

  // ===========================================================================
  // TRỢ LÝ TẢI ÂM THANH NGHE VIẾT BỀN VỮNG (BLOB-FIRST + PROACTIVE/REACTIVE REFRESH)
  // ===========================================================================
  function inferAudioMimeFromPath(pathStr) {
    const clean = safeStr(pathStr, '').split('?')[0].toLowerCase();
    if (clean.endsWith('.mp3')) return 'audio/mpeg';
    if (clean.endsWith('.m4a') || clean.endsWith('.mp4')) return 'audio/mp4';
    if (clean.endsWith('.wav')) return 'audio/wav';
    if (clean.endsWith('.ogg')) return 'audio/ogg';
    if (clean.endsWith('.webm')) return 'audio/webm';
    if (clean.endsWith('.aac')) return 'audio/aac';
    return '';
  }

  function extractHttpStatus(err) {
    if (!err || typeof err !== 'object') return 0;
    const raw = err.httpStatus ?? err.status ?? err.statusCode ?? (err.originalError && (err.originalError.status || err.originalError.statusCode));
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function isAuthLikeError(err, httpStatus = 0) {
    const st = httpStatus || extractHttpStatus(err);
    const msg = String((err && err.message) || err || '').toLowerCase();
    if (st === 401) return true;
    return (
      msg.includes('jwt expired') ||
      msg.includes('invalid jwt') ||
      msg.includes('token is expired') ||
      msg.includes('auth session missing') ||
      msg.includes('invalid refresh token') ||
      msg.includes('refresh_token_not_found') ||
      msg.includes('session_not_found')
    );
  }

  function isPermissionOrMissingError(err, httpStatus = 0) {
    const st = httpStatus || extractHttpStatus(err);
    const msg = String((err && err.message) || err || '').toLowerCase();
    if (st === 404) return true;
    if (st === 403 && !isAuthLikeError(err, st)) return true;
    return (
      msg.includes('object not found') ||
      msg.includes('not found') ||
      msg.includes('row-level security') ||
      msg.includes('violates row-level security') ||
      msg.includes('not authorized') ||
      msg.includes('permission denied')
    );
  }

  function isNetworkLikeError(err, httpStatus = 0, mediaErrorCode = 0, isOffline = false) {
    if (isOffline) return true;
    if (mediaErrorCode === 2) return true; // MEDIA_ERR_NETWORK
    const msg = String((err && err.message) || err || '').toLowerCase();
    const name = String((err && err.name) || '');
    if (name === 'AbortError' || name === 'TypeError') {
      if (name === 'AbortError' || msg.includes('fetch') || msg.includes('network') || msg.includes('load failed')) {
        return true;
      }
    }
    return (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('network error') ||
      msg.includes('err_internet_disconnected') ||
      msg.includes('load failed') ||
      msg.includes('timed out') ||
      msg.includes('timeout')
    );
  }

  function classifyAudioError({ err = null, httpStatus = 0, mediaErrorCode = 0, isOffline = false, isBlob = false } = {}) {
    const st = httpStatus || extractHttpStatus(err);
    const offline = Boolean(isOffline || (typeof navigator !== 'undefined' && navigator.onLine === false));
    const errName = String((err && err.name) || '');

    if (offline || isNetworkLikeError(err, st, mediaErrorCode, offline)) {
      return {
        kind: 'network',
        retryable: true,
        httpStatus: st,
        mediaErrorCode,
        message: 'Mất kết nối mạng, đang thử lại...',
        finalMessage: 'Mất kết nối mạng, đang thử lại... Kiểm tra mạng rồi bấm Thử lại.'
      };
    }

    if (isAuthLikeError(err, st)) {
      return {
        kind: 'auth',
        retryable: false,
        httpStatus: st,
        mediaErrorCode,
        message: 'Phiên đăng nhập hết hạn, hãy tải lại trang; bài làm của bạn đã được lưu',
        finalMessage: 'Phiên đăng nhập hết hạn, hãy tải lại trang; bài làm của bạn đã được lưu'
      };
    }

    if (isPermissionOrMissingError(err, st)) {
      return {
        kind: 'permission',
        retryable: false,
        httpStatus: st,
        mediaErrorCode,
        message: 'Không có quyền nghe file này, hãy báo giáo viên',
        finalMessage: 'Không có quyền nghe file này, hãy báo giáo viên'
      };
    }

    if (
      mediaErrorCode === 3 || // MEDIA_ERR_DECODE
      (mediaErrorCode === 4 && isBlob) || // MEDIA_ERR_SRC_NOT_SUPPORTED trên Blob hợp lệ -> định dạng không hỗ trợ
      errName === 'NotSupportedError'
    ) {
      return {
        kind: 'unsupported',
        retryable: false,
        httpStatus: st,
        mediaErrorCode,
        message: 'Trình duyệt chưa phát được định dạng này',
        finalMessage: 'Trình duyệt chưa phát được định dạng này'
      };
    }

    return {
      kind: 'generic',
      retryable: true,
      httpStatus: st,
      mediaErrorCode,
      message: 'Không tải được âm thanh. Bấm Thử lại, nếu vẫn lỗi hãy báo giáo viên.',
      finalMessage: 'Không tải được âm thanh. Bấm Thử lại, nếu vẫn lỗi hãy báo giáo viên.'
    };
  }

  async function ensureFreshSession(db, { forceRefresh = false, minTtlSec = 60 } = {}) {
    if (!db || !db.auth) return { ok: true, refreshed: false, session: null };
    try {
      let session = null;
      if (typeof db.auth.getSession === 'function') {
        const res = await db.auth.getSession();
        session = res && res.data ? res.data.session : null;
      }
      const nowMs = Date.now();
      const expMs = (session && Number.isFinite(Number(session.expires_at)))
        ? Number(session.expires_at) * 1000
        : 0;
      const expiringSoon = !session || (expMs > 0 && (expMs - nowMs) <= minTtlSec * 1000);

      if ((forceRefresh || expiringSoon) && typeof db.auth.refreshSession === 'function') {
        const refRes = await db.auth.refreshSession();
        if (refRes && refRes.error) {
          console.error('[DictationAudio] refreshSession thất bại:', {
            status: extractHttpStatus(refRes.error),
            message: refRes.error.message || String(refRes.error)
          });
          return { ok: false, refreshed: false, session: null, error: refRes.error };
        }
        const nextSession = refRes && refRes.data ? refRes.data.session : null;
        return { ok: Boolean(nextSession), refreshed: true, session: nextSession, error: nextSession ? null : new Error('Auth session missing') };
      }
      return { ok: true, refreshed: false, session };
    } catch (err) {
      console.error('[DictationAudio] Lỗi kiểm tra phiên đăng nhập:', err);
      return { ok: false, refreshed: false, session: null, error: err };
    }
  }

  function shouldProactivelyRefresh(createdAt, ttlSec, nowMs = Date.now()) {
    const c = Number(createdAt || 0);
    const ttl = Number(ttlSec || 0);
    if (!c || !ttl || ttl <= 0) return true;
    return (nowMs - c) >= (ttl * 1000 * 0.6);
  }

  async function createFreshSignedUrl(db, bucket, cleanPath, { ttlSec = 180, forceSessionRefresh = false } = {}) {
    if (!db || !db.storage) {
      throw new Error('Database chưa kết nối');
    }
    const safePath = safeStr(cleanPath, '');
    if (!safePath) {
      const e = new Error('Câu hỏi chưa có file âm thanh.');
      e.httpStatus = 404;
      throw e;
    }

    const effectiveTtl = Math.max(5, parseInt(ttlSec, 10) || 180);

    // Đảm bảo phiên đăng nhập còn hạn ít nhất 60 giây trước khi xin signed URL
    const sessCheck = await ensureFreshSession(db, { forceRefresh: forceSessionRefresh, minTtlSec: 60 });
    if (!sessCheck.ok && sessCheck.error && isAuthLikeError(sessCheck.error)) {
      const authErr = new Error(sessCheck.error.message || 'JWT expired');
      authErr.httpStatus = 401;
      throw authErr;
    }

    const requestOnce = async () => {
      const { data, error } = await db.storage.from(bucket).createSignedUrl(safePath, effectiveTtl);
      if (error || !data || !data.signedUrl) {
        const errObj = error || new Error('Không tạo được liên kết phát âm thanh.');
        if (!errObj.httpStatus) errObj.httpStatus = extractHttpStatus(errObj);
        throw errObj;
      }
      const createdAt = Date.now();
      return {
        url: data.signedUrl,
        createdAt,
        expiresAt: createdAt + effectiveTtl * 1000,
        ttlSec: effectiveTtl
      };
    };

    try {
      return await requestOnce();
    } catch (firstErr) {
      const st = extractHttpStatus(firstErr);
      if (!forceSessionRefresh && isAuthLikeError(firstErr, st)) {
        console.warn('[DictationAudio] createSignedUrl gặp lỗi phiên, tự làm mới phiên 1 lần...', { status: st, message: firstErr.message });
        const refRes = await ensureFreshSession(db, { forceRefresh: true, minTtlSec: 60 });
        if (refRes.ok) {
          return await requestOnce();
        }
        const authErr = new Error((refRes.error && refRes.error.message) || firstErr.message || 'JWT expired');
        authErr.httpStatus = 401;
        throw authErr;
      }
      console.error('[DictationAudio] createSignedUrl thất bại:', {
        bucket,
        path: safePath,
        httpStatus: st,
        message: firstErr && firstErr.message
      });
      throw firstErr;
    }
  }

  async function loadAudioAsBlobUrl(signedUrl, { mimeHint = '', pathHint = '', timeoutMs = 25000, signal = null, fetchImpl = null } = {}) {
    const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!doFetch) {
      throw new Error('Trình duyệt không hỗ trợ fetch');
    }
    const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    let timerId = null;
    let onExternalAbort = null;
    if (controller) {
      if (timeoutMs > 0) {
        timerId = setTimeout(() => {
          try { controller.abort(); } catch (_) {}
        }, timeoutMs);
      }
      if (signal) {
        if (signal.aborted) {
          try { controller.abort(); } catch (_) {}
        } else {
          onExternalAbort = () => { try { controller.abort(); } catch (_) {} };
          signal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }
    }

    try {
      const res = await doFetch(signedUrl, {
        credentials: 'omit',
        signal: controller ? controller.signal : undefined
      });
      if (!res || !res.ok) {
        const st = res ? Number(res.status || 0) : 0;
        const err = new Error(`HTTP ${st || 'ERROR'}`);
        err.httpStatus = st;
        console.error('[DictationAudio] Tải Blob âm thanh thất bại:', { httpStatus: st, urlPrefix: String(signedUrl || '').slice(0, 80) });
        throw err;
      }
      const rawBlob = await res.blob();
      if (!rawBlob || rawBlob.size === 0) {
        const emptyErr = new Error('File âm thanh rỗng (0 byte)');
        emptyErr.httpStatus = 404;
        throw emptyErr;
      }
      const rawType = safeStr(rawBlob.type, '');
      const resolvedMime = (rawType && rawType !== 'application/octet-stream')
        ? rawType
        : (safeStr(mimeHint, '') || inferAudioMimeFromPath(pathHint) || 'audio/mpeg');
      const finalBlob = (rawType === resolvedMime || typeof Blob === 'undefined')
        ? rawBlob
        : new Blob([rawBlob], { type: resolvedMime });
      const blobUrl = URL.createObjectURL(finalBlob);
      return {
        blobUrl,
        mimeType: resolvedMime,
        size: finalBlob.size
      };
    } finally {
      if (timerId) clearTimeout(timerId);
      if (signal && onExternalAbort) {
        try { signal.removeEventListener('abort', onExternalAbort); } catch (_) {}
      }
    }
  }

  const DictationAudioHelper = {
    inferAudioMimeFromPath,
    extractHttpStatus,
    isAuthLikeError,
    isPermissionOrMissingError,
    isNetworkLikeError,
    classifyAudioError,
    ensureFreshSession,
    shouldProactivelyRefresh,
    createFreshSignedUrl,
    loadAudioAsBlobUrl
  };

  const CustomAssignmentShared = {
    MAX_QUESTIONS,
    MAX_WORD_ORDER_ALTERNATIVES,
    LIMITS,
    DICTATION_ALLOWED_EXTS,
    DICTATION_SAFARI_WARN_EXTS,
    DICTATION_SPEEDS,
    QUESTION_TYPES,
    safeStr,
    escapeHtml,
    logRpcError,
    formatRpcError,
    toHalfWidth,
    normFillBlank,
    normTranslation,
    normDictation,
    buildDictationLayout,
    formatStructuredScriptHtml,
    levenshteinAlignJs,
    renderDictationComparison,
    formatDurationSec,
    generateUuidV4,
    countBlanksInPrompt,
    tokenizeSentenceForWordOrder,
    normWordOrderTokenText,
    formatWordOrderTokensSentence,
    resolveWordOrderArrangementTokens,
    getWordOrderValidArrangements,
    getWordOrderAnswerDisplayList,
    formatWordOrderAnswersText,
    renderWordOrderAnswersHtml,
    prepareQuestionForSave,
    prepareQuestionsForSave,
    makeEmptyQuestion,
    validateQuestion,
    validateCustomAssignment,
    shuffleArray,
    gradeQuestionClientPreview,
    pickSmartDistractors,
    generateQuickQuestions,
    DictationAudioHelper
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CustomAssignmentShared;
  }
  if (global) {
    global.CustomAssignmentShared = CustomAssignmentShared;
  }
})(typeof window !== 'undefined' ? window : globalThis);
