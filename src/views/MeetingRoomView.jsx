import React from 'react';
import useMeetingRoomController from '../controllers/useMeetingRoomController';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  PhoneOff,
  Users,
  MessageSquare,
  Sparkles,
  Subtitles,
  Copy,
  Check,
  Radio,
  Send,
  X,
  ShieldCheck,
  Activity,
  Bot,
  Layers,
  Volume2,
  Link as LinkIcon,
  AlertTriangle,
  RefreshCw,
  Terminal,
  ArrowLeft,
  Clock,
  UserCheck,
  UserX,
} from 'lucide-react';

/**
 * Component hiển thị sóng âm Equalizer thời gian thực từ Micro sử dụng Web Audio API
 * - Tự động bắt biên độ giọng nói từ localStream (AnalyserNode).
 * - Khi nói chuyện: các vạch sóng nhảy múa theo độ to/nhỏ của giọng nói.
 * - Khi im lặng hoặc tắt mic: các vạch nằm phẳng, mờ êm dịu.
 */
function LiveAudioVisualizer({ localStream, isMicOn, className = '' }) {
  const [levels, setLevels] = React.useState([0.15, 0.25, 0.15, 0.3, 0.15]);
  const animFrameRef = React.useRef(null);
  const audioCtxRef = React.useRef(null);

  React.useEffect(() => {
    if (!isMicOn || !localStream) {
      setLevels([0.15, 0.15, 0.15, 0.15, 0.15]);
      return;
    }

    const audioTracks = localStream.getAudioTracks();
    if (!audioTracks || audioTracks.length === 0 || !audioTracks[0].enabled) {
      setLevels([0.15, 0.15, 0.15, 0.15, 0.15]);
      return;
    }

    let isCancelled = false;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;

      const audioCtx = new AudioContextClass();
      audioCtxRef.current = audioCtx;

      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const source = audioCtx.createMediaStreamSource(localStream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.65;
      source.connect(analyser);

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);

      const tick = () => {
        if (isCancelled) return;
        analyser.getByteFrequencyData(dataArray);

        // Chuẩn hóa 5 dải tần số đại diện của giọng nói (bins 1, 3, 5, 7, 9)
        const b1 = Math.max(0.15, (dataArray[1] || 0) / 255);
        const b2 = Math.max(0.2, (dataArray[3] || 0) / 255);
        const b3 = Math.max(0.15, (dataArray[5] || 0) / 255);
        const b4 = Math.max(0.25, (dataArray[7] || 0) / 255);
        const b5 = Math.max(0.15, (dataArray[9] || 0) / 255);

        setLevels([b1, b2, b3, b4, b5]);
        animFrameRef.current = requestAnimationFrame(tick);
      };

      tick();
    } catch (err) {
      console.warn('[LiveAudioVisualizer] Lỗi khởi tạo Web Audio API:', err);
    }

    return () => {
      isCancelled = true;
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, [localStream, isMicOn]);

  const barColors = [
    'bg-indigo-400',
    'bg-blue-400',
    'bg-indigo-400',
    'bg-amber-400',
    'bg-indigo-400',
  ];

  return (
    <div className={`flex items-center gap-0.5 h-6 ${className}`}>
      {levels.map((lvl, idx) => {
        const heightPx = Math.round(lvl * 24);
        return (
          <span
            key={idx}
            className={`w-0.5 rounded-full transition-all duration-75 ${barColors[idx % barColors.length]}`}
            style={{
              height: `${Math.max(4, heightPx)}px`,
              opacity: isMicOn ? (lvl > 0.25 ? 1 : 0.6) : 0.25,
            }}
          />
        );
      })}
    </div>
  );
}

export default function MeetingRoomView({ onMeetingFinished, onExitRoom, roomConfig, currentUser }) {
  const {
    roomTitle,
    roomId,
    networkInfo,
    participants,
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
  } = useMeetingRoomController({ onMeetingFinished, roomConfig, currentUser });

  const [copiedId, setCopiedId] = React.useState(false);
  const [copiedLink, setCopiedLink] = React.useState(false);
  const [copiedDebug, setCopiedDebug] = React.useState(false);
  const [isSecretaryExpanded, setIsSecretaryExpanded] = React.useState(false);

  const copyDebugReport = async () => {
    const report = buildDebugReport();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(report);
      } else {
        window.prompt('Sao chép đoạn Log chẩn đoán bên dưới:', report);
      }
      setCopiedDebug(true);
      setTimeout(() => setCopiedDebug(false), 2500);
    } catch (e) {
      window.prompt('Sao chép đoạn Log chẩn đoán bên dưới:', report);
    }
  };

  // Đồng bộ luồng video vào thẻ HTML Video
  React.useEffect(() => {
    if (userVideoRef.current && localStream) {
      userVideoRef.current.srcObject = localStream;
    }
  }, [localStream, isCamOn]);

  React.useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
  }, [remoteStream, isPeerConnected]);

  const copyRoomId = () => {
    navigator.clipboard?.writeText(roomId);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 2000);
  };

  const copyInviteLink = () => {
    const inviteUrl = `${window.location.origin}/?join=${roomId}`;
    navigator.clipboard?.writeText(inviteUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleCancelWaitingAndExit = async () => {
    await cancelJoinRequest();
    if (onExitRoom) {
      onExitRoom();
    }
  };

  // Màn hình SẢNH CHỜ (Waiting Room) dành cho Khách khi chưa được Chủ phòng duyệt
  if (
    joinApprovalStatus === 'checking' ||
    joinApprovalStatus === 'pending' ||
    joinApprovalStatus === 'rejected'
  ) {
    const guestName = currentUser?.name || currentUser?.fullName || 'Khách mời';
    const guestInitials =
      currentUser?.avatar ||
      guestName
        .trim()
        .split(' ')
        .map((w) => w[0])
        .join('')
        .slice(0, 2)
        .toUpperCase() ||
      'KM';

    return (
      <div className="h-screen w-screen bg-slate-950 text-slate-100 flex flex-col overflow-hidden font-sans select-none">
        <header className="h-16 px-4 md:px-6 bg-slate-900/90 backdrop-blur-md border-b border-slate-800/80 flex items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-blue-800/90 text-white flex items-center justify-center shadow-md shadow-blue-800/30 flex-shrink-0">
              <Sparkles className="w-4 h-4 text-amber-300" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-white truncate">{roomTitle}</h1>
              <div className="text-[11px] font-mono text-slate-400">Mã phòng: {roomId}</div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span className="hidden sm:inline">Phòng chờ bảo mật E2EE</span>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-slate-900/95 border border-slate-800 rounded-3xl p-8 text-center space-y-6 shadow-2xl animate-scale-up">
            {joinApprovalStatus === 'rejected' ? (
              <>
                <div className="w-16 h-16 rounded-3xl bg-rose-500/15 border border-rose-500/40 text-rose-400 flex items-center justify-center mx-auto">
                  <UserX className="w-8 h-8" />
                </div>
                <div className="space-y-2">
                  <h2 className="text-lg font-extrabold text-white">
                    Yêu cầu tham gia bị từ chối
                  </h2>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Chủ phòng không cho phép bạn tham gia cuộc họp{' '}
                    <span className="font-mono text-slate-200">{roomId}</span> hoặc cuộc họp đã kết
                    thúc.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
                  <button
                    onClick={retryJoinRequest}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Xin tham gia lại</span>
                  </button>
                  {onExitRoom && (
                    <button
                      onClick={handleCancelWaitingAndExit}
                      className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Quay về trang chủ</span>
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
                  <span className="absolute inset-0 rounded-full bg-blue-500/20 animate-ping" />
                  <div className="relative w-20 h-20 rounded-full bg-gradient-to-tr from-blue-700 to-indigo-600 text-white font-extrabold text-xl flex items-center justify-center border-2 border-blue-400/40 shadow-xl">
                    {guestInitials}
                  </div>
                  <div className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-slate-900 border border-slate-700 flex items-center justify-center text-amber-400 shadow">
                    <Clock className="w-3.5 h-3.5 animate-pulse" />
                  </div>
                </div>

                <div className="space-y-2">
                  <h2 className="text-lg font-extrabold text-white">
                    {joinApprovalStatus === 'checking'
                      ? 'Đang kiểm tra phòng họp...'
                      : 'Đang xin tham gia cuộc họp'}
                  </h2>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {joinApprovalStatus === 'checking'
                      ? `Đang kết nối tới phòng ${roomId}...`
                      : `Chủ phòng sẽ thấy yêu cầu từ "${guestName}". Bạn sẽ tự động vào phòng ngay khi Chủ phòng bấm Cho phép.`}
                  </p>
                </div>

                {connectionError && (
                  <div className="p-3 rounded-2xl bg-rose-950/70 border border-rose-500/40 text-xs text-rose-300 text-left">
                    {connectionError}
                  </div>
                )}

                <div className="pt-2 flex flex-col gap-2">
                  {onExitRoom && (
                    <button
                      onClick={handleCancelWaitingAndExit}
                      className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Hủy yêu cầu & Quay lại</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen bg-slate-950 text-slate-100 flex flex-col overflow-hidden font-sans select-none relative">
      {/* ================= TOP BAR ================= */}
      <header className="h-16 px-4 md:px-6 bg-slate-900/90 backdrop-blur-md border-b border-slate-800/80 flex items-center justify-between gap-3 z-20 flex-shrink-0">
        {/* Left: Room Title, Room ID & P2P Badge */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-blue-800/90 text-white flex items-center justify-center font-bold shadow-md shadow-blue-800/30 flex-shrink-0">
              <Sparkles className="w-4 h-4 text-amber-300" />
            </div>
            <div className="min-w-0">
              <h1
                title={roomTitle}
                className="text-sm font-bold text-white tracking-tight leading-tight whitespace-nowrap truncate max-w-[160px] sm:max-w-[240px] lg:max-w-[320px]"
              >
                {roomTitle}
              </h1>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 whitespace-nowrap">
                <span className="font-mono text-slate-300">{roomId}</span>
                <button
                  onClick={copyRoomId}
                  title="Sao chép mã phòng"
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  {copiedId ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </button>
              </div>
            </div>
          </div>

          <span className="text-slate-700 hidden lg:inline">|</span>

          {/* P2P Network Indicator */}
          <button
            onClick={() => toggleSidePanel('p2p')}
            className="hidden lg:flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 text-xs font-medium hover:bg-emerald-900/50 transition-colors whitespace-nowrap cursor-pointer"
          >
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse flex-shrink-0" />
            <span>{networkInfo.protocol}</span>
            <span className="text-emerald-500/80 text-[10px]">({networkInfo.latency})</span>
          </button>
        </div>

        {/* Center: AI Recording Timer */}
        <div className="flex items-center gap-2 bg-slate-800/80 border border-slate-700/60 px-3.5 py-1.5 rounded-full text-xs font-medium shadow-inner whitespace-nowrap flex-shrink-0">
          <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping flex-shrink-0" />
          <span className="text-rose-400 font-bold tracking-wider">REC</span>
          <span className="text-slate-300 font-mono font-semibold">{formattedTime}</span>
          <span className="text-slate-500 hidden sm:inline">•</span>
          <span className="text-amber-300 hidden sm:flex items-center gap-1 font-semibold text-[11px]">
            <Bot className="w-3.5 h-3.5" />
            <span>AI Secretary</span>
          </span>
        </div>

        {/* Right: Security & Participants count */}
        <div className="flex items-center gap-2.5 flex-shrink-0">
          <div className="hidden xl:flex items-center gap-1.5 text-xs text-slate-400 whitespace-nowrap">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>DTLS / SRTP E2EE</span>
          </div>

          <button
            onClick={() => toggleSidePanel('participants')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition-colors whitespace-nowrap cursor-pointer relative"
          >
            <Users className="w-3.5 h-3.5 text-blue-400" />
            <span>{participants.length} người</span>
            {pendingJoinRequests.length > 0 && (
              <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-amber-500 text-slate-950 font-extrabold text-[10px] animate-pulse">
                +{pendingJoinRequests.length}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* ================= MAIN CONTENT: VIDEO GRID & SIDE PANEL ================= */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* VIDEO GRID AREA */}
        <main className="flex-1 p-4 md:p-6 flex flex-col justify-between overflow-hidden relative">
          {/* Thông báo nổi cho Chủ phòng khi có người xin vào phòng (Google Meet Admit/Deny) */}
          {pendingJoinRequests.length > 0 && (
            <div className="absolute top-6 right-6 z-30 flex flex-col gap-2.5 w-80 max-w-[90vw] pointer-events-auto animate-fade-in">
              {pendingJoinRequests.slice(0, 3).map((req) => (
                <div
                  key={req.id}
                  className="p-3.5 rounded-2xl bg-slate-900/95 backdrop-blur-xl border border-amber-500/50 shadow-2xl shadow-black/70 space-y-3"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-bold text-xs flex items-center justify-center flex-shrink-0 shadow">
                      {req.avatar || 'KM'}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-white truncate">{req.name}</p>
                      <p className="text-[11px] text-amber-300 font-medium">
                        Muốn tham gia cuộc họp này
                      </p>
                      {req.email && (
                        <p className="text-[10px] text-slate-400 truncate">{req.email}</p>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => rejectJoinRequest(req.id)}
                      className="py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-rose-600/20 hover:text-rose-300 border border-slate-700 hover:border-rose-500/40 text-slate-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <UserX className="w-3.5 h-3.5" />
                      <span>Từ chối</span>
                    </button>
                    <button
                      onClick={() => admitJoinRequest(req.id)}
                      className="py-1.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/20 transition-colors cursor-pointer"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Cho vào</span>
                    </button>
                  </div>
                </div>
              ))}
              {pendingJoinRequests.length > 3 && (
                <button
                  onClick={() => toggleSidePanel('participants')}
                  className="px-3 py-1.5 rounded-xl bg-slate-900/90 border border-slate-700 text-[11px] text-amber-300 font-semibold text-center cursor-pointer hover:bg-slate-800"
                >
                  +{pendingJoinRequests.length - 3} yêu cầu khác trong Phòng chờ...
                </button>
              )}
            </div>
          )}

          {/* Floating Status / Error / Invite Banner khi chưa có đối tác tham gia */}
          {!isPeerConnected && (
            <div className="absolute top-6 left-1/2 -translate-x-1/2 z-20 max-w-[95%] animate-fade-in pointer-events-auto">
              {connectionError || connectionStatus === 'failed' ? (
                <div className="max-w-xl px-4 py-3 rounded-2xl bg-rose-950/95 backdrop-blur-xl border border-rose-500/50 shadow-2xl shadow-black/60 text-xs space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-bold text-rose-200">{connectionStage || 'Kết nối phòng họp thất bại'}</p>
                      <p className="text-[11px] text-rose-300/90 leading-relaxed">
                        {connectionError || 'Không thể thiết lập kết nối P2P. Vui lòng thử lại hoặc sao chép log để kiểm tra.'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      onClick={retryConnection}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-[11px] transition-colors cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Thử kết nối lại</span>
                    </button>
                    <button
                      onClick={copyDebugReport}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 text-amber-300 border border-amber-500/40 font-semibold text-[11px] transition-colors cursor-pointer"
                    >
                      {copiedDebug ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Terminal className="w-3.5 h-3.5" />}
                      <span>{copiedDebug ? 'Đã sao chép Log!' : 'Sao chép Log lỗi'}</span>
                    </button>
                    {onExitRoom && (
                      <button
                        onClick={onExitRoom}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-200 text-[11px] font-medium transition-colors cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Thoát về trang chủ</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3 px-4 py-2 rounded-2xl bg-slate-900/85 backdrop-blur-xl border border-slate-700/70 shadow-2xl shadow-black/50 text-xs">
                  {/* Radar pulse dot & Live Stage */}
                  <div className="flex items-center gap-2 text-slate-300">
                    <span className="relative flex h-2.5 w-2.5">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-blue-500"></span>
                    </span>
                    <span className="font-medium text-slate-200">{connectionStage || 'Đang chờ thành viên khác tham gia...'}</span>
                  </div>

                  <span className="hidden sm:inline text-slate-700">|</span>

                  {/* Room Code Badge */}
                  <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-950/80 border border-slate-700/60 font-mono text-[11px] text-blue-300">
                    <span>Mã: <strong className="text-white font-semibold">{roomId}</strong></span>
                    <button
                      onClick={copyRoomId}
                      title="Sao chép mã phòng"
                      className="p-0.5 hover:text-white transition-colors cursor-pointer"
                    >
                      {copiedId ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                  </div>

                  {/* Copy Invite Link Button */}
                  <button
                    onClick={copyInviteLink}
                    className="flex items-center gap-1.5 px-3 py-1 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 hover:text-blue-100 border border-blue-500/30 transition-all font-medium text-[11px] cursor-pointer active:scale-95 shadow-sm"
                    title="Sao chép đường dẫn mời tham gia phòng"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-emerald-300 font-semibold">Đã sao chép link!</span>
                      </>
                    ) : (
                      <>
                        <LinkIcon className="w-3.5 h-3.5 text-blue-400" />
                        <span>Sao chép link mời</span>
                      </>
                    )}
                  </button>

                  {/* Quick Debug Panel Toggle */}
                  <button
                    onClick={() => toggleSidePanel('p2p')}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-800/90 hover:bg-slate-700 text-slate-300 border border-slate-700/70 text-[11px] font-medium cursor-pointer"
                    title="Xem chẩn đoán kết nối P2P"
                  >
                    <Terminal className="w-3 h-3 text-amber-400" />
                    <span>Log P2P</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Dynamic Video Grid: 1 mình: Full Spotlight; 2 người: Chia đôi 1x2 */}
          <div
            className={`flex-1 grid gap-4 w-full h-full min-h-0 overflow-hidden transition-all duration-300 ${
              isPeerConnected ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {/* ================= TILE 1: BẢN THÂN (LOCAL USER) ================= */}
            <div className="relative rounded-3xl bg-slate-900 border border-slate-800 hover:border-slate-700 overflow-hidden flex items-center justify-center transition-all duration-300 shadow-xl w-full h-full min-h-0">
              {isCamOn ? (
                <video
                  ref={userVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover ${isScreenSharing ? '' : 'transform -scale-x-100'}`}
                />
              ) : (
                <div className="w-full h-full bg-slate-900 flex flex-col items-center justify-center gap-3">
                  <div className="w-20 h-20 rounded-full bg-blue-950 border border-blue-800 text-blue-300 font-extrabold text-2xl flex items-center justify-center shadow-lg">
                    {(currentUser?.name || currentUser?.fullName || 'Bạn').slice(0, 2).toUpperCase()}
                  </div>
                  <span className="text-xs text-slate-500 font-medium">Camera của bạn đã tắt</span>
                </div>
              )}

              {/* Top-Right: Tags */}
              <div className="absolute top-3 right-3 flex items-center gap-1.5">
                {isScreenSharing && (
                  <span className="px-2 py-0.5 rounded-full bg-blue-600/80 backdrop-blur-md text-[10px] font-semibold text-white border border-blue-400/40">
                    Màn hình
                  </span>
                )}
                <span className="px-2 py-0.5 rounded-full bg-slate-950/70 backdrop-blur-md text-[10px] font-mono text-emerald-400 border border-emerald-500/20">
                  Local
                </span>
                <div className="p-1 rounded-full bg-slate-950/70 backdrop-blur-md text-emerald-400">
                  <Activity className="w-3.5 h-3.5" />
                </div>
              </div>

              {/* Bottom-Left: Name & Mic status tag */}
              <div className="absolute bottom-3 left-3 flex items-center gap-2 px-3 py-1.5 rounded-2xl bg-slate-950/80 backdrop-blur-md border border-slate-800/80 text-xs font-semibold text-white shadow-lg">
                <span>{currentUser?.name || currentUser?.fullName || 'Bạn'}</span>
                <div
                  className={`w-5 h-5 rounded-full flex items-center justify-center ${
                    isMicOn ? 'bg-slate-800 text-emerald-400' : 'bg-rose-500/90 text-white'
                  }`}
                >
                  {isMicOn ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
                </div>
              </div>
            </div>

            {/* ================= TILE 2: THÀNH VIÊN P2P (REMOTE PEER - CHỈ HIỆN KHI ĐÃ KẾT NỐI) ================= */}
            {isPeerConnected && (
              <div className="relative rounded-3xl bg-slate-900 border border-emerald-500/60 ring-2 ring-emerald-500/20 overflow-hidden flex items-center justify-center transition-all duration-300 shadow-xl w-full h-full min-h-0">
                <video
                  ref={remoteVideoRef}
                  autoPlay
                  playsInline
                  className="w-full h-full object-cover"
                />
                {/* Top-Right: P2P Connected Badge */}
                <div className="absolute top-3 right-3 flex items-center gap-1.5">
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-950/80 backdrop-blur-md text-[10px] font-mono text-emerald-300 border border-emerald-500/40">
                    P2P Connected{networkInfo?.latency && networkInfo.latency !== '--' ? ` · ${networkInfo.latency}` : ''}
                  </span>
                  <div className="p-1 rounded-full bg-slate-950/70 backdrop-blur-md text-emerald-400">
                    <Activity className="w-3.5 h-3.5" />
                  </div>
                </div>

                {/* Bottom-Left: Name tag */}
                <div className="absolute bottom-3 left-3 flex items-center gap-2 px-3 py-1.5 rounded-2xl bg-slate-950/80 backdrop-blur-md border border-slate-800/80 text-xs font-semibold text-white shadow-lg">
                  <span>{remotePeer?.name || 'Đang đồng bộ tên...'}</span>
                  <div className="w-5 h-5 rounded-full flex items-center justify-center bg-slate-800 text-emerald-400">
                    <Mic className="w-3 h-3" />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* ================= FLOATING AI SECRETARY WIDGET ================= */}
          <div className="absolute bottom-6 right-6 z-30 hidden sm:flex flex-col items-end gap-2.5 pointer-events-auto">
            {/* Expanded Secretary Flyout Panel */}
            {isSecretaryExpanded && (
              <div className="w-80 p-4 rounded-3xl bg-slate-900/95 backdrop-blur-2xl border border-indigo-500/40 shadow-2xl shadow-indigo-950/70 text-xs animate-fade-in flex flex-col gap-3">
                {/* Header */}
                <div className="flex items-center justify-between pb-2.5 border-b border-slate-800">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/30">
                      <Bot className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="font-bold text-white text-xs">AI SmartMeet Secretary</h4>
                      <p className="text-[10px] text-indigo-300">Trợ lý thư ký thông minh</p>
                    </div>
                  </div>
                  <button
                    onClick={() => setIsSecretaryExpanded(false)}
                    className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                    title="Đóng bảng AI Secretary"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Dual Engines Status */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-2xl bg-slate-800/70 border border-slate-700/60">
                    <div className="flex items-center gap-1.5 text-indigo-300 font-semibold text-[11px] mb-1">
                      <Activity className="w-3.5 h-3.5 text-blue-400" />
                      <span>STT Engine</span>
                    </div>
                    <p className="text-[10px] text-slate-300 font-mono">Whisper large-v3</p>
                  </div>

                  <div className="p-2.5 rounded-2xl bg-slate-800/70 border border-slate-700/60">
                    <div className="flex items-center gap-1.5 text-indigo-300 font-semibold text-[11px] mb-1">
                      <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                      <span>LLM Engine</span>
                    </div>
                    <p className="text-[10px] text-slate-300 font-mono">Gemini 1.5 Pro</p>
                  </div>
                </div>

                {/* Realtime Recording & Transcript Stats */}
                <div className="p-2.5 rounded-2xl bg-indigo-950/30 border border-indigo-500/20 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isRecording ? 'bg-rose-500 animate-pulse' : 'bg-slate-500'
                      }`}
                    />
                    <span className="text-[11px] font-medium text-slate-200">
                      {isRecording ? 'Đang thu âm cuộc họp' : 'Đã tạm dừng thu âm'}
                    </span>
                  </div>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-indigo-300 border border-indigo-500/30 font-mono">
                    {liveTranscript?.length || 0} câu thoại
                  </span>
                </div>

                {/* Live Audio Equalizer Monitor (Web Audio API) */}
                <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Volume2 className={`w-3.5 h-3.5 ${isMicOn ? 'text-indigo-400' : 'text-slate-600'}`} />
                    <span className="text-[11px] text-slate-400">
                      {isMicOn ? 'Sóng âm Micro thực tế:' : 'Micro đang tắt'}
                    </span>
                  </div>
                  <LiveAudioVisualizer localStream={localStream} isMicOn={isMicOn} />
                </div>

                {/* Live Voice Quote preview */}
                <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 text-[11px] text-slate-300">
                  <div className="text-[10px] text-slate-500 uppercase tracking-wider font-semibold mb-1 flex items-center justify-between">
                    <span>Lời thoại gần nhất</span>
                    {liveCaption?.speaker && (
                      <span
                        className={`text-[9px] font-mono px-1.5 py-0.5 rounded-md border ${
                          liveCaption.isRemote
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                            : 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                        }`}
                      >
                        {liveCaption.isRemote ? 'P2P Remote' : 'Local Mic'}
                      </span>
                    )}
                  </div>
                  {liveCaption?.text ? (
                    <p className="italic text-slate-200 line-clamp-2">
                      &ldquo;{liveCaption.text}&rdquo;
                      <span
                        className={`block text-[10px] font-semibold not-italic mt-1 ${
                          liveCaption.isRemote ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      >
                        — {liveCaption.speaker} {!liveCaption.isRemote && '(Bạn)'}
                      </span>
                    </p>
                  ) : (
                    <p className="text-slate-500 italic text-[11px]">
                      Sẵn sàng lắng nghe phát biểu từ micro...
                    </p>
                  )}
                </div>

                {/* Footer action toggle phụ đề */}
                <div className="flex items-center justify-between pt-1 border-t border-slate-800/60">
                  <span className="text-[10px] text-slate-400">Hiển thị phụ đề trực tiếp</span>
                  <button
                    onClick={toggleCaptions}
                    className={`px-2.5 py-1 rounded-xl text-[10px] font-semibold border transition-all cursor-pointer ${
                      showCaptions
                        ? 'bg-blue-600/30 text-blue-300 border-blue-500/40'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {showCaptions ? 'Đang bật' : 'Đang tắt'}
                  </button>
                </div>
              </div>
            )}

            {/* AI Secretary Floating Capsule (Click để mở rộng/thu gọn) */}
            <button
              onClick={() => setIsSecretaryExpanded((prev) => !prev)}
              className={`group flex items-center gap-3 px-4 py-2 rounded-full bg-slate-900/90 hover:bg-slate-900 backdrop-blur-2xl border shadow-2xl transition-all duration-300 cursor-pointer active:scale-95 ${
                isSecretaryExpanded
                  ? 'border-indigo-400 shadow-indigo-600/30 ring-1 ring-indigo-400/40'
                  : 'border-indigo-500/50 hover:border-indigo-400 shadow-indigo-950/60'
              }`}
              title={isSecretaryExpanded ? 'Thu gọn AI Secretary' : 'Mở rộng AI Secretary'}
            >
              {/* Bot Avatar Glowing */}
              <div className="relative flex items-center justify-center w-7 h-7 rounded-full bg-gradient-to-tr from-indigo-600 via-blue-600 to-violet-600 text-white shadow-md shadow-indigo-600/40 group-hover:scale-105 transition-transform">
                <Bot className="w-3.5 h-3.5" />
                <span className="absolute -top-0.5 -right-0.5 flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                </span>
              </div>

              {/* Info text */}
              <div className="flex flex-col text-left">
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-white text-[11px] tracking-wide">AI Secretary</span>
                  <span className="px-1.5 py-0.2 rounded-full bg-indigo-500/25 text-[9px] font-mono font-semibold text-indigo-300 border border-indigo-400/30 flex items-center gap-0.5">
                    <Sparkles className="w-2.5 h-2.5 text-amber-300" />
                    <span>Live</span>
                  </span>
                </div>
                <span className="text-[10px] text-slate-400 font-medium">
                  {isRecording ? 'Đang lắng nghe & ghi chép' : 'Tạm dừng ghi âm'}
                </span>
              </div>

              {/* Sóng âm Micro thật (Web Audio API) */}
              <div className="pl-2 border-l border-slate-700/80">
                <LiveAudioVisualizer localStream={localStream} isMicOn={isMicOn} />
              </div>
            </button>
          </div>

          {/* Real-time Subtitles (Live Captions Overlay phân biệt đa người nói) */}
          {showCaptions && liveCaption && (
            <div
              className={`absolute bottom-6 left-1/2 -translate-x-1/2 max-w-2xl px-5 py-2.5 rounded-2xl backdrop-blur-xl border text-center shadow-2xl animate-fade-in z-20 pointer-events-auto transition-all ${
                liveCaption.isRemote
                  ? 'bg-emerald-950/90 border-emerald-500/60 shadow-emerald-950/50'
                  : 'bg-slate-900/90 border-amber-500/50 shadow-black/50'
              }`}
            >
              <p className="text-xs text-slate-200 flex items-center justify-center gap-2 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1.5 font-bold px-2.5 py-0.5 rounded-xl text-[11px] ${
                    liveCaption.isRemote
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  }`}
                >
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-current opacity-75" />
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-current" />
                  </span>
                  <span>{liveCaption.speaker}</span>
                  <span className="text-[9px] font-normal opacity-80">
                    {liveCaption.isRemote ? '(Đối tác)' : '(Bạn)'}
                  </span>
                </span>
                <span className="leading-relaxed">{liveCaption.text}</span>
              </p>
            </div>
          )}
        </main>

        {/* ================= RIGHT SIDE PANEL (COLLAPSIBLE) ================= */}
        {activeSidePanel && (
          <aside className="w-80 md:w-96 bg-slate-900 border-l border-slate-800 flex flex-col justify-between z-20 shadow-2xl animate-slide-left">
            {/* Panel Header */}
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-white">
                {activeSidePanel === 'participants' && (
                  <>
                    <Users className="w-4 h-4 text-blue-400" />
                    <span>Người tham gia ({participants.length})</span>
                  </>
                )}
                {activeSidePanel === 'chat' && (
                  <>
                    <MessageSquare className="w-4 h-4 text-blue-400" />
                    <span>Trò chuyện trong phòng</span>
                  </>
                )}
                {activeSidePanel === 'p2p' && (
                  <>
                    <Radio className="w-4 h-4 text-emerald-400" />
                    <span>Thông số kỹ thuật P2P WebRTC</span>
                  </>
                )}
              </div>
              <button
                onClick={() => toggleSidePanel(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Panel Body */}
            <div className="flex-1 p-4 overflow-y-auto space-y-3">
              {/* 1. PARTICIPANTS LIST */}
              {activeSidePanel === 'participants' && (
                <div className="space-y-2.5">
                  {pendingJoinRequests.length > 0 && (
                    <div className="p-3 rounded-2xl bg-amber-950/30 border border-amber-500/40 space-y-2.5 mb-2">
                      <div className="flex items-center justify-between text-[11px] font-bold text-amber-300">
                        <span className="flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" />
                          <span>Đang chờ duyệt ({pendingJoinRequests.length})</span>
                        </span>
                      </div>
                      {pendingJoinRequests.map((req) => (
                        <div
                          key={req.id}
                          className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2"
                        >
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-blue-800 text-white font-bold text-[11px] flex items-center justify-center flex-shrink-0">
                              {req.avatar || 'KM'}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-white truncate">{req.name}</div>
                              <div className="text-[10px] text-slate-400 truncate">
                                {req.email || 'Khách mời'}
                              </div>
                            </div>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              onClick={() => rejectJoinRequest(req.id)}
                              className="py-1 rounded-lg bg-slate-800 hover:bg-rose-600/20 text-slate-300 hover:text-rose-300 text-[11px] font-semibold cursor-pointer"
                            >
                              Từ chối
                            </button>
                            <button
                              onClick={() => admitJoinRequest(req.id)}
                              className="py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer"
                            >
                              Cho vào
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {participants.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between p-3 rounded-2xl bg-slate-800/60 border border-slate-700/50 hover:bg-slate-800 transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-blue-900 text-white font-bold text-xs flex items-center justify-center">
                          {p.avatar}
                        </div>
                        <div>
                          <div className="text-xs font-bold text-white flex items-center gap-1.5">
                            <span>{p.name}</span>
                            {liveCaption &&
                              ((p.isSelf && !liveCaption.isRemote) ||
                                (!p.isSelf && liveCaption.isRemote)) && (
                                <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-[9px] text-emerald-300 border border-emerald-500/30 flex items-center gap-1 animate-pulse">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                                  <span>Đang nói...</span>
                                </span>
                              )}
                          </div>
                          <div className="text-[11px] text-slate-400">{p.role}</div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 text-slate-400">
                        {p.isSelf ? (
                          isMicOn ? (
                            <Mic className="w-4 h-4 text-emerald-400" />
                          ) : (
                            <MicOff className="w-4 h-4 text-rose-400" />
                          )
                        ) : p.isMicOn ? (
                          <Mic className="w-4 h-4 text-emerald-400" />
                        ) : (
                          <MicOff className="w-4 h-4 text-rose-400" />
                        )}
                      </div>
                    </div>
                  ))}

                  {/* Trợ lý AI Secretary luôn đồng hành */}
                  <div className="flex items-center justify-between p-3 rounded-2xl bg-indigo-950/40 border border-indigo-500/30">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-bold text-xs flex items-center justify-center">
                        <Bot className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs font-bold text-white flex items-center gap-1.5">
                          <span>AI SmartMeet Secretary</span>
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-mono">
                            BOT
                          </span>
                        </div>
                        <div className="text-[11px] text-indigo-300">Đang ghi chép & Tóm tắt</div>
                      </div>
                    </div>
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  </div>
                </div>
              )}

              {/* 2. CHAT MESSAGES */}
              {activeSidePanel === 'chat' && (
                <div className="space-y-3">
                  {chatMessages.length === 0 ? (
                    <div className="text-center py-10 px-4 text-slate-500">
                      <MessageSquare className="w-8 h-8 mx-auto mb-2 opacity-30 text-slate-400" />
                      <p className="text-xs font-medium text-slate-400">Chưa có tin nhắn nào</p>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Gửi tin nhắn đầu tiên để bắt đầu trò chuyện trong phòng họp.
                      </p>
                    </div>
                  ) : (
                    chatMessages.map((msg) => (
                      <div key={msg.id} className="p-3 rounded-2xl bg-slate-800/70 border border-slate-700/50">
                        <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                          <span className="font-bold text-blue-300">{msg.sender}</span>
                          <span>{msg.time}</span>
                        </div>
                        <p className="text-xs text-slate-200 leading-relaxed">{msg.text}</p>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* 3. P2P & WEBRTC TECH SPECS */}
              {activeSidePanel === 'p2p' && (
                <div className="space-y-3 text-xs">
                  <div className="p-4 rounded-2xl bg-slate-800/70 border border-slate-700/60 space-y-2.5">
                    <div className="flex justify-between py-1 border-b border-slate-700/50">
                      <span className="text-slate-400">Giao thức mạng:</span>
                      <span className="font-semibold text-emerald-400">{networkInfo.protocol}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-700/50">
                      <span className="text-slate-400">Độ trễ Round-Trip (RTT):</span>
                      <span className="font-mono font-bold text-white">{networkInfo.latency}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-700/50">
                      <span className="text-slate-400">Băng thông P2P:</span>
                      <span className="font-mono text-white">{networkInfo.bandwidth}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-700/50">
                      <span className="text-slate-400">Mã hóa luồng:</span>
                      <span className="font-semibold text-emerald-400">{networkInfo.encryption}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-700/50">
                      <span className="text-slate-400">Trạng thái ICE:</span>
                      <span className="text-slate-200">{networkInfo.iceState}</span>
                    </div>
                    <div className="flex justify-between py-1">
                      <span className="text-slate-400">Candidates (H/S/R):</span>
                      <span className="font-mono text-slate-200">
                        {candidateTypes.host}/{candidateTypes.srflx}/{candidateTypes.relay}
                      </span>
                    </div>
                  </div>

                  {/* Chẩn đoán & Nhật ký kết nối (Debug Log) */}
                  <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-700/70 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-amber-300 flex items-center gap-1.5">
                        <Terminal className="w-3.5 h-3.5" />
                        <span>Nhật ký chẩn đoán P2P</span>
                      </span>
                      <button
                        onClick={copyDebugReport}
                        className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        {copiedDebug ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedDebug ? 'Đã chép!' : 'Sao chép Log'}</span>
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-300">
                      Bước hiện tại: <strong className="text-white">{connectionStage}</strong>
                    </p>
                    {connectionError && (
                      <p className="text-[11px] text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-xl p-2">
                        {connectionError}
                      </p>
                    )}
                    <div className="max-h-40 overflow-y-auto space-y-1 font-mono text-[10px] text-slate-400 bg-slate-900/80 p-2 rounded-xl border border-slate-800">
                      {debugLogs.length === 0 ? (
                        <p className="italic">Chưa có log kết nối...</p>
                      ) : (
                        debugLogs.map((log, i) => (
                          <div key={i} className="leading-snug break-all">
                            <span className="text-slate-500">[{log.time}]</span> {log.message}
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-blue-950/40 border border-blue-800/40 text-blue-200 space-y-1.5">
                    <div className="font-bold text-xs flex items-center gap-1.5 text-blue-300">
                      <Radio className="w-3.5 h-3.5" />
                      <span>Cơ chế Peer-to-Peer</span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-blue-300/80">
                      Các luồng video và voice truyền trực tiếp giữa các trình duyệt qua WebRTC Mesh.
                      Máy chủ Signaling chỉ đảm nhiệm kết nối ban đầu, không lưu trữ video/voice.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Chat Input Box (Only for Chat Tab) */}
            {activeSidePanel === 'chat' && (
              <form onSubmit={handleSendMessage} className="p-3 border-t border-slate-800 flex gap-2">
                <input
                  type="text"
                  value={inputChat}
                  onChange={(e) => setInputChat(e.target.value)}
                  placeholder="Gửi tin nhắn..."
                  className="flex-1 px-3.5 py-2 text-xs bg-slate-800 border border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 text-white placeholder:text-slate-500"
                />
                <button
                  type="submit"
                  className="p-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            )}
          </aside>
        )}
      </div>

      {/* ================= BOTTOM CONTROL BAR ================= */}
      <footer className="h-20 bg-slate-900 border-t border-slate-800/80 px-6 flex items-center justify-between relative z-30 flex-shrink-0">
        {/* Left: AI Recording Quick Pill */}
        <div className="flex items-center gap-2">
          <button
            onClick={toggleRecording}
            className={`px-3.5 py-2 rounded-2xl border text-xs font-bold flex items-center gap-2 transition-all whitespace-nowrap ${
              isRecording
                ? 'bg-rose-900/70 border-rose-500/60 text-rose-200 shadow-sm shadow-rose-900/40'
                : 'bg-slate-700 border-slate-600 text-slate-100'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full flex-shrink-0 ${
                isRecording ? 'bg-rose-400 animate-pulse' : 'bg-slate-400'
              }`}
            />
            <span className="leading-none">{isRecording ? 'AI Secretary Thu âm' : 'Đã dừng thu'}</span>
          </button>
        </div>

        {/* Center: Main Call Action Buttons */}
        <div className="flex items-center gap-3">
          {/* Micro */}
          <button
            onClick={toggleMic}
            title={isMicOn ? 'Tắt Micro (Ctrl+D)' : 'Bật Micro (Ctrl+D)'}
            className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-all ${
              isMicOn
                ? 'bg-slate-800 hover:bg-slate-700 text-white'
                : 'bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-600/30'
            }`}
          >
            {isMicOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
          </button>

          {/* Camera */}
          <button
            onClick={toggleCam}
            title={isCamOn ? 'Tắt Camera (Ctrl+E)' : 'Bật Camera (Ctrl+E)'}
            className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-all ${
              isCamOn
                ? 'bg-slate-800 hover:bg-slate-700 text-white'
                : 'bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-600/30'
            }`}
          >
            {isCamOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
          </button>

          {/* Screen Share */}
          <button
            onClick={toggleScreenShare}
            title="Chia sẻ màn hình"
            className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-all ${
              isScreenSharing
                ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30'
                : 'bg-slate-800 hover:bg-slate-700 text-white'
            }`}
          >
            <MonitorUp className="w-5 h-5" />
          </button>

          {/* Live Captions Toggle */}
          <button
            onClick={toggleCaptions}
            title="Bật/Tắt Phụ đề AI thời gian thực"
            className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-all ${
              showCaptions
                ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-400'
            }`}
          >
            <Subtitles className="w-5 h-5" />
          </button>

          {/* END MEETING BUTTON */}
          <button
            onClick={handleEndMeeting}
            className="px-6 h-12 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center gap-2 shadow-xl shadow-rose-600/30 active:scale-95 transition-all ml-2"
          >
            <PhoneOff className="w-4 h-4" />
            <span>Kết thúc cuộc họp</span>
          </button>
        </div>

        {/* Right: Toggle Panels (Chat & Participants) */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => toggleSidePanel('chat')}
            title="Trò chuyện"
            className={`w-11 h-11 rounded-2xl flex items-center justify-center transition-colors relative ${
              activeSidePanel === 'chat'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            {chatMessages.length > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-blue-500 text-white font-extrabold text-[10px] flex items-center justify-center ring-2 ring-slate-900">
                {chatMessages.length}
              </span>
            )}
          </button>

          <button
            onClick={() => toggleSidePanel('participants')}
            title="Danh sách người tham gia"
            className={`w-11 h-11 rounded-2xl flex items-center justify-center transition-colors relative ${
              activeSidePanel === 'participants'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
            }`}
          >
            <Users className="w-4 h-4" />
            {pendingJoinRequests.length > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-slate-950 font-extrabold text-[10px] flex items-center justify-center ring-2 ring-slate-900">
                {pendingJoinRequests.length}
              </span>
            )}
          </button>
        </div>
      </footer>

      {/* ================= AI PROCESSING MODAL (KHI KẾT THÚC HỌP) ================= */}
      {isProcessingAI && (
        <div className="fixed inset-0 bg-slate-950/85 backdrop-blur-xl z-50 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center space-y-6 shadow-2xl animate-scale-up">
            <div className="w-16 h-16 rounded-3xl bg-blue-800 text-white flex items-center justify-center mx-auto shadow-xl shadow-blue-800/40 relative">
              <Bot className="w-8 h-8 text-amber-300 animate-bounce" />
              <div className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-emerald-400 animate-ping" />
            </div>

            <div>
              <h3 className="text-lg font-extrabold text-white tracking-tight">
                AI Secretary đang xử lý biên bản
              </h3>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                Đang chuyển đổi luồng hội thoại phòng họp thành biên bản họp thông minh...
              </p>
            </div>

            {/* Steps Progress */}
            <div className="space-y-3 text-left">
              {/* Step 1 */}
              <div
                className={`p-3 rounded-2xl border flex items-center justify-between text-xs transition-colors ${
                  aiStep >= 1
                    ? 'bg-slate-800/80 border-slate-700 text-white'
                    : 'bg-slate-900/50 border-slate-800 text-slate-500'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-blue-900 text-blue-300 font-bold text-[10px] flex items-center justify-center">
                    1
                  </span>
                  <span>Xuất file MediaRecorder (WAV 16kHz)</span>
                </div>
                {aiStep > 1 ? (
                  <Check className="w-4 h-4 text-emerald-400" />
                ) : (
                  <span className="w-2 h-2 rounded-full bg-blue-400 animate-ping" />
                )}
              </div>

              {/* Step 2 */}
              <div
                className={`p-3 rounded-2xl border flex items-center justify-between text-xs transition-colors ${
                  aiStep >= 2
                    ? 'bg-slate-800/80 border-slate-700 text-white'
                    : 'bg-slate-900/50 border-slate-800 text-slate-500'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-blue-900 text-blue-300 font-bold text-[10px] flex items-center justify-center">
                    2
                  </span>
                  <span>OpenAI Whisper: Nhận diện tiếng Việt (STT)</span>
                </div>
                {aiStep > 2 ? (
                  <Check className="w-4 h-4 text-emerald-400" />
                ) : aiStep === 2 ? (
                  <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
                ) : null}
              </div>

              {/* Step 3 */}
              <div
                className={`p-3 rounded-2xl border flex items-center justify-between text-xs transition-colors ${
                  aiStep >= 3
                    ? 'bg-slate-800/80 border-slate-700 text-white'
                    : 'bg-slate-900/50 border-slate-800 text-slate-500'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-blue-900 text-blue-300 font-bold text-[10px] flex items-center justify-center">
                    3
                  </span>
                  <span>Google Gemini LLM: Trích xuất Smart Minutes</span>
                </div>
                {aiStep === 3 ? (
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                ) : null}
              </div>
            </div>

            <p className="text-[11px] text-slate-500 italic">
              Tự động chuyển đến biên bản họp sau khi hoàn tất...
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

