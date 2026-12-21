import {
  collection,
  getDocs,
  getDoc,
  doc,
  setDoc,
  deleteDoc,
} from 'firebase/firestore';
import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut,
  sendPasswordResetEmail,
} from 'firebase/auth';
import { auth, db } from './firebase';
import { onAuthStateChanged } from 'firebase/auth';

/**
 * Helper: Đợi Firebase Auth xác thực xong trước khi truy vấn Firestore
 * Giải quyết lỗi F5 reload trực tiếp vào Admin → auth chưa sẵn sàng → Firestore trả rỗng
 */
const waitForAuth = () => {
  return new Promise((resolve) => {
    if (auth.currentUser) {
      resolve(auth.currentUser);
      return;
    }
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      unsubscribe();
      resolve(user);
    });
    // Timeout tối đa 5 giây (trường hợp chưa đăng nhập)
    setTimeout(() => resolve(null), 5000);
  });
};

/**
 * Gửi email đặt lại mật khẩu cho thành viên
 */
export const sendResetPasswordEmailToUser = async (email) => {
  if (!email) throw new Error('Email không hợp lệ');
  try {
    await sendPasswordResetEmail(auth, email.trim());
    return true;
  } catch (err) {
    console.error('Lỗi gửi email reset mật khẩu:', err);
    throw err;
  }
};

const firebaseConfig = {
  apiKey: "AIzaSyDmGuR7vEZAblpwaydDlxE4wWd5_J___oc",
  authDomain: "ai-smartmeet.firebaseapp.com",
  projectId: "ai-smartmeet",
  storageBucket: "ai-smartmeet.firebasestorage.app",
  messagingSenderId: "139588397884",
  appId: "1:139588397884:web:ef125e663028ec13cf4c39",
  measurementId: "G-0TJ05LGREL"
};

/**
 * Dịch vụ Quản trị Hệ thống & Phân quyền Cấp cao (RBAC) - Cloud Firestore
 * Dành cho đồ án AI SmartMeet (Khoa Khoa học Máy tính - VKU)
 */

/**
 * Lấy danh sách toàn bộ người dùng từ Cloud Firestore
 * Kết hợp thông minh với danh sách sinh viên & giảng viên ban đầu
 */
export const fetchAdminUsersFromFirestore = async () => {
  try {
    // 1. Chờ Firebase Auth khôi phục phiên sau khi F5 (đảm bảo quyền truy vấn)
    await waitForAuth();

    const usersCol = collection(db, 'users');
    const getDocsPromise = getDocs(usersCol);
    const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve(null), 8000));
    const snapshot = await Promise.race([getDocsPromise, timeoutPromise]);

    const firestoreUsers = [];
    if (snapshot && !snapshot.empty) {
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        const displayName = data.fullName || data.name || 'Người dùng VKU';
        const initials = displayName
          .trim()
          .split(' ')
          .map((n) => n[0])
          .join('')
          .slice(0, 2)
          .toUpperCase() || 'SV';

        firestoreUsers.push({
          id: docSnap.id,
          name: displayName,
          fullName: displayName,
          email: data.email || 'chua-co-email@vku.udn.vn',
          studentId: data.studentId || `VKU-${docSnap.id.slice(0, 5).toUpperCase()}`,
          className: data.className || '',
          faculty: data.faculty || 'Khoa Khoa học Máy tính',
          role: data.role || (data.email?.toLowerCase().includes('admin') ? 'Admin' : 'Member'),
          status: data.status || 'Active',
          meetingsCreated: data.meetingsCreated || 0,
          lastActive: data.lastActive || 'Gần đây',
          avatar: data.avatar || initials,
          plan: data.plan || 'Pro Workspace',
          createdAt: data.createdAt || null,
        });
      });

      // Lưu bộ nhớ đệm LocalStorage để khi F5 trang Admin sẽ nạp tức thì 0ms
      if (firestoreUsers.length > 0) {
        try {
          localStorage.setItem('ai_smartmeet_admin_users', JSON.stringify(firestoreUsers));
        } catch (e) {}
      }
      return firestoreUsers;
    }

    // Nếu snapshot rỗng/timeout, lấy từ bộ nhớ đệm dự phòng
    try {
      const cached = localStorage.getItem('ai_smartmeet_admin_users');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed.length > 0) return parsed;
      }
    } catch (e) {}

    // Trả về 100% danh sách tài khoản thực tế đọc từ Cloud Firestore
    return firestoreUsers;
  } catch (error) {
    console.warn('Lỗi đọc danh sách người dùng Firestore:', error);
    try {
      const cached = localStorage.getItem('ai_smartmeet_admin_users');
      if (cached) return JSON.parse(cached);
    } catch (e) {}
    return [];
  }
};

