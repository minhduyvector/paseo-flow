# 04 · Vận hành Paseo Flow 0.2.3

[Trang chính](../README.md) · [Nghiệm thu](01-nghiem-thu.md) · [Đánh giá](03-danh-gia.md)

## 1. Chạy thử trước khi cài

Yêu cầu: macOS hoặc Linux, Node 24 (tối thiểu 22.18), Git, npm, Pi 1.10.0 có trong `PATH`. Plugin và CLI ghim Paseo 0.22.1. Chạy các lệnh từ gốc `paseo-flow`. Cài phụ thuộc như trong README.

- `npm run check` chạy TypeScript và các ca lỗi trên checkout tạm và kiểm thử ảnh bằng Google Chrome, không sửa repo sản phẩm.
- `npm run lab` dùng CLI/daemon trong `node_modules`, nhà riêng tạm, cổng loopback, không ghép relay. Pi gọi máy chủ model giả lập nội bộ. Thử mở bảng qua RPC, tạo Lead tự chủ, Engineer thực hiện, kiểm chứng, bàn giao; Supervisor giao qua workspace, Scout đọc, Test Engineer kiểm tra, Reviewer đọc thay đổi; dừng và thay phiên chủ. Không đánh giá năng lực suy luận thực của model hoặc giao diện Desktop.
- `npm run journey` cần Google Chrome. Dùng ứng dụng mẫu, hồ sơ trình duyệt mới và hai kích thước màn hình. Không truy cập Vector Hub. Năm bản sai phải bị loại (bố cục, bộ nhớ, sai mẫu, mất màu, mất mô tả). Thiếu dịch vụ là chưa xác minh. Chỉ bản đúng cả bốn quan sát được chấp nhận.
- `npm run flow -- doctor --home "$HOME/.paseo"` đọc phiên bản daemon, catalog Pi, kiểm tra ID và mức suy luận; nếu có policy thì kiểm tra repo, phạm vi, tên phép kiểm và trạng thái khóa. Không khởi chạy tác vụ model. Có trong catalog không chứng minh còn quota.

## 2. Chuẩn bị cho một daemon được phép

Không cài đồng loạt. Dùng checkout Git tin cậy, đã có commit, không chứa bí mật, tốt nhất là worktree riêng. Ở chế độ thủ công mở các checkout trong Paseo trước. Khi tự chủ, Supervisor có thể mở lại workspace tại đúng đường dẫn trong Goal khi giao việc, không tự tạo worktree. Không để SLP, IDE hay agent bên ngoài cùng ghi một checkout. Plugin không cần chạy trên chính repo `paseo-flow`.

```bash
# Chỉ chạy khi đã chọn đúng daemon. Có thể dùng thư mục daemon thử riêng.
export PASEO_HOME="$HOME/.paseo"
npm run flow -- init --home "$PASEO_HOME" --write \
  web="$HOME/vector/vector-hub-web" \
  backend="$HOME/vector/vector-hub-backend" \
  central="$HOME/vector/vector-hub-central"
npm run flow -- doctor --home "$PASEO_HOME"
```

`init` chỉ tạo `$PASEO_HOME/paseo-flow/repos.json` nếu chưa tồn tại. Bỏ `--write` để bắt đầu chỉ đọc, không cấp phép chạy script. Có thể chỉ đăng ký một repo. Với `--write`, mẫu Vector Hub chỉ mở `src` nếu có, gợi ý lệnh `lint` và `typecheck` nếu đã khai báo. Lệnh init chưa cấu hình kiểm thử ứng dụng thật. Dùng [cấu hình kiểm thử](06-kiem-thu.md) trước khi nạp plugin để thêm phép kiểm. `pnpm`, dependency và các dịch vụ cần thiết phải có sẵn trên máy chạy daemon. Đọc lại lệnh trước khi dùng. Không cho phép script tự phát hành, khởi tạo dữ liệu thật hay dùng thông tin xác thực cá nhân.

**Ranh giới tin cậy:** plugin Paseo và phép kiểm chạy với tài khoản hệ điều hành của daemon. Không phải sandbox. Dù không có Bash tùy ý trong phiên Flow, lệnh đã duyệt có thể chạy code mà agent vừa sửa, đọc file của tài khoản, khởi chạy tiến trình con hoặc dùng mạng. Chỉ tin repo và công cụ đã kiểm tra. Dùng tài khoản/máy ảo tách biệt và dữ liệu giả khi có rủi ro. Không đặt thông tin nhạy cảm trong goal, hướng dẫn, log hoặc báo cáo. Chỉ người quản trị được sửa policy. Đường dẫn `writable` phải hẹp; tránh `.` hoặc thư mục script kiểm chứng.

### Provider Pi đăng ký qua extension

