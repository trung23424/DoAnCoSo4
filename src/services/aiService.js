import { doc, setDoc, updateDoc, collection, getDocs, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';

/**
 * Dịch vụ Trợ lý AI Cuộc họp (AI Meeting Secretary Service)
 * Đồ án Cơ sở 4 - AI SmartMeet (VKU)
 * 
 * Tính năng chính:
 * 1. Nhận diện giọng nói tiếng Việt thời gian thực (Live Speech-to-Text qua Web Speech API vi-VN)
 * 2. Nhận dạng âm thanh cuộc họp bằng OpenAI Whisper (STT) từ file ghi âm MediaRecorder
 * 3. Phân tích ngữ nghĩa và tóm tắt cuộc họp bằng mô hình Google Gemini 1.5 Flash / Pro
 * 4. Trích xuất tự động: Tóm tắt điều hành, Quyết định then chốt, Danh sách công việc (Action Items)
 * 5. Cơ chế Fallback thông minh: Đảm bảo luôn trả về biên bản hợp lý ngay cả khi offline hoặc thiếu API Key
 * 6. Lưu trực tiếp biên bản họp thông minh vào Google Cloud Firestore
 */

// Danh sách model Gemini ưu tiên thử lần lượt (nhanh & ổn định -> dự phòng)
const GEMINI_MODELS = [
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
  'gemini-2.5-flash',
  'gemini-2.0-flash',
];

// Prompt mặc định dùng chung giữa aiService và màn hình Cài đặt (Settings)
export const DEFAULT_SUMMARY_PROMPT = `Bạn là Trợ lý AI Thư ký phòng họp thông minh (AI SmartMeet) cho sinh viên và giảng viên Trường Đại học CNTT & Truyền thông Việt - Hàn (VKU).
Hãy phân tích toàn bộ nội dung đối thoại đa người bằng tiếng Việt rõ ràng, súc tích gồm 4 phần chuẩn mực:
1. Tóm tắt tổng quan (Executive Summary): 3-5 câu nêu mục đích, nội dung trao đổi chính, kết quả đạt được và nêu rõ tên những người đã phát biểu.
2. Các nội dung thảo luận cốt lõi (Key Points): Bám sát các ý chính trong lời thoại thực tế.
3. Quyết định then chốt (Key Decisions): Những điểm đã được thống nhất.
4. Việc cần làm (Action Items): Các đầu việc cụ thể kèm người phụ trách và hạn chót.`;

/**
 * Chuẩn hóa chuỗi lời thoại để so sánh trùng lặp (bỏ dấu câu thừa, khoảng trắng kép, viết thường)
 */
export function normalizeTranscriptText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[.,!?;:"'()[\]{}…]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Loại bỏ các đoạn caption/transcript bị lặp (trùng id hoặc trùng người nói + nội dung trong khoảng thời gian ngắn)
 */
export function dedupeTranscriptItems(items = [], windowMs = 8000) {
  if (!Array.isArray(items) || items.length === 0) return [];

  const byId = new Map();
  items.forEach((it) => {
    if (!it || !it.text || !String(it.text).trim()) return;
    if (it.id) {
      if (!byId.has(it.id)) byId.set(it.id, it);
    } else {
      const syntheticId = `tmp-${it.timestamp || 0}-${normalizeTranscriptText(it.text)}`;
      if (!byId.has(syntheticId)) byId.set(syntheticId, it);
    }
  });

  const sorted = Array.from(byId.values()).sort(
    (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
  );

  const result = [];
  for (const item of sorted) {
    const normSpeaker = normalizeTranscriptText(item.speaker || 'Bạn');
    const normText = normalizeTranscriptText(item.text);
    const ts = typeof item.timestamp === 'number' ? item.timestamp : 0;

    if (!normText) continue;

    const isDup = result.some((prev) => {
      const sameSpeaker =
        item.speakerId && prev.speakerId
          ? item.speakerId === prev.speakerId
          : normalizeTranscriptText(prev.speaker || 'Bạn') === normSpeaker;
      const prevText = normalizeTranscriptText(prev.text);
      if (!sameSpeaker || prevText !== normText) return false;
      const prevTs = typeof prev.timestamp === 'number' ? prev.timestamp : 0;
      if (ts === 0 || prevTs === 0) return true;
      return Math.abs(ts - prevTs) <= windowMs;
    });

    if (!isDup) {
      result.push(item);
    }
  }

  return result;
}

/**
 * 1. LIVE SPEECH-TO-TEXT: Nhận dạng giọng nói tiếng Việt từ Micro trình duyệt
 */
export class LiveSpeechRecognizer {
  constructor() {
    this.recognition = null;
    this.isListening = false;
    this.transcriptHistory = [];
    this.currentSpeaker = 'Bạn';
    this.currentSpeakerId = '';
    this.currentSpeakerEmail = '';
    this.onCaptionCallback = null;
    this.onTranscriptUpdateCallback = null;
    this.restartTimer = null;
    this.consecutiveErrors = 0;
    this.pendingInterimText = '';
    this.sessionId = 0;
    this.processedFinalIndexes = new Set();
    this.lastEmitted = null;
  }

  isDuplicateRecent(speaker, text, nowMs, windowMs = 8000, speakerId = '') {
    const normSpeaker = normalizeTranscriptText(speaker);
    const normText = normalizeTranscriptText(text);
    const resolvedId = speakerId || this.currentSpeakerId || '';
    if (!normText) return true;

    const matchesSpeaker = (otherId, otherSpeaker) =>
      resolvedId && otherId
        ? resolvedId === otherId
        : normalizeTranscriptText(otherSpeaker) === normSpeaker;

    if (
      this.lastEmitted &&
      matchesSpeaker(this.lastEmitted.speakerId, this.lastEmitted.speaker) &&
      this.lastEmitted.normText === normText &&
      Math.abs(nowMs - this.lastEmitted.timestamp) <= windowMs
    ) {
      return true;
    }

    const recent = this.transcriptHistory.slice(-5);
    return recent.some(
      (it) =>
        matchesSpeaker(it.speakerId, it.speaker) &&
        normalizeTranscriptText(it.text) === normText &&
        Math.abs(nowMs - (it.timestamp || 0)) <= windowMs
    );
  }

  commitTranscriptItem(speaker, text) {
    const cleaned = String(text || '').trim();
    if (!cleaned) return null;

    const nowMs = Date.now();
    const resolvedSpeaker = speaker || this.currentSpeaker;
    const resolvedSpeakerId = this.currentSpeakerId || '';
    const resolvedSpeakerEmail = this.currentSpeakerEmail || '';
    if (this.isDuplicateRecent(resolvedSpeaker, cleaned, nowMs, 8000, resolvedSpeakerId)) {
      return null;
    }

    const item = {
      id: `tr-${nowMs}-${Math.random().toString(36).substr(2, 4)}`,
      speaker: resolvedSpeaker,
      ...(resolvedSpeakerId ? { speakerId: resolvedSpeakerId } : {}),
      ...(resolvedSpeakerEmail ? { speakerEmail: resolvedSpeakerEmail } : {}),
      text: cleaned,
      time: new Date(nowMs).toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      timestamp: nowMs,
    };

    this.lastEmitted = {
      speaker: resolvedSpeaker,
      speakerId: resolvedSpeakerId,
      normText: normalizeTranscriptText(cleaned),
      timestamp: nowMs,
    };

    this.transcriptHistory.push(item);
    if (this.onTranscriptUpdateCallback) {
      this.onTranscriptUpdateCallback([...this.transcriptHistory]);
    }
    return item;
  }

  /**
   * Kiểm tra trình duyệt có hỗ trợ Web Speech API không
   */
  static isSupported() {
    return typeof window !== 'undefined' &&
      !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  /**
   * Bắt đầu phiên nhận diện giọng nói
   * @param {Object} options - { speaker, onCaption, onTranscriptUpdate }
   */
  start({
    speaker = 'Bạn',
    speakerId = '',
    speakerEmail = '',
    onCaption = null,
    onTranscriptUpdate = null,
  }) {
    if (!LiveSpeechRecognizer.isSupported()) {
      console.warn('[LiveSTT] Trình duyệt không hỗ trợ Web Speech API.');
      return false;
    }

    // Dọn phiên cũ (gỡ handler + vô hiệu hóa session cũ) để tránh chạy chồng & lặp caption
    this.stop();
    this.consecutiveErrors = 0;
    this.processedFinalIndexes = new Set();

    try {
      const SpeechRecognitionClass =
        window.SpeechRecognition || window.webkitSpeechRecognition;

      const recognition = new SpeechRecognitionClass();
      const sessionId = ++this.sessionId;
      this.recognition = recognition;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'vi-VN'; // Ngôn ngữ nhận diện: Tiếng Việt

      this.currentSpeaker = speaker;
      this.currentSpeakerId = speakerId || '';
      this.currentSpeakerEmail = speakerEmail || '';
      this.onCaptionCallback = onCaption;
      this.onTranscriptUpdateCallback = onTranscriptUpdate;

      recognition.onstart = () => {
        if (sessionId !== this.sessionId || this.recognition !== recognition) return;
        this.isListening = true;
        console.log('[LiveSTT] Đang lắng nghe giọng nói tiếng Việt...');
      };

      recognition.onresult = (event) => {
        if (sessionId !== this.sessionId || this.recognition !== recognition) return;
        this.consecutiveErrors = 0;
        let interimText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const text = result[0]?.transcript?.trim() || '';

          if (result.isFinal) {
            // Bỏ qua nếu index này đã được chốt trước đó trong cùng phiên
            if (this.processedFinalIndexes.has(i)) continue;
            this.processedFinalIndexes.add(i);

            // Câu đã nói xong (Final Result)
            this.pendingInterimText = '';
            if (text.length > 0) {
              const committed = this.commitTranscriptItem(this.currentSpeaker, text);
              if (committed && this.onCaptionCallback) {
                this.onCaptionCallback({
                  speaker: this.currentSpeaker,
                  text: committed.text,
                  isFinal: true,
                });
              }
            }
          } else {
            // Câu đang nói dở (Interim Result)
            interimText += text + ' ';
          }
        }

        if (interimText && interimText.trim()) {
          this.pendingInterimText = interimText.trim();
          if (this.onCaptionCallback) {
            this.onCaptionCallback({
              speaker: this.currentSpeaker,
              text: this.pendingInterimText,
              isFinal: false,
            });
          }
        }
      };

      recognition.onerror = (event) => {
        if (sessionId !== this.sessionId || this.recognition !== recognition) return;
        console.warn('[LiveSTT] Lỗi nhận diện:', event.error);
        const fatalErrors = ['not-allowed', 'service-not-allowed', 'language-not-supported'];
        if (fatalErrors.includes(event.error)) {
          // Ngừng tự khởi động lại để tránh vòng lặp vô tận gây treo trình duyệt
          this.isListening = false;
          return;
        }
        // audio-capture thường xảy ra tạm thời khi 2 tab/acc cùng máy tranh micro -> cho phép thử lại có giới hạn
        if (event.error === 'audio-capture') {
          this.consecutiveErrors += 1;
          if (this.consecutiveErrors >= 5) {
            console.warn('[LiveSTT] Không thể truy cập micro sau nhiều lần thử.');
            this.isListening = false;
          }
          return;
        }
        if (event.error !== 'no-speech' && event.error !== 'aborted') {
          this.consecutiveErrors += 1;
          if (this.consecutiveErrors >= 3) {
            console.warn('[LiveSTT] Quá nhiều lỗi liên tiếp, tạm dừng nhận diện tự động.');
            this.isListening = false;
          }
        }
      };

      // Tự động khởi động lại có độ trễ an toàn nếu bị dừng bất ngờ (hoặc khi chuyển tab cùng máy)
      recognition.onend = () => {
        if (sessionId !== this.sessionId || this.recognition !== recognition) return;
        this.flushPendingInterim();
        if (this.isListening) {
          if (this.restartTimer) clearTimeout(this.restartTimer);
          const delay = this.consecutiveErrors > 0 ? 1000 : 500;
          this.restartTimer = setTimeout(() => {
            if (
              sessionId === this.sessionId &&
              this.isListening &&
              this.recognition === recognition
            ) {
              this.processedFinalIndexes = new Set();
              try {
                recognition.start();
              } catch (e) {}
            }
          }, delay);
        }
      };

      recognition.start();
      this.isListening = true;
      return true;
    } catch (err) {
      console.warn('[LiveSTT] Không thể bắt đầu nhận diện giọng nói:', err);
      this.isListening = false;
      return false;
    }
  }

  /**
   * Cập nhật tên & định danh người đang nói
   */
  setSpeaker(name, speakerId = '', speakerEmail = '') {
    if (name) this.currentSpeaker = name;
    if (speakerId) this.currentSpeakerId = speakerId;
    if (speakerEmail) this.currentSpeakerEmail = speakerEmail;
  }

  /**
   * Thêm thủ công một câu thoại vào Transcript
   */
  addManualTranscript(speaker, text) {
    if (!text || !text.trim()) return;
    const item = {
      id: `tr-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      speaker: speaker || this.currentSpeaker,
      text: text.trim(),
      time: new Date().toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      timestamp: Date.now(),
    };
    this.transcriptHistory.push(item);
    if (this.onTranscriptUpdateCallback) {
      this.onTranscriptUpdateCallback([...this.transcriptHistory]);
    }
    return item;
  }

  /**
   * Chốt câu đang nói dở (interim) thành câu hoàn chỉnh để không bị mất khi chuyển tab hoặc kết thúc họp
   */
  flushPendingInterim() {
    const pending = (this.pendingInterimText || '').trim();
    if (!pending) return null;
    this.pendingInterimText = '';
    return this.commitTranscriptItem(this.currentSpeaker, pending);
  }

  /**
   * Dừng nhận diện và lấy toàn bộ bản ghi lời thoại
   */
  stop() {
    this.isListening = false;
    this.sessionId += 1;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.recognition) {
      const oldRecognition = this.recognition;
      this.recognition = null;
      // Gỡ toàn bộ handler trước khi stop/abort để tránh bắn lại onresult isFinal gây lặp caption
      oldRecognition.onstart = null;
      oldRecognition.onresult = null;
      oldRecognition.onerror = null;
      oldRecognition.onend = null;
      try {
        oldRecognition.stop();
      } catch (e) {}
    }
    this.flushPendingInterim();
    this.processedFinalIndexes = new Set();
    return [...this.transcriptHistory];
  }

  /**
   * Lấy lịch sử hội thoại hiện tại
   */
  getTranscripts() {
    return [...this.transcriptHistory];
  }

  /**
   * Reset lịch sử hội thoại
   */
  reset() {
    this.stop();
    this.transcriptHistory = [];
    this.lastEmitted = null;
  }
}

/**
 * 2. OPENAI WHISPER SPEECH-TO-TEXT: Nhận dạng âm thanh cuộc họp từ file ghi âm
 * Gửi trực tiếp audio Blob lên OpenAI Whisper API (whisper-1) hoặc Backend Python FastAPI
 * @param {Blob|File} audioBlob - File âm thanh thu được từ MediaRecorder
 * @param {Object} options - { apiKey, speakerName, fallbackTranscripts, backendUrl, whisperModel }
 * @returns {Promise<Array<{ id: string, speaker: string, text: string, time: string, timestamp: number }>>}
 */
export async function transcribeAudioWithWhisper(audioBlob, options = {}) {
  const {
    speakerName = 'Bạn',
    fallbackTranscripts = [],
    backendUrl = '',
    whisperModel = 'whisper-1',
  } = options;

  // Lấy API Key hợp lệ theo thứ tự: options -> Key cá nhân theo userId -> Key hệ thống (.env)
  const personalOpenAiKey = getScopedStorageValue('ai_smartmeet_openai_key') ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('openai_api_key') : '');
  const envOpenAiKey =
    typeof import.meta !== 'undefined' ? import.meta.env?.VITE_OPENAI_API_KEY : '';
  const apiKey =
    [options.apiKey, personalOpenAiKey, envOpenAiKey].find(isUsableApiKey)?.trim() || '';

  const hasAudioBlob = audioBlob && audioBlob.size > 0;
  const isGroqKey = apiKey && apiKey.startsWith('gsk_');
  const isOpenAIKey = apiKey && (apiKey.startsWith('sk-') || apiKey.length > 20);

  // 1. GỬI TỚI CLOUD WHISPER API (OpenAI Whisper hoặc Groq Whisper Free)
  if (hasAudioBlob && (isGroqKey || isOpenAIKey)) {
    try {
      const endpoint = isGroqKey
        ? 'https://api.groq.com/openai/v1/audio/transcriptions'
        : 'https://api.openai.com/v1/audio/transcriptions';

      const modelName = isGroqKey ? 'whisper-large-v3' : 'whisper-1';
      const providerLabel = isGroqKey ? 'Groq Cloud (Whisper large-v3 Miễn phí)' : 'OpenAI Whisper API';

      console.log(`[Whisper STT] Đang gửi file âm thanh (${(audioBlob.size / 1024).toFixed(1)} KB) lên ${providerLabel}...`);

      // Chuẩn bị FormData với tên file và MIME-type phù hợp
      const ext = audioBlob.type?.includes('wav') ? 'wav' : 'webm';
      const audioFile = new File([audioBlob], `recording-${Date.now()}.${ext}`, {
        type: audioBlob.type || 'audio/webm',
      });

      const formData = new FormData();
      formData.append('file', audioFile);
      formData.append('model', modelName);
      formData.append('language', 'vi'); // Ưu tiên nhận dạng tiếng Việt
      formData.append('response_format', 'verbose_json');

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        body: formData,
      });

      if (response.ok) {
        const data = await response.json();
        console.log(`[Whisper STT] Nhận diện thành công từ ${providerLabel}:`, data);

        // Bóc tách các đoạn câu thoại (Segments)
        if (Array.isArray(data.segments) && data.segments.length > 0) {
          return data.segments
            .filter((seg) => seg.text && seg.text.trim().length > 0)
            .map((seg, idx) => {
              const startSec = Math.floor(seg.start || 0);
              const mins = Math.floor(startSec / 60).toString().padStart(2, '0');
              const secs = (startSec % 60).toString().padStart(2, '0');

              return {
                id: `whisper-${Date.now()}-${idx}`,
                speaker: speakerName,
                text: seg.text.trim(),
                time: `${mins}:${secs}`,
                timestamp: Date.now() + Math.round((seg.start || 0) * 1000),
              };
            });
        }

        // Nếu trả về dạng text gộp
        if (data.text && data.text.trim().length > 0) {
          return [
            {
              id: `whisper-${Date.now()}-0`,
              speaker: speakerName,
              text: data.text.trim(),
              time: new Date().toLocaleTimeString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
              }),
              timestamp: Date.now(),
            },
          ];
        }
      } else {
        const errorText = await response.text();
        console.warn(`[Whisper STT] Lỗi phản hồi API (${response.status}):`, errorText);
      }
    } catch (err) {
      console.warn('[Whisper STT] Lỗi kết nối Cloud Whisper API:', err);
    }
  }

  // 2. GỬI TỚI BACKEND PYTHON FASTAPI (Tùy chọn cục bộ nếu có cấu hình)
  const targetBackend =
    backendUrl ||
    (typeof localStorage !== 'undefined' &&
      localStorage.getItem('ai_smartmeet_whisper_backend_url')) ||
    '';

  if (hasAudioBlob && targetBackend) {
    try {
      console.log(`[Whisper STT] Gửi file âm thanh tới Python FastAPI server: ${targetBackend}`);
      const formData = new FormData();
      formData.append('audio', audioBlob, 'recording.webm');
      formData.append('model', whisperModel || 'medium');

      const response = await fetch(`${targetBackend.replace(/\/$/, '')}/api/whisper`, {
        method: 'POST',
        body: formData,
      });

      if (response.ok) {
        const resData = await response.json();
        if (Array.isArray(resData.transcripts) && resData.transcripts.length > 0) {
          return resData.transcripts;
        }
      }
    } catch (backendErr) {
      console.warn('[Whisper STT] Không thể kết nối Backend FastAPI cục bộ:', backendErr);
    }
  }

  // 3. FALLBACK AN TOÀN: Dùng lại bản ghi từ Live Speech-to-Text (Web Speech API)
  console.log('[Whisper STT] Sử dụng kết quả nhận diện giọng nói tiếng Việt cho hội thoại...');
  if (fallbackTranscripts && fallbackTranscripts.length > 0) {
    return fallbackTranscripts;
  }

  // Nếu không có bất kỳ câu thoại nào được ghi nhận
  return [
    {
      id: `tr-${Date.now()}-init`,
      speaker: speakerName,
      text: 'Khởi tạo phòng họp AI SmartMeet thành công và ghi âm lời thoại.',
      time: '00:00',
      timestamp: Date.now(),
    },
  ];
}

/**
 * Helper bóc tách JSON an toàn từ phản hồi LLM (kể cả khi có bọc markdown ```json)
 */
function parseJsonSafely(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    const startIdx = cleaned.indexOf('{');
    const endIdx = cleaned.lastIndexOf('}');
    if (startIdx !== -1 && endIdx > startIdx) {
      try {
        return JSON.parse(cleaned.slice(startIdx, endIdx + 1));
      } catch (e2) {
        return null;
      }
    }
    return null;
  }
}

/**
 * Chuẩn hóa kết quả tóm tắt AI về cùng một cấu trúc thống nhất
 */
function normalizeSummaryResult(parsed, hostName, aiModel, aiProvider) {
  const keyPoints = Array.isArray(parsed?.keyPoints)
    ? parsed.keyPoints.filter((p) => typeof p === 'string' && p.trim().length > 0)
    : [];
  const decisions = Array.isArray(parsed?.decisions)
    ? parsed.decisions.filter((d) => typeof d === 'string' && d.trim().length > 0)
    : [];
  const actionItems = Array.isArray(parsed?.actionItems)
    ? parsed.actionItems.map((it, idx) => {
        const taskText = it.text || it.task || it.description || 'Hoàn thiện nhiệm vụ';
        const due = it.deadline || it.dueDate || 'Hôm nay';
        return {
          id: it.id || `act-${idx + 1}`,
          text: taskText,
          task: taskText,
          assignee: it.assignee || hostName,
          deadline: due,
          dueDate: due,
          priority: it.priority || 'High',
          completed: false,
        };
      })
    : [];

  return {
    executive: parsed.executive,
    keyPoints:
      keyPoints.length > 0
        ? keyPoints
        : ['Tổng hợp nội dung thảo luận chính từ phiên họp trực tuyến'],
    decisions:
      decisions.length > 0
        ? decisions
        : ['Ghi nhận kết quả trao đổi và lưu biên bản vào hệ thống'],
    actionItems,
    aiModel,
    aiProvider,
  };
}

function getScopedStorageValue(baseKey) {
  if (typeof localStorage === 'undefined') return '';
  try {
    const rawProfile = localStorage.getItem('ai_smartmeet_user_profile');
    const parsedProfile = rawProfile ? JSON.parse(rawProfile) : null;
    const uid = parsedProfile?.id || parsedProfile?.uid;
    if (uid) {
      const scoped = localStorage.getItem(`${baseKey}_${uid}`);
      if (scoped && scoped.trim()) return scoped.trim();
      return '';
    }
    return (localStorage.getItem(baseKey) || '').trim();
  } catch (e) {
    return (localStorage.getItem(baseKey) || '').trim();
  }
}

function isUsableApiKey(key) {
  if (!key || typeof key !== 'string') return false;
  const trimmed = key.trim();
  if (trimmed.length <= 20) return false;
  const lower = trimmed.toLowerCase();
  return !lower.includes('sample') && !lower.includes('placeholder');
}

/**
 * 3. AI SUMMARIZER: Tóm tắt cuộc họp và trích xuất Key Points, Decisions, Action Items
 * Tầng 1: Google Gemini API | Tầng 2: Groq / OpenAI LLM | Tầng 3: Smart Fallback nội bộ
 * @param {Array} transcriptList - Danh sách các câu thoại { speaker, text, time }
 * @param {Object} options - { apiKey, openAiKey, meetingTitle, hostName }
 * @returns {Promise<{ executive: string, keyPoints: string[], decisions: string[], actionItems: any[], aiModel: string, aiProvider: string }>}
 */
export async function generateMeetingSummaryWithGemini(
  transcriptList = [],
  options = {}
) {
  const aiStartMs = Date.now();
  const formatElapsed = () => `${Math.max(0.1, (Date.now() - aiStartMs) / 1000).toFixed(1)} giây`;
  const {
    meetingTitle = 'Cuộc họp nhóm VKU',
    hostName = 'Thành viên VKU',
    chatMessages = [],
  } = options;

  // Thu thập danh sách Gemini API Key hợp lệ (ưu tiên: options -> Key cá nhân theo userId -> Key hệ thống .env)
  const localGeminiKey = getScopedStorageValue('ai_smartmeet_gemini_key');
  const envGeminiKey =
    typeof import.meta !== 'undefined' ? import.meta.env?.VITE_GEMINI_API_KEY : '';
  const geminiKeyCandidates = Array.from(
    new Set([options.apiKey, localGeminiKey, envGeminiKey].filter(isUsableApiKey).map((k) => k.trim()))
  );

  // Thu thập OpenAI / Groq API Key dự phòng hợp lệ (Key cá nhân theo userId -> Key hệ thống .env)
  const localOpenAiKey =
    getScopedStorageValue('ai_smartmeet_openai_key') ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('openai_api_key') : '');
  const envOpenAiKey =
    typeof import.meta !== 'undefined' ? import.meta.env?.VITE_OPENAI_API_KEY : '';
  const llmFallbackKey =
    [options.openAiKey, localOpenAiKey, envOpenAiKey].find(isUsableApiKey)?.trim() || '';

  const validTranscripts = Array.isArray(transcriptList)
    ? transcriptList.filter((item) => item?.text && item.text.trim().length > 0)
    : [];
  const validChats = Array.isArray(chatMessages)
    ? chatMessages.filter((msg) => msg?.text && msg.text.trim().length > 0)
    : [];

  // Chuẩn bị nội dung lời thoại ghi âm dạng văn bản (tách biệt với tin nhắn chat)
  const dialogueText =
    validTranscripts.length > 0
      ? validTranscripts
          .map((item) => `[${item.time || ''}] ${item.speaker || hostName}: ${item.text}`)
          .join('\n')
      : validChats.length > 0
      ? '(Không có lời thoại ghi âm trực tiếp; cuộc họp trao đổi qua hộp Trò chuyện trong phòng bên dưới.)'
      : `Host (${hostName}): Khởi động cuộc họp "${meetingTitle}", hoàn thiện tính năng WebRTC P2P và Lõi AI Thư ký.`;

  // Chuẩn bị nội dung tin nhắn Trò chuyện trong phòng họp (In-room Chat)
  const chatText =
    validChats.length > 0
      ? validChats
          .map((msg) => `[${msg.time || ''}] ${msg.sender || msg.speaker || 'Thành viên'}: ${msg.text}`)
          .join('\n')
      : '';

  // Đọc System Prompt tùy chỉnh từ options -> localStorage (theo userId) -> mặc định
  const savedPrompt =
    getScopedStorageValue('ai_smartmeet_system_prompt') ||
    (typeof localStorage !== 'undefined'
      ? localStorage.getItem('ai_smartmeet_system_prompt')
      : '');
  const activeSystemPrompt = (
    (typeof options.systemPrompt === 'string' && options.systemPrompt.trim()) ||
    (typeof savedPrompt === 'string' && savedPrompt.trim()) ||
    DEFAULT_SUMMARY_PROMPT
  ).trim();

  // Xây dựng Prompt hoàn chỉnh gửi cho AI Secretary (phân tích ĐỒNG THỜI lời thoại ghi âm & tin nhắn Trò chuyện)
  const chatSection = chatText
    ? `\n\nDưới đây là nội dung tin nhắn trong hộp "Trò chuyện trong phòng" (In-room Chat) được gửi trong cuộc họp:\n---\n${chatText}\n---`
    : '';

  const prompt = `${activeSystemPrompt}

Hãy phân tích tổng hợp CẢ lời thoại ghi âm/phụ đề (Transcript) VÀ nội dung tin nhắn trong hộp "Trò chuyện trong phòng" (nếu có) để trích xuất đầy đủ thông tin, quyết định, tài liệu/link và công việc được giao trong cả hai nguồn.

Dưới đây là biên bản ghi âm lời thoại đa bên (Voice Transcript) của cuộc họp "${meetingTitle}":

---
${dialogueText}
---${chatSection}

Hãy tuân thủ đúng các yêu cầu chỉ thị ở trên và trả về ĐÚNG ĐỊNH DẠNG JSON sau (không kèm văn bản thừa ngoài JSON):
{
  "executive": "Đoạn văn tóm tắt tổng quan ngắn gọn (3-5 câu) về mục đích, nội dung trao đổi chính từ cả lời thoại lẫn tin nhắn trò chuyện và kết quả cuộc họp. Nêu rõ tên những người đã phát biểu hoặc nhắn tin.",
  "keyPoints": [
    "Ý chính thảo luận thứ 1 bám sát lời thoại và tin nhắn trò chuyện thực tế",
    "Ý chính thảo luận thứ 2 bám sát lời thoại và tin nhắn trò chuyện thực tế"
  ],
  "decisions": [
    "Quyết định then chốt thứ 1",
    "Quyết định then chốt thứ 2"
  ],
  "actionItems": [
    {
      "id": "act-1",
      "text": "Nội dung đầu việc cụ thể cần thực hiện",
      "assignee": "Tên người được giao (dựa trên người phát biểu hoặc nhắn tin trong hội thoại, ví dụ: ${hostName})",
      "deadline": "Hôm nay / Tuần này / Hạn chót cụ thể",
      "completed": false
    }
  ]
}`;

  // TẦNG 1: Gọi Google Gemini API (hỗ trợ cả key AIzaSy... và AQ...., ưu tiên proxy local tránh CORS)
  const useLocalGeminiProxy =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  for (const cleanGeminiKey of geminiKeyCandidates) {
    for (const modelId of GEMINI_MODELS) {
      const targetUrl = useLocalGeminiProxy
        ? `/api/gemini/v1beta/models/${modelId}:generateContent`
        : `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`;
      try {
        console.log(`[Gemini AI] Đang gửi yêu cầu tóm tắt tới ${modelId}...`);
        const response = await fetch(targetUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': cleanGeminiKey,
            },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 0.3,
                topK: 40,
                topP: 0.95,
                responseMimeType: 'application/json',
              },
            }),
          }
        );

        if (response.ok) {
          const data = await response.json();
          const candidateText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
          const parsed = parseJsonSafely(candidateText);
          if (parsed?.executive) {
            console.log(`[Gemini AI] Tạo biên bản thành công từ ${modelId}!`);
            return {
              ...normalizeSummaryResult(
                parsed,
                hostName,
                `Google Gemini (${modelId})`,
                'gemini'
              ),
              processingTime: formatElapsed(),
            };
          }
        } else {
          const errText = await response.text();
          console.warn(
            `[Gemini AI] Model ${modelId} trả về ${response.status}:`,
            errText
          );
          if (response.status === 400 || response.status === 401 || response.status === 403) {
            break; // Key không hợp lệ/bị từ chối -> chuyển sang key tiếp theo
          }
        }
      } catch (err) {
        console.warn(`[Gemini AI] Lỗi kết nối model ${modelId}:`, err);
      }
    }
  }

  // TẦNG 2: Dự phòng AI thật qua Groq hoặc OpenAI (nếu chưa có Gemini Key hoặc Gemini lỗi)
  const isGroqKey = llmFallbackKey && llmFallbackKey.startsWith('gsk_');
  const isOpenAIKey =
    llmFallbackKey && (llmFallbackKey.startsWith('sk-') || llmFallbackKey.length > 20);

  if (isGroqKey || isOpenAIKey) {
    try {
      const endpoint = isGroqKey
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://api.openai.com/v1/chat/completions';
      const modelId = isGroqKey ? 'llama-3.3-70b-versatile' : 'gpt-4o-mini';
      const modelLabel = isGroqKey ? 'Groq Llama 3.3 70B' : 'OpenAI GPT-4o mini';

      console.log(`[AI Summary] Đang tóm tắt bằng mô hình dự phòng ${modelLabel}...`);
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${llmFallbackKey}`,
        },
        body: JSON.stringify({
          model: modelId,
          temperature: 0.3,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'Bạn là trợ lý AI thư ký cuộc họp chuyên nghiệp. Luôn trả về duy nhất JSON hợp lệ bằng tiếng Việt.',
            },
            { role: 'user', content: prompt },
          ],
        }),
      });

      if (response.ok) {
        const data = await response.json();
        const contentText = data?.choices?.[0]?.message?.content;
        const parsed = parseJsonSafely(contentText);
        if (parsed?.executive) {
          console.log(`[AI Summary] Tạo biên bản thành công từ ${modelLabel}!`);
          return {
            ...normalizeSummaryResult(
              parsed,
              hostName,
              modelLabel,
              isGroqKey ? 'groq' : 'openai'
            ),
            processingTime: formatElapsed(),
          };
        }
      } else {
        console.warn(
          `[AI Summary] Lỗi phản hồi ${modelLabel} (${response.status}):`,
          await response.text()
        );
      }
    } catch (llmErr) {
      console.warn('[AI Summary] Lỗi kết nối LLM dự phòng:', llmErr);
    }
  }

  // TẦNG 3: Fallback Semantic Heuristic khi không có key hoặc mất mạng
  console.log('[Gemini AI] Kích hoạt bộ sinh tóm tắt ngữ cảnh nội bộ (Smart Fallback)...');
  return {
    ...generateContextualFallbackSummary(validTranscripts, meetingTitle, hostName, validChats),
    processingTime: formatElapsed(),
  };
}

/**
 * 3. FALLBACK GENERATOR: Sinh tóm tắt thông minh từ hội thoại thực tế đa người nói & tin nhắn chat
 */
function generateContextualFallbackSummary(
  transcriptList = [],
  meetingTitle,
  hostName,
  chatMessages = []
) {
  const validTranscripts = (transcriptList || []).filter((t) => t?.text && t.text.trim().length > 0);
  const validChats = (chatMessages || []).filter((c) => c?.text && c.text.trim().length > 0);
  const hasTranscripts = validTranscripts.length > 0;
  const hasChats = validChats.length > 0;

  // Trích xuất danh sách tất cả những người thực tế đã phát biểu hoặc nhắn tin trong cuộc họp
  const uniqueSpeakers = Array.from(
    new Set(
      [
        ...validTranscripts.map((t) => t.speaker),
        ...validChats.map((c) => c.sender || c.speaker),
      ].filter((s) => s && s.trim().length > 0)
    )
  );
  const activeSpeakers = uniqueSpeakers.length > 0 ? uniqueSpeakers : [hostName];
  const isMultiSpeaker = activeSpeakers.length > 1;

  // Thống kê số lượt đóng góp (lời thoại + tin nhắn chat) của từng thành viên
  const speakerSentences = {};
  validTranscripts.forEach((t) => {
    const spk = t.speaker || hostName;
    if (!speakerSentences[spk]) speakerSentences[spk] = [];
    speakerSentences[spk].push(t.text);
  });
  validChats.forEach((c) => {
    const spk = c.sender || c.speaker || hostName;
    if (!speakerSentences[spk]) speakerSentences[spk] = [];
    speakerSentences[spk].push(c.text);
  });

  // Trích xuất các ý chính nếu phát hiện từ khóa hành động từ CẢ lời thoại lẫn hộp Trò chuyện
  const extractedActions = [];
  const actionKeywords = [
    'sẽ',
    'làm',
    'nhiệm vụ',
    'báo cáo',
    'code',
    'kiểm thử',
    'gửi',
    'phụ trách',
    'deadline',
    'hạn',
    'nộp',
    'chốt',
    'cập nhật',
  ];
  const scanForActions = (items, getAuthor, sourceTag) => {
    items.forEach((item, idx) => {
      const lower = item.text.toLowerCase();
      if (actionKeywords.some((kw) => lower.includes(kw))) {
        extractedActions.push({
          id: `act-${sourceTag}-${idx + 1}`,
          text: sourceTag === 'chat' ? `[Trò chuyện] ${item.text.trim()}` : item.text.trim(),
          assignee: getAuthor(item) || hostName,
          deadline: 'Tuần này',
          completed: false,
        });
      }
    });
  };
  if (hasTranscripts) {
    scanForActions(validTranscripts, (t) => t.speaker, 'voice');
  }
  if (hasChats) {
    scanForActions(validChats, (c) => c.sender || c.speaker, 'chat');
  }

  // Phân chia nhiệm vụ theo đúng danh sách người thực tế đã nói/nhắn tin
  const finalActionItems =
    extractedActions.length > 0
      ? extractedActions.slice(0, 6)
      : activeSpeakers.map((spk, idx) => ({
          id: `act-${idx + 1}`,
          text:
            idx === 0
              ? `Chủ trì rà soát và tổng hợp kết quả cuộc họp "${meetingTitle}"`
              : `Phối hợp kiểm thử và thực thi các hạng mục đã thống nhất trong phòng họp`,
          assignee: spk,
          deadline: idx === 0 ? 'Hôm nay' : 'Tuần này',
          completed: false,
        }));

  // Tạo phần Tóm tắt tổng quan (Executive Summary) thể hiện rõ cả lời thoại & tin nhắn trò chuyện
  let executiveSummary = '';
  const channelSummary =
    hasTranscripts && hasChats
      ? 'thông qua trao đổi giọng nói trực tiếp và hộp Trò chuyện trong phòng'
      : hasChats
      ? 'chủ yếu thông qua hộp Trò chuyện trong phòng họp'
      : 'qua trao đổi trực tiếp';

  if (isMultiSpeaker || hasChats) {
    const speakerContributions = activeSpeakers
      .map((spk) => {
        const count = speakerSentences[spk]?.length || 0;
        return `${spk} (${count} lượt trao đổi)`;
      })
      .join(', ');
    executiveSummary = `Cuộc họp "${meetingTitle}" do ${hostName} chủ trì đã diễn ra ${channelSummary} với sự tham gia đóng góp của: ${speakerContributions}. Các thành viên đã thảo luận, chia sẻ thông tin và thống nhất các định hướng triển khai tiếp theo.`;
  } else {
    executiveSummary = `Cuộc họp "${meetingTitle}" do ${hostName} chủ trì đã diễn ra thành công tốt đẹp. Toàn bộ nội dung trao đổi đã được ghi chép và trích xuất chi tiết phục vụ cho công tác theo dõi tiến độ đồ án.`;
  }

  // Các quyết định then chốt
  const finalDecisions = isMultiSpeaker
    ? [
        `Thống nhất các giải pháp kỹ thuật và kế hoạch thực hiện cho "${meetingTitle}"`,
        `Ghi nhận toàn bộ ý kiến đóng góp từ các thành viên (${activeSpeakers.join(', ')})`,
        'Đồng bộ độc lập lời thoại ghi âm và tin nhắn trò chuyện vào hệ thống AI SmartMeet',
      ]
    : [
        `Thống nhất kế hoạch triển khai cho nội dung "${meetingTitle}"`,
        'Lưu trữ toàn bộ biên bản ghi âm, phụ đề và lịch sử trò chuyện vào hệ thống AI SmartMeet',
      ];

  const voiceKeyPoints = hasTranscripts
    ? validTranscripts
        .slice(0, 3)
        .map((t) => `${t.speaker || hostName}: "${t.text.trim()}"`)
    : [];
  const chatKeyPoints = hasChats
    ? validChats
        .slice(0, 3)
        .map((c) => `[Trò chuyện] ${c.sender || c.speaker || hostName}: "${c.text.trim()}"`)
    : [];
  const combinedKeyPoints = [...voiceKeyPoints, ...chatKeyPoints];
  const keyPoints =
    combinedKeyPoints.length > 0
      ? combinedKeyPoints
      : [
          `Khởi tạo phòng họp "${meetingTitle}" thành công`,
          'Hệ thống AI Secretary sẵn sàng ghi nhận nội dung trao đổi',
        ];

  return {
    executive: executiveSummary,
    keyPoints,
    decisions: finalDecisions,
    actionItems: finalActionItems,
    aiModel: 'Smart Fallback (Nội bộ)',
    aiProvider: 'fallback',
  };
}

/**
 * 4. FIRESTORE SAVER: Lưu toàn bộ biên bản AI và transcript vào Cloud Firestore
 * Cập nhật đồng bộ vào cả 2 collection 'meetings' và 'meeting_details'
 * @param {string} meetingId - Mã cuộc họp
 * @param {Object} aiSummary - { executive, decisions, actionItems }
 * @param {Array} transcript - Danh sách lời thoại
 */
export async function saveMeetingSummaryToFirestore(meetingId, aiSummary, transcript = [], extraData = {}) {
  if (!meetingId) return;

  const finalExecutive =
    aiSummary?.executive ||
    aiSummary?.overview ||
    'Biên bản tóm tắt cuộc họp do AI SmartMeet tự động tạo.';

  const aiModelUsed = aiSummary?.aiModel || extraData?.aiModel || 'Google Gemini';
  const aiProviderUsed = aiSummary?.aiProvider || extraData?.aiProvider || 'gemini';

  const finalSummary = {
    executive: finalExecutive,
    overview: finalExecutive,
    keyPoints: aiSummary?.keyPoints || [
      'Khởi tạo phòng họp WebRTC P2P thành công',
      'Trợ lý AI SmartMeet sẵn sàng nhận diện giọng nói tiếng Việt',
    ],
    decisions: aiSummary?.decisions || [
      'Áp dụng ghi âm bảo mật MediaRecorder trên trình duyệt',
    ],
    actionItems: (aiSummary?.actionItems || []).map((it, idx) => {
      const taskText = it.text || it.task || 'Hoàn thiện nhiệm vụ được giao';
      const due = it.deadline || it.dueDate || 'Hôm nay';
      return {
        id: it.id || `act-${idx + 1}`,
        text: taskText,
        task: taskText,
        assignee: it.assignee || 'Thành viên cuộc họp',
        deadline: due,
        dueDate: due,
        priority: it.priority || 'High',
        completed: !!it.completed,
      };
    }),
    aiModel: aiModelUsed,
    aiProvider: aiProviderUsed,
  };

  try {
    // Hợp nhất thêm toàn bộ lời thoại đa bên đã đồng bộ trên calls/{meetingId}/transcripts
    const mergedMap = new Map();
    (transcript || []).forEach((it) => {
      if (it?.id && it?.text) mergedMap.set(it.id, it);
    });
    try {
      const syncedSnap = await getDocs(collection(db, 'calls', meetingId, 'transcripts'));
      syncedSnap.forEach((docSnap) => {
        const d = docSnap.data();
        if (d?.text && !mergedMap.has(docSnap.id)) {
          mergedMap.set(docSnap.id, { id: docSnap.id, ...d });
        }
      });
    } catch (syncErr) {
      console.warn('[Firestore] Không thể đọc transcripts đồng bộ từ calls:', syncErr?.message || syncErr);
    }
    const mergedTranscript = dedupeTranscriptItems(Array.from(mergedMap.values()));

    // Hợp nhất riêng toàn bộ tin nhắn Trò chuyện trong phòng (độc lập với transcript ghi âm)
    const chatMap = new Map();
    (Array.isArray(extraData?.chatMessages) ? extraData.chatMessages : []).forEach((msg) => {
      if (msg?.id && msg?.text) chatMap.set(msg.id, msg);
    });
    try {
      const syncedChatSnap = await getDocs(collection(db, 'calls', meetingId, 'chatMessages'));
      syncedChatSnap.forEach((docSnap) => {
        const d = docSnap.data();
        if (d?.text && !chatMap.has(docSnap.id)) {
          chatMap.set(docSnap.id, { id: docSnap.id, ...d });
        }
      });
    } catch (chatSyncErr) {
      console.warn('[Firestore] Không thể đọc chatMessages đồng bộ từ calls:', chatSyncErr?.message || chatSyncErr);
    }
    const mergedChatMessages = Array.from(chatMap.values()).sort(
      (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
    );

    // Trích xuất danh sách người tham gia thực tế từ CẢ lời thoại ghi âm VÀ hộp Trò chuyện
    const activeSpeakers = Array.from(
      new Set(
        [
          ...mergedTranscript.map((t) => t.speaker),
          ...mergedChatMessages.map((c) => c.sender || c.speaker),
        ].filter((s) => s && s.trim().length > 0)
      )
    );
    const totalParticipants = Math.max(1, activeSpeakers.length);
    const attendeesList = activeSpeakers.map((name, idx) => ({
      id: `att-${idx + 1}`,
      name,
      role: name === (extraData?.hostName || 'Bạn') ? 'Chủ trì cuộc họp' : 'Thành viên tham gia',
      avatar: name.slice(0, 2).toUpperCase(),
    }));

    // Tính số từ thực tế & thông số xử lý AI thực tế
    const wordCount = [...mergedTranscript, ...mergedChatMessages].reduce((sum, item) => {
      const words = (item?.text || '').trim().split(/\s+/).filter(Boolean);
      return sum + words.length;
    }, 0);
    const processingTime = aiSummary?.processingTime || extraData?.processingTime || '';
    const sttModel = extraData?.sttModel || 'Live Speech-to-Text (vi-VN)';
    const audioFileName = extraData?.audioFileName || `recording_${meetingId}.webm`;

    // 1. Cập nhật vào collection 'meetings' (lưu transcript và chatMessages thành 2 trường độc lập)
    const meetingRef = doc(db, 'meetings', meetingId);
    const meetingPayload = {
      summary: finalSummary,
      transcript: mergedTranscript,
      chatMessages: mergedChatMessages,
      status: 'completed',
      summaryStatus: 'AI Minutes ready',
      hasAiSummary: true,
      attendeesCount: totalParticipants,
      participantsCount: totalParticipants,
      attendees: attendeesList,
      aiModel: aiModelUsed,
      aiProvider: aiProviderUsed,
      wordCount,
      sttModel,
      audioFileName,
      ...(processingTime ? { processingTime } : {}),
      updatedAt: serverTimestamp(),
    };
    if (extraData?.duration) {
      meetingPayload.duration = extraData.duration;
    }
    if (typeof extraData?.durationSeconds === 'number') {
      meetingPayload.durationSeconds = extraData.durationSeconds;
    }

    await setDoc(meetingRef, meetingPayload, { merge: true });

    // 2. Cập nhật đồng bộ vào collection 'meeting_details'
    const detailsRef = doc(db, 'meeting_details', meetingId);
    const detailsPayload = {
      meetingId,
      summary: finalSummary,
      transcript: mergedTranscript,
      chatMessages: mergedChatMessages,
      status: 'completed',
      hasAiSummary: true,
      attendeesCount: totalParticipants,
      participantsCount: totalParticipants,
      attendees: attendeesList,
      aiModel: aiModelUsed,
      aiProvider: aiProviderUsed,
      wordCount,
      sttModel,
      audioFileName,
      ...(processingTime ? { processingTime } : {}),
      updatedAt: serverTimestamp(),
    };
    if (extraData?.duration) {
      detailsPayload.duration = extraData.duration;
    }
    if (typeof extraData?.durationSeconds === 'number') {
      detailsPayload.durationSeconds = extraData.durationSeconds;
    }

    await setDoc(detailsRef, detailsPayload, { merge: true });

    console.log(`[Firestore] Đã lưu thành công biên bản AI cho cuộc họp ${meetingId}`);
    return true;
  } catch (err) {
    console.warn(`[Firestore] Không thể cập nhật biên bản cho cuộc họp ${meetingId}:`, err);
    return false;
  }
}

// Instance nhận diện giọng nói dùng chung
export const liveSpeechRecognizer = new LiveSpeechRecognizer();
export default {
  DEFAULT_SUMMARY_PROMPT,
  LiveSpeechRecognizer,
  liveSpeechRecognizer,
  transcribeAudioWithWhisper,
  generateMeetingSummaryWithGemini,
  saveMeetingSummaryToFirestore,
};
