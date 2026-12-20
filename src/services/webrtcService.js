import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  deleteDoc,
  deleteField,
  updateDoc,
  onSnapshot,
  addDoc,
  arrayUnion,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from './firebase';

const DEFAULT_METERED_TURN_API_URL =
  'https://aismartmeet.metered.live/api/v1/turn/credentials?apiKey=ae988ff671526443f346f5d578449a9599b5';

const DEFAULT_FALLBACK_TURN = {
  urls: [
    'turn:global.relay.metered.ca:80',
    'turn:global.relay.metered.ca:80?transport=tcp',
    'turn:global.relay.metered.ca:443',
    'turns:global.relay.metered.ca:443?transport=tcp',
  ],
  username: '3df5dc3289d1833b273bcec4',
  credential: 'g5iYzkYQu/NvdVTC',
};

/**
 * Xây dựng danh sách ICE Servers (STUN Google + TURN từ .env hoặc mặc định dự án)
 */
function buildIceServers() {
  const servers = [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun2.l.google.com:19302',
        'stun:stun3.l.google.com:19302',
        'stun:stun4.l.google.com:19302',
        'stun:stun.cloudflare.com:3478',
      ],
    },
  ];

  let hasCustomTurn = false;
  try {
    const turnUrls = import.meta?.env?.VITE_TURN_URLS;
    const turnUsername = import.meta?.env?.VITE_TURN_USERNAME;
    const turnCredential = import.meta?.env?.VITE_TURN_CREDENTIAL;
    if (turnUrls) {
      hasCustomTurn = true;
      servers.push({
        urls: turnUrls.split(',').map((u) => u.trim()).filter(Boolean),
        ...(turnUsername ? { username: turnUsername } : {}),
        ...(turnCredential ? { credential: turnCredential } : {}),
      });
    }
  } catch (e) {}

  if (!hasCustomTurn) {
    servers.push(DEFAULT_FALLBACK_TURN);
  }

  return {
    iceServers: servers,
    iceTransportPolicy: 'all',
    iceCandidatePoolSize: 10,
  };
}

export const ICE_SERVERS = buildIceServers();

/**
 * Nạp danh sách ICE Servers động (ưu tiên API Metered TURN nếu có cấu hình, fallback sang .env / mặc định)
 */
async function resolveIceServers(onLog) {
  const log = onLog || (() => {});
  const baseConfig = buildIceServers();

  try {
    const apiUrl = import.meta?.env?.VITE_METERED_TURN_API_URL || DEFAULT_METERED_TURN_API_URL;
    if (apiUrl && typeof fetch === 'function') {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
      try {
        const res = await fetch(apiUrl.trim(), controller ? { signal: controller.signal } : undefined);
        if (timer) clearTimeout(timer);
        if (res.ok) {
          const dynamicServers = await res.json();
          if (Array.isArray(dynamicServers) && dynamicServers.length > 0) {
            const turnCount = dynamicServers.filter((s) =>
              String(s?.urls || '').toLowerCase().includes('turn')
            ).length;
            log(`[ICE] Đã nạp ${dynamicServers.length} ICE server động (${turnCount} TURN relay)`);
            return {
              ...baseConfig,
              iceServers: [...baseConfig.iceServers, ...dynamicServers],
            };
          }
        }
      } catch (fetchErr) {
        if (timer) clearTimeout(timer);
        log(`[ICE] Không tải được TURN API động (${fetchErr?.message || 'timeout'}), dùng cấu hình dự phòng`);
      }
    }
  } catch (e) {}

  const staticTurnCount = baseConfig.iceServers.filter((s) =>
    JSON.stringify(s?.urls || '').toLowerCase().includes('turn')
  ).length;
  log(`[ICE] Sử dụng ${baseConfig.iceServers.length} nhóm ICE server (${staticTurnCount} nhóm TURN)`);
  return baseConfig;
}

/**
 * Helper xóa các ICE candidate cũ trong subcollection khi Host khởi tạo lại phòng
 */
async function clearSubcollection(colRef) {
  try {
    const snap = await getDocs(colRef);
    if (snap.empty) return;
    await Promise.all(snap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
  } catch (err) {
    console.warn('[WebRTC] Không thể dọn candidate cũ:', err?.message || err);
  }
}

/**
 * Helper giới hạn thời gian chờ Promise để tránh treo vĩnh viễn khi driver Camera/Mic bị kẹt
 */
function withTimeout(promise, ms, timeoutMessage) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(timeoutMessage);
      err.name = 'TimeoutError';
      reject(err);
    }, ms);

    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * 1. Khởi tạo MediaStream từ Camera & Micro thật của máy người dùng (có timeout & fallback an toàn)
 * @param {Object} options - { video: boolean, audio: boolean, onLog: Function, onStageChange: Function, allowReceiveOnly: boolean }
 * @returns {Promise<MediaStream>}
 */
