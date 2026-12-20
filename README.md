# Paseo Flow

**Giao một kết quả, nhận lại cách kiểm tra kết quả đó.** Paseo Flow là plugin điều phối công việc trên Paseo 0.22.1 với Pi 1.10.0, ưu tiên chất lượng sản phẩm rồi mới tối ưu thời gian và chi phí.

**v0.2.3 · [Hướng dẫn dùng hằng ngày và prompt mẫu](docs/05-su-dung.md)** · [Kiểm thử, Figma và ảnh chuẩn](docs/06-kiem-thu.md). Có bảng Flow, quyền theo repo, kiểm chứng bản tích hợp và duyệt ảnh. Không cần SLP hay skill toàn cục. Không tự động cài vào daemon khi clone. Chưa có benchmark chứng minh nhanh hoặc rẻ hơn SLP.

**Nâng cấp từ 0.2.0:** đọc [quyền và chuyển đổi state](docs/04-van-hanh.md#6-cập-nhật-và-quay-lại) trước khi nạp plugin. Hoàn tất cả các việc còn chờ duyệt và sao lưu. Lần ghi đầu chuyển sang state v2; bản cũ không đọc được state mới.

## Bắt đầu

```bash
npm ci --ignore-scripts
npm --prefix plugin ci --ignore-scripts
npm run check     # TypeScript + kiểm thử lõi và Chrome
npm run lab       # daemon 0.22.1 + Pi thật, model trả lời theo kịch bản local
npm run journey   # 7 ca Chrome: lưu và mở lại đúng mẫu, giữ màu và mô tả
```

Trong workspace mở **chat mới → Profiles → Flow · Lead** (một repo) hoặc **Flow · Supervisor** (nhiều repo), rồi gửi mục tiêu. Với [chế độ tự chủ](docs/04-van-hanh.md), agent làm việc trong phạm vi cấp trước, báo cáo qua chat và để lại phần cần mắt người cho bạn xem sau. Dùng **Command Center → Open Paseo Flow → Làm mới** khi cần duyệt quyền, xem ảnh, nghiệm thu hay xử lý vướng mắc. Nút + Lead / + Supervisor trong bảng vẫn dùng được. [Cài đặt và khôi phục](docs/04-van-hanh.md) · [Vì sao không chỉ dùng profile?](docs/02-thiet-ke.md#profile)

## Ví dụ trong một phút

Bạn nói: **“Cho tôi chọn mẫu cho hồ sơ Founder, đóng lại mở ra vẫn phải đúng mẫu.”**

- **Goal — mục tiêu:** người dùng chọn được mẫu và lựa chọn được giữ lại.
- **Task — phần việc:** nối bộ chọn với chức năng lưu và đọc hồ sơ. Chỉ tách việc nếu có người phụ trách hoặc phụ thuộc khác nhau.
- **Evidence — bằng chứng:** trên bản đã tích hợp, dùng hồ sơ thử chọn mẫu **khác mặc định**, lưu, mở lại trong phiên mới và đối chiếu đúng mẫu đã chọn.
- **Nghiệm thu theo hành trình:** so điều vừa quan sát với lời yêu cầu gốc. Nếu mới dựng xong giao diện, báo “đã có giao diện, chưa lưu được”, không báo “đã xong”.

Ba khái niệm đầu là ba câu hỏi, **không phải ba biểu mẫu**. Nghiệm thu là quyết định dựa trên câu trả lời, không phải một agent mới. Bạn chỉ cần nói mục tiêu bằng ngôn ngữ bình thường.

## Đọc tiếp

| Tài liệu | Câu hỏi được trả lời |
|---|---|
| [04 · Vận hành](docs/04-van-hanh.md) | Cài, cấu hình quyền và phép kiểm, khôi phục, gỡ cài đặt. |
| [01 · Từ yêu cầu đến nghiệm thu](docs/01-nghiem-thu.md) | Vì sao cần Goal, Task, Evidence? Khi nào có thể nói “đã xong”? |
| [02 · Thiết kế trên Paseo](docs/02-thiet-ke.md) | Giữ gì từ Mingwei và SLP? Paseo đã có gì? Vì sao không ép dùng skill hay cả đội cho mọi việc? |
| [03 · Thử nghiệm và đánh giá](docs/03-danh-gia.md) | Làm thế nào so sánh chất lượng, tốc độ và chi phí mà không đánh đổi an toàn? |

## Nguyên tắc

1. Việc nhỏ có thể chỉ cần một phiên. Tách việc khi giúp làm song song an toàn hoặc tạo kiểm chứng độc lập.
2. Dùng công cụ có sẵn của Paseo và repo trước khi viết thêm công cụ mới. Không yêu cầu agent thuật lại một quy trình chung.
3. Không biến thiếu bằng chứng thành “đạt”. Không bắt người dùng quản lý từng agent.
4. Quyền sửa code không bao gồm quyền commit, push, merge, triển khai hay thao tác dữ liệu thật. Trạng thái nghiệm thu và trạng thái phát hành là hai thông tin riêng.
