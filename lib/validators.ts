import { z } from 'zod';

const vnPhoneRegex = /^(0[3|5|7|8|9])[0-9]{8}$/;
const vnPlateRegex = /^[0-9]{2}[A-Z]{1,2}-[0-9]{3,5}(\.[0-9]{2})?$/i;
const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const busFormSchema = z.object({
  plateNumber: z
    .string()
    .trim()
    .min(6, 'Biển số xe không hợp lệ (ví dụ: 51B-248.19)')
    .regex(
      vnPlateRegex,
      'Biển số xe phải đúng định dạng Việt Nam (ví dụ: 51B-248.19 hoặc 29B-12345)'
    ),
  name: z
    .string()
    .trim()
    .min(3, 'Tên xe phải có ít nhất 3 ký tự')
    .max(80, 'Tên xe không vượt quá 80 ký tự'),
  capacity: z.coerce
    .number({ invalid_type_error: 'Sức chứa phải là số nguyên' })
    .int('Sức chứa phải là số nguyên')
    .min(4, 'Sức chứa tối thiểu là 4 chỗ')
    .max(60, 'Sức chứa tối đa là 60 chỗ'),
  driverName: z
    .string()
    .trim()
    .min(2, 'Vui lòng nhập họ tên tài xế (tối thiểu 2 ký tự)')
    .max(60, 'Họ tên tài xế không vượt quá 60 ký tự'),
  driverPhone: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, ''))
    .refine((v) => vnPhoneRegex.test(v), {
      message: 'Số điện thoại tài xế phải gồm 10 chữ số hợp lệ (VD: 0903456781)',
    }),
  routeId: z.string().nullable(),
  status: z.enum(['running', 'idle', 'maintenance', 'delayed']),
});

export const routeFormSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, 'Mã tuyến phải có từ 2 đến 10 ký tự')
    .max(10, 'Mã tuyến không vượt quá 10 ký tự')
    .regex(/^[A-Za-z0-9-_]+$/, 'Mã tuyến chỉ gồm chữ cái, số và dấu gạch'),
  name: z
    .string()
    .trim()
    .min(4, 'Tên tuyến đường phải có ít nhất 4 ký tự')
    .max(100, 'Tên tuyến không vượt quá 100 ký tự'),
  description: z
    .string()
    .trim()
    .max(300, 'Mô tả không vượt quá 300 ký tự'),
  color: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/, 'Màu sắc tuyến không hợp lệ'),
  shift: z.enum(['morning', 'afternoon']),
  startTime: z
    .string()
    .regex(timeRegex, 'Giờ bắt đầu phải theo định dạng HH:mm (VD: 06:30)'),
  endTime: z
    .string()
    .regex(timeRegex, 'Giờ kết thúc phải theo định dạng HH:mm (VD: 07:20)'),
  isActive: z.boolean(),
});

export const stopFormSchema = z.object({
  routeId: z.string().min(1, 'Vui lòng chọn tuyến đường'),
  name: z
    .string()
    .trim()
    .min(3, 'Tên trạm dừng phải có ít nhất 3 ký tự')
    .max(100, 'Tên trạm dừng không vượt quá 100 ký tự'),
  address: z
    .string()
    .trim()
    .min(5, 'Vui lòng nhập địa chỉ cụ thể (tối thiểu 5 ký tự)')
    .max(200, 'Địa chỉ không vượt quá 200 ký tự'),
  lat: z.coerce
    .number({ invalid_type_error: 'Vĩ độ phải là số thực' })
    .min(-90, 'Vĩ độ không hợp lệ')
    .max(90, 'Vĩ độ không hợp lệ'),
  lng: z.coerce
    .number({ invalid_type_error: 'Kinh độ phải là số thực' })
    .min(-180, 'Kinh độ không hợp lệ')
    .max(180, 'Kinh độ không hợp lệ'),
  orderIndex: z.coerce
    .number({ invalid_type_error: 'Thứ tự phải là số nguyên' })
    .int('Thứ tự phải là số nguyên')
    .min(1, 'Thứ tự trạm phải lớn hơn hoặc bằng 1'),
  scheduledTime: z
    .string()
    .regex(timeRegex, 'Giờ dự kiến phải theo định dạng HH:mm (VD: 06:45)'),
  isOrigin: z.boolean().optional(),
  isSchool: z.boolean().optional(),
});

