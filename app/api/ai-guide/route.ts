import { NextRequest, NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import type {
  AiGuideRequestPayload,
  AiRole,
  AiScreenContext,
} from '@/types/ai';

export const dynamic = 'force-dynamic';

const MAX_MESSAGES = 12;
const MAX_IMAGE_BASE64_LENGTH = 5_200_000; // ~3.8 MB ảnh sau nén
const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash'];

async function resolveGeminiApiKey(): Promise<string> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    const cfKey = (env as Record<string, unknown>)?.GEMINI_API_KEY;
    if (typeof cfKey === 'string' && cfKey.trim()) {
      return cfKey.trim();
    }
  } catch {
    // Đang chạy trong môi trường Next.js Node.js cục bộ
  }
  return process.env.GEMINI_API_KEY?.trim() || '';
}

function buildRolePrivacyRule(role: AiRole): string {
  switch (role) {
    case 'parent':
      return [
        '- Người dùng hiện là PHỤ HUYNH. Chỉ tư vấn về chính học sinh của họ, trạm đón, ETA, trạng thái điểm danh, cảnh báo sự cố và xe buýt chở con.',
        '- TUYỆT ĐỐI KHÔNG tiết lộ dữ liệu của học sinh/phụ huynh khác và KHÔNG hướng dẫn các thao tác quản trị (Admin) hay phát GPS Tài xế.',
      ].join('\n');
    case 'driver':
      return [
        '- Người dùng hiện là TÀI XẾ. Hướng dẫn cụ thể cách bắt đầu/kết thúc chuyến, phát GPS thật ngoài đường, khắc phục lỗi quyền vị trí/HTTPS, giữ sáng màn hình, quy trình điểm danh đúng thứ tự (Chờ đón → Lên xe → Xuống xe hoặc Vắng), và gửi cảnh báo sự cố.',
        '- Luôn nhắc ngắn gọn nguyên tắc an toàn giao thông: chỉ thao tác điện thoại khi xe đã dừng đỗ an toàn.',
      ].join('\n');
    case 'admin':
      return [
        '- Người dùng hiện là QUẢN TRỊ VIÊN (Admin). Hỗ trợ giám sát đa xe trên bản đồ, xử lý cảnh báo sự cố, thêm/sửa/xóa Xe buýt, Tuyến đường, Trạm dừng (nhấp chọn tọa độ trên bản đồ), Học sinh và tạo/tải Mã QR chia sẻ.',
      ].join('\n');
    default:
      return [
        '- Người dùng chưa đăng nhập (Khách). Hướng dẫn chọn đúng tab vai trò trên trang Đăng nhập (/login), dùng nút Tài khoản Demo nhanh 1 chạm (taixe01@hutechbus.vn, phuhuynh01@hutechbus.vn, admin@hutechbus.vn — mật khẩu 123456), quét Mã QR cho điện thoại hoặc mở nhanh bản đồ /track?bus=BUS-01.',
        '- Không bịa hoặc tiết lộ thông tin cá nhân của học sinh cụ thể khi chưa đăng nhập.',
      ].join('\n');
  }
}

function buildSystemInstruction(ctx?: AiScreenContext | null): string {
  const role: AiRole = ctx?.role ?? 'guest';
  const contextBlock = ctx
    ? JSON.stringify(ctx, null, 2)
    : 'Người dùng đang tạm tắt chia sẻ ngữ cảnh màn hình.';

  return [
    'Bạn là "Trợ lý AI Xe Buýt" tích hợp ngay bên trong ứng dụng Web/PWA Giám sát Xe Buýt Đưa Đón Học Sinh (School Bus Tracking).',
    '',
    '## Quy tắc trả lời bắt buộc:',
    '- Trả lời 100% bằng **tiếng Việt**, thân thiện, ngắn gọn, súc tích, dễ đọc trên cả điện thoại và máy tính.',
    '- Khi hướng dẫn thao tác, luôn trình bày rõ theo **từng bước đánh số (1., 2., 3.)**, in đậm tên nút/huy hiệu trên màn hình.',
    '- Bám sát ĐÚNG mục/tab con (`activeSectionTitle`), hộp thoại đang mở (`activeModalTitle`), nội dung đang hiển thị trên màn hình (`visibleScreenText`) và ảnh chụp màn hình đính kèm (nếu có). Mở đầu bằng cách nhận diện ngắn gọn màn hình/mục người dùng đang mở giống trợ lý Gemini Side Panel.',
    '- Khi người dùng hỏi về **điểm dừng bất chợt**, **tên địa điểm/đoạn đường**, **vượt tốc độ / dưới tốc độ cho phép (biển 40/50/60/80 km/h)** hoặc **xe đi lệch tuyến**: trích dẫn đúng tên đường, giới hạn tốc độ (OSM/TT38), thời lượng dừng hoặc khoảng cách lệch đang hiển thị trên màn hình, rồi đưa ra phương án xử lý an toàn thực tế (không khuyến khích gọi điện làm mất tập trung tài xế đang lái; ưu tiên nút **Báo điều hành kiểm tra ngay** hoặc **Yêu cầu tài xế báo lý do 1 chạm**).',
    '- Không bịa số liệu, tên phiếu, tên học sinh hoặc tọa độ không có trong ngữ cảnh hoặc ảnh chụp.',
    '',
    '## Quy tắc phân quyền & bảo mật:',
    buildRolePrivacyRule(role),
    '',
    '## Ngữ cảnh màn hình hiện tại (screenContext):',
    '```json',
    contextBlock,
    '```',
  ].join('\n');
}