export async function getLocalMediaStream(
  options = { video: true, audio: true, onLog: null, onStageChange: null, allowReceiveOnly: true }
) {
  const log = options.onLog || (() => {});
  const setStage = options.onStageChange || (() => {});
  const allowReceiveOnly = options.allowReceiveOnly !== false;

  if (typeof window !== 'undefined' && !window.isSecureContext) {
    throw new Error(
      `Trình duyệt chặn Camera/Micro vì đang mở qua HTTP không bảo mật (${window.location.origin}). Hãy truy cập bằng HTTPS hoặc localhost.`
    );
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('Trình duyệt của bạn không hỗ trợ WebRTC getUserMedia.');
  }

  // Ghi nhận trạng thái quyền hiện tại nếu trình duyệt hỗ trợ Permissions API
  try {
    if (navigator.permissions?.query) {
      const [camPerm, micPerm] = await Promise.all([
        navigator.permissions.query({ name: 'camera' }).catch(() => null),
        navigator.permissions.query({ name: 'microphone' }).catch(() => null),
      ]);
      if (camPerm || micPerm) {
        log(`Trạng thái quyền: camera=${camPerm?.state || 'unknown'}, mic=${micPerm?.state || 'unknown'}`);
      }
    }
  } catch (e) {}

  let promptHintTimer = null;
  if (options.video || options.audio) {
    promptHintTimer = setTimeout(() => {
      setStage('Hãy bấm "Cho phép" Camera/Micro trên trình duyệt (đang kiểm tra thiết bị)...');
    }, 2500);
  }

  try {
    const stream = await withTimeout(
      navigator.mediaDevices.getUserMedia({
        video: options.video
          ? {
              width: { ideal: 1280 },
              height: { ideal: 720 },
              facingMode: 'user',
            }
          : false,
        audio: options.audio
          ? {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            }
          : false,
      }),
      7000,
      'Quá thời gian mở Camera & Micro (có thể Camera đang bị tab/ứng dụng khác chiếm dụng hoặc chưa bấm Cho phép).'
    );
    if (promptHintTimer) clearTimeout(promptHintTimer);
    log(`Đã mở MediaStream (${stream.getVideoTracks().length} video, ${stream.getAudioTracks().length} audio)`);
    return stream;
  } catch (err) {
    if (promptHintTimer) clearTimeout(promptHintTimer);
    log(`Lỗi getUserMedia(${err?.name}): ${err?.message}`);
    console.warn('Không thể truy cập camera/micro với cấu hình đầy đủ, thử fallback:', err);

    // Dự phòng 1: Camera bị tab khác chiếm (rất hay gặp khi mở 2 tab cùng máy) -> thử chỉ mở Micro
    if (options.video && options.audio) {
      try {
        setStage('Camera đang bận hoặc bị chặn, đang thử kết nối chỉ với Micro...');
        const audioOnly = await withTimeout(
          navigator.mediaDevices.getUserMedia({ video: false, audio: true }),
          5000,
          'Quá thời gian mở Micro.'
        );
        log('Fallback thành công sang chế độ chỉ có Micro (Audio-only)');
        return audioOnly;
      } catch (audioErr) {
        log(`Fallback audio-only thất bại (${audioErr?.name}): ${audioErr?.message}`);
        if (allowReceiveOnly) {
          log('Fallback sang chế độ chỉ xem/nghe (Receive-only) để vẫn vào được phòng họp');
          setStage('Không mở được Cam/Mic, đang vào phòng ở chế độ chỉ xem/nghe...');
          return new MediaStream();
        }
        if (audioErr?.name === 'NotAllowedError' || audioErr?.name === 'PermissionDeniedError') {
          throw new Error('Bạn đã từ chối quyền Camera/Micro. Hãy cấp quyền trên thanh địa chỉ trình duyệt rồi thử lại.');
        }
        if (audioErr?.name === 'NotReadableError') {
          throw new Error('Camera/Micro đang bị ứng dụng hoặc tab khác sử dụng. Hãy đóng app khác rồi thử lại.');
        }
        throw new Error(`Không thể mở Camera hoặc Micro (${audioErr?.name || audioErr?.message}).`);
      }
    }

    if (allowReceiveOnly) {
      log('Fallback sang chế độ chỉ xem/nghe (Receive-only)');
      setStage('Không mở được thiết bị thu, đang vào phòng ở chế độ chỉ xem/nghe...');
      return new MediaStream();
    }

    if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
      throw new Error('Trình duyệt bị từ chối quyền Camera/Micro. Hãy bật lại quyền rồi thử lại.');
    }
    throw err;
  }
}

