# 06 · Cấu hình và giới hạn kiểm thử

[Hướng dẫn cho người dùng](05-su-dung.md) · [Cài plugin](04-van-hanh.md)

## Thiết lập trên máy mới

Dùng Node 24, Chrome, pnpm, các phụ thuộc của repo và Flow. Chạy trong `paseo-flow` sau `init` của [04](04-van-hanh.md). Kiểm tra repo tin cậy và không có Goal đang mở; `--private` thêm runner dùng Docker Compose, không có nghĩa là toàn bộ máy được cách ly. Cần `jq`, `lsof`, `curl`, Git, Docker đang chạy và bộ dữ liệu mẫu đúng phiên bản. Central dùng Chromium của Playwright cho hành trình phân quyền; video dùng FFmpeg của Playwright. Xem phiên bản đã ghim trước khi cài trình duyệt.

```bash
export PASEO_HOME="$HOME/.paseo"
npm run quality -- --home "$PASEO_HOME" --private          # xem trước
npm run quality -- --home "$PASEO_HOME" --private --apply  # thêm cấu hình, sao lưu repos.json
npm run flow -- doctor --home "$PASEO_HOME"
paseo plugin reload paseo-flow --home "$PASEO_HOME"        # nếu đã cài
```

`quality` chỉ thêm mục còn thiếu cho `web`, `central`, `backend`, không ghi đè lệnh đã có. Không dùng `--private` nếu chưa sẵn sàng chạy tích hợp; bỏ cờ không tự gỡ các lệnh đã cài. Kiểm tra đường dẫn Node và thư mục Flow tuyệt đối sau khi đổi máy. Plugin cần thư mục Flow chứa `bin/` và `quality/` trên máy daemon, không chỉ thư mục `plugin/`.

## Chọn theo rủi ro, không chạy mọi thứ cho mỗi lần sửa

| Mục tiêu | Phép kiểm sẵn có | Điều thực sự được kiểm tra |
|---|---|---|
| Lỗi tĩnh | `typecheck`, `lint` trên từng repo nếu đã cấu hình | Không chứng minh hoạt động thực tế. |
| Logic, component | `web/founder-unit`, `central/login-unit`, `central/access-unit` | Vitest theo vùng. `web/unit`, `central/unit` rộng hơn, có thể chậm. |
| Giao diện Founder | `web/founder-bento`, `web/founder-band`, `web/founder-sidebar` | Dữ liệu 01, 390 và 1440 px. `web/founder-long` là **Bento** dữ liệu dài ở 360, 768, 1280. Preview Next.js cục bộ, không phải bản phát hành. |
| Central | `central/login`, `central/login-dark` | Trang lỗi `LOGIN_FAILED` với mã yêu cầu mẫu, bản build Vite sáng/tối, 390 và 1440. Bản tối có video và trace của trang mẫu. |
| Founder xuyên repo | `web/founder-journey` + scope `backend` | `e2e/journeys/t1i/founder-template.mjs`: chọn, xem trước, lưu, đọc lại, kiểm tra hiển thị cho thành viên và khách; lưu tối đa 12 ảnh. |
| API Founder | `backend/founder-api` | `scripts/verify-founder-profile.sh` trên dịch vụ và cơ sở dữ liệu riêng. Không phải toàn bộ kiểm thử Backend. |
| Quyền Central | `central/access-journey` + scope `backend` | `e2e/center-r7-access.mjs`: vai trò và phân quyền trên môi trường tạm. Tài khoản thử từ `infra/keycloak/realm.json` của bản Backend tạm, không lấy mật khẩu cá nhân. |

Agent chọn tiêu chí từ danh sách trên theo yêu cầu, không tự suy ra đủ mọi phụ thuộc. Chỉ chạy tích hợp khi được cấp trước hoặc đã duyệt, không chạy song song trên cùng Goal. Lỗi cũ cần ca tái hiện tương ứng. Với thay đổi xác thực, tiền, riêng tư, migration hoặc tính toàn vẹn dữ liệu, dùng `critical` và yêu cầu kiểm thử thất bại, quyền, đồng thời hoặc khôi phục khi liên quan. Không coi review độc lập thay thế bằng chứng nghiệp vụ. Chưa có bộ đo hiệu năng phát hành, benchmark model, tự chọn theo đồ thị phụ thuộc hay ma trận đa trình duyệt toàn dự án.

## Đọc Figma và ảnh thật

