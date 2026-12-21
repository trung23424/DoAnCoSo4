import { useState, useMemo, useEffect } from 'react';
import {
  subscribeUserMeetings,
  deleteMeetingFromFirestore,
} from '../services/meetingsService';

/**
 * Trích xuất tháng và năm từ cuộc họp (ưu tiên createdAt ISO, fallback sang date string)
 */
const extractMeetingMonthYear = (meeting) => {
  if (meeting?.createdAt) {
    const d = new Date(meeting.createdAt);
    if (!isNaN(d.getTime())) {
      const month = d.getMonth() + 1;
      const year = d.getFullYear();
      return {
        key: `${year}-${String(month).padStart(2, '0')}`,
        label: `Tháng ${month}, ${year}`,
        monthNum: month,
        yearNum: year,
      };
    }
  }

  if (meeting?.date) {
    // Hỗ trợ định dạng tiếng Việt: "21 thg 11, 2026", "21 Thg 11, 2026", "21/11/2026"
    const matchVi = meeting.date.match(/(?:thg\s*|tháng\s*|th)(\d{1,2})[^\d]*(\d{4})/i);
    if (matchVi) {
      const month = parseInt(matchVi[1], 10);
      const year = parseInt(matchVi[2], 10);
      if (month >= 1 && month <= 12 && year >= 2020) {
        return {
          key: `${year}-${String(month).padStart(2, '0')}`,
          label: `Tháng ${month}, ${year}`,
          monthNum: month,
          yearNum: year,
        };
      }
    }

    const matchSlash = meeting.date.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (matchSlash) {
      const month = parseInt(matchSlash[2], 10);
      const year = parseInt(matchSlash[3], 10);
      if (month >= 1 && month <= 12 && year >= 2020) {
        return {
          key: `${year}-${String(month).padStart(2, '0')}`,
          label: `Tháng ${month}, ${year}`,
          monthNum: month,
          yearNum: year,
        };
      }
    }
  }

  return null;
};

/**
 * Đổi thời lượng 'mm:ss' hoặc 'hh:mm:ss' thành số giây để so sánh sắp xếp
 */
const parseDurationToSeconds = (dur) => {
  if (!dur || typeof dur !== 'string') return 0;
  const parts = dur.split(':').map((p) => parseInt(p, 10) || 0);
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return 0;
};