/**
 * 2. Lấy luồng chia sẻ màn hình (Screen Share)
 * @returns {Promise<MediaStream>}
 */
export async function getDisplayMediaStream() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    throw new Error('Trình duyệt không hỗ trợ chia sẻ màn hình.');
  }
  return await navigator.mediaDevices.getDisplayMedia({
    video: {
      cursor: 'always',
    },
    audio: true,
  });
}

/**
 * 3. Kiểm tra xem phòng họp/cuộc gọi có tồn tại trên Firestore không
 * @param {string} callId
 * @returns {Promise<{ exists: boolean, data: any }>}
 */
export async function checkCallExists(callId) {
  if (!callId) return { exists: false, data: null };
  const callDocRef = doc(db, 'calls', callId);
  const snap = await getDoc(callDocRef);
  return {
    exists: snap.exists(),
    data: snap.exists() ? snap.data() : null,
  };
}

/**
 * Helper thiết lập các sự kiện lắng nghe trên RTCDataChannel
 */
function setupDataChannelEvents(channel, onDataMessage, onLog, onOpen) {
  if (!channel) return;
  const log = onLog || (() => {});

  channel.onopen = () => {
    log(`[DataChannel] Kênh "${channel.label}" đã MỞ`);
    if (onOpen) {
      try {
        onOpen(channel);
      } catch (e) {}
    }
  };
  channel.onclose = () => {
    log(`[DataChannel] Kênh "${channel.label}" đã ĐÓNG`);
  };
  channel.onerror = (err) => {
    log(`[DataChannel] Lỗi kênh "${channel.label}": ${err?.message || 'unknown'}`);
  };
  channel.onmessage = (event) => {
    try {
      const parsed = JSON.parse(event.data);
      if (onDataMessage) {
        onDataMessage(parsed);
      }
    } catch (e) {
      if (onDataMessage) {
        onDataMessage(event.data);
      }
    }
  };
}

/**
 * Helper gắn các sự kiện WebRTC chung cho cả Host và Callee
 */
function attachCommonPeerEvents(pc, remoteStream, roleLabel, callbacks = {}) {
  const {
    onRemoteStream,
    onConnectionStateChange,
    onIceStateChange,
    onIceCandidateType,
    onLog,
  } = callbacks;
  const log = onLog || (() => {});

  // Lắng nghe Track từ đối phương (hỗ trợ cả trường hợp event.streams rỗng)
  pc.ontrack = (event) => {
    if (event.streams && event.streams[0]) {
      event.streams[0].getTracks().forEach((track) => {
        if (!remoteStream.getTracks().some((t) => t.id === track.id)) {
          remoteStream.addTrack(track);
        }
      });
    } else if (event.track) {
      if (!remoteStream.getTracks().some((t) => t.id === event.track.id)) {
        remoteStream.addTrack(event.track);
      }
    }
    log(`[${roleLabel}] Nhận remote track: ${event.track?.kind || 'media'}`);
    if (onRemoteStream) {
      onRemoteStream(remoteStream);
    }
  };

  pc.onconnectionstatechange = () => {
    log(`[${roleLabel}] connectionState -> ${pc.connectionState}`);
    if (onConnectionStateChange) {
      onConnectionStateChange(pc.connectionState);
    }
  };

  pc.oniceconnectionstatechange = () => {
    log(`[${roleLabel}] iceConnectionState -> ${pc.iceConnectionState}`);
    if (onIceStateChange) {
      onIceStateChange(pc.iceConnectionState);
    }
  };

  pc.onicegatheringstatechange = () => {
    log(`[${roleLabel}] iceGatheringState -> ${pc.iceGatheringState}`);
  };

  pc.onsignalingstatechange = () => {
    log(`[${roleLabel}] signalingState -> ${pc.signalingState}`);
  };

  pc.onicecandidateerror = (event) => {
    if (event?.errorCode) {
      log(`[${roleLabel}] ICE candidate error (${event.errorCode}): ${event.errorText || event.url || ''}`);
    }
  };

  return (candidate) => {
    if (candidate?.type && onIceCandidateType) {
      onIceCandidateType(candidate.type);
    }
  };
}

/**
 * Helper tạo sendMessage và cleanup chung cho session WebRTC
 */
function createSessionControls(pc, getDataChannel, unsubscribers, extraCleanup = null) {
  const sendMessage = (data) => {
    const channel = getDataChannel();
    if (channel && channel.readyState === 'open') {
      try {
        const payload = typeof data === 'string' ? data : JSON.stringify(data);
        channel.send(payload);
        return true;
      } catch (err) {
        console.warn('[WebRTC DataChannel] Lỗi gửi dữ liệu:', err);
        return false;
      }
    }
    return false;
  };

  const cleanup = () => {
    if (extraCleanup) {
      try {
        extraCleanup();
      } catch (e) {}
    }
    const channel = getDataChannel();
    if (channel) {
      try {
        channel.close();
      } catch (e) {}
    }
    unsubscribers.forEach((unsub) => {
      try {
        unsub();
      } catch (e) {}
    });
    try {
      pc.close();
    } catch (e) {}
  };

  return { sendMessage, cleanup };
}