Flow tắt tự khám phá extension. Nếu Pi chỉ liệt kê model khi có extension, cho phép riêng gói cung cấp model đã kiểm tra bằng tệp `$PASEO_HOME/paseo-flow/provider-extensions.json`. Ví dụ (dùng đường dẫn tuyệt đối thật, không dùng `~`):

```json
{"ollama-cloud": ["/Users/owner/.pi/agent/npm/node_modules/pi-ollama-cloud"]}
```

Đây là code thực thi tin cậy, không lấy đường dẫn từ repo hoặc agent. Chỉ phiên có model thuộc nhà cung cấp này nạp gói đó, không bật skill chung. Kiểm tra bằng `pi --no-extensions --extension /absolute/path/to/package --list-models deepseek` và một phiên thật; catalog toàn cục có thể khác chế độ giới hạn.

## 3. Cài và mở bảng

Các lệnh sau **thay đổi daemon**. Chỉ chạy sau khi phê duyệt. Không cần tắt SLP hay sửa provider Pi. Trước khi cài, giữ bản sao config riêng tư và kiểm tra `paseo plugin ls --home "$PASEO_HOME"` để tránh trùng ID. Nếu plugins hoặc công cụ Paseo đang bị tắt, dừng và xác nhận quyền trước khi bật.

```bash
paseo plugin install "$PWD/plugin" --home "$PASEO_HOME"
paseo plugin ls paseo-flow --home "$PASEO_HOME"
npm run flow -- profiles --home "$PASEO_HOME"          # xem trước
npm run flow -- profiles --home "$PASEO_HOME" --write  # thêm 2 profile
```

Mở chat **mới** trong workspace, chọn **Flow · Lead** hoặc **Flow · Supervisor** trong Profiles trước khi gửi. Không mở mới được bằng profile thì dùng **Command Center → Open Paseo Flow** chọn **+ Lead** hoặc **+ Supervisor**. Nếu chat không tự mở, bấm tên phiên, hoặc dùng danh sách agent của Paseo. Không tự tạo profile giả qua tên phiên. Thư mục home phải được truyền cho **tiến trình daemon**, không chỉ cho shell đang chạy CLI. Nếu plugin không nhận diện home, nó từ chối mở phiên.

Ví dụ: “Ở Web hãy sửa lỗi chọn mẫu B rồi mở lại trở về A. Giữ nguyên dữ liệu khác. Chỉ tôi kiểm tra trên môi trường thử, không push.” Trước khi duyệt, đọc mục tiêu, phạm vi, rủi ro và từng phép kiểm. Nếu sai, dừng và hủy mục tiêu, yêu cầu lập lại. Đừng xác nhận thủ công nếu chưa kiểm tra. Bảng làm mới theo yêu cầu để tránh vòng hỏi tiến độ.

## Chế độ tự chủ theo repo

`autonomous: true` trong một mục của `repos.json` là quyền cấp trước cho phiên Flow mới, không phải tùy chọn do model quyết định. Chỉ bật cho repo tin cậy. Mọi repo trong Goal phải cùng bật. Nếu bỏ trường này hoặc đặt `false`, việc chỉnh sửa và đọc Figma cần duyệt theo từng kế hoạch như trước. Không đổi cấu hình khi còn Goal đang mở. Sao lưu, kiểm tra `doctor` và reload sau khi sửa.

- `approval: true` yêu cầu duyệt **một lượt thực thi cho mỗi phép kiểm** trong kế hoạch, kể cả khi có nhiều tiêu chí cùng dùng. Lượt đã khởi động tiêu quyền ngay cả khi thất bại. Nút **Cho chạy thêm một lần** gắn với bản đang xem. Nếu Lead và Tester đều cần chạy thì cần hai lượt riêng. Với việc critical nên để Tester chạy trực tiếp trên bản cuối. `quality --private` mặc định yêu cầu duyệt. Kiểm tra cấu hình thật, không suy quyền từ tên repo.
- Mọi Goal sửa nhiều repo trong phạm vi đều phải duyệt, kể cả khi chỉ ghi một repo. `changes:true` với nhiều repo buộc liệt kê `writeRepos` (ví dụ `['web']` trong phạm vi Web + Backend). Một repo có thể suy ra từ `changes`. Repo còn lại chỉ được đọc và chạy phép kiểm đã chọn trong kế hoạch. Phạm vi này giới hạn `flow_edit`, không cách ly tiến trình hệ điều hành. Nối tiếp việc cũ hoặc không đối chiếu được tin nguồn cũng cần duyệt.
- Chỉ sửa trong `writable`, bảo vệ file đã thay đổi trước lúc nhận việc, không mở rộng quyền Git. Sửa và kiểm thử không có nghĩa là cho phép đẩy code, deploy hoặc ghi dữ liệu thật. Luôn dùng repo tin cậy: không có sandbox cấp hệ điều hành.
- Sau khi đủ mọi phép kiểm tự động và review bắt buộc, Flow kết thúc công việc và trả quyền ghi, kể cả khi còn tiêu chí thủ công hoặc ảnh mới. CLI ghi `delivered-unreviewed`, không phải `accepted`. Duyệt sau chỉ có hiệu lực với đúng phiên bản bàn giao; không gọi lại model. Ảnh khác chuẩn không tự thay thế chuẩn.

