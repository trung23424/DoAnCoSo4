import { useState, useEffect, useRef } from 'react';
import { doc, collection, getDocs, onSnapshot } from 'firebase/firestore';
import { db } from '../services/firebase';
import meetingRoomData from '../models/meetingRoomMock.json';
import {
  getLocalMediaStream,
  getDisplayMediaStream,
  createCallSession,
  joinCallSession,
  checkCallExists,
  requestJoinMeeting,
  subscribeJoinRequests,
  respondJoinRequest,
  publishTranscriptItem,
  subscribeTranscriptItems,
  publishChatMessage,
  subscribeChatMessages,
  saveCallPeerProfile,
  subscribeCallPeerProfiles,
} from '../services/webrtcService';
import meetingRecorder from '../services/audioRecorderService';
import {
  liveSpeechRecognizer,
  dedupeTranscriptItems,
  transcribeAudioWithWhisper,
  generateMeetingSummaryWithGemini,
  saveMeetingSummaryToFirestore,
} from '../services/aiService';
import {
  updateMeetingDurationInFirestore,
  getMeetingConfig,
  addParticipantToMeeting,
} from '../services/meetingsService';

/**
 * Âm báo nhẹ (Web Audio API) khi có thành viên xin vào phòng chờ
 */
function playJoinRequestChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    [880, 1174.66].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.26);
    });
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 600);
  } catch (e) {}
}