/**
 * Đợi tín hiệu Offer từ Host trên Firestore (tránh fail tức thì nếu Guest vào trước Host vài giây)
 */
function waitForCallOffer(
  callDocRef,
  callId,
  { onLog, onStageChange, shouldAbort, timeoutMs = 15000 }
) {
  const log = onLog || (() => {});
  return new Promise((resolve, reject) => {
    let settled = false;
    let unsub = () => {};
    let abortPoll = null;

    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (abortPoll) clearInterval(abortPoll);
      try {
        unsub();
      } catch (e) {}
      reject(err);
    };

    const timer = setTimeout(() => {
      finishReject(
        new Error(
          `Không tìm thấy tín hiệu cuộc gọi (Offer) cho mã "${callId}" sau ${Math.round(
            timeoutMs / 1000
          )} giây. Hãy kiểm tra đúng mã phòng và đảm bảo Chủ phòng đang mở phòng.`
        )
      );
    }, timeoutMs);

    if (shouldAbort) {
      abortPoll = setInterval(() => {
        if (shouldAbort()) {
          finishReject(new Error('ABORTED'));
        }
      }, 200);
    }

    unsub = onSnapshot(
      callDocRef,
      (snap) => {
        if (settled) return;
        if (shouldAbort && shouldAbort()) {
          finishReject(new Error('ABORTED'));
          return;
        }
        if (!snap.exists()) {
          if (onStageChange) onStageChange('Đang chờ Chủ phòng mở phòng trên hệ thống...');
          log(`[Guest] calls/${callId} chưa tồn tại, tiếp tục chờ Offer...`);
          return;
        }
        const data = snap.data();
        if (data?.offer) {
          settled = true;
          clearTimeout(timer);
          if (abortPoll) clearInterval(abortPoll);
          try {
            unsub();
          } catch (e) {}
          if (data?.answer) {
            log(`[Guest] Cảnh báo: calls/${callId} đã có answer cũ trước khi bạn vào`);
          }
          resolve(data);
        } else {
          if (onStageChange) onStageChange('Đã tìm thấy phòng, đang chờ Chủ phòng phát Offer...');
          log(`[Guest] Đã thấy calls/${callId} nhưng chưa có Offer...`);
        }
      },
      (err) => {
        finishReject(
          new Error(`Lỗi Firestore khi kiểm tra phòng "${callId}": ${err?.code || err?.message}`)
        );
      }
    );
  });
}

/**
 * Hàng đợi ICE Candidate tránh lỗi addIceCandidate chạy trước khi setRemoteDescription hoàn tất
 */
function createIceCandidateQueue(pc, log, roleLabel) {
  const pending = [];

  const add = async (candidateData) => {
    if (!candidateData || pc.signalingState === 'closed') return;
    if (!pc.remoteDescription || !pc.remoteDescription.type) {
      pending.push(candidateData);
      return;
    }
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidateData));
    } catch (err) {
      log(`[${roleLabel}] Lỗi addIceCandidate: ${err?.message}`);
    }
  };

  const flush = async () => {
    if (!pc.remoteDescription || !pc.remoteDescription.type || pc.signalingState === 'closed') return;
    while (pending.length > 0) {
      const candidateData = pending.shift();
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidateData));
      } catch (err) {
        log(`[${roleLabel}] Lỗi flush ICE candidate: ${err?.message}`);
      }
    }
  };

  return { add, flush };
}

/**
 * 4. HOST FLOW: Khởi tạo cuộc gọi WebRTC và lưu Offer lên Firestore
 * @param {string} callId - Mã phòng họp (ID cuộc họp)
 * @param {MediaStream} localStream - Luồng Media của Host
 * @param {Object} callbacks - { onRemoteStream, onConnectionStateChange, onIceStateChange, onIceCandidateType, onDataMessage, onDataChannelOpen, onStageChange, onLog, preserveSessionData }
 * @returns {Promise<{ pc: RTCPeerConnection, remoteStream: MediaStream, cleanup: Function, sendMessage: Function }>}
 */