export default function useMeetingHistoryController(currentUser) {
  const [meetings, setMeetings] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  // Bộ lọc trạng thái: 'all' | 'ready' | 'processing'
  const [statusFilter, setStatusFilter] = useState('all');

  // Bộ lọc theo tháng: 'all' | 'YYYY-MM'
  const [monthFilter, setMonthFilter] = useState('all');

  // Tiêu chí sắp xếp: 'newest' | 'oldest' | 'duration' | 'title'
  const [sortBy, setSortBy] = useState('newest');

  // Chế độ xem: 'grid' | 'table'
  const [viewMode, setViewMode] = useState('grid');

  // Lắng nghe danh sách cuộc họp thời gian thực từ Cloud Firestore
  useEffect(() => {
    if (!currentUser) return;

    setIsLoading(true);
    const unsubscribe = subscribeUserMeetings(currentUser, (firestoreMeetings) => {
      setMeetings(firestoreMeetings || []);
      setIsLoading(false);
    });

    return () => unsubscribe && unsubscribe();
  }, [currentUser]);

  // Quản lý Modal xác nhận xóa
  const [meetingToDelete, setMeetingToDelete] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Mở modal xác nhận xóa
  const handleRequestDelete = (target) => {
    if (!target) return;
    if (typeof target === 'string') {
      const found = meetings.find((m) => m.id === target);
      setMeetingToDelete(found || { id: target, title: `Cuộc họp ${target}` });
    } else {
      setMeetingToDelete(target);
    }
  };

  // Đóng modal xóa
  const handleCancelDelete = () => {
    if (isDeleting) return;
    setMeetingToDelete(null);
  };

  // Xác nhận xóa khỏi Cloud Firestore
  const handleConfirmDelete = async () => {
    if (!meetingToDelete?.id) return;
    const targetId = meetingToDelete.id;
    setIsDeleting(true);

    try {
      await deleteMeetingFromFirestore(targetId);
      setMeetings((prev) => prev.filter((m) => m.id !== targetId));
    } catch (err) {
      console.warn('Lỗi khi xóa cuộc họp:', err);
    } finally {
      setIsDeleting(false);
      setMeetingToDelete(null);
    }
  };

  // Thống kê số liệu động thực tế từ dữ liệu Firestore
  const stats = useMemo(() => {
    const isMeetingAiReady = (m) =>
      m.hasAiSummary === true ||
      m.status === 'completed' ||
      m.summaryStatus === 'AI Minutes ready' ||
      Boolean(m.summary?.executive || m.summary?.overview);

    const total = meetings.length;
    const readyCount = meetings.filter(isMeetingAiReady).length;
    const processingCount = meetings.filter((m) => m.status === 'processing').length;

    // 1. Tính tổng thời lượng thực tế của tất cả cuộc họp (tính bằng giây)
    const totalSeconds = meetings.reduce((acc, m) => {
      return acc + parseDurationToSeconds(m.duration);
    }, 0);

    const totalMinutes = Math.floor(totalSeconds / 60);
    const remainingSeconds = totalSeconds % 60;

    let totalDurationFormatted = '0 phút';
    if (totalSeconds > 0) {
      if (totalMinutes === 0) {
        totalDurationFormatted = `${totalSeconds} giây`;
      } else if (totalMinutes < 60) {
        totalDurationFormatted =
          remainingSeconds > 0
            ? `${totalMinutes} phút ${remainingSeconds}s`
            : `${totalMinutes} phút`;
      } else {
        const hours = Math.floor(totalMinutes / 60);
        const mins = totalMinutes % 60;
        totalDurationFormatted =
          mins > 0 ? `${hours} giờ ${mins} phút` : `${hours} giờ`;
      }
    }

    // Thời lượng trung bình mỗi cuộc họp
    const avgSeconds = total > 0 ? Math.round(totalSeconds / total) : 0;
    const avgMinutes = Math.round(avgSeconds / 60);
    const avgDurationText =
      total === 0
        ? 'Chưa có cuộc họp'
        : avgMinutes > 0
        ? `Trung bình ~${avgMinutes} phút/cuộc họp`
        : avgSeconds > 0
        ? `Trung bình ~${avgSeconds}s/cuộc họp`
        : 'Chưa phát sinh thời lượng';

    // 2. Tỷ lệ biên bản AI hoàn thành thực tế
    const readyPercent = total > 0 ? Math.round((readyCount / total) * 100) : 0;
    const readyRateText = `${readyCount} / ${total} biên bản đã xử lý`;

    // 3. Dung lượng âm thanh lưu trữ thực tế (chuẩn WAV 16kHz mono: ~1.88 MB/phút)
    const storageMb =
      totalSeconds > 0 ? ((totalSeconds / 60) * 1.88).toFixed(1) : '0.0';
    const storageFormatted =
      parseFloat(storageMb) >= 1024
        ? `${(parseFloat(storageMb) / 1024).toFixed(2)} GB`
        : `${storageMb} MB`;

    return {
      totalMeetings: total,
      totalHours: totalDurationFormatted, // Giữ tương thích ngược
      totalDurationFormatted,
      totalSeconds,
      avgDurationText,
      readyCount,
      processingCount,
      actionItemRate: `${readyPercent}%`, // Giữ tương thích ngược
      readyPercent: `${readyPercent}%`,
      readyRateText,
      storageUsed: storageFormatted,
    };
  }, [meetings]);

  // Danh sách các tháng có dữ liệu thực tế được bóc tách từ meetings
  const availableMonths = useMemo(() => {
    const map = new Map();
    meetings.forEach((m) => {
      const my = extractMeetingMonthYear(m);
      if (my) {
        if (!map.has(my.key)) {
          map.set(my.key, {
            ...my,
            count: 1,
          });
        } else {
          map.get(my.key).count += 1;
        }
      }
    });

    // Sắp xếp các tháng giảm dần (gần nhất lên trước)
    return Array.from(map.values()).sort((a, b) => b.key.localeCompare(a.key));
  }, [meetings]);

  // Danh sách cuộc họp sau khi lọc và sắp xếp
  const filteredMeetings = useMemo(() => {
    let result = [...meetings];
    const query = searchQuery.trim().toLowerCase();

    // 1. Lọc theo Search Query
    if (query) {
      result = result.filter(
        (meeting) =>
          (meeting.title || '').toLowerCase().includes(query) ||
          (meeting.id || '').toLowerCase().includes(query) ||
          (meeting.hostName || meeting.host || '').toLowerCase().includes(query)
      );
    }

    // 2. Lọc theo Status (khớp với logic đếm readyCount ở trên)
    if (statusFilter === 'ready') {
      result = result.filter(
        (meeting) =>
          meeting.hasAiSummary === true ||
          meeting.status === 'completed' ||
          meeting.summaryStatus === 'AI Minutes ready' ||
          Boolean(meeting.summary?.executive || meeting.summary?.overview)
      );
    } else if (statusFilter !== 'all') {
      result = result.filter((meeting) => meeting.status === statusFilter);
    }

    // 3. Lọc theo Tháng (so khớp chính xác theo tháng-năm hoặc chuỗi hiển thị)
    if (monthFilter !== 'all') {
      result = result.filter((meeting) => {
        const my = extractMeetingMonthYear(meeting);
        if (my) {
          return my.key === monthFilter || String(my.monthNum) === String(monthFilter);
        }
        if (meeting.date) {
          return meeting.date.includes(monthFilter) || meeting.date.includes(`Th${monthFilter}`);
        }
        return false;
      });
    }

    // 4. Sắp xếp theo tiêu chí sortBy
    result.sort((a, b) => {
      if (sortBy === 'oldest') {
        const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return timeA - timeB;
      }
      if (sortBy === 'duration') {
        const durA = parseDurationToSeconds(a.duration);
        const durB = parseDurationToSeconds(b.duration);
        return durB - durA;
      }
      if (sortBy === 'title') {
        return (a.title || '').localeCompare(b.title || '', 'vi');
      }
      // Mặc định 'newest'
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return timeB - timeA;
    });

    return result;
  }, [meetings, searchQuery, statusFilter, monthFilter, sortBy]);

  return {
    meetings,
    searchQuery,
    setSearchQuery,
    statusFilter,
    setStatusFilter,
    monthFilter,
    setMonthFilter,
    availableMonths,
    sortBy,
    setSortBy,
    viewMode,
    setViewMode,
    stats,
    filteredMeetings,
    isLoading,
    meetingToDelete,
    isDeleting,
    handleRequestDelete,
    handleConfirmDelete,
    handleCancelDelete,
    handleDeleteMeeting: handleRequestDelete, // Giữ tương thích ngược
  };
}
