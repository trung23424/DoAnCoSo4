import {
  collection,
  doc,
  setDoc,
  getDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  arrayUnion,
} from 'firebase/firestore';
import { db } from './firebase';
import { dedupeTranscriptItems } from './aiService';

/**
 * Service Quản lý Cuộc họp với Cloud Firestore
 * Hỗ trợ lưu trữ theo tài khoản riêng (Data Isolation) & Đồng bộ thời gian thực
 */

/**
 * 1. Tạo cuộc họp mới và lưu trực tiếp lên Cloud Firestore
 * Gắn liền với hostId và hostEmail của tài khoản đang đăng nhập
 */
export const createMeetingInFirestore = async (config, currentUser) => {
  const meetingId =
    config.roomId || `asm-${Math.random().toString(36).substring(2, 8)}`;
  const now = new Date();

  // Định dạng ngày và giờ theo chuẩn Việt Nam
  const dateStr = now.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timeStr = now.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
  });

  const hostId = currentUser?.id || currentUser?.uid || 'guest';
  const hostName = currentUser?.name || currentUser?.fullName || 'Thành viên VKU';
  const hostEmail = (currentUser?.email || 'user@vku.udn.vn').trim().toLowerCase();

  const newMeeting = {
    id: meetingId,
    title: config.title?.trim() || 'Cuộc họp trực tuyến mới',
    date: dateStr,
    time: `${timeStr} - Vừa tạo`,
    duration: '00:00',
    hostId: hostId,
    hostName: hostName,
    hostEmail: hostEmail,
    host: hostName,
    status: 'ready', // 'ready' | 'processing' | 'completed'
    summaryStatus: 'Sẵn sàng ghi âm & tóm tắt AI',
    peersCount: 1,
    language: config.language || 'vi',
    autoRecord: config.autoRecord !== undefined ? config.autoRecord : true,
    initialMic: config.initialMic !== undefined ? config.initialMic : true,
    initialCam: config.initialCam !== undefined ? config.initialCam : true,
    participants: [hostEmail],
    participantIds: [hostId],
    chatMessages: [],
    network: 'P2P Mesh WebRTC',
    createdAt: now.toISOString(),
  };

  // 1. Lưu thông tin phòng họp vào collection 'meetings'
  const meetingRef = doc(db, 'meetings', meetingId);
  await setDoc(meetingRef, newMeeting);

  // 2. Khởi tạo sẵn tài liệu biên bản AI ban đầu trong collection 'meeting_details'
  try {
    const detailsRef = doc(db, 'meeting_details', meetingId);
    await setDoc(detailsRef, {
      meetingId: meetingId,
      title: newMeeting.title,
      date: dateStr,
      host: hostName,
      language: newMeeting.language,
      summary: {
        executive: `Cuộc họp "${newMeeting.title}" do ${hostName} (${hostEmail}) khởi tạo vào ngày ${dateStr}. Sẵn sàng xử lý bởi OpenAI Whisper và Google Gemini 1.5 Pro.`,
        keyPoints: [
          'Khởi tạo phòng họp WebRTC P2P thành công',
          'Trợ lý AI SmartMeet sẵn sàng nhận diện giọng nói',
        ],
        decisions: [
          'Áp dụng ghi âm bảo mật MediaRecorder trên trình duyệt',
        ],
        actionItems: [
          {
            id: 'act-1',
            text: 'Mời các thành viên khác vào phòng họp bằng mã ' + meetingId,
            assignee: hostName,
            deadline: 'Hôm nay',
            completed: false,
          },
        ],
      },
      transcript: [],
      chatMessages: [],
      createdAt: now.toISOString(),
    });
  } catch (detailErr) {
    console.warn('Lưu meeting_details ban đầu:', detailErr);
  }

  return newMeeting;
};

/**
 * Lấy cấu hình phòng họp từ Firestore để kiểm tra quyền Chủ phòng và chế độ Phòng chờ
 */
export const getMeetingConfig = async (meetingId) => {
  if (!meetingId) return { exists: false, data: null };
  try {
    const snap = await getDoc(doc(db, 'meetings', meetingId));
    return {
      exists: snap.exists(),
      data: snap.exists() ? snap.data() : null,
    };
  } catch (err) {
    console.warn('[MeetingsService] Lỗi đọc cấu hình phòng:', err);
    return { exists: false, data: null };
  }
};

