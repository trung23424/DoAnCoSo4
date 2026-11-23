import React from 'react';
import { AlertTriangle, Trash2, X, Loader2 } from 'lucide-react';

export default function DeleteConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  meetingTitle,
  meetingId,
  isDeleting = false,
}) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in select-none">
      <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200/90 shadow-2xl overflow-hidden flex flex-col">
        {/* Header with Icon and Close Button */}
        <div className="flex items-center justify-between px-6 pt-5 pb-2">
          <div className="w-10 h-10 rounded-2xl bg-rose-50 border border-rose-100 text-rose-600 flex items-center justify-center shadow-xs">
            <AlertTriangle className="w-5 h-5 text-rose-500" />
          </div>
          <button
            onClick={onClose}
            disabled={isDeleting}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
            title="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="px-6 py-3 space-y-3">
          <div className="space-y-1">
            <h3 className="font-extrabold text-slate-900 text-base">
              Xác nhận xóa cuộc họp?
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Bạn có chắc chắn muốn xóa cuộc họp này? Toàn bộ biên bản AI, lời thoại Whisper và dữ liệu liên quan sẽ bị xóa vĩnh viễn.
            </p>
          </div>

          {/* Meeting Info Card */}
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-1">
            <div className="text-xs font-bold text-slate-800 line-clamp-1">
              {meetingTitle || 'Cuộc họp không có tiêu đề'}
            </div>
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <span>Mã phòng:</span>
              <span className="font-mono text-slate-600 bg-white px-2 py-0.5 rounded-md border border-slate-200">
                {meetingId || 'N/A'}
              </span>
            </div>
          </div>

          {/* Warning Note */}
          <div className="p-2.5 rounded-xl bg-rose-50/70 border border-rose-200/70 text-[11px] text-rose-700 flex items-center gap-2">
            <span className="font-bold">⚠️ Lưu ý:</span>
            <span>Hành động này không thể hoàn tác sau khi xác nhận.</span>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 bg-slate-50/80 border-t border-slate-100 flex items-center justify-end gap-2.5 mt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 font-semibold text-xs border border-slate-200 transition-colors cursor-pointer disabled:opacity-50"
          >
            Hủy bỏ
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isDeleting}
            className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-md shadow-rose-600/20 transition-all cursor-pointer flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Đang xóa...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa vĩnh viễn</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