## 4. Cấu hình bằng chứng

Ví dụ một mục trong mảng `repos.json` (thay các đường dẫn và cung cấp runner thật; ví dụ không tự chạy được):

```json
{
  "name": "web",
  "path": "/absolute/path/to/web",
  "writable": ["src/app/passport"],
  "critical": false,
  "hints": ["Xem PRODUCT.md khi sửa hành trình hồ sơ."],
  "checks": [{
    "name": "profile-save",
    "kind": "journey",
    "argv": ["node", "/trusted/checks/profile-save.mjs"],
    "marker": "FOUNDER_REOPEN_OK",
    "timeout": 120
  }]
}
```

`flow_goal` gắn từng tiêu chí với tên `repo/check` và loại `check` hoặc `journey`. `manual` cần `proof: human`, chỉ người ở bảng Flow xác nhận cùng ghi chú cho phiên bản hiện tại. Agent không tự khai báo một lệnh bất kỳ là bằng chứng. Phép kiểm khớp khi mã thoát bằng 0 **và** stdout có một dòng đúng marker. `marker` không phải chữ ký tin cậy: chính runner phải xác nhận đúng bản đang phục vụ, không có ca bị bỏ qua, và trạng thái sau hành động. Cấu hình `critical: true` để bắt buộc mỗi repo có phép kiểm hành vi (không chỉ ảnh), Tester trực tiếp chạy các phép kiểm bắt buộc và Reviewer độc lập trên cùng bản cuối. Xem [hợp đồng quan sát](06-kiem-thu.md#bằng-chứng-theo-hành-vi). Khi chưa có runner tích hợp, chọn xác minh tay cho hành trình; không thay bằng lint hay typecheck.

Dấu phiên bản bao gồm cấu hình repo, định danh thư mục, nhánh, Git HEAD, nội dung đã stage, trạng thái file và nội dung thay đổi kể cả file mới không bị Git bỏ qua, trên **tất cả** repo của Goal. Không bao gồm dữ liệu dịch vụ, biến môi trường hay file bị bỏ qua. Khi code đổi, kết quả cũ vẫn lưu để đối chiếu nhưng không đủ để nghiệm thu. Khi kiểm tra đang chạy, chặn sửa trong các repo liên quan. Flow không merge nhánh, không tự triển khai. Phải kiểm lại nếu bản tích hợp khác bản đã thử.

## 5. Khi xảy ra sự cố

- **Chờ duyệt:** quyền sửa giới hạn trong thư mục đã cấu hình; file bẩn trước lúc duyệt được bảo vệ. `flow_edit` thay một đoạn văn bản duy nhất hoặc tạo file mới. Không xóa/đổi tên file, không có shell, không commit. Cần thao tác khác thì dừng, không lách quyền.
- **Có tin bị giữ, agent đứng im, 429 hoặc sai model:** làm mới, xem phiên và hàng đợi. Không tự phát lại. Flow nhắc khi chưa có tiến triển sau khi giao việc, không tự hủy test dài. Ba lần kiểm cùng phép thử/tiêu chí/bản/agent hoặc ba lần giao cùng vai trò cùng repo từ một người giao là giới hạn. Không tự đổi model.
- **Dừng quyền Flow** khóa thao tác thay đổi và yêu cầu ngắt phép kiểm. Không phải nút dừng toàn máy: kiểm tra Pi, terminal và tiến trình con còn chạy. Không tự xóa dữ liệu, phiên, worktree hoặc hàng đợi. Dùng Stop của Paseo nếu cần dừng lượt AI.
- **Tiếp tục:** sau khi đã kiểm tra, phiên bị chặn ở cấp dưới sẽ bị thu hồi; người phụ trách đối chiếu trước khi giao lại. **Thay phiên chủ** chỉ khi đang dừng và đã kiểm tra người ghi cũ. Thao tác giữ mục tiêu, thu hồi quyền phiên cũ, tạo phiên chủ mới và vẫn dừng tới khi chọn Tiếp tục. **Hủy mục tiêu** đóng việc, không hoàn tác file.
- **Sau khởi động lại:** mở lại bảng. `state.json` lưu quyết định, phiên, bằng chứng. Không tái phát tin nhắn hay tự chạy lại lệnh dang dở. Khi runtime Flow nạp lại, cảnh báo được đặt lại theo thời điểm đã lưu. Nếu còn lượt kiểm chưa đối chiếu, dừng quyền Flow, kiểm tra tiến trình con, tài nguyên thử và hàng đợi. Chỉ sau khi chắc chắn đã ngừng, nhập ghi chú rồi xác nhận đúng mã lượt bị ngắt. Không tự chạy lại. Tiếp tục và kiểm lại, xin quyền mới nếu cần. Nếu file lệch dấu phiên bản đã lưu, giữ nguyên file, kiểm tra diff thủ công rồi hủy hoặc lập việc mới. Nếu có `state.json.lock` sót lại, dừng plugin, xác nhận không còn tiến trình ghi, sao lưu cả thư mục, kiểm tra trạng thái trước khi di chuyển khóa ra ngoài. Không khôi phục bằng cách sửa database Paseo.
- **Lưu trữ:** chỉ phiên con của mục tiêu đã đóng, không chạy và không có tin chờ. Kiểm tra thêm công việc nền trước khi bấm. Flow không xóa worktree. `workspace.archive.before` cảnh báo khi còn việc; không dùng force.
- **Thông tin vận hành:** `npm run flow -- status --home "$PASEO_HOME"` đọc tình trạng từ đĩa. Bảng và CLI ước tính số token vào + ra và USD từ chênh lệch số liệu tích lũy Pi theo phiên, kể cả lượt đóng Goal. Pi có thể công bố muộn. Thiếu dữ liệu, số liệu không tăng, lượt thiếu ID hoặc bị đảo thứ tự có thể cho `null`/`—`. Không dùng làm hóa đơn hay trần chi tiêu.

## 6. Cập nhật và quay lại

**Từ 0.2.0 sang 0.2.3:** kết thúc hoặc hủy an toàn các Goal mở, duyệt hết ảnh/thủ công đang chờ, kiểm tra agent và tiến trình, sao lưu trọn thư mục state, policy, ảnh và cấu hình. Thử trên daemon riêng trước. Không chạy hai plugin ghi chung state. Lần ghi đầu tiên sao lưu byte gốc vào `state.json.v1.bak` nếu chưa có, kiểm tra trùng khớp rồi ghi `state.json` phiên bản 2. Bản sao không khớp sẽ chặn ghi. Đọc `status` không di chuyển dữ liệu. Lịch sử v1 đã duyệt giữ nguyên; không suy `reported` là đồng ý và không cấp lại quyền v1. Việc v1 dang dở phải dừng/hủy và xác minh lại bằng Goal mới; bản v1 đã đóng nhưng chờ duyệt chỉ dùng tham khảo. Lịch sử mất checkout hoặc khác bản hiện tại có `state: historical`, `decisionState` là kết luận cũ.

Nếu cần quay lại 0.2.0, dừng Flow, giữ riêng toàn bộ dữ liệu v2, đối chiếu mọi file và hành động mới. Chỉ phục hồi **cả cặp** plugin v1 và thư mục sao lưu tương ứng khi đã đối chiếu xong; không chép đè state đang hoạt động. Backup state không hoàn tác code, ảnh chuẩn hay dịch vụ.

Dừng hoặc hoàn thành mục tiêu trước khi thay policy, thay plugin hay gỡ cài đặt. Sao lưu `$PASEO_HOME/paseo-flow/` riêng tư. Sau khi sửa `repos.json` dùng `paseo plugin reload paseo-flow --home "$PASEO_HOME"`. Không tiếp tục mục tiêu theo quyền cũ khi policy đã thay đổi.

Profile chỉ thêm mục còn thiếu bằng API cục bộ, không đăng ký provider. `profiles` và `unprofile` không ghi nếu thiếu `--write`. Không chỉnh Profiles đồng thời. Khi trùng tên, ID hoặc nội dung đã sửa, lệnh từ chối; xem lại trong cài đặt Paseo, không khôi phục đè toàn bộ danh sách. Bản sao chỉ gồm danh sách profile trước khi thay đổi, ở `paseo-flow/profiles-*.json.bak` trong thư mục daemon.

Để quay lại: dừng các phiên Flow trong Paseo, kiểm tra file chưa bàn giao, lưu trữ phiên an toàn rồi gỡ hai profile bằng `npm run flow -- unprofile --home "$PASEO_HOME" --write` trước khi dùng `paseo plugin remove paseo-flow --home "$PASEO_HOME"`. Không mở lại phiên Flow với plugin đã tắt vì lớp giới hạn lúc mở sẽ không còn. Lệnh gỡ không phải lệnh xóa thư mục trạng thái. Không thay thế toàn bộ `config.json`, tránh ghi đè cài đặt khác. SLP không phải phụ thuộc và không cần cài lại nếu chưa thay đổi nó.