/**
 * Ghi nhận thành viên tham gia phòng họp (kể cả Guest vào bằng mã/link mời)
 * Để cuộc họp luôn xuất hiện trong "Cuộc họp gần đây" & "Meeting History" của cả Host và Guest
 */
export const addParticipantToMeeting = async (meetingId, user) => {
  if (!meetingId || !user) return;
  const userId = user.id || user.uid || '';
  const userEmail = (user.email || '').trim().toLowerCase();
  if (!userId && !userEmail) return;

  const updates = {};
  if (userId) updates.participantIds = arrayUnion(userId);
  if (userEmail) updates.participants = arrayUnion(userEmail);

  try {
    await setDoc(doc(db, 'meetings', meetingId), updates, { merge: true });
  } catch (err) {
    console.warn('[MeetingsService] Lỗi lưu participant vào meetings:', err?.message || err);
  }

  try {
    await setDoc(doc(db, 'meeting_details', meetingId), updates, { merge: true });
  } catch (err) {
    console.warn('[MeetingsService] Lỗi lưu participant vào meeting_details:', err?.message || err);
  }
};

/**
 * 2. Lắng nghe danh sách cuộc họp CÁ NHÂN theo thời gian thực (onSnapshot)
 * Bao gồm cả cuộc họp do người dùng TẠO (hostId) VÀ cuộc họp THAM GIA QUA LINK/MÃ (participantIds / participants)
 * Dùng cho: Meeting History cá nhân & Dashboard Home
 */
