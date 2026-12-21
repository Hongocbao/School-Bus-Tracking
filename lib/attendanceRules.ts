import { AttendanceStatus } from '@/types';

/**
 * Quy tắc chuyển trạng thái điểm danh hợp lệ theo nghiệp vụ xe buýt học sinh:
 * - Chờ đón (waiting)      -> Đã lên xe (boarded) | Vắng mặt (absent)
 *   (KHÔNG cho phép nhảy thẳng sang Đã xuống xe khi học sinh chưa từng lên xe)
 * - Đã lên xe (boarded)    -> Đã xuống xe (dropped_off)
 *   (KHÔNG cho phép đánh Vắng mặt khi học sinh đang ngồi trên xe)
 * - Đã xuống xe (dropped_off) -> Trạng thái hoàn tất chuyến (chỉ reset khi bắt đầu chuyến mới)
 * - Vắng mặt (absent)      -> Đã lên xe (boarded) | Chờ đón (waiting)
 *   (Trường hợp phụ huynh đưa bé ra trạm kịp giờ hoặc tài xế bấm nhầm báo vắng)
 */
const ALLOWED_TRANSITIONS: Record<AttendanceStatus, AttendanceStatus[]> = {
  waiting: ['boarded', 'absent'],
  boarded: ['dropped_off'],
  dropped_off: [],
  absent: ['boarded', 'waiting'],
};

export function canTransitionAttendance(
  current: AttendanceStatus,
  next: AttendanceStatus
): boolean {
  if (current === next) return false;
  return ALLOWED_TRANSITIONS[current].includes(next);
}

export function getInvalidAttendanceTransitionReason(
  current: AttendanceStatus,
  next: AttendanceStatus
): string {
  if (current === next) {
    return 'Học sinh đã ở trạng thái này rồi.';
  }
  if (current === 'waiting' && next === 'dropped_off') {
    return 'Không thể đánh dấu "Đã xuống xe" khi học sinh chưa được điểm danh "Đã lên xe".';
  }
  if (current === 'boarded' && next === 'absent') {
    return 'Học sinh đã lên xe buýt, không thể chuyển sang trạng thái "Vắng mặt".';
  }
  if (current === 'absent' && next === 'dropped_off') {
    return 'Học sinh đang ở trạng thái "Vắng mặt", không thể đánh dấu "Đã xuống xe".';
  }
  if (current === 'dropped_off') {
    return 'Học sinh đã hoàn tất xuống xe an toàn trong chuyến này.';
  }
  return 'Chuyển đổi trạng thái điểm danh không hợp lệ theo quy trình an toàn.';
}
