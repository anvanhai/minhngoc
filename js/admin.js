/**
 * MODULE QUẢN TRỊ ADMIN (Admin Portal Logic)
 * Quản lý Giáo trình, Bài học, Kho từ vựng, Nhập Excel/CSV, Lớp học và Học viên
 */

window.Admin = (function () {
  const getDb = () => window.getDb();

  // ===========================================================================
  // 1. QUẢN LÝ GIÁO TRÌNH (CURRICULUMS)
  // ===========================================================================

  async function getCurriculums() {
    const db = getDb();
    if (!db) return [];
    const { data, error } = await db
      .from('curriculums')
      .select('*')
      .order('level', { ascending: true })
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Lỗi tải danh sách giáo trình:', error);
      throw error;
    }
    return data || [];
  }

  async function createCurriculum({ title, code, level, description }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db
      .from('curriculums')
      .insert([{
        title: title.trim(),
        code: code.trim().toUpperCase(),
        level: level.trim(),
        description: description ? description.trim() : null
      }])
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function getCurriculumById(id) {
    const db = getDb();
    if (!db) return null;
    const { data, error } = await db
      .from('curriculums')
      .select('*')
      .eq('id', id)
      .single();

    if (error) throw error;
    return data;
  }

  async function updateCurriculum(id, { title, code, level, description, isActive }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const updateData = {};
    if (title !== undefined) updateData.title = title.trim();
    if (code !== undefined) updateData.code = code.trim().toUpperCase();
    if (level !== undefined) updateData.level = level.trim();
    if (description !== undefined) updateData.description = description ? description.trim() : null;
    if (isActive !== undefined) updateData.is_active = Boolean(isActive);

    const { data, error } = await db
      .from('curriculums')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function getCurriculumUsageStats(id) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    // 1. Thử gọi hàm RPC bảo mật
    const { data, error } = await db.rpc('get_curriculum_usage_stats', { p_curriculum_id: id });
    if (!error && data) {
      return data;
    }

    // 2. Fallback trực tiếp nếu chưa chạy migration SQL RPC
    console.warn('RPC get_curriculum_usage_stats chưa được nạp hoặc lỗi, fallback truy vấn an toàn:', error);
    const { data: classesData } = await db
      .from('classes')
      .select('name')
      .eq('curriculum_id', id);

    const classNames = (classesData || []).map(c => c.name);
    const classCount = classNames.length;

    const { count: lessonCount } = await db
      .from('lessons')
      .select('*', { count: 'exact', head: true })
      .eq('curriculum_id', id);

    return {
      can_delete: classCount === 0,
      class_count: classCount,
      class_names: classNames,
      lesson_count: lessonCount || 0,
      vocab_link_count: 0,
      progress_count: 0,
      slide_count: 0,
      recording_count: 0
    };
  }

  async function deleteCurriculum(id) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    // 1. Lấy danh sách slide files thuộc giáo trình này trước khi xóa
    let slidePaths = [];
    try {
      const { data: slides } = await db
        .from('lesson_slides')
        .select('file_path, lesson:lessons!inner(curriculum_id)')
        .eq('lesson.curriculum_id', id);
      if (slides && slides.length > 0) {
        slidePaths = slides.map(s => s.file_path).filter(Boolean);
      }
    } catch (e) { }

    // 2. Gọi hàm RPC xóa an toàn trong database
    const { data, error } = await db.rpc('admin_delete_curriculum', { p_curriculum_id: id });
    if (error) throw error;

    // 3. Dọn sạch file slide qua Storage API (tránh lỗi cấm DELETE trực tiếp bảng storage.objects)
    if (slidePaths.length > 0) {
      try {
        await db.storage.from('lesson-slides').remove(slidePaths);
      } catch (err) {
        console.warn('Lỗi dọn file Storage slide:', err);
      }
    }

    return data;
  }

  // ===========================================================================
  // 2. QUẢN LÝ BÀI HỌC (LESSONS)
  // ===========================================================================

  async function getLessonsByCurriculum(curriculumId) {
    const db = getDb();
    if (!db) return [];

    try {
      const { data, error } = await db
        .from('lessons')
        .select(`
          *,
          lesson_vocabularies(count),
          lesson_slides(count),
          lesson_reviews(id, is_published, total_questions, total_reward_xp)
        `)
        .eq('curriculum_id', curriculumId)
        .order('order_index', { ascending: true });

      if (!error && data) {
        return data.map(l => {
          const revRaw = Array.isArray(l.lesson_reviews) ? l.lesson_reviews[0] : l.lesson_reviews;
          const reviewInfo = revRaw && revRaw.id ? {
            id: revRaw.id,
            is_published: Boolean(revRaw.is_published),
            total_questions: Number(revRaw.total_questions || 0),
            total_reward_xp: Number(revRaw.total_reward_xp || 0)
          } : { id: null, is_published: false, total_questions: 0, total_reward_xp: 0 };

          return {
            ...l,
            vocab_count: l.lesson_vocabularies && l.lesson_vocabularies[0] ? l.lesson_vocabularies[0].count : 0,
            slide_count: l.lesson_slides && l.lesson_slides[0] ? l.lesson_slides[0].count : 0,
            review_info: reviewInfo,
            review_question_count: reviewInfo.total_questions,
            assignment_count: 0
          };
        });
      }
    } catch (e) {
      console.warn('Query lessons with counts error, falling back:', e);
    }

    // Fallback: đếm trực tiếp từ bảng liên kết lesson_vocabularies nếu một bảng phụ chưa sẵn sàng
    const { data: fallbackData, error: fallbackError } = await db
      .from('lessons')
      .select('*, lesson_vocabularies(count)')
      .eq('curriculum_id', curriculumId)
      .order('order_index', { ascending: true });

    if (!fallbackError && fallbackData) {
      return fallbackData.map(l => ({
        ...l,
        vocab_count: l.lesson_vocabularies && l.lesson_vocabularies[0] ? l.lesson_vocabularies[0].count : 0,
        slide_count: 0,
        review_info: { id: null, is_published: false, total_questions: 0, total_reward_xp: 0 },
        review_question_count: 0,
        assignment_count: 0
      }));
    }

    const { data: basicData, error: basicError } = await db
      .from('lessons')
      .select('*')
      .eq('curriculum_id', curriculumId)
      .order('order_index', { ascending: true });

    if (basicError) throw basicError;
    return (basicData || []).map(l => ({
      ...l,
      vocab_count: 0,
      slide_count: 0,
      assignment_count: 0
    }));
  }

  async function createLesson({ curriculumId, orderIndex, titleZh, titleVi, description, rewardXp, passScore }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db
      .from('lessons')
      .insert([{
        curriculum_id: curriculumId,
        order_index: parseInt(orderIndex, 10),
        title_zh: titleZh.trim(),
        title_vi: titleVi.trim(),
        description: description ? description.trim() : null,
        reward_xp: parseInt(rewardXp || 50, 10),
        pass_score_percent: parseInt(passScore || 80, 10)
      }])
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function getLessonById(id) {
    const db = getDb();
    if (!db) return null;
    const { data, error } = await db
      .from('lessons')
      .select('*')
      .eq('id', id)
      .single();
    if (error) throw error;
    return data;
  }

  async function updateLesson(id, { titleZh, titleVi, description, rewardXp, passScore }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const updateData = {};
    if (titleZh !== undefined) updateData.title_zh = titleZh.trim();
    if (titleVi !== undefined) updateData.title_vi = titleVi.trim();
    if (description !== undefined) updateData.description = description ? description.trim() : null;
    if (rewardXp !== undefined) updateData.reward_xp = parseInt(rewardXp, 10);
    if (passScore !== undefined) updateData.pass_score_percent = parseInt(passScore, 10);

    const { data, error } = await db
      .from('lessons')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function getLessonUsageStats(id) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_lesson_usage_stats', { p_lesson_id: id });
    if (error) throw error;
    return data;
  }

  async function deleteLesson(id) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    // 1. Lấy danh sách file slide của bài học trước khi xóa
    let slidePaths = [];
    try {
      const { data: slides } = await db
        .from('lesson_slides')
        .select('file_path')
        .eq('lesson_id', id);
      if (slides && slides.length > 0) {
        slidePaths = slides.map(s => s.file_path).filter(Boolean);
      }
    } catch (e) { }

    // 2. Gọi hàm RPC xóa an toàn trong database
    const { data, error } = await db.rpc('admin_delete_lesson', { p_lesson_id: id });
    if (error) throw error;

    // 3. Dọn sạch file slide qua Storage API
    if (slidePaths.length > 0) {
      try {
        await db.storage.from('lesson-slides').remove(slidePaths);
      } catch (err) {
        console.warn('Lỗi dọn file Storage slide:', err);
      }
    }

    return data;
  }

  async function reorderLessons(curriculumId, lessonIds) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('reorder_lessons', {
      p_curriculum_id: curriculumId,
      p_lesson_ids: lessonIds
    });
    if (error) throw error;
    return data;
  }

  // ===========================================================================
  // 3. QUẢN LÝ KHO TỪ VỰNG & LIÊN KẾT BÀI HỌC
  // ===========================================================================

  async function getVocabularies({ hskLevel = null, search = '', limit = 50, page = 1, partOfSpeech = null, sortBy = 'sort_order' } = {}) {
    const db = getDb();
    if (!db) return { data: [], total: 0, page: 1, limit: 50, totalPages: 0 };

    const parsedLimit = Math.max(1, parseInt(limit, 10) || 50);
    const parsedPage = Math.max(1, parseInt(page, 10) || 1);

    let query = db.from('vocabularies').select('*', { count: 'exact' });

    if (hskLevel && hskLevel !== 'all') {
      query = query.eq('hsk_level', parseInt(hskLevel, 10));
    }

    if (partOfSpeech && partOfSpeech !== 'all') {
      query = query.eq('part_of_speech', partOfSpeech.trim());
    }

    if (search && search.trim()) {
      const q = search.trim();
      query = query.or(`hanzi.ilike.%${q}%,pinyin.ilike.%${q}%,meaning_vi.ilike.%${q}%`);
    }

    const from = (parsedPage - 1) * parsedLimit;
    const to = from + parsedLimit - 1;

    // Sắp xếp linh hoạt: mặc định theo thứ tự file Excel (sort_order), hoặc pinyin, hanzi, ngày tạo
    if (sortBy === 'pinyin') {
      query = query.order('hsk_level', { ascending: true }).order('pinyin', { ascending: true }).order('id', { ascending: true });
    } else if (sortBy === 'hanzi') {
      query = query.order('hsk_level', { ascending: true }).order('hanzi', { ascending: true }).order('id', { ascending: true });
    } else if (sortBy === 'created_at') {
      query = query.order('hsk_level', { ascending: true }).order('created_at', { ascending: false }).order('id', { ascending: true });
    } else {
      // Mặc định: theo cấp độ HSK -> số thứ tự sort_order tăng dần -> ID tăng dần
      query = query.order('hsk_level', { ascending: true }).order('sort_order', { ascending: true, nullsFirst: false }).order('id', { ascending: true });
    }

    const { data, error, count } = await query.range(from, to);

    if (error) throw error;
    const total = count || 0;
    return {
      data: data || [],
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    };
  }

  /**
   * Lấy toàn bộ từ vựng theo điều kiện lọc, tự động phân lô (batch) qua .range()
   * để không bao giờ bị cắt ở giới hạn 150 hay 1000 dòng của Supabase
   */
  async function getAllVocabularies({ hskLevel = null, search = '', partOfSpeech = null, batchSize = 1000, sortBy = 'sort_order' } = {}) {
    const db = getDb();
    if (!db) return [];

    let allWords = [];
    let page = 1;
    let hasMore = true;
    const batch = Math.min(1000, Math.max(100, parseInt(batchSize, 10) || 1000));

    while (hasMore) {
      const from = (page - 1) * batch;
      const to = from + batch - 1;

      let query = db.from('vocabularies').select('*');

      if (hskLevel && hskLevel !== 'all') {
        query = query.eq('hsk_level', parseInt(hskLevel, 10));
      }

      if (partOfSpeech && partOfSpeech !== 'all') {
        query = query.eq('part_of_speech', partOfSpeech.trim());
      }

      if (search && search.trim()) {
        const q = search.trim();
        query = query.or(`hanzi.ilike.%${q}%,pinyin.ilike.%${q}%,meaning_vi.ilike.%${q}%`);
      }

      if (sortBy === 'pinyin') {
        query = query.order('hsk_level', { ascending: true }).order('pinyin', { ascending: true }).order('id', { ascending: true });
      } else if (sortBy === 'hanzi') {
        query = query.order('hsk_level', { ascending: true }).order('hanzi', { ascending: true }).order('id', { ascending: true });
      } else if (sortBy === 'created_at') {
        query = query.order('hsk_level', { ascending: true }).order('created_at', { ascending: false }).order('id', { ascending: true });
      } else {
        query = query.order('hsk_level', { ascending: true }).order('sort_order', { ascending: true, nullsFirst: false }).order('id', { ascending: true });
      }

      const { data, error } = await query.range(from, to);

      if (error) throw error;

      if (data && data.length > 0) {
        allWords = allWords.concat(data);
        if (data.length < batch) {
          hasMore = false;
        } else {
          page++;
        }
      } else {
        hasMore = false;
      }
    }

    return allWords;
  }

  /**
   * Xuất toàn bộ kho từ vựng (hoặc theo bộ lọc hiện tại) ra file Excel .xlsx
   */
  async function exportVocabulariesToExcel({ hskLevel = null, search = '', partOfSpeech = null, sortBy = 'sort_order' } = {}) {
    if (!window.XLSX) {
      throw new Error('Thư viện SheetJS (XLSX) chưa được tải trên trang!');
    }

    const words = await getAllVocabularies({ hskLevel, search, partOfSpeech, sortBy });
    if (!words || words.length === 0) {
      throw new Error('Không có từ vựng nào để xuất file!');
    }

    const rows = words.map((w, idx) => ({
      'STT': w.sort_order !== null && w.sort_order !== undefined ? w.sort_order : (idx + 1),
      'Chữ Hán': w.hanzi || '',
      'Phiên âm': w.pinyin || '',
      'Nghĩa tiếng Việt': w.meaning_vi || '',
      'Cấp độ HSK': w.hsk_level || 1,
      'Từ loại': w.part_of_speech || '',
      'Ví dụ chữ Hán': w.example_hanzi || '',
      'Ví dụ Pinyin': w.example_pinyin || '',
      'Ví dụ tiếng Việt': w.example_vi || ''
    }));

    const worksheet = window.XLSX.utils.json_to_sheet(rows);
    const workbook = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(workbook, worksheet, 'Kho_Tu_Vung');

    const suffix = hskLevel && hskLevel !== 'all' ? `_HSK${hskLevel}` : '';
    const fileName = `minhngoc_kho_tu_vung${suffix}_${new Date().toISOString().slice(0, 10)}.xlsx`;
    window.XLSX.writeFile(workbook, fileName);
    return { count: words.length, fileName };
  }

  async function createVocabulary({ hanzi, pinyin, meaningVi, hskLevel, partOfSpeech, exampleHanzi, examplePinyin, exampleVi, sortOrder = null }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const payload = {
      hanzi: hanzi.trim(),
      pinyin: pinyin.trim(),
      meaning_vi: meaningVi.trim(),
      hsk_level: parseInt(hskLevel || 1, 10),
      part_of_speech: partOfSpeech ? partOfSpeech.trim() : null,
      example_hanzi: exampleHanzi ? exampleHanzi.trim() : null,
      example_pinyin: examplePinyin ? examplePinyin.trim() : null,
      example_vi: exampleVi ? exampleVi.trim() : null
    };

    if (sortOrder !== null && sortOrder !== undefined && !isNaN(parseInt(sortOrder, 10))) {
      payload.sort_order = parseInt(sortOrder, 10);
    }

    const { data, error } = await db
      .from('vocabularies')
      .insert([payload])
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function getLessonVocabularies(lessonId) {
    const db = getDb();
    if (!db) return [];

    const { data, error } = await db
      .from('lesson_vocabularies')
      .select(`
        id,
        sort_order,
        vocabulary:vocabularies (
          id, hanzi, pinyin, meaning_vi, hsk_level, part_of_speech, example_hanzi, example_pinyin, example_vi
        )
      `)
      .eq('lesson_id', lessonId)
      .order('sort_order', { ascending: true });

    if (error) throw error;
    return (data || []).map(item => ({
      linkId: item.id,
      sortOrder: item.sort_order,
      ...item.vocabulary
    }));
  }

  async function addWordToLesson(lessonId, vocabularyId, sortOrder = 1) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db
      .from('lesson_vocabularies')
      .insert([{
        lesson_id: lessonId,
        vocabulary_id: vocabularyId,
        sort_order: sortOrder
      }])
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function removeWordFromLesson(linkId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { error } = await db
      .from('lesson_vocabularies')
      .delete()
      .eq('id', linkId);

    if (error) throw error;
    return true;
  }

  async function updateVocabulary(id, { hanzi, pinyin, meaningVi, hskLevel, partOfSpeech, exampleHanzi, examplePinyin, exampleVi, sortOrder = null }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const updateData = {};
    if (hanzi !== undefined) updateData.hanzi = hanzi.trim();
    if (pinyin !== undefined) updateData.pinyin = pinyin.trim();
    if (meaningVi !== undefined) updateData.meaning_vi = meaningVi.trim();
    if (hskLevel !== undefined) updateData.hsk_level = parseInt(hskLevel, 10) || 1;
    if (partOfSpeech !== undefined) updateData.part_of_speech = partOfSpeech ? partOfSpeech.trim() : null;
    if (exampleHanzi !== undefined) updateData.example_hanzi = exampleHanzi ? exampleHanzi.trim() : null;
    if (examplePinyin !== undefined) updateData.example_pinyin = examplePinyin ? examplePinyin.trim() : null;
    if (exampleVi !== undefined) updateData.example_vi = exampleVi ? exampleVi.trim() : null;
    if (sortOrder !== undefined && sortOrder !== null) {
      updateData.sort_order = parseInt(sortOrder, 10) || null;
    }

    const { data, error } = await db
      .from('vocabularies')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function deleteVocabulary(id) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('admin_delete_vocabulary', { p_vocab_id: id });
    if (error) throw error;
    return data;
  }

  async function getVocabularyUsageStats(vocabId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_vocabulary_usage_stats', { p_vocab_id: vocabId });
    if (error) throw error;
    return data;
  }

  async function batchRemoveWordsFromLesson(lessonId, vocabIds) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('batch_remove_words_from_lesson', {
      p_lesson_id: lessonId,
      p_vocab_ids: vocabIds
    });
    if (error) throw error;
    return data;
  }

  async function batchAddWordsToLesson(lessonId, vocabIds) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('batch_add_words_to_lesson', {
      p_lesson_id: lessonId,
      p_vocab_ids: vocabIds
    });
    if (error) throw error;
    return data;
  }

  /**
   * Import mảng từ vựng từ file Excel/CSV và gán vào bài học (nếu chọn) trong MỘT giao dịch RPC.
   * Khớp từ đã có theo (hanzi, hsk_level) để giữ nguyên UUID (id), cập nhật sort_order
   * theo đúng thứ tự dòng trong file, không tạo bản sao và không mất tiến độ SRS.
   * @param {Array<Object>} wordsList - Danh sách các từ hợp lệ đã chuẩn hóa theo thứ tự file
   * @param {string|null} assignLessonId - ID bài học muốn gán ngay (nếu có)
   * @returns {Promise<Object>} Thống kê số lượng thêm mới, cập nhật, bỏ qua và gán bài
   */
  async function batchImportVocabularies(wordsList, assignLessonId = null) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    if (!Array.isArray(wordsList) || wordsList.length === 0) {
      throw new Error('Danh sách từ vựng trống');
    }

    // Chuẩn hóa payload theo đúng thứ tự dòng file và chống trùng ngay ở client
    const seenMap = new Set();
    const dedupedWords = [];
    let clientDuplicateSkipped = 0;

    for (let idx = 0; idx < wordsList.length; idx++) {
      const w = wordsList[idx];
      if (!w) continue;
      const hanzi = String(w.hanzi || '').trim();
      const pinyin = String(w.pinyin || '').trim();
      const meaningVi = String(w.meaning_vi || '').trim();
      const hskLevel = parseInt(w.hsk_level, 10);

      if (!hanzi || !pinyin || !meaningVi || isNaN(hskLevel) || hskLevel < 1 || hskLevel > 9) {
        clientDuplicateSkipped++;
        continue;
      }

      const key = `${hanzi}_${hskLevel}`;
      if (seenMap.has(key)) {
        clientDuplicateSkipped++;
        continue;
      }
      seenMap.add(key);

      dedupedWords.push({
        hanzi,
        pinyin,
        meaning_vi: meaningVi,
        hsk_level: hskLevel,
        part_of_speech: w.part_of_speech ? String(w.part_of_speech).trim() : null,
        example_hanzi: w.example_hanzi ? String(w.example_hanzi).trim() : null,
        example_pinyin: w.example_pinyin ? String(w.example_pinyin).trim() : null,
        example_vi: w.example_vi ? String(w.example_vi).trim() : null,
        sort_order: (w.sort_order && Number(w.sort_order) > 0) ? Number(w.sort_order) : (dedupedWords.length + 1)
      });
    }

    if (dedupedWords.length === 0) {
      throw new Error('Không có dòng từ vựng hợp lệ nào để import.');
    }

    const { data, error } = await db.rpc('import_vocabularies_and_assign_lesson', {
      p_words: dedupedWords,
      p_lesson_id: assignLessonId || null
    });

    if (error) {
      const msg = String(error.message || '');
      const code = String(error.code || '');
      if (code === 'PGRST202' || code === '42883' || msg.includes('import_vocabularies_and_assign_lesson')) {
        throw new Error('Chưa cài đặt hàm SQL import_vocabularies_and_assign_lesson (Migration 31). Vui lòng chạy file supabase/31_atomic_import_vocabularies_and_assign_lesson.sql trên Supabase SQL Editor rồi thử lại.');
      }
      if (msg.includes('total_vocabularies') || code === '42703') {
        throw new Error('Lỗi schema bài học (thiếu migration sửa total_vocabularies). Vui lòng chạy Migration 24 và Migration 31 trên Supabase SQL Editor rồi thử lại.');
      }
      throw error;
    }

    const res = data || {};
    return {
      inserted_count: Number(res.inserted_count || 0),
      updated_count: Number(res.updated_count || 0),
      skipped_count: clientDuplicateSkipped + Number(res.skipped_count || 0),
      total: Number(res.total_processed || dedupedWords.length),
      lesson_id: res.lesson_id || assignLessonId || null,
      lesson_added_count: Number(res.lesson_added_count || 0),
      lesson_already_in_count: Number(res.lesson_already_in_count || 0),
      lesson_vocab_count: (res.lesson_vocab_count !== undefined && res.lesson_vocab_count !== null)
        ? Number(res.lesson_vocab_count)
        : null
    };
  }

  // ===========================================================================
  // 4. QUẢN LÝ LỚP HỌC (CLASSES)
  // ===========================================================================

  async function getClasses() {
    const db = getDb();
    if (!db) return [];

    const { data, error } = await db
      .from('classes')
      .select(`
        *,
        curriculum:curriculums (
          id, title, code, level, total_lessons
        ),
        enrollments (
          id, status
        )
      `)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Lỗi tải danh sách lớp:', error);
      throw error;
    }

    return (data || []).map(cls => ({
      ...cls,
      activeStudentCount: (cls.enrollments || []).filter(e => e.status === 'active').length
    }));
  }

  async function getClassById(classId) {
    const db = getDb();
    if (!db) return null;

    const { data, error } = await db
      .from('classes')
      .select(`
        *,
        curriculum:curriculums (
          id, title, code, level, total_lessons
        )
      `)
      .eq('id', classId)
      .single();

    if (error) throw error;
    return data;
  }

  async function createClass({ name, curriculumId, level, startDate, unlockMode }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const currentUser = await window.Auth.getCurrentUser();

    const { data, error } = await db
      .from('classes')
      .insert([{
        name: name.trim(),
        curriculum_id: curriculumId,
        level: level || 'HSK1',
        teacher_id: currentUser ? currentUser.user.id : null,
        start_date: startDate || new Date().toISOString().split('T')[0],
        status: 'ongoing',
        unlock_mode: unlockMode || 'sequential',
        current_lesson_order: 1
      }])
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function updateClass(classId, updateFields) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db
      .from('classes')
      .update(updateFields)
      .eq('id', classId)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function getTeachers() {
    const db = getDb();
    if (!db) return [];
    const { data, error } = await db
      .from('profiles')
      .select('id, display_name, email, role')
      .in('role', ['teacher', 'admin'])
      .order('display_name', { ascending: true });
    if (error) {
      console.error('Lỗi tải danh sách giáo viên:', error);
      return [];
    }
    return data || [];
  }

  async function getClassUsageStats(classId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    // 1. Thử gọi hàm RPC bảo mật
    const { data, error } = await db.rpc('get_class_usage_stats', { p_class_id: classId });
    if (!error && data) return data;

    // 2. Fallback trực tiếp nếu chưa nạp RPC
    console.warn('RPC get_class_usage_stats chưa nạp hoặc lỗi, fallback truy vấn:', error);
    const { data: cls } = await db.from('classes').select('name, status').eq('id', classId).single();
    const { count: studentCount } = await db.from('enrollments').select('*', { count: 'exact', head: true }).eq('class_id', classId);
    const { count: assignmentCount } = await db.from('assignments').select('*', { count: 'exact', head: true }).eq('class_id', classId);
    let recCount = 0;
    try {
      const { count } = await db.from('recording_submissions').select('*', { count: 'exact', head: true }).eq('class_id', classId);
      recCount = count || 0;
    } catch (e) { }

    return {
      class_name: cls ? cls.name : '',
      status: cls ? cls.status : 'ongoing',
      student_count: studentCount || 0,
      assignment_count: assignmentCount || 0,
      submission_count: 0,
      recording_count: recCount,
      progress_count: 0,
      xp_count: 0,
      has_data: (studentCount > 0 || assignmentCount > 0 || recCount > 0)
    };
  }

  async function deleteClass(classId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    // 1. Lấy danh sách file ghi âm trước khi xóa để dọn dẹp Storage
    let recordingPaths = [];
    try {
      const { data: recs } = await db
        .from('recording_submissions')
        .select('audio_url')
        .eq('class_id', classId);
      if (recs && recs.length > 0) {
        recordingPaths = recs.map(r => r.audio_url).filter(Boolean);
      }
    } catch (e) { }

    // 2. Gọi hàm RPC xóa an toàn trong database
    const { data, error } = await db.rpc('admin_delete_class', { p_class_id: classId });
    if (error) throw error;

    // 3. Dọn sạch file âm thanh trong Storage qua Storage API
    if (data && data.deleted_recording_paths && Array.isArray(data.deleted_recording_paths)) {
      recordingPaths = recordingPaths.concat(data.deleted_recording_paths);
    }
    const uniquePaths = Array.from(new Set(recordingPaths));
    if (uniquePaths.length > 0) {
      try {
        await db.storage.from('recordings').remove(uniquePaths);
      } catch (storageErr) {
        console.warn('Lỗi dọn file Storage ghi âm:', storageErr);
      }
    }

    return data;
  }

  // ===========================================================================
  // 5. GHI DANH & QUẢN LÝ HỌC SINH TRONG LỚP (ENROLLMENTS)
  // ===========================================================================

  async function getClassStudents(classId) {
    const db = getDb();
    if (!db) return [];

    const { data, error } = await db
      .from('enrollments')
      .select(`
        id,
        status,
        joined_at,
        completed_at,
        note,
        student:profiles (
          id, username, display_name, phone, lifetime_xp, current_streak, avatar_url
        )
      `)
      .eq('class_id', classId)
      .order('joined_at', { ascending: false });

    if (error) throw error;
    return (data || []).map(e => ({
      enrollmentId: e.id,
      status: e.status,
      joinedAt: e.joined_at,
      completedAt: e.completed_at,
      note: e.note,
      ...e.student
    }));
  }

  /**
   * Lấy danh sách các tài khoản học sinh chưa tham gia lớp này (để thêm vào lớp)
   */
  async function getAvailableStudentsForClass(classId) {
    const db = getDb();
    if (!db) return [];

    // 1. Lấy danh sách ID học sinh đã có trong lớp
    const { data: existing } = await db
      .from('enrollments')
      .select('student_id')
      .eq('class_id', classId);

    const existingIds = (existing || []).map(e => e.student_id);

    // 2. Lấy các profile có role = 'student' chưa thuộc lớp này
    let query = db
      .from('profiles')
      .select('id, username, display_name, phone, lifetime_xp, current_streak')
      .eq('role', 'student')
      .order('display_name', { ascending: true });

    if (existingIds.length > 0) {
      query = query.not('id', 'in', `(${existingIds.join(',')})`);
    }

    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  async function enrollStudentToClass(studentId, classId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db
      .from('enrollments')
      .insert([{
        student_id: studentId,
        class_id: classId,
        status: 'active',
        joined_at: new Date().toISOString().split('T')[0]
      }])
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function removeStudentFromClass(enrollmentId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { error } = await db
      .from('enrollments')
      .delete()
      .eq('id', enrollmentId);

    if (error) throw error;
    return true;
  }

  // ===========================================================================
  // 6. QUẢN LÝ BÀI TẬP VỀ NHÀ (ASSIGNMENTS)
  // ===========================================================================

  async function getClassAssignments(classId) {
    const db = getDb();
    if (!db) return [];

    const { data, error } = await db
      .from('assignments')
      .select(`
        *,
        lesson:lessons(id, order_index, title_zh, title_vi),
        submissions:assignment_submissions(id, status, score, student_id)
      `)
      .eq('class_id', classId)
      .order('due_date', { ascending: false });

    if (error) throw error;

    return (data || []).map(a => {
      const completedCount = (a.submissions || []).filter(s => {
        if (a.assignment_type === 'custom') {
          return s.status === 'submitted' || s.status === 'completed' || s.status === 'late' || s.status === 'graded';
        }
        return s.status === 'completed' || s.status === 'late' || s.status === 'graded';
      }).length;
      return {
        ...a,
        completedCount,
        totalSubmissions: (a.submissions || []).length
      };
    });
  }

  /**
   * Lấy nhanh một khoảng từ vựng (ví dụ từ dòng #1 đến #25) theo đúng bộ lọc và thứ tự đang xem
   */
  async function getVocabulariesByPositionRange({ hskLevel = null, search = '', partOfSpeech = null, sortBy = 'sort_order', fromPos = 1, toPos = 20 } = {}) {
    const db = getDb();
    if (!db) return [];

    const startIdx = Math.max(0, (parseInt(fromPos, 10) || 1) - 1);
    const endIdx = Math.max(startIdx, (parseInt(toPos, 10) || 1) - 1);
    const clampedEnd = Math.min(startIdx + 99, endIdx); // Tối đa 100 từ mỗi lần chọn khoảng

    let query = db.from('vocabularies').select('*');
    if (hskLevel && hskLevel !== 'all') {
      query = query.eq('hsk_level', parseInt(hskLevel, 10));
    }
    if (partOfSpeech && partOfSpeech !== 'all') {
      query = query.eq('part_of_speech', partOfSpeech.trim());
    }
    if (search && search.trim()) {
      const q = search.trim();
      query = query.or(`hanzi.ilike.%${q}%,pinyin.ilike.%${q}%,meaning_vi.ilike.%${q}%`);
    }

    if (sortBy === 'pinyin') {
      query = query.order('hsk_level', { ascending: true }).order('pinyin', { ascending: true }).order('id', { ascending: true });
    } else if (sortBy === 'hanzi') {
      query = query.order('hsk_level', { ascending: true }).order('hanzi', { ascending: true }).order('id', { ascending: true });
    } else if (sortBy === 'created_at') {
      query = query.order('hsk_level', { ascending: true }).order('created_at', { ascending: false }).order('id', { ascending: true });
    } else {
      query = query.order('hsk_level', { ascending: true }).order('sort_order', { ascending: true, nullsFirst: false }).order('id', { ascending: true });
    }

    const { data, error } = await query.range(startIdx, clampedEnd);
    if (error) throw error;
    return data || [];
  }

  async function upsertCustomAssignment({
    assignmentId = null,
    classId = null,
    lessonId = null,
    title = '',
    description = null,
    dueDate = null,
    rewardXp = 30,
    isPublished = false,
    customSettings = {},
    questions = [],
    metadataOnly = false,
    clientAssignmentId = null
  }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const parsedRewardXp = parseInt(rewardXp, 10);
    const cleanDesc = (description !== null && description !== undefined && String(description).trim() !== '')
      ? String(description).trim()
      : null;

    const { data, error } = await db.rpc('upsert_custom_assignment', {
      p_assignment_id: assignmentId || null,
      p_class_id: classId || null,
      p_lesson_id: lessonId || null,
      p_title: (title === null || title === undefined) ? '' : String(title),
      p_description: cleanDesc,
      p_due_date: dueDate || null,
      p_reward_xp: Number.isFinite(parsedRewardXp) ? parsedRewardXp : 30,
      p_is_published: Boolean(isPublished),
      p_custom_settings: (customSettings && typeof customSettings === 'object' && !Array.isArray(customSettings)) ? customSettings : {},
      p_questions: Array.isArray(questions) ? questions : [],
      p_metadata_only: Boolean(metadataOnly),
      p_client_assignment_id: clientAssignmentId || null
    });

    if (error) throw error;
    return data;
  }

  const dictationAudioUrlCache = new Map();

  function resolveDictationAudioMime(file, ext) {
    const mapByExt = {
      mp3: 'audio/mpeg',
      m4a: 'audio/mp4',
      wav: 'audio/wav',
      aac: 'audio/aac',
      ogg: 'audio/ogg',
      webm: 'audio/webm'
    };
    const rawMime = String((file && file.type) || '').trim().toLowerCase().split(';')[0];
    const allowed = new Set([
      'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/m4a', 'audio/x-m4a',
      'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/x-aac', 'audio/ogg', 'audio/webm'
    ]);
    if (allowed.has(rawMime)) return rawMime;
    if (rawMime === 'audio/wave' || rawMime === 'audio/vnd.wave') return 'audio/wav';
    return mapByExt[ext] || 'audio/mpeg';
  }

  async function uploadDictationAudio({ classId, assignmentId, file, onProgress = null, onRegisterCancel = null }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    if (!classId || !assignmentId || !file) {
      throw new Error('Thiếu thông tin lớp, bài tập hoặc file âm thanh.');
    }

    const fileName = file.name || 'audio.mp3';
    const ext = (fileName.split('.').pop() || '').toLowerCase();
    const allowedExt = ['mp3', 'm4a', 'wav', 'aac', 'ogg', 'webm'];
    if (!allowedExt.includes(ext)) {
      throw new Error('Chỉ hỗ trợ file âm thanh định dạng MP3, M4A, WAV, AAC, OGG hoặc WEBM.');
    }

    const maxBytes = 5 * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new Error(`File "${fileName}" vượt quá giới hạn 5MB (hiện tại: ${(file.size / (1024 * 1024)).toFixed(2)}MB).`);
    }

    const uuid = (window.CustomAssignmentShared && typeof window.CustomAssignmentShared.generateUuidV4 === 'function')
      ? window.CustomAssignmentShared.generateUuidV4()
      : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : ((r & 0x3) | 0x8)).toString(16);
      });

    const filePath = `${classId}/${assignmentId}/${uuid}.${ext}`;
    const mimeType = resolveDictationAudioMime(file, ext);

    const { data: sessionData, error: sessionErr } = await db.auth.getSession();
    const accessToken = sessionData && sessionData.session && sessionData.session.access_token;
    if (sessionErr || !accessToken) {
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để tải file lên.');
    }

    const supaUrl = (window.SUPABASE_CONFIG && window.SUPABASE_CONFIG.url || '').trim().replace(/\/+$/, '');
    const anonKey = (window.SUPABASE_CONFIG && window.SUPABASE_CONFIG.anonKey || '').trim();
    if (!supaUrl || !anonKey) {
      throw new Error('Chưa cấu hình kết nối Supabase.');
    }

    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
    const endpoint = `${supaUrl}/storage/v1/object/dictation-audio/${encodedPath}`;

    await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      if (typeof onRegisterCancel === 'function') {
        onRegisterCancel(() => {
          try { xhr.abort(); } catch (_) {}
        });
      }
      xhr.open('POST', endpoint, true);
      xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
      xhr.setRequestHeader('apikey', anonKey);
      xhr.setRequestHeader('x-upsert', 'false');
      xhr.setRequestHeader('Content-Type', mimeType);

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable && typeof onProgress === 'function') {
          const pct = Math.min(100, Math.max(0, Math.round((evt.loaded / evt.total) * 100)));
          onProgress(pct);
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          if (typeof onProgress === 'function') onProgress(100);
          resolve();
          return;
        }
        let msg = `Tải file thất bại (mã ${xhr.status}).`;
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          if (parsed && (parsed.message || parsed.error)) {
            msg = String(parsed.message || parsed.error);
          }
        } catch (_) {}
        const err = new Error(msg);
        err.statusCode = xhr.status;
        reject(err);
      };

      xhr.onerror = () => reject(new Error('Mất kết nối mạng khi đang tải file âm thanh lên.'));
      xhr.onabort = () => {
        const abortErr = new Error('Đã hủy tải lên file âm thanh.');
        abortErr.aborted = true;
        reject(abortErr);
      };

      xhr.send(file);
    });

    return {
      path: filePath,
      mime: mimeType,
      size: file.size
    };
  }

  async function deleteDictationAudioPaths(paths = []) {
    const db = getDb();
    if (!db) return false;
    const clean = [...new Set((Array.isArray(paths) ? paths : [paths]).map(p => String(p || '').trim()).filter(Boolean))];
    if (clean.length === 0) return true;
    const { error } = await db.storage.from('dictation-audio').remove(clean);
    clean.forEach(p => dictationAudioUrlCache.delete(p));
    if (error) throw error;
    return true;
  }

  async function getDictationAudioPlayUrlMeta(filePath, { forceRefresh = false, ttlSec = 600 } = {}) {
    const db = getDb();
    if (!db || !filePath) return null;
    const cleanPath = String(filePath).trim();
    const helper = window.CustomAssignmentShared && window.CustomAssignmentShared.DictationAudioHelper;
    const effectiveTtl = Math.max(5, parseInt(ttlSec, 10) || 600);

    if (!forceRefresh && dictationAudioUrlCache.has(cleanPath)) {
      const cached = dictationAudioUrlCache.get(cleanPath);
      const stale = helper
        ? helper.shouldProactivelyRefresh(cached.createdAt, cached.ttlSec)
        : (!cached || !cached.expiresAt || cached.expiresAt <= Date.now() + 15000);
      if (cached && cached.url && !stale) return cached;
    }

    let meta;
    if (helper && typeof helper.createFreshSignedUrl === 'function') {
      meta = await helper.createFreshSignedUrl(db, 'dictation-audio', cleanPath, { ttlSec: effectiveTtl });
    } else {
      const { data, error } = await db.storage
        .from('dictation-audio')
        .createSignedUrl(cleanPath, effectiveTtl);
      if (error || !data || !data.signedUrl) {
        throw (error || new Error('Không lấy được đường dẫn phát âm thanh.'));
      }
      const createdAt = Date.now();
      meta = {
        url: data.signedUrl,
        createdAt,
        expiresAt: createdAt + effectiveTtl * 1000,
        ttlSec: effectiveTtl
      };
    }

    dictationAudioUrlCache.set(cleanPath, meta);
    return meta;
  }

  async function getDictationAudioPlayUrl(filePath, opts = {}) {
    const meta = await getDictationAudioPlayUrlMeta(filePath, opts);
    return meta ? meta.url : '';
  }

  async function getCustomAssignmentEditor(assignmentId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('get_custom_assignment_editor', {
      p_assignment_id: assignmentId || null
    });
    if (error) throw error;
    return data;
  }

  async function getVocabDistractorPool(vocabIds = []) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('get_vocab_distractor_pool', {
      p_vocabulary_ids: Array.isArray(vocabIds) ? vocabIds : []
    });
    if (error) throw error;
    return data;
  }

  async function getCustomAssignmentResultsAndStats(assignmentId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('get_custom_assignment_results_and_stats', {
      p_assignment_id: assignmentId || null
    });
    if (error) throw error;
    return data;
  }

  async function getTeacherAttemptDetail(attemptId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('get_teacher_attempt_detail', {
      p_attempt_id: attemptId || null
    });
    if (error) throw error;
    return data;
  }

  // ===========================================================================
  // CHUẨN HÓA & TỰ GIÃN Ô NHẬN XÉT NHIỀU DÒNG CỦA GIÁO VIÊN (VIỆC 2)
  // ===========================================================================
  const DEFAULT_NOTE_MAX_LEN = 2000;

  function normalizeMultilineNote(raw, maxLen = DEFAULT_NOTE_MAX_LEN) {
    const str = (raw === null || raw === undefined) ? '' : String(raw);
    // Đổi \r\n và \r thành \n; bỏ khoảng trắng đầu/cuối; rút gọn > 2 dòng trống liên tiếp (4+ \n) thành 2 dòng trống (3 \n)
    const normalized = str
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/\n{4,}/g, '\n\n\n')
      .trim();
    const limit = Math.max(1, Number(maxLen) || DEFAULT_NOTE_MAX_LEN);
    return {
      text: normalized,
      length: normalized.length,
      maxLen: limit,
      isOverLimit: normalized.length > limit
    };
  }

  function toSingleLineExcerpt(raw, maxLen = 100) {
    const str = (raw === null || raw === undefined) ? '' : String(raw);
    const single = str.replace(/\r\n|\r|\n/g, ' ').replace(/\s+/g, ' ').trim();
    const limit = Math.max(10, Number(maxLen) || 100);
    if (!single) return '';
    if (single.length <= limit) return single;
    return single.slice(0, limit - 1).trimEnd() + '…';
  }

  function attachMultilineNoteFields(container = document, options = {}) {
    if (!container || typeof container.querySelectorAll !== 'function') return;
    const defaultMax = Math.max(1, Number(options.maxLen) || DEFAULT_NOTE_MAX_LEN);

    container.querySelectorAll('textarea.tn-auto-textarea').forEach(ta => {
      const maxLen = Math.max(1, parseInt(ta.getAttribute('data-max-len') || '', 10) || defaultMax);
      let counterEl = ta.nextElementSibling && ta.nextElementSibling.classList && ta.nextElementSibling.classList.contains('tn-counter')
        ? ta.nextElementSibling
        : null;
      if (!counterEl && ta.parentNode) {
        counterEl = document.createElement('div');
        counterEl.className = 'tn-counter';
        counterEl.setAttribute('aria-live', 'polite');
        ta.parentNode.insertBefore(counterEl, ta.nextSibling);
      }

      const syncUi = () => {
        // Tự co giãn từ 3 dòng tới tối đa 10 dòng (~240px) rồi cuộn
        ta.style.height = 'auto';
        const minH = 76;
        const maxH = 240;
        const nextH = Math.max(minH, Math.min(maxH, ta.scrollHeight || minH));
        ta.style.height = `${nextH}px`;
        ta.style.overflowY = (ta.scrollHeight > maxH) ? 'auto' : 'hidden';

        const len = normalizeMultilineNote(ta.value, maxLen).length;
        const over = len > maxLen;
        ta.classList.toggle('is-over-limit', over);
        if (counterEl) {
          counterEl.textContent = over
            ? `${len}/${maxLen} ký tự (vượt giới hạn ${len - maxLen} ký tự)`
            : `${len}/${maxLen}`;
          counterEl.classList.toggle('is-over', over);
        }
      };

      if (!ta._tnBound) {
        ta._tnBound = true;
        ta.addEventListener('input', syncUi);
        ta.addEventListener('keydown', (e) => {
          // Bấm Enter trong textarea luôn xuống dòng, không kích hoạt submit form của thẻ cha
          if (e.key === 'Enter') {
            e.stopPropagation();
          }
        });
      }
      syncUi();
    });
  }

  async function gradeCustomAttemptAnswers(attemptId, grades, options = {}) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const safeGrades = (Array.isArray(grades) ? grades : []).map(g => {
      const norm = normalizeMultilineNote(g && g.teacher_feedback, DEFAULT_NOTE_MAX_LEN);
      if (norm.isOverLimit) {
        throw new Error(`Ghi chú câu hỏi vượt quá ${norm.maxLen} ký tự (${norm.length}/${norm.maxLen}). Vui lòng rút gọn trước khi lưu.`);
      }
      return {
        ...g,
        teacher_feedback: norm.text
      };
    });

    const sendNotification = options && options.sendNotification !== undefined
      ? Boolean(options.sendNotification)
      : true;

    const { data, error } = await db.rpc('grade_custom_attempt_answers', {
      p_attempt_id: attemptId || null,
      p_grades: safeGrades,
      p_send_notification: sendNotification
    });
    if (error) {
      const code = String(error.code || '');
      const msg = String(error.message || '');
      if (code === 'PGRST202' || msg.includes('p_send_notification')) {
        const fb = await db.rpc('grade_custom_attempt_answers', {
          p_attempt_id: attemptId || null,
          p_grades: safeGrades
        });
        if (fb.error) throw fb.error;
        return fb.data;
      }
      throw error;
    }
    return data;
  }

  async function createAssignment({
    classId,
    lessonId,
    title,
    description,
    dueDate,
    rewardXp,
    assignmentType,
    sortOrder,
    speakingPrompt,
    speakingPinyin,
    speakingSampleAudioUrl,
    listeningAudioUrl,
    listeningQuestions
  }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const payload = {
      class_id: classId || null,
      lesson_id: lessonId || null,
      title: title.trim(),
      description: description ? description.trim() : null,
      due_date: dueDate || null,
      reward_xp: parseInt(rewardXp || 30, 10),
      allow_late: true,
      assignment_type: assignmentType || 'vocabulary',
      sort_order: parseInt(sortOrder || 1, 10)
    };

    if (assignmentType === 'speaking') {
      payload.speaking_prompt = speakingPrompt ? speakingPrompt.trim() : null;
      payload.speaking_pinyin = speakingPinyin ? speakingPinyin.trim() : null;
      payload.speaking_sample_audio_url = speakingSampleAudioUrl ? speakingSampleAudioUrl.trim() : null;
    } else if (assignmentType === 'listening') {
      payload.listening_audio_url = listeningAudioUrl ? listeningAudioUrl.trim() : null;
      payload.listening_questions = listeningQuestions || null;
    }

    const { data, error } = await db
      .from('assignments')
      .insert([payload])
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function updateAssignment(assignmentId, {
    title,
    description,
    dueDate,
    rewardXp,
    assignmentType,
    sortOrder,
    speakingPrompt,
    speakingPinyin,
    speakingSampleAudioUrl,
    listeningAudioUrl,
    listeningQuestions
  }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const payload = {};
    if (title !== undefined) payload.title = title.trim();
    if (description !== undefined) payload.description = description ? description.trim() : null;
    if (dueDate !== undefined) payload.due_date = dueDate || null;
    if (rewardXp !== undefined) payload.reward_xp = parseInt(rewardXp || 30, 10);
    if (assignmentType !== undefined) payload.assignment_type = assignmentType;
    if (sortOrder !== undefined) payload.sort_order = parseInt(sortOrder, 10);

    if (assignmentType === 'speaking') {
      payload.speaking_prompt = speakingPrompt ? speakingPrompt.trim() : null;
      payload.speaking_pinyin = speakingPinyin ? speakingPinyin.trim() : null;
      payload.speaking_sample_audio_url = speakingSampleAudioUrl ? speakingSampleAudioUrl.trim() : null;
    } else if (assignmentType === 'listening') {
      payload.listening_audio_url = listeningAudioUrl ? listeningAudioUrl.trim() : null;
      payload.listening_questions = listeningQuestions || null;
    }

    const { data, error } = await db
      .from('assignments')
      .update(payload)
      .eq('id', assignmentId)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function getLessonAssignments(lessonId) {
    const db = getDb();
    if (!db) return [];
    const { data, error } = await db
      .from('assignments')
      .select('*')
      .eq('lesson_id', lessonId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) throw error;
    return data || [];
  }

  async function reorderLessonVocabularies(lessonId, vocabIds) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('reorder_lesson_vocabularies', {
      p_lesson_id: lessonId,
      p_vocab_ids: vocabIds
    });
    if (error) throw error;
    return data;
  }

  async function saveLessonVocabularies(lessonId, vocabIds) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('save_lesson_vocabularies', {
      p_lesson_id: lessonId,
      p_vocab_ids: vocabIds
    });
    if (error) throw error;
    return data;
  }

  async function reorderLessonSlides(lessonId, slideIds) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('reorder_lesson_slides', {
      p_lesson_id: lessonId,
      p_slide_ids: slideIds
    });
    if (error) throw error;
    return data;
  }

  async function reorderLessonAssignments(lessonId, assignmentIds) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('reorder_lesson_assignments', {
      p_lesson_id: lessonId,
      p_assignment_ids: assignmentIds
    });
    if (error) throw error;
    return data;
  }

  async function checkDuplicateVocabInCurriculum(curriculumId, lessonId, vocabIds) {
    const db = getDb();
    if (!db) return [];
    try {
      const { data, error } = await db.rpc('check_duplicate_vocab_in_curriculum', {
        p_curriculum_id: curriculumId,
        p_lesson_id: lessonId || null,
        p_vocab_ids: vocabIds
      });
      if (!error && data) return data;
    } catch (e) {
      console.warn('check_duplicate_vocab_in_curriculum error:', e);
    }
    return [];
  }

  async function getLessonFullComposition(lessonId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    try {
      const { data, error } = await db.rpc('get_lesson_full_composition', {
        p_lesson_id: lessonId
      });
      if (!error && data) return data;
    } catch (e) {
      console.warn('get_lesson_full_composition RPC error, falling back:', e);
    }

    const [lesson, vocabularies, slides, assignments] = await Promise.all([
      getLessonById(lessonId),
      getLessonVocabularies(lessonId),
      getLessonSlides(lessonId),
      getLessonAssignments(lessonId)
    ]);

    return {
      lesson,
      vocabularies,
      slides,
      assignments
    };
  }

  async function deleteAssignment(assignmentId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    let dictationPaths = [];
    try {
      const { data: pathsData } = await db.rpc('get_assignment_dictation_audio_paths', {
        p_assignment_id: assignmentId
      });
      if (Array.isArray(pathsData)) dictationPaths = pathsData;
    } catch (_) {}

    const { error } = await db.from('assignments').delete().eq('id', assignmentId);
    if (error) throw error;

    if (dictationPaths.length > 0) {
      try {
        await deleteDictationAudioPaths(dictationPaths);
      } catch (storageErr) {
        console.warn('Đã xóa bài tập nhưng dọn file audio nghe viết chưa hoàn tất:', storageErr);
      }
    }
    return true;
  }

  async function getAssignmentSubmissions(assignmentId, classId) {
    const db = getDb();
    if (!db) return [];

    // Chạy song song:
    // 1. Danh sách học sinh trong lớp
    // 2. Bài nộp tổng hợp (assignment_submissions)
    // 3. Chi tiết bài nộp ghi âm kèm các bản ghi con takes và danh sách nhận xét giọng nói
    const [studentsRes, subsRes, recsRes] = await Promise.all([
      db.from('enrollments')
        .select('student:profiles(id, display_name, username, avatar_url)')
        .eq('class_id', classId)
        .eq('status', 'active'),
      db.from('assignment_submissions')
        .select('*')
        .eq('assignment_id', assignmentId),
      db.from('recording_submissions')
        .select(`
          id, student_id, assignment_id, status, score, raw_score, is_late, late_penalty_percent, supplement_count, last_supplement_at, teacher_comment, teacher_audio_url, teacher_audio_mime, teacher_audio_duration, audio_url, created_at,
          recordings:submission_recordings(id, position, storage_path, mime_type, duration_seconds, teacher_note, is_supplement, supplement_added_at),
          feedback_audios:recording_feedback_audios(id, position, storage_path, mime_type, duration_seconds, label)
        `)
        .eq('assignment_id', assignmentId)
    ]);

    if (studentsRes.error) throw studentsRes.error;
    if (subsRes.error) throw subsRes.error;
    let recsData = recsRes.data || [];
    if (recsRes.error) {
      const recErrCode = String(recsRes.error.code || '');
      const recErrMsg = String(recsRes.error.message || '');
      const missingFeedbackTbl = recErrCode === 'PGRST200' || recErrMsg.includes('recording_feedback_audios');
      const missingTakeNote = recErrCode === '42703' || recErrMsg.includes('teacher_note') || recErrMsg.includes('is_supplement') || recErrMsg.includes('raw_score') || recErrMsg.includes('supplement_count');
      if (missingFeedbackTbl || missingTakeNote) {
        const takeCols = missingTakeNote
          ? 'id, position, storage_path, mime_type, duration_seconds'
          : 'id, position, storage_path, mime_type, duration_seconds, teacher_note';
        const fbSel = missingFeedbackTbl
          ? `id, student_id, assignment_id, status, score, teacher_comment, teacher_audio_url, teacher_audio_mime, teacher_audio_duration, audio_url, created_at, recordings:submission_recordings(${takeCols})`
          : `id, student_id, assignment_id, status, score, teacher_comment, teacher_audio_url, teacher_audio_mime, teacher_audio_duration, audio_url, created_at, recordings:submission_recordings(${takeCols}), feedback_audios:recording_feedback_audios(id, position, storage_path, mime_type, duration_seconds, label)`;
        const fbRecs = await db.from('recording_submissions')
          .select(fbSel)
          .eq('assignment_id', assignmentId);
        if (!fbRecs.error) {
          recsData = fbRecs.data || [];
        } else {
          // Thử fallback tối giản nhất
          const minRecs = await db.from('recording_submissions')
            .select('id, student_id, assignment_id, status, score, teacher_comment, teacher_audio_url, teacher_audio_mime, teacher_audio_duration, audio_url, created_at, recordings:submission_recordings(id, position, storage_path, mime_type, duration_seconds)')
            .eq('assignment_id', assignmentId);
          if (!minRecs.error) recsData = minRecs.data || [];
          else console.warn('Lỗi tải recording_submissions:', minRecs.error);
        }
      } else {
        console.warn('Lỗi tải recording_submissions:', recsRes.error);
      }
    }

    const subMap = {};
    (subsRes.data || []).forEach(s => { subMap[s.student_id] = s; });

    const recMap = {};
    recsData.forEach(r => { recMap[r.student_id] = r; });

    return (studentsRes.data || []).map(item => {
      const student = item.student || null;
      const stId = student ? student.id : null;
      const baseSub = stId ? subMap[stId] : null;
      const recSub = stId ? recMap[stId] : null;

      let finalSub = null;
      if (baseSub || recSub) {
        finalSub = { ...(baseSub || {}) };

        if (recSub) {
          finalSub.recording_id = recSub.id;
          finalSub.status = (recSub.status === 'graded') ? 'graded' : (finalSub.status || recSub.status || 'submitted');
          finalSub.score = (recSub.score !== null && recSub.score !== undefined) ? recSub.score : finalSub.score;
          finalSub.raw_score = (recSub.raw_score !== null && recSub.raw_score !== undefined) ? recSub.raw_score : finalSub.raw_score;
          finalSub.is_late = Boolean(finalSub.is_late || recSub.is_late || finalSub.status === 'late');
          finalSub.late_penalty_percent = Number(recSub.late_penalty_percent || finalSub.late_penalty_percent || (finalSub.is_late ? 50 : 0));
          finalSub.supplement_count = Number(recSub.supplement_count || 0);
          finalSub.last_supplement_at = recSub.last_supplement_at || null;
          finalSub.teacher_comment = recSub.teacher_comment || finalSub.teacher_comment || null;
          finalSub.teacher_audio_url = recSub.teacher_audio_url || finalSub.teacher_audio_url || null;
          finalSub.teacher_audio_mime = recSub.teacher_audio_mime || finalSub.teacher_audio_mime || 'audio/webm';
          finalSub.teacher_audio_duration = recSub.teacher_audio_duration || finalSub.teacher_audio_duration || 0;
          finalSub.completed_at = finalSub.completed_at || recSub.created_at;
          finalSub.feedback_audios = window.normalizeFeedbackAudiosList(
            recSub.feedback_audios,
            finalSub.teacher_audio_url,
            finalSub.teacher_audio_mime,
            finalSub.teacher_audio_duration
          );

          if (recSub.recordings && Array.isArray(recSub.recordings) && recSub.recordings.length > 0) {
            finalSub.recordings = [...recSub.recordings].sort((a, b) => (a.position || 1) - (b.position || 1));
          } else if (recSub.audio_url || finalSub.audio_url) {
            finalSub.recordings = [{
              id: 'legacy-take',
              position: 1,
              storage_path: recSub.audio_url || finalSub.audio_url,
              mime_type: 'audio/webm',
              duration_seconds: 0
            }];
          }
        } else {
          finalSub.feedback_audios = window.normalizeFeedbackAudiosList(
            finalSub.feedback_audios,
            finalSub.teacher_audio_url,
            finalSub.teacher_audio_mime,
            finalSub.teacher_audio_duration
          );
          if (finalSub.audio_url) {
            finalSub.recordings = [{
              id: 'legacy-take',
              position: 1,
              storage_path: finalSub.audio_url,
              mime_type: 'audio/webm',
              duration_seconds: 0
            }];
          }
        }
      }

      return {
        student,
        submission: finalSub
      };
    });
  }

  async function getRecordingsForGrading({ classId = 'all', status = 'all' } = {}) {
    const db = getDb();
    if (!db) return [];
    const buildQuery = (includeTakeNote, includeFeedbackAudios, includeSupplementCols) => {
      const recCols = includeTakeNote
        ? (includeSupplementCols
          ? 'id, position, storage_path, mime_type, duration_seconds, teacher_note, is_supplement, supplement_added_at'
          : 'id, position, storage_path, mime_type, duration_seconds, teacher_note')
        : 'id, position, storage_path, mime_type, duration_seconds';
      const fbPart = includeFeedbackAudios
        ? ',\n          feedback_audios:recording_feedback_audios(id, position, storage_path, mime_type, duration_seconds, label)'
        : '';
      let q = db
        .from('recording_submissions')
        .select(`
          *,
          recordings:submission_recordings(${recCols})${fbPart},
          student:profiles!recording_submissions_student_id_fkey(id, display_name, username, avatar_url),
          class:classes(id, name, level),
          lesson:lessons(id, order_index, title_zh, title_vi),
          assignment:assignments(id, title, reward_xp, due_date)
        `);
      if (classId && classId !== 'all') q = q.eq('class_id', classId);
      if (status && status !== 'all') q = q.eq('status', status);
      return q.order('created_at', { ascending: false });
    };

    let { data, error } = await buildQuery(true, true, true);
    if (error) {
      const code = String(error.code || '');
      const msg = String(error.message || '');
      const missingFeedbackTbl = code === 'PGRST200' || msg.includes('recording_feedback_audios');
      const missingSupplement = code === '42703' || msg.includes('is_supplement');
      const missingTakeNote = code === '42703' || msg.includes('teacher_note');
      if (missingFeedbackTbl || missingTakeNote || missingSupplement) {
        const fb = await buildQuery(!missingTakeNote, !missingFeedbackTbl, false);
        data = fb.data;
        error = fb.error;
        if (error) {
          const minFb = await buildQuery(false, false, false);
          data = minFb.data;
          error = minFb.error;
        }
      }
    }
    if (error) throw error;

    const list = data || [];
    // Chuẩn hóa danh sách bản ghi con (takes) và danh sách file nhận xét của giáo viên
    list.forEach(rec => {
      if (!rec || typeof rec !== 'object') return;
      try {
        if (rec.recordings && Array.isArray(rec.recordings) && rec.recordings.length > 0) {
          rec.recordings.sort((a, b) => (Number(a && a.position) || 1) - (Number(b && b.position) || 1));
        } else if (rec.audio_url) {
          rec.recordings = [{
            id: `legacy-${rec.id}`,
            submission_id: rec.id,
            position: 1,
            storage_path: rec.audio_url,
            mime_type: 'audio/webm',
            duration_seconds: 0
          }];
        } else {
          rec.recordings = [];
        }
        rec.feedback_audios = window.normalizeFeedbackAudiosList(
          rec.feedback_audios,
          rec.teacher_audio_url,
          rec.teacher_audio_mime,
          rec.teacher_audio_duration
        );
      } catch (rowErr) {
        console.error('Lỗi chuẩn hóa bản ghi bài nộp:', rec && rec.id, rowErr);
        rec.recordings = Array.isArray(rec.recordings) ? rec.recordings : [];
        rec.feedback_audios = [];
      }
    });

    return list;
  }

  function generateVoiceFeedbackUuid() {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
      }
    } catch (_) { /* ignore */ }
    return 'vf-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function inferVoiceFeedbackFormat(blobOrFile) {
    const rawMime = String((blobOrFile && blobOrFile.type) || '').toLowerCase().trim();
    const rawName = String((blobOrFile && blobOrFile.name) || '').toLowerCase().trim();
    const dotIdx = rawName.lastIndexOf('.');
    const nameExt = dotIdx >= 0 ? rawName.slice(dotIdx + 1) : '';

    if (nameExt === 'mp3' || rawMime.includes('mpeg') || rawMime === 'audio/mp3') {
      return { mime: 'audio/mpeg', ext: 'mp3' };
    }
    if (nameExt === 'm4a' || rawMime.includes('x-m4a') || rawMime === 'audio/m4a') {
      return { mime: 'audio/mp4', ext: 'm4a' };
    }
    if (nameExt === 'mp4' || rawMime.includes('mp4')) {
      return { mime: 'audio/mp4', ext: 'mp4' };
    }
    if (nameExt === 'aac' || rawMime.includes('aac')) {
      return { mime: 'audio/aac', ext: 'aac' };
    }
    if (nameExt === 'wav' || rawMime.includes('wav')) {
      return { mime: 'audio/wav', ext: 'wav' };
    }
    if (nameExt === 'ogg' || rawMime.includes('ogg')) {
      return { mime: 'audio/ogg', ext: 'ogg' };
    }
    return { mime: rawMime || 'audio/webm', ext: 'webm' };
  }

  function normalizeRecordingStoragePath(rawPath) {
    if (!rawPath) return '';
    let p = String(rawPath).trim();
    if (!p) return '';
    if (p.includes('/recordings/')) {
      p = p.split('/recordings/')[1].split('?')[0];
    }
    return p.replace(/^\/+/, '');
  }

  /**
   * Tải file nhận xét bằng giọng nói của giáo viên lên bucket 'recordings'
   * @param {Blob|File} audioBlob
   * @param {string} teacherId
   * @param {string} submissionId
   * @param {{ onProgress?: function, signal?: AbortSignal }} [options]
   */
  async function uploadTeacherVoiceFeedback(audioBlob, teacherId, submissionId, options = {}) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối.');

    if (!audioBlob || typeof audioBlob.size !== 'number' || audioBlob.size <= 0) {
      throw new Error('Tệp âm thanh trống (0 byte). Vui lòng thu lại hoặc chọn tệp khác.');
    }
    const MAX_BYTES = 5 * 1024 * 1024;
    if (audioBlob.size > MAX_BYTES) {
      throw new Error('Tệp âm thanh vượt quá 5MB. Vui lòng rút gọn hoặc chọn tệp nhẹ hơn.');
    }

    const onProgress = (options && typeof options.onProgress === 'function') ? options.onProgress : null;
    const signal = (options && options.signal) ? options.signal : null;
    if (signal && signal.aborted) {
      const abortErr = new Error('Đã hủy tải tệp âm thanh lên.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const { mime, ext } = inferVoiceFeedbackFormat(audioBlob);
    const safeSubId = String(submissionId || 'feedback').replace(/[^a-zA-Z0-9_-]/g, '');
    const uuid = generateVoiceFeedbackUuid();
    const fileName = `teacher_feedback/${safeSubId}/${uuid}.${ext}`;

    if (onProgress) onProgress(20);
    const { data, error } = await db.storage
      .from('recordings')
      .upload(fileName, audioBlob, {
        contentType: mime,
        upsert: false
      });

    if (error) throw error;

    if (signal && signal.aborted) {
      try {
        if (data && data.path) {
          await db.storage.from('recordings').remove([data.path]);
        }
      } catch (_) { /* ignore cleanup error */ }
      const abortErr = new Error('Đã hủy tải tệp âm thanh lên.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    if (onProgress) onProgress(100);
    return {
      path: data.path,
      mime_type: mime,
      extension: ext
    };
  }

  /**
   * Xóa các file nhận xét giọng nói trong Storage bằng Storage API (không xóa trực tiếp storage.objects)
   */
  async function deleteTeacherVoiceFeedbackFiles(paths = []) {
    const db = getDb();
    if (!db || !Array.isArray(paths) || paths.length === 0) return { removed: 0 };
    const cleanPaths = Array.from(new Set(
      paths.map(normalizeRecordingStoragePath).filter(Boolean)
    ));
    if (cleanPaths.length === 0) return { removed: 0 };
    const { error } = await db.storage.from('recordings').remove(cleanPaths);
    if (error) throw error;
    return { removed: cleanPaths.length };
  }

  async function gradeRecording({
    submissionId,
    recordingId,
    score,
    comment,
    teacherAudioUrl,
    teacherAudioMime,
    teacherAudioDuration,
    feedbackAudios,
    takeNotes,
    sendNotification = true
  }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const recId = recordingId || submissionId;
    if (!recId) throw new Error('Thiếu mã bài nộp ghi âm (recordingId)');

    const parsedScore = parseInt(score, 10);
    if (isNaN(parsedScore) || parsedScore < 0 || parsedScore > 100) {
      throw new Error('Điểm số phải là số từ 0 đến 100');
    }

    const normComment = normalizeMultilineNote(comment, DEFAULT_NOTE_MAX_LEN);
    if (normComment.isOverLimit) {
      throw new Error(`Lời nhận xét chung vượt quá ${normComment.maxLen} ký tự (${normComment.length}/${normComment.maxLen}). Vui lòng rút gọn trước khi lưu.`);
    }

    let cleanTakeNotes = null;
    if (Array.isArray(takeNotes) && takeNotes.length > 0) {
      cleanTakeNotes = takeNotes.map((tn, idx) => {
        const normNote = normalizeMultilineNote(tn && tn.teacher_note, DEFAULT_NOTE_MAX_LEN);
        if (normNote.isOverLimit) {
          throw new Error(`Ghi chú Bản ghi ${idx + 1} vượt quá ${normNote.maxLen} ký tự (${normNote.length}/${normNote.maxLen}). Vui lòng rút gọn trước khi lưu.`);
        }
        const takeId = (tn && (tn.recording_id || tn.id)) || null;
        return {
          ...tn,
          id: takeId,
          recording_id: takeId,
          teacher_note: normNote.text
        };
      });
    }

    let cleanFeedbackAudios = null;
    let firstAudioUrl = teacherAudioUrl || null;
    let firstAudioMime = teacherAudioMime || 'audio/webm';
    let firstAudioDur = teacherAudioDuration || 0;

    if (Array.isArray(feedbackAudios)) {
      if (feedbackAudios.length > 10) {
        throw new Error('Mỗi bài chấm chỉ hỗ trợ tối đa 10 lời nhận xét bằng giọng nói.');
      }
      cleanFeedbackAudios = feedbackAudios.map((fa, idx) => {
        const storagePath = String((fa && fa.storage_path) || '').trim();
        if (!storagePath) {
          throw new Error(`Lời nhận xét giọng nói số ${idx + 1} thiếu đường dẫn tệp âm thanh.`);
        }
        const label = String((fa && fa.label) || '').replace(/\r?\n/g, ' ').trim();
        if (label.length > 120) {
          throw new Error(`Tiêu đề lời nhận xét số ${idx + 1} vượt quá 120 ký tự.`);
        }
        return {
          position: idx + 1,
          storage_path: storagePath,
          mime_type: (fa && fa.mime_type) ? String(fa.mime_type).trim() : 'audio/webm',
          duration_seconds: Math.max(0, Math.round(Number((fa && fa.duration_seconds) || 0))),
          label: label || null
        };
      });
      if (cleanFeedbackAudios.length > 0) {
        firstAudioUrl = cleanFeedbackAudios[0].storage_path;
        firstAudioMime = cleanFeedbackAudios[0].mime_type;
        firstAudioDur = cleanFeedbackAudios[0].duration_seconds;
      } else {
        firstAudioUrl = null;
        firstAudioMime = null;
        firstAudioDur = 0;
      }
    }

    const baseParams = {
      p_recording_id: recId,
      p_submission_id: recId,
      p_score: parsedScore,
      p_comment: normComment.text,
      p_teacher_audio_url: firstAudioUrl,
      p_teacher_audio_mime: firstAudioMime || 'audio/webm',
      p_teacher_audio_duration: firstAudioDur || 0
    };

    const paramsV51 = {
      ...baseParams,
      p_take_notes: cleanTakeNotes,
      p_send_notification: sendNotification !== false,
      p_feedback_audios: cleanFeedbackAudios
    };

    const { data, error } = await db.rpc('grade_recording_submission', paramsV51);
    if (error) {
      const code = String(error.code || '');
      const msg = String(error.message || '');
      if (code === 'PGRST202' || msg.includes('p_feedback_audios')) {
        const paramsV48 = {
          ...baseParams,
          p_take_notes: cleanTakeNotes,
          p_send_notification: sendNotification !== false
        };
        const fb48 = await db.rpc('grade_recording_submission', paramsV48);
        if (!fb48.error) return fb48.data;
        const fb48Code = String(fb48.error.code || '');
        const fb48Msg = String(fb48.error.message || '');
        if (fb48Code === 'PGRST202' || fb48Msg.includes('p_take_notes') || fb48Msg.includes('p_send_notification')) {
          const fb = await db.rpc('grade_recording_submission', baseParams);
          if (fb.error) throw fb.error;
          return fb.data;
        }
        throw fb48.error;
      }
      if (msg.includes('p_take_notes') || msg.includes('p_send_notification')) {
        const fb = await db.rpc('grade_recording_submission', baseParams);
        if (fb.error) throw fb.error;
        return fb.data;
      }
      throw error;
    }
    return data;
  }

  async function getAudioPlayUrl(audioPath) {
    const db = getDb();
    if (!db || !audioPath) return '';
    if (audioPath.startsWith('http://') || audioPath.startsWith('https://')) return audioPath;
    const { data, error } = await db.storage.from('recordings').createSignedUrl(audioPath, 3600);
    if (error || !data) {
      const { data: pubData } = db.storage.from('recordings').getPublicUrl(audioPath);
      return pubData ? pubData.publicUrl : audioPath;
    }
    return data.signedUrl;
  }

  async function getAudioPlayUrlStrict(audioPath) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối.');
    if (!audioPath) throw new Error('Thiếu đường dẫn tệp ghi âm.');
    if (audioPath.startsWith('http://') || audioPath.startsWith('https://')) return audioPath;
    const { data, error } = await db.storage.from('recordings').createSignedUrl(audioPath, 3600);
    if (error || !data || !data.signedUrl) {
      throw (error || new Error('Không tạo được liên kết nghe tệp ghi âm.'));
    }
    return data.signedUrl;
  }

  /**
   * Xóa một bản ghi con (take) cụ thể bằng Storage API
   */
  async function deleteRecordingTake(takeId, storagePath) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    if (storagePath) {
      let cleanPath = storagePath;
      if (cleanPath.startsWith('http://') || cleanPath.startsWith('https://')) {
        const parts = cleanPath.split('/recordings/');
        if (parts.length > 1) {
          cleanPath = parts[1].split('?')[0];
        }
      }
      try {
        await db.storage.from('recordings').remove([cleanPath]);
      } catch (storageErr) {
        console.warn('Lỗi khi xóa file Storage của take:', storageErr);
      }
    }

    if (takeId && !takeId.startsWith('legacy-')) {
      const { error } = await db.from('submission_recordings').delete().eq('id', takeId);
      if (error) throw error;
    }
    return true;
  }

  async function deleteRecordingFile(recordingId, audioPath) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    // 1. Tìm tất cả các file storage liên quan đến bài nộp (cả takes và voice feedback)
    const filesToDelete = [];
    if (audioPath) {
      let clean = audioPath;
      if (clean.includes('/recordings/')) clean = clean.split('/recordings/')[1].split('?')[0];
      filesToDelete.push(clean);
    }

    try {
      const { data: takes } = await db
        .from('submission_recordings')
        .select('storage_path')
        .eq('submission_id', recordingId);

      if (takes && takes.length > 0) {
        takes.forEach(t => {
          if (t.storage_path) {
            let p = t.storage_path;
            if (p.includes('/recordings/')) p = p.split('/recordings/')[1].split('?')[0];
            if (!filesToDelete.includes(p)) filesToDelete.push(p);
          }
        });
      }

      // Kiểm tra danh sách nhiều file audio nhận xét (bảng recording_feedback_audios)
      try {
        const { data: fbAudios } = await db
          .from('recording_feedback_audios')
          .select('storage_path')
          .eq('submission_id', recordingId);
        if (Array.isArray(fbAudios) && fbAudios.length > 0) {
          fbAudios.forEach(a => {
            const p = normalizeRecordingStoragePath(a && a.storage_path);
            if (p && !filesToDelete.includes(p)) filesToDelete.push(p);
          });
        }
      } catch (_) { /* bỏ qua nếu bảng chưa được tạo */ }

      // Kiểm tra xem có file audio nhận xét của giáo viên không (cột cũ)
      const { data: recRow } = await db
        .from('recording_submissions')
        .select('teacher_audio_url')
        .eq('id', recordingId)
        .maybeSingle();

      if (recRow && recRow.teacher_audio_url) {
        const tp = normalizeRecordingStoragePath(recRow.teacher_audio_url);
        if (tp && !filesToDelete.includes(tp)) filesToDelete.push(tp);
      }

      // Xóa tất cả các file trong Storage bằng Storage API
      if (filesToDelete.length > 0) {
        await db.storage.from('recordings').remove(filesToDelete);
      }
    } catch (storageErr) {
      console.warn('Lỗi khi dọn dẹp Storage:', storageErr);
    }

    const { error } = await db.from('recording_submissions').delete().eq('id', recordingId);
    if (error) throw error;
    return true;
  }

  // ===========================================================================
  // 7. MỞ KHÓA BÀI THỦ CÔNG THEO LỚP (MANUAL UNLOCKS)
  // ===========================================================================

  async function getClassLessonUnlocks(classId) {
    const db = getDb();
    if (!db) return {};

    const { data, error } = await db
      .from('class_lesson_unlocks')
      .select('lesson_id, is_unlocked')
      .eq('class_id', classId);

    if (error) throw error;

    const map = {};
    (data || []).forEach(u => {
      map[u.lesson_id] = u.is_unlocked;
    });
    return map;
  }

  async function setLessonUnlockForClass(classId, lessonId, isUnlocked) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db
      .from('class_lesson_unlocks')
      .upsert([{
        class_id: classId,
        lesson_id: lessonId,
        is_unlocked: isUnlocked,
        unlocked_at: new Date().toISOString()
      }], { onConflict: 'class_id,lesson_id' })
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  // ===========================================================================
  // 8. CHUYỂN CẤP / CHUYỂN LỚP (PROMOTION FLOW: HSK1 -> HSK2)
  // ===========================================================================

  async function promoteOrTransferStudent(
    studentId,
    oldClassId,
    newClassId,
    note = 'Hoàn thành khóa học, lên cấp mới',
    allowReview = true
  ) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    let { data, error } = await db.rpc('promote_or_transfer_student', {
      p_student_id: studentId,
      p_old_class_id: oldClassId,
      p_new_class_id: newClassId,
      p_note: note,
      p_allow_review: Boolean(allowReview)
    });

    // Tương thích ngược nếu DB chưa chạy Migration 46
    if (error && (error.code === 'PGRST202' || (error.message && error.message.includes('Could not find the function')))) {
      const retry = await db.rpc('promote_or_transfer_student', {
        p_student_id: studentId,
        p_old_class_id: oldClassId,
        p_new_class_id: newClassId,
        p_note: note
      });
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      console.error('Lỗi chuyển lớp học sinh:', error);
      throw error;
    }

    return data;
  }

  async function getClassStudentsPastReviewStatus(classId) {
    const db = getDb();
    if (!db || !classId) return [];
    const { data, error } = await db.rpc('get_class_students_past_review_status', {
      p_class_id: classId
    });
    if (error) {
      if (error.code === 'PGRST202' || (error.message && error.message.includes('Could not find the function'))) {
        return [];
      }
      throw error;
    }
    return (data && Array.isArray(data.items)) ? data.items : [];
  }

  async function setStudentPastReviewAccess(enrollmentId, allowReview) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('set_student_past_review_access', {
      p_enrollment_id: enrollmentId,
      p_allow_review: Boolean(allowReview)
    });
    if (error) throw error;
    return data;
  }

  async function getClassLessonReviewMatrix(classId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_class_lesson_review_matrix', {
      p_class_id: classId
    });
    if (error) throw error;
    return data;
  }

  // ===========================================================================
  // 9. CẤU HÌNH THÔNG BÁO KẾT QUẢ / POPUP FEEDBACK (RESULT FEEDBACKS)
  // ===========================================================================

  async function getFeedbacks({ eventType = 'all' } = {}) {
    const db = getDb();
    if (!db) return [];

    let query = db.from('result_feedbacks').select('*');
    if (eventType && eventType !== 'all') {
      query = query.eq('event_type', eventType);
    }

    query = query
      .order('event_type', { ascending: true })
      .order('min_score', { ascending: true, nullsFirst: false })
      .order('sort_order', { ascending: true });

    const { data, error } = await query;
    if (error) {
      console.error('Lỗi tải danh sách feedback:', error);
      throw error;
    }
    return data || [];
  }

  async function createFeedback({ eventType, hasScore, minScore, maxScore, title, message, imageUrl, btnText, isActive, sortOrder }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db
      .from('result_feedbacks')
      .insert([{
        event_type: eventType,
        has_score: Boolean(hasScore),
        min_score: (hasScore && minScore !== '' && minScore !== null) ? parseInt(minScore, 10) : null,
        max_score: (hasScore && maxScore !== '' && maxScore !== null) ? parseInt(maxScore, 10) : null,
        title: title ? title.trim() : null,
        message: message.trim(),
        image_url: imageUrl.trim(),
        btn_text: btnText ? btnText.trim() : 'Tiếp tục',
        is_active: isActive !== undefined ? Boolean(isActive) : true,
        sort_order: parseInt(sortOrder || 1, 10)
      }])
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function updateFeedback(id, fields) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const updateData = {};
    if (fields.eventType !== undefined) updateData.event_type = fields.eventType;
    if (fields.hasScore !== undefined) updateData.has_score = Boolean(fields.hasScore);
    if (fields.minScore !== undefined) updateData.min_score = (fields.minScore !== '' && fields.minScore !== null) ? parseInt(fields.minScore, 10) : null;
    if (fields.maxScore !== undefined) updateData.max_score = (fields.maxScore !== '' && fields.maxScore !== null) ? parseInt(fields.maxScore, 10) : null;
    if (fields.title !== undefined) updateData.title = fields.title ? fields.title.trim() : null;
    if (fields.message !== undefined) updateData.message = fields.message.trim();
    if (fields.imageUrl !== undefined) updateData.image_url = fields.imageUrl.trim();
    if (fields.btnText !== undefined) updateData.btn_text = fields.btnText ? fields.btnText.trim() : 'Tiếp tục';
    if (fields.isActive !== undefined) updateData.is_active = Boolean(fields.isActive);
    if (fields.sortOrder !== undefined) updateData.sort_order = parseInt(fields.sortOrder, 10);
    updateData.updated_at = new Date().toISOString();

    const { data, error } = await db
      .from('result_feedbacks')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function deleteFeedback(id) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { error } = await db
      .from('result_feedbacks')
      .delete()
      .eq('id', id);

    if (error) throw error;
    return true;
  }

  async function uploadFeedbackImage(file) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    if (!file) throw new Error('Chưa chọn file ảnh');

    const ext = file.name ? file.name.split('.').pop().toLowerCase() : '';
    const allowedExts = ['jpg', 'jpeg', 'png', 'webp', 'gif'];
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (!allowedTypes.includes(file.type) && !allowedExts.includes(ext)) {
      throw new Error('Định dạng ảnh không hợp lệ! Chỉ chấp nhận file ảnh JPG, PNG, WEBP hoặc GIF.');
    }

    const maxSize = 2 * 1024 * 1024; // 2 MB
    if (file.size > maxSize) {
      throw new Error(`Dung lượng ảnh vượt quá 2MB (kích thước hiện tại: ${(file.size / (1024 * 1024)).toFixed(1)}MB)! Vui lòng nén nhỏ lại.`);
    }

    const safeExt = allowedExts.includes(ext) ? ext : 'png';
    const filePath = `feedback_${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${safeExt}`;

    const { error: uploadErr } = await db.storage
      .from('feedback-images')
      .upload(filePath, file, { cacheControl: '3600', upsert: true });

    if (uploadErr) {
      console.error('Lỗi tải ảnh lên Supabase Storage:', uploadErr);
      throw new Error('Không thể tải ảnh lên Supabase Storage: ' + (uploadErr.message || uploadErr));
    }

    const { data: pubData } = db.storage.from('feedback-images').getPublicUrl(filePath);
    return pubData ? pubData.publicUrl : '';
  }

  // ===========================================================================
  // 10. QUẢN LÝ SLIDE BÀI GIẢNG (LESSON SLIDES)
  // ===========================================================================

  async function getLessonSlides(lessonId) {
    const db = getDb();
    if (!db) return [];
    const { data, error } = await db
      .from('lesson_slides')
      .select('*')
      .eq('lesson_id', lessonId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) {
      console.error('Lỗi tải slide bài học:', error);
      throw error;
    }
    return data || [];
  }

  async function uploadLessonSlide({ lessonId, title, file }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    if (!file) throw new Error('Chưa chọn file slide');

    const fileName = file.name || '';
    const ext = fileName.split('.').pop().toLowerCase();
    if (!['pdf', 'pptx', 'ppt'].includes(ext)) {
      throw new Error('Định dạng file không hợp lệ! Chỉ chấp nhận file PDF (.pdf) hoặc PowerPoint (.pptx, .ppt).');
    }

    const maxSize = 20 * 1024 * 1024; // 20 MB
    if (file.size > maxSize) {
      throw new Error(`Dung lượng file vượt quá 20MB (kích thước hiện tại: ${(file.size / (1024 * 1024)).toFixed(1)}MB)!`);
    }

    const filePath = `${lessonId}/${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${ext}`;

    const { error: uploadErr } = await db.storage
      .from('lesson-slides')
      .upload(filePath, file, { cacheControl: '3600', upsert: true });

    if (uploadErr) {
      console.error('Lỗi tải slide lên Storage:', uploadErr);
      throw uploadErr;
    }

    const { count } = await db
      .from('lesson_slides')
      .select('*', { count: 'exact', head: true })
      .eq('lesson_id', lessonId);

    const { data, error } = await db
      .from('lesson_slides')
      .insert([{
        lesson_id: lessonId,
        title: title.trim(),
        file_path: filePath,
        file_type: ext,
        file_size: file.size,
        sort_order: (count || 0) + 1
      }])
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function deleteLessonSlide(slideId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');

    const { data, error } = await db.rpc('admin_delete_lesson_slide', { p_slide_id: slideId });
    if (error) throw error;

    if (data && data.file_path) {
      await db.storage.from('lesson-slides').remove([data.file_path]);
    }
    return true;
  }

  async function getLessonSlidesStorageStats() {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_lesson_slides_storage_stats');
    if (error) throw error;
    return data;
  }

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

  // ===========================================================================
  // 14. ĐẶT LẠI MẬT KHẨU & QUẢN LÝ TÀI KHOẢN NGƯỜI DÙNG (PROFILES & AUTH)
  // ===========================================================================

  /**
   * Tạo chuỗi mật khẩu ngẫu nhiên an toàn (mặc định 8 ký tự)
   * Sử dụng ký tự rõ ràng, dễ phân biệt
   */
  function generateRandomPassword(length = 8) {
    const charset = '23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ';
    let result = '';
    const cryptoObj = window.crypto || window.msCrypto;
    if (cryptoObj && cryptoObj.getRandomValues) {
      const values = new Uint32Array(length);
      cryptoObj.getRandomValues(values);
      for (let i = 0; i < length; i++) {
        result += charset[values[i] % charset.length];
      }
    } else {
      for (let i = 0; i < length; i++) {
        result += charset.charAt(Math.floor(Math.random() * charset.length));
      }
    }
    return result;
  }

  /**
   * Gọi hàm RPC admin_reset_password để cập nhật mật khẩu cho user
   */
  async function resetUserPassword(targetUserId, newPassword) {
    if (typeof window.adminResetPasswordDb === 'function') {
      return await window.adminResetPasswordDb(targetUserId, newPassword);
    }
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('admin_reset_password', {
      target_user_id: targetUserId,
      new_password: newPassword
    });
    if (error) throw error;
    return data;
  }

  /**
   * Lấy danh sách toàn bộ hồ sơ người dùng trong hệ thống
   * @param {Object} options - { search, role }
   */
  async function getAllProfiles(options = {}) {
    const db = getDb();
    if (!db) return [];

    let query = db
      .from('profiles')
      .select('id, username, display_name, phone, role, lifetime_xp, current_streak, created_at, avatar_url')
      .order('created_at', { ascending: false });

    if (options.role && options.role !== 'all') {
      query = query.eq('role', options.role);
    }

    const { data, error } = await query;
    if (error) {
      console.error('Lỗi tải danh sách profiles:', error);
      throw error;
    }

    let results = data || [];
    if (options.search && options.search.trim()) {
      const s = options.search.trim().toLowerCase();
      results = results.filter(p =>
        (p.username && p.username.toLowerCase().includes(s)) ||
        (p.display_name && p.display_name.toLowerCase().includes(s)) ||
        (p.phone && p.phone.toLowerCase().includes(s))
      );
    }

    return results;
  }

  /**
   * Khởi tạo bộ sự kiện cho modal đặt lại mật khẩu (#modal-reset-password)
   */
  let resetPasswordModalInitialized = false;
  function initResetPasswordModal(callbacks = {}) {
    if (resetPasswordModalInitialized) return;
    const modal = document.getElementById('modal-reset-password');
    if (!modal) return;

    resetPasswordModalInitialized = true;
    const form = document.getElementById('form-reset-password');
    const inputUserId = document.getElementById('reset-pwd-user-id');
    const inputNewPassword = document.getElementById('input-new-password');
    const btnGenerate = document.getElementById('btn-generate-password');
    const btnSubmit = document.getElementById('btn-submit-reset-password');
    const alertBox = document.getElementById('reset-pwd-alert');
    const successView = document.getElementById('reset-pwd-success-view');
    const resultBox = document.getElementById('reset-pwd-result-box');
    const btnCopy = document.getElementById('btn-copy-new-password');

    // Nút sinh mật khẩu ngẫu nhiên
    if (btnGenerate && inputNewPassword) {
      btnGenerate.addEventListener('click', function () {
        inputNewPassword.value = generateRandomPassword(8);
        inputNewPassword.focus();
        if (alertBox) {
          alertBox.className = 'alert';
          alertBox.textContent = '';
        }
      });
    }

    // Đóng modal
    document.querySelectorAll('[data-close="modal-reset-password"]').forEach(btn => {
      btn.addEventListener('click', () => {
        modal.classList.remove('active');
        if (form) form.reset();
        if (successView) successView.style.display = 'none';
        if (form) form.style.display = 'block';
        if (alertBox) {
          alertBox.className = 'alert';
          alertBox.textContent = '';
        }
      });
    });

    modal.addEventListener('click', function (e) {
      if (e.target === modal) {
        modal.classList.remove('active');
        if (form) form.reset();
        if (successView) successView.style.display = 'none';
        if (form) form.style.display = 'block';
      }
    });

    // Nút copy mật khẩu
    if (btnCopy && resultBox) {
      btnCopy.addEventListener('click', async function () {
        const textToCopy = resultBox.textContent.trim();
        if (!textToCopy) return;

        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(textToCopy);
          } else {
            const tempInput = document.createElement('input');
            tempInput.value = textToCopy;
            document.body.appendChild(tempInput);
            tempInput.select();
            document.execCommand('copy');
            document.body.removeChild(tempInput);
          }
          btnCopy.textContent = '✅ Đã sao chép vào bộ nhớ tạm!';
          setTimeout(() => {
            btnCopy.textContent = '📋 Sao chép mật khẩu';
          }, 3000);
        } catch (err) {
          console.warn('Không thể sao chép tự động:', err);
          alert('Mật khẩu: ' + textToCopy);
        }
      });
    }

    // Submit đổi mật khẩu
    if (form) {
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        const userId = inputUserId ? inputUserId.value.trim() : '';
        const newPassword = inputNewPassword ? inputNewPassword.value.trim() : '';

        if (!userId) {
          if (alertBox) {
            alertBox.className = 'alert alert-danger show';
            alertBox.textContent = 'Lỗi: Không xác định được người dùng.';
          }
          return;
        }

        if (!newPassword || newPassword.length < 6) {
          if (alertBox) {
            alertBox.className = 'alert alert-danger show';
            alertBox.textContent = 'Mật khẩu mới phải có tối thiểu 6 ký tự.';
          }
          return;
        }

        try {
          if (btnSubmit) {
            btnSubmit.disabled = true;
            btnSubmit.textContent = '⏳ Đang lưu mật khẩu...';
          }
          if (alertBox) {
            alertBox.className = 'alert';
            alertBox.textContent = '';
          }

          await resetUserPassword(userId, newPassword);

          // Chuyển sang màn hình hiển thị mật khẩu một lần
          if (form) form.style.display = 'none';
          if (successView) {
            successView.style.display = 'block';
            if (resultBox) resultBox.textContent = newPassword;
            const targetUsernameEl = document.getElementById('reset-pwd-target-username');
            const successUserEl = document.getElementById('reset-pwd-success-user');
            if (successUserEl && targetUsernameEl) {
              successUserEl.textContent = targetUsernameEl.textContent;
            }
          }

          if (typeof callbacks.onSuccess === 'function') {
            callbacks.onSuccess(userId, newPassword);
          }
        } catch (err) {
          if (alertBox) {
            alertBox.className = 'alert alert-danger show';
            alertBox.textContent = 'Lỗi: ' + (err.message || 'Không thể đặt lại mật khẩu.');
          }
        } finally {
          if (btnSubmit) {
            btnSubmit.disabled = false;
            btnSubmit.textContent = 'Lưu Mật Khẩu Mới';
          }
        }
      });
    }
  }

  /**
   * Mở modal đặt lại mật khẩu cho một user cụ thể
   * @param {Object} user - { id, username, displayName }
   */
  function openResetPasswordModal(user = {}) {
    initResetPasswordModal();
    const modal = document.getElementById('modal-reset-password');
    if (!modal) return;

    const form = document.getElementById('form-reset-password');
    const successView = document.getElementById('reset-pwd-success-view');
    const inputUserId = document.getElementById('reset-pwd-user-id');
    const targetName = document.getElementById('reset-pwd-target-name');
    const targetUsername = document.getElementById('reset-pwd-target-username');
    const inputNewPassword = document.getElementById('input-new-password');
    const alertBox = document.getElementById('reset-pwd-alert');
    const btnCopy = document.getElementById('btn-copy-new-password');

    if (inputUserId) inputUserId.value = user.id || '';
    if (targetName) targetName.textContent = user.displayName || user.username || 'Người dùng';
    if (targetUsername) targetUsername.textContent = user.username || '--';

    // Tạo sẵn mật khẩu ngẫu nhiên 8 ký tự cho tiện lợi
    const initialPass = generateRandomPassword(8);
    if (inputNewPassword) {
      inputNewPassword.value = initialPass;
    }

    if (alertBox) {
      alertBox.className = 'alert';
      alertBox.textContent = '';
    }
    if (btnCopy) {
      btnCopy.textContent = '📋 Sao chép mật khẩu';
    }

    if (form) form.style.display = 'block';
    if (successView) successView.style.display = 'none';

    modal.classList.add('active');
    if (inputNewPassword) {
      setTimeout(() => inputNewPassword.select(), 100);
    }
  }

  // ===========================================================================
  // 10. BẢNG XẾP HẠNG LỚP & ĐỐI SOÁT BÙ XP (CHO GIÁO VIÊN / ADMIN)
  // ===========================================================================

  async function getTeacherAccessibleClasses() {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_teacher_accessible_classes');
    if (error) throw error;
    return data || [];
  }

  async function getClassLeaderboardForTeacher(classId, period = 'week', limit = 100, offset = 0) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_class_leaderboard', {
      p_class_id: classId,
      p_period: period,
      p_limit: limit,
      p_offset: offset
    });
    if (error) throw error;
    return data || [];
  }

  async function getClassXpReconciliation(classId, studentIds = null, limit = 100, offset = 0) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const payload = {
      p_class_id: classId,
      p_limit: limit,
      p_offset: offset
    };
    if (Array.isArray(studentIds)) {
      payload.p_student_ids = studentIds;
    }
    const { data, error } = await db.rpc('get_class_xp_reconciliation', payload);
    if (error) throw error;
    return data || { class_id: classId, checked_at: new Date().toISOString(), summary: {}, students: [] };
  }

  async function getStudentXpAuditDetail(classId, studentId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_student_xp_audit_detail', {
      p_class_id: classId,
      p_student_id: studentId
    });
    if (error) throw error;
    return data || null;
  }

  // ===========================================================================
  // 14. TỰ HỌC (FLASHCARD RIÊNG CHO LỚP - GIÁO VIÊN / ADMIN)
  // ===========================================================================

  async function getClassSelfStudyDecks(classId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('teacher_get_class_self_study_decks', {
      p_class_id: classId
    });
    if (error) throw error;
    return Array.isArray(data) ? data : [];
  }

  async function upsertSelfStudyDeck({ classId, deckId = null, title, description = '', isActive = true }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('teacher_upsert_self_study_deck', {
      p_class_id: classId,
      p_deck_id: deckId || null,
      p_title: title,
      p_description: description || null,
      p_is_active: Boolean(isActive)
    });
    if (error) throw error;
    return data;
  }

  async function deleteSelfStudyDeck(deckId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('teacher_delete_self_study_deck', {
      p_deck_id: deckId
    });
    if (error) throw error;
    return data;
  }

  async function getSelfStudyCards(deckId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('teacher_get_self_study_cards', {
      p_deck_id: deckId
    });
    if (error) throw error;
    return Array.isArray(data) ? data : [];
  }

  async function upsertSelfStudyCard({
    deckId,
    cardId = null,
    hanzi,
    pinyin,
    meaningVi,
    exampleHanzi = '',
    examplePinyin = '',
    exampleVi = '',
    note = ''
  }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('teacher_upsert_self_study_card', {
      p_deck_id: deckId,
      p_card_id: cardId || null,
      p_hanzi: hanzi,
      p_pinyin: pinyin,
      p_meaning_vi: meaningVi,
      p_example_hanzi: exampleHanzi || null,
      p_example_pinyin: examplePinyin || null,
      p_example_vi: exampleVi || null,
      p_note: note || null
    });
    if (error) throw error;
    return data;
  }

  async function addWarehouseVocabToDeck(deckId, vocabIds) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('teacher_add_warehouse_vocab_to_deck', {
      p_deck_id: deckId,
      p_vocab_ids: vocabIds
    });
    if (error) throw error;
    return data;
  }

  async function deleteSelfStudyCard(cardId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('teacher_delete_self_study_card', {
      p_card_id: cardId
    });
    if (error) throw error;
    return data;
  }

  async function reorderSelfStudyCards(deckId, cardIds) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('teacher_reorder_self_study_cards', {
      p_deck_id: deckId,
      p_card_ids: cardIds
    });
    if (error) throw error;
    return data;
  }

  async function getClassSrsOverview(classId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('teacher_get_class_srs_overview', {
      p_class_id: classId
    });
    if (error) throw error;
    return data;
  }

  // ===========================================================================
  // THỐNG KÊ THỜI GIAN HỌC CỦA LỚP & LỊCH SỬ 8 TUẦN (PHẦN B)
  // ===========================================================================

  async function getClassStudyTime(classId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_class_study_time', {
      p_class_id: classId
    });
    if (error) throw error;
    return data;
  }

  async function getStudentStudyTimeHistory(classId, studentId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('get_student_study_time_history', {
      p_class_id: classId,
      p_student_id: studentId
    });
    if (error) throw error;
    return data;
  }

  // ===========================================================================
  // 15. BÀI ÔN CUỐI BÀI HỌC (GẮN TRỰC TIẾP VÀO BÀI HỌC, TÁCH BIỆT ASSIGNMENTS)
  // ===========================================================================
  const lessonReviewAudioUrlCache = new Map();

  async function adminGetLessonReview(lessonId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('admin_get_lesson_review', {
      p_lesson_id: lessonId
    });
    if (error) throw error;
    return data;
  }

  async function adminUpsertLessonReview({
    lessonId,
    title = 'Bài ôn cuối bài',
    description = null,
    isPublished = false,
    passScorePercent = 60,
    questions = []
  }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    const { data, error } = await db.rpc('admin_upsert_lesson_review', {
      p_lesson_id: lessonId,
      p_title: title || 'Bài ôn cuối bài',
      p_description: (description && String(description).trim()) ? String(description).trim() : null,
      p_is_published: Boolean(isPublished),
      p_pass_score_percent: Number.isFinite(parseInt(passScorePercent, 10)) ? parseInt(passScorePercent, 10) : 60,
      p_questions: Array.isArray(questions) ? questions : []
    });
    if (error) throw error;
    return data;
  }

  async function uploadLessonReviewAudio(lessonId, file) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối');
    if (!lessonId || !file) throw new Error('Thiếu thông tin bài học hoặc file âm thanh.');

    const fileName = file.name || 'audio.mp3';
    const ext = (fileName.split('.').pop() || '').toLowerCase();
    const allowedExt = ['mp3', 'm4a', 'wav', 'ogg', 'webm', 'aac'];
    if (!allowedExt.includes(ext)) {
      throw new Error('Chỉ hỗ trợ file âm thanh định dạng MP3, M4A, WAV, OGG, WEBM hoặc AAC.');
    }

    const maxSize = 15 * 1024 * 1024;
    if (file.size > maxSize) {
      throw new Error(`File audio vượt quá giới hạn 15MB (hiện tại: ${(file.size / (1024 * 1024)).toFixed(1)}MB).`);
    }

    const filePath = `${lessonId}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error: uploadErr } = await db.storage
      .from('lesson-review-audio')
      .upload(filePath, file, { cacheControl: '3600', upsert: false });

    if (uploadErr) throw uploadErr;
    return {
      path: filePath,
      fileName,
      size: file.size
    };
  }

  async function deleteLessonReviewAudio(filePath) {
    const db = getDb();
    if (!db || !filePath) return false;
    const { error } = await db.storage.from('lesson-review-audio').remove([filePath]);
    if (error) throw error;
    lessonReviewAudioUrlCache.delete(filePath);
    return true;
  }

  async function getLessonReviewAudioUrl(pathOrUrl) {
    const db = getDb();
    if (!db || !pathOrUrl) return '';
    if (pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')) return pathOrUrl;
    if (lessonReviewAudioUrlCache.has(pathOrUrl)) return lessonReviewAudioUrlCache.get(pathOrUrl);

    const { data, error } = await db.storage
      .from('lesson-review-audio')
      .createSignedUrl(pathOrUrl, 3600);
    if (error || !data || !data.signedUrl) return '';
    lessonReviewAudioUrlCache.set(pathOrUrl, data.signedUrl);
    return data.signedUrl;
  }

  // ===========================================================================
  // AI GỢI Ý CHẤM CÂU DỊCH (CÁCH B) & DUYỆT ĐIỂM CÂU DỊCH BÀI ÔN CUỐI BÀI
  // ===========================================================================
  async function aiReviewTranslations({ sourceScope, items }) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối.');
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('Không có câu dịch nào cần AI rà soát.');
    }

    const { data: sessData, error: sessErr } = await db.auth.getSession();
    const token = sessData && sessData.session && sessData.session.access_token;
    if (sessErr || !token) {
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng tải lại trang và đăng nhập lại.');
    }

    let res;
    try {
      res = await fetch('/api/ai-grade-translation', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          source_scope: sourceScope,
          items
        })
      });
    } catch (_) {
      throw new Error('Không kết nối được máy chủ AI (/api/ai-grade-translation). Kiểm tra mạng hoặc đảm bảo trang đang chạy trên Vercel.');
    }

    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }

    if (!res.ok) {
      if (res.status === 404) {
        throw new Error('Endpoint AI (/api/ai-grade-translation) chưa sẵn sàng. Hãy triển khai lên Vercel kèm biến môi trường GEMINI_API_KEY.');
      }
      const msg = (data && typeof data.error === 'string' && data.error.trim())
        ? data.error.trim()
        : `Dịch vụ AI tạm thời không phản hồi (mã ${res.status}). Vui lòng thử lại.`;
      throw new Error(msg);
    }

    return data;
  }

  async function adminGetStudentLessonReviewDetail(studentId, lessonId) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối.');
    const { data, error } = await db.rpc('admin_get_student_lesson_review_detail', {
      p_student_id: studentId,
      p_lesson_id: lessonId
    });
    if (error) throw error;
    return data;
  }

  async function adminGradeLessonReviewAnswers(studentId, lessonId, grades) {
    const db = getDb();
    if (!db) throw new Error('Database chưa kết nối.');
    const { data, error } = await db.rpc('admin_grade_lesson_review_answers', {
      p_student_id: studentId,
      p_lesson_id: lessonId,
      p_grades: Array.isArray(grades) ? grades : []
    });
    if (error) throw error;
    return data;
  }

  return {
    // Giáo trình
    getCurriculums,
    getCurriculumById,
    createCurriculum,
    updateCurriculum,
    getCurriculumUsageStats,
    deleteCurriculum,
    // Bài học
    getLessonsByCurriculum,
    getLessonById,
    createLesson,
    updateLesson,
    getLessonUsageStats,
    deleteLesson,
    reorderLessons,
    // Từ vựng
    getVocabularies,
    getAllVocabularies,
    exportVocabulariesToExcel,
    createVocabulary,
    updateVocabulary,
    deleteVocabulary,
    getVocabularyUsageStats,
    getLessonVocabularies,
    addWordToLesson,
    removeWordFromLesson,
    batchRemoveWordsFromLesson,
    batchAddWordsToLesson,
    batchImportVocabularies,
    // Lớp học
    getClasses,
    getClassById,
    createClass,
    updateClass,
    deleteClass,
    getClassUsageStats,
    getTeachers,
    getTeacherAccessibleClasses,
    getClassLeaderboardForTeacher,
    getClassXpReconciliation,
    getStudentXpAuditDetail,
    // Học sinh
    getClassStudents,
    getAvailableStudentsForClass,
    enrollStudentToClass,
    removeStudentFromClass,
    // Bài tập
    getClassAssignments,
    getLessonAssignments,
    createAssignment,
    updateAssignment,
    deleteAssignment,
    reorderLessonAssignments,
    getAssignmentSubmissions,
    getVocabulariesByPositionRange,
    upsertCustomAssignment,
    uploadDictationAudio,
    deleteDictationAudioPaths,
    getDictationAudioPlayUrl,
    getDictationAudioPlayUrlMeta,
    getCustomAssignmentEditor,
    getVocabDistractorPool,
    getCustomAssignmentResultsAndStats,
    getTeacherAttemptDetail,
    gradeCustomAttemptAnswers,
    getRecordingsForGrading,
    gradeRecording,
    getAudioPlayUrl,
    getAudioPlayUrlStrict,
    deleteRecordingFile,
    deleteRecordingTake,
    uploadTeacherVoiceFeedback,
    deleteTeacherVoiceFeedbackFiles,
    normalizeFeedbackAudiosList: window.normalizeFeedbackAudiosList,
    // Cấu thành bài học nâng cao
    getLessonFullComposition,
    reorderLessonVocabularies,
    saveLessonVocabularies,
    checkDuplicateVocabInCurriculum,
    reorderLessonSlides,
    // Mở khóa thủ công
    getClassLessonUnlocks,
    setLessonUnlockForClass,
    // Chuyển lớp & Quyền xem lại giáo trình cũ
    promoteOrTransferStudent,
    getClassStudentsPastReviewStatus,
    setStudentPastReviewAccess,
    // Ma trận tiến độ bài ôn cuối bài
    getClassLessonReviewMatrix,
    // Cấu hình Feedback thông báo kết quả
    getFeedbacks,
    createFeedback,
    updateFeedback,
    deleteFeedback,
    uploadFeedbackImage,
    // Slide bài giảng
    getLessonSlides,
    uploadLessonSlide,
    deleteLessonSlide,
    getLessonSlidesStorageStats,
    getSlideViewUrl,
    // Bài ôn cuối bài học (Lesson Reviews)
    adminGetLessonReview,
    adminUpsertLessonReview,
    uploadLessonReviewAudio,
    deleteLessonReviewAudio,
    getLessonReviewAudioUrl,
    // AI gợi ý chấm câu dịch & duyệt điểm bài ôn
    aiReviewTranslations,
    adminGetStudentLessonReviewDetail,
    adminGradeLessonReviewAnswers,
    // Tự học (Flashcard lớp)
    getClassSelfStudyDecks,
    upsertSelfStudyDeck,
    deleteSelfStudyDeck,
    getSelfStudyCards,
    upsertSelfStudyCard,
    addWarehouseVocabToDeck,
    deleteSelfStudyCard,
    reorderSelfStudyCards,
    getClassSrsOverview,
    // Thống kê thời gian học (Phần B)
    getClassStudyTime,
    getStudentStudyTimeHistory,
    // Đặt lại mật khẩu & Quản lý Tài khoản
    resetUserPassword,
    getAllProfiles,
    generateRandomPassword,
    initResetPasswordModal,
    openResetPasswordModal,
    // Helper chuẩn hóa & tự giãn ô nhận xét nhiều dòng
    normalizeMultilineNote,
    toSingleLineExcerpt,
    attachMultilineNoteFields
  };
})();
