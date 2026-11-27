import React, { useMemo } from 'react';
import { Users, Video, Cpu, Bot } from 'lucide-react';

export default function AdminOverviewTab({
  metrics,
  users = [],
  activeMeetings = [],
  aiEngineStats,
  onForceEndMeeting,
}) {
  // 1. Phân loại vai trò người dùng thực tế từ Firestore
  const adminCount = users.filter((u) => u.role === 'Admin').length;
  const hostCount = users.filter((u) => u.role === 'Host').length;
  const memberCount = users.filter((u) => u.role === 'Member').length;

  // 2. Thống kê phòng họp P2P thực tế
  const liveMeetings = useMemo(
    () => activeMeetings.filter((m) => m.status !== 'completed'),
    [activeMeetings]
  );
  const liveCount = liveMeetings.length;
  const totalMeetings = activeMeetings.length;

  // 3. Tính toán tổng thời lượng ghi âm & Whisper STT thực tế
  const { totalAudioDisplay, storageDisplay } = useMemo(() => {
    const totalSeconds = activeMeetings.reduce((acc, m) => {
      if (m.durationSeconds && !isNaN(m.durationSeconds) && Number(m.durationSeconds) > 0) {
        return acc + Number(m.durationSeconds);
      }
      if (m.duration && typeof m.duration === 'string') {
        const parts = m.duration.split(':');
        if (parts.length === 2) {
          const mins = parseInt(parts[0], 10) || 0;
          const secs = parseInt(parts[1], 10) || 0;
          if (mins > 0 || secs > 0) return acc + mins * 60 + secs;
        }
      }
      // Ước lượng 180s (3 phút) cho mỗi phiên họp thử nghiệm
      return acc + 180;
    }, 0);

    const hours = (totalSeconds / 3600).toFixed(1);
    const audioDisplay =
      totalSeconds >= 3600
        ? `${hours} giờ`
        : `${Math.max(1, Math.round(totalSeconds / 60))} phút`;

    // Ước lượng dung lượng âm thanh WAV 16kHz mono (~32KB/giây)
    const totalStorageMB = (totalSeconds * 32) / 1024;
    const storDisplay =
      totalStorageMB >= 1024
        ? `${(totalStorageMB / 1024).toFixed(1)} GB`
        : `${totalStorageMB.toFixed(0)} MB`;

    return { totalAudioDisplay: audioDisplay, storageDisplay: storDisplay };
  }, [activeMeetings]);

  // 4. Tính toán lượng Tokens Gemini LLM đã xử lý
  // Trung bình ~2,800 tokens (transcript + biên bản) cho mỗi cuộc họp
  const tokensDisplay = useMemo(() => {
    const estimated = totalMeetings * 2800;
    return estimated > 0 ? estimated.toLocaleString('vi-VN') : '0';
  }, [totalMeetings]);

  // Sắp xếp đưa phòng đang chạy lên đầu, phòng đã đóng xuống dưới
  const sortedMeetings = useMemo(() => {
    return [...activeMeetings].sort((a, b) => {
      const aLive = a.status !== 'completed';
      const bLive = b.status !== 'completed';
      if (aLive && !bLive) return -1;
      if (!aLive && bLive) return 1;
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });
  }, [activeMeetings]);

  return (
    <div className="space-y-6">
      {/* 4 Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Metric 1 */}
        <div className="bg-slate-950 border border-slate-800 rounded-3xl p-5 space-y-2 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Tổng người dùng</span>
            <div className="w-8 h-8 rounded-xl bg-blue-950/60 text-blue-400 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-extrabold text-white">
            {metrics.totalUsers || users.length}{' '}
            <span className="text-xs font-normal text-slate-500">tài khoản</span>
          </div>
          <p className="text-[11px] text-purple-400 font-medium">
            {adminCount} Admin · {hostCount} Host · {memberCount} Member
          </p>
        </div>

        {/* Metric 2 */}
        <div className="bg-slate-950 border border-slate-800 rounded-3xl p-5 space-y-2 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Phòng họp trực tiếp</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-950/60 text-emerald-400 flex items-center justify-center">
              <Video className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-extrabold text-white">
            {liveCount}{' '}
            <span className="text-xs font-normal text-slate-500">phòng P2P</span>
          </div>
          <p className="text-[11px] text-emerald-400 font-medium flex items-center gap-1">
            {liveCount > 0 ? (
              <>
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                <span>Đang kết nối không qua server</span>
              </>
            ) : (
              <span>{totalMeetings} phòng họp trên Cloud Firestore</span>
            )}
          </p>
        </div>

        {/* Metric 3 */}
        <div className="bg-slate-950 border border-slate-800 rounded-3xl p-5 space-y-2 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Whisper STT đã xử lý</span>
            <div className="w-8 h-8 rounded-xl bg-amber-950/60 text-amber-400 flex items-center justify-center">
              <Cpu className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-extrabold text-white">
            {totalAudioDisplay}
          </div>
          <p className="text-[11px] text-slate-400 font-medium">
            {totalMeetings} tệp ghi âm ({storageDisplay})
          </p>
        </div>

        {/* Metric 4 */}
        <div className="bg-slate-950 border border-slate-800 rounded-3xl p-5 space-y-2 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Gemini LLM Tokens</span>
            <div className="w-8 h-8 rounded-xl bg-purple-950/60 text-purple-400 flex items-center justify-center">
              <Bot className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-extrabold text-white">
            {tokensDisplay}
          </div>
          <p className="text-[11px] text-emerald-400 font-medium">
            Chi phí ước tính: $0.00 (Free Tier)
          </p>
        </div>
      </div>

      {/* Grid 2 Columns: Live Meetings & AI Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Live Meetings Monitor */}
        <div className="lg:col-span-7 bg-slate-950 border border-slate-800 rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
              <h3 className="font-bold text-white text-base">
                Các phòng họp WebRTC P2P đang trực tiếp
              </h3>
            </div>
            <span className="text-xs text-slate-400 bg-slate-900 px-2.5 py-1 rounded-full font-mono">
              {liveCount} phòng đang chạy / {totalMeetings} tổng số
            </span>
          </div>

          <div className="space-y-3">
            {sortedMeetings.length === 0 ? (
              <p className="text-center py-8 text-slate-500 text-xs">
                Hiện không có phòng họp nào đang diễn ra.
              </p>
            ) : (
              sortedMeetings.map((room) => (
                <div
                  key={room.id}
                  className="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="font-bold text-white text-sm flex items-center gap-2">
                      <span>{room.title}</span>
                      <span className="text-[11px] font-mono text-purple-400 bg-purple-950/70 px-2 py-0.5 rounded-md border border-purple-800/40">
                        {room.id}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-slate-400">
                      <span>
                        Host: <strong className="text-slate-300">{room.host || room.hostName || 'Thành viên VKU'}</strong>
                      </span>
                      <span>•</span>
                      <span className="text-emerald-400">{room.peersCount || room.participants?.length || 1} peers</span>
                      <span>•</span>
                      <span className="font-mono text-slate-500">{room.duration || '00:00'}</span>
                    </div>
                  </div>

                  {room.status === 'completed' ? (
                    <span className="px-3 py-1.5 rounded-xl bg-slate-800/60 border border-slate-700/60 text-slate-500 text-xs font-semibold">
                      Đã đóng
                    </span>
                  ) : (
                    <button
                      onClick={() => onForceEndMeeting && onForceEndMeeting(room.id)}
                      className="px-3 py-1.5 rounded-xl bg-rose-950/70 border border-rose-600/40 text-rose-300 hover:bg-rose-900 text-xs font-bold transition-colors cursor-pointer"
                    >
                      Đóng phòng
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Column: AI Specs Card */}
        <div className="lg:col-span-5 bg-slate-950 border border-slate-800 rounded-3xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-white font-bold text-base">
            <Cpu className="w-5 h-5 text-purple-400" />
            <h3>Hiệu năng Lõi AI & Mô hình</h3>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex justify-between py-2 border-b border-slate-800/80">
              <span className="text-slate-400">Nhận dạng giọng nói (STT):</span>
              <span className="font-semibold text-white">{aiEngineStats.sttModel}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-slate-800/80">
              <span className="text-slate-400">Độ chính xác tiếng Việt:</span>
              <span className="font-semibold text-emerald-400">{aiEngineStats.accuracy}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-slate-800/80">
              <span className="text-slate-400">Tốc độ xử lý Whisper:</span>
              <span className="font-semibold text-white">{aiEngineStats.avgTranscribeTime}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-slate-800/80">
              <span className="text-slate-400">Mô hình tóm tắt (LLM):</span>
              <span className="font-semibold text-purple-400">{aiEngineStats.llmModel}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-slate-800/80">
              <span className="text-slate-400">Thời gian tạo biên bản:</span>
              <span className="font-semibold text-white">{aiEngineStats.avgSummaryTime}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-slate-400">Tỉ lệ thành công hệ thống:</span>
              <span className="font-bold text-emerald-400">{aiEngineStats.successRate}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
