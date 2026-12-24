/**
 * MINH NGỌC HSK — VERCEL SERVERLESS FUNCTION: AI GỢI Ý CHẤM CÂU DỊCH (CÁCH B)
 * - Chạy trên Node.js (Vercel Fluid Compute), không cần thư viện ngoài hay bước build.
 * - Dùng Gemini Interactions API (`v1/interactions`) với model siêu tiết kiệm `gemini-3.5-flash-lite`.
 * - Xác thực giáo viên/admin bằng JWT Supabase (qua RPC security definer, KHÔNG dùng service_role).
 * - Tối ưu token tối đa: bỏ qua câu rỗng (0 token) + đọc cache Supabase (0 token) + gom lô 1 lần gọi + JSON siêu gọn.
 */

import crypto from 'node:crypto';

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-helium'];
const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const MAX_ITEMS_PER_REQUEST = 25;
const ALLOWED_SCOPES = new Set(['custom_assignment', 'lesson_review']);
const ALLOWED_VERDICTS = new Set(['exact_meaning', 'nearly_correct', 'partial', 'incorrect']);

const SYSTEM_INSTRUCTION = [
  'Bạn là trợ lý chấm câu dịch Trung-Việt cho giáo viên và học viên HSK.',
  'Đánh giá bản dịch học viên so với đề bài và đáp án chuẩn theo nghĩa thực tế (ưu tiên truyền đạt đúng ý, không chấm máy móc từng chữ):',
  '- r=1, v="exact_meaning": đúng nghĩa hoàn toàn hoặc tương đương tự nhiên (chấp nhận từ đồng nghĩa như 非常/很, 觉得/认为, cách xưng hô nhẹ, dấu câu).',
  '- r=0.75, v="nearly_correct": gần đúng, chỉ sai nhẹ 1 từ/lượng từ/trợ từ/chính tả nhỏ nhưng giữ nguyên ý chính.',
  '- r=0.5, v="partial": đúng khoảng nửa ý hoặc mắc lỗi ngữ pháp/từ vựng vừa.',
  '- r=0.25, v="partial": chỉ đúng 1 phần nhỏ.',
  '- r=0, v="incorrect": sai nghĩa, lạc đề hoặc vô nghĩa.',
  'Trả về JSON đúng schema. Trường n: nhận xét tiếng Việt cực ngắn gọn (tối đa 16 từ) nêu đúng lỗi cần sửa hoặc lý do cộng điểm.'
].join('\n');