export default function useMeetingRoomController({
  onMeetingFinished,
  roomConfig,
  currentUser,
}) {
  // Trạng thái thiết bị người dùng
  const [isMicOn, setIsMicOn] = useState(
    roomConfig?.initialMic !== undefined ? roomConfig.initialMic : true
  );
  const [micMutedByUser, setMicMutedByUser] = useState(
    roomConfig?.initialMic === false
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
  const [remotePeer, setRemotePeer] = useState(null);
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [recordedAudioData, setRecordedAudioData] = useState(null);
  const [networkLatencyMs, setNetworkLatencyMs] = useState(null);

  // Phòng chờ duyệt tham gia (Waiting Room - kiểu Google Meet)
  const isHostUser = roomConfig?.isHost !== false;
  const [joinApprovalStatus, setJoinApprovalStatus] = useState(() =>
    roomConfig?.isHost === false ? 'checking' : 'not-required'
  ); // 'not-required' | 'checking' | 'pending' | 'approved' | 'rejected'
  const [joinRequestNonce, setJoinRequestNonce] = useState(0);
  const [pendingJoinRequests, setPendingJoinRequests] = useState([]);
  const cancelJoinRequestRef = useRef(null);
  const prevRequestCountRef = useRef(0);
  const isApprovedToEnter =
    joinApprovalStatus === 'not-required' || joinApprovalStatus === 'approved';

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
  const chatMessagesRef = useRef([]);

  useEffect(() => {
    chatMessagesRef.current = chatMessages;
  }, [chatMessages]);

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
        setLiveTranscript((prev) => dedupeTranscriptItems([...prev, data.item]));
      }
    } else if (data.type === 'chat-message') {
      // Tin nhắn Trò chuyện trong phòng gửi qua P2P DataChannel (tách biệt với transcript ghi âm)
      if (data.message?.id && data.message?.text) {
        setChatMessages((prev) => {
          if (prev.some((m) => m.id === data.message.id)) return prev;
          const next = [...prev, data.message];
          next.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
          return next;
        });
      }
    } else if (data.type === 'peer-profile') {
      if (data.profile?.name) {
        setRemotePeer(data.profile);
      }
    }
  };

  // LUỒNG PHÒNG CHỜ PHÍA KHÁCH (GUEST): Kiểm tra requireApproval & gửi yêu cầu xin vào phòng
  useEffect(() => {
    if (!roomId || isHostUser) {
      setJoinApprovalStatus('not-required');
      return;
    }

    let isActive = true;
    let latestStatus = 'checking';
    let requestHandle = null;

    async function initWaitingRoom() {
      setJoinApprovalStatus('checking');
      setConnectionStage('Đang kiểm tra thông tin phòng họp...');
      appendDebugLog(`[WaitingRoom] Kiểm tra yêu cầu duyệt cho phòng ${roomId}`);

      const meetingInfo = await getMeetingConfig(roomId);
      if (!isActive) return;

      if (meetingInfo.exists && meetingInfo.data?.title) {
        setRoomTitle(meetingInfo.data.title);
      }
      if (meetingInfo.exists && (meetingInfo.data?.hostName || meetingInfo.data?.host)) {
        const hostName = meetingInfo.data.hostName || meetingInfo.data.host;
        const hostInitials =
          hostName
            .trim()
            .split(' ')
            .map((w) => w[0])
            .join('')
            .slice(0, 2)
            .toUpperCase() || 'HP';
        setRemotePeer((prev) =>
          prev?.name
            ? prev
            : {
                id: meetingInfo.data.hostId || 'host-peer',
                name: hostName,
                email: meetingInfo.data.hostEmail || '',
                avatar: hostInitials,
                role: 'Host · Chủ phòng',
              }
        );
      }

      if (meetingInfo.exists && meetingInfo.data?.isForceClosed) {
        latestStatus = 'rejected';
        setJoinApprovalStatus('rejected');
        setConnectionStage('Cuộc họp đã bị đóng');
        return;
      }

      const needsApproval = meetingInfo.exists
        ? meetingInfo.data?.requireApproval !== false
        : true;

      if (!needsApproval) {
        latestStatus = 'approved';
        appendDebugLog('[WaitingRoom] Phòng tắt duyệt tự động -> vào phòng ngay');
        setJoinApprovalStatus('approved');
        return;
      }

      latestStatus = 'pending';
      setJoinApprovalStatus('pending');
      setConnectionStage('Đang chờ Chủ phòng xác nhận cho phép tham gia...');
      appendDebugLog('[WaitingRoom] Đã gửi yêu cầu xin vào phòng, chờ Chủ phòng duyệt...');

      try {
        requestHandle = await requestJoinMeeting(roomId, currentUser, {
          onStatusChange: (status) => {
            if (!isActive) return;
            latestStatus = status;
            if (status === 'approved') {
              appendDebugLog('[WaitingRoom] Chủ phòng đã CHẤP NHẬN -> bắt đầu kết nối P2P');
              setJoinApprovalStatus('approved');
            } else if (status === 'rejected') {
              appendDebugLog('[WaitingRoom] Chủ phòng đã TỪ CHỐI yêu cầu tham gia');
              setJoinApprovalStatus('rejected');
              setConnectionStage('Chủ phòng đã từ chối yêu cầu tham gia');
            } else {
              setJoinApprovalStatus('pending');
            }
          },
          onError: (err) => {
            appendDebugLog(`[WaitingRoom] Lỗi lắng nghe duyệt: ${err?.message || err}`);
          },
        });
        if (!isActive && requestHandle) {
          requestHandle.cancelRequest();
          return;
        }
        cancelJoinRequestRef.current = requestHandle.cancelRequest;
      } catch (err) {
        appendDebugLog(`[WaitingRoom] Lỗi gửi yêu cầu: ${err?.message || err}`);
        // Nếu lỗi gửi phòng chờ không phải permission, báo cho user biết
        if (isActive) {
          setConnectionError(
            `Không thể gửi yêu cầu tham gia phòng "${roomId}": ${err?.message || err}`
          );
        }
      }
    }

    initWaitingRoom();

    return () => {
      isActive = false;
      cancelJoinRequestRef.current = null;
      if (requestHandle) {
        if (latestStatus === 'pending' || latestStatus === 'checking') {
          requestHandle.cancelRequest();
        } else {
          requestHandle.unsubscribe();
        }
      }
    };
  }, [roomId, isHostUser, joinRequestNonce]);

  // LUỒNG PHÒNG CHỜ PHÍA CHỦ PHÒNG (HOST): Lắng nghe danh sách người đang xin vào phòng
  useEffect(() => {
    if (!roomId || !isHostUser) {
      setPendingJoinRequests([]);
      prevRequestCountRef.current = 0;
      return;
    }

    const unsubscribe = subscribeJoinRequests(
      roomId,
      (list) => {
        if (list.length > prevRequestCountRef.current) {
          playJoinRequestChime();
        }
        prevRequestCountRef.current = list.length;
        setPendingJoinRequests(list);
      },
      (err) => {
        appendDebugLog(`[WaitingRoom Host] Lỗi đọc danh sách chờ: ${err?.message || err}`);
      }
    );

    return () => unsubscribe && unsubscribe();
  }, [roomId, isHostUser]);

  const admitJoinRequest = async (requesterId) => {
    try {
      await respondJoinRequest(roomId, requesterId, 'approved');
      const req = pendingJoinRequests.find((r) => r.id === requesterId || r.uid === requesterId);
      if (req) {
        const guestName = req.name || 'Khách mời';
        const guestInitials =
          req.avatar ||
          guestName
            .trim()
            .split(' ')
            .map((w) => w[0])
            .join('')
            .slice(0, 2)
            .toUpperCase() ||
          'KM';
        setRemotePeer({
          id: req.uid || req.id,
          name: guestName,
          email: req.email || '',
          avatar: guestInitials,
          role: 'Thành viên tham gia',
        });
        addParticipantToMeeting(roomId, {
          id: req.uid || req.id,
          email: req.email,
          name: guestName,
        }).catch(() => {});
      }
      appendDebugLog(`[WaitingRoom] Đã duyệt cho ${requesterId} vào phòng`);
    } catch (err) {
      console.warn('[WaitingRoom] Lỗi khi duyệt thành viên:', err);
    }
  };

  const rejectJoinRequest = async (requesterId) => {
    try {
      await respondJoinRequest(roomId, requesterId, 'rejected');
      appendDebugLog(`[WaitingRoom] Đã từ chối ${requesterId}`);
    } catch (err) {
      console.warn('[WaitingRoom] Lỗi khi từ chối thành viên:', err);
    }
  };

  const cancelJoinRequest = async () => {
    if (cancelJoinRequestRef.current) {
      await cancelJoinRequestRef.current();
      cancelJoinRequestRef.current = null;
    }
  };

  const retryJoinRequest = () => {
    setConnectionError(null);
    setJoinRequestNonce((n) => n + 1);
  };

  // Đồng bộ Transcript 2 chiều qua Firestore (dự phòng song song cùng DataChannel)
  useEffect(() => {
    if (!roomId || !isApprovedToEnter) return;
    const unsubscribe = subscribeTranscriptItems(roomId, (remoteItems) => {
      if (!Array.isArray(remoteItems) || remoteItems.length === 0) return;
      setLiveTranscript((prev) => dedupeTranscriptItems([...prev, ...remoteItems]));
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [roomId, isApprovedToEnter]);

  // Đồng bộ tên & hồ sơ tài khoản đối tác P2P qua Firestore (hoạt động cả trên 2 mạng Wi-Fi khác nhau)
  useEffect(() => {
    if (!roomId || !isApprovedToEnter) return;
    const selfName = currentUser?.name || currentUser?.fullName || 'Thành viên';
    const selfInitials =
      selfName
        .trim()
        .split(' ')
        .map((n) => n[0])
        .join('')
        .slice(0, 2)
        .toUpperCase() || 'SV';
    const selfProfile = {
      id: currentUser?.id || currentUser?.uid || '',
      name: selfName,
      email: currentUser?.email || '',
      avatar: currentUser?.avatar || selfInitials,
      role: isHostUser ? 'Host · Chủ phòng' : 'Thành viên tham gia',
    };
    saveCallPeerProfile(roomId, isHostUser, selfProfile);

    const unsubscribe = subscribeCallPeerProfiles(roomId, ({ hostProfile, guestProfile }) => {
      const peer = isHostUser ? guestProfile : hostProfile;
      if (peer?.name) {
        setRemotePeer(peer);
      }
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [roomId, isApprovedToEnter, isHostUser, currentUser?.id, currentUser?.uid, currentUser?.name, currentUser?.fullName, currentUser?.email, currentUser?.avatar]);

  // Đồng bộ Tin nhắn Trò chuyện 2 chiều qua Firestore (độc lập hoàn toàn với Transcript ghi âm)
  useEffect(() => {
    if (!roomId || !isApprovedToEnter) return;
    const unsubscribe = subscribeChatMessages(roomId, (remoteMessages) => {
      if (!Array.isArray(remoteMessages) || remoteMessages.length === 0) return;
      setChatMessages((prev) => {
        const mergedMap = new Map();
        prev.forEach((m) => {
          if (m?.id) mergedMap.set(m.id, m);
        });
        remoteMessages.forEach((m) => {
          if (m?.id && !mergedMap.has(m.id)) {
            mergedMap.set(m.id, m);
          }
        });
        const merged = Array.from(mergedMap.values());
        merged.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
        return merged;
      });
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [roomId, isApprovedToEnter]);

  // Reset bộ nhớ tạm của LiveSTT & Chat khi rời phòng để tránh lẫn dữ liệu sang cuộc họp sau
  useEffect(() => {
    return () => {
      liveSpeechRecognizer.reset();
      setChatMessages([]);
    };
  }, [roomId]);

  // Đồng hồ đếm thời gian họp (chỉ chạy khi đã được vào phòng)
  useEffect(() => {
    if (!isApprovedToEnter) return;
    const timer = setInterval(() => {
      setSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isApprovedToEnter]);

  // Ghi nhận người dùng (kể cả Guest vào bằng mã/link mời) vào danh sách tham gia trên Firestore
  useEffect(() => {
    if (!roomId || !isApprovedToEnter || !currentUser) return;
    addParticipantToMeeting(roomId, currentUser).catch(() => {});
  }, [roomId, isApprovedToEnter, currentUser?.id, currentUser?.uid, currentUser?.email]);

  const speakerName = currentUser?.name || currentUser?.fullName || 'Bạn';
  const speakerId = currentUser?.id || currentUser?.uid || currentUser?.email || '';
  const speakerEmail = (currentUser?.email || '').trim().toLowerCase();
  const mediaReady = Boolean(
    isApprovedToEnter &&
      connectionStatus !== 'idle' &&
      connectionStatus !== 'requesting-media'
  );

  // Cập nhật tên & định danh người nói mà không cần khởi động lại phiên nhận diện
  useEffect(() => {
    liveSpeechRecognizer.setSpeaker(speakerName, speakerId, speakerEmail);
  }, [speakerName, speakerId, speakerEmail]);

  // Khởi động nhận diện giọng nói tiếng Việt thời gian thực
  // Cho phép cả 2 acc Gmail chung 1 máy/1 mic vẫn ghi nhận voice text riêng theo từng acc (kể cả khi WebRTC fallback receive-only)
  useEffect(() => {
    if (showCaptions && !micMutedByUser && mediaReady) {
      liveSpeechRecognizer.start({
        speaker: speakerName,
        speakerId,
        speakerEmail,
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
                speaker: liveSpeechRecognizer.currentSpeaker || speakerName,
                isRemote: true,
              },
            });
          }
        },
        onTranscriptUpdate: (list) => {
          const latestItem = list[list.length - 1];
          if (latestItem) {
            // Cập nhật vào danh sách transcript của máy mình (tự lọc trùng ID và nội dung theo từng speakerId)
            setLiveTranscript((prev) => dedupeTranscriptItems([...prev, latestItem]));

            // Đồng bộ câu thoại hoàn chỉnh sang đối tác qua DataChannel + Firestore
            if (sendP2PDataRef.current) {
              sendP2PDataRef.current({
                type: 'final-transcript-item',
                item: latestItem,
              });
            }
            publishTranscriptItem(roomId, latestItem);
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
  }, [showCaptions, micMutedByUser, mediaReady, roomId]);

  // Khởi tạo luồng WebRTC P2P thật khi vào phòng (chỉ chạy khi đã được phép vào phòng)
  useEffect(() => {
    if (!isApprovedToEnter) return;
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
          onDataChannelOpen: (channel) => {
            if (!isMounted || !channel) return;
            const selfName = currentUser?.name || currentUser?.fullName || 'Thành viên';
            const selfInitials =
              selfName
                .trim()
                .split(' ')
                .map((n) => n[0])
                .join('')
                .slice(0, 2)
                .toUpperCase() || 'SV';
            try {
              channel.send(
                JSON.stringify({
                  type: 'peer-profile',
                  profile: {
                    id: currentUser?.id || currentUser?.uid || '',
                    name: selfName,
                    email: currentUser?.email || '',
                    avatar: currentUser?.avatar || selfInitials,
                    role: roomConfig?.isHost !== false ? 'Host · Chủ phòng' : 'Thành viên tham gia',
                  },
                })
              );
            } catch (e) {}
          },
          preserveSessionData: retryNonce > 0,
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
  }, [roomId, retryNonce, isApprovedToEnter]);

  // Format giây thành mm:ss
  const formattedTime = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(
    seconds % 60
  ).padStart(2, '0')}`;

  // Toggle Micro
  const toggleMic = () => {
    setIsMicOn((prev) => {
      const next = !prev;
      setMicMutedByUser(!next);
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

  // Gửi tin nhắn trò chuyện trong phòng (độc lập với LiveSTT / AI Recorder transcript)
  const handleSendMessage = (e) => {
    e?.preventDefault();
    const trimmedText = inputChat.trim();
    if (!trimmedText) return;

    const senderName = currentUser?.name || currentUser?.fullName || 'Bạn';

    const newMsg = {
      id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sender: senderName,
      senderId: currentUser?.id || currentUser?.uid || '',
      time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      timestamp: Date.now(),
      text: trimmedText,
    };

    setChatMessages((prev) => {
      if (prev.some((m) => m.id === newMsg.id)) return prev;
      return [...prev, newMsg];
    });

    // Đồng bộ trực tiếp sang đối tác qua WebRTC DataChannel
    if (sendP2PDataRef.current) {
      sendP2PDataRef.current({
        type: 'chat-message',
        message: newMsg,
      });
    }

    // Lưu độc lập lên Firestore (calls/{roomId}/chatMessages & meetings/{roomId}.chatMessages)
    publishChatMessage(roomId, newMsg);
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

    // 2. Dừng nhận diện giọng nói (tự chốt câu đang nói dở) & đồng bộ lên Firestore
    const finalTranscripts = dedupeTranscriptItems(liveSpeechRecognizer.stop());
    if (Array.isArray(finalTranscripts) && finalTranscripts.length > 0) {
      finalTranscripts.forEach((item) => {
        publishTranscriptItem(roomId, item);
      });
    }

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
      // Hợp nhất toàn bộ transcript đã đồng bộ 2 bên (DataChannel + Firestore + Local LiveSTT)
      const mergedMap = new Map();
      [...liveTranscript, ...finalTranscripts].forEach((it) => {
        if (it?.id && it?.text) {
          mergedMap.set(it.id, it);
        }
      });
      try {
        const syncedSnap = await getDocs(collection(db, 'calls', roomId, 'transcripts'));
        syncedSnap.forEach((docSnap) => {
          const d = docSnap.data();
          if (d?.text && !mergedMap.has(docSnap.id)) {
            mergedMap.set(docSnap.id, { id: docSnap.id, ...d });
          }
        });
      } catch (syncErr) {
        console.warn('[MeetingRoom] Không thể đọc thêm transcripts từ Firestore:', syncErr?.message || syncErr);
      }
      const mergedLiveTranscript = dedupeTranscriptItems(Array.from(mergedMap.values()));
      let transcriptsToProcess = mergedLiveTranscript;

      // Hợp nhất riêng toàn bộ tin nhắn Trò chuyện trong phòng (không trộn vào transcript ghi âm)
      const chatMap = new Map();
      (chatMessagesRef.current || []).forEach((msg) => {
        if (msg?.id && msg?.text) {
          chatMap.set(msg.id, msg);
        }
      });
      try {
        const syncedChatSnap = await getDocs(collection(db, 'calls', roomId, 'chatMessages'));
        syncedChatSnap.forEach((docSnap) => {
          const d = docSnap.data();
          if (d?.text && !chatMap.has(docSnap.id)) {
            chatMap.set(docSnap.id, { id: docSnap.id, ...d });
          }
        });
      } catch (chatSyncErr) {
        console.warn('[MeetingRoom] Không thể đọc thêm chatMessages từ Firestore:', chatSyncErr?.message || chatSyncErr);
      }
      const mergedChatMessages = Array.from(chatMap.values()).sort(
        (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
      );

      let usedWhisper = false;
      // Chỉ gọi Whisper STT nếu LiveSTT 2 bên chưa thu được câu thoại nào
      // (Tránh Whisper gán toàn bộ câu nói của 2 người thành 1 tên người nói duy nhất)
      if (transcriptsToProcess.length === 0) {
        try {
          console.log('[MeetingRoom] LiveSTT trống, đưa file ghi âm vào OpenAI Whisper STT...');
          const whisperResult = await transcribeAudioWithWhisper(audioResult?.blob, {
            speakerName,
            fallbackTranscripts: mergedLiveTranscript,
          });

          if (Array.isArray(whisperResult) && whisperResult.length > 0) {
            const realSpeechItems =
              mergedChatMessages.length > 0
                ? whisperResult.filter((it) => !String(it?.id || '').endsWith('-init'))
                : whisperResult;
            if (realSpeechItems.length > 0) {
              transcriptsToProcess = realSpeechItems;
              usedWhisper = true;
            }
          }
        } catch (whisperErr) {
          console.warn('[MeetingRoom] Lỗi gọi Whisper STT:', whisperErr);
        }
      }

      setAiStep(3); // Bước 3: Google Gemini Tóm tắt & Action Items

      try {
        // Gọi AI Gemini tóm tắt biên bản dựa trên CẢ lời thoại ghi âm VÀ tin nhắn Trò chuyện trong phòng
        const aiSummary = await generateMeetingSummaryWithGemini(transcriptsToProcess, {
          meetingTitle: roomTitle,
          hostName: speakerName,
          chatMessages: mergedChatMessages,
        });

        // Lưu biên bản thông minh + transcript ghi âm + chatMessages độc lập vào Cloud Firestore
        await saveMeetingSummaryToFirestore(roomId, aiSummary, transcriptsToProcess, {
          duration: finalFormattedTime,
          durationSeconds: actualSeconds,
          hostName: isHostUser ? speakerName : undefined,
          aiModel: aiSummary?.aiModel,
          aiProvider: aiSummary?.aiProvider,
          processingTime: aiSummary?.processingTime,
          sttModel: usedWhisper ? 'Whisper STT (Cloud/Fallback)' : 'Live Speech-to-Text (vi-VN)',
          audioFileName: audioResult?.fileName || `recording_${roomId}.webm`,
          chatMessages: mergedChatMessages,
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

  // Đo độ trễ RTT thực tế từ WebRTC stats khi đã kết nối P2P
  useEffect(() => {
    if (connectionStatus !== 'connected') {
      setNetworkLatencyMs(null);
      return;
    }

    let isCancelled = false;
    const measureLatency = async () => {
      const pc = pcRef.current;
      if (!pc || typeof pc.getStats !== 'function') return;
      try {
        const stats = await pc.getStats();
        let activeRttMs = null;
        stats.forEach((report) => {
          if (
            report.type === 'candidate-pair' &&
            (report.nominated || report.state === 'succeeded') &&
            typeof report.currentRoundTripTime === 'number'
          ) {
            activeRttMs = Math.max(1, Math.round(report.currentRoundTripTime * 1000));
          }
        });
        if (!isCancelled && activeRttMs !== null) {
          setNetworkLatencyMs(activeRttMs);
        }
      } catch (e) {}
    };

    measureLatency();
    const timer = setInterval(measureLatency, 3000);
    return () => {
      isCancelled = true;
      clearInterval(timer);
    };
  }, [connectionStatus]);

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
    latency:
      connectionStatus === 'connected'
        ? typeof networkLatencyMs === 'number'
          ? `${networkLatencyMs}ms`
          : 'Đang đo...'
        : '--',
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
    const fallbackPeerName = isHostUser ? 'Khách mời' : 'Chủ phòng';
    const remoteName = remotePeer?.name || fallbackPeerName;
    const remoteInitials =
      remotePeer?.avatar ||
      remoteName
        .trim()
        .split(' ')
        .map((n) => n[0])
        .join('')
        .slice(0, 2)
        .toUpperCase() ||
      (isHostUser ? 'KM' : 'HP');
    realParticipants.push({
      id: remotePeer?.id || 'peer-remote',
      name: remoteName,
      role: remotePeer?.role || (isHostUser ? 'Thành viên tham gia' : 'Host · Chủ phòng'),
      avatar: remoteInitials,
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
    remotePeer,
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
    isHostUser,
    joinApprovalStatus,
    pendingJoinRequests,
    admitJoinRequest,
    rejectJoinRequest,
    cancelJoinRequest,
    retryJoinRequest,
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
