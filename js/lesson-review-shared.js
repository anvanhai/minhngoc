/**
 * MODULE DÙNG CHUNG: BÀI ÔN CUỐI BÀI HỌC (10 DẠNG CÂU HỎI)
 * - Dùng chung cho Trình soạn giáo viên (admin-curriculums.js), Xem trước như học viên,
 *   và Tab 5 "5. Bài Ôn Cuối Bài" phía học viên (lesson.js).
 * - Tách biệt hoàn toàn khỏi hệ thống giao bài tập theo lớp (assignments).
 */
(function (global) {
  'use strict';

  const MAX_QUESTIONS = 100;
  const MAX_WORD_ORDER_ALTERNATIVES = 20;
  const LIMITS = {
    TITLE: 250,
    DESCRIPTION: 2000,
    PROMPT: 2000,
    EXPLANATION: 2000,
    OPTION: 300,
    ANSWER_ITEM: 400,
    MIN_OPTIONS: 2,
    MAX_OPTIONS: 6,
    MIN_PAIRS: 2,
    MAX_PAIRS: 12,
    MIN_ITEMS: 2,
    MAX_ITEMS: 12,
    MAX_BLANKS: 10,
    MAX_TOKENS: 40,
    MAX_WORD_ORDER_ALTERNATIVES,
    MAX_XP_PER_Q: 500
  };

  const QUESTION_TYPES = {
    mcq_single: {
      key: 'mcq_single',
      num: 1,
      icon: '🔘',
      label: 'Trắc nghiệm 1 đáp án',
      shortLabel: 'TN 1 đáp án',
      desc: '2–6 lựa chọn, chọn 1 đáp án đúng duy nhất'
    },
    mcq_multi: {
      key: 'mcq_multi',
      num: 2,
      icon: '☑️',
      label: 'Trắc nghiệm nhiều đáp án',
      shortLabel: 'TN nhiều đáp án',
      desc: '2–6 lựa chọn, cho phép chọn nhiều đáp án đúng'
    },
    true_false: {
      key: 'true_false',
      num: 3,
      icon: '⚖️',
      label: 'Đúng / Sai',
      shortLabel: 'Đúng / Sai',
      desc: 'Đánh giá nhận định đúng hoặc sai'
    },
    fill_blank: {
      key: 'fill_blank',
      num: 4,
      icon: '✍️',
      label: 'Điền vào chỗ trống',
      shortLabel: 'Điền chỗ trống',
      desc: 'Đặt ___ trong đề bài; hỗ trợ nhiều chỗ trống & nhiều đáp án đúng'
    },
    matching: {
      key: 'matching',
      num: 5,
      icon: '🔗',
      label: 'Nối cặp',
      shortLabel: 'Nối cặp',
      desc: 'Ghép cột trái với cột phải (2–12 cặp)'
    },
    ordering: {
      key: 'ordering',
      num: 6,
      icon: '📶',
      label: 'Sắp xếp thứ tự',
      shortLabel: 'Sắp xếp thứ tự',
      desc: 'Sắp xếp các bước / câu / hội thoại / từ theo đúng trình tự'
    },
    word_order: {
      key: 'word_order',
      num: 7,
      icon: '🧩',
      label: 'Sắp xếp từ thành câu',
      shortLabel: 'Ghép câu',
      desc: 'Sắp xếp các mảnh từ thành câu tiếng Trung hoàn chỉnh'
    },
    translation: {
      key: 'translation',
      num: 8,
      icon: '🌐',
      label: 'Dịch câu',
      shortLabel: 'Dịch câu',
      desc: 'Nhập đáp án mẫu, cho phép nhiều phương án dịch đúng'
    },
    short_essay: {
      key: 'short_essay',
      num: 9,
      icon: '📝',
      label: 'Tự luận ngắn',
      shortLabel: 'Tự luận ngắn',
      desc: 'Trả lời ngắn, đối chiếu đáp án mẫu & từ khóa gợi ý'
    },
    listening: {
      key: 'listening',
      num: 10,
      icon: '🎧',
      label: 'Nghe & chọn / điền',
      shortLabel: 'Nghe hiểu',
      desc: 'Tải lên file audio hoặc nhập câu tiếng Trung đọc TTS'
    }
  };

  const QUESTION_TYPE_LIST = Object.values(QUESTION_TYPES);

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

  function formatRpcError(err, fallbackMsg = 'Đã xảy ra lỗi kết nối máy chủ. Vui lòng thử lại!') {
    const raw = (err && (err.message || err.details || err.hint))
      ? String(err.message || err.details || err.hint)
      : (err ? String(err) : '');
    const code = (err && err.code) ? String(err.code) : '';
    const lower = raw.toLowerCase();

    if (
      code === 'PGRST202' ||
      code === '42883' ||
      lower.includes('could not find the function') ||
      lower.includes('in the schema cache')
    ) {
      return 'Cơ sở dữ liệu chưa cập nhật RPC Bài ôn cuối bài. Vui lòng chạy file supabase/38_lesson_reviews.sql trong Supabase SQL Editor.';
    }
    if (
      code === '42P01' ||
      code === '42703' ||
      (lower.includes('relation') && lower.includes('does not exist')) ||
      (lower.includes('column') && lower.includes('does not exist'))
    ) {
      return 'Bảng dữ liệu Bài ôn cuối bài chưa tồn tại. Vui lòng chạy file supabase/38_lesson_reviews.sql trong Supabase SQL Editor.';
    }
    if (lower.includes('xp_transactions_source_type_check') || code === '23514') {
      return 'Ràng buộc nguồn điểm XP chưa hỗ trợ loại "lesson_review". Vui lòng chạy file supabase/38_lesson_reviews.sql.';
    }
    if (lower.includes('failed to fetch') || lower.includes('network')) {
      return 'Mất kết nối mạng tới Supabase. Vui lòng kiểm tra Internet và thử lại.';
    }
    if (lower.includes('chưa đăng nhập') || lower.includes('jwt expired')) {
      return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
    }
    if (raw && /[^\x00-\x7F]/.test(raw)) {
      return raw;
    }
    return raw ? `${fallbackMsg} (${raw})` : fallbackMsg;
  }

  function shuffleArray(arr) {
    const copy = Array.isArray(arr) ? arr.slice() : [];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function ensureNonMatchingShuffle(items, keyFn) {
    const list = Array.isArray(items) ? items.slice() : [];
    if (list.length <= 1) return list;
    const orig = list.map(keyFn).join('\u0001');
    for (let attempt = 0; attempt < 5; attempt++) {
      const shuffled = shuffleArray(list);
      if (shuffled.map(keyFn).join('\u0001') !== orig) {
        return shuffled;
      }
    }
    // Fallback rotate 1 step
    return list.slice(1).concat(list[0]);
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
    let res = toHalfWidth(val || '').replace(/[\uFEFF\u200B\u200C\u200D\u2060]/g, '').toLowerCase();
    res = res.replace(/[.,?!;:'"“”‘’。，？！、：；（）()\[\]{}\-—…·~/`]+/g, ' ');
    const hasCjk = /[\u4E00-\u9FFF\u3400-\u4DBF]/.test(res);
    if (direction === 'vi_to_zh' || hasCjk) {
      res = res.replace(/\s+/g, '');
    } else {
      res = res.trim().replace(/\s+/g, ' ');
    }
    return res;
  }

  function normKeyword(val) {
    return toHalfWidth(val || '')
      .replace(/[\uFEFF\u200B\u200C\u200D\u2060]/g, '')
      .toLowerCase()
      .replace(/[.,?!;:'"“”‘’。，？！、：；（）()\[\]{}\-—…·~/`]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function countBlankMarkers(promptText) {
    const matches = safeStr(promptText, '').match(/_{3,}/g);
    return matches ? matches.length : 0;
  }

  function autoSplitChineseTokens(sentence) {
    const clean = safeStr(sentence, '').trim();
    if (!clean) return [];
    if (clean.includes('/') || clean.includes('|')) {
      return clean.split(/[\/|]+/).map(x => x.trim()).filter(Boolean);
    }
    if (/\s+/.test(clean)) {
      return clean.split(/\s+/).map(x => x.trim()).filter(Boolean);
    }
    return Array.from(clean).filter(ch => !/^\s+$/.test(ch));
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
        id: safeStr(t && t.id, `T${i + 1}`),
        text: normWordOrderTokenText(t && t.text),
        compactText: normWordOrderTokenText(t && t.text).replace(/\s+/g, '')
      }))
      .filter(t => t.text !== '');

    const dList = (Array.isArray(distractorTokens) ? distractorTokens : [])
      .map((t, i) => ({
        id: safeStr(t && t.id, `D${i + 1}`),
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

  function validateDirectAcceptedArrangements(arrangements, primaryTokens, distractorTokens, num) {
    if (!Array.isArray(arrangements)) {
      return `Câu ${num} (Ghép câu): Danh sách accepted_arrangements không đúng định dạng mảng!`;
    }
    if (arrangements.length > LIMITS.MAX_WORD_ORDER_ALTERNATIVES) {
      return `Câu ${num} (Ghép câu): Tối đa ${LIMITS.MAX_WORD_ORDER_ALTERNATIVES} cách sắp xếp đúng bổ sung!`;
    }

    const pool = [...primaryTokens, ...distractorTokens]
      .map((t, i) => ({
        id: safeStr(t && t.id, `T${i + 1}`),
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

    for (let idx = 0; idx < arrangements.length; idx++) {
      const arr = arrangements[idx];
      if (!arr || typeof arr !== 'object') {
        return `Câu ${num} (Ghép câu): Phương án sắp xếp #${idx + 1} không hợp lệ!`;
      }
      const hasIds = Array.isArray(arr.token_ids) && arr.token_ids.length > 0;
      const hasTokens = Array.isArray(arr.tokens) && arr.tokens.length > 0;
      const rawSent = normWordOrderTokenText(arr.sentence);

      if (hasIds) {
        const usedIds = new Map();
        const resolvedTexts = [];
        for (let j = 0; j < arr.token_ids.length; j++) {
          const id = String(arr.token_ids[j] || '');
          if (!idToText.has(id)) {
            return `Câu ${num} (Ghép câu): Phương án sắp xếp #${idx + 1} chứa mảnh từ không thuộc câu!`;
          }
          const nextCnt = (usedIds.get(id) || 0) + 1;
          if (nextCnt > (maxCountById.get(id) || 0)) {
            return `Câu ${num} (Ghép câu): Phương án sắp xếp #${idx + 1} dùng vượt số lượng mảnh từ hiện có!`;
          }
          usedIds.set(id, nextCnt);
          resolvedTexts.push(idToText.get(id));
        }
        if (hasTokens) {
          const arrTexts = arr.tokens.map(t => normWordOrderTokenText(typeof t === 'string' ? t : (t && t.text)));
          if (arrTexts.length !== resolvedTexts.length || arrTexts.some((t, j) => t !== resolvedTexts[j])) {
            return `Câu ${num} (Ghép câu): Phương án sắp xếp #${idx + 1} có nội dung mảnh từ không khớp token_ids!`;
          }
        }
      } else if (hasTokens) {
        const usedTexts = new Map();
        for (let j = 0; j < arr.tokens.length; j++) {
          const txt = normWordOrderTokenText(typeof arr.tokens[j] === 'string' ? arr.tokens[j] : (arr.tokens[j] && arr.tokens[j].text));
          if (!txt || !maxCountByText.has(txt)) {
            return `Câu ${num} (Ghép câu): Phương án sắp xếp #${idx + 1} chứa mảnh từ không thuộc câu!`;
          }
          const nextCnt = (usedTexts.get(txt) || 0) + 1;
          if (nextCnt > (maxCountByText.get(txt) || 0)) {
            return `Câu ${num} (Ghép câu): Phương án sắp xếp #${idx + 1} dùng vượt số lượng mảnh từ hiện có!`;
          }
          usedTexts.set(txt, nextCnt);
        }
      } else if (rawSent) {
        if (!resolveWordOrderArrangementTokens(rawSent, primaryTokens, distractorTokens)) {
          return `Câu ${num} (Ghép câu): Cách sắp xếp bổ sung "${rawSent}" không thể ghép từ các mảnh từ hiện có!`;
        }
      } else {
        return `Câu ${num} (Ghép câu): Phương án sắp xếp #${idx + 1} bị rỗng!`;
      }
    }
    return '';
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

    const shuffledTokens = Array.isArray(qp.shuffled_tokens) ? qp.shuffled_tokens : [];
    const rawPrimary = Array.isArray(ap.tokens) ? ap.tokens : [];
    const rawDistractors = Array.isArray(ap.distractor_tokens) ? ap.distractor_tokens : [];

    const idMap = new Map();
    shuffledTokens.forEach((t, idx) => {
      if (!t) return;
      const id = safeStr(t.id, `P${idx + 1}`);
      const text = normWordOrderTokenText(t.text);
      if (text) idMap.set(id, { id, text });
    });
    rawPrimary.forEach((t, idx) => {
      if (!t) return;
      const id = safeStr(t.id, `T${idx + 1}`);
      const text = normWordOrderTokenText(t.text);
      if (text && !idMap.has(id)) idMap.set(id, { id, text });
    });
    rawDistractors.forEach((t, idx) => {
      if (!t) return;
      const id = safeStr(t.id, `D${idx + 1}`);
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

    // 1. Primary arrangement
    let primaryTokenObjs = null;
    if (rawPrimary.length > 0) {
      primaryTokenObjs = rawPrimary.map((t, i) => ({
        id: safeStr(t && t.id, `T${i + 1}`),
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

    // 3. accepted_sentences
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

  function uid(prefix = 'q') {
    return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
  }

  // ---------------------------------------------------------------------------
  // KHỞI TẠO CÂU HỎI MẶC ĐỊNH CHO TỪNG DẠNG (10 DẠNG)
  // ---------------------------------------------------------------------------
  function createEmptyQuestion(type = 'mcq_single') {
    const base = {
      id: null,
      question_type: type,
      prompt_text: '',
      reward_xp: 5,
      explanation: ''
    };

    switch (type) {
      case 'mcq_single':
        return {
          ...base,
          question_payload: {
            options: [
              { id: 'A', text: '' },
              { id: 'B', text: '' },
              { id: 'C', text: '' },
              { id: 'D', text: '' }
            ]
          },
          answer_payload: { correct_option_id: 'A' }
        };

      case 'mcq_multi':
        return {
          ...base,
          question_payload: {
            options: [
              { id: 'A', text: '' },
              { id: 'B', text: '' },
              { id: 'C', text: '' },
              { id: 'D', text: '' }
            ]
          },
          answer_payload: { correct_option_ids: ['A'] }
        };

      case 'true_false':
        return {
          ...base,
          question_payload: {},
          answer_payload: { correct_boolean: true }
        };

      case 'fill_blank':
        return {
          ...base,
          prompt_text: '我___学习汉语。',
          question_payload: {
            blank_count: 1,
            input_mode: 'typing',
            word_bank: [],
            ignore_case: true,
            ignore_pinyin_tones: false,
            ignore_extra_spaces: true
          },
          answer_payload: {
            blanks: [{ index: 0, accepted: ['喜欢'] }]
          }
        };

      case 'matching':
        return {
          ...base,
          prompt_text: 'Nối từ tiếng Trung ở cột trái với nghĩa tiếng Việt tương ứng ở cột phải:',
          answer_payload: {
            pairs: [
              { left_id: 'L1', right_id: 'R1', left_text: '', right_text: '' },
              { left_id: 'L2', right_id: 'R2', left_text: '', right_text: '' },
              { left_id: 'L3', right_id: 'R3', left_text: '', right_text: '' }
            ]
          },
          question_payload: {}
        };

      case 'ordering':
        return {
          ...base,
          prompt_text: 'Sắp xếp các bước / câu sau theo đúng trình tự hợp lý:',
          answer_payload: {
            items: [
              { id: 'O1', text: '' },
              { id: 'O2', text: '' },
              { id: 'O3', text: '' }
            ]
          },
          question_payload: {}
        };

      case 'word_order':
        return {
          ...base,
          prompt_text: 'Sắp xếp các từ sau thành câu tiếng Trung hoàn chỉnh:',
          answer_payload: {
            correct_sentence: '',
            tokens: [],
            distractor_tokens: []
          },
          question_payload: {}
        };

      case 'translation':
        return {
          ...base,
          question_payload: { direction: 'vi_to_zh' },
          answer_payload: { accepted_answers: [''] }
        };

      case 'short_essay':
        return {
          ...base,
          question_payload: { hint: '' },
          answer_payload: { sample_answer: '', keywords: [] }
        };

      case 'listening':
        return {
          ...base,
          prompt_text: 'Nghe đoạn audio sau và chọn đáp án đúng:',
          question_payload: {
            listening_mode: 'mcq_single',
            audio_source: 'tts',
            audio_path: '',
            audio_url: '',
            tts_text: '',
            tts_rate: 0.9,
            options: [
              { id: 'A', text: '' },
              { id: 'B', text: '' },
              { id: 'C', text: '' },
              { id: 'D', text: '' }
            ],
            input_mode: 'typing',
            word_bank: [],
            ignore_case: true,
            ignore_pinyin_tones: false,
            ignore_extra_spaces: true
          },
          answer_payload: {
            correct_option_id: 'A',
            blanks: [{ index: 0, accepted: [''] }],
            transcript: ''
          }
        };

      default:
        return createEmptyQuestion('mcq_single');
    }
  }

  // Chuẩn hóa dữ liệu thô từ editor trước khi gửi RPC lưu hoặc xem trước
  function prepareQuestionsForSave(rawQuestions) {
    const list = Array.isArray(rawQuestions) ? rawQuestions : [];
    return list.map((q) => {
      const type = q.question_type || 'mcq_single';
      const prompt = safeStr(q.prompt_text, '').trim();
      const xp = Math.max(0, Math.min(LIMITS.MAX_XP_PER_Q, parseInt(q.reward_xp ?? 5, 10) || 0));
      const explanation = safeStr(q.explanation, '').trim();
      const qp = (q.question_payload && typeof q.question_payload === 'object') ? { ...q.question_payload } : {};
      const ap = (q.answer_payload && typeof q.answer_payload === 'object') ? { ...q.answer_payload } : {};

      if (type === 'mcq_single') {
        const opts = (Array.isArray(qp.options) ? qp.options : []).map((o, idx) => ({
          id: safeStr(o.id, String.fromCharCode(65 + idx)),
          text: safeStr(o.text, '').trim()
        })).filter(o => o.text !== '');
        const corrId = safeStr(ap.correct_option_id, opts[0] ? opts[0].id : '');
        const validCorr = opts.some(o => o.id === corrId) ? corrId : (opts[0] ? opts[0].id : '');
        return {
          id: q.id || null,
          question_type: type,
          prompt_text: prompt,
          reward_xp: xp,
          explanation,
          question_payload: { options: opts },
          answer_payload: { correct_option_id: validCorr }
        };
      }

      if (type === 'mcq_multi') {
        const opts = (Array.isArray(qp.options) ? qp.options : []).map((o, idx) => ({
          id: safeStr(o.id, String.fromCharCode(65 + idx)),
          text: safeStr(o.text, '').trim()
        })).filter(o => o.text !== '');
        const validOptIds = new Set(opts.map(o => o.id));
        const corrIds = Array.from(new Set(
          (Array.isArray(ap.correct_option_ids) ? ap.correct_option_ids : []).filter(id => validOptIds.has(id))
        ));
        return {
          id: q.id || null,
          question_type: type,
          prompt_text: prompt,
          reward_xp: xp,
          explanation,
          question_payload: { options: opts },
          answer_payload: { correct_option_ids: corrIds }
        };
      }

      if (type === 'true_false') {
        return {
          id: q.id || null,
          question_type: type,
          prompt_text: prompt,
          reward_xp: xp,
          explanation,
          question_payload: {},
          answer_payload: { correct_boolean: Boolean(ap.correct_boolean) }
        };
      }

      if (type === 'fill_blank') {
        const blankCount = countBlankMarkers(prompt);
        const existingBlanks = Array.isArray(ap.blanks) ? ap.blanks : [];
        const blanks = [];
        for (let i = 0; i < Math.max(1, blankCount); i++) {
          const b = existingBlanks[i] || {};
          const accepted = (Array.isArray(b.accepted) ? b.accepted : [])
            .map(v => safeStr(v, '').trim())
            .filter(Boolean);
          blanks.push({ index: i, accepted });
        }
        const rawBank = Array.isArray(qp.word_bank) ? qp.word_bank : [];
        const bankSet = new Set(rawBank.map(v => safeStr(v, '').trim()).filter(Boolean));
        if (qp.input_mode === 'word_bank' || qp.input_mode === 'both') {
          blanks.forEach(b => {
            if (b.accepted[0]) bankSet.add(b.accepted[0]);
          });
        }
        return {
          id: q.id || null,
          question_type: type,
          prompt_text: prompt,
          reward_xp: xp,
          explanation,
          question_payload: {
            blank_count: blankCount,
            input_mode: qp.input_mode || 'typing',
            word_bank: Array.from(bankSet),
            ignore_case: qp.ignore_case !== false,
            ignore_pinyin_tones: Boolean(qp.ignore_pinyin_tones),
            ignore_extra_spaces: qp.ignore_extra_spaces !== false
          },
          answer_payload: { blanks }
        };
      }

      if (type === 'matching') {
        const pairs = (Array.isArray(ap.pairs) ? ap.pairs : [])
          .map((p, idx) => ({
            left_id: `L${idx + 1}`,
            right_id: `R${idx + 1}`,
            left_text: safeStr(p.left_text, '').trim(),
            right_text: safeStr(p.right_text, '').trim()
          }))
          .filter(p => p.left_text !== '' || p.right_text !== '');
        return {
          id: q.id || null,
          question_type: type,
          prompt_text: prompt || 'Nối các cặp tương ứng:',
          reward_xp: xp,
          explanation,
          question_payload: {},
          answer_payload: { pairs }
        };
      }

      if (type === 'ordering') {
        const items = (Array.isArray(ap.items) ? ap.items : [])
          .map((it, idx) => ({
            id: `O${idx + 1}`,
            text: safeStr(it.text, '').trim()
          }))
          .filter(it => it.text !== '');
        return {
          id: q.id || null,
          question_type: type,
          prompt_text: prompt || 'Sắp xếp thứ tự đúng:',
          reward_xp: xp,
          explanation,
          question_payload: {},
          answer_payload: {
            items,
            correct_item_ids: items.map(it => it.id)
          }
        };
      }

      if (type === 'word_order') {
        const rawTokens = Array.isArray(ap.tokens) ? ap.tokens : [];
        let tokens = rawTokens.map((t, idx) => ({
          id: safeStr(t.id, `T${idx + 1}`),
          text: normWordOrderTokenText(t.text)
        })).filter(t => t.text !== '');
        if (tokens.length === 0 && safeStr(ap.correct_sentence, '').trim()) {
          tokens = autoSplitChineseTokens(ap.correct_sentence).map((txt, idx) => ({
            id: `T${idx + 1}`,
            text: normWordOrderTokenText(txt)
          })).filter(t => t.text !== '');
        }
        const distractors = (Array.isArray(ap.distractor_tokens) ? ap.distractor_tokens : []).map((t, idx) => ({
          id: safeStr(t.id, `D${idx + 1}`),
          text: normWordOrderTokenText(t.text)
        })).filter(t => t.text !== '');

        const correctSentence = safeStr(ap.correct_sentence, '').trim() || formatWordOrderTokensSentence(tokens);
        const nextAp = {
          correct_sentence: correctSentence,
          tokens,
          distractor_tokens: distractors
        };
        if (Array.isArray(ap.correct_token_ids) && ap.correct_token_ids.length > 0) {
          nextAp.correct_token_ids = ap.correct_token_ids.slice();
        }

        const rawAcceptedSentences = Array.isArray(ap.accepted_sentences)
          ? ap.accepted_sentences.map(s => safeStr(s, '').trim()).filter(Boolean)
          : [];

        if (rawAcceptedSentences.length > 0) {
          // Giữ nguyên các câu thay thế (kể cả câu lỗi) để validateReviewBeforeSave phát hiện
          nextAp.accepted_sentences = rawAcceptedSentences;
          const seenSeq = new Set();
          const primSeq = tokens.map(t => t.text).join('\u0001');
          if (primSeq) seenSeq.add(primSeq);

          const resolvedArrangements = [];
          rawAcceptedSentences.forEach(alt => {
            const resolved = resolveWordOrderArrangementTokens(alt, tokens, distractors);
            if (!resolved || resolved.length === 0) return;
            const seqKey = resolved.map(t => t.text).join('\u0001');
            if (seenSeq.has(seqKey)) return;
            seenSeq.add(seqKey);
            resolvedArrangements.push({
              sentence: formatWordOrderTokensSentence(resolved),
              token_ids: resolved.map(t => t.id),
              tokens: resolved.map(t => t.text)
            });
          });
          nextAp.accepted_arrangements = resolvedArrangements;
        } else if (Array.isArray(ap.accepted_arrangements) && ap.accepted_arrangements.length > 0) {
          nextAp.accepted_arrangements = ap.accepted_arrangements;
        }

        return {
          id: q.id || null,
          question_type: type,
          prompt_text: prompt || 'Sắp xếp các từ sau thành câu hoàn chỉnh:',
          reward_xp: xp,
          explanation,
          question_payload: {},
          answer_payload: nextAp
        };
      }

      if (type === 'translation') {
        const accepted = (Array.isArray(ap.accepted_answers) ? ap.accepted_answers : [])
          .map(v => safeStr(v, '').trim())
          .filter(Boolean);
        return {
          id: q.id || null,
          question_type: type,
          prompt_text: prompt,
          reward_xp: xp,
          explanation,
          question_payload: {
            direction: qp.direction || 'vi_to_zh'
          },
          answer_payload: { accepted_answers: accepted }
        };
      }

      if (type === 'short_essay') {
        const keywords = (Array.isArray(ap.keywords) ? ap.keywords : [])
          .map(v => safeStr(v, '').trim())
          .filter(Boolean);
        return {
          id: q.id || null,
          question_type: type,
          prompt_text: prompt,
          reward_xp: xp,
          explanation,
          question_payload: {
            hint: safeStr(qp.hint, '').trim()
          },
          answer_payload: {
            sample_answer: safeStr(ap.sample_answer, '').trim(),
            keywords
          }
        };
      }

      if (type === 'listening') {
        const lmode = qp.listening_mode === 'fill_blank' ? 'fill_blank' : 'mcq_single';
        const audioSource = qp.audio_source || (safeStr(qp.audio_path) ? 'upload' : (safeStr(qp.audio_url) ? 'url' : 'tts'));
        const ttsText = safeStr(qp.tts_text, '').trim();
        const transcript = safeStr(ap.transcript, '').trim() || ttsText;

        const basePayload = {
          listening_mode: lmode,
          audio_source: audioSource,
          audio_path: safeStr(qp.audio_path, '').trim(),
          audio_url: safeStr(qp.audio_url, '').trim(),
          tts_text: ttsText,
          tts_rate: Number(qp.tts_rate) || 0.9
        };

        if (lmode === 'mcq_single') {
          const opts = (Array.isArray(qp.options) ? qp.options : []).map((o, idx) => ({
            id: safeStr(o.id, String.fromCharCode(65 + idx)),
            text: safeStr(o.text, '').trim()
          })).filter(o => o.text !== '');
          const corrId = safeStr(ap.correct_option_id, opts[0] ? opts[0].id : '');
          const validCorr = opts.some(o => o.id === corrId) ? corrId : (opts[0] ? opts[0].id : '');
          return {
            id: q.id || null,
            question_type: 'listening',
            prompt_text: prompt || 'Nghe audio và chọn đáp án đúng:',
            reward_xp: xp,
            explanation,
            question_payload: { ...basePayload, options: opts },
            answer_payload: { correct_option_id: validCorr, transcript }
          };
        }

        const blankCount = Math.max(1, countBlankMarkers(prompt));
        const existingBlanks = Array.isArray(ap.blanks) ? ap.blanks : [];
        const blanks = [];
        for (let i = 0; i < blankCount; i++) {
          const b = existingBlanks[i] || {};
          const accepted = (Array.isArray(b.accepted) ? b.accepted : [])
            .map(v => safeStr(v, '').trim())
            .filter(Boolean);
          blanks.push({ index: i, accepted });
        }
        const rawBank = Array.isArray(qp.word_bank) ? qp.word_bank : [];
        const bankSet = new Set(rawBank.map(v => safeStr(v, '').trim()).filter(Boolean));
        if (qp.input_mode === 'word_bank' || qp.input_mode === 'both') {
          blanks.forEach(b => {
            if (b.accepted[0]) bankSet.add(b.accepted[0]);
          });
        }
        return {
          id: q.id || null,
          question_type: 'listening',
          prompt_text: prompt || 'Nghe audio và điền đáp án bạn nghe được:',
          reward_xp: xp,
          explanation,
          question_payload: {
            ...basePayload,
            blank_count: blankCount,
            input_mode: qp.input_mode || 'typing',
            word_bank: Array.from(bankSet),
            ignore_case: qp.ignore_case !== false,
            ignore_pinyin_tones: Boolean(qp.ignore_pinyin_tones),
            ignore_extra_spaces: qp.ignore_extra_spaces !== false
          },
          answer_payload: { blanks, transcript }
        };
      }

      return q;
    });
  }

  function buildPreviewQuestions(preparedQuestions) {
    return (Array.isArray(preparedQuestions) ? preparedQuestions : []).map((q, idx) => {
      const qp = { ...(q.question_payload || {}) };
      const ap = { ...(q.answer_payload || {}) };

      if (q.question_type === 'matching') {
        const pairs = Array.isArray(ap.pairs) ? ap.pairs : [];
        qp.left_items = ensureNonMatchingShuffle(pairs.map(p => ({ id: p.left_id, text: p.left_text })), x => x.id);
        qp.right_items = ensureNonMatchingShuffle(pairs.map(p => ({ id: p.right_id, text: p.right_text })), x => x.id);
      } else if (q.question_type === 'ordering') {
        const items = Array.isArray(ap.items) ? ap.items : [];
        qp.shuffled_items = ensureNonMatchingShuffle(items, x => x.id);
        qp.item_count = items.length;
      } else if (q.question_type === 'word_order') {
        const all = [...(ap.tokens || []), ...(ap.distractor_tokens || [])];
        qp.shuffled_tokens = ensureNonMatchingShuffle(all, x => x.id);
        qp.target_count = (ap.tokens || []).length;
        qp.distractor_count = (ap.distractor_tokens || []).length;
      } else if (
        (q.question_type === 'fill_blank' || (q.question_type === 'listening' && qp.listening_mode === 'fill_blank')) &&
        Array.isArray(qp.word_bank) && qp.word_bank.length > 0
      ) {
        qp.word_bank = shuffleArray(qp.word_bank);
      }

      return {
        id: q.id || `preview_q_${idx + 1}`,
        question_order: idx + 1,
        question_type: q.question_type,
        prompt_text: q.prompt_text,
        reward_xp: q.reward_xp,
        question_payload: qp,
        answer_payload: ap,
        explanation: q.explanation || ''
      };
    });
  }

  // ---------------------------------------------------------------------------
  // VALIDATION TRƯỚC KHI LƯU BÀI ÔN
  // ---------------------------------------------------------------------------
  function validateReviewBeforeSave({ title = '', passScorePercent = 60, isPublished = false, questions = [] }) {
    const cleanTitle = safeStr(title, '').trim();
    if (!cleanTitle) {
      return { valid: false, message: 'Vui lòng nhập tiêu đề Bài ôn cuối bài!' };
    }
    if (cleanTitle.length > LIMITS.TITLE) {
      return { valid: false, message: `Tiêu đề tối đa ${LIMITS.TITLE} ký tự!` };
    }
    const pass = parseInt(passScorePercent, 10);
    if (!Number.isFinite(pass) || pass < 0 || pass > 100) {
      return { valid: false, message: 'Ngưỡng đạt (%) phải nằm trong khoảng từ 0 đến 100!' };
    }
    if (isPublished && (!Array.isArray(questions) || questions.length === 0)) {
      return { valid: false, message: 'Để bật "Hiển thị bài ôn cho học viên", cần thêm ít nhất 1 câu hỏi!' };
    }
    if (questions.length > MAX_QUESTIONS) {
      return { valid: false, message: `Mỗi bài ôn tối đa ${MAX_QUESTIONS} câu hỏi!` };
    }

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const num = i + 1;
      const typeMeta = QUESTION_TYPES[q.question_type];
      if (!typeMeta) {
        return { valid: false, message: `Câu ${num}: Dạng câu hỏi không hợp lệ!`, questionIndex: i };
      }
      const prompt = safeStr(q.prompt_text, '').trim();
      if (!prompt || prompt.length > LIMITS.PROMPT) {
        return { valid: false, message: `Câu ${num}: Vui lòng nhập đề bài (1–${LIMITS.PROMPT} ký tự)!`, questionIndex: i };
      }
      const xp = Number(q.reward_xp);
      if (!Number.isFinite(xp) || xp < 0 || xp > LIMITS.MAX_XP_PER_Q) {
        return { valid: false, message: `Câu ${num}: Điểm XP phải từ 0 đến ${LIMITS.MAX_XP_PER_Q}!`, questionIndex: i };
      }

      const qp = q.question_payload || {};
      const ap = q.answer_payload || {};

      if (q.question_type === 'mcq_single') {
        const opts = Array.isArray(qp.options) ? qp.options : [];
        if (opts.length < LIMITS.MIN_OPTIONS || opts.length > LIMITS.MAX_OPTIONS) {
          return { valid: false, message: `Câu ${num} (${typeMeta.shortLabel}): Cần từ ${LIMITS.MIN_OPTIONS} đến ${LIMITS.MAX_OPTIONS} lựa chọn không rỗng!`, questionIndex: i };
        }
        if (!ap.correct_option_id || !opts.some(o => o.id === ap.correct_option_id)) {
          return { valid: false, message: `Câu ${num} (${typeMeta.shortLabel}): Chưa chọn đáp án đúng!`, questionIndex: i };
        }
      } else if (q.question_type === 'mcq_multi') {
        const opts = Array.isArray(qp.options) ? qp.options : [];
        if (opts.length < LIMITS.MIN_OPTIONS || opts.length > LIMITS.MAX_OPTIONS) {
          return { valid: false, message: `Câu ${num} (${typeMeta.shortLabel}): Cần từ ${LIMITS.MIN_OPTIONS} đến ${LIMITS.MAX_OPTIONS} lựa chọn không rỗng!`, questionIndex: i };
        }
        if (!Array.isArray(ap.correct_option_ids) || ap.correct_option_ids.length < 1) {
          return { valid: false, message: `Câu ${num} (${typeMeta.shortLabel}): Phải đánh dấu ít nhất 1 đáp án đúng!`, questionIndex: i };
        }
      } else if (q.question_type === 'true_false') {
        if (typeof ap.correct_boolean !== 'boolean') {
          return { valid: false, message: `Câu ${num} (Đúng / Sai): Chưa chọn đáp án Đúng hoặc Sai!`, questionIndex: i };
        }
      } else if (q.question_type === 'fill_blank') {
        const blankCount = countBlankMarkers(prompt);
        if (blankCount < 1 || blankCount > LIMITS.MAX_BLANKS) {
          return { valid: false, message: `Câu ${num} (Điền chỗ trống): Đề bài cần có từ 1 đến ${LIMITS.MAX_BLANKS} dấu "___"!`, questionIndex: i };
        }
        const blanks = Array.isArray(ap.blanks) ? ap.blanks : [];
        for (let b = 0; b < blankCount; b++) {
          if (!blanks[b] || !Array.isArray(blanks[b].accepted) || blanks[b].accepted.length < 1) {
            return { valid: false, message: `Câu ${num} (Điền chỗ trống): Chỗ trống #${b + 1} chưa có đáp án đúng!`, questionIndex: i };
          }
        }
      } else if (q.question_type === 'matching') {
        const pairs = Array.isArray(ap.pairs) ? ap.pairs : [];
        if (pairs.length < LIMITS.MIN_PAIRS || pairs.length > LIMITS.MAX_PAIRS) {
          return { valid: false, message: `Câu ${num} (Nối cặp): Cần từ ${LIMITS.MIN_PAIRS} đến ${LIMITS.MAX_PAIRS} cặp nối đầy đủ hai vế!`, questionIndex: i };
        }
        const badIdx = pairs.findIndex(p => !safeStr(p.left_text).trim() || !safeStr(p.right_text).trim());
        if (badIdx >= 0) {
          return { valid: false, message: `Câu ${num} (Nối cặp): Cặp #${badIdx + 1} còn thiếu nội dung cột trái hoặc phải!`, questionIndex: i };
        }
      } else if (q.question_type === 'ordering') {
        const items = Array.isArray(ap.items) ? ap.items : [];
        if (items.length < LIMITS.MIN_ITEMS || items.length > LIMITS.MAX_ITEMS) {
          return { valid: false, message: `Câu ${num} (Sắp xếp thứ tự): Cần từ ${LIMITS.MIN_ITEMS} đến ${LIMITS.MAX_ITEMS} mục theo đúng thứ tự!`, questionIndex: i };
        }
      } else if (q.question_type === 'word_order') {
        const tokens = (Array.isArray(ap.tokens) ? ap.tokens : []).filter(t => normWordOrderTokenText(t && t.text) !== '');
        if (tokens.length < 2) {
          return { valid: false, message: `Câu ${num} (Ghép câu): Cần ít nhất 2 mảnh từ trở lên (hãy bấm "Tách mảnh tự động")!`, questionIndex: i };
        }
        const distractors = (Array.isArray(ap.distractor_tokens) ? ap.distractor_tokens : []).filter(t => normWordOrderTokenText(t && t.text) !== '');
        if (tokens.length + distractors.length > LIMITS.MAX_TOKENS) {
          return { valid: false, message: `Câu ${num} (Ghép câu): Tổng số mảnh từ + gây nhiễu không vượt quá ${LIMITS.MAX_TOKENS}!`, questionIndex: i };
        }
        const rawAccepted = Array.isArray(ap.accepted_sentences)
          ? ap.accepted_sentences.map(s => safeStr(s, '').trim()).filter(Boolean)
          : [];
        if (rawAccepted.length > LIMITS.MAX_WORD_ORDER_ALTERNATIVES) {
          return { valid: false, message: `Câu ${num} (Ghép câu): Tối đa ${LIMITS.MAX_WORD_ORDER_ALTERNATIVES} cách sắp xếp đúng bổ sung!`, questionIndex: i };
        }
        for (let altIdx = 0; altIdx < rawAccepted.length; altIdx++) {
          const alt = rawAccepted[altIdx];
          if (alt.length > LIMITS.ANSWER_ITEM) {
            return { valid: false, message: `Câu ${num} (Ghép câu): Cách sắp xếp bổ sung #${altIdx + 1} vượt quá ${LIMITS.ANSWER_ITEM} ký tự!`, questionIndex: i };
          }
          if (!resolveWordOrderArrangementTokens(alt, tokens, distractors)) {
            return { valid: false, message: `Câu ${num} (Ghép câu): Cách sắp xếp bổ sung "${alt}" không thể ghép từ các mảnh từ hiện có!`, questionIndex: i };
          }
        }
        if (ap.accepted_arrangements !== undefined && ap.accepted_arrangements !== null) {
          const directErr = validateDirectAcceptedArrangements(ap.accepted_arrangements, tokens, distractors, num);
          if (directErr) {
            return { valid: false, message: directErr, questionIndex: i };
          }
        }
      } else if (q.question_type === 'translation') {
        if (!Array.isArray(ap.accepted_answers) || ap.accepted_answers.length < 1) {
          return { valid: false, message: `Câu ${num} (Dịch câu): Vui lòng nhập ít nhất 1 đáp án mẫu!`, questionIndex: i };
        }
      } else if (q.question_type === 'short_essay') {
        if (!safeStr(ap.sample_answer, '').trim()) {
          return { valid: false, message: `Câu ${num} (Tự luận ngắn): Vui lòng nhập đáp án mẫu để học viên đối chiếu!`, questionIndex: i };
        }
      } else if (q.question_type === 'listening') {
        const src = qp.audio_source || 'tts';
        if (src === 'tts' && !safeStr(qp.tts_text, '').trim()) {
          return { valid: false, message: `Câu ${num} (Nghe hiểu TTS): Chưa nhập văn bản tiếng Trung để hệ thống đọc!`, questionIndex: i };
        }
        if (src === 'upload' && !safeStr(qp.audio_path, '').trim()) {
          return { valid: false, message: `Câu ${num} (Nghe hiểu): Chưa tải file audio lên!`, questionIndex: i };
        }
        if (src === 'url' && !safeStr(qp.audio_url, '').trim()) {
          return { valid: false, message: `Câu ${num} (Nghe hiểu): Chưa nhập URL file âm thanh!`, questionIndex: i };
        }
        if (qp.listening_mode === 'fill_blank') {
          const blanks = Array.isArray(ap.blanks) ? ap.blanks : [];
          if (blanks.length < 1 || !Array.isArray(blanks[0].accepted) || blanks[0].accepted.length < 1) {
            return { valid: false, message: `Câu ${num} (Nghe và điền): Chưa nhập đáp án đúng!`, questionIndex: i };
          }
        } else {
          const opts = Array.isArray(qp.options) ? qp.options : [];
          if (opts.length < LIMITS.MIN_OPTIONS || opts.length > LIMITS.MAX_OPTIONS) {
            return { valid: false, message: `Câu ${num} (Nghe và chọn): Cần từ ${LIMITS.MIN_OPTIONS} đến ${LIMITS.MAX_OPTIONS} lựa chọn!`, questionIndex: i };
          }
          if (!ap.correct_option_id || !opts.some(o => o.id === ap.correct_option_id)) {
            return { valid: false, message: `Câu ${num} (Nghe và chọn): Chưa chọn đáp án đúng!`, questionIndex: i };
          }
        }
      }
    }

    return { valid: true, message: '' };
  }

  // ---------------------------------------------------------------------------
  // CHẤM THỬ TRÊN CLIENT CHO CHẾ ĐỘ XEM TRƯỚC (PREVIEW)
  // ---------------------------------------------------------------------------
  function gradeQuestionPreview(q, response = {}) {
    const type = q.question_type;
    const qp = q.question_payload || {};
    const ap = q.answer_payload || {};
    const xp = Number(q.reward_xp ?? 5) || 0;
    const resp = response || {};

    const effectiveType = type === 'listening'
      ? (qp.listening_mode === 'fill_blank' ? 'fill_blank' : 'mcq_single')
      : type;

    if (effectiveType === 'mcq_single') {
      const ok = Boolean(ap.correct_option_id && resp.selected_option_id === ap.correct_option_id);
      return { is_correct: ok, xp_earned: ok ? xp : 0, score_ratio: ok ? 1 : 0, answer_payload: ap, explanation: q.explanation || '' };
    }

    if (effectiveType === 'mcq_multi') {
      const exp = Array.from(new Set(ap.correct_option_ids || [])).sort();
      const sel = Array.from(new Set(resp.selected_option_ids || [])).sort();
      const ok = exp.length > 0 && exp.length === sel.length && exp.every((v, idx) => v === sel[idx]);
      return { is_correct: ok, xp_earned: ok ? xp : 0, score_ratio: ok ? 1 : 0, answer_payload: ap, explanation: q.explanation || '' };
    }

    if (effectiveType === 'true_false') {
      const ok = typeof resp.selected_boolean === 'boolean' && resp.selected_boolean === Boolean(ap.correct_boolean);
      return { is_correct: ok, xp_earned: ok ? xp : 0, score_ratio: ok ? 1 : 0, answer_payload: ap, explanation: q.explanation || '' };
    }

    if (effectiveType === 'fill_blank') {
      const blanks = Array.isArray(ap.blanks) ? ap.blanks : [];
      const values = Array.isArray(resp.values) ? resp.values : [];
      const opts = {
        ignoreCase: qp.ignore_case !== false,
        ignorePinyinTones: Boolean(qp.ignore_pinyin_tones),
        ignoreExtraSpaces: qp.ignore_extra_spaces !== false
      };
      const blankResults = blanks.map((b, idx) => {
        const uNorm = normFillBlank(values[idx] || '', opts);
        if (!uNorm) return false;
        const uNormV = opts.ignorePinyinTones ? uNorm.replace(/v/g, 'u') : uNorm;
        return (b.accepted || []).some(acc => {
          const aNorm = normFillBlank(acc, opts);
          if (!aNorm) return false;
          return uNorm === aNorm || (opts.ignorePinyinTones && uNormV === aNorm.replace(/v/g, 'u'));
        });
      });
      const ok = blankResults.length > 0 && blankResults.every(Boolean);
      return { is_correct: ok, xp_earned: ok ? xp : 0, score_ratio: ok ? 1 : 0, detail: { blank_results: blankResults }, answer_payload: ap, explanation: q.explanation || '' };
    }

    if (effectiveType === 'translation') {
      const dir = qp.direction || 'vi_to_zh';
      const uNorm = normTranslation(resp.text || '', dir);
      const ok = Boolean(uNorm) && (ap.accepted_answers || []).some(a => normTranslation(a, dir) === uNorm);
      return { is_correct: ok, xp_earned: ok ? xp : 0, score_ratio: ok ? 1 : 0, answer_payload: ap, explanation: q.explanation || '' };
    }

    if (effectiveType === 'ordering') {
      const map = new Map((qp.shuffled_items || []).map(it => [it.id, safeStr(it.text).trim()]));
      const uSeq = (resp.ordered_item_ids || []).map(id => map.get(id)).filter(x => x !== undefined);
      const cSeq = (ap.correct_item_ids || []).map(id => map.get(id) || '');
      const ok = cSeq.length > 0 && uSeq.length === cSeq.length && uSeq.every((t, idx) => t === cSeq[idx]);
      return { is_correct: ok, xp_earned: ok ? xp : 0, score_ratio: ok ? 1 : 0, answer_payload: ap, explanation: q.explanation || '' };
    }

    if (effectiveType === 'word_order') {
      const tokens = Array.isArray(ap.tokens) ? ap.tokens : [];
      const distractors = Array.isArray(ap.distractor_tokens) ? ap.distractor_tokens : [];
      const shuffledPool = (Array.isArray(qp.shuffled_tokens) && qp.shuffled_tokens.length > 0)
        ? qp.shuffled_tokens
        : [...tokens, ...distractors];

      const gotIds = Array.isArray(resp.ordered_token_ids) ? resp.ordered_token_ids : [];
      if (gotIds.length === 0) {
        return { is_correct: false, xp_earned: 0, score_ratio: 0, answer_payload: ap, explanation: q.explanation || '' };
      }

      const poolMap = new Map();
      const maxCounts = new Map();
      shuffledPool.forEach(it => {
        if (!it || !it.id) return;
        const id = String(it.id);
        poolMap.set(id, normWordOrderTokenText(it.text));
        maxCounts.set(id, (maxCounts.get(id) || 0) + 1);
      });

      const usedCounts = new Map();
      const userTexts = [];
      for (let i = 0; i < gotIds.length; i++) {
        const tid = String(gotIds[i] || '');
        if (!poolMap.has(tid)) {
          return { is_correct: false, xp_earned: 0, score_ratio: 0, answer_payload: ap, explanation: q.explanation || '' };
        }
        const nextCnt = (usedCounts.get(tid) || 0) + 1;
        if (nextCnt > (maxCounts.get(tid) || 0)) {
          return { is_correct: false, xp_earned: 0, score_ratio: 0, answer_payload: ap, explanation: q.explanation || '' };
        }
        usedCounts.set(tid, nextCnt);
        userTexts.push(poolMap.get(tid));
      }

      const resolvePrimary = tokens.length > 0 ? tokens : shuffledPool;
      const resolveDistractors = tokens.length > 0 ? distractors : [];
      const candidateArrays = [];
      const compactFallbacks = [];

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

      return { is_correct: ok, xp_earned: ok ? xp : 0, score_ratio: ok ? 1 : 0, answer_payload: ap, explanation: q.explanation || '' };
    }

    if (effectiveType === 'matching') {
      const pairs = Array.isArray(ap.pairs) ? ap.pairs : [];
      const submitted = Array.isArray(resp.matched_pairs) ? resp.matched_pairs : [];
      const leftMap = new Map((qp.left_items || []).map(x => [x.id, x.text]));
      const rightMap = new Map((qp.right_items || []).map(x => [x.id, x.text]));
      let correctPairs = 0;
      const seenL = new Set();
      const seenR = new Set();
      submitted.forEach(sp => {
        if (!sp || !sp.left_id || !sp.right_id || seenL.has(sp.left_id) || seenR.has(sp.right_id)) return;
        seenL.add(sp.left_id);
        seenR.add(sp.right_id);
        const lt = safeStr(leftMap.get(sp.left_id)).trim();
        const rt = safeStr(rightMap.get(sp.right_id)).trim();
        const hit = pairs.some(p =>
          (p.left_id === sp.left_id && p.right_id === sp.right_id) ||
          (lt && rt && safeStr(p.left_text).trim() === lt && safeStr(p.right_text).trim() === rt)
        );
        if (hit) correctPairs++;
      });
      const ratio = pairs.length > 0 ? correctPairs / pairs.length : 0;
      const ok = pairs.length > 0 && correctPairs === pairs.length;
      const earned = ok ? xp : Math.floor(xp * ratio);
      return {
        is_correct: ok,
        xp_earned: earned,
        score_ratio: ratio,
        detail: { correct_pairs: correctPairs, total_pairs: pairs.length },
        answer_payload: ap,
        explanation: q.explanation || ''
      };
    }

    if (effectiveType === 'short_essay') {
      const text = safeStr(resp.text, '').trim();
      const keywords = Array.isArray(ap.keywords) ? ap.keywords : [];
      if (text.length < 2) {
        return {
          is_correct: false,
          xp_earned: 0,
          score_ratio: 0,
          detail: { has_answer: false, matched_keywords: [], matched_count: 0, total_keywords: keywords.length },
          answer_payload: ap,
          explanation: q.explanation || ''
        };
      }
      const norm = normKeyword(text);
      const compact = norm.replace(/\s+/g, '');
      const matched = keywords.filter(kw => {
        const kn = normKeyword(kw);
        return kn && (norm.includes(kn) || compact.includes(kn.replace(/\s+/g, '')));
      });
      let ok = false;
      if (typeof resp.self_confirmed === 'boolean') {
        ok = resp.self_confirmed;
      } else if (keywords.length > 0) {
        ok = matched.length >= Math.max(1, Math.ceil(keywords.length / 2));
      } else {
        ok = true;
      }
      return {
        is_correct: ok,
        xp_earned: ok ? xp : 0,
        score_ratio: ok ? 1 : 0,
        detail: {
          has_answer: true,
          matched_keywords: matched,
          matched_count: matched.length,
          total_keywords: keywords.length
        },
        answer_payload: ap,
        explanation: q.explanation || ''
      };
    }

    return { is_correct: false, xp_earned: 0, score_ratio: 0, answer_payload: ap, explanation: q.explanation || '' };
  }

  // ---------------------------------------------------------------------------
  // TẠO NHANH CÂU HỎI TỪ TỪ VỰNG CỦA BÀI HỌC
  // ---------------------------------------------------------------------------
  function generateDraftQuestionsFromVocabs(vocabs, { includeTypes = ['mcq_single', 'matching', 'listening'] } = {}) {
    const valid = (Array.isArray(vocabs) ? vocabs : []).filter(v => safeStr(v.hanzi).trim() && safeStr(v.meaning_vi).trim());
    if (valid.length === 0) return [];
    const results = [];

    if (includeTypes.includes('mcq_single') && valid.length >= 2) {
      valid.slice(0, Math.min(5, valid.length)).forEach(v => {
        const distractors = shuffleArray(valid.filter(x => x.id !== v.id)).slice(0, 3);
        const allOpts = shuffleArray([v, ...distractors]).map((item, idx) => ({
          id: String.fromCharCode(65 + idx),
          text: `${item.meaning_vi} (${item.pinyin})`
        }));
        const correctOpt = allOpts.find(o => o.text.startsWith(`${v.meaning_vi} (`)) || allOpts[0];
        results.push({
          id: null,
          question_type: 'mcq_single',
          prompt_text: `Từ "${v.hanzi}" (${v.pinyin}) có nghĩa là gì?`,
          reward_xp: 5,
          explanation: v.example_hanzi ? `Ví dụ: ${v.example_hanzi} — ${safeStr(v.example_vi)}` : `${v.hanzi} (${v.pinyin}): ${v.meaning_vi}`,
          question_payload: { options: allOpts },
          answer_payload: { correct_option_id: correctOpt.id }
        });
      });
    }

    if (includeTypes.includes('listening') && valid.length >= 2) {
      valid.slice(0, Math.min(3, valid.length)).forEach(v => {
        const distractors = shuffleArray(valid.filter(x => x.id !== v.id)).slice(0, 3);
        const allOpts = shuffleArray([v, ...distractors]).map((item, idx) => ({
          id: String.fromCharCode(65 + idx),
          text: `${item.hanzi} — ${item.meaning_vi}`
        }));
        const correctOpt = allOpts.find(o => o.text.startsWith(`${v.hanzi} —`)) || allOpts[0];
        results.push({
          id: null,
          question_type: 'listening',
          prompt_text: 'Nghe phát âm và chọn từ đúng:',
          reward_xp: 5,
          explanation: `${v.hanzi} (${v.pinyin}): ${v.meaning_vi}`,
          question_payload: {
            listening_mode: 'mcq_single',
            audio_source: 'tts',
            tts_text: v.hanzi,
            tts_rate: 0.85,
            options: allOpts
          },
          answer_payload: { correct_option_id: correctOpt.id, transcript: v.hanzi }
        });
      });
    }

    if (includeTypes.includes('matching') && valid.length >= 2) {
      const sample = valid.slice(0, Math.min(6, valid.length));
      results.push({
        id: null,
        question_type: 'matching',
        prompt_text: 'Nối các từ vựng bài học với nghĩa tiếng Việt tương ứng:',
        reward_xp: 10,
        explanation: sample.map(s => `${s.hanzi} (${s.pinyin}): ${s.meaning_vi}`).join(' · '),
        question_payload: {},
        answer_payload: {
          pairs: sample.map((s, idx) => ({
            left_id: `L${idx + 1}`,
            right_id: `R${idx + 1}`,
            left_text: `${s.hanzi} (${s.pinyin})`,
            right_text: s.meaning_vi
          }))
        }
      });
    }

    return results;
  }

  // ---------------------------------------------------------------------------
  // TRÌNH PHÁT ÂM THANH & TƯƠNG TÁC HỌC VIÊN (CHUNG CHO TAB 5 & XEM TRƯỚC GIÁO VIÊN)
  // ---------------------------------------------------------------------------
  const MATCH_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#ec4899', '#06b6d4', '#8b5cf6', '#ef4444', '#84cc16', '#f97316', '#14b8a6', '#a855f7', '#3b82f6'];

  function createDefaultResponse(q) {
    const t = q.question_type;
    const qp = q.question_payload || {};
    const eff = (t === 'listening' && qp.listening_mode === 'fill_blank') ? 'fill_blank'
      : (t === 'listening' ? 'mcq_single' : t);

    if (eff === 'mcq_single') return { selected_option_id: '' };
    if (eff === 'mcq_multi') return { selected_option_ids: [] };
    if (eff === 'true_false') return { selected_boolean: null };
    if (eff === 'fill_blank') {
      const cnt = Math.max(1, Number(qp.blank_count) || countBlankMarkers(q.prompt_text) || 1);
      return { values: Array(cnt).fill('') };
    }
    if (eff === 'matching') return { matched_pairs: [] };
    if (eff === 'ordering') return { ordered_item_ids: (qp.shuffled_items || []).map(it => it.id) };
    if (eff === 'word_order') return { ordered_token_ids: [] };
    if (eff === 'translation') return { text: '' };
    if (eff === 'short_essay') return { text: '', self_confirmed: null };
    return {};
  }

  function hasStudentAnswered(q, resp) {
    if (!resp) return false;
    const t = q.question_type;
    const qp = q.question_payload || {};
    const eff = (t === 'listening' && qp.listening_mode === 'fill_blank') ? 'fill_blank'
      : (t === 'listening' ? 'mcq_single' : t);

    if (eff === 'mcq_single') return Boolean(resp.selected_option_id);
    if (eff === 'mcq_multi') return Array.isArray(resp.selected_option_ids) && resp.selected_option_ids.length > 0;
    if (eff === 'true_false') return typeof resp.selected_boolean === 'boolean';
    if (eff === 'fill_blank') return Array.isArray(resp.values) && resp.values.some(v => safeStr(v).trim() !== '');
    if (eff === 'matching') return Array.isArray(resp.matched_pairs) && resp.matched_pairs.length > 0;
    if (eff === 'ordering') return Array.isArray(resp.ordered_item_ids) && resp.ordered_item_ids.length > 0;
    if (eff === 'word_order') return Array.isArray(resp.ordered_token_ids) && resp.ordered_token_ids.length > 0;
    if (eff === 'translation' || eff === 'short_essay') return safeStr(resp.text).trim().length > 0;
    return false;
  }

  function formatCorrectSummary(q, answerPayload) {
    const t = q.question_type;
    const qp = q.question_payload || {};
    const ap = answerPayload || {};

    if (t === 'mcq_single' || (t === 'listening' && qp.listening_mode !== 'fill_blank')) {
      const opt = (qp.options || []).find(o => o.id === ap.correct_option_id);
      const ans = opt ? `${opt.id}. ${opt.text}` : safeStr(ap.correct_option_id);
      const trans = (t === 'listening' && ap.transcript) ? ` (Lời đọc: ${ap.transcript})` : '';
      return ans + trans;
    }
    if (t === 'mcq_multi') {
      const corrSet = new Set(ap.correct_option_ids || []);
      return (qp.options || []).filter(o => corrSet.has(o.id)).map(o => `${o.id}. ${o.text}`).join(' | ');
    }
    if (t === 'true_false') {
      return ap.correct_boolean ? '✅ Đúng' : '❌ Sai';
    }
    if (t === 'fill_blank' || (t === 'listening' && qp.listening_mode === 'fill_blank')) {
      const blanks = Array.isArray(ap.blanks) ? ap.blanks : [];
      const ans = blanks.map((b, i) => `${blanks.length > 1 ? `#${i + 1}: ` : ''}${(b.accepted || []).join(' / ')}`).join(' · ');
      const trans = (t === 'listening' && ap.transcript) ? ` (Lời đọc: ${ap.transcript})` : '';
      return ans + trans;
    }
    if (t === 'matching') {
      return (ap.pairs || []).map(p => `${p.left_text} ⇄ ${p.right_text}`).join(' | ');
    }
    if (t === 'ordering') {
      return (ap.items || []).map((it, idx) => `${idx + 1}) ${it.text}`).join(' → ');
    }
    if (t === 'word_order') {
      return formatWordOrderAnswersText(q, answerPayload);
    }
    if (t === 'translation') {
      const acc = (ap.accepted_answers || []).filter(Boolean);
      if (acc.length <= 1) return acc[0] || '';
      return acc.some(s => String(s).includes('\n')) ? acc.join('\n— hoặc —\n') : acc.join(' / ');
    }
    if (t === 'short_essay') {
      return safeStr(ap.sample_answer);
    }
    return '';
  }

  function mountLessonReviewPlayer(rootEl, {
    mode = 'student', // 'student' | 'preview'
    lessonId = null,
    lessonMeta = null,
    review = {},
    questions = [],
    progress = null,
    onCheckQuestion = null,
    onSubmitReview = null,
    onReviewSubmitted = null,
    onResultPopupShown = null,
    onBackToLesson = null,
    resolveAudioUrl = null,
    onXpAwarded = null
  }) {
    if (!rootEl) return null;

    function generateSubmissionUuid() {
      try {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
          return crypto.randomUUID();
        }
      } catch (_) {}
      const tpl = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx';
      return tpl.replace(/[xy]/g, c => {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : ((r & 0x3) | 0x8);
        return v.toString(16);
      });
    }

    function formatVnTimeSafe(isoStr) {
      if (!isoStr) return '';
      if (global.DateTimeVN && typeof global.DateTimeVN.formatDateTime === 'function') {
        return global.DateTimeVN.formatDateTime(isoStr, { fallback: '' });
      }
      const d = new Date(isoStr);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleString('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        hourCycle: 'h23',
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      });
    }

    let currentQuestions = (Array.isArray(questions) ? questions : []).map(q => ({ ...q }));
    let viewMode = 'single'; // 'single' | 'list'
    let activeIdx = 0;
    let answersMap = {};
    let checkedMap = {};
    let activeBlankFocus = {};
    let activeMatchLeft = {};
    let summaryResult = null;
    let summaryFilterMode = 'all'; // 'all' | 'wrong'
    let currentProgress = progress || null;
    let isSubmitting = false;
    let pendingSubmissionId = generateSubmissionUuid();
    let activeDialogCleanup = null;
    const audioUrlCache = new Map();

    function resetAttemptState(reshuffleClient = false) {
      if (reshuffleClient) {
        currentQuestions = currentQuestions.map(q => {
          const copy = { ...q, question_payload: { ...(q.question_payload || {}) } };
          if (copy.question_type === 'ordering' && Array.isArray(copy.question_payload.shuffled_items)) {
            copy.question_payload.shuffled_items = ensureNonMatchingShuffle(copy.question_payload.shuffled_items, x => x.id);
          } else if (copy.question_type === 'word_order' && Array.isArray(copy.question_payload.shuffled_tokens)) {
            copy.question_payload.shuffled_tokens = ensureNonMatchingShuffle(copy.question_payload.shuffled_tokens, x => x.id);
          } else if (copy.question_type === 'matching') {
            if (Array.isArray(copy.question_payload.left_items)) {
              copy.question_payload.left_items = ensureNonMatchingShuffle(copy.question_payload.left_items, x => x.id);
            }
            if (Array.isArray(copy.question_payload.right_items)) {
              copy.question_payload.right_items = ensureNonMatchingShuffle(copy.question_payload.right_items, x => x.id);
            }
          }
          return copy;
        });
      }

      answersMap = {};
      checkedMap = {};
      activeBlankFocus = {};
      activeMatchLeft = {};
      summaryResult = null;
      summaryFilterMode = 'all';
      activeIdx = 0;
      pendingSubmissionId = generateSubmissionUuid();
      currentQuestions.forEach(q => {
        answersMap[q.id] = createDefaultResponse(q);
      });
    }

    function closeActiveDialog() {
      if (typeof activeDialogCleanup === 'function') {
        activeDialogCleanup();
        activeDialogCleanup = null;
      }
      ['modal-lr-result-popup', 'modal-lr-error-popup'].forEach(id => {
        const elDlg = document.getElementById(id);
        if (elDlg) elDlg.remove();
      });
    }

    function bindDialogAccessibility(overlayEl, onClose) {
      const prevFocused = document.activeElement;
      const getFocusable = () => Array.from(
        overlayEl.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
      ).filter(node => node.offsetParent !== null || node.getClientRects().length > 0);

      const onKeyDown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
          return;
        }
        if (e.key === 'Tab') {
          const list = getFocusable();
          if (list.length === 0) return;
          const first = list[0];
          const last = list[list.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      };

      document.addEventListener('keydown', onKeyDown);
      setTimeout(() => {
        const list = getFocusable();
        if (list.length > 0) {
          try { list[0].focus(); } catch (_) {}
        }
      }, 20);

      activeDialogCleanup = () => {
        document.removeEventListener('keydown', onKeyDown);
        if (prevFocused && typeof prevFocused.focus === 'function') {
          try { prevFocused.focus(); } catch (_) {}
        }
      };
    }

    function openResultPopup(res) {
      if (!res || typeof res !== 'object') return;
      closeActiveDialog();

      const passed = Boolean(res.is_passed);
      const scorePct = Number(res.score_percent ?? 0);
      const correctCnt = Number(res.correct_count ?? 0);
      const totalQ = Number(res.total_questions ?? currentQuestions.length ?? 0);
      const passPct = Number(res.pass_score_percent ?? review.pass_score_percent ?? 60);
      const bestPct = Number(res.best_score_percent ?? scorePct);
      const attemptsCnt = Number(res.attempts_count ?? (currentProgress ? currentProgress.attempts_count : 1) ?? 1);
      const xpAwarded = Number(res.xp_awarded ?? 0);
      const items = Array.isArray(res.items) ? res.items : [];
      const wrongCount = items.filter(it => !it.is_correct).length;
      const isPreview = mode === 'preview';

      const lOrder = Number(res.lesson_order ?? (lessonMeta && lessonMeta.order_index) ?? 0);
      const lTitleZh = safeStr(res.lesson_title_zh || (lessonMeta && lessonMeta.title_zh) || '', '');
      const lessonLabel = lOrder > 0
        ? `Bài ${lOrder}${lTitleZh ? `: ${lTitleZh}` : ''}`
        : safeStr(res.review_title || review.title || 'Bài ôn cuối bài');

      const overlay = document.createElement('div');
      overlay.id = 'modal-lr-result-popup';
      overlay.className = 'modal-overlay active lr-res-overlay';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-labelledby', 'lr-res-popup-title');

      const card = document.createElement('div');
      card.className = 'modal-card lr-res-card';

      // Header
      const header = document.createElement('div');
      header.className = 'lr-res-header';
      const headLeft = document.createElement('div');
      const eyebrow = document.createElement('div');
      eyebrow.className = 'lr-res-eyebrow';
      eyebrow.textContent = isPreview ? '👁️ Xem trước kết quả bài ôn' : '🎯 Kết quả bài ôn cuối bài';
      const titleEl = document.createElement('h3');
      titleEl.id = 'lr-res-popup-title';
      titleEl.className = 'lr-res-title';
      titleEl.textContent = lessonLabel;
      headLeft.appendChild(eyebrow);
      headLeft.appendChild(titleEl);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'lr-res-close-btn';
      closeBtn.setAttribute('aria-label', 'Đóng hộp thoại kết quả');
      closeBtn.textContent = '×';
      header.appendChild(headLeft);
      header.appendChild(closeBtn);
      card.appendChild(header);

      // Body
      const body = document.createElement('div');
      body.className = 'lr-res-body';

      const hero = document.createElement('div');
      hero.className = `lr-res-hero ${passed ? 'is-pass' : 'is-fail'}`;

      const scoreNum = document.createElement('div');
      scoreNum.className = 'lr-res-score-big';
      scoreNum.textContent = `${scorePct}%`;
      hero.appendChild(scoreNum);

      const ratioEl = document.createElement('div');
      ratioEl.className = 'lr-res-ratio';
      ratioEl.textContent = `${correctCnt}/${totalQ} câu đúng`;
      hero.appendChild(ratioEl);

      const statusRow = document.createElement('div');
      statusRow.className = 'lr-res-status-row';
      const badge = document.createElement('span');
      badge.className = `lr-res-badge ${passed ? 'is-pass' : 'is-fail'}`;
      badge.textContent = passed ? `✓ Đạt (ngưỡng ≥ ${passPct}%)` : `✗ Chưa đạt (cần ≥ ${passPct}%)`;
      statusRow.appendChild(badge);
      hero.appendChild(statusRow);

      if (!passed) {
        const encourage = document.createElement('p');
        encourage.className = 'lr-res-encourage';
        encourage.textContent = 'Đừng nản nhé! Hãy xem lại các câu chưa đúng rồi làm lại để nâng điểm cao hơn.';
        hero.appendChild(encourage);
      }

      if (!isPreview && xpAwarded > 0) {
        const xpPill = document.createElement('div');
        xpPill.className = 'lr-res-xp-pill';
        xpPill.textContent = `⚡ Vừa nhận +${xpAwarded} XP`;
        hero.appendChild(xpPill);
      }
      body.appendChild(hero);

      // Stats grid (điểm cao nhất, số lần làm)
      const statsGrid = document.createElement('div');
      statsGrid.className = 'lr-res-stats-grid';
      const statBest = document.createElement('div');
      statBest.className = 'lr-res-stat-item';
      const sbK = document.createElement('span');
      sbK.className = 'lr-res-stat-k';
      sbK.textContent = 'Điểm cao nhất';
      const sbV = document.createElement('strong');
      sbV.className = 'lr-res-stat-v';
      sbV.textContent = `${bestPct}%`;
      statBest.appendChild(sbK);
      statBest.appendChild(sbV);

      const statAtt = document.createElement('div');
      statAtt.className = 'lr-res-stat-item';
      const saK = document.createElement('span');
      saK.className = 'lr-res-stat-k';
      saK.textContent = 'Số lần đã làm';
      const saV = document.createElement('strong');
      saV.className = 'lr-res-stat-v';
      saV.textContent = `${attemptsCnt} lần`;
      statAtt.appendChild(saK);
      statAtt.appendChild(saV);

      statsGrid.appendChild(statBest);
      statsGrid.appendChild(statAtt);
      body.appendChild(statsGrid);
      card.appendChild(body);

      // Footer actions
      const footer = document.createElement('div');
      footer.className = 'lr-res-footer';

      if (wrongCount > 0) {
        const btnWrong = document.createElement('button');
        btnWrong.type = 'button';
        btnWrong.className = 'btn btn-outline lr-res-action-btn';
        btnWrong.textContent = `🔍 Xem câu sai (${wrongCount})`;
        btnWrong.addEventListener('click', () => {
          closeActiveDialog();
          summaryFilterMode = 'wrong';
          render();
          const sec = rootEl.querySelector('#lr-summary-breakdown-section');
          if (sec && typeof sec.scrollIntoView === 'function') {
            sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        });
        footer.appendChild(btnWrong);
      }

      const btnRetry = document.createElement('button');
      btnRetry.type = 'button';
      btnRetry.className = 'btn btn-outline lr-res-action-btn';
      btnRetry.textContent = '🔄 Làm lại';
      btnRetry.addEventListener('click', () => {
        closeActiveDialog();
        resetAttemptState(true);
        render();
      });
      footer.appendChild(btnRetry);

      const btnNext = document.createElement('button');
      btnNext.type = 'button';
      btnNext.className = 'btn btn-primary lr-res-action-btn';
      btnNext.textContent = passed ? '🚀 Học tiếp' : '📖 Về bài học';
      btnNext.addEventListener('click', () => {
        closeActiveDialog();
        if (typeof onBackToLesson === 'function') {
          onBackToLesson({ passed, res });
        }
      });
      footer.appendChild(btnNext);

      card.appendChild(footer);
      overlay.appendChild(card);
      document.body.appendChild(overlay);

      const handleClose = () => closeActiveDialog();
      closeBtn.addEventListener('click', handleClose);
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) handleClose();
      });
      bindDialogAccessibility(overlay, handleClose);

      // Đánh dấu popup thông báo 'review_result' đã hiện ngay lập tức -> tránh hiện 2 popup
      if (!isPreview && res.notification_id && typeof onResultPopupShown === 'function') {
        try {
          void onResultPopupShown(res.notification_id);
        } catch (_) {}
      }
    }

    function openSubmitErrorDialog(err) {
      closeActiveDialog();
      const isTimeout = err && err.code === 'TIMEOUT';
      const isOffline = (typeof navigator !== 'undefined' && navigator.onLine === false);
      const reason = isOffline
        ? 'Thiết bị đang mất kết nối mạng. Câu trả lời của bạn vẫn được giữ nguyên — hãy bật mạng rồi bấm Thử lại.'
        : (isTimeout
          ? 'Máy chủ phản hồi chậm quá 10 giây. Câu trả lời của bạn vẫn được giữ nguyên — hãy bấm Thử lại.'
          : formatRpcError(err, 'Không thể gửi kết quả bài ôn lúc này. Câu trả lời của bạn vẫn được giữ nguyên — hãy bấm Thử lại.'));

      const overlay = document.createElement('div');
      overlay.id = 'modal-lr-error-popup';
      overlay.className = 'modal-overlay active lr-res-overlay';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-labelledby', 'lr-err-popup-title');

      const card = document.createElement('div');
      card.className = 'modal-card lr-res-card';

      const header = document.createElement('div');
      header.className = 'lr-res-header';
      const titleEl = document.createElement('h3');
      titleEl.id = 'lr-err-popup-title';
      titleEl.className = 'lr-res-title';
      titleEl.textContent = '⚠️ Chưa gửi được kết quả';
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'lr-res-close-btn';
      closeBtn.setAttribute('aria-label', 'Đóng');
      closeBtn.textContent = '×';
      header.appendChild(titleEl);
      header.appendChild(closeBtn);
      card.appendChild(header);

      const body = document.createElement('div');
      body.className = 'lr-res-body';
      const msgP = document.createElement('p');
      msgP.className = 'lr-res-error-msg';
      msgP.textContent = reason;
      const keepNote = document.createElement('p');
      keepNote.className = 'lr-res-error-note';
      keepNote.textContent = 'Toàn bộ câu trả lời bạn đã chọn đều đang được giữ nguyên trong bộ nhớ.';
      body.appendChild(msgP);
      body.appendChild(keepNote);
      card.appendChild(body);

      const footer = document.createElement('div');
      footer.className = 'lr-res-footer';
      const btnClose = document.createElement('button');
      btnClose.type = 'button';
      btnClose.className = 'btn btn-outline lr-res-action-btn';
      btnClose.textContent = 'Đóng';
      const btnRetry = document.createElement('button');
      btnRetry.type = 'button';
      btnRetry.className = 'btn btn-primary lr-res-action-btn';
      btnRetry.textContent = '🔄 Thử lại gửi kết quả';
      footer.appendChild(btnClose);
      footer.appendChild(btnRetry);
      card.appendChild(footer);

      overlay.appendChild(card);
      document.body.appendChild(overlay);

      const handleClose = () => closeActiveDialog();
      closeBtn.addEventListener('click', handleClose);
      btnClose.addEventListener('click', handleClose);
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) handleClose();
      });
      btnRetry.addEventListener('click', () => {
        closeActiveDialog();
        void handleSubmitAll();
      });
      bindDialogAccessibility(overlay, handleClose);
    }

    resetAttemptState(false);

    function renderListeningBlock(q) {
      const qp = q.question_payload || {};
      const src = qp.audio_source || 'tts';
      const ttsText = safeStr(qp.tts_text, '').trim();
      const ttsRate = Number(qp.tts_rate) || 0.9;
      const audioSrcRaw = src === 'upload' ? safeStr(qp.audio_path) : safeStr(qp.audio_url);

      if (src === 'tts' || (!audioSrcRaw && ttsText)) {
        return `
          <div class="lr-audio-box">
            <div class="lr-audio-title">🔊 Bấm để nghe phát âm tiếng Trung</div>
            <div class="lr-audio-actions">
              <button type="button" class="btn btn-primary btn-sm lr-btn-tts" data-qid="${escapeHtml(q.id)}" data-rate="${ttsRate}">
                🔊 Nghe bình thường (${ttsRate}x)
              </button>
              <button type="button" class="btn btn-outline btn-sm lr-btn-tts" data-qid="${escapeHtml(q.id)}" data-rate="0.7">
                🐢 Nghe chậm (0.7x)
              </button>
            </div>
          </div>
        `;
      }

      const cachedUrl = audioUrlCache.get(audioSrcRaw) || (audioSrcRaw.startsWith('http') ? audioSrcRaw : '');
      return `
        <div class="lr-audio-box">
          <div class="lr-audio-title">🎧 Nghe file âm thanh câu hỏi</div>
          <audio class="lr-audio-player" data-qid="${escapeHtml(q.id)}" data-path="${escapeHtml(audioSrcRaw)}" controls preload="metadata" ${cachedUrl ? `src="${escapeHtml(cachedUrl)}"` : ''} style="width: 100%; max-width: 460px;"></audio>
          <div class="lr-audio-status" data-audio-status="${escapeHtml(q.id)}" style="font-size: 12px; color: var(--text-muted); margin-top: 6px;">
            ${cachedUrl ? '' : '⏳ Đang chuẩn bị đường dẫn phát âm thanh...'}
          </div>
        </div>
      `;
    }

    function renderQuestionBody(q) {
      const qp = q.question_payload || {};
      const resp = answersMap[q.id] || createDefaultResponse(q);
      const chk = checkedMap[q.id] || null;
      const type = q.question_type;
      const eff = (type === 'listening' && qp.listening_mode === 'fill_blank') ? 'fill_blank'
        : (type === 'listening' ? 'mcq_single' : type);

      const listeningHtml = type === 'listening' ? renderListeningBlock(q) : '';

      if (eff === 'mcq_single') {
        const opts = Array.isArray(qp.options) ? qp.options : [];
        const corrId = chk && chk.answer_payload ? chk.answer_payload.correct_option_id : null;
        return `
          ${listeningHtml}
          <div class="lr-prompt-text">${escapeHtml(q.prompt_text)}</div>
          <div class="lr-options-list">
            ${opts.map(opt => {
              const selected = resp.selected_option_id === opt.id;
              let cls = 'lr-option-card';
              if (selected) cls += ' is-selected';
              if (chk) {
                if (corrId === opt.id) cls += ' is-correct';
                else if (selected && corrId !== opt.id) cls += ' is-wrong';
              }
              return `
                <button type="button" class="${cls} lr-opt-single" data-qid="${escapeHtml(q.id)}" data-oid="${escapeHtml(opt.id)}">
                  <span class="lr-opt-badge">${escapeHtml(opt.id)}</span>
                  <span class="lr-opt-text">${escapeHtml(opt.text)}</span>
                </button>
              `;
            }).join('')}
          </div>
        `;
      }

      if (eff === 'mcq_multi') {
        const opts = Array.isArray(qp.options) ? qp.options : [];
        const selectedSet = new Set(Array.isArray(resp.selected_option_ids) ? resp.selected_option_ids : []);
        const corrSet = chk && chk.answer_payload ? new Set(chk.answer_payload.correct_option_ids || []) : null;
        return `
          <div class="lr-prompt-text">${escapeHtml(q.prompt_text)}</div>
          <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 10px;">☑️ Chọn tất cả các đáp án đúng</div>
          <div class="lr-options-list">
            ${opts.map(opt => {
              const selected = selectedSet.has(opt.id);
              let cls = 'lr-option-card';
              if (selected) cls += ' is-selected';
              if (corrSet) {
                if (corrSet.has(opt.id)) cls += ' is-correct';
                else if (selected && !corrSet.has(opt.id)) cls += ' is-wrong';
              }
              return `
                <button type="button" class="${cls} lr-opt-multi" data-qid="${escapeHtml(q.id)}" data-oid="${escapeHtml(opt.id)}">
                  <span class="lr-opt-check">${selected ? '☑️' : '⬜'}</span>
                  <span class="lr-opt-badge">${escapeHtml(opt.id)}</span>
                  <span class="lr-opt-text">${escapeHtml(opt.text)}</span>
                </button>
              `;
            }).join('')}
          </div>
        `;
      }

      if (eff === 'true_false') {
        const corrBool = chk && chk.answer_payload ? chk.answer_payload.correct_boolean : null;
        return `
          <div class="lr-prompt-text">${escapeHtml(q.prompt_text)}</div>
          <div class="lr-tf-grid">
            ${[
              { val: true, label: '✅ Đúng' },
              { val: false, label: '❌ Sai' }
            ].map(item => {
              const selected = resp.selected_boolean === item.val;
              let cls = 'lr-tf-btn';
              if (selected) cls += ' is-selected';
              if (chk && typeof corrBool === 'boolean') {
                if (corrBool === item.val) cls += ' is-correct';
                else if (selected && corrBool !== item.val) cls += ' is-wrong';
              }
              return `
                <button type="button" class="${cls} lr-tf-pick" data-qid="${escapeHtml(q.id)}" data-val="${item.val}">
                  ${item.label}
                </button>
              `;
            }).join('')}
          </div>
        `;
      }

      if (eff === 'fill_blank') {
        const values = Array.isArray(resp.values) ? resp.values : [];
        const hasInlineMarkers = /_{3,}/.test(q.prompt_text);
        const blankResults = chk && chk.detail && Array.isArray(chk.detail.blank_results) ? chk.detail.blank_results : null;
        const blankCount = Math.max(1, Number(qp.blank_count) || countBlankMarkers(q.prompt_text) || 1);
        const inputMode = qp.input_mode || 'typing';
        const wordBank = Array.isArray(qp.word_bank) ? qp.word_bank : [];
        const focusIdx = activeBlankFocus[q.id] ?? 0;

        let inlineHtml = '';
        if (hasInlineMarkers) {
          const parts = safeStr(q.prompt_text).split(/_{3,}/g);
          inlineHtml = `<div class="lr-prompt-text lr-fill-inline">` + parts.map((part, idx) => {
            let chunk = `<span>${escapeHtml(part)}</span>`;
            if (idx < parts.length - 1) {
              const val = safeStr(values[idx], '');
              let bCls = 'lr-blank-input';
              if (focusIdx === idx) bCls += ' is-focused';
              if (blankResults) bCls += blankResults[idx] ? ' is-correct' : ' is-wrong';
              if (inputMode === 'word_bank') {
                chunk += `<button type="button" class="lr-blank-chip-slot ${val ? 'is-filled' : ''} ${focusIdx === idx ? 'is-focused' : ''} ${blankResults ? (blankResults[idx] ? 'is-correct' : 'is-wrong') : ''}" data-qid="${escapeHtml(q.id)}" data-bidx="${idx}">${val ? escapeHtml(val) : `(___${idx + 1})`}</button>`;
              } else {
                chunk += `<input type="text" class="${bCls} lr-blank-text-inp" data-qid="${escapeHtml(q.id)}" data-bidx="${idx}" value="${escapeHtml(val)}" placeholder="Ô #${idx + 1}" autocomplete="off">`;
              }
            }
            return chunk;
          }).join('') + `</div>`;
        } else {
          inlineHtml = `
            <div class="lr-prompt-text">${escapeHtml(q.prompt_text)}</div>
            <div style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px;">
              ${Array.from({ length: blankCount }).map((_, idx) => {
                const val = safeStr(values[idx], '');
                const bCls = `form-control lr-blank-text-inp ${blankResults ? (blankResults[idx] ? 'is-correct' : 'is-wrong') : ''}`;
                return inputMode === 'word_bank'
                  ? `<button type="button" class="lr-blank-chip-slot ${val ? 'is-filled' : ''} ${focusIdx === idx ? 'is-focused' : ''}" data-qid="${escapeHtml(q.id)}" data-bidx="${idx}">${val ? escapeHtml(val) : `Bấm chọn từ cho ô #${idx + 1}`}</button>`
                  : `<input type="text" class="${bCls}" data-qid="${escapeHtml(q.id)}" data-bidx="${idx}" value="${escapeHtml(val)}" placeholder="Nhập đáp án ${blankCount > 1 ? `chỗ #${idx + 1}` : 'của bạn'}..." autocomplete="off">`;
              }).join('')}
            </div>
          `;
        }

        const bankHtml = (wordBank.length > 0 && (inputMode === 'word_bank' || inputMode === 'both'))
          ? `
            <div class="lr-wordbank-wrap">
              <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 6px;">💡 Ngân hàng từ gợi ý (bấm để điền vào ô #${focusIdx + 1}):</div>
              <div class="lr-chip-pool">
                ${wordBank.map(w => `<button type="button" class="lr-chip-btn lr-bank-pick" data-qid="${escapeHtml(q.id)}" data-word="${escapeHtml(w)}">${escapeHtml(w)}</button>`).join('')}
              </div>
            </div>
          `
          : '';

        return `${listeningHtml}${inlineHtml}${bankHtml}`;
      }

      if (eff === 'matching') {
        const leftItems = Array.isArray(qp.left_items) ? qp.left_items : [];
        const rightItems = Array.isArray(qp.right_items) ? qp.right_items : [];
        const matched = Array.isArray(resp.matched_pairs) ? resp.matched_pairs : [];
        const activeLeftId = activeMatchLeft[q.id] || null;
        const pairNumByLeft = new Map();
        const pairNumByRight = new Map();
        matched.forEach((p, idx) => {
          pairNumByLeft.set(p.left_id, idx + 1);
          pairNumByRight.set(p.right_id, idx + 1);
        });

        return `
          <div class="lr-prompt-text">${escapeHtml(q.prompt_text)}</div>
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px; flex-wrap: wrap;">
            <span style="font-size: 12.5px; color: var(--text-muted);">
              🔗 Chạm 1 ô bên trái rồi chạm ô tương ứng bên phải (${matched.length}/${leftItems.length} cặp)
            </span>
            <button type="button" class="btn btn-outline btn-sm lr-match-clear" data-qid="${escapeHtml(q.id)}" style="font-size: 12px;">🔄 Nối lại</button>
          </div>
          <div class="ca-matching-grid">
            <div class="ca-matching-col">
              ${leftItems.map(it => {
                const pNum = pairNumByLeft.get(it.id);
                const color = pNum ? MATCH_COLORS[(pNum - 1) % MATCH_COLORS.length] : '';
                const isAct = activeLeftId === it.id;
                return `
                  <button type="button" class="ca-match-card lr-match-left ${isAct ? 'is-active' : ''}" data-qid="${escapeHtml(q.id)}" data-lid="${escapeHtml(it.id)}" ${color ? `style="border-color:${color};"` : ''}>
                    <span>${escapeHtml(it.text)}</span>
                    ${pNum ? `<span class="ca-match-badge" style="background:${color};">#${pNum}</span>` : ''}
                  </button>
                `;
              }).join('')}
            </div>
            <div class="ca-matching-col">
              ${rightItems.map(it => {
                const pNum = pairNumByRight.get(it.id);
                const color = pNum ? MATCH_COLORS[(pNum - 1) % MATCH_COLORS.length] : '';
                return `
                  <button type="button" class="ca-match-card lr-match-right" data-qid="${escapeHtml(q.id)}" data-rid="${escapeHtml(it.id)}" ${color ? `style="border-color:${color};"` : ''}>
                    <span>${escapeHtml(it.text)}</span>
                    ${pNum ? `<span class="ca-match-badge" style="background:${color};">#${pNum}</span>` : ''}
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        `;
      }

      if (eff === 'ordering') {
        const allItems = Array.isArray(qp.shuffled_items) ? qp.shuffled_items : [];
        const byId = new Map(allItems.map(it => [it.id, it]));
        const orderedIds = Array.isArray(resp.ordered_item_ids) && resp.ordered_item_ids.length === allItems.length
          ? resp.ordered_item_ids
          : allItems.map(it => it.id);
        const corrIds = chk && chk.answer_payload ? (chk.answer_payload.correct_item_ids || []) : null;

        return `
          <div class="lr-prompt-text">${escapeHtml(q.prompt_text)}</div>
          <div style="font-size: 12.5px; color: var(--text-muted); margin-bottom: 10px;">
            📶 Dùng nút <strong>▲ / ▼</strong> để sắp xếp các mục theo thứ tự đúng từ trên xuống dưới
          </div>
          <div class="lr-ordering-list">
            ${orderedIds.map((id, idx) => {
              const item = byId.get(id) || { id, text: '' };
              let cls = 'lr-ordering-item';
              if (corrIds) {
                const corrText = (byId.get(corrIds[idx]) || {}).text;
                cls += (safeStr(item.text).trim() === safeStr(corrText).trim()) ? ' is-correct' : ' is-wrong';
              }
              return `
                <div class="${cls}">
                  <span class="lr-ordering-num">${idx + 1}</span>
                  <div class="lr-ordering-text">${escapeHtml(item.text)}</div>
                  <div class="lr-ordering-arrows">
                    <button type="button" class="btn btn-outline btn-sm lr-order-move" data-qid="${escapeHtml(q.id)}" data-idx="${idx}" data-dir="-1" ${idx === 0 ? 'disabled' : ''} title="Đưa lên">▲</button>
                    <button type="button" class="btn btn-outline btn-sm lr-order-move" data-qid="${escapeHtml(q.id)}" data-idx="${idx}" data-dir="1" ${idx === orderedIds.length - 1 ? 'disabled' : ''} title="Đưa xuống">▼</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `;
      }

      if (eff === 'word_order') {
        const pool = Array.isArray(qp.shuffled_tokens) ? qp.shuffled_tokens : [];
        const poolMap = new Map(pool.map(tk => [tk.id, tk]));
        const selectedIds = Array.isArray(resp.ordered_token_ids) ? resp.ordered_token_ids : [];
        const usedIds = new Set(selectedIds);

        return `
          <div class="lr-prompt-text">${escapeHtml(q.prompt_text)}</div>
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
            <span style="font-size: 12.5px; color: var(--text-muted);">🧩 Bấm các mảnh từ bên dưới để ghép thành câu đúng:</span>
            <button type="button" class="btn btn-outline btn-sm lr-wo-reset" data-qid="${escapeHtml(q.id)}" style="font-size: 12px;">↩️ Xếp lại</button>
          </div>
          <div class="ca-word-tray" style="margin-bottom: 12px;">
            ${selectedIds.length === 0
              ? '<span style="font-size: 13px; color: var(--text-muted); font-style: italic;">Chưa chọn mảnh từ nào...</span>'
              : selectedIds.map((tid, idx) => {
                const tk = poolMap.get(tid) || { id: tid, text: tid };
                return `
                  <span class="ca-tray-item">
                    ${idx > 0 ? `<button type="button" class="ca-tray-step lr-wo-step" data-qid="${escapeHtml(q.id)}" data-pos="${idx}" data-dir="-1">◀</button>` : ''}
                    <button type="button" class="ca-tray-chip lr-wo-remove" data-qid="${escapeHtml(q.id)}" data-pos="${idx}">${escapeHtml(tk.text)}</button>
                    ${idx < selectedIds.length - 1 ? `<button type="button" class="ca-tray-step lr-wo-step" data-qid="${escapeHtml(q.id)}" data-pos="${idx}" data-dir="1">▶</button>` : ''}
                  </span>
                `;
              }).join('')}
          </div>
          <div class="lr-chip-pool">
            ${pool.map(tk => {
              const used = usedIds.has(tk.id);
              return `<button type="button" class="ca-word-chip lr-wo-pick ${used ? 'is-used' : ''}" data-qid="${escapeHtml(q.id)}" data-tid="${escapeHtml(tk.id)}" ${used ? 'disabled' : ''}>${escapeHtml(tk.text)}</button>`;
            }).join('')}
          </div>
        `;
      }

      if (eff === 'translation') {
        const dirLabel = (qp.direction === 'zh_to_vi') ? 'Dịch câu tiếng Trung sang tiếng Việt' : 'Dịch câu tiếng Việt sang tiếng Trung';
        return `
          <div class="lr-prompt-text">${escapeHtml(q.prompt_text)}</div>
          <div style="font-size: 12.5px; color: var(--text-muted); margin-bottom: 8px;">🌐 ${dirLabel}</div>
          <textarea class="form-control lr-text-resp" rows="3" data-qid="${escapeHtml(q.id)}" placeholder="Nhập bản dịch của bạn...">${escapeHtml(resp.text || '')}</textarea>
        `;
      }

      if (eff === 'short_essay') {
        const hint = safeStr(qp.hint, '').trim();
        return `
          <div class="lr-prompt-text">${escapeHtml(q.prompt_text)}</div>
          ${hint ? `<div class="lr-essay-hint">💡 Gợi ý: ${escapeHtml(hint)}</div>` : ''}
          <textarea class="form-control lr-text-resp" rows="4" data-qid="${escapeHtml(q.id)}" placeholder="Viết câu trả lời ngắn của bạn (sau đó bấm Kiểm tra để đối chiếu đáp án mẫu)...">${escapeHtml(resp.text || '')}</textarea>
        `;
      }

      return '';
    }

    function renderFeedbackBox(q) {
      const chk = checkedMap[q.id];
      if (!chk) return '';

      const ap = chk.answer_payload || {};
      const explanation = safeStr(chk.explanation, '').trim();
      const resp = answersMap[q.id] || {};
      const isOk = Boolean(chk.is_correct);
      const cls = isOk ? 'is-right' : 'is-wrong';

      if (q.question_type === 'short_essay') {
        const det = chk.detail || {};
        const kwList = Array.isArray(ap.keywords) ? ap.keywords : [];
        const matchedSet = new Set(det.matched_keywords || []);
        const selfVal = resp.self_confirmed;
        return `
          <div class="lr-feedback-card ${isOk ? 'is-right' : 'is-info'}">
            <div style="font-weight: 700; margin-bottom: 6px;">
              ${!det.has_answer
                ? '⚠️ Bạn chưa nhập câu trả lời (cần tối thiểu 2 ký tự)'
                : (isOk ? '✅ Đã hoàn thành đối chiếu đáp án mẫu!' : '📌 Hãy đối chiếu với đáp án mẫu bên dưới')}
            </div>
            <div class="lr-answer-reveal">
              <strong>📘 Đáp án mẫu:</strong> ${escapeHtml(ap.sample_answer || '')}
            </div>
            ${kwList.length > 0 ? `
              <div style="margin-top: 6px; font-size: 12.5px;">
                <strong>Từ khóa trọng tâm (${det.matched_count || 0}/${kwList.length}):</strong>
                ${kwList.map(k => `<span class="lr-kw-pill ${matchedSet.has(k) ? 'is-hit' : ''}">${matchedSet.has(k) ? '✓ ' : ''}${escapeHtml(k)}</span>`).join(' ')}
              </div>
            ` : ''}
            ${det.has_answer ? `
              <div style="margin-top: 10px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                <span style="font-size: 12px; color: var(--text-muted);">Tự đánh giá câu trả lời:</span>
                <button type="button" class="btn btn-sm ${selfVal === true || (selfVal === null && isOk) ? 'btn-primary' : 'btn-outline'} lr-essay-self" data-qid="${escapeHtml(q.id)}" data-ok="true" style="font-size: 12px; padding: 3px 10px;">✅ Đã nắm đúng ý</button>
                <button type="button" class="btn btn-sm ${selfVal === false ? 'btn-danger' : 'btn-outline'} lr-essay-self" data-qid="${escapeHtml(q.id)}" data-ok="false" style="font-size: 12px; padding: 3px 10px;">🔁 Cần ôn lại</button>
              </div>
            ` : ''}
            ${explanation ? `<div class="lr-explanation-text tn-prewrap">💡 <strong>Giải thích:</strong> ${escapeHtml(explanation)}</div>` : ''}
          </div>
        `;
      }

      const woList = q.question_type === 'word_order' ? getWordOrderAnswerDisplayList(q, ap) : [];
      const corrStr = formatCorrectSummary(q, ap);
      const hasMultiWo = q.question_type === 'word_order' && woList.length >= 2;
      const woMultiHtml = hasMultiWo
        ? `<div class="lr-answer-reveal"><strong>${isOk ? `✅ Các đáp án đúng (${woList.length} cách):` : `Các đáp án đúng (${woList.length} cách):`}</strong><ul class="ca-wo-multi-answers lr-wo-multi-answers">${woList.map((s, idx) => `<li class="ca-wo-multi-answer-item"><span class="ca-wo-alt-idx">Cách ${idx + 1}:</span> <strong>${escapeHtml(s)}</strong></li>`).join('')}</ul></div>`
        : '';
      return `
        <div class="lr-feedback-card ${cls}">
          <div style="font-weight: 700; margin-bottom: ${hasMultiWo || (!isOk && corrStr) || explanation ? '6px' : '0'};">
            ${isOk
              ? `✅ Chính xác! ${Number(chk.xp_earned) > 0 ? `(+${chk.xp_earned} XP)` : ''}`
              : '❌ Chưa chính xác'}
            ${q.question_type === 'matching' && chk.detail ? ` (${chk.detail.correct_pairs}/${chk.detail.total_pairs} cặp đúng)` : ''}
          </div>
          ${hasMultiWo ? woMultiHtml : ((!isOk && corrStr) ? `<div class="lr-answer-reveal"><strong>Đáp án đúng:</strong> ${escapeHtml(corrStr)}</div>` : '')}
          ${(isOk && q.question_type === 'listening' && ap.transcript) ? `<div class="lr-answer-reveal"><strong>🔊 Nội dung nghe:</strong> ${escapeHtml(ap.transcript)}</div>` : ''}
          ${explanation ? `<div class="lr-explanation-text tn-prewrap">💡 <strong>Giải thích:</strong> ${escapeHtml(explanation)}</div>` : ''}
        </div>
      `;
    }

    function renderQuestionCard(q, idx) {
      const tMeta = QUESTION_TYPES[q.question_type] || QUESTION_TYPES.mcq_single;
      const chk = checkedMap[q.id];
      const badgeRight = chk
        ? (chk.is_correct ? '<span class="lr-status-chip is-right">✓ Đúng</span>' : '<span class="lr-status-chip is-wrong">✗ Chưa đúng</span>')
        : '';

      return `
        <div class="lr-question-card" data-qid="${escapeHtml(q.id)}">
          <div class="lr-q-header">
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <span class="lr-q-num">Câu ${idx + 1}/${currentQuestions.length}</span>
              <span class="lr-type-pill">${tMeta.icon} ${tMeta.label}</span>
              ${Number(q.reward_xp) > 0 ? `<span class="lr-xp-pill">+${q.reward_xp} XP</span>` : ''}
            </div>
            ${badgeRight}
          </div>
          <div class="lr-q-body">
            ${renderQuestionBody(q)}
          </div>
          ${renderFeedbackBox(q)}
          <div class="lr-q-actions">
            <button type="button" class="btn btn-outline btn-sm lr-btn-check-q" data-qid="${escapeHtml(q.id)}">
              ${chk ? '🔄 Kiểm tra lại câu này' : '✓ Kiểm tra đáp án'}
            </button>
          </div>
        </div>
      `;
    }

    function renderSummaryScreen() {
      const res = summaryResult;
      if (!res) return '';
      const passed = Boolean(res.is_passed);
      const items = Array.isArray(res.items) ? res.items : [];
      const wrongItems = items.filter(it => !it.is_correct);
      const visibleItems = (summaryFilterMode === 'wrong' && wrongItems.length > 0) ? wrongItems : items;
      const isPreview = mode === 'preview';

      return `
        <div class="lr-summary-card">
          <div class="lr-summary-hero ${passed ? 'is-pass' : 'is-retry'}">
            <div class="lr-summary-score">${res.score_percent ?? 0}%</div>
            <div style="font-size: 18px; font-weight: 800; color: var(--text-main); margin-bottom: 4px;">
              ${passed ? '✓ Đạt · Xuất sắc! Bạn đã hoàn thành tốt bài ôn cuối bài!' : '✗ Chưa đạt · Cố gắng thêm chút nữa nhé!'}
            </div>
            <div style="font-size: 13.5px; color: var(--text-muted);">
              Đúng <strong>${res.correct_count || 0}/${res.total_questions || 0}</strong> câu · Ngưỡng đạt: ≥ ${res.pass_score_percent ?? 60}%
              ${res.best_score_percent !== undefined ? ` · Cao nhất: <strong>${res.best_score_percent}%</strong> (${res.attempts_count || 1} lần)` : ''}
            </div>
            <div class="lr-summary-xp-row">
              ${isPreview
                ? `<span class="lr-xp-badge-lg">👁️ Chế độ xem trước · XP quy đổi ước tính: +${res.run_xp_earned || 0} / ${res.max_lesson_xp || 0} XP</span>`
                : (Number(res.xp_awarded) > 0
                  ? `<span class="lr-xp-badge-lg is-gained">⚡ +${res.xp_awarded} XP mới vừa nhận! (Tổng bài ôn: ${res.xp_awarded_total}/${res.max_lesson_xp} XP)</span>`
                  : `<span class="lr-xp-badge-lg">⚡ Tổng XP bài ôn đã nhận: ${res.xp_awarded_total || 0}/${res.max_lesson_xp || 0} XP · Làm lại miễn phí</span>`)}
            </div>
            ${res._ai_notice ? `<div style="margin-top: 8px; font-size: 12px; color: var(--warning);">🤖 Chưa tự chấm AI được: ${escapeHtml(res._ai_notice)}</div>` : ''}
            <div style="margin-top: 16px; display: flex; justify-content: center; gap: 10px; flex-wrap: wrap;">
              <button type="button" class="btn btn-primary lr-btn-retry-all">🔄 Làm lại bài ôn</button>
              <button type="button" class="btn btn-outline lr-btn-reopen-popup">📊 Mở lại bảng điểm</button>
            </div>
          </div>

          <div id="lr-summary-breakdown-section" style="margin-top: 18px;">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px;">
              <h4 style="font-size: 15px; font-weight: 700; margin: 0; color: var(--text-main);">📋 Chi tiết từng câu &amp; Giải thích</h4>
              ${wrongItems.length > 0 ? `
                <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                  <button type="button" class="btn btn-sm ${summaryFilterMode === 'all' ? 'btn-primary' : 'btn-outline'} lr-btn-sum-filter" data-filter="all">Tất cả (${items.length})</button>
                  <button type="button" class="btn btn-sm ${summaryFilterMode === 'wrong' ? 'btn-primary' : 'btn-outline'} lr-btn-sum-filter" data-filter="wrong">Chỉ câu sai (${wrongItems.length})</button>
                </div>
              ` : ''}
            </div>
            <div style="display: flex; flex-direction: column; gap: 10px;">
              ${visibleItems.map((it) => {
                const origNum = Number(it.question_order) || (items.indexOf(it) + 1);
                const tMeta = QUESTION_TYPES[it.question_type] || QUESTION_TYPES.mcq_single;
                const qObj = { question_type: it.question_type, question_payload: it.question_payload };
                const woList = it.question_type === 'word_order' ? getWordOrderAnswerDisplayList(qObj, it.answer_payload) : [];
                const corrText = formatCorrectSummary(qObj, it.answer_payload);
                const expl = safeStr(it.explanation, '').trim();
                const ansHtml = (it.question_type === 'word_order' && woList.length >= 2)
                  ? `<div style="font-size: 12.5px; color: var(--text-muted);"><strong>Các đáp án chuẩn (${woList.length} cách):</strong><ul class="ca-wo-multi-answers lr-wo-multi-answers">${woList.map((s, idx) => `<li class="ca-wo-multi-answer-item"><span class="ca-wo-alt-idx">Cách ${idx + 1}:</span> <strong>${escapeHtml(s)}</strong></li>`).join('')}</ul></div>`
                  : (corrText ? `<div style="font-size: 12.5px; color: var(--text-muted);"><strong>Đáp án chuẩn:</strong> ${escapeHtml(corrText)}</div>` : '');
                const aiFb = safeStr(it.ai_feedback || it.teacher_feedback, '').trim();
                const hasPartialXp = !it.is_correct && Number(it.xp_earned || 0) > 0;
                const itemStatusLabel = it.is_correct
                  ? `✅ Đúng (+${it.xp_earned || 0} XP)`
                  : (hasPartialXp ? `🌓 Gần đúng (+${it.xp_earned || 0} XP)` : '❌ Chưa đúng');
                return `
                  <div class="lr-breakdown-item ${it.is_correct ? 'is-right' : (hasPartialXp ? 'is-right' : 'is-wrong')}">
                    <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 4px;">
                      <strong style="font-size: 13.5px;">Câu ${origNum} · ${tMeta.icon} ${tMeta.shortLabel}</strong>
                      <span style="font-size: 12.5px; font-weight: 700;">${itemStatusLabel}</span>
                    </div>
                    <div class="tn-prewrap" style="font-size: 13.5px; color: var(--text-main); margin-bottom: 6px;">${escapeHtml(it.prompt_text)}</div>
                    ${ansHtml}
                    ${aiFb ? `<div class="tn-prewrap" style="font-size: 12.5px; color: var(--primary); font-weight: 600; margin-top: 4px;">${escapeHtml(aiFb)}</div>` : ''}
                    ${expl ? `<div class="tn-prewrap" style="font-size: 12.5px; color: var(--text-muted); margin-top: 3px;">💡 ${escapeHtml(expl)}</div>` : ''}
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        </div>
      `;
    }

    function render() {
      const answeredCount = currentQuestions.filter(q => hasStudentAnswered(q, answersMap[q.id])).length;
      const totalQ = currentQuestions.length;

      const hasPrevAttempts = Boolean(currentProgress && Number(currentProgress.attempts_count || 0) > 0);
      const lastDateTxt = hasPrevAttempts ? formatVnTimeSafe(currentProgress.last_submitted_at) : '';
      const passTag = currentProgress && currentProgress.is_passed ? 'Đạt' : 'Chưa đạt';
      const progressBarHtml = hasPrevAttempts ? `
        <div class="lr-progress-banner">
          <div style="font-size: 13px; line-height: 1.5;">
            <strong>${currentProgress.is_passed ? '✅' : '📝'} Bài ôn gần nhất: ${Number(currentProgress.last_score_percent ?? currentProgress.best_score_percent ?? 0)}% · ${passTag}${lastDateTxt ? ` · ${escapeHtml(lastDateTxt)}` : ''}</strong>
            <span style="margin-left: 8px; color: var(--text-muted); font-size: 12.5px;">
              Cao nhất: <strong style="color: var(--primary);">${Number(currentProgress.best_score_percent || 0)}%</strong>
              · ${Number(currentProgress.attempts_count || 0)} lần làm
              ${Number(review.total_reward_xp || 0) > 0 ? `· XP: <strong style="color: #eab308;">${Number(currentProgress.xp_awarded_total || 0)}/${Number(review.total_reward_xp || 0)}</strong>` : ''}
            </span>
          </div>
        </div>
      ` : `
        <div class="lr-progress-banner">
          <div style="font-size: 13px; color: var(--text-muted);">
            🎯 <strong>Chưa làm bài ôn</strong> · Ngưỡng đạt ≥ ${Number(review.pass_score_percent ?? 60)}% · Bấm <strong>Nộp bài &amp; Xem điểm</strong> sau khi hoàn thành các câu hỏi.
          </div>
        </div>
      `;

      const topControlsHtml = !summaryResult ? `
        <div class="lr-toolbar">
          <div style="font-size: 13px; color: var(--text-muted);">
            Đã trả lời: <strong style="color: var(--text-main);">${answeredCount}/${totalQ}</strong> câu
            ${review.total_reward_xp > 0 ? ` · Tối đa: <strong style="color: #eab308;">+${review.total_reward_xp} XP</strong>` : ''}
          </div>
          <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
            <button type="button" class="btn btn-sm ${viewMode === 'single' ? 'btn-primary' : 'btn-outline'} lr-btn-viewmode" data-mode="single">📄 Từng câu</button>
            <button type="button" class="btn btn-sm ${viewMode === 'list' ? 'btn-primary' : 'btn-outline'} lr-btn-viewmode" data-mode="list">📋 Danh sách</button>
          </div>
        </div>
      ` : '';

      let stageHtml = '';
      if (summaryResult) {
        stageHtml = renderSummaryScreen();
      } else if (viewMode === 'single') {
        const q = currentQuestions[activeIdx] || currentQuestions[0];
        const navPills = `
          <div class="lr-nav-pills">
            ${currentQuestions.map((item, i) => {
              const ans = hasStudentAnswered(item, answersMap[item.id]);
              const chk = checkedMap[item.id];
              let cls = 'lr-nav-pill';
              if (i === activeIdx) cls += ' is-active';
              if (chk) cls += chk.is_correct ? ' is-right' : ' is-wrong';
              else if (ans) cls += ' is-answered';
              return `<button type="button" class="${cls} lr-btn-jump" data-idx="${i}">${i + 1}</button>`;
            }).join('')}
          </div>
        `;
        const isLastQ = activeIdx >= totalQ - 1;
        const footerNav = `
          <div class="lr-single-footer">
            <button type="button" class="btn btn-secondary btn-sm lr-btn-prev" ${activeIdx === 0 ? 'disabled' : ''}>← Câu trước</button>
            <button type="button" class="btn btn-primary lr-btn-submit-all" ${isSubmitting ? 'disabled' : ''}>
              ${isSubmitting ? '⏳ Đang gửi & chấm điểm...' : `📊 Nộp bài & Xem điểm (${answeredCount}/${totalQ})`}
            </button>
            ${isLastQ
              ? ''
              : '<button type="button" class="btn btn-secondary btn-sm lr-btn-next">Câu sau →</button>'}
          </div>
        `;
        stageHtml = `${navPills}${q ? renderQuestionCard(q, activeIdx) : ''}${footerNav}`;
      } else {
        stageHtml = `
          <div style="display: flex; flex-direction: column; gap: 14px;">
            ${currentQuestions.map((q, idx) => renderQuestionCard(q, idx)).join('')}
          </div>
          <div class="lr-list-footer">
            <button type="button" class="btn btn-primary btn-block lr-btn-submit-all" ${isSubmitting ? 'disabled' : ''} style="min-height: 46px; font-size: 15px;">
              ${isSubmitting ? '⏳ Đang chấm điểm...' : `📊 Nộp & Tổng kết điểm (${answeredCount}/${totalQ} câu)`}
            </button>
          </div>
        `;
      }

      rootEl.innerHTML = `
        <div class="lr-player-wrap">
          ${progressBarHtml}
          ${topControlsHtml}
          <div id="lr-player-alert" class="alert"></div>
          ${stageHtml}
        </div>
      `;

      bindEvents();
      resolveVisibleAudios();
    }

    async function resolveVisibleAudios() {
      const players = rootEl.querySelectorAll('.lr-audio-player[data-path]');
      for (const audioEl of players) {
        const path = audioEl.dataset.path;
        const qid = audioEl.dataset.qid;
        if (!path || audioEl.getAttribute('src')) continue;
        if (audioUrlCache.has(path)) {
          audioEl.src = audioUrlCache.get(path);
          continue;
        }
        if (typeof resolveAudioUrl === 'function') {
          try {
            const url = await resolveAudioUrl(path);
            if (url) {
              audioUrlCache.set(path, url);
              audioEl.src = url;
              const st = rootEl.querySelector(`[data-audio-status="${qid}"]`);
              if (st) st.textContent = '';
            }
          } catch (err) {
            const st = rootEl.querySelector(`[data-audio-status="${qid}"]`);
            if (st) st.textContent = '⚠️ Không tải được file âm thanh.';
          }
        }
      }
    }

    async function handleCheckQuestion(qid) {
      const q = currentQuestions.find(x => x.id === qid);
      if (!q) return;
      const resp = answersMap[qid] || {};
      const btn = rootEl.querySelector(`.lr-btn-check-q[data-qid="${qid}"]`);
      if (btn) {
        btn.disabled = true;
        btn.textContent = '⏳ Đang kiểm tra...';
      }

      try {
        let res = null;
        if (mode === 'preview' || typeof onCheckQuestion !== 'function') {
          res = gradeQuestionPreview(q, resp);
        } else {
          res = await onCheckQuestion(q.id, resp);
        }
        checkedMap[qid] = res;
        render();
      } catch (err) {
        const al = rootEl.querySelector('#lr-player-alert');
        if (al) {
          al.className = 'alert alert-danger show';
          al.textContent = formatRpcError(err, 'Không kiểm tra được câu hỏi.');
        }
        if (btn) {
          btn.disabled = false;
          btn.textContent = '✓ Kiểm tra đáp án';
        }
      }
    }

    async function handleSubmitAll() {
      if (isSubmitting) return;
      isSubmitting = true;
      render();

      try {
        let res = null;
        if (mode === 'preview' || typeof onSubmitReview !== 'function') {
          let correctCount = 0;
          let runXp = 0;
          let totalPossibleXp = 0;
          let sumRatio = 0;
          const items = currentQuestions.map(q => {
            totalPossibleXp += Number(q.reward_xp || 0);
            const resp = answersMap[q.id] || {};
            const g = gradeQuestionPreview(q, resp);
            if (g.is_correct) correctCount++;
            runXp += Number(g.xp_earned || 0);
            sumRatio += Number(g.score_ratio || 0);
            return {
              question_id: q.id,
              question_order: q.question_order,
              question_type: q.question_type,
              prompt_text: q.prompt_text,
              reward_xp: q.reward_xp,
              question_payload: q.question_payload,
              student_response: resp,
              is_correct: g.is_correct,
              xp_earned: g.xp_earned,
              answer_payload: g.answer_payload,
              explanation: q.explanation || ''
            };
          });
          const totalQ = currentQuestions.length || 1;
          const scorePercent = totalPossibleXp > 0
            ? Math.round((runXp / totalPossibleXp) * 100)
            : Math.round((sumRatio / totalQ) * 100);
          const passPct = Number(review.pass_score_percent ?? 60);
          res = {
            score_percent: scorePercent,
            correct_count: correctCount,
            total_questions: currentQuestions.length,
            pass_score_percent: passPct,
            is_passed: scorePercent >= passPct,
            run_xp_earned: runXp,
            max_lesson_xp: totalPossibleXp,
            xp_awarded: 0,
            xp_awarded_total: 0,
            items
          };
        } else {
          res = await onSubmitReview(answersMap, { clientSubmissionId: pendingSubmissionId });
          if (!res || typeof res !== 'object') {
            throw new Error('Không nhận được kết quả chấm điểm từ máy chủ.');
          }

          // Tự động gọi AI chấm lại các câu dịch bài ôn bị 0 XP dù học viên có gõ (Cách A)
          const pendingLrTrans = Array.isArray(res.items)
            ? res.items.filter(it => {
              if (!it || it.question_type !== 'translation') return false;
              if (it.is_correct === true || Number(it.xp_earned || 0) > 0) return false;
              const resp = (it.student_response && typeof it.student_response === 'object') ? it.student_response : {};
              return typeof resp.text === 'string' && resp.text.trim().length > 0;
            })
            : [];

          if (
            pendingLrTrans.length > 0
            && lessonId
            && window.Student && typeof window.Student.autoGradeStudentTranslations === 'function'
          ) {
            rootEl.querySelectorAll('.lr-btn-submit-all').forEach(b => {
              b.textContent = `🤖 AI đang chấm ${pendingLrTrans.length} câu dịch...`;
            });
            const aiLrRes = await window.Student.autoGradeStudentTranslations({
              sourceScope: 'lesson_review',
              lessonId
            });
            if (aiLrRes && aiLrRes._ai_error) {
              res._ai_notice = aiLrRes._ai_error;
            } else if (aiLrRes && Number(aiLrRes.applied_count || 0) > 0) {
              const appliedByQid = new Map();
              (Array.isArray(aiLrRes.grades_applied) ? aiLrRes.grades_applied : []).forEach(g => {
                if (g && g.question_id) appliedByQid.set(g.question_id, g);
              });
              res.items = res.items.map(it => {
                const g = it && appliedByQid.get(it.question_id);
                if (!g) return it;
                return {
                  ...it,
                  is_correct: Boolean(g.is_correct),
                  xp_earned: Number(g.xp_earned || 0),
                  ai_feedback: g.reason_vi ? `🤖 AI chấm: ${g.reason_vi}` : ''
                };
              });
              if (Number.isFinite(Number(aiLrRes.score_percent))) res.score_percent = Number(aiLrRes.score_percent);
              if (Number.isFinite(Number(aiLrRes.best_score_percent))) res.best_score_percent = Number(aiLrRes.best_score_percent);
              if (typeof aiLrRes.is_passed === 'boolean') res.is_passed = aiLrRes.is_passed;
              if (Number.isFinite(Number(aiLrRes.correct_count))) res.correct_count = Number(aiLrRes.correct_count);
              if (Number.isFinite(Number(aiLrRes.run_xp_earned))) res.run_xp_earned = Number(aiLrRes.run_xp_earned);
              if (Number.isFinite(Number(aiLrRes.xp_awarded_total))) res.xp_awarded_total = Number(aiLrRes.xp_awarded_total);
              const deltaXp = Number(aiLrRes.xp_awarded_delta || 0);
              if (deltaXp > 0) res.xp_awarded = Number(res.xp_awarded || 0) + deltaXp;
            }
          }

          const nowIso = res.submitted_at || new Date().toISOString();
          currentProgress = {
            is_completed: true,
            is_passed: Boolean(res.is_passed) || Boolean(currentProgress && currentProgress.is_passed),
            best_score_percent: res.best_score_percent ?? res.score_percent ?? 0,
            last_score_percent: res.score_percent ?? 0,
            xp_awarded_total: res.xp_awarded_total ?? 0,
            attempts_count: res.attempts_count ?? ((currentProgress ? currentProgress.attempts_count : 0) + 1),
            last_submitted_at: nowIso
          };
          if (Number(res.xp_awarded) > 0 && typeof onXpAwarded === 'function') {
            onXpAwarded(res);
          }
          if (typeof onReviewSubmitted === 'function') {
            try { onReviewSubmitted(res, currentProgress); } catch (_) {}
          }
        }
        summaryResult = res;
        summaryFilterMode = 'all';
        isSubmitting = false;
        render();
        openResultPopup(res);
      } catch (err) {
        console.error('Lỗi nộp bài ôn cuối bài:', err);
        isSubmitting = false;
        render();
        openSubmitErrorDialog(err);
      }
    }

    function bindEvents() {
      rootEl.querySelectorAll('.lr-btn-viewmode').forEach(btn => {
        btn.addEventListener('click', () => {
          viewMode = btn.dataset.mode === 'list' ? 'list' : 'single';
          render();
        });
      });

      rootEl.querySelectorAll('.lr-btn-jump').forEach(btn => {
        btn.addEventListener('click', () => {
          activeIdx = parseInt(btn.dataset.idx, 10) || 0;
          render();
        });
      });

      const prevBtn = rootEl.querySelector('.lr-btn-prev');
      if (prevBtn) prevBtn.addEventListener('click', () => { if (activeIdx > 0) { activeIdx--; render(); } });
      const nextBtn = rootEl.querySelector('.lr-btn-next');
      if (nextBtn) nextBtn.addEventListener('click', () => { if (activeIdx < currentQuestions.length - 1) { activeIdx++; render(); } });

      rootEl.querySelectorAll('.lr-btn-tts').forEach(btn => {
        btn.addEventListener('click', () => {
          const q = currentQuestions.find(x => x.id === btn.dataset.qid);
          const rate = parseFloat(btn.dataset.rate) || 0.9;
          const text = q && q.question_payload ? safeStr(q.question_payload.tts_text) : '';
          if (text && global.XP && typeof global.XP.speakChinese === 'function') {
            global.XP.speakChinese(text, rate);
          }
        });
      });

      // 1. MCQ Single
      rootEl.querySelectorAll('.lr-opt-single').forEach(btn => {
        btn.addEventListener('click', () => {
          const qid = btn.dataset.qid;
          answersMap[qid] = { selected_option_id: btn.dataset.oid };
          delete checkedMap[qid];
          render();
        });
      });

      // 2. MCQ Multi
      rootEl.querySelectorAll('.lr-opt-multi').forEach(btn => {
        btn.addEventListener('click', () => {
          const qid = btn.dataset.qid;
          const oid = btn.dataset.oid;
          const prev = (answersMap[qid] && Array.isArray(answersMap[qid].selected_option_ids)) ? answersMap[qid].selected_option_ids.slice() : [];
          const idx = prev.indexOf(oid);
          if (idx >= 0) prev.splice(idx, 1);
          else prev.push(oid);
          answersMap[qid] = { selected_option_ids: prev };
          delete checkedMap[qid];
          render();
        });
      });

      // 3. True/False
      rootEl.querySelectorAll('.lr-tf-pick').forEach(btn => {
        btn.addEventListener('click', () => {
          const qid = btn.dataset.qid;
          answersMap[qid] = { selected_boolean: btn.dataset.val === 'true' };
          delete checkedMap[qid];
          render();
        });
      });

      // 4. Fill blank & Listening fill blank
      rootEl.querySelectorAll('.lr-blank-text-inp').forEach(inp => {
        inp.addEventListener('focus', () => {
          activeBlankFocus[inp.dataset.qid] = parseInt(inp.dataset.bidx, 10) || 0;
        });
        inp.addEventListener('input', () => {
          const qid = inp.dataset.qid;
          const bidx = parseInt(inp.dataset.bidx, 10) || 0;
          const resp = answersMap[qid] || { values: [] };
          const vals = Array.isArray(resp.values) ? resp.values.slice() : [];
          vals[bidx] = inp.value;
          answersMap[qid] = { values: vals };
        });
      });

      rootEl.querySelectorAll('.lr-blank-chip-slot').forEach(btn => {
        btn.addEventListener('click', () => {
          const qid = btn.dataset.qid;
          const bidx = parseInt(btn.dataset.bidx, 10) || 0;
          const resp = answersMap[qid] || { values: [] };
          const vals = Array.isArray(resp.values) ? resp.values.slice() : [];
          if (activeBlankFocus[qid] === bidx && vals[bidx]) {
            vals[bidx] = '';
            answersMap[qid] = { values: vals };
          } else {
            activeBlankFocus[qid] = bidx;
          }
          render();
        });
      });

      rootEl.querySelectorAll('.lr-bank-pick').forEach(btn => {
        btn.addEventListener('click', () => {
          const qid = btn.dataset.qid;
          const q = currentQuestions.find(x => x.id === qid);
          const bCount = Math.max(1, Number(q && q.question_payload && q.question_payload.blank_count) || 1);
          const bidx = Math.min(bCount - 1, activeBlankFocus[qid] ?? 0);
          const resp = answersMap[qid] || { values: Array(bCount).fill('') };
          const vals = Array.isArray(resp.values) ? resp.values.slice() : Array(bCount).fill('');
          vals[bidx] = btn.dataset.word;
          answersMap[qid] = { values: vals };
          activeBlankFocus[qid] = (bidx + 1) % bCount;
          delete checkedMap[qid];
          render();
        });
      });

      // 5. Matching
      rootEl.querySelectorAll('.lr-match-left').forEach(btn => {
        btn.addEventListener('click', () => {
          const qid = btn.dataset.qid;
          const lid = btn.dataset.lid;
          const resp = answersMap[qid] || { matched_pairs: [] };
          const matched = (resp.matched_pairs || []).slice();
          const existIdx = matched.findIndex(p => p.left_id === lid);
          if (existIdx >= 0) {
            matched.splice(existIdx, 1);
            answersMap[qid] = { matched_pairs: matched };
            delete checkedMap[qid];
            render();
            return;
          }
          activeMatchLeft[qid] = (activeMatchLeft[qid] === lid) ? null : lid;
          render();
        });
      });

      rootEl.querySelectorAll('.lr-match-right').forEach(btn => {
        btn.addEventListener('click', () => {
          const qid = btn.dataset.qid;
          const rid = btn.dataset.rid;
          const lid = activeMatchLeft[qid];
          const resp = answersMap[qid] || { matched_pairs: [] };
          let matched = (resp.matched_pairs || []).slice();
          if (!lid) {
            const existIdx = matched.findIndex(p => p.right_id === rid);
            if (existIdx >= 0) {
              matched.splice(existIdx, 1);
              answersMap[qid] = { matched_pairs: matched };
              delete checkedMap[qid];
              render();
            }
            return;
          }
          matched = matched.filter(p => p.left_id !== lid && p.right_id !== rid);
          matched.push({ left_id: lid, right_id: rid });
          answersMap[qid] = { matched_pairs: matched };
          activeMatchLeft[qid] = null;
          delete checkedMap[qid];
          render();
        });
      });

      rootEl.querySelectorAll('.lr-match-clear').forEach(btn => {
        btn.addEventListener('click', () => {
          const qid = btn.dataset.qid;
          answersMap[qid] = { matched_pairs: [] };
          activeMatchLeft[qid] = null;
          delete checkedMap[qid];
          render();
        });
      });

      // 6. Ordering
      rootEl.querySelectorAll('.lr-order-move').forEach(btn => {
        btn.addEventListener('click', () => {
          const qid = btn.dataset.qid;
          const idx = parseInt(btn.dataset.idx, 10);
          const dir = parseInt(btn.dataset.dir, 10);
          const resp = answersMap[qid] || { ordered_item_ids: [] };
          const arr = (resp.ordered_item_ids || []).slice();
          const target = idx + dir;
          if (target < 0 || target >= arr.length) return;
          const tmp = arr[idx];
          arr[idx] = arr[target];
          arr[target] = tmp;
          answersMap[qid] = { ordered_item_ids: arr };
          delete checkedMap[qid];
          render();
        });
      });

      // 7. Word Order
      rootEl.querySelectorAll('.lr-wo-pick').forEach(btn => {
        btn.addEventListener('click', () => {
          const qid = btn.dataset.qid;
          const tid = btn.dataset.tid;
          const resp = answersMap[qid] || { ordered_token_ids: [] };
          const arr = (resp.ordered_token_ids || []).slice();
          if (!arr.includes(tid)) arr.push(tid);
          answersMap[qid] = { ordered_token_ids: arr };
          delete checkedMap[qid];
          render();
        });
      });

      rootEl.querySelectorAll('.lr-wo-remove').forEach(btn => {
        btn.addEventListener('click', () => {
          const qid = btn.dataset.qid;
          const pos = parseInt(btn.dataset.pos, 10);
          const resp = answersMap[qid] || { ordered_token_ids: [] };
          const arr = (resp.ordered_token_ids || []).slice();
          arr.splice(pos, 1);
          answersMap[qid] = { ordered_token_ids: arr };
          delete checkedMap[qid];
          render();
        });
      });

      rootEl.querySelectorAll('.lr-wo-step').forEach(btn => {
        btn.addEventListener('click', () => {
          const qid = btn.dataset.qid;
          const pos = parseInt(btn.dataset.pos, 10);
          const dir = parseInt(btn.dataset.dir, 10);
          const resp = answersMap[qid] || { ordered_token_ids: [] };
          const arr = (resp.ordered_token_ids || []).slice();
          const target = pos + dir;
          if (target < 0 || target >= arr.length) return;
          const tmp = arr[pos];
          arr[pos] = arr[target];
          arr[target] = tmp;
          answersMap[qid] = { ordered_token_ids: arr };
          delete checkedMap[qid];
          render();
        });
      });

      rootEl.querySelectorAll('.lr-wo-reset').forEach(btn => {
        btn.addEventListener('click', () => {
          const qid = btn.dataset.qid;
          answersMap[qid] = { ordered_token_ids: [] };
          delete checkedMap[qid];
          render();
        });
      });

      // 8 & 9. Translation & Short Essay textareas
      rootEl.querySelectorAll('.lr-text-resp').forEach(ta => {
        ta.addEventListener('input', () => {
          const qid = ta.dataset.qid;
          const prev = answersMap[qid] || {};
          answersMap[qid] = { ...prev, text: ta.value };
        });
      });

      rootEl.querySelectorAll('.lr-essay-self').forEach(btn => {
        btn.addEventListener('click', async () => {
          const qid = btn.dataset.qid;
          const ok = btn.dataset.ok === 'true';
          const prev = answersMap[qid] || {};
          answersMap[qid] = { ...prev, self_confirmed: ok };
          await handleCheckQuestion(qid);
        });
      });

      // Check single question
      rootEl.querySelectorAll('.lr-btn-check-q').forEach(btn => {
        btn.addEventListener('click', () => handleCheckQuestion(btn.dataset.qid));
      });

      // Submit all
      rootEl.querySelectorAll('.lr-btn-submit-all').forEach(btn => {
        btn.addEventListener('click', handleSubmitAll);
      });

      // Retry all
      rootEl.querySelectorAll('.lr-btn-retry-all').forEach(btn => {
        btn.addEventListener('click', () => {
          resetAttemptState(true);
          render();
        });
      });

      // Re-open result popup
      rootEl.querySelectorAll('.lr-btn-reopen-popup').forEach(btn => {
        btn.addEventListener('click', () => {
          if (summaryResult) openResultPopup(summaryResult);
        });
      });

      // Filter summary breakdown (all / wrong)
      rootEl.querySelectorAll('.lr-btn-sum-filter').forEach(btn => {
        btn.addEventListener('click', () => {
          summaryFilterMode = btn.dataset.filter === 'wrong' ? 'wrong' : 'all';
          render();
        });
      });
    }

    render();
    return {
      retry: () => {
        resetAttemptState(true);
        render();
      },
      openLastResultPopup: () => {
        if (summaryResult) openResultPopup(summaryResult);
      },
      destroy: () => {
        closeActiveDialog();
      }
    };
  }

  const LessonReviewShared = {
    MAX_QUESTIONS,
    MAX_WORD_ORDER_ALTERNATIVES,
    LIMITS,
    QUESTION_TYPES,
    QUESTION_TYPE_LIST,
    safeStr,
    escapeHtml,
    formatRpcError,
    shuffleArray,
    ensureNonMatchingShuffle,
    toHalfWidth,
    normFillBlank,
    normTranslation,
    normKeyword,
    countBlankMarkers,
    autoSplitChineseTokens,
    normWordOrderTokenText,
    formatWordOrderTokensSentence,
    resolveWordOrderArrangementTokens,
    getWordOrderValidArrangements,
    getWordOrderAnswerDisplayList,
    formatWordOrderAnswersText,
    uid,
    createEmptyQuestion,
    prepareQuestionsForSave,
    buildPreviewQuestions,
    validateReviewBeforeSave,
    gradeQuestionPreview,
    formatCorrectSummary,
    generateDraftQuestionsFromVocabs,
    mountLessonReviewPlayer
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = LessonReviewShared;
  }
  if (global) {
    global.LessonReviewShared = LessonReviewShared;
  }
})(typeof window !== 'undefined' ? window : globalThis);
