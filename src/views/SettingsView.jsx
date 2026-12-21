import React from 'react';
import Sidebar from './components/Sidebar';
import useSettingsController from '../controllers/useSettingsController';
import {
  Sparkles,
  Bot,
  Radio,
  Mic,
  MicOff,
  AlertCircle,
  Video,
  VideoOff,
  User,
  Check,
  Eye,
  EyeOff,
  RotateCcw,
  Volume2,
  ShieldCheck,
  Cpu,
  Layers,
  Save,
  CheckCircle2,
  Lock,
  LogOut,
  Sliders,
} from 'lucide-react';

export default function SettingsView({ onNavigate, currentUser, onLogout, onUpdateUser }) {
  const {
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
    hasSystemGeminiKey,
    hasSystemWhisperKey,
    clearPersonalApiKeys,
    handleSaveSettings,
  } = useSettingsController(currentUser, onUpdateUser);

  const [showCustomKeys, setShowCustomKeys] = React.useState(
    () => Boolean(geminiApiKey || openaiApiKey)
  );

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden font-sans text-slate-800">
      {/* 1. Sidebar dùng chung */}
      <Sidebar
        currentTab="settings"
        onNavigate={onNavigate}
        currentUser={currentUser}
        onLogout={onLogout}
      />

      {/* 2. Main Content: Settings */}
      <div className="flex-1 h-screen overflow-y-auto bg-slate-50/60 px-8 py-8 space-y-6">
        {/* Top Header */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 bg-blue-50 px-3 py-1 rounded-full w-fit border border-blue-100">
              <Sliders className="w-3.5 h-3.5" />
              <span>Hệ thống & Cấu hình Đồ án AI SmartMeet</span>
            </div>
            <h1 className="text-2xl md:text-3xl font-extrabold text-slate-900 tracking-tight mt-1.5">
              Cài đặt Hệ thống & Lõi AI
            </h1>
            <p className="text-xs md:text-sm text-slate-500 mt-1">
              Quản lý mô hình OpenAI Whisper, Google Gemini API, kết nối WebRTC P2P và kiểm tra thiết bị
            </p>
          </div>

          {/* Save Button */}
          <button
            onClick={handleSaveSettings}
            disabled={isSaving}
            className={`text-white px-5 py-2.5 rounded-full font-semibold text-xs flex items-center justify-center gap-2 shadow-md hover:shadow-lg transition-all self-start sm:self-auto cursor-pointer ${
              isSaving
                ? 'bg-blue-600 opacity-80 cursor-wait'
                : 'bg-blue-800 hover:bg-blue-900'
            }`}
          >
            {isSaving ? (
              <>
                <RotateCcw className="w-4 h-4 animate-spin text-white" />
                <span>Đang lưu...</span>
              </>
            ) : savedToast ? (
              <>
                <Check className="w-4 h-4 text-emerald-300" />
                <span>Đã lưu thành công!</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>Lưu thay đổi</span>
              </>
            )}
          </button>
        </header>

        {/* Setting Navigation Tabs */}
        <div className="flex items-center gap-2 border-b border-slate-200 pb-px overflow-x-auto">
          <button
            onClick={() => setActiveTab('ai')}
            className={`flex items-center gap-2 px-4 py-3 rounded-t-2xl font-bold text-xs transition-all border-b-2 -mb-px cursor-pointer whitespace-nowrap ${
              activeTab === 'ai'
                ? 'bg-white text-blue-900 border-blue-800 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800 border-transparent hover:bg-slate-100/60'
            }`}
          >
            <Bot className="w-4 h-4 text-blue-700" />
            <span>1. Lõi AI & Prompt</span>
          </button>

          <button
            onClick={() => setActiveTab('webrtc')}
            className={`flex items-center gap-2 px-4 py-3 rounded-t-2xl font-bold text-xs transition-all border-b-2 -mb-px cursor-pointer whitespace-nowrap ${
              activeTab === 'webrtc'
                ? 'bg-white text-blue-900 border-blue-800 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800 border-transparent hover:bg-slate-100/60'
            }`}
          >
            <Radio className="w-4 h-4 text-emerald-600" />
            <span>2. Mạng WebRTC P2P</span>
          </button>

          <button
            onClick={() => setActiveTab('devices')}
            className={`flex items-center gap-2 px-4 py-3 rounded-t-2xl font-bold text-xs transition-all border-b-2 -mb-px cursor-pointer whitespace-nowrap ${
              activeTab === 'devices'
                ? 'bg-white text-blue-900 border-blue-800 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800 border-transparent hover:bg-slate-100/60'
            }`}
          >
            <Mic className="w-4 h-4 text-amber-600" />
            <span>3. Kiểm tra thiết bị</span>
          </button>

          <button
            onClick={() => setActiveTab('profile')}
            className={`flex items-center gap-2 px-4 py-3 rounded-t-2xl font-bold text-xs transition-all border-b-2 -mb-px cursor-pointer whitespace-nowrap ${
              activeTab === 'profile'
                ? 'bg-white text-blue-900 border-blue-800 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800 border-transparent hover:bg-slate-100/60'
            }`}
          >
            <User className="w-4 h-4 text-purple-600" />
            <span>4. Hồ sơ tài khoản</span>
          </button>
        </div>

        {/* Tab 1: AI & Prompt Settings */}
        {activeTab === 'ai' && (
          <div className="space-y-6">
            {/* Whisper Model Selection */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-sm space-y-4">
              <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
                <Cpu className="w-4 h-4 text-blue-700" />
                <h3>Chọn phiên bản mô hình Speech-to-Text (OpenAI Whisper)</h3>
              </div>
              <p className="text-xs text-slate-500">
                Lõi AI nhận dạng giọng nói tiếng Việt chạy trên Backend Python FastAPI
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-1">
                {[
                  {
                    id: 'tiny',
                    name: 'Whisper tiny',
                    params: '39M params',
                    speed: 'Siêu nhanh',
                    acc: 'Độ chính xác cơ bản',
                    badge: 'Nhẹ nhất',
                  },
                  {
                    id: 'base',
                    name: 'Whisper base',
                    params: '74M params',
                    speed: 'Nhanh',
                    acc: 'Chính xác tốt',
                    badge: 'Phổ biến',
                  },
                  {
                    id: 'medium',
                    name: 'Whisper medium',
                    params: '769M params',
                    speed: 'Cân bằng',
                    acc: 'Độ chính xác ~98.4%',
                    badge: 'Khuyên dùng cho Tiếng Việt',
                    recommended: true,
                  },
                  {
                    id: 'large-v3',
                    name: 'Whisper large-v3',
                    params: '1550M params',
                    speed: 'Cần GPU mạnh',
                    acc: 'Chính xác tuyệt đối',
                    badge: 'Yêu cầu VRAM cao',
                  },
                ].map((m) => (
                  <div
                    key={m.id}
                    onClick={() => setWhisperModel(m.id)}
                    className={`p-4 rounded-2xl border transition-all cursor-pointer relative flex flex-col justify-between ${
                      whisperModel === m.id
                        ? 'border-blue-600 bg-blue-50/50 ring-2 ring-blue-600/20'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div>
                      {m.recommended && (
                        <span className="absolute -top-2.5 right-3 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-800 text-white shadow-2xs">
                          {m.badge}
                        </span>
                      )}
                      <div className="font-bold text-slate-900 text-sm">{m.name}</div>
                      <div className="text-[11px] text-slate-500 font-mono mt-0.5">{m.params}</div>
                    </div>
                    <div className="mt-4 pt-3 border-t border-slate-100 text-[11px] space-y-1">
                      <div className="text-slate-600">⚡ {m.speed}</div>
                      <div className="font-semibold text-emerald-700">🎯 {m.acc}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* LLM API Key Configuration */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-sm space-y-4">
              <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
                <Sparkles className="w-4 h-4 text-amber-500" />
                <h3>Cấu hình API Mô hình Ngôn ngữ Lớn (LLM)</h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Gemini Provider */}
                <div
                  onClick={() => setAiProvider('gemini')}
                  className={`p-4 rounded-2xl border cursor-pointer transition-all ${
                    aiProvider === 'gemini'
                      ? 'border-blue-600 bg-blue-50/40 ring-2 ring-blue-600/20'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-slate-900">Google Gemini API</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                      Khuyên dùng (Đồ án VKU)
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Mô hình Google Gemini Flash xử lý ngữ cảnh dài, tóm tắt tiếng Việt cực tốt
                  </p>
                </div>

                {/* OpenAI Provider */}
                <div
                  onClick={() => setAiProvider('openai')}
                  className={`p-4 rounded-2xl border cursor-pointer transition-all ${
                    aiProvider === 'openai'
                      ? 'border-blue-600 bg-blue-50/40 ring-2 ring-blue-600/20'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-slate-900">OpenAI API (GPT-4o)</span>
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                      Tùy chọn
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Dùng API OpenAI cho trường hợp cần đồng bộ chung hệ sinh thái
                  </p>
                </div>
              </div>

              {/* Trạng thái AI Hệ thống & Tùy chọn Key cá nhân (BYOK) */}
              <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center flex-shrink-0 shadow-xs">
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-emerald-950">
                        {geminiApiKey || openaiApiKey
                          ? 'Đang ưu tiên API Key cá nhân của bạn'
                          : 'Đang sử dụng AI Hệ thống (Mặc định cho mọi tài khoản)'}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                        {hasSystemGeminiKey || hasSystemWhisperKey ? 'Sẵn sàng' : 'Chế độ Fallback'}
                      </span>
                    </div>
                    <p className="text-[11px] text-emerald-800/80 mt-0.5 leading-relaxed">
                      Mọi tài khoản đều có thể dùng AI Tóm tắt (Gemini) & Nhận dạng giọng nói (Whisper/LiveSTT) ngay mà không cần tự cấu hình Key.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                  {(geminiApiKey || openaiApiKey) && (
                    <button
                      type="button"
                      onClick={clearPersonalApiKeys}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-semibold transition-colors cursor-pointer"
                    >
                      Dùng lại AI Hệ thống
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowCustomKeys((prev) => !prev)}
                    className="px-3 py-1.5 rounded-xl bg-white hover:bg-emerald-100/60 text-emerald-900 border border-emerald-200 text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    {showCustomKeys ? 'Thu gọn Key cá nhân' : 'Tùy chọn: Dùng Key riêng'}
                  </button>
                </div>
              </div>

              {/* API Key Input (Tùy chọn nâng cao - mặc định ẩn, không lộ key hệ thống) */}
              {showCustomKeys && (
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Gemini LLM Key */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-slate-700">
                          Google Gemini API Key cá nhân (Tùy chọn)
                        </label>
                        <span className="text-[10px] text-blue-700 font-semibold">Để trống = Dùng AI Hệ thống</span>
                      </div>
                      <div className="relative">
                        <input
                          type={showApiKey ? 'text' : 'password'}
                          value={geminiApiKey}
                          onChange={(e) => setGeminiApiKey(e.target.value)}
                          placeholder="Để trống để dùng AI Hệ thống..."
                          className="w-full pl-4 pr-11 py-2.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white text-slate-800"
                        />
                        <button
                          type="button"
                          onClick={() => setShowApiKey((prev) => !prev)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    {/* Whisper STT Key (OpenAI hoặc Groq Free) */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-slate-700">
                          OpenAI Whisper / Groq Key cá nhân (Tùy chọn)
                        </label>
                        <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                          Hỗ trợ Groq Free (gsk_...)
                        </span>
                      </div>
                      <div className="relative">
                        <input
                          type={showOpenaiKey ? 'text' : 'password'}
                          value={openaiApiKey}
                          onChange={(e) => setOpenaiApiKey(e.target.value)}
                          placeholder="Để trống để dùng Whisper Hệ thống..."
                          className="w-full pl-4 pr-11 py-2.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white text-slate-800"
                        />
                        <button
                          type="button"
                          onClick={() => setShowOpenaiKey((prev) => !prev)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          {showOpenaiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 italic">
                    * Mẹo: Nếu muốn dùng hạn mức riêng, có thể lấy API Key miễn phí tại{' '}
                    <a
                      href="https://console.groq.com/keys"
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-700 underline font-medium hover:text-blue-900"
                    >
                      console.groq.com/keys
                    </a>{' '}
                    hoặc{' '}
                    <a
                      href="https://aistudio.google.com/apikey"
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-700 underline font-medium hover:text-blue-900"
                    >
                      aistudio.google.com/apikey
                    </a>
                    . Nếu để trống và bấm Lưu, hệ thống sẽ tự dùng AI chung của SmartMeet.
                  </p>
                </div>
              )}
            </div>

            {/* Prompt Engineering System Prompt */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
                  <Bot className="w-4 h-4 text-blue-700" />
                  <h3>Cấu hình Prompt Engineering (System Prompt)</h3>
                </div>
                <button
                  onClick={handleResetPrompt}
                  className="flex items-center gap-1 text-xs text-blue-700 hover:text-blue-900 font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Khôi phục mặc định</span>
                </button>
              </div>
              <p className="text-xs text-slate-500">
                Câu lệnh chỉ đạo LLM phân tích bản transcript và trích xuất cấu trúc biên bản họp (Overview, Decisions, Action Items)
              </p>

              <textarea
                rows={5}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                className="w-full p-4 text-xs font-mono bg-slate-50 border border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white leading-relaxed text-slate-800"
              />
            </div>
          </div>
        )}

        {/* Tab 2: WebRTC & P2P Settings */}
        {activeTab === 'webrtc' && (
          <div className="space-y-6">
            {/* P2P Architecture Overview */}
            <div className="bg-emerald-950/20 border border-emerald-500/30 rounded-3xl p-6 space-y-3">
              <div className="flex items-center gap-2 text-emerald-900 font-bold text-sm">
                <Radio className="w-4 h-4 text-emerald-600" />
                <span>Kiến trúc Mạng Ngang Hàng WebRTC (Full Mesh P2P)</span>
              </div>
              <p className="text-xs text-emerald-900/80 leading-relaxed max-w-3xl">
                Hệ thống kết nối trực tiếp giữa các trình duyệt mà không truyền âm thanh/hình ảnh qua
                server trung gian. Máy chủ Signaling (Node.js/Socket.io hoặc PeerJS) chỉ hỗ trợ bắt tay
                ICE Candidates ban đầu, sau đó kết nối hoàn toàn P2P, bảo mật và giảm tối đa chi phí hạ tầng.
              </p>
            </div>

            {/* STUN / TURN Configuration */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-sm space-y-4">
              <h3 className="font-bold text-slate-900 text-base">Cấu hình Máy chủ NAT Traversal (STUN / TURN)</h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">Máy chủ STUN (Public Google)</label>
                  <input
                    type="text"
                    value={stunServer}
                    onChange={(e) => setStunServer(e.target.value)}
                    className="w-full px-4 py-2.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <p className="text-[11px] text-slate-400">Giúp xác định Public IP của người dùng sau NAT</p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">Máy chủ TURN (Fallback Relay)</label>
                  <input
                    type="text"
                    value={turnServer}
                    onChange={(e) => setTurnServer(e.target.value)}
                    className="w-full px-4 py-2.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <p className="text-[11px] text-slate-400">Dự phòng khi mạng chặn kết nối P2P trực tiếp</p>
                </div>
              </div>
            </div>

            {/* Codec & Encryption */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-sm space-y-4">
              <h3 className="font-bold text-slate-900 text-base">Mã hóa & Chuẩn nén âm thanh</h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">Bộ giải mã âm thanh (Audio Codec)</label>
                  <select
                    value={audioCodec}
                    onChange={(e) => setAudioCodec(e.target.value)}
                    className="w-full px-4 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="OPUS (16kHz / Mono, tối ưu cho Whisper)">
                      OPUS (16kHz / Mono - Tối ưu cho Whisper)
                    </option>
                    <option value="OPUS (48kHz / Stereo - Nhạc & Phòng họp)">
                      OPUS (48kHz / Stereo)
                    </option>
                    <option value="G.711 (PCMU/PCMA)">G.711 (Legacy)</option>
                  </select>
                </div>

                <div className="flex items-center justify-between p-4 rounded-2xl bg-slate-50 border border-slate-200">
                  <div>
                    <div className="text-xs font-bold text-slate-900">Mã hóa đầu cuối E2EE (DTLS/SRTP)</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Bảo vệ luồng video và voice giữa các peer</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={encryptionEnabled}
                    onChange={(e) => setEncryptionEnabled(e.target.checked)}
                    className="w-4 h-4 text-blue-600 rounded cursor-pointer"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 3: Device Tester */}
        {activeTab === 'devices' && (
          <div className="space-y-6">
            {/* Microphone Test */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
                  <Mic className="w-4 h-4 text-blue-700" />
                  <h3>1. Kiểm tra Microphone</h3>
                  {isTestingMic && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 animate-pulse">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      Đang thu âm
                    </span>
                  )}
                </div>
                <button
                  onClick={toggleTestMic}
                  className={`px-4 py-2 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-all shadow-xs cursor-pointer ${
                    isTestingMic
                      ? 'bg-rose-600 hover:bg-rose-700 text-white'
                      : 'bg-blue-800 hover:bg-blue-900 text-white'
                  }`}
                >
                  {isTestingMic ? (
                    <>
                      <MicOff className="w-3.5 h-3.5" />
                      <span>Dừng kiểm tra</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-3.5 h-3.5" />
                      <span>Kiểm tra Micro</span>
                    </>
                  )}
                </button>
              </div>

              {/* Lỗi cấp quyền nếu có */}
              {micError && (
                <div className="p-3.5 bg-rose-50 border border-rose-200/80 rounded-2xl text-xs text-rose-800 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Lỗi truy cập Micro: </span>
                    <span className="text-rose-700">{micError}</span>
                  </div>
                </div>
              )}

              {/* Volume VU Meter */}
              <div className="space-y-2 bg-slate-50 p-4 rounded-2xl border border-slate-200/60">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-600 font-medium">
                    {isTestingMic
                      ? micLevel > 5
                        ? '🎙️ Đang nhận tín hiệu âm thanh...'
                        : 'Đang lắng nghe âm thanh...'
                      : 'Trạng thái: Chưa kích hoạt'}
                  </span>
                  <span className="font-mono font-bold text-slate-800 bg-white px-2 py-0.5 rounded-md border border-slate-200 text-xs">
                    {micLevel}%
                  </span>
                </div>

                <div className="w-full h-3.5 bg-slate-200/70 rounded-full overflow-hidden p-0.5 border border-slate-300/60 shadow-inner">
                  <div
                    style={{ width: `${micLevel}%` }}
                    className={`h-full rounded-full transition-all duration-75 ease-out ${
                      micLevel > 75
                        ? 'bg-gradient-to-r from-emerald-500 via-amber-500 to-rose-500'
                        : micLevel > 35
                        ? 'bg-gradient-to-r from-blue-500 to-emerald-500'
                        : 'bg-blue-600'
                    }`}
                  />
                </div>

                <div className="flex justify-between text-[10px] text-slate-400 font-medium pt-0.5">
                  <span>0% (Im lặng)</span>
                  <span className="text-emerald-600 font-semibold">40% - 75% (Tiêu chuẩn)</span>
                  <span>100% (Cao)</span>
                </div>
              </div>
            </div>

            {/* Camera Test */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
                  <Video className="w-4 h-4 text-blue-700" />
                  <h3>2. Kiểm tra Camera</h3>
                  {isTestingCam && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 animate-pulse">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      Camera đang mở
                    </span>
                  )}
                </div>
                <button
                  onClick={toggleTestCam}
                  className={`px-4 py-2 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-all shadow-xs cursor-pointer ${
                    isTestingCam
                      ? 'bg-rose-600 hover:bg-rose-700 text-white'
                      : 'bg-blue-800 hover:bg-blue-900 text-white'
                  }`}
                >
                  {isTestingCam ? (
                    <>
                      <VideoOff className="w-3.5 h-3.5" />
                      <span>Tắt Camera</span>
                    </>
                  ) : (
                    <>
                      <Video className="w-3.5 h-3.5" />
                      <span>Bật Camera</span>
                    </>
                  )}
                </button>
              </div>

              {/* Lỗi truy cập Camera nếu có */}
              {camError && (
                <div className="p-3.5 bg-rose-50 border border-rose-200/80 rounded-2xl text-xs text-rose-800 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Lỗi Camera: </span>
                    <span className="text-rose-700">{camError}</span>
                  </div>
                </div>
              )}

              {/* Camera Preview Box */}
              <div className="w-full max-w-lg aspect-video rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden flex items-center justify-center relative shadow-inner">
                {isTestingCam ? (
                  <>
                    <video
                      ref={testVideoRef}
                      autoPlay
                      playsInline
                      muted
                      className="w-full h-full object-cover transform -scale-x-100"
                    />
                    <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-black/60 backdrop-blur-xs text-[11px] text-white flex items-center gap-1.5 font-medium">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                      <span>Live Preview</span>
                    </div>
                  </>
                ) : (
                  <div className="text-center text-slate-400 space-y-1.5 p-6">
                    <div className="w-10 h-10 rounded-2xl bg-slate-800 flex items-center justify-center mx-auto text-slate-500">
                      <Video className="w-5 h-5" />
                    </div>
                    <p className="text-xs font-medium text-slate-400">Camera đang tắt</p>
                  </div>
                )}
              </div>
            </div>

            {/* Speaker Test */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
                  <Volume2 className="w-4 h-4 text-blue-700" />
                  <h3>3. Kiểm tra Loa / Tai nghe</h3>
                  {isPlayingSpeaker && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200 animate-pulse">
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                      Đang phát âm thanh...
                    </span>
                  )}
                </div>
                <button
                  onClick={handleTestSpeaker}
                  disabled={isPlayingSpeaker}
                  className={`px-4 py-2 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-all shadow-xs cursor-pointer ${
                    isPlayingSpeaker
                      ? 'bg-blue-100 text-blue-800 cursor-not-allowed'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-800 hover:text-slate-900'
                  }`}
                >
                  <Volume2 className={`w-3.5 h-3.5 ${isPlayingSpeaker ? 'animate-bounce text-blue-600' : ''}`} />
                  <span>{isPlayingSpeaker ? 'Đang phát...' : 'Kiểm tra loa'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Tab 4: Account & Workspace Profile */}
        {activeTab === 'profile' && (
          <div className="space-y-6">
            {/* User Overview Card */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-blue-700 to-indigo-600 text-white font-extrabold text-lg flex items-center justify-center shadow-md">
                  {(profile.fullName || profile.name || 'VKU')
                    .trim()
                    .split(' ')
                    .map((n) => n[0])
                    .join('')
                    .slice(0, 2)
                    .toUpperCase() || 'VK'}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-slate-900">
                      {profile.fullName || profile.name || 'Người dùng VKU'}
                    </h2>
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                      {profile.role || 'Member'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 font-medium mt-0.5">{profile.email}</p>
                </div>
              </div>

              <div className="px-3.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span className="font-semibold">{profile.workspacePlan || 'Pro Workspace'}</span>
              </div>
            </div>

            {/* Student & Workspace Profile Details */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-sm space-y-4">
              <h3 className="font-bold text-slate-900 text-base">Thông tin Sinh viên & Không gian làm việc</h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Họ và tên</label>
                  <input
                    type="text"
                    value={profile.fullName}
                    onChange={(e) => setProfile({ ...profile, fullName: e.target.value })}
                    placeholder="Nhập họ và tên..."
                    className="w-full px-4 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white transition-all"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700">Email trường VKU</label>
                    <span className="text-[10px] text-slate-400 font-medium">Cố định</span>
                  </div>
                  <input
                    type="email"
                    disabled
                    value={profile.email}
                    className="w-full px-4 py-2.5 text-xs bg-slate-100 text-slate-500 border border-slate-200 rounded-xl cursor-not-allowed"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Mã số sinh viên (MSSV)</label>
                  <input
                    type="text"
                    value={profile.studentId || ''}
                    onChange={(e) => setProfile({ ...profile, studentId: e.target.value })}
                    placeholder="VD: 22IT001"
                    className="w-full px-4 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white transition-all"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Lớp sinh hoạt / Chuyên ngành</label>
                  <input
                    type="text"
                    value={profile.className || ''}
                    onChange={(e) => setProfile({ ...profile, className: e.target.value })}
                    placeholder="VD: 22IT1 - Kỹ thuật Phần mềm"
                    className="w-full px-4 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white transition-all"
                  />
                </div>

                <div className="space-y-1 md:col-span-2">
                  <label className="text-xs font-bold text-slate-700">Khoa / Đơn vị đào tạo</label>
                  <input
                    type="text"
                    value={profile.faculty || 'Khoa Khoa học Máy tính'}
                    onChange={(e) => setProfile({ ...profile, faculty: e.target.value })}
                    placeholder="VD: Khoa Khoa học Máy tính"
                    className="w-full px-4 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white transition-all"
                  />
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-blue-50/60 border border-blue-100 text-xs text-blue-900 flex items-center justify-between mt-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-700" />
                  <div>
                    <span className="font-bold">Gói tài khoản: </span>
                    <span>{profile.workspacePlan || 'Pro Workspace'} (Dành cho Nghiên cứu & Giảng dạy VKU)</span>
                  </div>
                </div>
                <span className="px-2.5 py-0.5 rounded-full bg-blue-800 text-white font-bold text-[10px]">
                  ACTIVE
                </span>
              </div>
            </div>

            {/* Logout / Danger Action */}
            <div className="bg-white rounded-3xl border border-rose-100 p-6 shadow-sm flex items-center justify-between">
              <div>
                <h4 className="font-bold text-rose-900 text-sm">Đăng xuất khỏi phiên làm việc</h4>
                <p className="text-xs text-slate-500 mt-0.5">Xóa session và đưa người dùng về màn hình đăng nhập</p>
              </div>
              <button
                onClick={() => (onLogout ? onLogout() : alert('Đã đăng xuất!'))}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Đăng xuất</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
