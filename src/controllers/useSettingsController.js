import { useState, useRef, useEffect } from 'react';
import defaultSettings from '../models/settingsMock.json';
import { updateUserProfileInFirestore } from '../services/authService';
import { DEFAULT_SUMMARY_PROMPT } from '../services/aiService';

export default function useSettingsController(currentUser, onUpdateUser) {
  const [activeTab, setActiveTab] = useState('ai'); // 'ai' | 'webrtc' | 'devices' | 'profile'
  const currentUserId = currentUser?.id || currentUser?.uid || '';
  const isAdminUser = currentUser?.role === 'Admin';

  const readUserScopedKey = (baseKey, uid) => {
    if (typeof localStorage === 'undefined') return '';
    try {
      if (uid) {
        return localStorage.getItem(`${baseKey}_${uid}`) || '';
      }
      return localStorage.getItem(baseKey) || '';
    } catch (e) {
      return '';
    }
  };

  // Trạng thái sẵn sàng của AI Hệ thống (chỉ báo boolean, không bao giờ lộ key .env ra UI)
  const hasSystemGeminiKey = !!(
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_GEMINI_API_KEY
  );
  const hasSystemWhisperKey = !!(
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_OPENAI_API_KEY
  );

  // AI Settings State (chỉ lưu key cá nhân nếu người dùng tự nhập, KHÔNG nạp sẵn key .env)
  const [whisperModel, setWhisperModel] = useState(defaultSettings.ai.whisperModel);
  const [aiProvider, setAiProvider] = useState(defaultSettings.ai.aiProvider);
  const [geminiApiKey, setGeminiApiKey] = useState(() => {
    const saved = readUserScopedKey('ai_smartmeet_gemini_key', currentUserId);
    return saved && !saved.toLowerCase().includes('sample') ? saved : '';
  });
  const [openaiApiKey, setOpenaiApiKey] = useState(() => {
    const saved = readUserScopedKey('ai_smartmeet_openai_key', currentUserId);
    return saved && !saved.toLowerCase().includes('sample') ? saved : '';
  });
  const [showApiKey, setShowApiKey] = useState(false);
  const [showOpenaiKey, setShowOpenaiKey] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState(() => {
    try {
      const saved =
        readUserScopedKey('ai_smartmeet_system_prompt', currentUserId) ||
        (typeof localStorage !== 'undefined' ? localStorage.getItem('ai_smartmeet_system_prompt') : '');
      return (saved && saved.trim()) || DEFAULT_SUMMARY_PROMPT;
    } catch (e) {
      return DEFAULT_SUMMARY_PROMPT;
    }
  });
  const [autoRecording, setAutoRecording] = useState(defaultSettings.ai.autoRecording);

  // Đồng bộ lại API Key cá nhân & Prompt khi chuyển đổi tài khoản đăng nhập
  useEffect(() => {
    const savedGemini = readUserScopedKey('ai_smartmeet_gemini_key', currentUserId);
    setGeminiApiKey(savedGemini && !savedGemini.toLowerCase().includes('sample') ? savedGemini : '');

    const savedOpenai = readUserScopedKey('ai_smartmeet_openai_key', currentUserId);
    setOpenaiApiKey(savedOpenai && !savedOpenai.toLowerCase().includes('sample') ? savedOpenai : '');

    const savedPrompt =
      readUserScopedKey('ai_smartmeet_system_prompt', currentUserId) ||
      (typeof localStorage !== 'undefined' ? localStorage.getItem('ai_smartmeet_system_prompt') : '');
    setSystemPrompt((savedPrompt && savedPrompt.trim()) || DEFAULT_SUMMARY_PROMPT);
  }, [currentUserId]);

  // WebRTC Settings State
  const [stunServer, setStunServer] = useState(defaultSettings.webrtc.stunServer);
  const [turnServer, setTurnServer] = useState(defaultSettings.webrtc.turnServer);
  const [audioCodec, setAudioCodec] = useState(defaultSettings.webrtc.audioCodec);
  const [encryptionEnabled, setEncryptionEnabled] = useState(true);

  // Devices & Testing State
  const [isTestingMic, setIsTestingMic] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState(null);
  const [isTestingCam, setIsTestingCam] = useState(false);
  const [camError, setCamError] = useState(null);
  const [isPlayingSpeaker, setIsPlayingSpeaker] = useState(false);
  const testVideoRef = useRef(null);
  const camStreamRef = useRef(null);

  // Web Audio API refs cho Micro thật
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const micStreamRef = useRef(null);
  const animationFrameRef = useRef(null);

  // Profile Settings State - Khởi tạo từ LocalStorage -> currentUser -> defaultSettings
  const getInitialProfile = () => {
    let localCache = null;
    try {
      const userId = currentUser?.id || currentUser?.uid;
      const raw =
        (userId && localStorage.getItem(`ai_smartmeet_profile_${userId}`)) ||
        localStorage.getItem('ai_smartmeet_user_profile');
      if (raw) localCache = JSON.parse(raw);
    } catch (e) {}

    return {
      fullName:
        localCache?.fullName ||
        localCache?.name ||
        currentUser?.fullName ||
        currentUser?.name ||
        defaultSettings.profile.fullName,
      email:
        currentUser?.email ||
        localCache?.email ||
        defaultSettings.profile.email,
      role:
        localCache?.role ||
        currentUser?.role ||
        defaultSettings.profile.role,
      studentId:
        localCache?.studentId ||
        currentUser?.studentId ||
        defaultSettings.profile.studentId,
      className:
        localCache?.className ??
        currentUser?.className ??
        defaultSettings.profile.className,
      faculty:
        localCache?.faculty ||
        currentUser?.faculty ||
        defaultSettings.profile.faculty ||
        'Khoa Khoa học Máy tính',
      university:
        localCache?.university ||
        currentUser?.university ||
        defaultSettings.profile.university,
      workspacePlan:
        currentUser?.plan ||
        localCache?.workspacePlan ||
        defaultSettings.profile.workspacePlan,
    };
  };

  const [profile, setProfile] = useState(getInitialProfile);
  const [savedToast, setSavedToast] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Tự động đồng bộ profile khi currentUser thay đổi (ví dụ khi load xong auth từ Firebase)
  useEffect(() => {
    if (currentUser) {
      setProfile((prev) => {
        let localCache = null;
        try {
          const userId = currentUser.id || currentUser.uid;
          const raw =
            (userId && localStorage.getItem(`ai_smartmeet_profile_${userId}`)) ||
            localStorage.getItem('ai_smartmeet_user_profile');
          if (raw) localCache = JSON.parse(raw);
        } catch (e) {}

        return {
          ...prev,
          fullName:
            localCache?.fullName ||
            localCache?.name ||
            currentUser.fullName ||
            currentUser.name ||
            prev.fullName,
          email: currentUser.email || prev.email,
          role: localCache?.role || currentUser.role || prev.role,
          studentId: localCache?.studentId || currentUser.studentId || prev.studentId,
          className: localCache?.className ?? currentUser.className ?? prev.className,
          faculty: localCache?.faculty || currentUser.faculty || prev.faculty,
          university: localCache?.university || currentUser.university || prev.university,
          workspacePlan: currentUser.plan || localCache?.workspacePlan || prev.workspacePlan,
        };
      });
    }
  }, [currentUser]);

  // 1.2a: Thiết lập AudioContext và AnalyserNode kết nối Micro thật
  useEffect(() => {
    if (!isTestingMic) {
      setMicLevel(0);
      return;
    }

    setMicError(null);
    let isCancelled = false;

    const setupMic = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Trình duyệt không hỗ trợ truy cập Microphone');
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
        });

        if (isCancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        micStreamRef.current = stream;

        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const audioCtx = new AudioCtx();
        audioContextRef.current = audioCtx;

        if (audioCtx.state === 'suspended') {
          await audioCtx.resume();
        }

        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.5;
        analyserRef.current = analyser;

        const source = audioCtx.createMediaStreamSource(stream);
        source.connect(analyser);

        // 1.2b: Vòng lặp đo độ lớn âm thanh thật qua requestAnimationFrame
        const dataArray = new Uint8Array(analyser.frequencyBinCount);

        const updateVolume = () => {
          if (isCancelled) return;

          analyser.getByteFrequencyData(dataArray);

          // Tính toán năng lượng âm thanh trung bình
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) {
            sum += dataArray[i];
          }
          const average = sum / dataArray.length;

          // Chuẩn hóa về thang đo 0% -> 100% phù hợp với âm lượng nói chuyện
          const normalizedLevel = Math.min(100, Math.round((average / 60) * 100));
          setMicLevel(normalizedLevel);

          animationFrameRef.current = requestAnimationFrame(updateVolume);
        };

        updateVolume();

        console.log('[Settings] Đã kích hoạt vòng lặp đo âm lượng Micro thời gian thực');
      } catch (err) {
        console.warn('[Settings] Lỗi truy cập Microphone:', err);
        setMicError(
          err.name === 'NotAllowedError'
            ? 'Quyền truy cập Micro bị từ chối. Vui lòng cấp quyền trong trình duyệt.'
            : 'Không thể kết nối Micro: ' + (err.message || 'Thiết bị không khả dụng')
        );
        setIsTestingMic(false);
      }
    };

    setupMic();

    // 1.2b: Cơ chế dọn dẹp (cleanup) toàn diện khi dừng hoặc chuyển trang
    return () => {
      isCancelled = true;
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((track) => track.stop());
        micStreamRef.current = null;
      }
      if (audioContextRef.current) {
        if (audioContextRef.current.state !== 'closed') {
          audioContextRef.current.close().catch(() => {});
        }
        audioContextRef.current = null;
      }
      analyserRef.current = null;
      setMicLevel(0);
    };
  }, [isTestingMic]);

  // 2.1: Quản lý luồng Camera thật với camStreamRef và bắt lỗi quyền/thiết bị
  useEffect(() => {
    if (!isTestingCam) {
      if (camStreamRef.current) {
        camStreamRef.current.getTracks().forEach((track) => track.stop());
        camStreamRef.current = null;
      }
      if (testVideoRef.current) {
        testVideoRef.current.srcObject = null;
      }
      return;
    }

    setCamError(null);
    let isCancelled = false;

    const startCamera = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Trình duyệt không hỗ trợ truy cập Webcam');
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            facingMode: 'user',
          },
          audio: false,
        });

        if (isCancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        camStreamRef.current = stream;

        if (testVideoRef.current) {
          testVideoRef.current.srcObject = stream;
          testVideoRef.current.play().catch(() => {});
        }

        console.log('[Settings] Đã khởi động luồng Webcam thật thành công');
      } catch (err) {
        console.warn('[Settings] Lỗi mở Webcam:', err);
        setCamError(
          err.name === 'NotAllowedError'
            ? 'Quyền truy cập Camera bị từ chối. Vui lòng cấp quyền trong cài đặt trình duyệt.'
            : err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError'
            ? 'Không tìm thấy thiết bị Camera / Webcam nào trên máy tính của bạn.'
            : err.name === 'NotReadableError' || err.name === 'TrackStartError'
            ? 'Camera đang bị ứng dụng khác (Zoom, Teams, tab khác) chiếm dụng.'
            : 'Không thể mở Camera: ' + (err.message || 'Lỗi không xác định')
        );
        setIsTestingCam(false);
      }
    };

    startCamera();

    return () => {
      isCancelled = true;
      if (camStreamRef.current) {
        camStreamRef.current.getTracks().forEach((track) => track.stop());
        camStreamRef.current = null;
      }
      if (testVideoRef.current) {
        testVideoRef.current.srcObject = null;
      }
    };
  }, [isTestingCam]);

  const toggleTestMic = () => setIsTestingMic((prev) => !prev);
  const toggleTestCam = () => {
    setCamError(null);
    setIsTestingCam((prev) => !prev);
  };

  // 2.3: Phát âm thanh kiểm tra loa chuẩn phòng họp (Hợp âm Chime 2 nốt C5 -> G5)
  const handleTestSpeaker = () => {
    if (isPlayingSpeaker) return;
    setIsPlayingSpeaker(true);

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const audioCtx = new AudioCtx();

      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }

      const now = audioCtx.currentTime;

      // Nốt 1: C5 (523.25 Hz)
      const osc1 = audioCtx.createOscillator();
      const gain1 = audioCtx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(523.25, now);
      gain1.gain.setValueAtTime(0.001, now);
      gain1.gain.exponentialRampToValueAtTime(0.12, now + 0.04);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc1.connect(gain1);
      gain1.connect(audioCtx.destination);
      osc1.start(now);
      osc1.stop(now + 0.3);

      // Nốt 2: G5 (783.99 Hz) ngân vang nhịp nhàng sau 0.15s
      const osc2 = audioCtx.createOscillator();
      const gain2 = audioCtx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(783.99, now + 0.15);
      gain2.gain.setValueAtTime(0.001, now + 0.15);
      gain2.gain.exponentialRampToValueAtTime(0.15, now + 0.2);
      gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.7);
      osc2.connect(gain2);
      gain2.connect(audioCtx.destination);
      osc2.start(now + 0.15);
      osc2.stop(now + 0.75);

      setTimeout(() => {
        setIsPlayingSpeaker(false);
        if (audioCtx.state !== 'closed') {
          audioCtx.close().catch(() => {});
        }
      }, 750);
    } catch (e) {
      console.warn('Lỗi kiểm tra loa:', e);
      setIsPlayingSpeaker(false);
    }
  };

  // Khôi phục Prompt mặc định
  const handleResetPrompt = () => {
    setSystemPrompt(DEFAULT_SUMMARY_PROMPT);
    try {
      if (typeof localStorage !== 'undefined') {
        if (currentUserId) {
          localStorage.removeItem(`ai_smartmeet_system_prompt_${currentUserId}`);
        }
        localStorage.removeItem('ai_smartmeet_system_prompt');
      }
    } catch (e) {}
  };

  // Xóa API Key cá nhân để quay về sử dụng AI Hệ thống mặc định
  const clearPersonalApiKeys = () => {
    setGeminiApiKey('');
    setOpenaiApiKey('');
    try {
      if (typeof localStorage !== 'undefined') {
        if (currentUserId) {
          localStorage.removeItem(`ai_smartmeet_gemini_key_${currentUserId}`);
          localStorage.removeItem(`ai_smartmeet_openai_key_${currentUserId}`);
        }
        localStorage.removeItem('ai_smartmeet_gemini_key');
        localStorage.removeItem('ai_smartmeet_openai_key');
        localStorage.removeItem('openai_api_key');
      }
    } catch (e) {}
  };

  // Lưu cài đặt (API Keys cá nhân & System Prompt theo userId, Profile vào LocalStorage + Cloud Firestore)
  const handleSaveSettings = async (e) => {
    e?.preventDefault();
    if (isSaving) return;

    setIsSaving(true);

    const userId = currentUser?.id || currentUser?.uid || '';
    const geminiStorageKey = userId ? `ai_smartmeet_gemini_key_${userId}` : 'ai_smartmeet_gemini_key';
    const openaiStorageKey = userId ? `ai_smartmeet_openai_key_${userId}` : 'ai_smartmeet_openai_key';
    const promptStorageKey = userId ? `ai_smartmeet_system_prompt_${userId}` : 'ai_smartmeet_system_prompt';

    // 1. Lưu API Keys cá nhân & System Prompt vào localStorage (theo từng tài khoản)
    try {
      if (typeof localStorage !== 'undefined') {
        if (geminiApiKey && geminiApiKey.trim()) {
          localStorage.setItem(geminiStorageKey, geminiApiKey.trim());
        } else {
          localStorage.removeItem(geminiStorageKey);
        }

        if (openaiApiKey && openaiApiKey.trim()) {
          localStorage.setItem(openaiStorageKey, openaiApiKey.trim());
        } else {
          localStorage.removeItem(openaiStorageKey);
        }

        if (systemPrompt && systemPrompt.trim()) {
          localStorage.setItem(promptStorageKey, systemPrompt.trim());
        } else {
          localStorage.removeItem(promptStorageKey);
        }
      }
    } catch (lsErr) {
      console.warn('Lỗi lưu LocalStorage API keys:', lsErr);
    }
    const cleanProfile = {
      ...profile,
      name: (profile.fullName || profile.name || '').trim(),
      fullName: (profile.fullName || profile.name || '').trim(),
      studentId: (profile.studentId || '').trim(),
      className: (profile.className || '').trim(),
      faculty: (profile.faculty || '').trim(),
    };

    // 2. Lưu NGAY LẬP TỨC vào LocalStorage để đảm bảo F5 hoặc mất mạng không bao giờ bị mất
    try {
      localStorage.setItem('ai_smartmeet_user_profile', JSON.stringify(cleanProfile));
      if (userId) {
        localStorage.setItem(`ai_smartmeet_profile_${userId}`, JSON.stringify(cleanProfile));
      }
    } catch (lsErr) {
      console.warn('Lỗi lưu LocalStorage profile:', lsErr);
    }

    // 3. Cập nhật App State (Sidebar, Header, Dashboard) ngay lập tức
    if (onUpdateUser) {
      onUpdateUser(cleanProfile);
    }

    // 4. Lưu thông tin hồ sơ lên Cloud Firestore & Firebase Auth nếu có userId
    if (userId) {
      try {
        await updateUserProfileInFirestore(userId, cleanProfile);
      } catch (firestoreErr) {
        console.warn('Không thể lưu hồ sơ lên Firestore (sẽ duy trì trong LocalStorage cục bộ):', firestoreErr);
      }
    }

    setIsSaving(false);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2500);
  };

  return {
    activeTab,
    setActiveTab,
    whisperModel,
    setWhisperModel,
    aiProvider,
    setAiProvider,
    geminiApiKey,
    setGeminiApiKey,
    openaiApiKey,
    setOpenaiApiKey,
    showApiKey,
    setShowApiKey,
    showOpenaiKey,
    setShowOpenaiKey,
    systemPrompt,
    setSystemPrompt,
    autoRecording,
    setAutoRecording,
    stunServer,
    setStunServer,
    turnServer,
    setTurnServer,
    audioCodec,
    setAudioCodec,
    encryptionEnabled,
    setEncryptionEnabled,
    isTestingMic,
    micLevel,
    micError,
    isTestingCam,
    camError,
    testVideoRef,
    toggleTestMic,
    toggleTestCam,
    isPlayingSpeaker,
    handleTestSpeaker,
    handleResetPrompt,
    profile,
    setProfile,
    savedToast,
    isSaving,
    isAdminUser,
    hasSystemGeminiKey,
    hasSystemWhisperKey,
    clearPersonalApiKeys,
    handleSaveSettings,
  };
}