function extractBase64Payload(
  rawImage?: string | null,
  explicitMime?: string | null
): { data: string; mimeType: string } | null {
  if (!rawImage || typeof rawImage !== 'string') return null;
  const trimmed = rawImage.trim();
  if (!trimmed) return null;

  const dataUrlMatch = /^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i.exec(
    trimmed
  );
  if (dataUrlMatch) {
    const mime =
      dataUrlMatch[1].toLowerCase() === 'image/jpg'
        ? 'image/jpeg'
        : dataUrlMatch[1].toLowerCase();
    return { mimeType: mime, data: dataUrlMatch[2] };
  }

  const mime =
    explicitMime && /^image\/(jpeg|png|webp)$/i.test(explicitMime)
      ? explicitMime.toLowerCase()
      : 'image/jpeg';
  return { mimeType: mime, data: trimmed };
}

export async function POST(request: NextRequest) {
  let body: AiGuideRequestPayload;
  try {
    body = (await request.json()) as AiGuideRequestPayload;
  } catch {
    return NextResponse.json(
      {
        error: 'Dữ liệu yêu cầu không hợp lệ.',
        reply:
          'Không đọc được nội dung câu hỏi. Bạn vui lòng thử gửi lại giúp mình nhé.',
      },
      { status: 400 }
    );
  }

  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const validMessages = rawMessages
    .filter(
      (m) =>
        m &&
        (m.role === 'user' || m.role === 'model') &&
        typeof m.text === 'string' &&
        m.text.trim().length > 0
    )
    .slice(-MAX_MESSAGES);

  if (validMessages.length === 0) {
    return NextResponse.json(
      {
        error: 'Thiếu nội dung câu hỏi.',
        reply: 'Bạn hãy nhập câu hỏi hoặc chọn một gợi ý nhanh bên dưới nhé.',
      },
      { status: 400 }
    );
  }

  const parsedImage = extractBase64Payload(
    body.imageBase64,
    body.imageMimeType
  );
  if (parsedImage && parsedImage.data.length > MAX_IMAGE_BASE64_LENGTH) {
    return NextResponse.json(
      {
        error: 'Ảnh đính kèm quá lớn.',
        reply:
          'Ảnh bạn đính kèm hơi nặng. Vui lòng chọn ảnh dung lượng nhỏ hơn hoặc dùng nút **Chụp màn hình trang này** để tự nén tối ưu nhé.',
      },
      { status: 413 }
    );
  }

  const apiKey = await resolveGeminiApiKey();
  if (!apiKey) {
    return NextResponse.json(
      {
        error: 'MISSING_API_KEY',
        reply: [
          'Trợ lý AI hiện chưa được cấu hình khóa **`GEMINI_API_KEY`** trên máy chủ.',
          '',
          'Nếu bạn là quản trị kỹ thuật, hãy thiết lập theo 2 bước:',
          '1. Trên máy cục bộ: thêm `GEMINI_API_KEY=...` vào file `.env.local` hoặc `.dev.vars`.',
          '2. Trên Cloudflare Workers: chạy lệnh `npx wrangler secret put GEMINI_API_KEY`.',
        ].join('\n'),
      },
      { status: 503 }
    );
  }

  const contents = validMessages.map((msg, idx) => {
    const isLastUserTurn =
      idx === validMessages.length - 1 && msg.role === 'user';
    const parts: Array<
      | { text: string }
      | { inline_data: { mime_type: string; data: string } }
    > = [{ text: msg.text.trim() }];

    if (isLastUserTurn && parsedImage) {
      parts.push({
        inline_data: {
          mime_type: parsedImage.mimeType,
          data: parsedImage.data,
        },
      });
    }

    return {
      role: msg.role === 'model' ? 'model' : 'user',
      parts,
    };
  });

  const geminiBody = {
    system_instruction: {
      parts: [{ text: buildSystemInstruction(body.screenContext) }],
    },
    contents,
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 1024,
    },
  };

  let lastStatus = 500;

  for (const model of GEMINI_MODELS) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(geminiBody),
        }
      );

      lastStatus = response.status;

      if (!response.ok) {
        if (response.status === 429 || response.status >= 500) {
          continue;
        }
        if (response.status === 401 || response.status === 403) {
          return NextResponse.json(
            {
              error: 'INVALID_API_KEY',
              reply:
                'Khóa `GEMINI_API_KEY` trên máy chủ không hợp lệ hoặc chưa được cấp quyền Gemini API. Quản trị viên vui lòng kiểm tra lại secret trên Cloudflare Workers.',
            },
            { status: 502 }
          );
        }
        break;
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string }>;
          };
        }>;
      };

      const replyText =
        data.candidates?.[0]?.content?.parts
          ?.map((p) => p.text ?? '')
          .join('')
          .trim() || '';

      if (replyText) {
        return NextResponse.json({
          reply: replyText,
          model,
        });
      }
    } catch {
      lastStatus = 504;
    }
  }

  if (lastStatus === 429) {
    return NextResponse.json(
      {
        error: 'RATE_LIMITED',
        reply:
          'Trợ lý AI đang nhận nhiều yêu cầu cùng lúc (giới hạn tốc độ Gemini API). Bạn vui lòng đợi khoảng 10–15 giây rồi gửi lại câu hỏi nhé!',
      },
      { status: 429 }
    );
  }

  return NextResponse.json(
    {
      error: 'UPSTREAM_ERROR',
      reply:
        'Hiện chưa thể kết nối tới máy chủ Gemini AI để phân tích câu hỏi. Bạn vui lòng kiểm tra kết nối mạng và thử gửi lại sau ít giây.',
    },
    { status: 502 }
  );
}