export function normalizeTextForHash(val) {
  return String(val == null ? '' : val)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\r\n?/g, '\n')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeAnswerHash(item) {
  const dir = String(item && item.direction || 'vi_to_zh').trim().toLowerCase();
  const prompt = normalizeTextForHash(item && item.prompt_text);
  const accepted = Array.isArray(item && item.accepted_answers)
    ? item.accepted_answers.map(normalizeTextForHash).filter(Boolean).sort()
    : [];
  const student = normalizeTextForHash(item && item.student_answer);
  const raw = `${dir}|${prompt}|${accepted.join('||')}|${student}`;
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

export function quantizeScoreRatio(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  if (num >= 0.9) return 1;
  if (num >= 0.65) return 0.75;
  if (num >= 0.38) return 0.5;
  if (num >= 0.15) return 0.25;
  return 0;
}

export function normalizeVerdict(rawVerdict, ratio) {
  const v = String(rawVerdict || '').trim().toLowerCase();
  if (ALLOWED_VERDICTS.has(v)) return v;
  if (ratio >= 0.95) return 'exact_meaning';
  if (ratio >= 0.7) return 'nearly_correct';
  if (ratio > 0) return 'partial';
  return 'incorrect';
}

export function computeSuggestedPoints(maxPoints, ratio, pointsMode = 'half_step') {
  const maxP = Number(maxPoints);
  if (!Number.isFinite(maxP) || maxP <= 0) return 0;
  const r = Math.max(0, Math.min(1, Number(ratio) || 0));
  const raw = maxP * r;
  if (pointsMode === 'integer') {
    return Math.max(0, Math.min(Math.round(maxP), Math.round(raw)));
  }
  // Làm tròn bước 0.25 nếu câu 1đ (để 0.75đ vẫn giữ được cho câu 1đ), còn lại bước 0.5
  const step = maxP <= 1 ? 0.25 : 0.5;
  const rounded = Math.round(raw / step) * step;
  return Math.max(0, Math.min(maxP, Number(rounded.toFixed(2))));
}

export function buildBatchPrompt(items) {
  const lines = items.map((it, idx) => {
    const dirLabel = it.direction === 'zh_to_vi' ? 'Trung->Việt' : 'Việt->Trung';
    const acc = (it.accepted_answers || []).slice(0, 5).join(' / ') || '(không có đáp án mẫu)';
    return `#${idx + 1} [${dirLabel}] Đề: ${it.prompt_text} | Chuẩn: ${acc} | HV: ${it.student_answer}`;
  });
  return `Chấm ${items.length} câu dịch sau và trả JSON:\n${lines.join('\n')}`;
}

export function extractInteractionJsonText(data) {
  if (!data || typeof data !== 'object') return '';
  if (typeof data.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }
  if (Array.isArray(data.steps)) {
    for (let i = data.steps.length - 1; i >= 0; i--) {
      const step = data.steps[i];
      if (step && step.type === 'model_output' && Array.isArray(step.content)) {
        const text = step.content
          .filter(p => p && p.type === 'text' && typeof p.text === 'string')
          .map(p => p.text)
          .join('')
          .trim();
        if (text) return text;
      }
    }
  }
  if (Array.isArray(data.outputs)) {
    const text = data.outputs
      .filter(p => p && typeof p.text === 'string')
      .map(p => p.text)
      .join('')
      .trim();
    if (text) return text;
  }
  return '';
}

function buildResponseSchema() {
  return {
    type: 'text',
    mime_type: 'application/json',
    schema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              i: { type: 'integer' },
              r: { type: 'number' },
              v: {
                type: 'string',
                enum: ['exact_meaning', 'nearly_correct', 'partial', 'incorrect']
              },
              n: { type: 'string' }
            },
            required: ['i', 'r', 'v', 'n']
          }
        }
      },
      required: ['items']
    }
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

async function callSupabaseRpc(fetchImpl, supaUrl, anonKey, jwt, rpcName, payload) {
  const endpoint = `${supaUrl.replace(/\/+$/, '')}/rest/v1/rpc/${rpcName}`;
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': anonKey,
      'Authorization': `Bearer ${jwt}`
    },
    body: JSON.stringify(payload || {})
  });
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    data = null;
  }
  return { ok: res.ok, status: res.status, data };
}

function parseJsonFromRawText(rawText) {
  if (!rawText) throw new Error('Gemini API trả về nội dung rỗng.');
  try {
    return JSON.parse(rawText);
  } catch (_) {
    const start = rawText.indexOf('{');
    const end = rawText.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(rawText.slice(start, end + 1));
    }
    throw new Error('Không phân tích được JSON từ Gemini API.');
  }
}

async function callGeminiInteractions(fetchImpl, apiKey, primaryModel, batchItems) {
  const maxOutTokens = Math.min(1800, Math.max(256, batchItems.length * 80));
  const candidates = Array.from(new Set([primaryModel, ...FALLBACK_MODELS].filter(Boolean)));
  const promptText = buildBatchPrompt(batchItems);
  let lastErr = null;

  for (const model of candidates) {
    const payload = {
      model,
      store: false,
      system_instruction: SYSTEM_INSTRUCTION,
      input: promptText,
      generation_config: {
        temperature: 0.1,
        max_output_tokens: maxOutTokens
      },
      response_format: buildResponseSchema()
    };

    const res = await fetchImpl(GEMINI_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(payload)
    });

    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }

    if (res.ok) {
      const rawText = extractInteractionJsonText(data);
      const parsed = parseJsonFromRawText(rawText);
      const items = Array.isArray(parsed && parsed.items) ? parsed.items : [];
      return {
        items,
        modelUsed: model,
        usage: (data && data.usage) || null
      };
    }

    const rawMsg = (data && data.error && (data.error.message || data.error.status)) || `HTTP ${res.status}`;
    const err = new Error(`Gemini API lỗi (${res.status}, model ${model}): ${rawMsg}`);
    err.status = res.status;
    lastErr = err;

    // Nếu 401/403/429 (sai key hoặc hết quota) thì dừng luôn không thử model khác
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      throw err;
    }
  }

  throw (lastErr || new Error('Không gọi được Gemini API.'));
}