export const subscribeUserMeetings = (currentUser, callback) => {
  const userId = currentUser?.id || currentUser?.uid || '';
  const userEmail = (currentUser?.email || '').trim().toLowerCase();
  if (!userId && !userEmail) {
    callback([]);
    return () => {};
  }

  const meetingsCol = collection(db, 'meetings');
  const hostMap = new Map();
  const participantIdMap = new Map();
  const participantEmailMap = new Map();

  const emitMerged = () => {
    const mergedMap = new Map();
    [hostMap, participantIdMap, participantEmailMap].forEach((source) => {
      source.forEach((data, id) => {
        mergedMap.set(id, data);
      });
    });
    const meetings = Array.from(mergedMap.values());
    meetings.sort(
      (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
    );
    callback(meetings);
  };

  const unsubscribers = [];

  if (userId) {
    unsubscribers.push(
      onSnapshot(
        query(meetingsCol, where('hostId', '==', userId)),
        (snapshot) => {
          hostMap.clear();
          snapshot.forEach((docSnap) => {
            hostMap.set(docSnap.id, docSnap.data());
          });
          emitMerged();
        },
        (err) => {
          console.warn('Lỗi lắng nghe cuộc họp host Firestore:', err);
          emitMerged();
        }
      )
    );

    unsubscribers.push(
      onSnapshot(
        query(meetingsCol, where('participantIds', 'array-contains', userId)),
        (snapshot) => {
          participantIdMap.clear();
          snapshot.forEach((docSnap) => {
            participantIdMap.set(docSnap.id, docSnap.data());
          });
          emitMerged();
        },
        (err) => {
          console.warn('Lỗi lắng nghe cuộc họp tham gia (uid) Firestore:', err);
          emitMerged();
        }
      )
    );
  }

  if (userEmail) {
    unsubscribers.push(
      onSnapshot(
        query(meetingsCol, where('participants', 'array-contains', userEmail)),
        (snapshot) => {
          participantEmailMap.clear();
          snapshot.forEach((docSnap) => {
            participantEmailMap.set(docSnap.id, docSnap.data());
          });
          emitMerged();
        },
        (err) => {
          console.warn('Lỗi lắng nghe cuộc họp tham gia (email) Firestore:', err);
          emitMerged();
        }
      )
    );
  }

  return () => {
    unsubscribers.forEach((unsub) => {
      try {
        unsub();
      } catch (e) {}
    });
  };
};

/**
 * 2b. Lắng nghe TOÀN BỘ cuộc họp hệ thống theo thời gian thực (onSnapshot)
 * Dành riêng cho Admin Portal → Giám sát P2P Trực tiếp (AdminMeetingsTab)
 */
export const subscribeAllMeetings = (callback) => {
  const meetingsCol = collection(db, 'meetings');
  const q = query(meetingsCol);

  return onSnapshot(
    q,
    (snapshot) => {
      const meetings = [];
      snapshot.forEach((docSnap) => {
        meetings.push(docSnap.data());
      });

      meetings.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      callback(meetings);
    },
    (err) => {
      console.warn('Lỗi lắng nghe toàn bộ cuộc họp (Admin):', err);
      callback([]);
    }
  );
};

/**
 * 3. Xóa cuộc họp khỏi Cloud Firestore
 */
export const deleteMeetingFromFirestore = async (meetingId) => {
  if (!meetingId) return;
  await deleteDoc(doc(db, 'meetings', meetingId));
  try {
    await deleteDoc(doc(db, 'meeting_details', meetingId));
  } catch (e) {
    console.warn('Xóa meeting_details:', e);
  }
};

/**
 * 4. Lấy chi tiết biên bản cuộc họp từ Firestore
 * Tra cứu và hợp nhất từ cả 'meeting_details' và 'meetings'
 */
export const getMeetingDetailsFromFirestore = async (meetingId) => {
  if (!meetingId) return null;

  try {
    const detailsSnap = await getDoc(doc(db, 'meeting_details', meetingId));
    const meetingSnap = await getDoc(doc(db, 'meetings', meetingId));

    if (!detailsSnap.exists() && !meetingSnap.exists()) {
      return null;
    }

    const detailsData = detailsSnap.exists() ? detailsSnap.data() : {};
    const meetingData = meetingSnap.exists() ? meetingSnap.data() : {};

    // Ưu tiên bản summary có nội dung đầy đủ nhất
    const finalSummary =
      (detailsData.summary?.executive || detailsData.summary?.overview)
        ? detailsData.summary
        : (meetingData.summary?.executive || meetingData.summary?.overview)
        ? meetingData.summary
        : detailsData.summary || meetingData.summary || {};

    const finalTranscript = dedupeTranscriptItems(
      detailsData.transcript?.length > 0
        ? detailsData.transcript
        : meetingData.transcript || []
    );

    const chatMap = new Map();
    [
      ...(Array.isArray(meetingData.chatMessages) ? meetingData.chatMessages : []),
      ...(Array.isArray(detailsData.chatMessages) ? detailsData.chatMessages : []),
    ].forEach((msg) => {
      if (msg?.id && msg?.text) {
        chatMap.set(msg.id, msg);
      }
    });
    const finalChatMessages = Array.from(chatMap.values()).sort(
      (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
    );

    return {
      ...meetingData,
      ...detailsData,
      summary: finalSummary,
      transcript: finalTranscript,
      chatMessages: finalChatMessages,
    };
  } catch (err) {
    console.warn('Lỗi đọc chi tiết cuộc họp từ Firestore:', err);
    return null;
  }
};

/**
 * 5. Cập nhật thời lượng cuộc họp vào Cloud Firestore
 */
export const updateMeetingDurationInFirestore = async (
  meetingId,
  durationStr,
  durationSeconds = 0
) => {
  if (!meetingId) return;
  try {
    const meetingRef = doc(db, 'meetings', meetingId);
    await setDoc(
      meetingRef,
      {
        duration: durationStr || '00:00',
        durationSeconds: durationSeconds,
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('Lỗi cập nhật duration cuộc họp:', err);
  }
};

/**
 * 6. Lưu trạng thái tick hoàn thành Action Items lên Firestore (meetings & meeting_details)
 */
export const updateMeetingActionItemsInFirestore = async (meetingId, actionItems = []) => {
  if (!meetingId || !Array.isArray(actionItems)) return;
  try {
    await Promise.all([
      setDoc(
        doc(db, 'meeting_details', meetingId),
        { summary: { actionItems } },
        { merge: true }
      ),
      setDoc(
        doc(db, 'meetings', meetingId),
        { summary: { actionItems } },
        { merge: true }
      ),
    ]);
  } catch (err) {
    console.warn('[MeetingsService] Lỗi cập nhật trạng thái Action Items:', err?.message || err);
  }
};

/**
 * 7. Buộc kết thúc cuộc họp từ Admin Portal
 * Cập nhật status: 'completed', gắn cờ isForceClosed: true, lưu thời điểm đóng
 */
export const forceEndMeetingInFirestore = async (meetingId) => {
  if (!meetingId) return;
  const now = new Date();
  const timeStr = now.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
  });
  const meetingRef = doc(db, 'meetings', meetingId);
  await setDoc(
    meetingRef,
    {
      status: 'completed',
      summaryStatus: 'Cuộc họp đã được quản trị viên đóng',
      isForceClosed: true,
      closedAt: now.toISOString(),
      closedTime: timeStr,
      peersCount: 0,
    },
    { merge: true }
  );
};