`flow_design` dùng Figma Console MCP bản đã ghim, chỉ gọi `figma_get_component_for_development` cho node đã duyệt, lấy ảnh và thông số từ cây node. Token đọc tại `~/.pi/agent/mcp.json` → `mcpServers.figma-console.env.FIGMA_ACCESS_TOKEN` trên tài khoản daemon. Không gửi token vào chat, không chạy lệnh cấu hình từ file MCP. Đây là truy cập mạng tới Figma. Kết quả đọc thành công được giữ cho Goal; nếu thiết kế đổi, mở Goal mới. Biến liên kết là tham chiếu của node, không phải toàn bộ thư viện biến hoặc ánh xạ component. Chỉ đưa thiết kế được phép chia sẻ với nhà cung cấp model: `flow_image` có thể gửi ảnh cho model. Không bật MCP toàn cục.

`flow_check` chạy phép kiểm cố định. Trình duyệt Chrome chờ nội dung, font, giải mã ảnh và hai ảnh liên tiếp giống nhau. Chụp toàn trang ở tỉ lệ 1, `vi-VN`, múi giờ Việt Nam, giảm chuyển động. Báo lỗi trang trống, HTTP tài nguyên đã quan sát, lỗi JavaScript, tràn ngang > 1 px, ảnh không ổn định hoặc vi phạm axe mức serious/critical. Tối đa năm bước Tab chỉ là thông tin chẩn đoán. Không chứng nhận WCAG, khả năng dùng bàn phím, tốc độ hay thẩm mỹ. Không dùng chế độ ghi video trên trang có thông tin cá nhân.

**Duyệt ảnh** đặt mốc hồi quy tại máy daemon. Khóa phân biệt repo, tên phép kiểm, đường dẫn, điều kiện chờ, chiều rộng, giao diện sáng/tối, Chrome, nền tảng và kiến trúc. Môi trường đổi có thể cần duyệt lại. Không so pixel giữa Figma và Chrome. Với hai ảnh Chrome cùng kích thước, pixelmatch dùng độ nhạy 0.1 và bỏ qua một số điểm khử răng cưa; còn bất kỳ điểm khác được phát hiện đều yêu cầu xem lại. Đổi kích thước cũng chờ duyệt. Thay đổi cố ý cần lý do; không có nút biến test lỗi thành đạt. Duyệt thủ công độ khớp thiết kế là bước riêng.

Bảng chỉ tải từng PNG khi mở. Xem mã bằng chứng trong bảng, sau đó mở `~/.paseo/paseo-flow/evidence/<mã>/` trên máy daemon. `report.json` là báo cáo, `audit-*.json` gồm số đo CSS, focus, lỗi HTTP quan sát được và axe; `context.json` thuộc lần đọc Figma. `preview-*.webm` và `trace-*.zip` nếu bật chỉ ghi phiên preview, **không phải** toàn bộ hành trình tích hợp. Dùng trình phát video cục bộ hoặc `./node_modules/.bin/playwright-core show-trace /path/to/trace-390.zip`. Không tải tệp lên dịch vụ ngoài. Không xóa thư mục bằng chứng đang được tham chiếu làm chuẩn. Chưa tự dọn lịch sử.

## Mở rộng sang màn hình khác

Người quản trị thêm phép kiểm một lần vào `repos.json`. Ví dụ sao chép cấu hình `web/founder-bento`, đổi `name` thành `founder-min` và đối số JSON cuối thành `{"path":"/preview/founder-template-bento-min","ready":"[data-template=BENTO]","widths":[390,1440]}` (một chuỗi JSON trong `argv`). Giữ `kind: check`, `report: visual`, `marker: FLOW:quality:OK`. Chọn trạng thái có dữ liệu mẫu ổn định, selector chỉ đúng trang. Có thể thêm `theme: dark`, `trace: true` hoặc `video: true`. `path` phải ở preview localhost; trang cần đăng nhập hoặc ghi dữ liệu phải dùng runner riêng. Kiểm tra `doctor` và reload khi đã đóng các Goal. Agent không tự thêm lệnh hay truy cập URL tùy ý.

Bản sao tạm gồm file Git và file mới không bị bỏ qua, trừ file đã xóa. Đầu vào không phù hợp như symlink hoặc `.env` thật bị từ chối. Commit phục vụ `git archive` chỉ tồn tại trong repo tạm, không ghi vào Git sản phẩm. Kiểm tra trước/sau không thay thế cách ly hệ điều hành: lệnh repo vẫn chạy dưới tài khoản daemon và có thể dùng mạng để cài phụ thuộc. Khi bị ngắt đột ngột hãy kiểm tra tiến trình con, thư mục `flow-qa-*` và dự án Docker riêng của lần chạy; không dọn toàn máy, không dùng `docker system prune`. Chỉ dùng checkout và dữ liệu thử tin cậy.

