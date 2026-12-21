import { useState, useMemo, useEffect, useRef } from 'react';
import meetingDetailsMock from '../models/meetingDetailsMock.json';
import {
  getMeetingDetailsFromFirestore,
  updateMeetingActionItemsInFirestore,
} from '../services/meetingsService';
import { exportMeetingToWord, exportMeetingToPDF } from '../services/exportService';
import {
  generateMeetingSummaryWithGemini,
  saveMeetingSummaryToFirestore,
} from '../services/aiService';

export default function useMeetingDetailsController(meetingId = 'asm-8f2k1q', audioResult = null) {
  // Lấy dữ liệu file âm thanh thật (kể cả khi vừa ghi xong hoặc lưu tạm trong phiên)
  const activeAudio =
    audioResult ||
    (typeof window !== 'undefined' ? window.__latestMeetingAudio : null);

  const [meetingData, setMeetingData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  // State quản lý Tab hiển thị ('summary' | 'transcript')
  const [activeTab, setActiveTab] = useState('summary');

  // State Action Items (cho phép tick hoàn thành)
  const [actionItems, setActionItems] = useState([]);

  // State tìm kiếm trong bản ghi lời thoại (Transcript) và Trò chuyện (Chat)
  const [transcriptSearch, setTranscriptSearch] = useState('');
  const [chatSearch, setChatSearch] = useState('');

  // State Trình phát âm thanh (Audio Player)
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioProgress, setAudioProgress] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [copied, setCopied] = useState(false);
  const [currentSeconds, setCurrentSeconds] = useState(0);
  const [isRegeneratingAI, setIsRegeneratingAI] = useState(false);
  const [aiRegenerateError, setAiRegenerateError] = useState(null);

  // Xác định tổng thời lượng âm thanh (giây)
  const totalDurationSeconds = useMemo(() => {
    if (activeAudio?.durationSeconds && activeAudio.durationSeconds > 0) {
      return activeAudio.durationSeconds;
    }
    return 180; // 03:00 phút mặc định
  }, [activeAudio]);

  const audioInstanceRef = useRef(null);
  const synthRef = useRef(null);

  // Gắn luồng âm thanh thực tế nếu có Audio Blob được ghi từ phòng họp
  useEffect(() => {
    if (activeAudio?.audioUrl) {
      const audio = new Audio(activeAudio.audioUrl);
      audioInstanceRef.current = audio;

      audio.ontimeupdate = () => {
        if (audio.duration && !isNaN(audio.duration)) {
          setCurrentSeconds(Math.floor(audio.currentTime));
          setAudioProgress((audio.currentTime / audio.duration) * 100);
        }
      };

      audio.onended = () => {
        setIsPlaying(false);
        setAudioProgress(0);
        setCurrentSeconds(0);
      };

      return () => {
        audio.pause();
        audioInstanceRef.current = null;
      };
    }
  }, [activeAudio?.audioUrl]);

  // Bộ đếm thời gian phát âm thanh mượt mà (chạy cả khi có file thật và khi mô phỏng)
  useEffect(() => {
    let timer = null;
    if (isPlaying && (!audioInstanceRef.current || !audioResult?.audioUrl)) {
      timer = setInterval(() => {
        setCurrentSeconds((prev) => {
          if (prev >= totalDurationSeconds) {
            setIsPlaying(false);
            setAudioProgress(0);
            return 0;
          }
          const next = prev + 1;
          setAudioProgress((next / totalDurationSeconds) * 100);
          return next;
        });
      }, 1000 / playbackSpeed);
    }
    return () => clearInterval(timer);
  }, [isPlaying, totalDurationSeconds, playbackSpeed, audioResult]);

  // Format giây thành mm:ss
  const formattedCurrentTime = `${String(Math.floor(currentSeconds / 60)).padStart(2, '0')}:${String(
    currentSeconds % 60
  ).padStart(2, '0')}`;

  const formattedTotalDuration = `${String(Math.floor(totalDurationSeconds / 60)).padStart(2, '0')}:${String(
    totalDurationSeconds % 60
  ).padStart(2, '0')}`;

  // Kéo tua âm thanh theo phần trăm
  const handleSeek = (percent) => {
    const clamped = Math.max(0, Math.min(100, percent));
    const targetSec = Math.floor((clamped / 100) * totalDurationSeconds);
    setCurrentSeconds(targetSec);
    setAudioProgress(clamped);
    if (audioInstanceRef.current && audioInstanceRef.current.duration) {
      audioInstanceRef.current.currentTime = (clamped / 100) * audioInstanceRef.current.duration;
    }
  };

  // Tải dữ liệu cuộc họp từ Cloud Firestore thật
  useEffect(() => {
    let isMounted = true;

    async function fetchMeetingDetails() {
      if (!meetingId) {
        setIsLoading(false);
        return;
      }
      setIsLoading(true);

      // 1. Thử tải dữ liệu từ Cloud Firestore
      try {
        const firestoreDetails = await getMeetingDetailsFromFirestore(meetingId);
        if (firestoreDetails && isMounted) {
          const hostName = firestoreDetails.host || 'Thành viên VKU';
          const hostInitial = hostName.trim().split(' ').slice(-1)[0][0] || 'H';

          const realAttendees =
            Array.isArray(firestoreDetails.attendees) && firestoreDetails.attendees.length > 0
              ? firestoreDetails.attendees
              : [
                  {
                    name: hostName,
                    avatar: hostInitial.toUpperCase(),
                    role: 'Chủ trì cuộc họp',
                  },
                ];
          const realLlmModel =
            firestoreDetails.aiModel ||
            firestoreDetails.summary?.aiModel ||
            'Google Gemini';

          const realTranscript =
            Array.isArray(firestoreDetails.transcript) && firestoreDetails.transcript.length > 0
              ? firestoreDetails.transcript
              : Array.isArray(firestoreDetails.chatMessages) && firestoreDetails.chatMessages.length > 0
              ? []
              : [
                  {
                    id: 'tr-1',
                    speaker: hostName,
                    time: '00:05',
                    text: `Chào tất cả mọi người, chúng ta bắt đầu cuộc họp "${firestoreDetails.title}". Trợ lý AI SmartMeet đang lắng nghe và ghi nhận nội dung.`,
                  },
                ];
          const realChats = Array.isArray(firestoreDetails.chatMessages)
            ? firestoreDetails.chatMessages
            : [];
          const computedWordCount =
            typeof firestoreDetails.wordCount === 'number'
              ? firestoreDetails.wordCount
              : [...realTranscript, ...realChats].reduce((sum, item) => {
                  const words = (item?.text || '').trim().split(/\s+/).filter(Boolean);
                  return sum + words.length;
                }, 0);

          const formatted = {
            id: firestoreDetails.meetingId || meetingId,
            title: firestoreDetails.title || 'Cuộc họp trực tuyến',
            date: firestoreDetails.date || 'Hôm nay',
            time: 'Vừa hoàn thành',
            duration: firestoreDetails.duration || '00:00',
            host: hostName,
            attendees: realAttendees,
            aiSummary: {
              overview:
                firestoreDetails.summary?.executive ||
                firestoreDetails.summary?.overview ||
                'Biên bản tóm tắt cuộc họp do AI SmartMeet tự động tạo.',
              executive:
                firestoreDetails.summary?.executive ||
                firestoreDetails.summary?.overview ||
                'Biên bản tóm tắt cuộc họp do AI SmartMeet tự động tạo.',
              keyPoints:
                firestoreDetails.summary?.keyPoints?.length > 0
                  ? firestoreDetails.summary.keyPoints
                  : [
                      'Khởi tạo phòng họp WebRTC P2P thành công',
                      'Trợ lý AI SmartMeet sẵn sàng nhận diện giọng nói tiếng Việt',
                    ],
              decisions: firestoreDetails.summary?.decisions || [],
              actionItems: firestoreDetails.summary?.actionItems || [],
              aiModel: realLlmModel,
            },
            transcript: realTranscript,
            chatMessages: realChats,
            metrics: {
              wordCount: computedWordCount,
              processingTime: firestoreDetails.processingTime || '--',
              whisperModel: firestoreDetails.sttModel || 'Live Speech-to-Text (vi-VN)',
              llmModel: realLlmModel,
              audioFileName:
                firestoreDetails.audioFileName ||
                `recording_${firestoreDetails.meetingId || meetingId}.webm`,
            },
          };

          setMeetingData(formatted);
          setActionItems(formatted.aiSummary?.actionItems || []);
          setIsLoading(false);
          return;
        }
      } catch (err) {
        console.warn('Lỗi đọc chi tiết cuộc họp từ Firestore:', err);
      }

      // 2. Dự phòng nếu đúng là ID mẫu có sẵn
      const mock = meetingDetailsMock[meetingId] || null;
      if (isMounted) {
        setMeetingData(mock ? { ...mock, chatMessages: mock?.chatMessages || [] } : null);
        setActionItems(mock?.aiSummary?.actionItems || []);
        setIsLoading(false);
      }
    }

    fetchMeetingDetails();

    return () => {
      isMounted = false;
    };
  }, [meetingId]);

  // Toggle trạng thái hoàn thành của Action Item & lưu đồng bộ lên Firestore
  const toggleActionItem = (id) => {
    setActionItems((prev) => {
      const nextItems = prev.map((item) =>
        item.id === id ? { ...item, completed: !item.completed } : item
      );
      setMeetingData((prevMeeting) =>
        prevMeeting
          ? {
              ...prevMeeting,
              aiSummary: {
                ...(prevMeeting.aiSummary || {}),
                actionItems: nextItems,
              },
            }
          : prevMeeting
      );
      const targetId = meetingData?.id || meetingId;
      updateMeetingActionItemsInFirestore(targetId, nextItems);
      return nextItems;
    });
  };

  // Đọc nội dung tóm tắt bằng giọng đọc AI (Text-to-Speech)
  const speakSummary = () => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;

    window.speechSynthesis.cancel();

    const title = meetingData?.title || 'Cuộc họp nhóm';
    const summaryText =
      meetingData?.aiSummary?.executive ||
      meetingData?.aiSummary?.overview ||
      'Biên bản tóm tắt cuộc họp do AI SmartMeet tự động tạo.';

    const textToRead = `Biên bản cuộc họp: ${title}. Tóm tắt tổng quan: ${summaryText}`;

    const utterance = new SpeechSynthesisUtterance(textToRead);
    utterance.lang = 'vi-VN';
    utterance.rate = playbackSpeed;

    const voices = window.speechSynthesis.getVoices();
    const viVoice = voices.find((v) => v.lang.includes('vi') || v.lang.includes('VN'));
    if (viVoice) {
      utterance.voice = viVoice;
    }

    utterance.onend = () => {
      setIsPlaying(false);
      setAudioProgress(0);
      setCurrentSeconds(0);
    };

    utterance.onerror = () => {
      setIsPlaying(false);
    };

    synthRef.current = utterance;
    window.speechSynthesis.speak(utterance);
  };

  // Toggle phát/dừng audio (hỗ trợ phát âm thanh thật từ micro hoặc đọc bằng giọng AI)
  const togglePlayAudio = () => {
    // 1. Nếu có file âm thanh thật từ micro phòng họp
    if (audioInstanceRef.current && activeAudio?.audioUrl) {
      if (isPlaying) {
        audioInstanceRef.current.pause();
        setIsPlaying(false);
      } else {
        audioInstanceRef.current.playbackRate = playbackSpeed;
        audioInstanceRef.current
          .play()
          .then(() => setIsPlaying(true))
          .catch((err) => {
            console.warn('Lỗi phát âm thanh thật, chuyển sang giọng đọc AI:', err);
            speakSummary();
            setIsPlaying(true);
          });
      }
      return;
    }

    // 2. Nếu không có file âm thanh ghi từ trước: Dùng Giọng đọc AI đọc tóm tắt
    if (isPlaying) {
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
      setIsPlaying(false);
    } else {
      speakSummary();
      setIsPlaying(true);
    }
  };

  // Thay đổi tốc độ phát
  const cyclePlaybackSpeed = () => {
    const speeds = [1, 1.25, 1.5, 2];
    const nextIdx = (speeds.indexOf(playbackSpeed) + 1) % speeds.length;
    const newSpeed = speeds[nextIdx];
    setPlaybackSpeed(newSpeed);
    if (audioInstanceRef.current) {
      audioInstanceRef.current.playbackRate = newSpeed;
    }
  };

  // Lọc Transcript theo từ khóa tìm kiếm
  const filteredTranscript = useMemo(() => {
    const query = transcriptSearch.trim().toLowerCase();
    const list = meetingData?.transcript || [];
    if (!query) return list;
    return list.filter(
      (item) =>
        (item.text || '').toLowerCase().includes(query) ||
        (item.speaker || '').toLowerCase().includes(query)
    );
  }, [meetingData, transcriptSearch]);

  // Lọc Tin nhắn Trò chuyện trong phòng theo từ khóa tìm kiếm
  const filteredChatMessages = useMemo(() => {
    const query = chatSearch.trim().toLowerCase();
    const list = meetingData?.chatMessages || [];
    if (!query) return list;
    return list.filter(
      (msg) =>
        (msg.text || '').toLowerCase().includes(query) ||
        (msg.sender || msg.speaker || '').toLowerCase().includes(query)
    );
  }, [meetingData, chatSearch]);

  // Sao chép bản tóm tắt vào clipboard
  const handleCopySummary = () => {
    if (!meetingData?.aiSummary) return;
    const text = `Biên bản cuộc họp: ${meetingData.title}\n\nTổng quan:\n${
      meetingData.aiSummary.executive
    }\n\nQuyết định then chốt:\n${(meetingData.aiSummary.decisions || []).join('\n- ')}`;
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Xuất file PDF & Word chuẩn thể thức văn bản hành chính Việt Nam (VKU)
  const handleExportPDF = () => {
    if (!meetingData) return;
    const fullData = {
      ...meetingData,
      aiSummary: {
        ...meetingData.aiSummary,
        actionItems: actionItems || meetingData.aiSummary?.actionItems || [],
      },
    };
    exportMeetingToPDF(fullData);
  };

  const handleExportWord = () => {
    if (!meetingData) return;
    const fullData = {
      ...meetingData,
      aiSummary: {
        ...meetingData.aiSummary,
        actionItems: actionItems || meetingData.aiSummary?.actionItems || [],
      },
    };
    exportMeetingToWord(fullData);
  };

  // Tạo lại tóm tắt AI (Google Gemini / LLM dự phòng) từ Transcript hiện có
  const handleRegenerateSummary = async () => {
    if (isRegeneratingAI || !meetingData) return;
    setIsRegeneratingAI(true);
    setAiRegenerateError(null);
    try {
      const targetId = meetingData.id || meetingId;
      const transcriptList = Array.isArray(meetingData.transcript) ? meetingData.transcript : [];
      const chatMessages = Array.isArray(meetingData.chatMessages) ? meetingData.chatMessages : [];
      const hostName = meetingData.host || 'Thành viên VKU';

      const aiSummary = await generateMeetingSummaryWithGemini(transcriptList, {
        meetingTitle: meetingData.title || 'Cuộc họp trực tuyến',
        hostName,
        chatMessages,
      });

      await saveMeetingSummaryToFirestore(targetId, aiSummary, transcriptList, {
        hostName,
        aiModel: aiSummary?.aiModel,
        aiProvider: aiSummary?.aiProvider,
        processingTime: aiSummary?.processingTime,
        sttModel: meetingData.metrics?.whisperModel,
        audioFileName: meetingData.metrics?.audioFileName,
        chatMessages,
      });

      const updatedWordCount = [...transcriptList, ...chatMessages].reduce((sum, item) => {
        const words = (item?.text || '').trim().split(/\s+/).filter(Boolean);
        return sum + words.length;
      }, 0);

      setMeetingData((prev) =>
        prev
          ? {
              ...prev,
              aiSummary: {
                overview: aiSummary.executive,
                executive: aiSummary.executive,
                keyPoints: aiSummary.keyPoints || prev.aiSummary?.keyPoints || [],
                decisions: aiSummary.decisions || [],
                actionItems: aiSummary.actionItems || [],
                aiModel: aiSummary.aiModel || 'Google Gemini',
              },
              metrics: {
                ...(prev.metrics || {}),
                wordCount: updatedWordCount,
                processingTime: aiSummary.processingTime || prev.metrics?.processingTime || '--',
                llmModel: aiSummary.aiModel || 'Google Gemini',
              },
            }
          : prev
      );
      setActionItems(aiSummary.actionItems || []);
      setActiveTab('summary');
    } catch (err) {
      console.warn('[MeetingDetails] Lỗi tạo lại tóm tắt AI:', err);
      setAiRegenerateError(err?.message || 'Không thể tạo lại tóm tắt AI lúc này.');
    } finally {
      setIsRegeneratingAI(false);
    }
  };

  return {
    meeting: meetingData,
    meetingData,
    isLoading,
    activeTab,
    setActiveTab,
    actionItems,
    toggleActionItem,
    transcriptSearch,
    setTranscriptSearch,
    filteredTranscript,
    chatSearch,
    setChatSearch,
    filteredChatMessages,
    isPlaying,
    togglePlayAudio,
    audioProgress,
    setAudioProgress,
    formattedCurrentTime,
    formattedTotalDuration,
    handleSeek,
    activeAudio,
    playbackSpeed,
    cyclePlaybackSpeed,
    copied,
    isRegeneratingAI,
    aiRegenerateError,
    handleRegenerateSummary,
    handleCopySummary,
    handleExportPDF,
    handleExportWord,
  };
}
