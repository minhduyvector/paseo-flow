# 05 · Dùng Paseo Flow hằng ngày

[Trang chính](../README.md) · [Cài đặt, phục hồi](04-van-hanh.md) · [Cấu hình kiểm thử](06-kiem-thu.md)

## Mở đúng nơi, nói kết quả cần có

1. Trong Paseo, mở workspace của dự án → **chat mới** → bộ chọn **Profiles**. Chọn trước tin nhắn đầu tiên. Không đổi profile trên chat cũ để chuyển sang Flow.
2. Chọn **Flow · Lead** khi làm trong một repo. Chọn **Flow · Supervisor** khi phải chứng minh kết quả qua nhiều repo, kể cả trường hợp sửa Web nhưng phải chạy với Backend. Ở chế độ tự chủ chỉ tạo **một** chat Supervisor, ví dụ ở Web cho việc Web + Backend. Khi cần giao việc, Supervisor có thể mở lại đúng workspace đã đăng ký trong phạm vi Goal, kể cả workspace từng lưu trữ. Ở chế độ thủ công mở sẵn các workspace liên quan. Có Figma thì mở từ **Web hoặc Central**, không từ Backend.
3. Nhắn như nói với một kỹ sư: ai cần làm gì, sau đó phải thấy gì, điều gì không được thay đổi. Có thiết kế thì gửi link đúng frame. Không cần tự gọi tool hoặc dựng đội.
4. **Với chế độ tự chủ**, cứ để agent làm và đọc kết quả trong chat. Vẫn cần duyệt kế hoạch sửa có nhiều repo, nối tiếp, tin nguồn không rõ và các phép kiểm cần quyền riêng. Không cần để bảng Flow mở. Nếu muốn xem ảnh, kiểm tra quyền, dừng hoặc xem lại sau, dùng **Command Center → Open Paseo Flow → Làm mới**.
5. Agent báo kết quả, những gì đã thử và phần chưa chứng minh. **Đã bàn giao · chưa nghiệm thu** nghĩa là đã kết thúc công việc tự động, còn phần cần mắt người. Không giữ quyền ghi hoặc đợi tin nhắn để bàn giao. Chỉ xác nhận sau khi đã xem đúng phiên bản. **Đã nghiệm thu** không phải đã commit, merge hoặc phát hành.

### Giao việc trước khi đi ngủ

> Sửa bố cục Founder Bento khi tiêu đề dài. Giữ nguyên dữ liệu và hành vi, tự chọn giải pháp theo component hiện có. Kiểm tra bản thường, bản dài và test liên quan. Nếu gặp trở ngại, làm nốt phần độc lập rồi báo kết quả và phần chưa xác minh. Không phát hành.

Không cần thêm câu “tôi duyệt” hay gõ `/auto`. Nếu chỉ cần tư vấn hãy nói “chỉ phân tích, không sửa”. Máy chạy daemon phải còn thức, có mạng, đủ hạn mức model và Docker nếu dùng tích hợp. Khóa màn hình khác với cho máy ngủ. Không tự tăng quyền, ghi đè ảnh chuẩn, bỏ qua test đỏ hoặc tự chạy lại sau khi mất kết nối. Quyền được đặt theo repo, xem [04](04-van-hanh.md). Repo chưa bật hoặc check buộc duyệt riêng vẫn giữ quy trình thủ công.

**Goal** = kết quả muốn đạt. **Task** = phần việc giao cho một người. **Evidence** = bằng chứng trên chính bản code đang xét. Ví dụ: chọn mẫu khác, lưu, đọc lại và thấy đúng ở trang công khai. Ảnh bộ chọn đẹp không chứng minh dữ liệu đã được lưu.

**Kiểm tra nhanh:** nhắn “Dùng flow_status cho biết vai trò và các repo bạn phụ trách. Không tạo Goal, không sửa.” Lead chỉ thấy repo đang mở, Supervisor thấy các repo đã đăng ký. Không có `flow_status` thì dừng, kiểm tra plugin. Nếu chưa thấy profile, thử mở chat mới hoặc dùng **+ Lead** / **+ Supervisor** trong bảng Flow thay thế. Không tạo thêm chat khi một phiên đã nhận việc.

## Bài thử đầu tiên: không sửa code

Trong **Central → Flow · Lead**, thay `[link Figma]` bằng liên kết tới frame lỗi đăng nhập của bạn rồi gửi:

