import { useState, useEffect, useRef } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../services/firebase';
import meetingRoomData from '../models/meetingRoomMock.json';
import {
  getLocalMediaStream,
  getDisplayMediaStream,
  createCallSession,
  joinCallSession,
  checkCallExists,
} from '../services/webrtcService';
import meetingRecorder from '../services/audioRecorderService';
import {
  liveSpeechRecognizer,
  transcribeAudioWithWhisper,
  generateMeetingSummaryWithGemini,
  saveMeetingSummaryToFirestore,
} from '../services/aiService';
import { updateMeetingDurationInFirestore } from '../services/meetingsService';

export default function useMeetingRoomController({
  onMeetingFinished,
  roomConfig,
  currentUser,
}) {
  // Trạng thái thiết bị người dùng
  const [isMicOn, setIsMicOn] = useState(
    roomConfig?.initialMic !== undefined ? roomConfig.initialMic : true
  );
  const [isCamOn, setIsCamOn] = useState(
    roomConfig?.initialCam !== undefined ? roomConfig.initialCam : true
  );
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isRecording, setIsRecording] = useState(
    roomConfig?.autoRecord !== undefined ? roomConfig.autoRecord : true
  );

  const roomId = roomConfig?.roomId || meetingRoomData.roomId;
  const [roomTitle, setRoomTitle] = useState(
    roomConfig?.title?.trim() || `Phòng họp ${roomId}`
  );

  // Trạng thái kết nối WebRTC P2P & Chẩn đoán lỗi chi tiết
  const [connectionStatus, setConnectionStatus] = useState('idle'); // idle | requesting-media | connecting | connected | disconnected | failed
  const [connectionStage, setConnectionStage] = useState('Đang chuẩn bị kết nối phòng họp...');
  const [connectionError, setConnectionError] = useState(null);
  const [iceConnectionState, setIceConnectionState] = useState('new');
  const [candidateTypes, setCandidateTypes] = useState({ host: 0, srflx: 0, relay: 0 });
  const [debugLogs, setDebugLogs] = useState([]);
  const [retryNonce, setRetryNonce] = useState(0);
  const [isPeerConnected, setIsPeerConnected] = useState(false);
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [recordedAudioData, setRecordedAudioData] = useState(null);

  const appendDebugLog = (message) => {
    const time = new Date().toLocaleTimeString('vi-VN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setDebugLogs((prev) => [...prev.slice(-49), { time, message }]);
  };

  const retryConnection = () => {
    setConnectionError(null);
    setConnectionStage('Đang thử kết nối lại...');
    setIsPeerConnected(false);
    setIsMicOn(roomConfig?.initialMic !== undefined ? roomConfig.initialMic : true);
    setIsCamOn(roomConfig?.initialCam !== undefined ? roomConfig.initialCam : true);
    setRetryNonce((n) => n + 1);
  };

  // Bộ đếm thời gian họp (Timer)
  const [seconds, setSeconds] = useState(0);

  // Phụ đề thời gian thực (Live Captions do AI nhận dạng từ Micro thật)
  const [showCaptions, setShowCaptions] = useState(true);
  const [liveCaption, setLiveCaption] = useState(null);
  const [liveTranscript, setLiveTranscript] = useState([]);
  const captionTimeoutRef = useRef(null);

  // Panel cạnh bên (Participants / Chat / P2P Info)
  const [activeSidePanel, setActiveSidePanel] = useState(null); // 'participants' | 'chat' | 'p2p' | null
  const [chatMessages, setChatMessages] = useState([]);
  const [inputChat, setInputChat] = useState('');

  // Trạng thái Kết thúc họp & Xử lý AI
  const [isProcessingAI, setIsProcessingAI] = useState(false);
  const [aiStep, setAiStep] = useState(1); // 1: Export WAV -> 2: Whisper STT -> 3: Gemini LLM -> Finish

  // Tham chiếu luồng và DOM Video
  const userVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const pcRef = useRef(null);
  const cleanupRef = useRef(null);
  const screenTrackRef = useRef(null);
  const sendP2PDataRef = useRef(null);

  // Xử lý gói tin P2P nhận được từ máy đối tác qua WebRTC DataChannel
  const handleIncomingP2PData = (data) => {
    if (!data || !data.type) return;

    if (data.type === 'live-caption') {
      // Đối tác đang nói (Live Caption từ xa)
      setLiveCaption(data.caption);
      if (captionTimeoutRef.current) clearTimeout(captionTimeoutRef.current);
      if (data.caption?.isFinal) {
        captionTimeoutRef.current = setTimeout(() => {
          setLiveCaption(null);
        }, 5000);
      }
    } else if (data.type === 'final-transcript-item') {
      // Đối tác đã nói xong một câu thoại hoàn chỉnh
      if (data.item) {
        setLiveTranscript((prev) => {
          const exists = prev.some((it) => it.id === data.item.id);
          if (exists) return prev;
          return [...prev, data.item];
        });
      }
    }
  };

  // Đồng hồ đếm thời gian họp
  useEffect(() => {
    const timer = setInterval(() => {
      setSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Khởi động nhận diện giọng nói tiếng Việt thời gian thực (chỉ bật SAU KHI đã mở MediaStream để không xung đột xin quyền Mic)
  useEffect(() => {
    const mediaReady =
      connectionStatus !== 'idle' &&
      connectionStatus !== 'requesting-media' &&
      localStream &&
      localStream.getAudioTracks().length > 0;

    if (showCaptions && isMicOn && mediaReady) {
      const speakerName = currentUser?.name || currentUser?.fullName || 'Bạn';
      liveSpeechRecognizer.start({
        speaker: speakerName,
        onCaption: (caption) => {
          setLiveCaption(caption);
          if (captionTimeoutRef.current) clearTimeout(captionTimeoutRef.current);
          if (caption?.isFinal) {
            // Tự động ẩn phụ đề sau 5 giây im lặng khi câu đã nói xong
            captionTimeoutRef.current = setTimeout(() => {
              setLiveCaption(null);
            }, 5000);
          }

          // Phát phụ đề thời gian thực sang máy đối tác qua WebRTC DataChannel
          if (sendP2PDataRef.current) {
            sendP2PDataRef.current({
              type: 'live-caption',
              caption: {
                ...caption,
                speaker: speakerName,
                isRemote: true,
              },
            });
          }
        },
        onTranscriptUpdate: (list) => {
          const latestItem = list[list.length - 1];
          if (latestItem) {
            // Cập nhật vào danh sách transcript của máy mình
            setLiveTranscript((prev) => {
              const exists = prev.some((it) => it.id === latestItem.id);
              if (exists) return prev;
              return [...prev, latestItem];
            });

            // Đồng bộ câu thoại hoàn chỉnh sang đối tác
            if (sendP2PDataRef.current) {
              sendP2PDataRef.current({
                type: 'final-transcript-item',
                item: latestItem,
              });
            }
          }
        },
      });
    } else {
      liveSpeechRecognizer.stop();
      setLiveCaption(null);
    }

    return () => {
      liveSpeechRecognizer.stop();
      if (captionTimeoutRef.current) clearTimeout(captionTimeoutRef.current);
    };
  }, [showCaptions, isMicOn, currentUser, connectionStatus, localStream]);

  // Khởi tạo luồng WebRTC P2P thật khi vào phòng
  useEffect(() => {
    let isMounted = true;
    let startTimer = null;

    async function setupWebRTC() {
      try {
        setConnectionError(null);
        setIceConnectionState('new');
        setCandidateTypes({ host: 0, srflx: 0, relay: 0 });
        setConnectionStatus('requesting-media');
        setConnectionStage('Đang xin quyền truy cập Camera & Micro...');
        appendDebugLog(
          `Bắt đầu phiên phòng=${roomId}, role=${
            roomConfig?.isHost === false ? 'Guest' : roomConfig?.isHost === true ? 'Host' : 'Auto'
          }, origin=${window.location.origin}, secureContext=${window.isSecureContext}`
        );

        // 1. Lấy luồng Media thật từ Camera và Micro (có timeout & fallback Audio-only / Receive-only)
        const wantCam = roomConfig?.initialCam !== undefined ? roomConfig.initialCam : true;
        const wantMic = roomConfig?.initialMic !== undefined ? roomConfig.initialMic : true;
        const stream = await getLocalMediaStream({
          video: wantCam,
          audio: wantMic,
          allowReceiveOnly: true,
          onLog: appendDebugLog,
          onStageChange: (stageText) => {
            if (isMounted) setConnectionStage(stageText);
          },
        });

        if (!isMounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        const hasVideoTrack = stream.getVideoTracks().length > 0;
        const hasAudioTrack = stream.getAudioTracks().length > 0;
        if (!hasVideoTrack) setIsCamOn(false);
        if (!hasAudioTrack) setIsMicOn(false);

        localStreamRef.current = stream;
        setLocalStream(stream);

        // Gắn vào thẻ video của chính mình
        if (userVideoRef.current && hasVideoTrack) {
          userVideoRef.current.srcObject = stream;
        }

        // Tự động kích hoạt bộ thu âm trộn tiếng (Audio Mixer) nếu bật thu âm
        if (isRecording) {
          try {
            meetingRecorder.start({
              localStream: stream,
              remoteStream: null,
            });
          } catch (e) {
            appendDebugLog(`Cảnh báo AudioRecorder: ${e?.message || e}`);
            console.warn('[AudioRecorder] Không thể tự động bắt đầu thu âm:', e);
          }
        }

        setConnectionStatus('connecting');
        setConnectionStage('Đang kết nối tín hiệu Firestore...');

        // 2. Định nghĩa các callback khi nhận remote stream, thay đổi trạng thái hoặc nhận dữ liệu DataChannel
        const callbacks = {
          onRemoteStream: (rStream) => {
            if (!isMounted) return;
            console.log('[WebRTC P2P] Nhận được remote stream từ đối phương:', rStream);
            appendDebugLog(`Nhận được luồng video/audio từ đối tác (${rStream.getTracks().length} tracks)`);
            remoteStreamRef.current = rStream;
            setRemoteStream(rStream);
            setIsPeerConnected(true);
            setConnectionError(null);

            if (remoteVideoRef.current) {
              remoteVideoRef.current.srcObject = rStream;
            }

            // Trộn âm thanh của đối tác vào bộ ghi âm cuộc họp
            meetingRecorder.addRemoteStream(rStream);
          },
          onConnectionStateChange: (state) => {
            if (!isMounted) return;
            setConnectionStatus(state);
            if (state === 'connected') {
              setIsPeerConnected(true);
              setConnectionError(null);
              setConnectionStage('Đã kết nối P2P trực tiếp thành công');
            } else if (state === 'failed') {
              setIsPeerConnected(false);
              setConnectionStage('Kết nối P2P thất bại (ICE/NAT)');
              setConnectionError(
                'Không thể thiết lập đường truyền P2P trực tiếp giữa 2 máy (có thể do 2 mạng khác nhau chặn NAT/Firewall và chưa có máy chủ TURN).'
              );
            } else if (state === 'disconnected') {
              setIsPeerConnected(false);
              setConnectionStage('Kết nối P2P tạm gián đoạn...');
            }
          },
          onIceStateChange: (iceState) => {
            if (!isMounted) return;
            setIceConnectionState(iceState);
            if (iceState === 'checking') {
              setConnectionStage('Đang dò đường truyền P2P (ICE checking)...');
            } else if (iceState === 'connected' || iceState === 'completed') {
              setIsPeerConnected(true);
              setConnectionError(null);
              setConnectionStage('Đã kết nối P2P thành công');
            } else if (iceState === 'failed') {
              setConnectionStatus('failed');
              setIsPeerConnected(false);
              setConnectionStage('Kết nối ICE thất bại');
              setConnectionError(
                'Kết nối ICE P2P thất bại giữa 2 mạng khác nhau. Hãy bấm "Sao chép Log chẩn đoán" để kiểm tra candidate (host/srflx/relay).'
              );
            }
          },
          onIceCandidateType: (type) => {
            if (!isMounted) return;
            setCandidateTypes((prev) => ({
              ...prev,
              [type]: (prev[type] || 0) + 1,
            }));
          },
          onStageChange: (stageText) => {
            if (!isMounted) return;
            setConnectionStage(stageText);
          },
          onLog: (msg) => {
            if (!isMounted) return;
            appendDebugLog(msg);
          },
          shouldAbort: () => !isMounted,
          onDataMessage: (data) => {
            if (!isMounted || !data) return;
            handleIncomingP2PData(data);
          },
        };

        // 3. Phân biệt vai trò Host (Chủ phòng) hay Callee (Người tham gia)
        let isHost = roomConfig?.isHost;

        // Nếu chưa được set rõ ràng, tự động nhận diện dựa trên việc phòng đã có Offer hay chưa
        if (isHost === undefined) {
          const check = await checkCallExists(roomId);
          if (!isMounted) return;
          if (check.exists && check.data?.offer && !check.data?.answer) {
            isHost = false; // Đã có offer chờ -> Vào vai Callee trả lời
          } else {
            isHost = true; // Chưa có phòng hoặc là phòng mới -> Vào vai Host
          }
          appendDebugLog(`Tự nhận diện vai trò: ${isHost ? 'Host' : 'Guest'}`);
        }

        let session;
        if (isHost) {
          console.log(`[WebRTC] Đang khởi tạo vai trò HOST cho phòng ${roomId}`);
          session = await createCallSession(roomId, stream, callbacks);
        } else {
          console.log(`[WebRTC] Đang khởi tạo vai trò CALLEE (GUEST) cho phòng ${roomId}`);
          session = await joinCallSession(roomId, stream, callbacks);
        }

        if (!isMounted) {
          session?.cleanup?.();
          return;
        }

        pcRef.current = session.pc;
        cleanupRef.current = session.cleanup;
        sendP2PDataRef.current = session.sendMessage;
      } catch (err) {
        if (err?.message === 'ABORTED' || !isMounted) {
          return;
        }
        console.warn('[WebRTC] Lỗi kết nối phòng họp:', err);
        const errText = err?.message || String(err);
        appendDebugLog(`LỖI NGHIÊM TRỌNG: ${errText}`);
        if (isMounted) {
          setConnectionStatus('failed');
          setConnectionStage('Không thể kết nối vào phòng họp');
          setConnectionError(errText);
        }
      }
    }

    // Trì hoãn nhẹ 80ms để tránh React StrictMode gọi mở camera 2 lần liên tiếp gây treo driver
    startTimer = setTimeout(() => {
      if (isMounted) {
        setupWebRTC();
      }
    }, 80);

    return () => {
      isMounted = false;
      if (startTimer) clearTimeout(startTimer);
      sendP2PDataRef.current = null;
      meetingRecorder.cleanup();
      if (cleanupRef.current) {
        cleanupRef.current();
      }
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => track.stop());
      }
      if (screenTrackRef.current) {
        screenTrackRef.current.stop();
      }
    };
  }, [roomId, retryNonce]);

  // Format giây thành mm:ss
  const formattedTime = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(
    seconds % 60
  ).padStart(2, '0')}`;

  // Toggle Micro
  const toggleMic = () => {
    setIsMicOn((prev) => {
      const next = !prev;
      if (localStreamRef.current) {
        localStreamRef.current.getAudioTracks().forEach((track) => {
          track.enabled = next;
        });
      }
      return next;
    });
  };

  // Toggle Camera
  const toggleCam = () => {
    setIsCamOn((prev) => {
      const next = !prev;
      if (localStreamRef.current) {
        localStreamRef.current.getVideoTracks().forEach((track) => {
          track.enabled = next;
        });
      }
      return next;
    });
  };

  // Toggle Chia sẻ màn hình
  const toggleScreenShare = async () => {
    if (isScreenSharing) {
      // Dừng chia sẻ màn hình
      if (screenTrackRef.current) {
        screenTrackRef.current.stop();
        screenTrackRef.current = null;
      }

      // Khôi phục lại video track ban đầu của camera
      const originalCamTrack = localStreamRef.current?.getVideoTracks()[0];
      if (originalCamTrack && pcRef.current) {
        const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          sender.replaceTrack(originalCamTrack);
        }
      }

      if (userVideoRef.current && localStreamRef.current) {
        userVideoRef.current.srcObject = localStreamRef.current;
      }
      setIsScreenSharing(false);
    } else {
      try {
        const screenStream = await getDisplayMediaStream();
        const screenTrack = screenStream.getVideoTracks()[0];
        screenTrackRef.current = screenTrack;

        // Thay thế video track gửi đi sang màn hình
        if (pcRef.current) {
          const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
          if (sender) {
            sender.replaceTrack(screenTrack);
          }
        }

        // Xem trước màn hình trên thẻ video của chính mình
        if (userVideoRef.current) {
          userVideoRef.current.srcObject = screenStream;
        }

        // Lắng nghe khi người dùng bấm nút "Dừng chia sẻ" mặc định của trình duyệt
        screenTrack.onended = () => {
          const originalCamTrack = localStreamRef.current?.getVideoTracks()[0];
          if (originalCamTrack && pcRef.current) {
            const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
            if (sender) {
              sender.replaceTrack(originalCamTrack);
            }
          }
          if (userVideoRef.current && localStreamRef.current) {
            userVideoRef.current.srcObject = localStreamRef.current;
          }
          setIsScreenSharing(false);
          screenTrackRef.current = null;
        };

        setIsScreenSharing(true);
      } catch (err) {
        console.warn('Người dùng huỷ chia sẻ màn hình:', err);
      }
    }
  };

  // Toggle Thu âm đa kênh
  const toggleRecording = () => {
    setIsRecording((prev) => {
      const nextState = !prev;
      if (nextState) {
        if (meetingRecorder.isPaused) {
          meetingRecorder.resume();
        } else if (!meetingRecorder.isRecording && localStreamRef.current) {
          try {
            meetingRecorder.start({
              localStream: localStreamRef.current,
              remoteStream: remoteStreamRef.current,
            });
          } catch (e) {
            console.warn('[AudioRecorder] Không thể bật thu âm:', e);
          }
        }
      } else {
        if (meetingRecorder.isRecording) {
          meetingRecorder.pause();
        }
      }
      return nextState;
    });
  };

  const toggleCaptions = () => setShowCaptions((prev) => !prev);

  // Toggle Side Panel
  const toggleSidePanel = (panelName) => {
    setActiveSidePanel((prev) => (prev === panelName ? null : panelName));
  };

  // Gửi tin nhắn chat
  const handleSendMessage = (e) => {
    e?.preventDefault();
    if (!inputChat.trim()) return;

    const senderName = currentUser?.name || currentUser?.fullName || 'Bạn';

    const newMsg = {
      id: `c-${Date.now()}`,
      sender: senderName,
      time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      text: inputChat.trim(),
    };

    setChatMessages((prev) => [...prev, newMsg]);

    // Lưu vào bản ghi hội thoại của AI
    liveSpeechRecognizer.addManualTranscript(senderName, inputChat.trim());
    setInputChat('');
  };

  // Quy trình Kết thúc cuộc họp & Xử lý AI
  const handleEndMeeting = async () => {
    // 1. Dừng thu âm trước khi tắt Microphone để đảm bảo file ghi âm đầy đủ
    let audioResult = null;
    try {
      audioResult = await meetingRecorder.stop();
      setRecordedAudioData(audioResult);
    } catch (recErr) {
      console.warn('[AudioRecorder] Lỗi dừng thu âm:', recErr);
    }

    // 2. Dừng nhận diện giọng nói & thu thập toàn bộ Transcript
    const finalTranscripts = liveSpeechRecognizer.stop();

    // Tính toán thời lượng thực tế của cuộc họp
    const actualSeconds = Math.max(
      seconds,
      Math.round(audioResult?.durationSeconds || 0)
    );
    const finalFormattedTime = `${String(Math.floor(actualSeconds / 60)).padStart(
      2,
      '0'
    )}:${String(actualSeconds % 60).padStart(2, '0')}`;

    // Lưu ngay thời lượng thực tế lên Firestore
    updateMeetingDurationInFirestore(roomId, finalFormattedTime, actualSeconds).catch(() => {});

    // 3. Sau khi ghi âm xong mới giải phóng Camera và Micro
    if (cleanupRef.current) {
      try {
        cleanupRef.current();
      } catch (e) {}
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
    }
    if (screenTrackRef.current) {
      screenTrackRef.current.stop();
    }

    setIsProcessingAI(true);
    setAiStep(1); // Bước 1: Thu âm MediaRecorder -> Xuất WAV/WebM

    setTimeout(async () => {
      setAiStep(2); // Bước 2: OpenAI Whisper STT xử lý lời thoại tiếng Việt

      const speakerName = currentUser?.name || currentUser?.fullName || 'Bạn';
      // Ưu tiên toàn bộ danh sách hội thoại đa bên đã được đồng bộ thời gian thực
      const fallbackList = liveTranscript.length > 0 ? liveTranscript : finalTranscripts;
      let transcriptsToProcess = fallbackList;

      try {
        console.log('[MeetingRoom] Đang đưa file ghi âm vào pipeline OpenAI Whisper STT...');
        const whisperResult = await transcribeAudioWithWhisper(audioResult?.blob, {
          speakerName,
          fallbackTranscripts: fallbackList,
        });

        if (Array.isArray(whisperResult) && whisperResult.length > 0) {
          transcriptsToProcess = whisperResult;
        }
      } catch (whisperErr) {
        console.warn('[MeetingRoom] Lỗi gọi Whisper STT, sử dụng fallback Live STT:', whisperErr);
      }

      setAiStep(3); // Bước 3: Google Gemini 1.5 Tóm tắt & Action Items

      try {
        // Gọi AI Gemini tóm tắt biên bản
        const aiSummary = await generateMeetingSummaryWithGemini(transcriptsToProcess, {
          meetingTitle: roomTitle,
          hostName: speakerName,
        });

        // Lưu biên bản thông minh vào Cloud Firestore kèm thời lượng thực tế
        await saveMeetingSummaryToFirestore(roomId, aiSummary, transcriptsToProcess, {
          duration: finalFormattedTime,
          durationSeconds: actualSeconds,
        });

        setTimeout(() => {
          setIsProcessingAI(false);
          if (onMeetingFinished) {
            onMeetingFinished(roomId, audioResult);
          }
        }, 800);
      } catch (aiErr) {
        console.warn('[AI] Lỗi xử lý biên bản AI:', aiErr);
        // Lưu thời lượng ngay cả khi AI gặp sự cố
        try {
          await updateMeetingDurationInFirestore(roomId, finalFormattedTime, actualSeconds);
        } catch (durErr) {}

        setIsProcessingAI(false);
        if (onMeetingFinished) {
          onMeetingFinished(roomId, audioResult);
        }
      }
    }, 1200);
  };

  // Lắng nghe trạng thái phòng từ Cloud Firestore: Nếu Admin buộc đóng phòng -> tự động kết thúc an toàn
  const isForceClosedHandledRef = useRef(false);
  useEffect(() => {
    if (!roomId) return;
    isForceClosedHandledRef.current = false;
    const meetingDocRef = doc(db, 'meetings', roomId);

    const unsubscribe = onSnapshot(
      meetingDocRef,
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          if (data.title && data.title.trim()) {
            setRoomTitle(data.title.trim());
          }
          if (data.isForceClosed && !isForceClosedHandledRef.current) {
            isForceClosedHandledRef.current = true;
            console.warn(`[MeetingRoom] Phòng ${roomId} đã bị Admin buộc kết thúc.`);
            alert('Thông báo: Cuộc họp này đã được Quản trị viên (Admin) buộc kết thúc!');
            handleEndMeeting();
          }
        }
      },
      (err) => {
        console.warn('[MeetingRoom] Lỗi lắng nghe trạng thái phòng Firestore:', err);
      }
    );

    return () => unsubscribe();
  }, [roomId]);

  // Tạo bản báo cáo chẩn đoán chi tiết để sao chép gửi khi debug 2 máy ở xa
  const buildDebugReport = () => {
    const pc = pcRef.current;
    const localTracks = localStreamRef.current
      ? localStreamRef.current.getTracks().map((t) => `${t.kind}:${t.readyState}:${t.enabled}`)
      : [];
    const lines = [
      '=== AI SMARTMEET P2P DIAGNOSTIC REPORT ===',
      `Time: ${new Date().toISOString()}`,
      `Room ID: ${roomId}`,
      `Role: ${roomConfig?.isHost === false ? 'Guest/Callee' : roomConfig?.isHost === true ? 'Host' : 'Auto'}`,
      `User: ${currentUser?.name || currentUser?.fullName || 'Unknown'} (${currentUser?.email || 'no-email'})`,
      `Origin: ${typeof window !== 'undefined' ? window.location.href : 'N/A'}`,
      `SecureContext: ${typeof window !== 'undefined' ? window.isSecureContext : 'N/A'}`,
      `Browser: ${typeof navigator !== 'undefined' ? navigator.userAgent : 'N/A'}`,
      `ConnectionStatus: ${connectionStatus}`,
      `IceConnectionState: ${pc?.iceConnectionState || iceConnectionState}`,
      `IceGatheringState: ${pc?.iceGatheringState || 'N/A'}`,
      `SignalingState: ${pc?.signalingState || 'N/A'}`,
      `CandidateTypes: host=${candidateTypes.host}, srflx=${candidateTypes.srflx}, relay=${candidateTypes.relay}`,
      `LocalTracks: ${localTracks.length > 0 ? localTracks.join(', ') : 'None'}`,
      `Stage: ${connectionStage}`,
      `Error: ${connectionError || 'None'}`,
      '--- Timeline Logs ---',
      ...debugLogs.map((l) => `[${l.time}] ${l.message}`),
    ];
    if (candidateTypes.relay === 0 && (connectionStatus === 'failed' || iceConnectionState === 'failed' || iceConnectionState === 'checking')) {
      lines.push('--- Hint ---');
      lines.push('relay=0: Hiện chưa có TURN server. Nếu 2 máy ở 2 mạng khác nhau (4G/Wifi trường/Symmetric NAT), có thể cần bổ sung TURN server.');
    }
    return lines.join('\n');
  };

  // Thông tin mạng P2P hiển thị
  const p2pNetworkInfo = {
    ...meetingRoomData.network,
    iceState:
      connectionStatus === 'connected'
        ? `Connected (${iceConnectionState})`
        : connectionStatus === 'failed'
        ? `Failed (${iceConnectionState})`
        : connectionStatus === 'connecting'
        ? `Connecting (${iceConnectionState})`
        : connectionStatus === 'requesting-media'
        ? 'Requesting Media Device...'
        : 'Standby / Waiting Peer',
    latency: connectionStatus === 'connected' ? '14ms' : '--',
  };

  // Danh sách thành viên thực tế đang tham gia trong phòng
  const localName = currentUser?.name || currentUser?.fullName || 'Bạn';
  const localInitials =
    localName
      .trim()
      .split(' ')
      .map((n) => n[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'SV';

  const realParticipants = [
    {
      id: currentUser?.id || 'peer-self',
      name: `${localName} (Bạn)`,
      role: roomConfig?.isHost !== false ? 'Host · Chủ phòng' : 'Thành viên tham gia',
      avatar: currentUser?.avatar || localInitials,
      isSelf: true,
      isMicOn,
      isCamOn,
    },
  ];

  if (isPeerConnected) {
    realParticipants.push({
      id: 'peer-remote',
      name: 'Thành viên P2P (Đối tác)',
      role: 'Kết nối WebRTC trực tiếp',
      avatar: 'P2',
      isSelf: false,
      isMicOn: true,
      isCamOn: true,
    });
  }

  return {
    roomTitle,
    roomId,
    networkInfo: p2pNetworkInfo,
    participants: realParticipants,
    isMicOn,
    isCamOn,
    isScreenSharing,
    isRecording,
    formattedTime,
    showCaptions,
    liveCaption,
    liveTranscript,
    activeSidePanel,
    chatMessages,
    inputChat,
    setInputChat,
    isProcessingAI,
    aiStep,
    userVideoRef,
    remoteVideoRef,
    localStream,
    remoteStream,
    connectionStatus,
    connectionStage,
    connectionError,
    iceConnectionState,
    candidateTypes,
    debugLogs,
    isPeerConnected,
    recordedAudioData,
    toggleMic,
    toggleCam,
    toggleScreenShare,
    toggleRecording,
    toggleCaptions,
    toggleSidePanel,
    handleSendMessage,
    handleEndMeeting,
    retryConnection,
    buildDebugReport,
  };
}
