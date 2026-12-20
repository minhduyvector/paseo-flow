# 02 · Thiết kế trên Paseo

[Trang chính](../README.md) · [Nghiệm thu](01-nghiem-thu.md) · [Đánh giá](03-danh-gia.md)

**Quyết định:** dùng Paseo làm nơi vận hành agent. Chỉ bổ sung chức năng khi một vấn đề thực tế chưa được Paseo hoặc công cụ sẵn có của dự án giải quyết. v0.2 dùng profile gốc của Paseo để mở phiên và plugin để thực thi. Không tạo provider mới.

## Ai làm gì?

- Bạn có thể nói chuyện trực tiếp với **Lead** khi chỉ có một repo, hoặc với **Supervisor** khi cần theo dõi mục tiêu xuyên dự án. Không bắt bạn chuyển tiếp tin giữa các phiên.
- **Supervisor** giữ yêu cầu ban đầu, điều kiện nghiệm thu, quyết định chờ bạn và kết quả liên repo. Không tự cấp quyền cho cấp dưới.
- **Lead** chịu trách nhiệm tích hợp trong repo. Với việc nhỏ, Lead có thể tự làm khi có quyền ghi. Với việc lớn, tách theo kết quả độc lập, không máy móc chia mỗi tầng code cho một người.
- **Engineer** thực hiện và tự kiểm tra. **Scout** khảo sát chỉ đọc khi có câu hỏi độc lập. **Reviewer** tìm rủi ro trên bản sửa xác định. **Test Engineer** thử hành vi độc lập khi đáng làm. Đây là trách nhiệm, không phải định biên bắt buộc.

Ví dụ Web dùng API hiện có thì không cần mở Backend Lead. Nếu phải thay đổi dữ liệu trả về, hai Lead thống nhất trường dữ liệu và phụ thuộc trước; sau đó một người kiểm tra luồng Web → API → mở lại hồ sơ. Một vùng code chỉ có một người ghi tại một thời điểm. Không chuyển người ghi khi chưa xác nhận người cũ đã dừng.

## Giữ gì, bỏ gì?