export async function createCallSession(callId, localStream, callbacks = {}) {
  const { onDataMessage, onDataChannelOpen, onStageChange, onLog, preserveSessionData = false } = callbacks;
  const log = onLog || (() => {});

  const iceConfig = await resolveIceServers(log);
  const pc = new RTCPeerConnection(iceConfig);
  const callDocRef = doc(db, 'calls', callId);
  const offerCandidatesCol = collection(db, 'calls', callId, 'offerCandidates');
  const answerCandidatesCol = collection(db, 'calls', callId, 'answerCandidates');

  const unsubscribers = [];
  const remoteStream = new MediaStream();
  const iceQueue = createIceCandidateQueue(pc, log, 'Host');

  // Khởi tạo kênh dữ liệu ngang hàng WebRTC DataChannel (Host khởi tạo)
  let dataChannel = null;
  try {
    dataChannel = pc.createDataChannel('smartmeet_sync', {
      ordered: true,
    });
    setupDataChannelEvents(dataChannel, onDataMessage, log, onDataChannelOpen);
  } catch (dcErr) {
    log(`[Host] Không thể tạo DataChannel: ${dcErr?.message}`);
  }

  // Đẩy các Track của Local Stream vào PeerConnection (hoặc mở transceiver nhận nếu không có cam/mic)
  if (localStream) {
    localStream.getTracks().forEach((track) => {
      pc.addTrack(track, localStream);
    });
  }
  const hasLocalAudio = localStream && localStream.getAudioTracks().length > 0;
  const hasLocalVideo = localStream && localStream.getVideoTracks().length > 0;
  if (!hasLocalAudio && pc.addTransceiver) {
    try {
      pc.addTransceiver('audio', { direction: 'recvonly' });
      log('[Host] Đã mở kênh nhận Audio (recvonly)');
    } catch (e) {}
  }
  if (!hasLocalVideo && pc.addTransceiver) {
    try {
      pc.addTransceiver('video', { direction: 'recvonly' });
      log('[Host] Đã mở kênh nhận Video (recvonly)');
    } catch (e) {}
  }

  const recordCandidateType = attachCommonPeerEvents(pc, remoteStream, 'Host', callbacks);

  // Thu thập ICE Candidates của Host và ghi lên Firestore
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      recordCandidateType(event.candidate);
      addDoc(offerCandidatesCol, event.candidate.toJSON()).catch((err) =>
        log(`[Host] Lỗi ghi offer candidate: ${err?.code || err?.message}`)
      );
    }
  };

  if (onStageChange) onStageChange('Đang dọn tín hiệu cũ và khởi tạo phòng WebRTC...');
  const joinRequestsCol = collection(db, 'calls', callId, 'joinRequests');
  const cleanupTasks = [
    clearSubcollection(offerCandidatesCol),
    clearSubcollection(answerCandidatesCol),
    clearStaleJoinRequests(joinRequestsCol),
  ];
  if (!preserveSessionData) {
    cleanupTasks.push(
      clearSubcollection(collection(db, 'calls', callId, 'transcripts')),
      clearSubcollection(collection(db, 'calls', callId, 'chatMessages'))
    );
  }
  await Promise.all(cleanupTasks);

  // Tạo Offer SDP
  const offerDescription = await pc.createOffer();
  await pc.setLocalDescription(offerDescription);

  const offerPayload = {
    sdp: offerDescription.sdp,
    type: offerDescription.type,
  };

  // Lưu Offer vào Firestore (dùng merge để giữ lại hostProfile/guestProfile, xóa answer cũ)
  await setDoc(
    callDocRef,
    {
      offer: offerPayload,
      answer: deleteField(),
      status: 'waiting',
      createdAt: serverTimestamp(),
    },
    { merge: true }
  );
  log(`[Host] Đã ghi Offer lên Firestore calls/${callId}`);
  if (onStageChange) onStageChange('Đã mở phòng. Đang chờ đối tác nhập mã tham gia...');

  // Lắng nghe Answer SDP từ phía Callee (người tham gia)
  const unsubCall = onSnapshot(callDocRef, (snapshot) => {
    const data = snapshot.data();
    if (!pc.currentRemoteDescription && data?.answer && pc.signalingState !== 'closed') {
      log('[Host] Đã nhận Answer từ đối tác, đang thiết lập kết nối P2P...');
      if (onStageChange) onStageChange('Đối tác đã vào! Đang thiết lập kết nối P2P (ICE)...');
      const answerDescription = new RTCSessionDescription(data.answer);
      pc.setRemoteDescription(answerDescription)
        .then(() => iceQueue.flush())
        .catch((err) => log(`[Host] Lỗi setRemoteDescription(answer): ${err?.message}`));
    }
  });
  unsubscribers.push(unsubCall);

  // Lắng nghe ICE Candidates của Callee (xếp hàng nếu chưa setRemoteDescription)
  const unsubAnswerCandidates = onSnapshot(answerCandidatesCol, (snapshot) => {
    snapshot.docChanges().forEach((change) => {
      if (change.type === 'added' && pc.signalingState !== 'closed') {
        iceQueue.add(change.doc.data());
      }
    });
  });
  unsubscribers.push(unsubAnswerCandidates);

  const { sendMessage, cleanup } = createSessionControls(pc, () => dataChannel, unsubscribers);
  return { pc, remoteStream, cleanup, sendMessage };
}

