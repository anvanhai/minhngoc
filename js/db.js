/**
 * MODULE KẾT NỐI DATABASE SUPABASE (Vanilla JS)
 * Khởi tạo client Supabase từ config.js và quản lý các thao tác cơ bản
 */

(function () {
  let supabaseInstance = null;

  /**
   * Lấy instance Supabase client
   */
  window.getDb = function () {
    if (supabaseInstance) return supabaseInstance;

    if (!window.isSupabaseConfigured()) {
      console.warn('Supabase chưa được cấu hình trong js/config.js');
      return null;
    }

    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      console.error('Thư viện @supabase/supabase-js chưa được nạp qua CDN!');
      return null;
    }

    supabaseInstance = window.supabase.createClient(
      window.SUPABASE_CONFIG.url.trim(),
      window.SUPABASE_CONFIG.anonKey.trim(),
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      }
    );

    return supabaseInstance;
  };

  /**
   * Hiển thị banner cảnh báo nếu cấu hình Supabase bị thiếu
   */
  window.checkAndShowConfigNotice = function () {
    if (window.isSupabaseConfigured()) return true;

    let banner = document.getElementById('config-warning-banner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'config-warning-banner';
      banner.className = 'notice-banner warning';
      banner.innerHTML = `
        <div class="notice-content">
          <strong>⚠️ Chưa điền cấu hình Supabase:</strong>
          Vui lòng mở file <code>js/config.js</code> và dán <code>url</code> cùng <code>anonKey</code> để hệ thống hoạt động.
        </div>
      `;
      document.body.prepend(banner);
    }
    return false;
  };

  // Tự động kiểm tra banner khi DOM đã sẵn sàng
  document.addEventListener('DOMContentLoaded', function () {
    window.checkAndShowConfigNotice();
  });

  /**
   * Gọi RPC admin_reset_password để đặt lại mật khẩu cho tài khoản người dùng
   * @param {string} targetUserId - UUID của tài khoản người dùng
   * @param {string} newPassword - Mật khẩu mới (tối thiểu 6 ký tự)
   * @returns {Promise<Object>} Kết quả trả về từ database RPC
   */
  window.adminResetPasswordDb = async function (targetUserId, newPassword) {
    const db = window.getDb();
    if (!db) throw new Error('Database chưa kết nối. Vui lòng kiểm tra cấu hình trong js/config.js');
    if (!targetUserId) throw new Error('Thiếu ID người dùng cần đặt lại mật khẩu');
    if (!newPassword || newPassword.length < 6) throw new Error('Mật khẩu mới phải có tối thiểu 6 ký tự');

    const { data, error } = await db.rpc('admin_reset_password', {
      target_user_id: targetUserId,
      new_password: newPassword
    });

    if (error) {
      console.error('Lỗi gọi RPC admin_reset_password:', error);
      throw new Error(error.message || 'Không thể đặt lại mật khẩu');
    }

    return data;
  };

  /**
   * Chuẩn hóa danh sách lời nhận xét bằng giọng nói của giáo viên (hỗ trợ tối đa 10 bản).
   * Nguồn định nghĩa DUY NHẤT dùng chung cho cả phía giáo viên và học viên.
   * Chịu được mọi dạng dữ liệu: null/rỗng, mảng, chuỗi JSON, đối tượng đơn lẻ,
   * dữ liệu cũ chỉ có 1 đường dẫn (legacyUrl), mục thiếu trường; không bao giờ ném lỗi.
   */
  window.normalizeFeedbackAudiosList = function (rawList, legacyUrl, legacyMime, legacyDuration) {
    try {
      let candidates = [];
      let parsed = rawList;

      if (typeof parsed === 'string') {
        const trimmed = parsed.trim();
        if (trimmed && trimmed !== 'null' && trimmed !== 'undefined') {
          if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
            try {
              parsed = JSON.parse(trimmed);
            } catch (_) {
              parsed = [{ storage_path: trimmed }];
            }
          } else {
            parsed = [{ storage_path: trimmed }];
          }
        } else {
          parsed = [];
        }
      }

      if (Array.isArray(parsed)) {
        candidates = parsed;
      } else if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed.feedback_audios)) {
          candidates = parsed.feedback_audios;
        } else if (parsed.storage_path || parsed.url || parsed.path || parsed.audio_url) {
          candidates = [parsed];
        }
      }

      const normalized = [];
      candidates.forEach((item, idx) => {
        if (!item) return;
        if (typeof item === 'string') {
          const p = item.trim();
          if (!p || p === 'null' || p === 'undefined') return;
          normalized.push({
            id: `voice-${idx + 1}`,
            position: idx + 1,
            storage_path: p,
            mime_type: 'audio/webm',
            duration_seconds: 0,
            label: ''
          });
          return;
        }
        if (typeof item !== 'object') return;

        const rawPath = item.storage_path || item.url || item.path || item.audio_url || '';
        const storagePath = String(rawPath).trim();
        if (!storagePath || storagePath === 'null' || storagePath === 'undefined') return;

        const rawPos = Number(item.position);
        const position = (Number.isFinite(rawPos) && rawPos >= 1) ? Math.floor(rawPos) : (idx + 1);

        const rawMime = String(item.mime_type || item.mimeType || item.type || '').trim();
        const mimeType = (rawMime && rawMime !== 'null' && rawMime !== 'undefined') ? rawMime : 'audio/webm';

        const rawDur = Number(
          item.duration_seconds !== undefined ? item.duration_seconds
            : (item.durationSeconds !== undefined ? item.durationSeconds : (item.duration || 0))
        );
        const durationSeconds = (Number.isFinite(rawDur) && rawDur > 0) ? Math.round(rawDur) : 0;

        const rawLabel = (item.label !== null && item.label !== undefined) ? String(item.label).trim() : '';
        const label = (rawLabel && rawLabel !== 'null' && rawLabel !== 'undefined') ? rawLabel : '';

        const rawId = (item.id !== null && item.id !== undefined) ? String(item.id).trim() : '';
        const id = (rawId && rawId !== 'null' && rawId !== 'undefined') ? rawId : `voice-${position}`;

        normalized.push({
          id,
          position,
          storage_path: storagePath,
          mime_type: mimeType,
          duration_seconds: durationSeconds,
          label
        });
      });

      if (normalized.length > 0) {
        normalized.sort((a, b) => a.position - b.position);
        return normalized;
      }

      const cleanLegacy = (legacyUrl !== null && legacyUrl !== undefined) ? String(legacyUrl).trim() : '';
      if (cleanLegacy && cleanLegacy !== 'null' && cleanLegacy !== 'undefined') {
        const cleanMime = (legacyMime !== null && legacyMime !== undefined) ? String(legacyMime).trim() : '';
        const cleanDur = Number(legacyDuration || 0);
        return [{
          id: 'legacy-voice',
          position: 1,
          storage_path: cleanLegacy,
          mime_type: (cleanMime && cleanMime !== 'null' && cleanMime !== 'undefined') ? cleanMime : 'audio/webm',
          duration_seconds: (Number.isFinite(cleanDur) && cleanDur > 0) ? Math.round(cleanDur) : 0,
          label: ''
        }];
      }

      return [];
    } catch (err) {
      console.error('Lỗi chuẩn hóa danh sách nhận xét giọng nói:', err);
      return [];
    }
  };
})();