| Nguồn | Giữ | Không mặc định mang sang |
|---|---|---|
| [Mingwei `f023898`](https://github.com/MinhDuyDEV/mingwei/tree/f023898) | Điều kiện đạt theo yêu cầu gốc, kiểm tra sau tích hợp, kết quả cuối lượt thay cho tin nhắn ngược. | Director cho mọi việc, chuỗi lệnh quản lý và biên nhận thủ công cho từng bước. |
| [SLP `d9e0523`](https://github.com/minhduyvector/paseo-slp-plugin/tree/d9e0523) | Một người ghi mỗi phạm vi, kiểm soát model theo vai trò, review độc lập khi rủi ro cao. | Bắt đầu mọi việc bằng một đội đầy đủ, phụ thuộc vào sổ ghi chép dài để nhớ việc còn thiếu. |
| Repo sản phẩm | Quy tắc nghiệp vụ, tài liệu phiên bản đang dùng, công cụ kiểm chứng có thể chạy lại. | Nạp mọi tài liệu vào mọi phiên hoặc yêu cầu agent kể lại quy trình chung. |

## Ranh giới kỹ thuật

Thiết kế ban đầu dựa trên 0.21.6. Bản chạy dùng SDK **0.22.1** với Pi **1.10.0**. API tạo và gửi của SDK khác với công cụ `create_agent` / `send_agent_prompt` mà model tự gọi.

| Paseo đã cung cấp | Điều còn phải kiểm tra hoặc bổ sung |
|---|---|
| `create_workspace`, `create_agent`, `get_agent_status`, `get_agent_activity`, terminal và script. | Xác nhận quyền, workspace đích và khả năng chạy đồng thời an toàn. Không tạo bộ quản lý phiên thứ hai. |
| `list_profiles` cung cấp cấu hình; `create_agent` nhận các trường cấu hình, không nhận trực tiếp ID profile. | `server/host.ts` đặt provider/model và thinking, xác nhận sau khi tạo, trước khi gửi và trước khi xử lý công cụ Flow. Không tự hạ mức suy luận hay đổi model khi hết hạn mức. |
| `notifyOnFinish` báo khi hết lượt, lỗi hoặc cần quyền; có thể báo nhiều lượt nếu còn công việc (`agent/finish-subscriptions/internal/following.js`). | Hết lượt không phải hoàn thành mục tiêu. Không tạo vòng nhắn xác nhận. Phân biệt đang chờ, bị chặn và có kết quả. |
| `send_agent_prompt` có thể trả `queued` cùng mã tin. | `queued` chưa phải đã nhận. Với Pi bỏ hẳn `sessionMode`, không gửi `same`. Khi mất tín hiệu, đối chiếu trước khi gửi lại hay đổi người. |
| Kết quả cuối lượt được đính kèm thông báo và có giới hạn độ dài (`agent/finish-subscriptions/internal/notification.js`). | Gửi kết luận ngắn cùng vị trí bằng chứng. Không dùng nội dung thông báo bị cắt làm nguồn duy nhất để nghiệm thu. |

**Luồng v0.1:** `workspaces.ref(...).agents.create` tạo phiên không có prompt → xác nhận phiên → `send` có mã tin và `activeTurnBehavior: queue`. `flow_finish` ghi kết quả rồi gửi một tín hiệu một chiều qua SDK cho phiên cha đọc lại trạng thái. Không đăng ký thêm `notifyOnFinish` hay gửi xác nhận ngược. Không dùng `sessionMode`. Nếu trạng thái gửi không rõ, chỉ cảnh báo, không tự gửi lại. `agent.turn.after` xử lý lỗi và quota, không tự duyệt lượt thành công. `workspace.archive.before` của 0.22.1 cảnh báo khi còn mục tiêu chưa đóng; người có quyền vẫn có thể ép lưu trữ.

**Trạng thái cần giữ:** yêu cầu gốc, điều kiện đạt, người phụ trách, tham chiếu phiên và bản sửa, bằng chứng, điểm chặn và quyết định còn chờ. Mục tiêu đã quản lý nằm trong `paseo-flow/state.json` bên dưới thư mục daemon; hỏi đáp đơn giản không cần mở mục tiêu. Tệp ghi bằng đổi tên nguyên tử, một tiến trình sở hữu, có khóa khi ghi. Không sửa trực tiếp cơ sở dữ liệu Paseo.

## Model khởi điểm để so sánh

| Vai trò | Cấu hình dự kiến |
|---|---|
| Supervisor, Lead | Opus 5.5 High |
| Engineer, Test Engineer | DeepSeek 1214 High |
| Scout | Haiku 5.5 High |
| Reviewer | GPT-6.3 Astra Medium |

Đây là tên dễ đọc, không phải ID cấu hình có thể nhập thẳng. Dùng danh mục thực tế của máy khi thử nghiệm. Nếu thiếu model hoặc không bảo đảm được giới hạn quyền thì dừng phần phụ thuộc, không thay thế âm thầm.

## Khi nào nên có skill?

Skill là gói hướng dẫn hoặc công cụ tái sử dụng. Chỉ đưa vào ngữ cảnh khi nó bổ sung kiến thức khó suy ra, giúp tránh lỗi lặp lại hoặc cung cấp cách kiểm chứng đặc thù. Quyền truy cập và giới hạn thao tác thật không được phụ thuộc vào việc agent có đọc skill hay không.

- **Web:** tra tài liệu Next.js đúng phiên bản và điều kiện lưu hồ sơ khi chạm vào luồng đó. Không bắt một thay đổi văn bản đọc mọi quy tắc lưu.
- **Backend:** ưu tiên script kiểm tra nghiệp vụ hiện có trên môi trường tách biệt được cấp phép. Không chạy với dữ liệu khách hàng hoặc dịch vụ thật chỉ để lấy bằng chứng.
- **Central:** đối chiếu quyền ở máy chủ, không lấy việc ẩn nút làm bằng chứng đã chặn truy cập.

Lưu ý riêng cho Web: tại `develop` mốc `ba13044c`, `scripts/part-save/drift.mjs:33–47` đọc mốc Git và phạm vi kiểm chứng trực tiếp từ `.agents/skills/part-save/SKILL.md`. Không xóa hoặc rút gọn tùy ý. Nếu tách dữ liệu máy đọc ra khỏi hướng dẫn, phải chứng minh công cụ vẫn phát hiện code thay đổi ngoài phạm vi đã kiểm chứng. Đây là việc riêng, chưa thực hiện trong repo này.


<a id="profile"></a>
## Vì sao mở bằng profile nhưng vẫn giữ plugin?

**Profile là cấu hình mở chat**, không phải cơ chế cấp quyền. Chọn `Flow · Lead` nếu làm trong một repo, `Flow · Supervisor` nếu nhiều repo. Dùng nguyên trình soạn tin, đính kèm, lịch sử, thông báo và archive của Paseo. Không cần thêm sáu mục vào trình chọn: Engineer, Scout, Reviewer và Tester cần nhiệm vụ, repo và phiên cha cụ thể; tự tạo độc lập sẽ thiếu ngữ cảnh bàn giao.

**Plugin là phần thực thi.** Chỉ profile không thể khóa phạm vi ghi, theo dõi đúng bản tích hợp, truyền ảnh, xác nhận ai đã kiểm tra hoặc phân biệt lệnh kiểm tra thật với lời nói. Khi cần quyết định, bảng Flow hiển thị phạm vi và bằng chứng đúng phiên bản. Không nhận lời “ok” trong chat thay cho nút duyệt. Nút mở phiên trong bảng vẫn là đường dự phòng, không phải một đội thứ hai.

**Giới hạn 0.22.1:** `@getpaseo/protocol/dist/agent-profile.js` và `messages.js` định nghĩa profile như bộ giá trị được sao chép lúc tạo, không truyền ID profile cho `agent.create.before`. Client chỉ dùng `systemPrompt` khi tạo mới. Hai vai trò cùng model nên không thể nhận qua model, tên chat hay tin nhắn. `plugin/server/profiles.ts` đặt dấu hiệu tạo phiên riêng; `plugin/index.server.ts` đối chiếu nguyên trường, kiểm tra provider/model/mức suy luận, đặt vai trò vào metadata. Đến `agent.open.before` mới có ID phiên để đăng ký; kiểm tra workspace và đường dẫn trước khi gắn cùng công cụ và lớp giới hạn như đường mở từ bảng. Dấu hiệu là yêu cầu chọn vai trò, không phải khóa bí mật hoặc quyền ghi.

**Không chuyển chat đang chạy thành Flow bằng đổi profile.** Nếu plugin bị tắt, chỉ dẫn trong profile yêu cầu model dừng khi thiếu `flow_status`, nhưng không có rào chắn kỹ thuật do plugin cung cấp. Không sử dụng profile cho đến khi đã xác nhận plugin chạy. Gỡ profile trước khi gỡ plugin. Tránh sửa trường system prompt của hai profile; các chat Pi khác có thể dùng cùng model mà không vào Flow.