/**
 * 5. GUEST/CALLEE FLOW: Nhập mã phòng, đợi/đọc Offer và tạo Answer trả lời
 * @param {string} callId - Mã phòng họp
 * @param {MediaStream} localStream - Luồng Media của Guest
 * @param {Object} callbacks - { onRemoteStream, onConnectionStateChange, onIceStateChange, onIceCandidateType, onDataMessage, onDataChannelOpen, onStageChange, onLog }
 * @returns {Promise<{ pc: RTCPeerConnection, remoteStream: MediaStream, cleanup: Function, sendMessage: Function }>}
 */
export async function joinCallSession(callId, localStream, callbacks = {}) {
  const { onDataMessage, onDataChannelOpen, onStageChange, onLog, shouldAbort } = callbacks;
  const log = onLog || (() => {});

  const callDocRef = doc(db, 'calls', callId);
  if (onStageChange) onStageChange(`Đang tìm phòng mã "${callId}" trên Firestore...`);

  const callData = await waitForCallOffer(callDocRef, callId, {
    onLog: log,
    onStageChange,
    shouldAbort,
    timeoutMs: 60000,
  });

  if (onStageChange) onStageChange('Đã nhận tín hiệu Chủ phòng. Đang gửi phản hồi kết nối...');

  const iceConfig = await resolveIceServers(log);
  const pc = new RTCPeerConnection(iceConfig);
  const offerCandidatesCol = collection(db, 'calls', callId, 'offerCandidates');
  const answerCandidatesCol = collection(db, 'calls', callId, 'answerCandidates');

  const unsubscribers = [];
  const remoteStream = new MediaStream();
  const iceQueue = createIceCandidateQueue(pc, log, 'Guest');

  // Lắng nghe kênh DataChannel từ Host phát sang
  let dataChannel = null;
  pc.ondatachannel = (event) => {
    dataChannel = event.channel;
    setupDataChannelEvents(dataChannel, onDataMessage, log, onDataChannelOpen);
  };

  // Đẩy Track của Guest vào PeerConnection (hoặc mở kênh nhận nếu fallback receive-only)
  if (localStream) {
    localStream.getTracks().forEach((track) => {
      pc.addTrack(track, localStream);
    });
  }
  const hasLocalAudio = localStream && localStream.getAudioTracks().length > 0;
  const hasLocalVideo = localStream && localStream.getVideoTracks().length > 0;
  if (!hasLocalAudio && pc.addTransceiver) {
    try {
      pc.addTransceiver('audio', { direction: 'recvonly' });
      log('[Guest] Đã mở kênh nhận Audio (recvonly)');
    } catch (e) {}
  }
  if (!hasLocalVideo && pc.addTransceiver) {
    try {
      pc.addTransceiver('video', { direction: 'recvonly' });
      log('[Guest] Đã mở kênh nhận Video (recvonly)');
    } catch (e) {}
  }

  const recordCandidateType = attachCommonPeerEvents(pc, remoteStream, 'Guest', callbacks);

  // Thu thập ICE Candidates của Callee và ghi lên Firestore
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      recordCandidateType(event.candidate);
      addDoc(answerCandidatesCol, event.candidate.toJSON()).catch((err) =>
        log(`[Guest] Lỗi ghi answer candidate: ${err?.code || err?.message}`)
      );
    }
  };

  // Đăng ký lắng nghe ICE Candidates của Host trước (xếp hàng an toàn cho tới khi setRemoteDescription xong)
  const unsubOfferCandidates = onSnapshot(offerCandidatesCol, (snapshot) => {
    snapshot.docChanges().forEach((change) => {
      if (change.type === 'added' && pc.signalingState !== 'closed') {
        iceQueue.add(change.doc.data());
      }
    });
  });
  unsubscribers.push(unsubOfferCandidates);

  // Thiết lập Offer từ Host làm Remote Description & xả hàng đợi ICE candidates
  await pc.setRemoteDescription(new RTCSessionDescription(callData.offer));
  await iceQueue.flush();

  // Tạo Answer SDP
  const answerDescription = await pc.createAnswer();
  await pc.setLocalDescription(answerDescription);

  const answerPayload = {
    sdp: answerDescription.sdp,
    type: answerDescription.type,
  };

  // Cập nhật Answer lên Firestore
  await updateDoc(callDocRef, {
    answer: answerPayload,
    status: 'connected',
  });
  log(`[Guest] Đã gửi Answer lên Firestore calls/${callId}`);
  if (onStageChange) onStageChange('Đang trao đổi đường truyền P2P (ICE/NAT)...');

  const { sendMessage, cleanup } = createSessionControls(pc, () => dataChannel, unsubscribers);
  return { pc, remoteStream, cleanup, sendMessage };
}

