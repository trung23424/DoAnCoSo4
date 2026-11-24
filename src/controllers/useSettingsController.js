import { useState, useRef, useEffect } from 'react';
import defaultSettings from '../models/settingsMock.json';

export default function useSettingsController() {
  const [activeTab, setActiveTab] = useState('ai'); // 'ai' | 'webrtc' | 'devices' | 'profile'

  // AI Settings State
  const [whisperModel, setWhisperModel] = useState(defaultSettings.ai.whisperModel);
  const [aiProvider, setAiProvider] = useState(defaultSettings.ai.aiProvider);
  const [geminiApiKey, setGeminiApiKey] = useState(() => {
    return (
      (typeof localStorage !== 'undefined' &&
        localStorage.getItem('ai_smartmeet_gemini_key')) ||
      defaultSettings.ai.geminiApiKey ||
      ''
    );
  });
  const [openaiApiKey, setOpenaiApiKey] = useState(() => {
    return (
      (typeof localStorage !== 'undefined' &&
        localStorage.getItem('ai_smartmeet_openai_key')) ||
      ''
    );
  });
  const [showApiKey, setShowApiKey] = useState(false);
  const [showOpenaiKey, setShowOpenaiKey] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState(defaultSettings.ai.systemPrompt);
  const [autoRecording, setAutoRecording] = useState(defaultSettings.ai.autoRecording);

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
  const testVideoRef = useRef(null);

  // Web Audio API refs cho Micro thật
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const micStreamRef = useRef(null);
  const animationFrameRef = useRef(null);

  // Profile Settings State
  const [profile, setProfile] = useState(defaultSettings.profile);
  const [savedToast, setSavedToast] = useState(false);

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

  // Cố gắng mở webcam khi người dùng bấm Test Camera
  useEffect(() => {
    let stream = null;
    if (isTestingCam && navigator.mediaDevices?.getUserMedia) {
      navigator.mediaDevices
        .getUserMedia({ video: true, audio: false })
        .then((s) => {
          stream = s;
          if (testVideoRef.current) {
            testVideoRef.current.srcObject = s;
          }
        })
        .catch(() => {
          // Fallback nếu không có webcam
        });
    } else {
      if (testVideoRef.current?.srcObject) {
        testVideoRef.current.srcObject.getTracks().forEach((track) => track.stop());
        testVideoRef.current.srcObject = null;
      }
    }

    return () => {
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }
    };
  }, [isTestingCam]);

  const toggleTestMic = () => setIsTestingMic((prev) => !prev);
  const toggleTestCam = () => setIsTestingCam((prev) => !prev);

  // Phát âm thanh thử nghiệm loa
  const handleTestSpeaker = () => {
    try {
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, audioCtx.currentTime); // D5 note
      gain.gain.setValueAtTime(0.1, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.4);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.4);
    } catch {
      alert('Đang phát âm thanh kiểm tra loa...');
    }
  };

  // Khôi phục Prompt mặc định
  const handleResetPrompt = () => {
    setSystemPrompt(defaultSettings.ai.systemPrompt);
  };

  // Lưu cài đặt
  const handleSaveSettings = (e) => {
    e?.preventDefault();
    if (typeof localStorage !== 'undefined') {
      if (geminiApiKey) localStorage.setItem('ai_smartmeet_gemini_key', geminiApiKey.trim());
      if (openaiApiKey) localStorage.setItem('ai_smartmeet_openai_key', openaiApiKey.trim());
    }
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
    testVideoRef,
    toggleTestMic,
    toggleTestCam,
    handleTestSpeaker,
    handleResetPrompt,
    profile,
    setProfile,
    savedToast,
    handleSaveSettings,
  };
}