export const studentFormSchema = z.object({
  studentCode: z
    .string()
    .trim()
    .min(3, 'Mã học sinh phải có ít nhất 3 ký tự')
    .max(20, 'Mã học sinh không vượt quá 20 ký tự'),
  fullName: z
    .string()
    .trim()
    .min(2, 'Vui lòng nhập họ tên học sinh')
    .max(80, 'Họ tên không vượt quá 80 ký tự'),
  grade: z
    .string()
    .trim()
    .min(2, 'Vui lòng nhập lớp học (VD: Lớp 3A1)')
    .max(20, 'Tên lớp không vượt quá 20 ký tự'),
  parentName: z
    .string()
    .trim()
    .min(2, 'Vui lòng nhập họ tên phụ huynh')
    .max(80, 'Họ tên phụ huynh không vượt quá 80 ký tự'),
  parentPhone: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, ''))
    .refine((v) => vnPhoneRegex.test(v), {
      message: 'Số điện thoại phụ huynh phải gồm 10 chữ số hợp lệ (VD: 0909112233)',
    }),
  routeId: z.string().min(1, 'Vui lòng chọn tuyến xe buýt'),
  stopId: z.string().min(1, 'Vui lòng chọn trạm đón trả học sinh'),
  attendanceStatus: z.enum(['waiting', 'boarded', 'dropped_off', 'absent']),
  notes: z.string().trim().max(250, 'Ghi chú không vượt quá 250 ký tự').optional(),
});

export const incidentFormSchema = z.object({
  busId: z.string().min(1, 'Không xác định được xe buýt'),
  type: z.enum([
    'traffic_jam',
    'breakdown',
    'weather',
    'medical',
    'off_route',
    'signal_lost',
    'other',
  ]),
  severity: z.enum(['low', 'medium', 'critical']),
  title: z
    .string()
    .trim()
    .min(5, 'Tiêu đề sự cố phải có ít nhất 5 ký tự')
    .max(120, 'Tiêu đề sự cố không vượt quá 120 ký tự'),
  description: z
    .string()
    .trim()
    .min(10, 'Vui lòng mô tả chi tiết tình huống (tối thiểu 10 ký tự)')
    .max(500, 'Mô tả không vượt quá 500 ký tự'),
  locationName: z
    .string()
    .trim()
    .min(3, 'Vui lòng nhập vị trí xảy ra sự cố')
    .max(150, 'Tên vị trí không vượt quá 150 ký tự'),
});

const cccdRegex = /^[0-9]{9,12}$/;
const licenseRegex = /^[A-Za-z0-9-]{8,20}$/;

export const parentRegisterSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(2, 'Vui lòng nhập họ và tên phụ huynh (tối thiểu 2 ký tự)')
      .max(80, 'Họ tên không vượt quá 80 ký tự'),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email('Email không đúng định dạng (VD: phuhuynh02@hutechbus.vn)'),
    phone: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s+/g, ''))
      .refine((v) => vnPhoneRegex.test(v), {
        message: 'Số điện thoại phải gồm 10 chữ số hợp lệ (VD: 0909123456)',
      }),
    password: z
      .string()
      .min(6, 'Mật khẩu phải có ít nhất 6 ký tự')
      .max(60, 'Mật khẩu không vượt quá 60 ký tự'),
    confirmPassword: z.string().min(1, 'Vui lòng nhập lại mật khẩu'),
    address: z
      .string()
      .trim()
      .min(6, 'Vui lòng nhập địa chỉ nhà/khu vực đón (tối thiểu 6 ký tự)')
      .max(200, 'Địa chỉ không vượt quá 200 ký tự'),
    studentFullName: z
      .string()
      .trim()
      .min(2, 'Vui lòng nhập họ và tên học sinh')
      .max(80, 'Họ tên học sinh không vượt quá 80 ký tự'),
    studentGrade: z
      .string()
      .trim()
      .min(2, 'Vui lòng nhập lớp học (VD: Lớp 3A1)')
      .max(25, 'Tên lớp không vượt quá 25 ký tự'),
    studentCode: z.string().trim().max(20, 'Mã học sinh tối đa 20 ký tự').optional(),
    preferredRouteId: z.string().min(1, 'Vui lòng chọn tuyến xe buýt mong muốn'),
    preferredStopId: z.string().min(1, 'Vui lòng chọn trạm đón gần nhà'),
    notes: z.string().trim().max(250, 'Ghi chú tối đa 250 ký tự').optional(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Mật khẩu nhập lại không khớp',
    path: ['confirmPassword'],
  });

