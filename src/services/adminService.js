import {
  collection,
  getDocs,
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
    const usersCol = collection(db, 'users');
    const getDocsPromise = getDocs(usersCol);
    const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve(null), 2000));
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
    }

    // Trả về 100% danh sách tài khoản thực tế đọc từ Cloud Firestore
    return firestoreUsers;
  } catch (error) {
    console.warn('Lỗi đọc danh sách người dùng Firestore:', error);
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

