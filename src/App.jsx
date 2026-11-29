import React, { useState, useEffect } from 'react';
import DashboardView from './views/DashboardView';
import MeetingHistoryView from './views/MeetingHistoryView';
import MeetingDetailsView from './views/MeetingDetailsView';
import MeetingRoomView from './views/MeetingRoomView';
import SettingsView from './views/SettingsView';
import AuthView from './views/AuthView';
import AdminView from './views/AdminView';
import CreateMeetingModal from './views/components/CreateMeetingModal';
import { subscribeAuth, logoutUser } from './services/authService';
import { createMeetingInFirestore } from './services/meetingsService';

function App() {
  // 'home' | 'history' | 'settings' | 'admin' | 'meeting-room' | 'meeting-details' | 'auth'
  // Lưu giữ view hiện tại qua F5 để không bị nhảy về home
  const [currentView, setCurrentView] = useState(() => {
    try {
      return localStorage.getItem('ai_smartmeet_current_view') || 'home';
    } catch (e) {
      return 'home';
    }
  });
  const [selectedMeetingId, setSelectedMeetingId] = useState('asm-8f2k1q');

  // Thông tin người dùng đăng nhập hiện tại (ưu tiên nạp từ localStorage để hiển thị tức thì khi F5)
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const raw = localStorage.getItem('ai_smartmeet_user_profile');
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  });

  // Lưu mã phòng từ URL (?join=... hoặc ?room=...) để không bị mất sau khi đăng nhập
  const pendingJoinRoomRef = React.useRef(() => {
    try {
      const searchParams = new URLSearchParams(window.location.search);
      const joinId = searchParams.get('join') || searchParams.get('room');
      return joinId && joinId.trim() ? joinId.trim() : null;
    } catch (e) {
      return null;
    }
  });
  const initialPendingJoin =
    typeof pendingJoinRoomRef.current === 'function'
      ? pendingJoinRoomRef.current()
      : pendingJoinRoomRef.current;

  // Lắng nghe phiên đăng nhập thực tế từ Firebase Authentication (F5 không mất nick)
  useEffect(() => {
    pendingJoinRoomRef.current = initialPendingJoin;
    const unsubscribe = subscribeAuth((user) => {
      if (user) {
        setCurrentUser(user);
        const pendingId = pendingJoinRoomRef.current;
        if (pendingId) {
          pendingJoinRoomRef.current = null;
          setActiveRoomConfig({
            roomId: pendingId,
            title: `Phòng họp ${pendingId}`,
            isHost: false,
            initialMic: true,
            initialCam: true,
            autoRecord: true,
          });
          setCurrentView('meeting-room');
          return;
        }
        // Nếu đang ở màn hình auth thì chuyển vào view đã lưu hoặc home
        setCurrentView((prev) => {
          if (prev === 'auth') {
            try {
              return localStorage.getItem('ai_smartmeet_current_view') || 'home';
            } catch (e) {
              return 'home';
            }
          }
          return prev;
        });
      } else {
        setCurrentUser(null);
        setCurrentView('auth');
      }
    });

    return () => unsubscribe && unsubscribe();
  }, []);

  // RBAC Access Guard: Nếu đang ở view 'admin' nhưng tài khoản không phải Admin -> tự động chuyển về 'home'
  useEffect(() => {
    if (currentView === 'admin' && currentUser && currentUser.role !== 'Admin') {
      setCurrentView('home');
      try {
        localStorage.setItem('ai_smartmeet_current_view', 'home');
      } catch (e) {}
    }
  }, [currentView, currentUser]);

  // Hỗ trợ tham gia cuộc họp trực tiếp từ Link mời (?join=asm-xxxxxx hoặc ?room=asm-xxxxxx)
  useEffect(() => {
    if (initialPendingJoin && currentUser) {
      pendingJoinRoomRef.current = null;
      setActiveRoomConfig({
        roomId: initialPendingJoin,
        title: `Phòng họp ${initialPendingJoin}`,
        isHost: false,
        initialMic: true,
        initialCam: true,
        autoRecord: true,
      });
      setCurrentView('meeting-room');
    }
  }, []);

  // Modal tạo phòng họp mới
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [activeRoomConfig, setActiveRoomConfig] = useState(null);

  // Chuyển hướng Tab trên Sidebar & lưu lại vào localStorage
  const handleNavigate = (tab) => {
    // RBAC Guard: Kiểm tra quyền Admin trước khi cho phép vào Admin Portal
    if (tab === 'admin') {
      if (currentUser?.role !== 'Admin') {
        alert('Truy cập bị từ chối: Khu vực Quản trị viên chỉ dành riêng cho tài khoản có vai trò Admin.');
        return;
      }
    }

    if (
      tab === 'home' ||
      tab === 'history' ||
      tab === 'settings' ||
      tab === 'admin' ||
      tab === 'auth'
    ) {
      setCurrentView(tab);
      try {
        localStorage.setItem('ai_smartmeet_current_view', tab);
      } catch (e) {}
    }
  };

  // Cập nhật thông tin người dùng ngay lập tức từ Settings (đồng bộ toàn bộ App)
  const handleUpdateCurrentUser = (updatedProfile) => {
    if (!updatedProfile) return;
    setCurrentUser((prev) => {
      const merged = {
        ...(prev || {}),
        ...updatedProfile,
        name: updatedProfile.fullName || updatedProfile.name || prev?.name,
        fullName: updatedProfile.fullName || updatedProfile.name || prev?.fullName,
      };
      try {
        localStorage.setItem('ai_smartmeet_user_profile', JSON.stringify(merged));
        if (merged.id) {
          localStorage.setItem(`ai_smartmeet_profile_${merged.id}`, JSON.stringify(merged));
        }
      } catch (e) {}
      return merged;
    });
  };

  // Đăng xuất -> Gọi Firebase signOut và chuyển về AuthView
  const handleLogout = async () => {
    try {
      await logoutUser();
    } catch (e) {
      console.warn('Lỗi khi đăng xuất:', e);
    }
    try {
      localStorage.removeItem('ai_smartmeet_current_view');
      localStorage.removeItem('ai_smartmeet_user_profile');
    } catch (e) {}
    setCurrentUser(null);
    setCurrentView('auth');
  };

  // Đăng nhập thành công -> Cập nhật User và đưa về Home (hoặc vào thẳng phòng nếu có ?join=)
  const handleLoginSuccess = (user) => {
    if (user) {
      setCurrentUser(user);
    }
    const pendingId =
      typeof pendingJoinRoomRef.current === 'string' ? pendingJoinRoomRef.current : null;
    if (pendingId) {
      pendingJoinRoomRef.current = null;
      setActiveRoomConfig({
        roomId: pendingId,
        title: `Phòng họp ${pendingId}`,
        isHost: false,
        initialMic: true,
        initialCam: true,
        autoRecord: true,
      });
      setCurrentView('meeting-room');
      return;
    }
    setCurrentView('home');
  };

  // Mở màn hình biên bản cuộc họp
  const handleOpenSummary = (meetingId) => {
    setSelectedMeetingId(meetingId || 'asm-8f2k1q');
    setCurrentView('meeting-details');
  };

  // Mở Modal Tạo phòng họp mới
  const handleOpenCreateModal = () => {
    setIsCreateModalOpen(true);
  };

  // Xác nhận tạo phòng họp từ Modal -> Lưu vào Firestore và vào phòng họp ngay
  const handleConfirmCreateMeeting = async (config) => {
    const fullConfig = { ...config, isHost: true };
    try {
      await createMeetingInFirestore(fullConfig, currentUser);
    } catch (err) {
      console.warn('Lỗi khi lưu cuộc họp vào Firestore:', err);
    }
    setActiveRoomConfig(fullConfig);
    setIsCreateModalOpen(false);
    setCurrentView('meeting-room');
  };

  // Tham gia phòng họp bằng mã ID đã có (Vai trò Guest/Callee)
  const handleJoinMeeting = (roomId) => {
    if (!roomId || !roomId.trim()) return;
    const config = {
      roomId: roomId.trim(),
      title: `Phòng họp ${roomId.trim()}`,
      isHost: false,
      initialMic: true,
      initialCam: true,
      autoRecord: true,
    };
    setActiveRoomConfig(config);
    setCurrentView('meeting-room');
  };

  const [latestAudioResult, setLatestAudioResult] = useState(null);

  // Khi kết thúc họp và AI xử lý xong -> Chuyển sang xem biên bản họp
  const handleMeetingFinished = (meetingId, audioResult) => {
    if (audioResult) {
      setLatestAudioResult(audioResult);
      try {
        window.__latestMeetingAudio = audioResult;
      } catch (e) {}
    }
    setSelectedMeetingId(meetingId || 'asm-8f2k1q');
    setCurrentView('meeting-details');
  };

  // Quay lại màn hình trước (mặc định về home)
  const handleBackToDashboard = () => {
    setCurrentView('home');
  };

  return (
    <>
      {/* 1. Màn hình Đăng nhập / Đăng ký */}
      {currentView === 'auth' && (
        <AuthView onLoginSuccess={handleLoginSuccess} />
      )}

      {/* 2. Màn hình Home Dashboard */}
      {currentView === 'home' && (
        <DashboardView
          onNavigate={handleNavigate}
          onViewSummary={handleOpenSummary}
          onStartMeeting={handleOpenCreateModal}
          onJoinMeeting={handleJoinMeeting}
          currentUser={currentUser}
          onLogout={handleLogout}
        />
      )}

      {/* 3. Màn hình Kho Lịch sử Cuộc họp */}
      {currentView === 'history' && (
        <MeetingHistoryView
          onNavigate={handleNavigate}
          onViewSummary={handleOpenSummary}
          onStartMeeting={handleOpenCreateModal}
          currentUser={currentUser}
          onLogout={handleLogout}
        />
      )}

      {/* 4. Màn hình Cài đặt Hệ thống & Lõi AI */}
      {currentView === 'settings' && (
        <SettingsView
          onNavigate={handleNavigate}
          currentUser={currentUser}
          onLogout={handleLogout}
          onUpdateUser={handleUpdateCurrentUser}
        />
      )}

      {/* 5. Màn hình Quản trị viên Admin Portal (RBAC Guard) */}
      {currentView === 'admin' && (
        currentUser?.role === 'Admin' ? (
          <AdminView onBackToUserApp={() => handleNavigate('home')} />
        ) : (
          <DashboardView
            onNavigate={handleNavigate}
            onViewSummary={handleOpenSummary}
            onStartMeeting={handleOpenCreateModal}
            onJoinMeeting={handleJoinMeeting}
            currentUser={currentUser}
            onLogout={handleLogout}
          />
        )
      )}

      {/* 6. Màn hình Phòng họp trực tuyến WebRTC P2P */}
      {currentView === 'meeting-room' && (
        <MeetingRoomView
          onMeetingFinished={handleMeetingFinished}
          onExitRoom={handleBackToDashboard}
          roomConfig={activeRoomConfig}
          currentUser={currentUser}
        />
      )}

      {/* 6. Màn hình Chi tiết biên bản họp & AI Summary */}
      {currentView === 'meeting-details' && (
        <MeetingDetailsView
          meetingId={selectedMeetingId}
          audioResult={latestAudioResult}
          onBack={handleBackToDashboard}
        />
      )}

      {/* Popup / Modal Tạo phòng họp mới */}
      <CreateMeetingModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onConfirm={handleConfirmCreateMeeting}
      />
    </>
  );
}

export default App;