/**
 * Cập nhật vai trò người dùng (Admin / Host / Member) trên Cloud Firestore
 */
export const updateUserRoleInFirestore = async (userId, newRole) => {
  if (!userId) throw new Error('User ID không hợp lệ');

  try {
    const userRef = doc(db, 'users', userId);
    await setDoc(
      userRef,
      {
        role: newRole,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    return true;
  } catch (error) {
    console.error('Lỗi cập nhật vai trò Firestore:', error);
    throw error;
  }
};

/**
 * Bật / tắt trạng thái kích hoạt tài khoản (Active <-> Inactive) trên Cloud Firestore
 * Khi Inactive, người dùng sẽ bị hệ thống chặn đăng nhập
 */
export const toggleUserStatusInFirestore = async (userId, currentStatus) => {
  if (!userId) throw new Error('User ID không hợp lệ');

  const newStatus = currentStatus === 'Active' ? 'Inactive' : 'Active';
  try {
    const userRef = doc(db, 'users', userId);
    await setDoc(
      userRef,
      {
        status: newStatus,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    return newStatus;
  } catch (error) {
    console.error('Lỗi cập nhật trạng thái kích hoạt Firestore:', error);
    throw error;
  }
};

/**
 * Cập nhật thông tin chi tiết người dùng trên Cloud Firestore
 */
export const updateUserInFirestore = async (userId, updatedData) => {
  if (!userId) throw new Error('User ID không hợp lệ');

  const displayName = (updatedData.name || updatedData.fullName || '').trim();
  const initials = displayName
    ? displayName
        .split(' ')
        .map((n) => n[0])
        .join('')
        .slice(0, 2)
        .toUpperCase()
    : undefined;

  const payload = {
    ...updatedData,
    updatedAt: new Date().toISOString(),
  };

  if (displayName) {
    payload.name = displayName;
    payload.fullName = displayName;
  }
  if (initials) {
    payload.avatar = initials;
  }
  if (updatedData.studentId) {
    payload.studentId = updatedData.studentId.trim().toUpperCase();
  }

  try {
    const userRef = doc(db, 'users', userId);
    await setDoc(userRef, payload, { merge: true });
    return true;
  } catch (error) {
    console.error('Lỗi cập nhật người dùng Firestore:', error);
    throw error;
  }
};

/**
 * Xóa vĩnh viễn tài khoản người dùng khỏi Cloud Firestore
 */
export const deleteUserFromFirestore = async (userId) => {
  if (!userId) throw new Error('User ID không hợp lệ');

  try {
    const userRef = doc(db, 'users', userId);
    await deleteDoc(userRef);
    return true;
  } catch (error) {
    console.error('Lỗi xóa tài khoản Firestore:', error);
    throw error;
  }
};

/**
 * Cấp mới tài khoản người dùng trên cả Firebase Authentication & Cloud Firestore
 */
export const createUserInFirestore = async (userData) => {
  const email = (userData.email || '').trim().toLowerCase();
  const password = (userData.password || 'password123').trim();
  const displayName = (userData.name || userData.fullName || 'Sinh viên VKU').trim();
  const initials = displayName
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'SV';

  let createdUid = userData.id;

  // 1. Nếu là tài khoản mới (chưa có id) và có email/mật khẩu -> Đăng ký vào Firebase Authentication
  if (!userData.id && email && password) {
    try {
      let secApp;
      const existingApps = getApps();
      const found = existingApps.find((a) => a.name === 'AdminSecondaryApp');
      if (found) {
        secApp = found;
      } else {
        secApp = initializeApp(firebaseConfig, 'AdminSecondaryApp');
      }

      const secAuth = getAuth(secApp);
      const userCred = await createUserWithEmailAndPassword(secAuth, email, password);
      if (userCred?.user) {
        createdUid = userCred.user.uid;
        try {
          await updateProfile(userCred.user, { displayName });
        } catch (pErr) {
          console.warn('Lỗi update displayName:', pErr);
        }
        await signOut(secAuth);
      }
    } catch (authErr) {
      console.warn('Lỗi tạo user trên Firebase Auth:', authErr);
      if (authErr.code === 'auth/email-already-in-use') {
        throw new Error('Email này đã được đăng ký tài khoản trên Firebase Authentication!');
      } else if (authErr.code === 'auth/weak-password') {
        throw new Error('Mật khẩu quá ngắn, vui lòng nhập tối thiểu 6 ký tự!');
      } else if (authErr.code === 'auth/invalid-email') {
        throw new Error('Địa chỉ email không đúng định dạng!');
      } else {
        throw new Error(`Lỗi tạo tài khoản Firebase: ${authErr.message || authErr.code}`);
      }
    }
  }

  const newId = createdUid || `u-${Date.now()}`;
  const userPayload = {
    id: newId,
    name: displayName,
    fullName: displayName,
    email: email,
    studentId: (userData.studentId || '24AI000').trim().toUpperCase(),
    role: userData.role || 'Member',
    faculty: userData.faculty || 'Khoa Khoa học Máy tính',
    className: userData.className || '',
    status: userData.status || 'Active',
    meetingsCreated: userData.meetingsCreated || 0,
    lastActive: 'Vừa xong',
    avatar: initials,
    plan: 'Pro Workspace',
    createdAt: userData.createdAt || new Date().toISOString(),
  };

  // 2. Lưu vào Cloud Firestore
  try {
    const userRef = doc(db, 'users', newId);
    await setDoc(userRef, userPayload, { merge: true });
    return userPayload;
  } catch (error) {
    console.error('Lỗi tạo tài khoản mới Firestore:', error);
    throw error;
  }
};


/**
 * 7. Xuất danh sách người dùng ra file CSV chuẩn UTF-8 with BOM
 * Mở đúng tiếng Việt trên Microsoft Excel mà không cần chỉnh encoding
 * @param {Array} users - Mảng users đang hiển thị trên bảng (đã lọc)
 */
export const exportUsersToCSV = (users) => {
  if (!users || users.length === 0) {
    throw new Error('Không có dữ liệu người dùng để xuất.');
  }

  // Tiêu đề các cột
  const headers = [
    'STT',
    'Họ và tên',
    'Email VKU',
    'Mã số sinh viên (MSSV)',
    'Khoa / Bộ môn',
    'Vai trò (RBAC)',
    'Trạng thái',
    'Số cuộc họp đã tạo',
  ];

  // Escape CSV: nếu giá trị chứa dấu phẩy, xuống dòng hoặc ngoặc kép → bọc trong ""
  const escapeCSV = (value) => {
    const str = String(value ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  // Dữ liệu từng dòng
  const rows = users.map((user, index) => [
    index + 1,
    escapeCSV(user.name || user.fullName || ''),
    escapeCSV(user.email || ''),
    escapeCSV(user.studentId || ''),
    escapeCSV(user.faculty || ''),
    escapeCSV(user.role || 'Member'),
    escapeCSV(user.status === 'Active' ? 'Hoạt động' : 'Đã khóa'),
    user.meetingsCreated || 0,
  ]);

  // Ghép thành chuỗi CSV
  const csvContent =
    headers.map(escapeCSV).join(',') +
    '\n' +
    rows.map((row) => row.join(',')).join('\n');

  // Thêm BOM (Byte Order Mark) để Excel nhận diện UTF-8
  const BOM = '\uFEFF';
  const blob = new Blob([BOM + csvContent], {
    type: 'text/csv;charset=utf-8;',
  });

  // Tạo tên file với ngày hiện tại
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const fileName = `danh-sach-sinh-vien-vku_${today}.csv`;

  // Tải xuống tự động qua thẻ <a> ẩn
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();

  // Dọn dẹp
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  return { fileName, totalUsers: users.length };
};

export const DEFAULT_AI_POLICIES = {
  maxRecordMinutes: 90,
  maxSummaryTokens: 16000,
  retentionDays: 30,
  autoAudioPurge: true,
};

/**
 * Đọc chính sách AI Quota từ Cloud Firestore (system_config/ai_policies)
 */
export const fetchAiPoliciesFromFirestore = async () => {
  try {
    await waitForAuth();
    const policyRef = doc(db, 'system_config', 'ai_policies');
    const snap = await getDoc(policyRef);
    if (snap.exists()) {
      const merged = { ...DEFAULT_AI_POLICIES, ...snap.data() };
      try {
        localStorage.setItem('ai_smartmeet_ai_policies', JSON.stringify(merged));
      } catch (e) {}
      return merged;
    }
  } catch (err) {
    console.warn('[AdminService] Không thể đọc AI policies từ Firestore:', err?.message || err);
  }
  return DEFAULT_AI_POLICIES;
};

/**
 * Lưu chính sách AI Quota lên Cloud Firestore (system_config/ai_policies)
 */
export const saveAiPoliciesToFirestore = async (policies) => {
  const payload = {
    ...DEFAULT_AI_POLICIES,
    ...(policies || {}),
    updatedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem('ai_smartmeet_ai_policies', JSON.stringify(payload));
  } catch (e) {}

  await waitForAuth();
  await setDoc(doc(db, 'system_config', 'ai_policies'), payload, { merge: true });
  return payload;
};
