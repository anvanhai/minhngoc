/**
 * TRÌNH PHÁT BẢN GHI ÂM DÙNG CHUNG (RECORDING PLAYER)
 * - Giữ một phần tử Audio duy nhất theo trackKey suốt vòng đời danh sách/modal.
 * - Công tắc Phát / Tạm dừng / Tiếp tục / Nghe lại (giữ nguyên vị trí dừng).
 * - Thanh tiến trình kéo được, nút -5s / +5s, phím tắt cục bộ (Space / ArrowLeft / ArrowRight).
 * - Chỉ 1 bản ghi phát tại 1 thời điểm; tự làm mới Signed URL khi hết hạn; hỗ trợ Blob fallback khi cần tua;
 *   báo lỗi rõ kèm nút Thử lại hoặc Tải file về khi trình duyệt không phát được định dạng.
 */
window.RecordingPlayer = (function () {
  'use strict';

  const registry = new Map(); // trackKey -> PlayerState
  const URL_REFRESH_AGE_MS = 45 * 60 * 1000; // Làm mới sớm trước khi signed URL 60 phút hết hạn

  function formatSec(sec) {
    const num = Number(sec);
    if (!Number.isFinite(num) || num < 0) return '0:00';
    const whole = Math.floor(num);
    const m = Math.floor(whole / 60);
    const s = whole % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function inferBaseMime(mimeType, rawPath) {
    const cleanMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
    if (cleanMime && cleanMime.startsWith('audio/')) return cleanMime;
    const p = String(rawPath || '').split('?')[0].toLowerCase();
    if (p.endsWith('.mp4') || p.endsWith('.m4a')) return 'audio/mp4';
    if (p.endsWith('.ogg') || p.endsWith('.oga')) return 'audio/ogg';
    if (p.endsWith('.wav')) return 'audio/wav';
    if (p.endsWith('.mp3')) return 'audio/mpeg';
    if (p.endsWith('.webm')) return 'audio/webm';
    return '';
  }

  function revokeInstanceBlob(inst) {
    if (inst && inst.blobUrl) {
      try { URL.revokeObjectURL(inst.blobUrl); } catch (_) {}
      inst.blobUrl = '';
    }
  }

  function destroyInstance(inst) {
    if (!inst) return;
    if (inst.audio) {
      try {
        inst.audio.pause();
        inst.audio.removeAttribute('src');
        inst.audio.load();
      } catch (_) {}
      inst.audio = null;
    }
    revokeInstanceBlob(inst);
    registry.delete(inst.trackKey);
  }

  function pauseOthers(activeTrackKey) {
    registry.forEach((inst, key) => {
      if (key !== activeTrackKey && inst.audio && !inst.audio.paused) {
        try { inst.audio.pause(); } catch (_) {}
      }
    });
  }

  function pauseAll() {
    registry.forEach(inst => {
      if (inst.audio && !inst.audio.paused) {
        try { inst.audio.pause(); } catch (_) {}
      }
    });
  }

  function stopScope(scope) {
    const keys = [];
    registry.forEach((inst, key) => {
      if (!scope || inst.scope === scope) keys.push(key);
    });
    keys.forEach(k => destroyInstance(registry.get(k)));
  }

  function stopAll() {
    Array.from(registry.keys()).forEach(k => destroyInstance(registry.get(k)));
  }

  function pruneScope(scope, activeKeySet) {
    if (!activeKeySet) return;
    const toRemove = [];
    registry.forEach((inst, key) => {
      if (inst.scope === scope && !activeKeySet.has(key)) {
        toRemove.push(key);
      }
    });
    toRemove.forEach(k => destroyInstance(registry.get(k)));
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', stopAll);
    window.addEventListener('beforeunload', stopAll);
  }

  /**
   * Gắn hoặc nối lại trình phát vào containerEl cho một bản ghi duy nhất theo trackKey.
   */
  function createRecordingPlayer(containerEl, opts = {}) {
    if (!containerEl) return null;

    const trackKey = String(opts.trackKey || opts.rawPath || `rec-${Date.now()}-${Math.random()}`).trim();
    const scope = String(opts.scope || 'default');
    const rawPath = String(opts.rawPath || '').trim();
    const resolveUrlFn = typeof opts.resolveUrl === 'function' ? opts.resolveUrl : null;
    const titleText = opts.title ? String(opts.title) : '';
    const compact = Boolean(opts.compact);
    const mimeType = String(opts.mimeType || '');
    const initDur = (Number.isFinite(Number(opts.initialDuration)) && Number(opts.initialDuration) > 0)
      ? Number(opts.initialDuration)
      : 0;

    let inst = registry.get(trackKey);
    if (!inst || inst.rawPath !== rawPath) {
      if (inst) destroyInstance(inst);
      inst = {
        trackKey,
        scope,
        rawPath,
        mimeType,
        audio: null,
        signedUrl: '',
        urlFetchedAt: 0,
        blobUrl: '',
        triedBlobFallback: false,
        retriedExpiredUrl: false,
        currentTime: 0,
        duration: initDur,
        isPlaying: false,
        isLoading: false,
        hasEnded: false,
        isScrubbing: false,
        scrubPreviewTime: 0,
        pendingSeekTime: null,
        errorMsg: '',
        unsupportedFormat: false,
        inlineNotice: '',
        containerEl: null,
        onPlayStart: null,
        onEnded: null,
        onTimeUpdate: null,
        resolveUrl: resolveUrlFn
      };
      registry.set(trackKey, inst);
    } else {
      // Giữ nguyên phần tử audio & trạng thái hiện tại khi danh sách vẽ lại
      inst.scope = scope;
      if (mimeType) inst.mimeType = mimeType;
      if (initDur > 0 && inst.duration <= 0) inst.duration = initDur;
      if (resolveUrlFn) inst.resolveUrl = resolveUrlFn;
    }

    inst.containerEl = containerEl;
    inst.onPlayStart = typeof opts.onPlayStart === 'function' ? opts.onPlayStart : null;
    inst.onEnded = typeof opts.onEnded === 'function' ? opts.onEnded : null;
    inst.onTimeUpdate = typeof opts.onTimeUpdate === 'function' ? opts.onTimeUpdate : null;
    inst.titleText = titleText;
    inst.compact = compact;

    function isMounted() {
      return Boolean(inst.containerEl && document.body.contains(inst.containerEl));
    }

    function getEffectiveDuration() {
      if (inst.audio && Number.isFinite(inst.audio.duration) && inst.audio.duration > 0) {
        return inst.audio.duration;
      }
      return inst.duration > 0 ? inst.duration : 0;
    }

    function updateProgressUi(overrideTime = null) {
      if (!isMounted()) return;
      const rangeEl = inst.containerEl.querySelector('.rec-player-range');
      const timeEl = inst.containerEl.querySelector('.rec-player-time');
      const dur = getEffectiveDuration();
      const rawCur = overrideTime !== null
        ? overrideTime
        : (inst.isScrubbing ? inst.scrubPreviewTime : (inst.currentTime || 0));
      const cur = Math.max(0, dur > 0 ? Math.min(dur, rawCur) : rawCur);
      const pct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;

      if (rangeEl) {
        if (dur > 0) rangeEl.max = dur.toFixed(2);
        if (overrideTime === null && !inst.isScrubbing) {
          rangeEl.value = cur.toFixed(2);
        }
        rangeEl.style.setProperty('--rec-pct', `${pct.toFixed(1)}%`);
      }
      if (timeEl) {
        timeEl.textContent = `${formatSec(cur)} / ${formatSec(dur)}`;
      }
    }

    async function fetchPlayableUrl(forceRefresh = false) {
      if (!inst.rawPath) {
        throw new Error('Không tìm thấy đường dẫn tệp âm thanh.');
      }
      if (inst.rawPath.startsWith('http://') || inst.rawPath.startsWith('https://')) {
        inst.signedUrl = inst.rawPath;
        inst.urlFetchedAt = Date.now();
        return inst.signedUrl;
      }
      const isFresh = !forceRefresh && inst.signedUrl && (Date.now() - inst.urlFetchedAt < URL_REFRESH_AGE_MS);
      if (isFresh) return inst.signedUrl;
      if (!inst.resolveUrl) {
        throw new Error('Không có bộ lấy liên kết phát âm thanh.');
      }
      const url = await inst.resolveUrl(inst.rawPath, { forceRefresh });
      if (!url) {
        throw new Error('Không lấy được liên kết phát tệp ghi âm.');
      }
      inst.signedUrl = url;
      inst.urlFetchedAt = Date.now();
      return url;
    }

    function checkFormatPlayable(audioEl) {
      const baseMime = inferBaseMime(inst.mimeType, inst.rawPath);
      if (!baseMime || !audioEl || typeof audioEl.canPlayType !== 'function') return true;
      const support = audioEl.canPlayType(baseMime);
      // Chrome trả '' với video/audio không hỗ trợ (ví dụ audio/mp4 trên Linux cũ hoặc ogg trên Safari)
      return support !== '';
    }

    function attachAudioEvents(audioEl, { isBlob = false } = {}) {
      if (audioEl._recBoundKey === inst.trackKey && audioEl.datasetIsBlob === (isBlob ? '1' : '0')) {
        return;
      }
      audioEl._recBoundKey = inst.trackKey;
      audioEl.datasetIsBlob = isBlob ? '1' : '0';

      const syncMeta = () => {
        if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
          inst.duration = audioEl.duration;
        }
        if (inst.pendingSeekTime !== null && audioEl.readyState >= 1) {
          const target = inst.pendingSeekTime;
          inst.pendingSeekTime = null;
          try {
            const effDur = getEffectiveDuration();
            const clamped = Math.max(0, effDur > 0 ? Math.min(effDur, target) : target);
            audioEl.currentTime = clamped;
            inst.currentTime = clamped;
          } catch (_) {}
        }
        updateProgressUi();
      };

      audioEl.addEventListener('loadedmetadata', syncMeta);
      audioEl.addEventListener('durationchange', syncMeta);

      audioEl.addEventListener('timeupdate', () => {
        if (inst.audio !== audioEl) return;
        if (!inst.isScrubbing) {
          inst.currentTime = Number(audioEl.currentTime || 0);
          if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
            inst.duration = audioEl.duration;
          }
          updateProgressUi();
        }
        if (inst.onTimeUpdate) {
          try { inst.onTimeUpdate(inst); } catch (_) {}
        }
      });

      audioEl.addEventListener('play', () => {
        if (inst.audio !== audioEl) return;
        pauseOthers(inst.trackKey);
        inst.isPlaying = true;
        inst.isLoading = false;
        inst.hasEnded = false;
        inst.errorMsg = '';
        inst.inlineNotice = '';
        inst.retriedExpiredUrl = false;
        renderUi();
        if (inst.onPlayStart) {
          try { inst.onPlayStart(inst); } catch (_) {}
        }
      });

      audioEl.addEventListener('pause', () => {
        if (inst.audio !== audioEl) return;
        if (!audioEl.ended) {
          inst.isPlaying = false;
          inst.isLoading = false;
          renderUi();
        }
      });

      audioEl.addEventListener('ended', () => {
        if (inst.audio !== audioEl) return;
        inst.isPlaying = false;
        inst.isLoading = false;
        inst.hasEnded = true;
        inst.currentTime = getEffectiveDuration();
        renderUi();
        if (inst.onEnded) {
          try { inst.onEnded(inst); } catch (_) {}
        }
      });

      audioEl.addEventListener('error', () => {
        if (inst.audio !== audioEl) return;
        const savedTime = Number(inst.currentTime || 0);
        const mediaErr = audioEl.error;
        inst.isPlaying = false;

        // Thử làm mới Signed URL nếu URL cũ có thể đã hết hạn (chỉ thử 1 lần)
        if (!isBlob && !inst.retriedExpiredUrl && inst.rawPath && !inst.rawPath.startsWith('http')) {
          inst.retriedExpiredUrl = true;
          inst.isLoading = true;
          inst.signedUrl = '';
          inst.urlFetchedAt = 0;
          renderUi();
          void (async () => {
            try {
              const freshUrl = await fetchPlayableUrl(true);
              if (inst.audio !== audioEl) return;
              inst.pendingSeekTime = savedTime > 0.05 ? savedTime : null;
              audioEl.src = freshUrl;
              audioEl.load();
              inst.isLoading = false;
              try {
                await audioEl.play();
              } catch (playErr) {
                if (playErr && playErr.name === 'NotAllowedError') {
                  inst.inlineNotice = 'Đã làm mới liên kết. Chạm nút Tiếp tục để phát.';
                  renderUi();
                } else {
                  inst.errorMsg = 'Không phát được âm thanh sau khi làm mới liên kết.';
                  renderUi();
                }
              }
            } catch (refreshErr) {
              inst.isLoading = false;
              inst.errorMsg = (refreshErr && refreshErr.message)
                ? refreshErr.message
                : 'Liên kết âm thanh đã hết hạn và không làm mới được.';
              renderUi();
            }
          })();
          return;
        }

        inst.isLoading = false;
        if (mediaErr && mediaErr.code === 4) {
          inst.unsupportedFormat = true;
          inst.errorMsg = 'Trình duyệt này chưa phát được định dạng này.';
        } else {
          inst.errorMsg = 'Không tải được tệp âm thanh. Vui lòng thử lại.';
        }
        renderUi();
      });
    }

    async function ensureAudioElement({ forceRefreshUrl = false } = {}) {
      if (inst.audio && !forceRefreshUrl) {
        return inst.audio;
      }
      const playableUrl = inst.blobUrl || await fetchPlayableUrl(forceRefreshUrl);
      if (!inst.audio) {
        const audioEl = new Audio();
        audioEl.preload = 'metadata';
        audioEl.setAttribute('playsinline', '');
        if (!checkFormatPlayable(audioEl)) {
          inst.unsupportedFormat = true;
          inst.errorMsg = 'Trình duyệt này chưa phát được định dạng này.';
          return null;
        }
        audioEl.src = playableUrl;
        attachAudioEvents(audioEl, { isBlob: Boolean(inst.blobUrl) });
        inst.audio = audioEl;
      } else if (forceRefreshUrl && !inst.blobUrl) {
        inst.audio.src = playableUrl;
        inst.audio.load();
      }
      return inst.audio;
    }

    async function upgradeToBlobAndSeek(targetSec, resumePlaying) {
      if (inst.triedBlobFallback) return;
      inst.triedBlobFallback = true;
      const prevError = inst.errorMsg;
      inst.inlineNotice = 'Đang tối ưu âm thanh để hỗ trợ tua...';
      renderUi();

      try {
        const sourceUrl = await fetchPlayableUrl(false);
        const resp = await fetch(sourceUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        revokeInstanceBlob(inst);
        const objUrl = URL.createObjectURL(blob);
        inst.blobUrl = objUrl;

        const oldAudio = inst.audio;
        if (oldAudio) {
          try { oldAudio.pause(); } catch (_) {}
        }
        const blobAudio = new Audio();
        blobAudio.preload = 'auto';
        blobAudio.setAttribute('playsinline', '');
        inst.pendingSeekTime = Math.max(0, targetSec);
        blobAudio.src = objUrl;
        attachAudioEvents(blobAudio, { isBlob: true });
        inst.audio = blobAudio;
        inst.inlineNotice = '';
        inst.errorMsg = prevError;
        renderUi();

        if (resumePlaying) {
          try {
            await blobAudio.play();
          } catch (playErr) {
            if (playErr && playErr.name === 'NotAllowedError') {
              inst.inlineNotice = 'Chạm nút Tiếp tục để nghe từ vị trí vừa tua.';
              renderUi();
            }
          }
        }
      } catch (err) {
        console.warn('Lỗi tải Blob để tua:', err);
        inst.inlineNotice = 'Không thể tua trên tệp âm thanh này.';
        renderUi();
      }
    }

    async function togglePlayPause({ forceRefresh = false } = {}) {
      if (inst.isLoading) return;
      inst.errorMsg = '';
      inst.inlineNotice = '';
      inst.unsupportedFormat = false;

      if (inst.audio && !inst.audio.paused && !inst.audio.ended) {
        inst.audio.pause();
        return;
      }

      pauseOthers(inst.trackKey);

      const urlExpired = !inst.blobUrl && (!inst.signedUrl || (Date.now() - inst.urlFetchedAt >= URL_REFRESH_AGE_MS));
      const needsLoad = forceRefresh || !inst.audio || urlExpired;

      // Trường hợp audio đã sẵn và URL còn hạn: gọi play() ĐỒNG BỘ ngay trong thao tác chạm (tương thích iOS Safari)
      if (!needsLoad && inst.audio) {
        const dur = getEffectiveDuration();
        if (inst.hasEnded || (dur > 0 && inst.audio.currentTime >= dur - 0.15)) {
          try { inst.audio.currentTime = 0; } catch (_) {}
          inst.currentTime = 0;
          inst.hasEnded = false;
        }
        try {
          await inst.audio.play();
          return;
        } catch (playErr) {
          if (playErr && playErr.name === 'NotAllowedError') {
            inst.inlineNotice = 'Chạm lại nút Phát để trình duyệt cho phép phát âm thanh.';
            renderUi();
            return;
          }
          // Có thể nguồn âm thanh bị lỗi/hết hạn -> thử tải lại URL mới
        }
      }

      // Cần nạp mới / làm mới Signed URL
      const resumePos = inst.hasEnded ? 0 : Math.max(0, Number(inst.currentTime || 0));
      inst.isLoading = true;
      inst.retriedExpiredUrl = false;
      renderUi();

      try {
        if (inst.hasEnded) {
          inst.currentTime = 0;
          inst.hasEnded = false;
        }
        const audioEl = await ensureAudioElement({ forceRefreshUrl: forceRefresh || urlExpired });
        if (!audioEl) {
          inst.isLoading = false;
          renderUi();
          return;
        }
        if (resumePos > 0.05) {
          if (audioEl.readyState >= 1) {
            try { audioEl.currentTime = resumePos; } catch (_) { inst.pendingSeekTime = resumePos; }
          } else {
            inst.pendingSeekTime = resumePos;
          }
        }
        await audioEl.play();
      } catch (err) {
        console.error('Lỗi phát bản ghi:', err);
        inst.isLoading = false;
        if (err && err.name === 'NotAllowedError') {
          inst.inlineNotice = 'Chạm nút Phát / Tiếp tục để bắt đầu phát âm thanh.';
        } else {
          inst.errorMsg = (err && err.message) ? err.message : 'Không tải được âm thanh. Vui lòng thử lại.';
        }
        renderUi();
      }
    }

    function seekTo(targetSec) {
      if (inst.isLoading) return;
      const dur = getEffectiveDuration();
      const clamped = Math.max(0, dur > 0 ? Math.min(dur, targetSec) : targetSec);
      inst.currentTime = clamped;
      inst.scrubPreviewTime = clamped;
      inst.hasEnded = (dur > 0 && clamped >= dur - 0.05) ? inst.hasEnded : false;
      updateProgressUi(clamped);

      const audioEl = inst.audio;
      if (!audioEl) {
        inst.pendingSeekTime = clamped;
        return;
      }
      const wasPlaying = !audioEl.paused && !audioEl.ended;
      if (audioEl.readyState === 0) {
        inst.pendingSeekTime = clamped;
        return;
      }

      const notSeekable = audioEl.datasetIsBlob !== '1' && (
        (audioEl.seekable && audioEl.seekable.length === 0) ||
        audioEl.duration === Infinity
      );
      if (notSeekable && !inst.triedBlobFallback) {
        void upgradeToBlobAndSeek(clamped, wasPlaying);
        return;
      }

      try {
        audioEl.currentTime = clamped;
      } catch (_) {
        if (!inst.triedBlobFallback && audioEl.datasetIsBlob !== '1') {
          void upgradeToBlobAndSeek(clamped, wasPlaying);
        }
        return;
      }

      if (!inst.triedBlobFallback && audioEl.datasetIsBlob !== '1' && clamped > 1.0) {
        setTimeout(() => {
          if (inst.audio !== audioEl || inst.triedBlobFallback || audioEl.ended || audioEl.readyState < 2) return;
          if (Math.abs((audioEl.currentTime || 0) - clamped) > 1.6) {
            void upgradeToBlobAndSeek(clamped, !audioEl.paused && !audioEl.ended);
          }
        }, 220);
      }
    }

    function seekByDelta(deltaSec) {
      const base = inst.isScrubbing
        ? inst.scrubPreviewTime
        : ((inst.audio && inst.audio.readyState >= 1) ? Number(inst.audio.currentTime || inst.currentTime || 0) : (inst.currentTime || 0));
      seekTo(base + deltaSec);
    }

    async function handleDownloadFallback(btnEl) {
      try {
        if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = '⏳ Đang tạo liên kết...';
        }
        const url = await fetchPlayableUrl(true);
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.download = '';
        document.body.appendChild(a);
        a.click();
        a.remove();
      } catch (err) {
        inst.errorMsg = (err && err.message) ? err.message : 'Không tải được tệp về.';
        renderUi();
      } finally {
        if (btnEl && document.body.contains(btnEl)) {
          btnEl.disabled = false;
          btnEl.textContent = '⬇️ Tải file về';
        }
      }
    }

    function renderUi() {
      if (!isMounted()) return;

      // Bảo toàn tiêu điểm bàn phím nếu đang tương tác bên trong trình phát
      const activeEl = document.activeElement;
      let focusSelector = '';
      if (activeEl && inst.containerEl.contains(activeEl)) {
        if (activeEl.classList.contains('rec-player-play-btn')) focusSelector = '.rec-player-play-btn';
        else if (activeEl.classList.contains('rec-player-back5')) focusSelector = '.rec-player-back5';
        else if (activeEl.classList.contains('rec-player-fwd5')) focusSelector = '.rec-player-fwd5';
        else if (activeEl.classList.contains('rec-player-range')) focusSelector = '.rec-player-range';
        else if (activeEl.classList.contains('rec-player')) focusSelector = '.rec-player';
      }

      inst.containerEl.textContent = '';

      const root = document.createElement('div');
      root.className = `rec-player${inst.compact ? ' is-compact' : ''}`;
      root.tabIndex = 0;
      root.setAttribute('aria-label', `${inst.titleText || 'Trình phát âm thanh'}, bấm phím cách để phát hoặc tạm dừng, mũi tên trái phải để tua 5 giây`);

      if (inst.titleText) {
        const head = document.createElement('div');
        head.className = 'rec-player-title';
        head.textContent = inst.titleText;
        root.appendChild(head);
      }

      const controls = document.createElement('div');
      controls.className = 'rec-player-controls';

      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'btn btn-secondary rec-player-seek-btn rec-player-back5';
      backBtn.textContent = '⏪ -5s';
      backBtn.setAttribute('aria-label', 'Tua lùi 5 giây');
      backBtn.disabled = inst.isLoading || inst.unsupportedFormat;

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      let playStateCls = '';
      let playLabel = '▶️ Phát';
      if (inst.isLoading) {
        playLabel = '⏳ Đang tải...';
      } else if (inst.isPlaying) {
        playStateCls = ' is-playing';
        playLabel = '⏸️ Tạm dừng';
      } else if (inst.hasEnded) {
        playLabel = '🔁 Nghe lại';
      } else if (inst.currentTime > 0.05) {
        playStateCls = ' is-paused';
        playLabel = '▶️ Tiếp tục';
      }
      playBtn.className = `btn btn-primary rec-player-play-btn${playStateCls}`;
      playBtn.textContent = playLabel;
      playBtn.disabled = inst.isLoading || inst.unsupportedFormat;

      const fwdBtn = document.createElement('button');
      fwdBtn.type = 'button';
      fwdBtn.className = 'btn btn-secondary rec-player-seek-btn rec-player-fwd5';
      fwdBtn.textContent = '+5s ⏩';
      fwdBtn.setAttribute('aria-label', 'Tua tới 5 giây');
      fwdBtn.disabled = inst.isLoading || inst.unsupportedFormat;

      controls.appendChild(backBtn);
      controls.appendChild(playBtn);
      controls.appendChild(fwdBtn);
      root.appendChild(controls);

      const dur = getEffectiveDuration();
      const displayCur = inst.isScrubbing ? inst.scrubPreviewTime : (inst.currentTime || 0);
      const cur = Math.max(0, dur > 0 ? Math.min(dur, displayCur) : displayCur);
      const pct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;

      const progressRow = document.createElement('div');
      progressRow.className = 'rec-player-progress-row';

      const rangeEl = document.createElement('input');
      rangeEl.type = 'range';
      rangeEl.className = 'rec-player-range';
      rangeEl.setAttribute('aria-label', 'Thanh tiến trình bản ghi âm');
      rangeEl.min = '0';
      rangeEl.max = dur > 0 ? dur.toFixed(2) : '100';
      rangeEl.step = '0.1';
      rangeEl.value = cur.toFixed(2);
      rangeEl.style.setProperty('--rec-pct', `${pct.toFixed(1)}%`);
      rangeEl.disabled = inst.isLoading || inst.unsupportedFormat;

      const timeEl = document.createElement('span');
      timeEl.className = 'rec-player-time';
      timeEl.textContent = `${formatSec(cur)} / ${formatSec(dur)}`;

      progressRow.appendChild(rangeEl);
      progressRow.appendChild(timeEl);
      root.appendChild(progressRow);

      if (inst.inlineNotice && !inst.errorMsg) {
        const noteEl = document.createElement('div');
        noteEl.className = 'rec-player-notice';
        noteEl.textContent = inst.inlineNotice;
        root.appendChild(noteEl);
      }

      if (inst.errorMsg) {
        const errBox = document.createElement('div');
        errBox.className = 'rec-player-error';

        const errTxt = document.createElement('span');
        errTxt.textContent = `⚠️ ${inst.errorMsg}`;
        errBox.appendChild(errTxt);

        const actions = document.createElement('div');
        actions.className = 'rec-player-error-actions';

        if (inst.unsupportedFormat) {
          const dlBtn = document.createElement('button');
          dlBtn.type = 'button';
          dlBtn.className = 'btn btn-secondary rec-player-action-btn';
          dlBtn.textContent = '⬇️ Tải file về';
          dlBtn.addEventListener('click', () => handleDownloadFallback(dlBtn));
          actions.appendChild(dlBtn);
        }

        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'btn btn-outline rec-player-action-btn';
        retryBtn.textContent = '🔄 Thử lại';
        retryBtn.addEventListener('click', () => togglePlayPause({ forceRefresh: true }));
        actions.appendChild(retryBtn);

        errBox.appendChild(actions);
        root.appendChild(errBox);
      }

      // Gắn sự kiện tương tác
      playBtn.addEventListener('click', () => togglePlayPause());
      backBtn.addEventListener('click', () => seekByDelta(-5));
      fwdBtn.addEventListener('click', () => seekByDelta(5));

      rangeEl.addEventListener('pointerdown', () => {
        inst.isScrubbing = true;
        inst.scrubPreviewTime = Number(rangeEl.value) || 0;
      });
      rangeEl.addEventListener('touchstart', () => {
        inst.isScrubbing = true;
        inst.scrubPreviewTime = Number(rangeEl.value) || 0;
      }, { passive: true });
      rangeEl.addEventListener('input', () => {
        inst.isScrubbing = true;
        const val = Number(rangeEl.value) || 0;
        inst.scrubPreviewTime = val;
        updateProgressUi(val);
      });
      rangeEl.addEventListener('change', () => {
        const target = Number(rangeEl.value) || 0;
        inst.isScrubbing = false;
        seekTo(target);
      });
      const cancelScrub = () => {
        if (inst.isScrubbing) {
          inst.isScrubbing = false;
          updateProgressUi();
        }
      };
      rangeEl.addEventListener('pointercancel', cancelScrub);
      rangeEl.addEventListener('touchcancel', cancelScrub);

      // Phím tắt cục bộ trên trình phát (không bao giờ chiếm phím ở input/textarea bên ngoài)
      root.addEventListener('keydown', (e) => {
        const tgt = e.target;
        const tag = (tgt && tgt.tagName) ? tgt.tagName.toUpperCase() : '';
        if (tag === 'TEXTAREA' || tag === 'SELECT' || (tgt && tgt.isContentEditable)) return;
        if (tag === 'INPUT' && tgt.type !== 'range') return;

        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          seekByDelta(-5);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          seekByDelta(5);
        } else if (e.key === ' ' || e.code === 'Space') {
          if (tag === 'BUTTON') return;
          e.preventDefault();
          togglePlayPause();
        }
      });

      inst.containerEl.appendChild(root);

      if (focusSelector) {
        const targetEl = inst.containerEl.querySelector(focusSelector);
        if (targetEl && !targetEl.disabled) {
          try { targetEl.focus({ preventScroll: true }); } catch (_) {}
        } else {
          try { root.focus({ preventScroll: true }); } catch (_) {}
        }
      }
    }

    renderUi();
    return {
      trackKey,
      pause: () => { if (inst.audio && !inst.audio.paused) inst.audio.pause(); },
      destroy: () => destroyInstance(inst),
      getState: () => inst
    };
  }

  return {
    createRecordingPlayer,
    pauseAll,
    stopScope,
    stopAll,
    pruneScope,
    formatSec
  };
})();