## Bằng chứng theo hành vi

`flow_status` trả tên phép kiểm, phụ thuộc, quyền từng lượt, `assertions` (các quan sát có thể chứng minh) và `missing` (điều kiện cục bộ còn thiếu). `needs` là các file/thư mục tuyệt đối hoặc tính từ repo. `doctor` không chạy script, không chứng nhận dịch vụ, Docker, trình duyệt hay quota. `quality` chỉ bổ sung cấu hình còn thiếu, không tự nâng cấp cấu hình cũ.

Một `check` không có báo cáo ảnh hay quan sát chỉ là kiểm bổ trợ, không thể tự đóng việc. Với yêu cầu thuần thao tác thủ công, thêm `manual` khi thích hợp. `journey` cũ dùng marker vẫn dựa vào nội dung runner do quản trị viên duyệt. Để ràng buộc hành vi cụ thể, khai báo **cả** danh mục và `rules` tại repo, không chỉ nhắc trong prompt. Ví dụ rút gọn cho một runner **đã được bổ sung đo lường**, không phải khai báo rằng dự án thật đã có đủ ca:

```json
{
  "name": "web",
  "path": "/absolute/path/to/web",
  "writable": ["src/profile"],
  "rules": [{
    "phrases": ["lưu mẫu", "giữ màu"],
    "paths": ["src/profile/save"],
    "critical": true,
    "assertions": ["preview.B", "reopen.B", "color.unchanged", "description.unchanged"]
  }],
  "checks": [{
    "name": "founder",
    "kind": "journey",
    "report": "journey",
    "argv": ["node", "/trusted/founder.mjs"],
    "needs": ["/trusted/founder.mjs"],
    "marker": "REPORT READY",
    "approval": true,
    "assertions": ["preview.B", "reopen.B", "color.unchanged", "description.unchanged"]
  }]
}
```

Quy tắc áp dụng khi một cụm từ xuất hiện trong tin nguồn, yêu cầu hoặc tiêu chí (không phân biệt hoa thường), **hoặc** lúc chuẩn bị ghi trong một đường dẫn đã nêu. Không có hai bộ lọc thì luôn áp dụng. Thiếu quan sát hoặc sai mức rủi ro sẽ bị từ chối, không tự nâng quyền. Đây không phải bộ hiểu mọi cách diễn đạt. Đặt quy tắc theo vùng ghi hoặc luôn áp dụng nếu không thể dựa vào từ ngữ. Các repo phụ thuộc vẫn cần `requires` và phép kiểm riêng khi critical.

Mỗi tiêu chí chọn `proof: "web/founder"` và mảng `assertions` tương ứng. Các tiêu chí cùng proof dùng chung một lần chạy của cùng người trên một bản. Runner phải ghi `report.json` trong `FLOW_OUTPUT`, ví dụ mã **sau khi đã đo** từng giá trị thực tế:

```js
writeFileSync(join(process.env.FLOW_OUTPUT, 'report.json'), JSON.stringify({
  runId: process.env.FLOW_RUN_ID,
  candidate: process.env.FLOW_CANDIDATE,
  summary: 'Founder: chọn, lưu và mở lại bằng phiên mới',
  pictures: [],
  observations: measuredResults // [{id: 'reopen.B', status: 'pass'}, ...]
}))
```

Với `bin/quality.ts`, script tích hợp bên trong có thể ghi `{runId,candidate,observations}` vào đường dẫn `FLOW_OBSERVATIONS` do Flow cấp; chỉ bật cùng danh mục đã cấu hình. Không tự suy kết quả từ số test PASS. Sai lượt, sai bản, ID trùng/ngoài danh mục, thiếu, `skipped` hoặc `unknown` không đủ nghiệm thu. `fail` là lỗi sản phẩm; thiếu môi trường (mã thoát 75) hoặc không xác định thì chưa xác minh. Vẫn cần mã thoát 0 và marker đúng. Không đưa bí mật vào yêu cầu hay báo cáo. Xem `tests/journey.ts` để chạy đủ bảy ca mẫu, không cần repo sản phẩm.