> Chỉ đọc, không sửa. So sánh màn hình lỗi đăng nhập với frame [link Figma]. Dùng central/login và central/login-unit. Xem ảnh 390 và 1440, kiểm tra mã yêu cầu, cách thử lại, chữ xuống dòng và phần khác Figma. Tách khác biệt đã ghi nhận khỏi lỗi mới. Để tôi xác nhận độ khớp bằng mắt, không tự duyệt chuẩn.

Frame mẫu có nút **Xem trạng thái hệ thống**. `vector-hub-central/e2e/center-figma-shots.mjs` ghi nhận thiếu hành động thứ hai; code `src/routes/login-error.tsx` chỉ hiển thị nút thử lại ở trạng thái này. Dữ liệu mã yêu cầu thực tế dài 32 ký tự, khác mẫu Figma. Đừng tự thêm một đích không có thật, rút ngắn mã hay coi test xanh là quyết định sản phẩm. Ở chế độ tự chủ chỉ cần đọc báo cáo, không cần chọn chuẩn hoặc hủy.

## Mẫu giao việc khác

**Web → Flow · Lead · sửa nhỏ, không cần Figma**

> Sửa phần tiêu đề Founder Bento bị chật khi tên dài, không đổi thứ tự nội dung và các mẫu khác. Dùng component và token trong DESIGN.md. Chạy web/founder-unit, web/founder-bento và web/founder-long. Cho tôi thấy trên điện thoại và desktop; báo rõ nếu không tái hiện được lỗi.

**Web → Flow · Supervisor · thay đổi ảnh hưởng dữ liệu**

> Kiểm tra trên Web + Backend bằng dữ liệu mẫu: chọn mẫu và bảng màu không mặc định, xem trước, lưu, đọc lại; khách không được thấy thông tin chỉ dành cho thành viên. Không sửa code. Dùng web/founder-journey và backend/founder-api. Mức critical, có Tester và Reviewer độc lập cho từng repo. Nêu rõ ca chưa được chứng minh.

**Central → Flow · Supervisor · phân quyền**

> Chỉ kiểm tra trên Central + Backend trong môi trường riêng, không chạm dev dùng chung. Chạy central/access-unit, central/access-journey và backend/typecheck. Phân biệt hành vi trên màn hình và kiểm tra từ máy chủ. Nếu chưa chứng minh một quyền cụ thể, giữ nguyên khoảng trống, không lấy typecheck làm chứng cứ phân quyền.

**Backend → Flow · Lead · lỗi nghiệp vụ**

> Điều tra lỗi lưu hồ sơ Founder, nêu bước tái hiện trước khi sửa. Giữ dữ liệu khác, không gọi dịch vụ thật. Kiểm tra backend/founder-api. Nếu kịch bản không có ca tái hiện lỗi, nói rõ và đề xuất bổ sung bằng chứng, không kết luận từ lint.

## Thiết kế Figma để agent ít phải đoán

- Với màn hình mới, quyết định bố cục, hành động chính, nội dung, trạng thái lỗi/trống và cách quay lại trước khi code. Với sửa khoảng cách nhỏ, thường chỉ cần component hiện có và ảnh trình duyệt.
- Chọn **frame**, không chọn lớp chữ hay cả trang → **Copy link to selection**. Mỗi Goal nhận một node. Dán link có `node-id` và bỏ tham số chia sẻ không cần thiết. Dùng dữ liệu mẫu, không gửi bí mật. Nếu có cả mobile và desktop, chọn frame chính, ghi quy tắc co giãn; cần đối chiếu kỹ frame thứ hai thì mở Goal riêng.
- Ưu tiên Auto Layout, tên layer có nghĩa, biến màu/khoảng cách, thành phần có sẵn và quy tắc responsive. Yêu cầu agent đối chiếu `DESIGN.md`, tìm component thực, nói rõ nơi chưa map được. Flow đọc ảnh, thông số và liên kết biến từ node qua Figma Console MCP, không sửa Figma và không tự thiết lập Code Connect.
- Mẫu: “Implement [link frame] cho [ai], giữ [hành vi]. 390 px xếp một cột; 1440 px theo frame. Dùng component có sẵn. Kiểm tra [tên check đúng màn hình], [hành trình nếu có]. Tôi duyệt độ khớp và cách khôi phục sau lỗi.” **Không có phép kiểm đúng màn hình?** Yêu cầu báo thiếu và thêm cấu hình theo [06](06-kiem-thu.md), không mượn ảnh của trang khác.

## Khi muốn xem lại hoặc dùng chế độ thủ công