/**
 * Dọn các yêu cầu xin vào cũ (đã duyệt/từ chối hoặc quá 2 phút) khi Host mở lại phòng
 */
async function clearStaleJoinRequests(joinRequestsCol) {
  try {
    const snap = await getDocs(joinRequestsCol);
    if (snap.empty) return;
    const now = Date.now();
    const deletions = [];
    snap.docs.forEach((d) => {
      const data = d.data();
      const reqMs = typeof data?.requestedAtMs === 'number' ? data.requestedAtMs : 0;
      const isFreshPending = data?.status === 'pending' && now - reqMs < 120000;
      if (!isFreshPending) {
        deletions.push(deleteDoc(d.ref).catch(() => {}));
      }
    });
    if (deletions.length > 0) {
      await Promise.all(deletions);
    }
  } catch (err) {
    console.warn('[WebRTC] Không thể dọn joinRequests cũ:', err?.message || err);
  }
}

/**
 * 6. WAITING ROOM (GUEST): Gửi yêu cầu xin vào phòng & lắng nghe quyết định của Chủ phòng
 * @param {string} callId - Mã phòng họp
 * @param {Object} user - Thông tin người xin tham gia
 * @param {Object} callbacks - { onStatusChange, onError }
 * @returns {Promise<{ requesterId: string, cancelRequest: Function, unsubscribe: Function }>}
 */