export async function handleGradeRequest(request, deps = {}) {
  const fetchImpl = deps.fetch || globalThis.fetch;
  const env = deps.env || process.env;

  const geminiKey = String(env.GEMINI_API_KEY || '').trim();
  const supaUrl = String(env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const supaAnonKey = String(env.SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  const model = String(env.GEMINI_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;

  if (!geminiKey) {
    return jsonResponse({
      error: 'Chưa cấu hình biến môi trường GEMINI_API_KEY trên Vercel. Vui lòng thêm GEMINI_API_KEY trong Project Settings rồi redeploy.'
    }, 503);
  }
  if (!supaUrl || !supaAnonKey) {
    return jsonResponse({
      error: 'Chưa cấu hình biến môi trường SUPABASE_URL và SUPABASE_ANON_KEY trên Vercel.'
    }, 503);
  }

  const authHeader = request.headers.get('authorization') || request.headers.get('Authorization') || '';
  const jwtMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const jwt = jwtMatch ? jwtMatch[1].trim() : '';
  if (!jwt) {
    return jsonResponse({ error: 'Yêu cầu đăng nhập tài khoản giáo viên trước khi dùng AI rà soát.' }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ error: 'Dữ liệu gửi lên không đúng định dạng JSON.' }, 400);
  }

  const sourceScope = String((body && body.source_scope) || '').trim();
  if (!ALLOWED_SCOPES.has(sourceScope)) {
    return jsonResponse({ error: 'Phạm vi bài cần chấm (source_scope) không hợp lệ.' }, 400);
  }

  const mode = String((body && body.mode) || 'teacher_suggest').trim();
  const pointsMode = sourceScope === 'lesson_review' ? 'integer' : 'half_step';

  // =========================================================================
  // CHẾ ĐỘ A: HỌC VIÊN VỪA NỘP BÀI -> AI TỰ ĐỘNG CHẤM CÂU DỊCH GẦN ĐÚNG / ĐỒNG NGHĨA
  // =========================================================================
  if (mode === 'student_auto') {
    const attemptId = body && body.attempt_id ? String(body.attempt_id).trim() : null;
    const lessonId = body && body.lesson_id ? String(body.lesson_id).trim() : null;

    if (sourceScope === 'custom_assignment' && !attemptId) {
      return jsonResponse({ error: 'Thiếu mã lượt làm bài (attempt_id).' }, 400);
    }
    if (sourceScope === 'lesson_review' && !lessonId) {
      return jsonResponse({ error: 'Thiếu mã bài học (lesson_id).' }, 400);
    }

    // 1. Lấy các câu dịch cần chấm trực tiếp từ DB (đảm bảo học viên không thể sửa đề/đáp án)
    const pendingRes = await callSupabaseRpc(fetchImpl, supaUrl, supaAnonKey, jwt, 'get_student_pending_ai_translations', {
      p_source_scope: sourceScope,
      p_attempt_id: attemptId,
      p_lesson_id: lessonId
    });

    if (!pendingRes.ok) {
      const code = String((pendingRes.data && pendingRes.data.code) || '');
      const msg = String((pendingRes.data && pendingRes.data.message) || '');
      if (pendingRes.status === 401 || msg.includes('Yêu cầu đăng nhập')) {
        return jsonResponse({ error: 'Phiên đăng nhập đã hết hạn.' }, 401);
      }
      if (pendingRes.status === 403 || msg.includes('Không có quyền')) {
        return jsonResponse({ error: 'Không có quyền chấm lượt làm bài này.' }, 403);
      }
      if (code === 'PGRST202' || msg.includes('get_student_pending_ai_translations')) {
        return jsonResponse({ error: 'Chưa chạy file supabase/54_ai_auto_grade_translations.sql trên Supabase.' }, 503);
      }
      console.error('Lỗi get_student_pending_ai_translations:', pendingRes.status, pendingRes.data);
      return jsonResponse({ error: 'Không tải được câu dịch cần AI chấm.' }, 502);
    }

    const pendingRaw = (pendingRes.data && Array.isArray(pendingRes.data.items)) ? pendingRes.data.items : [];
    if (pendingRaw.length === 0) {
      return jsonResponse({
        applied_count: 0,
        results: [],
        model,
        stats: { total: 0, cache_hits: 0, ai_called: 0 }
      }, 200);
    }

    const cleanItems = pendingRaw.slice(0, MAX_ITEMS_PER_REQUEST).map((it, idx) => {
      const obj = {
        idx,
        question_id: String((it && it.question_id) || '').trim(),
        prompt_text: String((it && it.prompt_text) || '').trim().slice(0, 600),
        direction: String((it && it.direction) || 'vi_to_zh').trim() === 'zh_to_vi' ? 'zh_to_vi' : 'vi_to_zh',
        accepted_answers: Array.isArray(it && it.accepted_answers)
          ? it.accepted_answers.map(x => String(x || '').trim().slice(0, 400)).filter(Boolean).slice(0, 6)
          : [],
        student_answer: String((it && it.student_answer) || '').trim().slice(0, 600),
        max_points: (Number.isFinite(Number(it && it.max_points)) && Number(it.max_points) > 0) ? Number(it.max_points) : 1
      };
      obj.answer_hash = computeAnswerHash(obj);
      return obj;
    });

    // 2. Đọc cache từ Supabase (0 token nếu có học viên khác đã dịch giống hệt)
    let cacheHitsMap = {};
    const lookupPayload = cleanItems
      .filter(it => it.question_id)
      .map(it => ({ question_id: it.question_id, answer_hash: it.answer_hash }));
    const cacheLookupRes = await callSupabaseRpc(fetchImpl, supaUrl, supaAnonKey, jwt, 'lookup_ai_translation_cache_for_student', {
      p_source_scope: sourceScope,
      p_items: lookupPayload
    });
    if (cacheLookupRes.ok && cacheLookupRes.data && cacheLookupRes.data.hits && typeof cacheLookupRes.data.hits === 'object') {
      cacheHitsMap = cacheLookupRes.data.hits;
    }

    const gradesByIdx = new Map();
    const toCallGemini = [];
    let cacheHitsCount = 0;

    for (const item of cleanItems) {
      const hit = cacheHitsMap[`${item.question_id}:${item.answer_hash}`];
      if (hit) {
        cacheHitsCount += 1;
        const ratio = quantizeScoreRatio(hit.score_ratio);
        gradesByIdx.set(item.idx, {
          question_id: item.question_id,
          answer_hash: item.answer_hash,
          score_ratio: ratio,
          suggested_points: computeSuggestedPoints(item.max_points, ratio, pointsMode),
          max_points: item.max_points,
          verdict: normalizeVerdict(hit.verdict, ratio),
          reason_vi: String(hit.reason_vi || '').trim() || 'Đã chấm theo bộ nhớ đệm AI.',
          from_cache: true
        });
      } else {
        toCallGemini.push(item);
      }
    }

    let usage = null;
    let modelUsed = model;
    if (toCallGemini.length > 0) {
      try {
        const aiRes = await callGeminiInteractions(fetchImpl, geminiKey, model, toCallGemini);
        usage = aiRes.usage;
        if (aiRes.modelUsed) modelUsed = aiRes.modelUsed;
        const byOneBasedIndex = new Map();
        aiRes.items.forEach(entry => {
          if (!entry || typeof entry !== 'object') return;
          const pos = parseInt(entry.i, 10);
          if (Number.isInteger(pos) && pos >= 1 && pos <= toCallGemini.length) {
            byOneBasedIndex.set(pos, entry);
          }
        });
        toCallGemini.forEach((item, bIdx) => {
          const entry = byOneBasedIndex.get(bIdx + 1) || aiRes.items[bIdx] || null;
          const ratio = entry ? quantizeScoreRatio(entry.r) : 0;
          const verdict = entry ? normalizeVerdict(entry.v, ratio) : 'incorrect';
          const reasonVi = (entry && typeof entry.n === 'string' && entry.n.trim())
            ? entry.n.trim().slice(0, 260)
            : 'Chưa khớp sát nghĩa.';
          gradesByIdx.set(item.idx, {
            question_id: item.question_id,
            answer_hash: item.answer_hash,
            score_ratio: ratio,
            suggested_points: computeSuggestedPoints(item.max_points, ratio, pointsMode),
            max_points: item.max_points,
            verdict,
            reason_vi: reasonVi,
            from_cache: false
          });
        });
      } catch (aiErr) {
        console.error('Lỗi Gemini tự chấm câu dịch học viên:', aiErr);
        const st = Number(aiErr && aiErr.status) || 502;
        const msg = st === 429
          ? 'API AI đang tạm chạm giới hạn tần suất (429). Vui lòng thử lại sau 30 giây.'
          : (st === 401 || st === 403
            ? 'Khóa GEMINI_API_KEY trên Vercel không hợp lệ hoặc bị từ chối quyền.'
            : `AI tạm thời không phản hồi (${st}). Điểm tạm giữ theo so khớp cơ bản.`);
        return jsonResponse({ error: msg }, st === 429 ? 429 : 502);
      }
    }

    const orderedGrades = cleanItems.map(it => gradesByIdx.get(it.idx)).filter(Boolean);

    // 3. Lưu điểm AI chấm + cập nhật tổng điểm / XP + ghi cache trong 1 RPC
    const applyRes = await callSupabaseRpc(fetchImpl, supaUrl, supaAnonKey, jwt, 'apply_student_ai_translation_grades', {
      p_source_scope: sourceScope,
      p_attempt_id: attemptId,
      p_lesson_id: lessonId,
      p_grades: orderedGrades.map(g => ({
        question_id: g.question_id,
        answer_hash: g.answer_hash,
        score_ratio: g.score_ratio,
        verdict: g.verdict,
        reason_vi: g.reason_vi
      })),
      p_model_name: modelUsed
    });

    if (!applyRes.ok) {
      console.error('Lỗi apply_student_ai_translation_grades:', applyRes.status, applyRes.data);
      const dbErr = (applyRes.data && applyRes.data.message) ? String(applyRes.data.message).slice(0, 140) : '';
      return jsonResponse({
        error: dbErr ? `Không lưu được kết quả AI chấm: ${dbErr}` : 'Không lưu được kết quả AI chấm tự động.'
      }, 502);
    }

    return jsonResponse({
      ...(applyRes.data && typeof applyRes.data === 'object' ? applyRes.data : {}),
      results: orderedGrades.map(({ answer_hash, ...pub }) => pub),
      model: modelUsed,
      stats: {
        total: cleanItems.length,
        cache_hits: cacheHitsCount,
        ai_called: toCallGemini.length,
        usage
      }
    }, 200);
  }

  // =========================================================================
  // CHẾ ĐỘ B: GIÁO VIÊN BẤM RÀ SOÁT GỢI Ý TRONG HỘP THOẠI CHẤM BÀI
  // =========================================================================
  const rawItems = Array.isArray(body && body.items) ? body.items : [];
  if (rawItems.length === 0) {
    return jsonResponse({ error: 'Không có câu dịch nào cần AI rà soát.' }, 400);
  }
  if (rawItems.length > MAX_ITEMS_PER_REQUEST) {
    return jsonResponse({ error: `Mỗi lượt chỉ rà soát tối đa ${MAX_ITEMS_PER_REQUEST} câu dịch.` }, 400);
  }

  const cleanItems = rawItems.map((it, idx) => {
    const qid = String((it && it.question_id) || '').trim();
    const promptText = String((it && it.prompt_text) || '').trim().slice(0, 600);
    const direction = String((it && it.direction) || 'vi_to_zh').trim() === 'zh_to_vi' ? 'zh_to_vi' : 'vi_to_zh';
    const acceptedAnswers = Array.isArray(it && it.accepted_answers)
      ? it.accepted_answers.map(x => String(x || '').trim().slice(0, 400)).filter(Boolean).slice(0, 6)
      : [];
    const studentAnswer = String((it && it.student_answer) || '').trim().slice(0, 600);
    const maxPoints = Number(it && it.max_points);
    const safeMax = (Number.isFinite(maxPoints) && maxPoints > 0) ? maxPoints : 1;

    const itemObj = {
      idx,
      question_id: qid,
      prompt_text: promptText,
      direction,
      accepted_answers: acceptedAnswers,
      student_answer: studentAnswer,
      max_points: safeMax
    };
    itemObj.answer_hash = computeAnswerHash(itemObj);
    return itemObj;
  });

  // 1. Xác thực giáo viên/admin + đọc cache từ Supabase trong CÙNG 1 lần gọi RPC
  const cacheLookupPayload = cleanItems
    .filter(it => it.student_answer.length > 0 && it.question_id)
    .map(it => ({ question_id: it.question_id, answer_hash: it.answer_hash }));

  let cacheHitsMap = {};
  let cacheRpcAvailable = true;

  const cacheRes = await callSupabaseRpc(fetchImpl, supaUrl, supaAnonKey, jwt, 'get_ai_translation_cache', {
    p_source_scope: sourceScope,
    p_items: cacheLookupPayload
  });

  if (!cacheRes.ok) {
    const code = String((cacheRes.data && cacheRes.data.code) || '');
    const msg = String((cacheRes.data && cacheRes.data.message) || '');
    if (cacheRes.status === 401 || msg.includes('Yêu cầu đăng nhập')) {
      return jsonResponse({ error: 'Phiên đăng nhập đã hết hạn. Vui lòng tải lại trang và đăng nhập lại.' }, 401);
    }
    if (cacheRes.status === 403 || msg.includes('Chỉ giáo viên')) {
      return jsonResponse({ error: 'Chỉ giáo viên hoặc quản trị viên mới được sử dụng tính năng AI rà soát câu dịch.' }, 403);
    }
    if (code === 'PGRST202' || msg.includes('get_ai_translation_cache')) {
      // Fallback: kiểm tra quyền giáo viên bằng is_teacher_or_admin nếu chưa chạy Migration 53
      cacheRpcAvailable = false;
      const roleCheck = await callSupabaseRpc(fetchImpl, supaUrl, supaAnonKey, jwt, 'is_teacher_or_admin', {});
      if (!roleCheck.ok || roleCheck.data !== true) {
        return jsonResponse({ error: 'Chỉ giáo viên hoặc quản trị viên mới được sử dụng tính năng này.' }, 403);
      }
    } else {
      console.error('Supabase cache/auth error:', cacheRes.status, cacheRes.data);
      return jsonResponse({ error: 'Không xác thực được quyền giáo viên với hệ thống. Vui lòng thử lại.' }, 502);
    }
  } else {
    cacheHitsMap = (cacheRes.data && cacheRes.data.hits && typeof cacheRes.data.hits === 'object')
      ? cacheRes.data.hits
      : {};
  }

  // 2. Tách 3 nhóm: rỗng (0 token), trúng cache (0 token), cần gọi Gemini
  const resultsByIdx = new Map();
  const toCallGemini = [];
  let skippedEmpty = 0;
  let cacheHitsCount = 0;

  for (const item of cleanItems) {
    if (!item.student_answer) {
      skippedEmpty += 1;
      resultsByIdx.set(item.idx, {
        question_id: item.question_id,
        score_ratio: 0,
        suggested_points: 0,
        max_points: item.max_points,
        verdict: 'incorrect',
        reason_vi: 'Học viên chưa nhập câu dịch.',
        from_cache: false,
        skipped_empty: true
      });
      continue;
    }

    const cacheKey = `${item.question_id}:${item.answer_hash}`;
    const hit = cacheHitsMap[cacheKey];
    if (hit) {
      cacheHitsCount += 1;
      const ratio = quantizeScoreRatio(hit.score_ratio);
      resultsByIdx.set(item.idx, {
        question_id: item.question_id,
        score_ratio: ratio,
        suggested_points: computeSuggestedPoints(item.max_points, ratio, pointsMode),
        max_points: item.max_points,
        verdict: normalizeVerdict(hit.verdict, ratio),
        reason_vi: String(hit.reason_vi || '').trim() || 'Gợi ý từ bộ nhớ đệm AI.',
        from_cache: true,
        skipped_empty: false
      });
      continue;
    }

    toCallGemini.push(item);
  }

  let usage = null;

  // 3. Gom lô gọi Gemini 1 lần duy nhất cho toàn bộ câu chưa có cache
  if (toCallGemini.length > 0) {
    try {
      const aiRes = await callGeminiInteractions(fetchImpl, geminiKey, model, toCallGemini);
      usage = aiRes.usage;

      const byOneBasedIndex = new Map();
      aiRes.items.forEach(entry => {
        if (!entry || typeof entry !== 'object') return;
        const pos = parseInt(entry.i, 10);
        if (Number.isInteger(pos) && pos >= 1 && pos <= toCallGemini.length) {
          byOneBasedIndex.set(pos, entry);
        }
      });

      const cacheEntriesToSave = [];

      toCallGemini.forEach((item, bIdx) => {
        const entry = byOneBasedIndex.get(bIdx + 1) || aiRes.items[bIdx] || null;
        const ratio = entry ? quantizeScoreRatio(entry.r) : 0;
        const verdict = entry ? normalizeVerdict(entry.v, ratio) : 'incorrect';
        const reasonVi = (entry && typeof entry.n === 'string' && entry.n.trim())
          ? entry.n.trim().slice(0, 260)
          : 'Cần giáo viên kiểm tra thêm.';

        resultsByIdx.set(item.idx, {
          question_id: item.question_id,
          score_ratio: ratio,
          suggested_points: computeSuggestedPoints(item.max_points, ratio, pointsMode),
          max_points: item.max_points,
          verdict,
          reason_vi: reasonVi,
          from_cache: false,
          skipped_empty: false
        });

        if (item.question_id) {
          cacheEntriesToSave.push({
            question_id: item.question_id,
            answer_hash: item.answer_hash,
            score_ratio: ratio,
            verdict,
            reason_vi: reasonVi,
            model_name: model
          });
        }
      });

      // 4. Lưu vào cache Supabase (best-effort)
      if (cacheRpcAvailable && cacheEntriesToSave.length > 0) {
        try {
          await callSupabaseRpc(fetchImpl, supaUrl, supaAnonKey, jwt, 'upsert_ai_translation_cache', {
            p_source_scope: sourceScope,
            p_entries: cacheEntriesToSave
          });
        } catch (cacheWriteErr) {
          console.error('Không ghi được cache AI lên Supabase:', cacheWriteErr);
        }
      }
    } catch (aiErr) {
      console.error('Lỗi gọi Gemini chấm câu dịch:', aiErr);
      const status = Number(aiErr && aiErr.status) === 429 ? 429 : 502;
      const friendly = status === 429
        ? 'API AI đang tạm chạm giới hạn tần suất. Vui lòng đợi khoảng 30 giây rồi bấm Thử lại.'
        : 'Không kết nối được dịch vụ AI lúc này. Bạn vẫn có thể chấm tay bình thường hoặc bấm Thử lại.';
      return jsonResponse({ error: friendly }, status);
    }
  }

  const orderedResults = cleanItems.map(it => resultsByIdx.get(it.idx));

  return jsonResponse({
    results: orderedResults,
    model,
    cache_available: cacheRpcAvailable,
    stats: {
      total: cleanItems.length,
      cache_hits: cacheHitsCount,
      ai_called: toCallGemini.length,
      skipped_empty: skippedEmpty,
      usage
    }
  }, 200);
}

export async function POST(request) {
  try {
    return await handleGradeRequest(request);
  } catch (err) {
    console.error('Unhandled error in /api/ai-grade-translation:', err);
    return jsonResponse({
      error: 'Đã xảy ra lỗi không mong muốn khi gọi AI rà soát câu dịch. Vui lòng thử lại.'
    }, 500);
  }
}

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      'Allow': 'POST, OPTIONS',
      'Cache-Control': 'no-store'
    }
  });
}
