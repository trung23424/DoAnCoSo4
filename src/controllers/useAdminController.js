import { useState, useMemo, useEffect } from 'react';
import adminData from '../models/adminMock.json';
import {
  subscribeAllMeetings,
  forceEndMeetingInFirestore,
} from '../services/meetingsService';
import {
  fetchAdminUsersFromFirestore,
  updateUserRoleInFirestore,
  toggleUserStatusInFirestore,
  deleteUserFromFirestore,
  createUserInFirestore,
  updateUserInFirestore,
  exportUsersToCSV,
  DEFAULT_AI_POLICIES,
  fetchAiPoliciesFromFirestore,
  saveAiPoliciesToFirestore,
} from '../services/adminService';

export default function useAdminController() {
  const [adminTab, setAdminTab] = useState('overview'); // 'overview' | 'users' | 'meetings' | 'ai-quota'

  // Ưu tiên nạp danh sách tài khoản từ bộ nhớ đệm LocalStorage để khi F5 hiển thị ngay 0ms (không bị chớp 0)
  const [users, setUsers] = useState(() => {
    try {
      const cached = localStorage.getItem('ai_smartmeet_admin_users');
      return cached ? JSON.parse(cached) : [];
    } catch (e) {
      return [];
    }
  });

  const [isLoadingUsers, setIsLoadingUsers] = useState(false);
  const [activeMeetings, setActiveMeetings] = useState([]);

  const [metrics, setMetrics] = useState(() => {
    let initialCount = 0;
    try {
      const cached = localStorage.getItem('ai_smartmeet_admin_users');
      if (cached) {
        const parsed = JSON.parse(cached);
        initialCount = parsed.length;
      }
    } catch (e) {}
    return {
      ...adminData.metrics,
      totalUsers: initialCount,
    };
  });

  const [aiEngineStats] = useState(adminData.aiEngineStats);

  // AI Policies (ưu tiên nạp cache để hiển thị tức thì, sau đó đồng bộ Firestore)
  const [policies, setPolicies] = useState(() => {
    try {
      const cached = localStorage.getItem('ai_smartmeet_ai_policies');
      return cached ? { ...DEFAULT_AI_POLICIES, ...JSON.parse(cached) } : DEFAULT_AI_POLICIES;
    } catch (e) {
      return DEFAULT_AI_POLICIES;
    }
  });

  // Tìm kiếm và lọc người dùng
  const [userSearch, setUserSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all'); // 'all' | 'Admin' | 'Host' | 'Member'

  // Modals state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [isPolicyModalOpen, setIsPolicyModalOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState(null);

  // Toast thông báo
  const [toastMessage, setToastMessage] = useState(null);

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 2500);
  };

  // Tải danh sách người dùng thực tế từ Cloud Firestore
  useEffect(() => {
    let isMounted = true;
    const loadUsers = async () => {
      // Chỉ hiện loading nếu chưa có dữ liệu trong cache
      if (users.length === 0) {
        setIsLoadingUsers(true);
      }
      try {
        const data = await fetchAdminUsersFromFirestore();
        if (isMounted && data && data.length > 0) {
          setUsers(data);
          try {
            localStorage.setItem('ai_smartmeet_admin_users', JSON.stringify(data));
          } catch (e) {}
          setMetrics((prev) => ({
            ...prev,
            totalUsers: data.length,
          }));
        }
      } catch (err) {
        console.warn('Lỗi load users từ Firestore:', err);
      } finally {
        if (isMounted) setIsLoadingUsers(false);
      }
    };

    loadUsers();
    return () => {
      isMounted = false;
    };
  }, []);

  // Tự động đồng bộ cache khi danh sách users thay đổi
  useEffect(() => {
    if (users.length > 0) {
      try {
        localStorage.setItem('ai_smartmeet_admin_users', JSON.stringify(users));
      } catch (e) {}
    }
  }, [users]);

  // Lắng nghe danh sách toàn bộ cuộc họp Cloud Firestore theo thời gian thực (Admin P2P Monitor)
  useEffect(() => {
    const unsubscribe = subscribeAllMeetings((allMeetings) => {
      setActiveMeetings(allMeetings || []);
    });

    return () => unsubscribe && unsubscribe();
  }, []);

  // Tải Chính sách AI Quota thực tế từ Cloud Firestore
  useEffect(() => {
    let isMounted = true;
    fetchAiPoliciesFromFirestore().then((loaded) => {
      if (isMounted && loaded) {
        setPolicies(loaded);
      }
    });
    return () => {
      isMounted = false;
    };
  }, []);

  // Mở modal tạo người dùng mới
  const handleOpenCreateModal = () => {
    setSelectedUser(null);
    setIsCreateModalOpen(true);
  };

  // Mở modal chỉnh sửa người dùng
  const handleOpenEditModal = (user) => {
    setSelectedUser(user);
    setIsEditModalOpen(true);
  };

  // Mở modal xác nhận xóa
  const handleOpenDeleteModal = (user) => {
    setSelectedUser(user);
    setIsDeleteModalOpen(true);
  };

  // Mở modal xem chi tiết
  const handleOpenViewModal = (user) => {
    setSelectedUser(user);
    setIsViewModalOpen(true);
  };

  // Thêm người dùng mới (Create)
  const handleCreateUser = async (newUser) => {
    try {
      const created = await createUserInFirestore(newUser);
      setUsers((prev) => [created, ...prev.filter((u) => u.id !== created.id)]);
      setMetrics((prev) => ({
        ...prev,
        totalUsers: prev.totalUsers + 1,
      }));
      setIsCreateModalOpen(false);
      showToast(`Đã cấp tài khoản thành công cho ${created.name}! Mật khẩu: ${newUser.password || 'password123'}`);
    } catch (e) {
      console.warn('Lỗi tạo user:', e);
      alert(e.message || 'Có lỗi xảy ra khi tạo tài khoản');
    }
  };

  // Cập nhật người dùng (Update)
  const handleUpdateUser = async (updatedData) => {
    if (!selectedUser) return;
    try {
      await updateUserInFirestore(selectedUser.id, updatedData);
      setUsers((prev) =>
        prev.map((u) => (u.id === selectedUser.id ? { ...u, ...updatedData } : u))
      );
      setIsEditModalOpen(false);
      showToast(`Đã cập nhật thông tin của ${updatedData.name || selectedUser.name}!`);
    } catch (e) {
      console.warn('Lỗi cập nhật user:', e);
      showToast('Có lỗi xảy ra khi cập nhật tài khoản');
    }
  };

  // Xác nhận xóa người dùng (Delete)
  const handleConfirmDelete = async () => {
    if (!selectedUser) return;
    const name = selectedUser.name;
    const userId = selectedUser.id;
    try {
      await deleteUserFromFirestore(userId);
      setUsers((prev) => prev.filter((u) => u.id !== userId));
      setMetrics((prev) => ({
        ...prev,
        totalUsers: Math.max(0, prev.totalUsers - 1),
      }));
      setIsDeleteModalOpen(false);
      showToast(`Đã xóa vĩnh viễn tài khoản ${name}!`);
    } catch (e) {
      console.warn('Lỗi xóa user:', e);
      showToast('Có lỗi xảy ra khi xóa tài khoản');
    }
  };

  // Thay đổi vai trò người dùng (Admin / Host / Member)
  const handleRoleChange = async (userId, newRole) => {
    const target = users.find((u) => u.id === userId);
    setUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, role: newRole } : u))
    );
    showToast(`Đã chuyển vai trò của ${target?.name} thành ${newRole}!`);

    try {
      await updateUserRoleInFirestore(userId, newRole);
    } catch (e) {
      console.warn('Lỗi cập nhật vai trò Firestore:', e);
    }
  };

  // Bật/tắt trạng thái hoạt động của tài khoản (Active <-> Inactive)
  const handleToggleStatus = async (userId) => {
    const target = users.find((u) => u.id === userId);
    if (!target) return;
    const newStatus = target.status === 'Active' ? 'Inactive' : 'Active';

    setUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, status: newStatus } : u))
    );
    showToast(
      newStatus === 'Inactive'
        ? `Đã khóa tài khoản của ${target.name}!`
        : `Đã kích hoạt lại tài khoản cho ${target.name}!`
    );

    try {
      await toggleUserStatusInFirestore(userId, target.status);
    } catch (e) {
      console.warn('Lỗi cập nhật trạng thái kích hoạt Firestore:', e);
    }
  };

  // Xuất danh sách Excel / CSV
  const handleExportUsers = () => {
    try {
      const result = exportUsersToCSV(users);
      showToast(`Đã xuất CSV thành công! (${result.totalUsers} tài khoản → ${result.fileName})`);
    } catch (err) {
      console.warn('Lỗi xuất CSV:', err);
      showToast(err.message || 'Có lỗi xảy ra khi xuất CSV');
    }
  };

  // Cập nhật chính sách AI Quota & lưu bền vững lên Cloud Firestore
  const handleSavePolicies = async (newPolicies) => {
    setPolicies(newPolicies);
    setIsPolicyModalOpen(false);
    try {
      const saved = await saveAiPoliciesToFirestore(newPolicies);
      setPolicies(saved);
      showToast('Đã lưu chính sách hạn mức AI lên Cloud Firestore!');
    } catch (err) {
      console.warn('Lỗi lưu AI policies:', err);
      showToast('Đã cập nhật tạm thời (không thể đồng bộ Firestore lúc này)');
    }
  };

  // Buộc kết thúc cuộc họp đang diễn ra (Admin Force End trên Cloud Firestore)
  const handleForceEndMeeting = async (meetingId) => {
    if (!meetingId) return;
    if (window.confirm(`Bạn có chắc chắn muốn buộc đóng phòng họp ${meetingId}?`)) {
      try {
        await forceEndMeetingInFirestore(meetingId);
        setActiveMeetings((prev) =>
          prev.map((m) =>
            m.id === meetingId ? { ...m, status: 'completed', peersCount: 0 } : m
          )
        );
        showToast(`Đã đóng phòng họp ${meetingId} thành công trên Cloud Firestore!`);
      } catch (err) {
        console.warn('Lỗi khi đóng phòng họp:', err);
        showToast('Có lỗi xảy ra khi đóng phòng họp');
      }
    }
  };

  // Làm mới phòng họp
  const handleRefreshMeetings = () => {
    showToast('Đã làm mới dữ liệu giám sát phòng họp P2P!');
  };

  // Lọc danh sách người dùng theo tên/email/mssv và vai trò
  const filteredUsers = useMemo(() => {
    let result = [...users];
    const query = userSearch.trim().toLowerCase();

    if (query) {
      result = result.filter(
        (u) =>
          u.name.toLowerCase().includes(query) ||
          u.email.toLowerCase().includes(query) ||
          u.studentId.toLowerCase().includes(query)
      );
    }

    if (roleFilter !== 'all') {
      result = result.filter((u) => u.role === roleFilter);
    }

    return result;
  }, [users, userSearch, roleFilter]);

  // Tính toán số liệu AI Quota thực tế từ danh sách cuộc họp trên Firestore
  const computedMetrics = useMemo(() => {
    let totalSeconds = 0;
    let totalWords = 0;
    let completedAiCount = 0;

    activeMeetings.forEach((m) => {
      if (typeof m.durationSeconds === 'number' && m.durationSeconds > 0) {
        totalSeconds += m.durationSeconds;
      } else if (typeof m.duration === 'string' && m.duration.includes(':')) {
        const parts = m.duration.split(':').map((n) => parseInt(n, 10) || 0);
        if (parts.length === 2) totalSeconds += parts[0] * 60 + parts[1];
      }

      if (typeof m.wordCount === 'number' && m.wordCount > 0) {
        totalWords += m.wordCount;
      } else if (Array.isArray(m.transcript)) {
        m.transcript.forEach((t) => {
          totalWords += (t?.text || '').trim().split(/\s+/).filter(Boolean).length;
        });
      }

      if (m.hasAiSummary || m.status === 'completed' || m.summary?.executive) {
        completedAiCount += 1;
      }
    });

    const totalMinutes = Math.floor(totalSeconds / 60);
    const remSec = totalSeconds % 60;
    const totalWhisperHours =
      totalSeconds === 0
        ? '0 phút'
        : totalMinutes >= 60
        ? `${(totalSeconds / 3600).toFixed(1)} giờ`
        : `${totalMinutes} phút ${remSec}s`;

    // Ước tính token tiếng Việt (~1.5 token/từ + 350 token prompt/biên bản)
    const estimatedTokens = Math.round(totalWords * 1.5 + completedAiCount * 350);
    const geminiTokensUsed = `${estimatedTokens.toLocaleString('vi-VN')} Tokens`;

    const storageMb = totalSeconds > 0 ? (totalSeconds / 60) * 1.88 : 0;
    const storageUsed =
      storageMb >= 1024
        ? `${(storageMb / 1024).toFixed(2)} GB`
        : `${storageMb.toFixed(1)} MB`;

    return {
      ...metrics,
      totalUsers: users.length || metrics.totalUsers,
      totalMeetings: activeMeetings.length,
      completedAiCount,
      totalWhisperHours,
      geminiTokensUsed,
      storageUsed,
    };
  }, [metrics, users.length, activeMeetings]);

  return {
    adminTab,
    setAdminTab,
    users,
    metrics: computedMetrics,
    aiEngineStats,
    policies,
    activeMeetings,
    userSearch,
    setUserSearch,
    roleFilter,
    setRoleFilter,
    filteredUsers,
    isLoadingUsers,
    toastMessage,
    // Modals
    isCreateModalOpen,
    setIsCreateModalOpen,
    isEditModalOpen,
    setIsEditModalOpen,
    isDeleteModalOpen,
    setIsDeleteModalOpen,
    isViewModalOpen,
    setIsViewModalOpen,
    isPolicyModalOpen,
    setIsPolicyModalOpen,
    selectedUser,
    // Handlers
    handleOpenCreateModal,
    handleOpenEditModal,
    handleOpenDeleteModal,
    handleOpenViewModal,
    handleCreateUser,
    handleUpdateUser,
    handleConfirmDelete,
    handleRoleChange,
    handleToggleStatus,
    handleExportUsers,
    handleSavePolicies,
    handleForceEndMeeting,
    handleRefreshMeetings,
  };
}
