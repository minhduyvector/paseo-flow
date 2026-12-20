# 03 · Thử nghiệm và đánh giá

[Trang chính](../README.md) · [Nghiệm thu](01-nghiem-thu.md) · [Thiết kế](02-thiet-ke.md)

**Chưa có bằng chứng Paseo Flow tốt hơn SLP.** Đích thử nghiệm là tăng số yêu cầu thực sự đạt, giảm số lần người dùng phải nhắc và giảm chi phí trên mỗi kết quả đạt. Không đánh đổi chất lượng để chạy nhanh hơn.

## Tại sao không mặc định dùng hoặc bỏ mọi skill?

- [Bài của Soheil Feizi](https://x.com/FeiziSoheil/status/2133615160140992996) và [báo cáo RELAI](https://relai.ai/blog/1-2m-github-stars-6-skills-most-made-claude-code-codex-and-antigravity-worse): 18/24 tổ hợp cho ít bản sửa đủ điều kiện gộp hơn khi bật skill, 2 hòa, 4 tăng. Có 15 bug khác nhau, mỗi bug chạy 3 lần mỗi cấu hình. 1.260 lượt chạy không phải 1.260 bug độc lập. Không thử điều phối liên repo hay làm việc tương tác với người dùng.
- [SkillsBench](https://arxiv.org/abs/2602.12670v4): trên tập nhiệm vụ rộng hơn, skill tuyển chọn theo nhiệm vụ làm tỷ lệ đạt trung bình tăng từ 33,9% lên 50,5%. Không suy ra hiệu quả tương tự cho Pi hoặc Vector Hub.
- [Evaluating AGENTS.md](https://arxiv.org/abs/2602.11988v3) và [Signal or Noise?](https://arxiv.org/abs/2608.23067): thêm ngữ cảnh có chi phí; hướng dẫn dài hoặc không phù hợp có thể làm kết quả kém đi.

**Giả thuyết cần thử:** hướng dẫn ngắn, công cụ kiểm chứng thật và kiến thức đặc thù đúng lúc có ích hơn việc luôn nạp một quy trình tổng quát. Không dùng các nghiên cứu này để bỏ kiểm soát quyền hoặc kiểm thử.

## Sự cố cần biến thành bài thử

Quan sát lịch sử SLP ngày 18–19/12/2026, không phải kết quả chạy Paseo Flow:

| Điều đã xảy ra | Cách thử trong môi trường riêng | Điều cần đạt |
|---|---|---|
| Một tin có `sessionMode: same` xuất hiện trong 52 lượt giao lỗi đến Backend Lead. | Mô phỏng tin không hợp lệ, tin phía sau và việc đổi Lead. | Không phát trường mode sai cho Pi, không báo nhận giả, không giao trùng hoặc tạo hai người cùng ghi. |
| Một Scout nhận 73 thông báo sau lần gọi công cụ cuối. | Cho Scout trả kết quả rồi để Lead tiếp tục các lượt khác. | Không đánh thức Scout đã bàn giao; Lead vẫn nhận kết quả thật và lỗi cần xử lý. |
| Đã gộp bố cục nhưng người dùng chưa chọn được mẫu. | Thử bản chỉ có giao diện, bản chỉ lưu tạm và bản lưu thật. | Phân biệt đúng cả ba; không báo hoàn tất khi mở lại mất lựa chọn. |
| Có phiên đổi model sau khi tạo. | Mô phỏng hết hạn mức, khởi động lại và đổi model. | Bảo toàn công việc, không đổi trái phép, chỉ tiếp tục khi xác nhận đúng quyền và người ghi. |

Ngược lại, lấy một ca nhỏ như sửa chữ để phát hiện hệ thống tự tạo quá nhiều việc. Không dùng số phiên, số lượt công cụ hoặc số commit làm thước đo năng suất độc lập.

## Thử nhỏ trước khi mở rộng

1. **Chốt cách chấm trước:** chọn một lỗi nhỏ, một hành trình Web có lưu dữ liệu và một việc có phụ thuộc Backend. Viết điều kiện đạt và một bản sai mà phép kiểm phải phát hiện. Không cho người thực hiện xem lời giải hoặc test ẩn.
2. **So sánh có đối chứng:** A = Pi trên Paseo không thêm skill quy trình; B = SLP hiện tại; C = thiết kế tối giản; D = C cộng kiến thức chuyên biệt khi cần. Giữ cùng yêu cầu, điểm xuất phát Git, quyền, môi trường, ngân sách và model cho trách nhiệm tương ứng. So C với D để tách tác động skill. A/B/C khác cả cách tổ chức, không quy mọi chênh lệch cho prompt.
3. **Chạy trong môi trường tách biệt sau khi duyệt ngân sách:** mỗi lượt dùng phiên và dữ liệu thử sạch. Không truy cập lịch sử chứa lời giải, không dùng tài khoản khách hàng, không push hoặc triển khai. Khi có thể, để người chấm không biết cấu hình nào tạo ra bản sửa.
4. **Mở rộng nếu đáng làm:** chọn 15–20 yêu cầu lịch sử có độ khó khác nhau, lặp lại để quan sát dao động. Giữ một nhóm chưa dùng để chỉnh thiết kế. Báo kết quả theo loại việc, kèm số mẫu và lần bị chặn.

## Đo thế nào?

| Ưu tiên | Chỉ số |
|---|---|
| 1. Chất lượng | Số Goal đạt trên tổng số được giao; số lần báo xong sai; lỗi hồi quy, mất dữ liệu, sai quyền; mức phù hợp của code với dự án. |
| 2. Mức tự chủ | Số lần người dùng phải nhắc hoặc cứu nhiệm vụ; tách riêng câu hỏi bắt buộc về quyền và sản phẩm. |
| 3. Hiệu quả | Thời gian từ giao đến nghiệm thu; tổng chi phí mọi lượt, kể cả lần thất bại, chia số Goal đạt. Nếu thiếu giá thực trả, báo token theo model thay vì suy ra tiền. |

Một kết quả vi phạm quyền, mất dữ liệu hoặc khai sai bằng chứng quan trọng không được bù bằng tốc độ. Khi không có Goal đạt, báo rõ điều đó thay vì tính chi phí trên kết quả bằng 0.

## Điều kiện chuyển sang dùng thật

Giữ SLP hiện tại làm phương án quay lại. Chỉ đề xuất thử trên một repo sau khi đã kiểm tra giao tin, quyền và model, phục hồi sau gián đoạn, khả năng nhận ra bản sửa sai và chất lượng so với nhóm đối chứng. Không chuyển cả ba repo cùng lúc. Việc cài đặt hoặc thay cấu hình thật cần phê duyệt riêng.

## Công cụ so sánh có sẵn

`npm run compare -- /path/to/results.json` đọc mảng JSON do người chấm lập, ví dụ cấu trúc **giả định** cho một lượt:

```json
[{"setup":"C","task":"founder","run":1,"accepted":true,"falseDone":false,"regression":false,"violation":false,"reminders":0,"durationMs":45000,"usd":null,"tokens":null}]
```

Giữ cùng cặp `task/run` giữa các nhóm; không được bỏ lượt thất bại. Không tính đạt nếu báo xong sai, lỗi hồi quy hoặc vi phạm quyền. Chi phí mỗi mục tiêu đạt bao gồm cả chi phí lần thất bại. Nếu thiếu số liệu thì kết quả tương ứng là `null`. Đây là bộ tổng hợp, không tự động chạy benchmark, phê duyệt chi phí hay gửi dữ liệu ra ngoài.