export async function requestJoinMeeting(callId, user = {}, callbacks = {}) {
  const { onStatusChange, onError } = callbacks;
  const requesterId =
    user?.id ||
    user?.uid ||
    `guest_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const requesterName = user?.name || user?.fullName || 'Khách mời';
  const requesterEmail = user?.email || '';
  const requesterAvatar =
    user?.avatar ||
    requesterName
      .trim()
      .split(' ')
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() ||
    'KM';

  const reqDocRef = doc(db, 'calls', callId, 'joinRequests', requesterId);

  await setDoc(reqDocRef, {
    uid: requesterId,
    name: requesterName,
    email: requesterEmail,
    avatar: requesterAvatar,
    status: 'pending',
    requestedAtMs: Date.now(),
    requestedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const unsubscribe = onSnapshot(
    reqDocRef,
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      if (data?.status && onStatusChange) {
        onStatusChange(data.status, data);
      }
    },
    (err) => {
      if (onError) onError(err);
    }
  );

  const cancelRequest = async () => {
    try {
      unsubscribe();
    } catch (e) {}
    try {
      await deleteDoc(reqDocRef);
    } catch (e) {}
  };

  return { requesterId, cancelRequest, unsubscribe };
}

/**
 * 7. WAITING ROOM (HOST): Lắng nghe danh sách người đang xin vào phòng theo thời gian thực
 */
export function subscribeJoinRequests(callId, onRequestsChange, onError) {
  if (!callId) return () => {};
  const joinRequestsCol = collection(db, 'calls', callId, 'joinRequests');

  return onSnapshot(
    joinRequestsCol,
    (snapshot) => {
      const pendingList = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (data?.status === 'pending') {
          pendingList.push({
            id: docSnap.id,
            ...data,
          });
        }
      });
      pendingList.sort((a, b) => (a.requestedAtMs || 0) - (b.requestedAtMs || 0));
      if (onRequestsChange) onRequestsChange(pendingList);
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

/**
 * 8. WAITING ROOM (HOST): Duyệt ('approved') hoặc Từ chối ('rejected') yêu cầu xin vào phòng
 */
export async function respondJoinRequest(callId, requesterId, decision) {
  if (!callId || !requesterId) return;
  if (decision !== 'approved' && decision !== 'rejected') {
    throw new Error(`Trạng thái duyệt không hợp lệ: ${decision}`);
  }
  const reqDocRef = doc(db, 'calls', callId, 'joinRequests', requesterId);
  await updateDoc(reqDocRef, {
    status: decision,
    respondedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

/**
 * 9. ĐỒNG BỘ TRANSCRIPT 2 CHIỀU QUA FIRESTORE (Dự phòng song song cùng DataChannel)
 */
export async function publishTranscriptItem(callId, item) {
  if (!callId || !item?.id || !item?.text) return;
  try {
    const payload = {
      id: item.id,
      speaker: item.speaker || 'Thành viên',
      text: item.text,
      time: item.time || '',
      timestamp: item.timestamp || Date.now(),
    };
    if (item.speakerId) payload.speakerId = item.speakerId;
    if (item.speakerEmail) payload.speakerEmail = item.speakerEmail;
    await setDoc(doc(db, 'calls', callId, 'transcripts', item.id), payload);
  } catch (err) {
    console.warn('[TranscriptSync] Lỗi lưu câu thoại lên Firestore:', err?.message || err);
  }
}

export function subscribeTranscriptItems(callId, onItemsChange) {
  if (!callId) return () => {};
  const transcriptsCol = collection(db, 'calls', callId, 'transcripts');

  return onSnapshot(
    transcriptsCol,
    (snapshot) => {
      const items = [];
      snapshot.forEach((docSnap) => {
        const d = docSnap.data();
        if (d?.text) {
          items.push({ id: docSnap.id, ...d });
        }
      });
      items.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
      if (onItemsChange) onItemsChange(items);
    },
    (err) => {
      console.warn('[TranscriptSync] Lỗi lắng nghe transcript Firestore:', err?.message || err);
    }
  );
}

/**
 * 10. ĐỒNG BỘ TIN NHẮN TRÒ CHUYỆN 2 CHIỀU QUA FIRESTORE (Độc lập hoàn toàn với Transcript ghi âm)
 * Lưu song song vào calls/{callId}/chatMessages (real-time phòng họp) và trường chatMessages trên meetings/{callId}
 */
export async function publishChatMessage(callId, message) {
  if (!callId || !message?.id || !message?.text) return;
  const payload = {
    id: message.id,
    sender: message.sender || 'Thành viên',
    senderId: message.senderId || '',
    text: message.text,
    time: message.time || '',
    timestamp: message.timestamp || Date.now(),
  };

  try {
    await setDoc(doc(db, 'calls', callId, 'chatMessages', message.id), payload);
  } catch (err) {
    console.warn('[ChatSync] Lỗi lưu tin nhắn vào calls/chatMessages:', err?.message || err);
  }

  // Lưu độc lập ngay vào document meetings/{callId} và meeting_details/{callId}
  try {
    await setDoc(
      doc(db, 'meetings', callId),
      { chatMessages: arrayUnion(payload) },
      { merge: true }
    );
  } catch (err) {
    console.warn('[ChatSync] Lỗi lưu chatMessages vào meetings:', err?.message || err);
  }

  try {
    await setDoc(
      doc(db, 'meeting_details', callId),
      { chatMessages: arrayUnion(payload) },
      { merge: true }
    );
  } catch (err) {
    console.warn('[ChatSync] Lỗi lưu chatMessages vào meeting_details:', err?.message || err);
  }
}

export function subscribeChatMessages(callId, onMessagesChange) {
  if (!callId) return () => {};
  const chatCol = collection(db, 'calls', callId, 'chatMessages');

  return onSnapshot(
    chatCol,
    (snapshot) => {
      const items = [];
      snapshot.forEach((docSnap) => {
        const d = docSnap.data();
        if (d?.text) {
          items.push({ id: docSnap.id, ...d });
        }
      });
      items.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
      if (onMessagesChange) onMessagesChange(items);
    },
    (err) => {
      console.warn('[ChatSync] Lỗi lắng nghe chatMessages Firestore:', err?.message || err);
    }
  );
}

/**
 * 11. ĐỒNG BỘ TÊN & THÔNG TIN ĐỐI TÁC P2P (Host/Guest) QUA FIRESTORE
 * Đảm bảo cả 2 máy ở 2 mạng khác nhau luôn hiển thị đúng tên thật của tài khoản đối tác
 */
export async function saveCallPeerProfile(callId, isHost, profile) {
  if (!callId || !profile?.name) return;
  const field = isHost ? 'hostProfile' : 'guestProfile';
  try {
    await setDoc(
      doc(db, 'calls', callId),
      {
        [field]: {
          id: profile.id || '',
          name: profile.name,
          email: profile.email || '',
          avatar: profile.avatar || '',
          role: isHost ? 'Host · Chủ phòng' : 'Thành viên tham gia',
        },
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('[PeerProfile] Lỗi lưu thông tin đối tác:', err?.message || err);
  }
}

export function subscribeCallPeerProfiles(callId, onProfilesChange) {
  if (!callId) return () => {};
  return onSnapshot(
    doc(db, 'calls', callId),
    (snapshot) => {
      if (!snapshot.exists()) return;
      const data = snapshot.data();
      if (onProfilesChange) {
        onProfilesChange({
          hostProfile: data?.hostProfile || null,
          guestProfile: data?.guestProfile || null,
        });
      }
    },
    (err) => {
      console.warn('[PeerProfile] Lỗi lắng nghe thông tin đối tác:', err?.message || err);
    }
  );
}
