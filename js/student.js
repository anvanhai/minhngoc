/**
 * MODULE HỌC VIÊN (Student Portal Logic)
 * Quản lý tải Lớp học của tôi, Lộ trình bài học, Học từ vựng, Flashcard SRS, Quiz & Bài tập
 */

window.Student = (function () {
  const getDb = () => window.getDb();

  /**
   * Lấy thông tin Lớp học đang theo học (Active Class) của học sinh hiện tại
   */
  async function getActiveClass() {
    const db = getDb();
    if (!db) return null;

    const currentUser = await window.Auth.getCurrentUser();
    if (!currentUser || !currentUser.user) return null;

    const { data, error } = await db
      .from('enrollments')
      .select(`
        id,
        status,
        joined_at,
        class:classes (
          id,
          name,
          level,
          status,
          unlock_mode,
          current_lesson_order,
          start_date,
          curriculum:curriculums (
            id, title, code, level, description, total_lessons
          )
        )
      `)
      .eq('student_id', currentUser.user.id)
      .eq('status', 'active')
      .order('joined_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error('Lỗi lấy lớp học của học sinh:', error);
      throw error;
    }

    if (!data || !data.class) return null;

    return {
      enrollmentId: data.id,
      joinedAt: data.joined_at,
      ...data.class
    };
  }

  /**
   * Lấy lộ trình bài học (Roadmap) của lớp và trạng thái mở khóa của từng bài
   */
  async function getCurriculumRoadmap(classId, curriculumId, unlockMode = 'sequential', classCurrentLessonOrder = 1) {
    const db = getDb();
    if (!db) return [];

    const currentUser = await window.Auth.getCurrentUser();
    const studentId = currentUser ? currentUser.user.id : null;

    // 1. Lấy danh sách tất cả bài học của giáo trình
    const { data: lessons, error: lessonError } = await db
      .from('lessons')
      .select('*')
      .eq('curriculum_id', curriculumId)
      .order('order_index', { ascending: true });

    if (lessonError) throw lessonError;

    // 2. Lấy tiến độ học bài (Quiz + Từ vựng) & tiến độ Bài ôn cuối bài song song (không N+1)
    let progressMap = {};
    let reviewConfigMap = {};
    let reviewProgressMap = {};
    const lessonIds = (lessons || []).map(l => l.id).filter(Boolean);

    if (lessonIds.length > 0) {
      const queries = [
        db.from('lesson_reviews')
          .select('lesson_id, is_published, pass_score_percent, total_questions, title')
          .in('lesson_id', lessonIds)
          .eq('is_published', true)
      ];
      if (studentId) {
        queries.push(
          db.from('lesson_progress')
            .select('*')
            .eq('student_id', studentId)
            .eq('class_id', classId)
        );
        queries.push(
          db.from('lesson_review_progress')
            .select('lesson_id, is_completed, is_passed, best_score_percent, last_score_percent, attempts_count, first_completed_at, last_submitted_at, xp_awarded_total')
            .eq('student_id', studentId)
            .in('lesson_id', lessonIds)
        );
      }

      const results = await Promise.all(queries);
      const revCfgList = results[0] && !results[0].error ? (results[0].data || []) : [];
      revCfgList.forEach(rc => {
        if (rc && Number(rc.total_questions || 0) > 0) {
          reviewConfigMap[rc.lesson_id] = rc;
        }
      });

      if (studentId) {
        const progressList = results[1] && !results[1].error ? (results[1].data || []) : [];
        progressList.forEach(p => {
          progressMap[p.lesson_id] = p;
        });

        const revProgList = results[2] && !results[2].error ? (results[2].data || []) : [];
        revProgList.forEach(rp => {
          reviewProgressMap[rp.lesson_id] = rp;
        });
      }
    }

    // 3. Lấy danh sách bài được mở khóa thủ công bởi Admin (nếu có)
    let manualUnlockMap = {};
    const { data: manualUnlocks } = await db
      .from('class_lesson_unlocks')
      .select('lesson_id, is_unlocked')
      .eq('class_id', classId);

    (manualUnlocks || []).forEach(u => {
      manualUnlockMap[u.lesson_id] = u.is_unlocked;
    });

    // 4. Tính toán trạng thái mở khóa cho từng bài:
    // - Nếu manualUnlockMap[l.id] !== undefined: tôn trọng quyết định của Admin
    // - Nếu unlock_mode === 'all_open': Mở tất cả bài
    // - Nếu l.order_index <= classCurrentLessonOrder: Mở bài theo tiến độ chung của lớp
    // - Hoặc nếu bài trước đó đã hoàn thành (is_completed === true): Mở bài kế tiếp
    let previousCompleted = true; // Bài 1 mặc định luôn mở
    const roadmap = (lessons || []).map((l, index) => {
      const prog = progressMap[l.id] || null;
      const isCompleted = prog ? (prog.is_completed || false) : false;

      let isUnlocked = false;
      if (manualUnlockMap[l.id] !== undefined) {
        isUnlocked = manualUnlockMap[l.id];
      } else if (unlockMode === 'all_open') {
        isUnlocked = true;
      } else if (l.order_index <= classCurrentLessonOrder) {
        isUnlocked = true;
      } else if (previousCompleted) {
        isUnlocked = true;
      }

      previousCompleted = isCompleted;

      const revCfg = reviewConfigMap[l.id] || null;
      const revProg = reviewProgressMap[l.id] || null;
      const reviewSummary = {
        hasReview: Boolean(revCfg),
        passScorePercent: revCfg ? Number(revCfg.pass_score_percent ?? 60) : 60,
        totalQuestions: revCfg ? Number(revCfg.total_questions || 0) : 0,
        attemptsCount: revProg ? Number(revProg.attempts_count || 0) : 0,
        bestScorePercent: revProg ? Number(revProg.best_score_percent || 0) : 0,
        lastScorePercent: revProg ? Number(revProg.last_score_percent || 0) : 0,
        isPassed: revProg ? Boolean(revProg.is_passed) : false,
        lastSubmittedAt: revProg ? (revProg.last_submitted_at || null) : null
      };

      return {
        ...l,
        progress: prog,
        reviewSummary,
        isCompleted,
        isUnlocked,
        isCurrent: l.order_index === classCurrentLessonOrder
      };
    });

    return roadmap;
  }

  /**
   * Lấy danh sách từ vựng thuộc về một bài học, kèm mức độ ghi nhớ của học sinh
   */
  async function getLessonWords(lessonId) {
    const db = getDb();
    if (!db) return [];

    const currentUser = await window.Auth.getCurrentUser();
    const studentId = currentUser ? currentUser.user.id : null;

    // 1. Lấy các từ vựng gắn với bài học
    const { data: links, error } = await db
      .from('lesson_vocabularies')
      .select(`
        id,
        sort_order,
        vocabulary:vocabularies (
          id, hanzi, pinyin, meaning_vi, hsk_level, part_of_speech,
          example_hanzi, example_pinyin, example_vi, audio_url
        )
      `)
      .eq('lesson_id', lessonId)
      .order('sort_order', { ascending: true });

    if (error) throw error;
    if (!links || links.length === 0) return [];

    const vocabList = links.map(l => ({
      linkId: l.id,
      sortOrder: l.sort_order,
      ...l.vocabulary
    }));

    // 2. Lấy trạng thái SRS ghi nhớ của từng từ nếu đã học
    if (studentId) {
      const vocabIds = vocabList.map(v => v.id);
      const { data: wordProgs } = await db
        .from('word_progress')
        .select('*')
        .eq('student_id', studentId)
        .in('vocabulary_id', vocabIds);

      const wordProgMap = {};
      (wordProgs || []).forEach(wp => {
        wordProgMap[wp.vocabulary_id] = wp;
      });

      return vocabList.map(v => ({
        ...v,
        masteryLevel: wordProgMap[v.id] ? wordProgMap[v.id].mastery_level : 0,
        correctCount: wordProgMap[v.id] ? wordProgMap[v.id].correct_count : 0
      }));
    }

    return vocabList;
  }

  /**
   * Cập nhật đánh giá Flashcard SRS cho 1 từ vựng (+2 XP nếu lần đầu đạt thuộc/nhớ)
   */
  async function recordWordReview(vocabId, level, classId = null) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const payload = {
      p_vocab_id: vocabId,
      p_level: level
    };
    if (classId) {
      payload.p_class_id = classId;
    }

    let { data, error } = await db.rpc('record_word_review', payload);

    // Fallback nếu DB chưa chạy Migration 25 (chữ ký 2 tham số cũ)
    if (error && (error.code === 'PGRST202' || (error.message && error.message.includes('Could not find the function')))) {
      const retry = await db.rpc('record_word_review', {
        p_vocab_id: vocabId,
        p_level: level
      });
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      console.error('Lỗi ghi nhận đánh giá từ vựng SRS:', error);
      throw error;
    }

    return data || { success: true, xp_awarded: 0 };
  }

  /**
   * Cập nhật tiến độ học từ của bài học (+10 XP khi hoàn thành đủ từ mới của bài lần đầu)
   */
  async function recordLessonVocabProgress(classId, lessonId, learnedCount, totalWords) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('record_lesson_vocab_progress', {
      p_class_id: classId || null,
      p_lesson_id: lessonId,
      p_learned_count: learnedCount,
      p_total_words: totalWords
    });

    if (error) {
      console.error('Lỗi ghi nhận tiến độ học bài:', error);
      throw error;
    }

    return data || { success: true, xp_awarded: 0 };
  }

  /**
   * Nộp bài kiểm tra cuối bài và nhận XP thưởng qua hàm SQL RPC bảo mật
   */
  async function submitQuizAttempt(classId, lessonId, correctCount, totalQuestions) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('submit_quiz_attempt', {
      p_class_id: classId,
      p_lesson_id: lessonId,
      p_correct_count: correctCount,
      p_total_questions: totalQuestions
    });

    if (error) {
      console.error('Lỗi nộp bài kiểm tra:', error);
      throw error;
    }

    return data;
  }

  async function enrichAssignmentsWithRecordingFeedback(db, assignments, studentId) {
    if (!db || !studentId || !Array.isArray(assignments) || assignments.length === 0) {
      return assignments || [];
    }
    const assignIds = assignments.map(a => a && a.id).filter(Boolean);
    if (assignIds.length === 0) return assignments;

    let recByAssign = new Map();
    let feedbackAudiosBySubId = new Map();
    try {
      let recRows = null;
      let recErr = null;
      const fullRecRes = await db
        .from('recording_submissions')
        .select('id, assignment_id, status, score, raw_score, is_late, late_penalty_percent, supplement_count, last_supplement_at, audio_url, teacher_comment, teacher_audio_url, teacher_audio_mime, teacher_audio_duration, graded_at, created_at')
        .eq('student_id', studentId)
        .in('assignment_id', assignIds)
        .order('created_at', { ascending: false });
      recRows = fullRecRes.data;
      recErr = fullRecRes.error;
      if (recErr && (String(recErr.code || '') === '42703' || String(recErr.message || '').includes('raw_score') || String(recErr.message || '').includes('supplement_count'))) {
        const fbRecRes = await db
          .from('recording_submissions')
          .select('id, assignment_id, status, score, audio_url, teacher_comment, teacher_audio_url, teacher_audio_mime, teacher_audio_duration, graded_at, created_at')
          .eq('student_id', studentId)
          .in('assignment_id', assignIds)
          .order('created_at', { ascending: false });
        recRows = fbRecRes.data;
        recErr = fbRecRes.error;
      }

      if (recErr) {
        console.warn('Không thể tải bổ sung recording_submissions cho học viên:', recErr);
      } else if (Array.isArray(recRows)) {
        const recIds = [];
        recRows.forEach(r => {
          if (!r || !r.assignment_id) return;
          if (r.id && !recIds.includes(r.id)) recIds.push(r.id);
          const prev = recByAssign.get(r.assignment_id);
          if (!prev || (prev.status !== 'graded' && r.status === 'graded')) {
            recByAssign.set(r.assignment_id, r);
          }
        });

        // Tải danh sách nhiều file nhận xét giọng nói (bảng recording_feedback_audios) theo 1 truy vấn batch
        if (recIds.length > 0) {
          try {
            const { data: fbAudioRows, error: fbAudioErr } = await db
              .from('recording_feedback_audios')
              .select('id, submission_id, position, storage_path, mime_type, duration_seconds, label')
              .in('submission_id', recIds)
              .order('position', { ascending: true });
            if (!fbAudioErr && Array.isArray(fbAudioRows)) {
              fbAudioRows.forEach(row => {
                if (!row || !row.submission_id || !row.storage_path) return;
                if (!feedbackAudiosBySubId.has(row.submission_id)) {
                  feedbackAudiosBySubId.set(row.submission_id, []);
                }
                feedbackAudiosBySubId.get(row.submission_id).push({
                  id: row.id,
                  position: Number(row.position || 1),
                  storage_path: String(row.storage_path).trim(),
                  mime_type: (row.mime_type && String(row.mime_type).trim()) ? String(row.mime_type).trim() : 'audio/webm',
                  duration_seconds: Math.max(0, Math.round(Number(row.duration_seconds || 0))),
                  label: row.label ? String(row.label).trim() : ''
                });
              });
            }
          } catch (_) {
            // Bỏ qua êm nếu bảng recording_feedback_audios chưa được chạy migration
          }
        }
      }
    } catch (e) {
      console.warn('Lỗi enrichAssignmentsWithRecordingFeedback:', e);
    }

    return assignments.map(a => {
      const rec = recByAssign.get(a.id) || null;
      const baseSub = a.submission ? { ...a.submission } : null;
      if (!baseSub && !rec) return a;

      const merged = baseSub ? baseSub : {
        id: rec.id,
        student_id: studentId,
        status: rec.status || 'submitted',
        completed_at: rec.created_at,
        score: rec.score,
        audio_url: rec.audio_url || null,
        teacher_comment: rec.teacher_comment || null,
        teacher_audio_url: rec.teacher_audio_url || null,
        graded_at: rec.graded_at || null
      };

      if (rec) {
        merged.recording_id = rec.id;
        merged.audio_url = merged.audio_url || rec.audio_url || null;
        merged.is_late = Boolean(merged.is_late || rec.is_late);
        merged.late_penalty_percent = Number(rec.late_penalty_percent || merged.late_penalty_percent || (merged.is_late ? 50 : 0));
        if (rec.raw_score !== null && rec.raw_score !== undefined) {
          merged.raw_score = rec.raw_score;
        }
        merged.supplement_count = Number(rec.supplement_count || 0);
        merged.last_supplement_at = rec.last_supplement_at || null;
        merged.teacher_comment = (merged.teacher_comment && String(merged.teacher_comment).trim())
          ? merged.teacher_comment
          : (rec.teacher_comment || null);
        merged.teacher_audio_url = (merged.teacher_audio_url && String(merged.teacher_audio_url).trim())
          ? merged.teacher_audio_url
          : (rec.teacher_audio_url || null);
        merged.teacher_audio_mime = (merged.teacher_audio_mime && String(merged.teacher_audio_mime).trim())
          ? merged.teacher_audio_mime
          : (rec.teacher_audio_mime || 'audio/webm');
        merged.teacher_audio_duration = Number(merged.teacher_audio_duration || rec.teacher_audio_duration || 0);
        if (rec.status === 'graded') {
          merged.status = 'graded';
          if (rec.score !== null && rec.score !== undefined) merged.score = rec.score;
          merged.graded_at = merged.graded_at || rec.graded_at || null;
        } else if (rec.status === 'submitted' && merged.supplement_count > 0) {
          merged.status = merged.is_late ? 'late' : 'submitted';
        }
      }

      const subAudioRows = rec ? (feedbackAudiosBySubId.get(rec.id) || []) : [];
      merged.feedback_audios = window.normalizeFeedbackAudiosList(
        subAudioRows,
        merged.teacher_audio_url,
        merged.teacher_audio_mime,
        merged.teacher_audio_duration
      );

      const nextStatus = merged.status || a.userStatus;
      return {
        ...a,
        submission: merged,
        userStatus: nextStatus
      };
    });
  }

  /**
   * Lấy danh sách bài tập được giao cho lớp của học sinh kèm trạng thái nộp bài
   */
  async function getClassAssignments(classId) {
    const db = getDb();
    if (!db) return [];

    const currentUser = await window.Auth.getCurrentUser();
    const studentId = currentUser ? currentUser.user.id : null;

    let { data: assignments, error } = await db
      .from('assignments')
      .select(`
        *,
        lesson:lessons (
          id, order_index, title_zh, title_vi
        ),
        submissions:assignment_submissions (
          id, student_id, status, completed_at, score, raw_score, is_late, late_penalty_percent, audio_url, teacher_comment, teacher_audio_url, graded_at
        )
      `)
      .eq('class_id', classId)
      .order('due_date', { ascending: true });

    if (error && (String(error.code || '') === '42703' || String(error.message || '').includes('raw_score') || String(error.message || '').includes('is_late'))) {
      const fbRes = await db
        .from('assignments')
        .select(`
          *,
          lesson:lessons (
            id, order_index, title_zh, title_vi
          ),
          submissions:assignment_submissions (
            id, student_id, status, completed_at, score, audio_url, teacher_comment, teacher_audio_url, graded_at
          )
        `)
        .eq('class_id', classId)
        .order('due_date', { ascending: true });
      assignments = fbRes.data;
      error = fbRes.error;
    }

    if (error) throw error;

    const mapped = (assignments || []).map(a => {
      const mySub = (a.submissions || []).find(s => s.student_id === studentId);
      const isPastDue = a.due_date ? (new Date() > new Date(a.due_date)) : false;

      let status = 'pending';
      if (mySub) {
        status = mySub.status;
      } else if (isPastDue) {
        status = 'overdue';
      }

      return {
        ...a,
        submission: mySub || null,
        userStatus: status,
        isPastDue
      };
    });

    return enrichAssignmentsWithRecordingFeedback(db, mapped, studentId);
  }

  /**
   * Lấy danh sách bài tập gắn với một bài học (cả bài tập cấp giáo trình và bài tập lớp)
   */
  async function getLessonAssignments(lessonId, classId = null) {
    const db = getDb();
    if (!db || !lessonId) return [];

    const currentUser = await window.Auth.getCurrentUser();
    const studentId = currentUser ? currentUser.user.id : null;

    const buildLessonAssignQuery = (includeLateCols) => {
      const subCols = includeLateCols
        ? 'id, student_id, status, completed_at, score, raw_score, is_late, late_penalty_percent, audio_url, teacher_comment, teacher_audio_url, graded_at'
        : 'id, student_id, status, completed_at, score, audio_url, teacher_comment, teacher_audio_url, graded_at';
      let q = db
        .from('assignments')
        .select(`
          *,
          lesson:lessons (
            id, order_index, title_zh, title_vi
          ),
          submissions:assignment_submissions (
            ${subCols}
          )
        `)
        .eq('lesson_id', lessonId);

      if (classId) {
        q = q.or(`class_id.eq.${classId},class_id.is.null`);
      }

      return q
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true });
    };

    let { data: assignments, error } = await buildLessonAssignQuery(true);
    if (error && (String(error.code || '') === '42703' || String(error.message || '').includes('raw_score') || String(error.message || '').includes('is_late'))) {
      const fbRes = await buildLessonAssignQuery(false);
      assignments = fbRes.data;
      error = fbRes.error;
    }

    if (error) {
      console.warn('Lỗi tải bài tập bài học:', error);
      return [];
    }

    const mapped = (assignments || []).map(a => {
      const mySub = (a.submissions || []).find(s => s.student_id === studentId);
      const isPastDue = a.due_date ? (new Date() > new Date(a.due_date)) : false;

      let status = 'pending';
      if (mySub) {
        status = mySub.status;
      } else if (isPastDue) {
        status = 'overdue';
      }

      return {
        ...a,
        submission: mySub || null,
        userStatus: status,
        isPastDue
      };
    });

    return enrichAssignmentsWithRecordingFeedback(db, mapped, studentId);
  }

  /**
   * Hoàn thành bài tập từ vựng thường
   */
  async function completeAssignment(assignmentId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('complete_assignment', {
      p_assignment_id: assignmentId
    });

    if (error) throw error;
    return data;
  }

  /**
   * Nộp bài tập Nghe hiểu (server-side chấm điểm trắc nghiệm)
   */
  async function submitListeningAssignment(assignmentId, answers) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('submit_listening_assignment', {
      p_assignment_id: assignmentId,
      p_answers: answers
    });

    if (error) throw error;
    return data;
  }

  // Bài tập tự soạn (Custom Assignments) — toàn bộ đáp án & chấm điểm chạy ở server RPC
  async function getCustomAssignmentSession(assignmentId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('get_custom_assignment_session', {
      p_assignment_id: assignmentId
    });
    if (error) throw error;
    return data;
  }

  async function startOrResumeCustomAttempt(assignmentId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('start_or_resume_custom_attempt', {
      p_assignment_id: assignmentId
    });
    if (error) throw error;
    return data;
  }

  async function saveCustomAttemptDraft(attemptId, draftAnswers) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('save_custom_attempt_draft', {
      p_attempt_id: attemptId,
      p_draft_answers: draftAnswers || {}
    });
    if (error) throw error;
    return data;
  }

  async function checkCustomQuestionImmediate(attemptId, questionId, responsePayload) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('check_custom_question_immediate', {
      p_attempt_id: attemptId,
      p_question_id: questionId,
      p_response: responsePayload || {}
    });
    if (error) throw error;
    return data;
  }

  async function submitCustomAssignmentAttempt(attemptId, answers = null) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('submit_assignment_attempt', {
      p_attempt_id: attemptId,
      p_answers: answers
    });
    if (error) throw error;
    return data;
  }

  async function getCustomAttemptResult(attemptId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('get_custom_attempt_result', {
      p_attempt_id: attemptId
    });
    if (error) throw error;
    return data;
  }

  const studentDictationAudioCache = new Map();

  async function registerDictationPlay(attemptId, questionId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('register_dictation_play', {
      p_attempt_id: attemptId,
      p_question_id: questionId
    });
    if (error) throw error;
    return data;
  }

  async function getDictationAudioSignedUrlMeta(audioPath, { forceRefresh = false, ttlSec = 180 } = {}) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const cleanPath = String(audioPath || '').trim();
    if (!cleanPath) {
      const e = new Error('Câu hỏi chưa có file âm thanh.');
      e.httpStatus = 404;
      throw e;
    }

    const helper = window.CustomAssignmentShared && window.CustomAssignmentShared.DictationAudioHelper;
    const effectiveTtl = Math.max(5, parseInt(ttlSec, 10) || 180);

    if (!forceRefresh && studentDictationAudioCache.has(cleanPath)) {
      const cached = studentDictationAudioCache.get(cleanPath);
      const stale = helper
        ? helper.shouldProactivelyRefresh(cached.createdAt, cached.ttlSec)
        : (!cached || !cached.expiresAt || cached.expiresAt <= Date.now() + 20000);
      if (cached && cached.url && !stale) {
        return cached;
      }
    }

    let meta;
    if (helper && typeof helper.createFreshSignedUrl === 'function') {
      meta = await helper.createFreshSignedUrl(db, 'dictation-audio', cleanPath, { ttlSec: effectiveTtl });
    } else {
      const { data, error } = await db.storage
        .from('dictation-audio')
        .createSignedUrl(cleanPath, effectiveTtl);
      if (error || !data || !data.signedUrl) {
        throw (error || new Error('Không tạo được liên kết phát âm thanh.'));
      }
      const createdAt = Date.now();
      meta = {
        url: data.signedUrl,
        createdAt,
        expiresAt: createdAt + effectiveTtl * 1000,
        ttlSec: effectiveTtl
      };
    }

    studentDictationAudioCache.set(cleanPath, meta);
    return meta;
  }

  async function getDictationAudioSignedUrl(audioPath, opts = {}) {
    const meta = await getDictationAudioSignedUrlMeta(audioPath, opts);
    return meta ? meta.url : '';
  }

  /**
   * Tải file ghi âm của học sinh lên Supabase Storage bucket 'recordings'
   * @param {Blob} audioBlob
   * @param {string} studentId
   * @param {string} [customSuffix] - Hậu tố định danh bản ghi (ví dụ: take_1, take_2)
   */
  async function uploadRecordingAudio(audioBlob, studentId, customSuffix = '') {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const mime = audioBlob.type || 'audio/webm';
    let ext = 'webm';
    if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')) ext = 'mp4';
    else if (mime.includes('wav')) ext = 'wav';
    else if (mime.includes('ogg')) ext = 'ogg';
    else if (mime.includes('mpeg') || mime.includes('mp3')) ext = 'mp3';

    const suffix = customSuffix ? `_${customSuffix}` : '_recording';
    const fileName = `${studentId}/${Date.now()}${suffix}.${ext}`;

    const { data, error } = await db.storage
      .from('recordings')
      .upload(fileName, audioBlob, {
        contentType: mime,
        upsert: true
      });

    if (error) throw error;
    const finalPath = (data && (data.path || data.Key || data.fullPath)) ? (data.path || data.Key || data.fullPath) : fileName;
    return {
      path: finalPath,
      mime_type: mime,
      extension: ext,
      toString() { return finalPath; }
    };
  }

  /**
   * Nộp bài tập Nói & Ghi âm (hỗ trợ nhiều bản ghi âm con - takes và chế độ nộp bù 'append')
   * @param {string} assignmentId
   * @param {string} audioUrl - Đường dẫn bản ghi chính (hoặc bản ghi đầu tiên)
   * @param {Array<Object>} [recordings] - Danh sách các bản ghi [{position, storage_path, mime_type, duration_seconds}]
   * @param {{ mode?: 'replace'|'append' }} [options]
   */
  async function submitSpeakingAssignment(assignmentId, audioUrl, recordings = null, options = {}) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    let normalizedRecordings = null;
    let mainAudioUrl = (typeof audioUrl === 'string') ? audioUrl.trim() : '';

    if (recordings && Array.isArray(recordings) && recordings.length > 0) {
      normalizedRecordings = recordings.map((rec, idx) => {
        const path = (rec.storage_path || rec.path || (typeof rec === 'string' ? rec : '') || '').toString().trim();
        return {
          position: typeof rec.position === 'number' ? rec.position : (idx + 1),
          storage_path: path,
          mime_type: rec.mime_type || rec.mimeType || 'audio/webm',
          duration_seconds: typeof rec.duration_seconds === 'number' ? rec.duration_seconds : (rec.durationSeconds || 0)
        };
      }).filter(r => !!r.storage_path);

      if (!mainAudioUrl && normalizedRecordings.length > 0) {
        mainAudioUrl = normalizedRecordings[0].storage_path;
      }
    }

    if (!mainAudioUrl && normalizedRecordings && normalizedRecordings.length > 0) {
      mainAudioUrl = normalizedRecordings[0].storage_path;
    }

    const payload = {
      p_assignment_id: assignmentId,
      p_audio_url: mainAudioUrl
    };
    if (normalizedRecordings && normalizedRecordings.length > 0) {
      payload.p_recordings = normalizedRecordings;
    }
    const mode = (options && options.mode === 'append') ? 'append' : 'replace';
    if (mode === 'append') {
      payload.p_mode = 'append';
    }

    const { data, error } = await db.rpc('submit_speaking_assignment', payload);

    if (error) throw error;
    return data;
  }

  /**
   * Lấy danh sách các bản ghi âm con (takes) của một bài nộp
   * @param {string} submissionId - ID của bản ghi trong recording_submissions
   */
  async function getSubmissionRecordings(submissionId) {
    const db = getDb();
    if (!db || !submissionId) return [];

    try {
      const { data, error } = await db
        .from('submission_recordings')
        .select('*')
        .eq('submission_id', submissionId)
        .order('position', { ascending: true });

      if (error) {
        console.warn('Lỗi lấy danh sách bản ghi con:', error);
        return [];
      }
      return data || [];
    } catch (e) {
      console.warn('Lỗi getSubmissionRecordings:', e);
      return [];
    }
  }

  /**
   * Lấy signed URL nghe file ghi âm
   */
  async function getRecordingPlayUrl(audioPath) {
    const db = getDb();
    if (!db || !audioPath) return '';

    if (audioPath.startsWith('http://') || audioPath.startsWith('https://')) {
      return audioPath;
    }

    const { data, error } = await db.storage
      .from('recordings')
      .createSignedUrl(audioPath, 3600);

    if (error || !data) {
      const { data: pubData } = db.storage.from('recordings').getPublicUrl(audioPath);
      return pubData ? pubData.publicUrl : audioPath;
    }
    return data.signedUrl;
  }

  async function getRecordingPlayUrlStrict(audioPath) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối.');
    if (!audioPath) throw new Error('Thiếu đường dẫn tệp ghi âm.');
    if (audioPath.startsWith('http://') || audioPath.startsWith('https://')) {
      return audioPath;
    }
    const { data, error } = await db.storage
      .from('recordings')
      .createSignedUrl(audioPath, 3600);
    if (error || !data || !data.signedUrl) {
      throw (error || new Error('Không tạo được liên kết nghe tệp ghi âm (có thể không đủ quyền đọc).'));
    }
    return data.signedUrl;
  }

  /**
   * Lấy Bảng xếp hạng riêng của lớp theo chu kỳ (Hôm nay / Tuần này / Tháng này / Tổng kỳ)
   * @param {string} classId
   * @param {string} period - 'today' | 'week' | 'month' | 'all'
   */
  async function getClassLeaderboard(classId, period = 'week') {
    const db = getDb();
    if (!db) return [];

    const { data, error } = await db.rpc('get_class_leaderboard', {
      p_class_id: classId,
      p_period: period
    });

    if (error) {
      console.error('Lỗi lấy bảng xếp hạng:', error);
      throw error;
    }

    return data || [];
  }

  /**
   * Tự động tính toán và cập nhật Streak ngày học liên tục khi mở app
   */
  async function updateDailyStreak() {
    const db = getDb();
    if (!db) return null;

    try {
      const { data, error } = await db.rpc('update_student_streak');
      if (error) {
        console.warn('Lỗi cập nhật streak:', error);
        return null;
      }
      return data;
    } catch (e) {
      console.warn('Lỗi RPC streak:', e);
      return null;
    }
  }

  /**
   * Lấy lịch sử các lớp học mà học sinh từng tham gia (HSK1, HSK2...)
   */
  async function getEnrollmentHistory() {
    const db = getDb();
    if (!db) return [];

    const { data, error } = await db.rpc('get_student_enrollment_history');
    if (error) {
      console.error('Lỗi lấy lịch sử học tập:', error);
      return [];
    }
    return data || [];
  }

  /**
   * Lấy danh sách slide bài giảng của một bài học
   */
  async function getLessonSlides(lessonId) {
    const db = getDb();
    if (!db) return [];
    const { data, error } = await db
      .from('lesson_slides')
      .select('*')
      .eq('lesson_id', lessonId)
      .order('sort_order', { ascending: true });
    if (error) {
      console.error('Lỗi tải slide bài học:', error);
      return [];
    }
    return data || [];
  }

  /**
   * Lấy signed URL xem hoặc tải slide bài giảng
   */
  async function getSlideViewUrl(filePath) {
    const db = getDb();
    if (!db || !filePath) return '';
    if (filePath.startsWith('http://') || filePath.startsWith('https://')) return filePath;
    const { data, error } = await db.storage
      .from('lesson-slides')
      .createSignedUrl(filePath, 3600);
    if (error || !data) {
      const { data: pubData } = db.storage.from('lesson-slides').getPublicUrl(filePath);
      return pubData ? pubData.publicUrl : filePath;
    }
    return data.signedUrl;
  }

  /**
   * Phần A - Kho từ vựng cho học viên: bộ lọc, phân trang server & luyện thêm
   */
  async function getStudentVocabFilterOptions() {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_student_vocab_filter_options');
    if (error) throw error;
    return data || { today_vn: null, daily_new_limit: 20, daily_new_used: 0, daily_new_remaining: 20, hsk_levels: [], parts_of_speech: [], lessons: [], counts: {} };
  }

  async function getStudentVocabWarehousePage({
    hskLevel = null,
    partOfSpeech = null,
    lessonId = null,
    quickFilter = 'all',
    search = '',
    sortBy = 'sort_order',
    page = 1,
    limit = 30
  } = {}) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const parsedHsk = (hskLevel && hskLevel !== 'all') ? parseInt(hskLevel, 10) : null;
    const { data, error } = await db.rpc('get_student_vocab_warehouse_page', {
      p_hsk_level: Number.isFinite(parsedHsk) ? parsedHsk : null,
      p_part_of_speech: (partOfSpeech && partOfSpeech !== 'all') ? partOfSpeech : null,
      p_lesson_id: lessonId || null,
      p_quick_filter: quickFilter || 'all',
      p_search: (search || '').trim(),
      p_sort_by: sortBy || 'sort_order',
      p_page: Math.max(1, parseInt(page, 10) || 1),
      p_limit: Math.min(60, Math.max(1, parseInt(limit, 10) || 30))
    });
    if (error) throw error;
    return data || { today_vn: null, page: 1, limit: 30, total: 0, total_pages: 1, items: [] };
  }

  async function getStudentVocabFilteredIds({
    hskLevel = null,
    partOfSpeech = null,
    lessonId = null,
    quickFilter = 'all',
    search = '',
    sortBy = 'sort_order',
    maxSelect = 100
  } = {}) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const parsedHsk = (hskLevel && hskLevel !== 'all') ? parseInt(hskLevel, 10) : null;
    const { data, error } = await db.rpc('get_student_vocab_filtered_ids', {
      p_hsk_level: Number.isFinite(parsedHsk) ? parsedHsk : null,
      p_part_of_speech: (partOfSpeech && partOfSpeech !== 'all') ? partOfSpeech : null,
      p_lesson_id: lessonId || null,
      p_quick_filter: quickFilter || 'all',
      p_search: (search || '').trim(),
      p_sort_by: sortBy || 'sort_order',
      p_max_select: Math.min(100, Math.max(1, parseInt(maxSelect, 10) || 100))
    });
    if (error) throw error;
    return data || { total_matched: 0, cap: 100, ids: [] };
  }

  async function getStudentVocabPracticeBatch(vocabIds = []) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const cleanIds = Array.from(new Set((Array.isArray(vocabIds) ? vocabIds : []).filter(Boolean))).slice(0, 100);
    const { data, error } = await db.rpc('get_student_vocab_practice_batch', {
      p_vocab_ids: cleanIds
    });
    if (error) throw error;
    return data || { today_vn: null, daily_new_limit: 20, daily_new_used: 0, daily_new_remaining: 20, cards: [], distractor_pool: [] };
  }

  async function submitExtraPracticeNewWord(vocabId, level = 2, classId = null) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('submit_extra_practice_new_word', {
      p_vocab_id: vocabId,
      p_level: level,
      p_class_id: classId || null
    });
    if (error) throw error;
    return data;
  }

  /**
   * Lấy tóm tắt từ cần ôn tập hôm nay (gộp từ bài học + thẻ Tự học, tính theo ngày VN)
   */
  async function getSrsDueSummary(classId = null) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_srs_due_summary', {
      p_class_id: classId || null
    });
    if (error) throw error;
    return data || { today_vn: null, session_limit: 50, total_due: 0, lesson_due_count: 0, self_study_due_count: 0, groups: [], upcoming: {} };
  }

  /**
   * Lấy danh sách tối đa 50 thẻ đến hạn ôn cho phiên học SRS
   */
  async function getSrsDueCards(limit = 50, classId = null) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_srs_due_cards', {
      p_limit: limit,
      p_class_id: classId || null
    });
    if (error) throw error;
    return data || { today_vn: null, session_limit: 50, total_due: 0, cards: [] };
  }

  /**
   * Gửi kết quả ôn tập 1 thẻ lên server (không cộng XP mới, trả về lịch hẹn tiếp theo)
   */
  async function submitSrsReview(itemType, itemId, rating, isSessionRetry = false) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('submit_srs_review', {
      p_item_type: itemType,
      p_item_id: itemId,
      p_rating: rating,
      p_is_session_retry: Boolean(isSessionRetry)
    });
    if (error) throw error;
    return data;
  }

  /**
   * Lấy lịch ôn sắp tới theo ngày giờ Việt Nam
   */
  async function getSrsUpcomingSummary() {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_srs_upcoming_summary');
    if (error) throw error;
    return data || { today_vn: null, tomorrow_count: 0, in_3_days_count: 0, total_upcoming: 0, buckets: [] };
  }

  /**
   * Lấy danh sách bộ thẻ Tự học đang bật của lớp học viên đang tham gia
   */
  async function getStudentSelfStudyDecks() {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_student_self_study_decks');
    if (error) throw error;
    return data || { today_vn: null, decks: [] };
  }

  /**
   * Lấy toàn bộ thẻ thuộc một bộ Tự học đang bật của lớp mình
   */
  async function getStudentSelfStudyDeckCards(deckId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_student_self_study_deck_cards', {
      p_deck_id: deckId
    });
    if (error) throw error;
    return data;
  }

  /**
   * Ghi nhận học xong 1 thẻ Tự học và đưa vào lịch ôn SRS (bậc đầu 1 ngày)
   */
  async function submitSelfStudyCard(cardId, rating = 3) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('submit_self_study_learning_card', {
      p_card_id: cardId,
      p_rating: rating
    });
    if (error) throw error;
    return data;
  }

  /**
   * Cập nhật huy hiệu số từ cần ôn trên tất cả thanh menu trang học viên
   */
  function updateNavbarDueBadge(count) {
    const safeCount = Math.max(0, parseInt(count, 10) || 0);
    const label = safeCount > 99 ? '99+' : String(safeCount);
    document.querySelectorAll('.nav-due-badge').forEach(badge => {
      if (safeCount > 0) {
        badge.textContent = label;
        badge.style.display = 'inline-flex';
        badge.setAttribute('aria-label', `${safeCount} từ cần ôn hôm nay`);
      } else {
        badge.textContent = '0';
        badge.style.display = 'none';
      }
    });

    const lessonPill = document.getElementById('lesson-due-pill');
    if (lessonPill) {
      if (safeCount > 0) {
        lessonPill.textContent = `🧠 Ôn (${label})`;
        lessonPill.style.display = 'inline-flex';
      } else {
        lessonPill.style.display = 'none';
      }
    }
  }

  /**
   * Hiển thị thông báo nhắc ôn nhẹ (không chặn thao tác) đúng 1 lần trong ngày (giờ VN từ server)
   */
  function maybeShowDailyReviewBanner(userId, todayVn, totalDue) {
    const due = Math.max(0, parseInt(totalDue, 10) || 0);
    if (!userId || !todayVn || due <= 0) return;

    // Không tự làm phiền khi học viên đang ở ngay trang ôn tập
    const pathLower = (window.location.pathname || '').toLowerCase();
    if (pathLower.endsWith('/review.html') || pathLower === 'review.html') return;

    const storageKey = `minhngoc_srs_daily_notice_${userId}_${todayVn}`;
    try {
      if (localStorage.getItem(storageKey) === '1') return;
      localStorage.setItem(storageKey, '1');
    } catch (e) {}

    if (document.getElementById('srs-daily-toast')) return;

    const toast = document.createElement('div');
    toast.id = 'srs-daily-toast';
    toast.className = 'srs-daily-toast';
    toast.setAttribute('role', 'status');

    const textWrap = document.createElement('div');
    textWrap.className = 'srs-daily-toast-text';

    const titleEl = document.createElement('div');
    titleEl.className = 'srs-daily-toast-title';
    titleEl.textContent = `🧠 Hôm nay bạn có ${due} từ cần ôn tập`;

    const subEl = document.createElement('div');
    subEl.className = 'srs-daily-toast-sub';
    subEl.textContent = 'Ôn nhanh vài phút để giữ trí nhớ lâu hơn.';

    textWrap.appendChild(titleEl);
    textWrap.appendChild(subEl);

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'srs-daily-toast-actions';

    const goBtn = document.createElement('a');
    goBtn.href = 'review.html';
    goBtn.className = 'btn btn-primary btn-sm';
    goBtn.style.cssText = 'height: 32px; padding: 0 12px; font-size: 12px; white-space: nowrap;';
    goBtn.textContent = 'Ôn ngay';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'srs-daily-toast-close';
    closeBtn.setAttribute('aria-label', 'Đóng thông báo');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    });

    actionsWrap.appendChild(goBtn);
    actionsWrap.appendChild(closeBtn);
    toast.appendChild(textWrap);
    toast.appendChild(actionsWrap);

    document.body.appendChild(toast);
  }

  /**
   * Nạp số từ cần ôn lên menu ở mọi trang học viên và hiện nhắc nhẹ lần đầu trong ngày
   */
  async function initReviewNavAndReminder({ dueSummary = null, showToast = true, classId = null } = {}) {
    try {
      const currentUser = await window.Auth.getCurrentUser();
      if (!currentUser || !currentUser.user) return null;

      const summary = dueSummary || await getSrsDueSummary(classId);
      const totalDue = Number(summary && summary.total_due ? summary.total_due : 0);
      updateNavbarDueBadge(totalDue);

    if (showToast && summary && summary.today_vn) {
      maybeShowDailyReviewBanner(currentUser.user.id, summary.today_vn, totalDue);
    }
    return summary;
  } catch (e) {
    console.warn('Chưa tải được thống kê ôn tập SRS trên menu:', e);
    return null;
  }
}

  // ===========================================================================
  // THỐNG KÊ THỜI GIAN HỌC THỰC TẾ (PHẦN B)
  // ===========================================================================

  async function logStudyTime(sessionId, activityType) {
    const db = getDb();
    if (!db) return null;
    const { data, error } = await db.rpc('log_study_time', {
      p_session_id: sessionId,
      p_activity: activityType
    });
    if (error) throw error;
    return data;
  }

  async function getStudentStudyTimeSummary() {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_student_study_time_summary');
    if (error) throw error;
    return data;
  }

  async function dismissWeeklyStudyRecap(weekStart = null) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('dismiss_weekly_study_recap', {
      p_week_start: weekStart || null
    });
    if (error) throw error;
    return data;
  }

  // ===========================================================================
  // BÀI ÔN CUỐI BÀI HỌC (TAB 5 - TÁCH BIỆT HOÀN TOÀN KHỎI ASSIGNMENTS)
  // ===========================================================================
  const studentReviewAudioCache = new Map();

  async function getStudentLessonReview(lessonId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_student_lesson_review', {
      p_lesson_id: lessonId
    });
    if (error) throw error;
    return data || { available: false, review: null, questions: [], progress: null };
  }

  async function checkLessonReviewQuestion(lessonId, questionId, response = {}) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('check_lesson_review_question', {
      p_lesson_id: lessonId,
      p_question_id: questionId,
      p_response: response || {}
    });
    if (error) throw error;
    return data;
  }

  async function submitLessonReview(lessonId, answers = {}, options = {}) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const clientSubmissionId = options && options.clientSubmissionId ? String(options.clientSubmissionId) : null;
    const timeoutMs = Math.max(3000, Number(options && options.timeoutMs) || 10000);

    const invokeRpc = async () => {
      const params = {
        p_lesson_id: lessonId,
        p_answers: answers || {}
      };
      if (clientSubmissionId) {
        params.p_client_submission_id = clientSubmissionId;
      }

      let { data, error } = await db.rpc('submit_lesson_review', params);
      if (error && clientSubmissionId) {
        const code = String(error.code || '');
        const msg = String(error.message || '');
        if (code === 'PGRST202' || msg.includes('p_client_submission_id')) {
          const fb = await db.rpc('submit_lesson_review', {
            p_lesson_id: lessonId,
            p_answers: answers || {}
          });
          data = fb.data;
          error = fb.error;
        }
      }
      if (error) throw error;
      if (!data || typeof data !== 'object') {
        throw new Error('Máy chủ không trả về dữ liệu điểm bài ôn.');
      }
      return data;
    };

    let timerId = null;
    try {
      return await Promise.race([
        invokeRpc(),
        new Promise((_, reject) => {
          timerId = setTimeout(() => {
            const timeoutErr = new Error('Máy chủ phản hồi chậm quá 10 giây. Câu trả lời của bạn vẫn được giữ nguyên — hãy bấm Thử lại!');
            timeoutErr.code = 'TIMEOUT';
            reject(timeoutErr);
          }, timeoutMs);
        })
      ]);
    } finally {
      if (timerId) clearTimeout(timerId);
    }
  }

  async function getLessonReviewAudioUrl(pathOrUrl) {
    const db = getDb();
    if (!db || !pathOrUrl) return '';
    if (pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')) return pathOrUrl;
    if (studentReviewAudioCache.has(pathOrUrl)) return studentReviewAudioCache.get(pathOrUrl);

    const { data, error } = await db.storage
      .from('lesson-review-audio')
      .createSignedUrl(pathOrUrl, 3600);
    if (error || !data || !data.signedUrl) return '';
    studentReviewAudioCache.set(pathOrUrl, data.signedUrl);
    return data.signedUrl;
  }

  // ===========================================================================
  // THÔNG BÁO CHẤM BÀI CHO HỌC VIÊN (PHẦN B)
  // ===========================================================================
  function isMissingNotifRpcError(err) {
    const msg = String(err && (err.message || err.details || err) ? (err.message || err.details || err) : '');
    const code = String(err && err.code ? err.code : '');
    return code === '42883' || code === 'PGRST202' || msg.includes('Could not find the function') || msg.includes('does not exist');
  }

  async function getMyPendingNotifications(limit = 5) {
    const db = getDb();
    if (!db) return { items: [], total_pending: 0, total_unread: 0, unread_assignment_ids: [] };
    try {
      const { data, error } = await db.rpc('get_my_pending_notifications', {
        p_limit: Math.max(1, Math.min(20, Number(limit) || 5))
      });
      if (error) throw error;
      const payload = (data && typeof data === 'object') ? data : {};
      const corrMap = (payload.unread_corrections_by_assignment && typeof payload.unread_corrections_by_assignment === 'object' && !Array.isArray(payload.unread_corrections_by_assignment))
        ? payload.unread_corrections_by_assignment
        : {};
      return {
        items: Array.isArray(payload.items) ? payload.items : [],
        total_pending: Number(payload.total_pending || 0),
        total_unread: Number(payload.total_unread || 0),
        unread_assignment_ids: Array.isArray(payload.unread_assignment_ids) ? payload.unread_assignment_ids : [],
        unread_lesson_ids: Array.isArray(payload.unread_lesson_ids) ? payload.unread_lesson_ids : [],
        unread_corrections_by_assignment: corrMap
      };
    } catch (err) {
      if (isMissingNotifRpcError(err)) {
        return { items: [], total_pending: 0, total_unread: 0, unread_assignment_ids: [], unread_lesson_ids: [], unread_corrections_by_assignment: {}, unavailable: true };
      }
      throw err;
    }
  }

  async function getRecordingSubmissionCorrections(submissionId) {
    const empty = { submission_id: submissionId || null, corrections_count: 0, overall: null, takes: {} };
    const db = getDb();
    if (!db || !submissionId) return empty;
    try {
      const { data, error } = await db.rpc('get_recording_submission_corrections', {
        p_submission_id: submissionId
      });
      if (error) {
        if (isMissingNotifRpcError(error)) return empty;
        throw error;
      }
      if (!data || typeof data !== 'object') return empty;
      return {
        submission_id: data.submission_id || submissionId,
        corrections_count: Number(data.corrections_count || 0),
        overall: (data.overall && typeof data.overall === 'object') ? data.overall : null,
        takes: (data.takes && typeof data.takes === 'object' && !Array.isArray(data.takes)) ? data.takes : {}
      };
    } catch (err) {
      if (isMissingNotifRpcError(err)) return empty;
      console.warn('Chưa tải được chi tiết phần cô sửa của bài ghi âm:', err);
      return empty;
    }
  }

  async function markNotificationPopupShown(ids = []) {
    const db = getDb();
    if (!db || !Array.isArray(ids) || ids.length === 0) return 0;
    try {
      const { data, error } = await db.rpc('mark_notification_popup_shown', {
        p_ids: ids
      });
      if (error) throw error;
      return Number(data || 0);
    } catch (err) {
      if (isMissingNotifRpcError(err)) return 0;
      throw err;
    }
  }

  async function markNotificationRead({ notificationId = null, assignmentId = null, lessonId = null } = {}) {
    const db = getDb();
    if (!db || (!notificationId && !assignmentId && !lessonId)) return 0;
    try {
      const params = {
        p_notification_id: notificationId || null,
        p_assignment_id: assignmentId || null
      };
      if (lessonId) params.p_lesson_id = lessonId;

      let { data, error } = await db.rpc('mark_notification_read', params);
      if (error && lessonId && (String(error.code || '') === 'PGRST202' || String(error.message || '').includes('p_lesson_id'))) {
        if (!notificationId && !assignmentId) return 0;
        const fb = await db.rpc('mark_notification_read', {
          p_notification_id: notificationId || null,
          p_assignment_id: assignmentId || null
        });
        data = fb.data;
        error = fb.error;
      }
      if (error) throw error;
      return Number(data || 0);
    } catch (err) {
      if (isMissingNotifRpcError(err)) return 0;
      throw err;
    }
  }

  // ===========================================================================
  // XEM LẠI GIÁO TRÌNH LỚP CŨ (CHẾ ĐỘ CHỈ ĐỌC - KHÔNG CỘNG XP)
  // ===========================================================================
  async function getMyPastCurricula() {
    const db = getDb();
    if (!db) return [];
    const { data, error } = await db.rpc('get_my_past_curricula');
    if (error) {
      if (error.code === 'PGRST202' || (error.message && error.message.includes('Could not find the function'))) {
        return [];
      }
      throw error;
    }
    return (data && Array.isArray(data.items)) ? data.items : [];
  }

  async function getPastCurriculumLessons(curriculumId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_past_curriculum_lessons', {
      p_curriculum_id: curriculumId
    });
    if (error) throw error;
    return data;
  }

  async function getPastLessonContent(lessonId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_past_lesson_content', {
      p_lesson_id: lessonId
    });
    if (error) throw error;
    return data;
  }

  /**
   * Gọi AI tự động chấm các câu dịch gần đúng / đồng nghĩa ngay sau khi học viên nộp bài (Cách A).
   * Luôn an toàn: có timeout 15 giây, không bao giờ ném lỗi làm hỏng màn hình kết quả nếu AI bận.
   */
  async function autoGradeStudentTranslations({ sourceScope, attemptId = null, lessonId = null } = {}) {
    try {
      const db = getDb();
      if (!db || !sourceScope) return null;

      const { data: sessData, error: sessErr } = await db.auth.getSession();
      const token = sessData && sessData.session && sessData.session.access_token;
      if (sessErr || !token) return null;

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => { try { controller.abort(); } catch (_) {} }, 15000) : null;

      try {
        const res = await fetch('/api/ai-grade-translation', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          signal: controller ? controller.signal : undefined,
          body: JSON.stringify({
            mode: 'student_auto',
            source_scope: sourceScope,
            attempt_id: attemptId || null,
            lesson_id: lessonId || null
          })
        });
        if (!res.ok) {
          let errBody = null;
          try { errBody = await res.json(); } catch (_) {}
          console.warn('AI tự chấm câu dịch không phản hồi thành công:', res.status, errBody);
          const errMsg = (errBody && typeof errBody.error === 'string' && errBody.error.trim())
            ? errBody.error.trim()
            : `Dịch vụ AI trả mã ${res.status}.`;
          return { applied_count: 0, _ai_error: errMsg };
        }
        return await res.json();
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (err) {
      console.warn('Bỏ qua AI tự chấm câu dịch do lỗi mạng/timeout:', err);
      return { applied_count: 0, _ai_error: 'Không kết nối được máy chủ AI (hết thời gian chờ hoặc mất mạng).' };
    }
  }

  return {
    getActiveClass,
    getCurriculumRoadmap,
    getLessonWords,
    recordWordReview,
    recordLessonVocabProgress,
    submitQuizAttempt,
    getClassAssignments,
    getLessonAssignments,
    completeAssignment,
    submitListeningAssignment,
    getCustomAssignmentSession,
    startOrResumeCustomAttempt,
    saveCustomAttemptDraft,
    checkCustomQuestionImmediate,
    submitCustomAssignmentAttempt,
    getCustomAttemptResult,
    registerDictationPlay,
    getDictationAudioSignedUrl,
    getDictationAudioSignedUrlMeta,
    uploadRecordingAudio,
    submitSpeakingAssignment,
    getSubmissionRecordings,
    getRecordingPlayUrl,
    getRecordingPlayUrlStrict,
    getClassLeaderboard,
    updateDailyStreak,
    getEnrollmentHistory,
    getLessonSlides,
    getSlideViewUrl,
    // SRS & Tự học
    getSrsDueSummary,
    getSrsDueCards,
    submitSrsReview,
    getSrsUpcomingSummary,
    getStudentSelfStudyDecks,
    getStudentSelfStudyDeckCards,
    submitSelfStudyCard,
    // Kho từ vựng & Luyện thêm (Phần A)
    getStudentVocabFilterOptions,
    getStudentVocabWarehousePage,
    getStudentVocabFilteredIds,
    getStudentVocabPracticeBatch,
    submitExtraPracticeNewWord,
    // Thống kê thời gian học (Phần B)
    logStudyTime,
    getStudentStudyTimeSummary,
    dismissWeeklyStudyRecap,
    // Bài ôn cuối bài học (Tab 5)
    getStudentLessonReview,
    checkLessonReviewQuestion,
    submitLessonReview,
    getLessonReviewAudioUrl,
    updateNavbarDueBadge,
    initReviewNavAndReminder,
    // Thông báo chấm bài
    getMyPendingNotifications,
    markNotificationPopupShown,
    markNotificationRead,
    getRecordingSubmissionCorrections,
    // Xem lại giáo trình lớp cũ
    getMyPastCurricula,
    getPastCurriculumLessons,
    getPastLessonContent,
    // AI tự động chấm câu dịch sau khi nộp bài (Cách A)
    autoGradeStudentTranslations
  };
})();