export const driverRegisterSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(2, 'Vui lòng nhập họ và tên tài xế (tối thiểu 2 ký tự)')
      .max(80, 'Họ tên không vượt quá 80 ký tự'),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email('Email không đúng định dạng (VD: taixe04@hutechbus.vn)'),
    phone: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s+/g, ''))
      .refine((v) => vnPhoneRegex.test(v), {
        message: 'Số điện thoại phải gồm 10 chữ số hợp lệ (VD: 0903456789)',
      }),
    password: z
      .string()
      .min(6, 'Mật khẩu phải có ít nhất 6 ký tự')
      .max(60, 'Mật khẩu không vượt quá 60 ký tự'),
    confirmPassword: z.string().min(1, 'Vui lòng nhập lại mật khẩu'),
    nationalId: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s+/g, ''))
      .refine((v) => cccdRegex.test(v), {
        message: 'Số CCCD/CMND phải gồm 9 đến 12 chữ số',
      }),
    licenseNumber: z
      .string()
      .trim()
      .refine((v) => licenseRegex.test(v), {
        message: 'Số GPLX không hợp lệ (gồm 8–20 chữ số/ký tự, VD: 790123456789)',
      }),
    licenseClass: z.enum(['B2', 'C', 'D', 'E']),
    yearsExperience: z.coerce
      .number({ invalid_type_error: 'Số năm kinh nghiệm phải là số' })
      .int('Số năm kinh nghiệm phải là số nguyên')
      .min(1, 'Tài xế xe buýt học sinh cần tối thiểu 1 năm kinh nghiệm')
      .max(45, 'Số năm kinh nghiệm không hợp lệ'),
    proposedPlateNumber: z
      .string()
      .trim()
      .optional()
      .refine((v) => !v || vnPlateRegex.test(v), {
        message: 'Biển số xe phải đúng định dạng VN (VD: 51B-488.99)',
      }),
    address: z
      .string()
      .trim()
      .min(6, 'Vui lòng nhập địa chỉ thường trú (tối thiểu 6 ký tự)')
      .max(200, 'Địa chỉ không vượt quá 200 ký tự'),
    notes: z.string().trim().max(250, 'Ghi chú tối đa 250 ký tự').optional(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Mật khẩu nhập lại không khớp',
    path: ['confirmPassword'],
  });

export const supportTicketSchema = z.object({
  senderName: z
    .string()
    .trim()
    .min(2, 'Vui lòng nhập họ tên người liên hệ')
    .max(80, 'Họ tên tối đa 80 ký tự'),
  senderPhone: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, ''))
    .refine((v) => vnPhoneRegex.test(v), {
      message: 'Số điện thoại liên hệ phải gồm 10 chữ số hợp lệ (VD: 0908112233)',
    }),
  target: z.enum(['admin', 'driver']),
  category: z.enum([
    'leave_request',
    'pickup_change',
    'route_consult',
    'driver_support',
    'registration_help',
    'feedback_urgent',
  ]),
  subject: z
    .string()
    .trim()
    .min(4, 'Tiêu đề yêu cầu phải có ít nhất 4 ký tự')
    .max(120, 'Tiêu đề tối đa 120 ký tự'),
  message: z
    .string()
    .trim()
    .min(8, 'Vui lòng mô tả rõ nội dung cần hỗ trợ (tối thiểu 8 ký tự)')
    .max(600, 'Nội dung tối đa 600 ký tự'),
});

export function extractFieldErrors(error: z.ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? 'form');
    if (!fieldErrors[key]) {
      fieldErrors[key] = issue.message;
    }
  }
  return fieldErrors;
}