| Bảng Flow | Bạn cần làm gì? |
|---|---|
| Đã bàn giao · chưa nghiệm thu | Không bắt buộc thao tác. Có thể xem và duyệt sau nếu phiên bản chưa thay đổi, không đánh thức agent. |
| Chờ duyệt | Xem kế hoạch và quyền. Duyệt kế hoạch không đồng nghĩa duyệt sản phẩm. |
| Chờ duyệt ảnh | Mở **Figma** nếu có, **Hiện tại** ở mọi kích thước, **Chuẩn** và **Sai lệch** nếu có. Khi chiều cao thay đổi, xem hai ảnh và số đo thay vì ảnh tô khác biệt. Lần đầu chưa có chuẩn. |
| Ảnh đúng cho lần này | Ghi lý do → **Chấp nhận lần này**. Không đổi mốc. Một gói ảnh áp dụng cho tất cả tiêu chí cùng phép kiểm. Nếu mốc đã đổi, không ghi đè, xem lại hoặc chụp lại ở lượt nối tiếp. |
| Ảnh đúng và muốn giữ làm mốc | Ghi lý do → **Chấp nhận và đặt làm chuẩn**. Chỉ dùng cho thay đổi chủ ý; mốc áp dụng cho các lần chạy sau trên môi trường tương ứng. |
| Ảnh sai | Ghi chú “390 px xuống dòng sai” → **Yêu cầu sửa**. Flow báo cho phiên chủ, không thay ảnh chuẩn. Nếu đã bàn giao, mở chat chủ và yêu cầu nối tiếp thay vì tự chạy lại. Nếu Goal chỉ đọc, mở Goal sửa riêng. |
| Nghiệm thu thủ công | Sau khi tự kiểm, ghi kích thước, hành động, kết quả và ngoại lệ được phép → **Tôi đã kiểm chứng**. Không dùng nút này để bỏ qua test đỏ. |
| Chưa đạt / bản đã thay đổi | Đọc tiêu chí thiếu. Code đổi ở một trong các repo thì cần kiểm lại bản tích hợp. Kiểm tra lịch sử trước khi chạy lại, không bấm gửi liên tục. |

Khi duyệt UX, thử tìm hành động mà không có hướng dẫn, dùng Tab và Enter, gây lỗi, thử lại và mở lại dữ liệu. Có thấy đang lưu, lỗi nằm ở đâu, dữ liệu nào sẽ công khai? Đừng dùng ảnh tĩnh để kết luận những việc đó.

## Chỉnh tiếp và xử lý phản đối

Trong chính chat chủ, nhắn “Chỉnh thêm khoảng cách trên bản vừa làm, giữ các tiêu chí trước”. Agent dùng `continueFrom` với ID Goal cũ; xem phạm vi và duyệt lại. Cùng checkout, chính sách, chủ, thiết kế, phiên bản và tiêu chí; không tự mở thêm quyền. Chỉ file do Flow đã ghi mới được chuyển tiếp, không mang bằng chứng cũ sang. Nếu có thay đổi ngoài Flow trên checkout ghi, kể cả ở file khác, Flow dừng để đối chiếu thay vì tự hòa giải. Không tự stash, reset hoặc commit.

`changes` của Tester hoặc Reviewer tạo phản đối có ID tác vụ. Phiên độc lập cùng vai và repo phải kiểm lại bản cuối rồi nêu `resolves` với các ID đã xử lý và bằng chứng. Chỉ báo `done` chung chung không đủ. Khi bản cũ là **lý do duy nhất** khiến Tester/Reviewer bị chặn, agent trả `blocked` với `staleAssignment:true`; cha có thể yêu cầu thay một lần nếu phiên đã rảnh, không có tin chờ, việc nền hay phép kiểm đang chạy. Nếu không chắc, dừng để kiểm tra.

## Ai làm gì và khi nào dừng?

Lead làm trực tiếp việc nhỏ; Supervisor phối hợp các Lead. Scout tìm thông tin, Engineer sửa, Tester kiểm tra, Reviewer phản biện độc lập. Việc `critical` cần kiểm thử và review cho từng repo trên cùng bản cuối. Agent tự phân việc; bạn không phải tạo sáu chat. Nếu gặp quota, phiên đứng yên hoặc sai quyền: **Làm mới**, xem phiên và hàng đợi trước; **Dừng quyền Flow**, chờ test ngừng, dùng Stop của Paseo nếu cần. Sau khi kiểm tra, **Tiếp tục**, hoặc **Thay phiên chủ** rồi **Tiếp tục**. **Hủy mục tiêu** không hoàn tác file. **Lưu trữ phiên con** sau khi đóng và không còn hoạt động. Xem [vận hành](04-van-hanh.md) nếu plugin báo khóa hoặc policy thay đổi.
