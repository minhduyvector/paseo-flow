# 01 · Từ yêu cầu đến nghiệm thu

[Trang chính](../README.md) · [Thiết kế](02-thiet-ke.md) · [Đánh giá](03-danh-gia.md)

**Một nhóm có thể hoàn thành tất cả việc đã giao mà vẫn bỏ sót điều người dùng cần.** Vì vậy, phải giữ lại yêu cầu ban đầu để đối chiếu với kết quả, thay vì suy ra kết quả từ danh sách việc.

## Bài học từ hồ sơ Founder

Ngày 19/12/2026, Web PR #31 (`8e025ab5`) gộp phần bố cục mẫu lúc 15:08. Lúc 17:14, Supervisor báo các thay đổi đã lên `develop`. Đến 17:51, khi người dùng hỏi chọn mẫu ở đâu, phần tích hợp vẫn chưa xong. PR #41 (`474ae9d7`) gộp phần tích hợp lúc 19:15, giờ Việt Nam.

Hai commit xác nhận hai mốc kỹ thuật. Chúng **không tự chứng minh** rằng người dùng đã chọn, lưu và mở lại được mẫu trên một môi trường cụ thể. Đó là khoảng trống cần sửa.

## Bốn câu hỏi khác nhau

| Câu hỏi | Thứ cần giữ | Nếu bỏ qua |
|---|---|---|
| Người dùng muốn làm được gì? | **Goal:** lời yêu cầu gốc và điều kiện quan sát được để biết đã đạt. | Nhóm có thể làm đúng danh sách việc nhưng giải nhầm bài toán. |
| Ai đang làm gì, còn vướng ở đâu? | **Task:** phần việc có người chịu trách nhiệm, phạm vi và phụ thuộc khi cần. | Web và Backend có thể cùng cho rằng bên kia phụ trách lưu dữ liệu. |
| Dựa vào đâu để tin kết quả? | **Evidence:** điều đã kiểm tra, trên bản nào, kết quả thực tế và giới hạn. | “Đã chạy test” không cho biết test có kiểm tra đúng yêu cầu hay không. |
| Ghép các phần lại thì người dùng có làm được không? | **Nghiệm thu:** so bằng chứng với từng điều kiện của Goal trên đúng bản cần giao. | Bộ chọn, API và trang hồ sơ có thể đều qua test riêng nhưng không hoạt động cùng nhau. |

Một Goal có thể chỉ có một Task. Một lần kiểm tra có thể chứng minh nhiều điều kiện. Không cần tạo thêm tệp hoặc gọi thêm agent cho từng dòng.

## Ví dụ: một phép thử có thể phát hiện bản sửa sai

> Yêu cầu: “Cho tôi chọn mẫu hồ sơ Founder. Đóng lại mở ra vẫn phải đúng mẫu.”

**Điều kiện đạt:** đổi được sang mẫu khác và lựa chọn đó tồn tại sau khi mở lại. Không tự thêm xuất PDF, thay đổi trang công khai hay triển khai production nếu chưa được yêu cầu.

**Phần việc dự kiến:** Web kiểm tra đường lưu hiện có rồi nối bộ chọn vào hồ sơ. Chỉ giao Backend nếu giao diện lập trình (API) chưa nhận hoặc chưa trả lựa chọn. Một người chịu trách nhiệm kiểm tra cả luồng sau khi ghép.

**Phép thử đề xuất** — ví dụ minh họa, chưa chạy:

1. Trên bản tích hợp đã xác định, dùng hồ sơ thử đang ở mẫu A trong môi trường được phép.
2. Chọn B, lưu và kiểm tra giao diện báo thành công.
3. Mở lại cùng hồ sơ trong phiên mới, không dùng lại trạng thái tạm của trang cũ.
4. Đối chiếu bộ chọn và bố cục hiển thị đều là B. Nếu giao diện vẫn là A, yêu cầu chưa đạt dù API từng trả thành công.

Tại sao chọn B? Nếu chỉ thử với A, một bản lỗi luôn trả về mẫu mặc định vẫn có thể vượt qua bài kiểm tra. Tại sao mở phiên mới? Vì một bản lỗi chỉ đổi giao diện tạm thời cũng có thể trông đúng ngay sau khi bấm lưu.

| Bằng chứng đang có | Có thể kết luận | Chưa thể kết luận |
|---|---|---|
| Ảnh ba bố cục | Giao diện đã được dựng. | Chọn và lưu được mẫu. |
| Kiểm thử API đọc lại B | Đường lưu phía máy chủ hoạt động trong ca thử. | Web gọi đúng API và hiển thị đúng mẫu. |
| Video chọn B rồi mở lại thấy A | Luồng chưa đạt; có thể tái hiện. | Nguyên nhân nằm ở Web hay Backend. |
| Phiên mới hiển thị B trên đúng bản tích hợp | Đạt yêu cầu này trong môi trường vừa kiểm tra. | Đã triển khai lên môi trường khác. |

## Cách quyết định và báo lại

- **Đạt:** đủ bằng chứng phù hợp cho mọi điều kiện bắt buộc. Nêu nơi đã kiểm và cách mở thử.
- **Chưa đạt:** đã kiểm và thấy sai. Nêu bước hỏng, điều mong đợi và điều thực tế.
- **Chưa xác minh:** thiếu môi trường, quyền, dữ liệu thử hoặc chưa biết phiên bản đang chạy. Nêu chính xác phần còn thiếu. Không coi là kết quả đạt hoặc lỗi sản phẩm.

Nếu bản sửa thay đổi sau kiểm tra, chỉ chạy lại các phép kiểm có thể bị ảnh hưởng. Nếu phát hiện còn thiếu một phần việc, bổ sung Task chứ không hạ điều kiện của Goal để khớp kết quả.

**Ví dụ trả lời khi chưa xong:** “Đã có ba bố cục. Chọn B thì giao diện đổi, nhưng mở lại vẫn về A. Web đang kiểm tra bước lưu. Chưa cần bạn quyết định.”

**Ví dụ trả lời nếu đã kiểm thành công:** “Đã chọn và lưu được mẫu trên bản thử. Mình đổi A → B, mở lại bằng phiên mới và vẫn thấy B. Chưa triển khai production.”

## Khi nào không cần kiểm tra cả hành trình?

| Yêu cầu | Bằng chứng vừa đủ |
|---|---|
| Phân tích nguyên nhân, không sửa | Vị trí code, dữ liệu quan sát và giả thuyết nào còn chưa loại trừ. |
| Sửa lỗi chính tả trên một nút | Kiểm tra đúng chữ ở đúng màn hình; không cần mở thêm nhóm agent. |
| Sửa lỗi tính toán của một hàm | Ca kiểm thử cho thấy đầu vào từng sai nay cho kết quả đúng và không phá ca biên liên quan. |
| Đổi phân quyền quản trị | Kiểm tra cả tài khoản được phép và bị từ chối tại máy chủ trên môi trường thử, kèm phản biện độc lập. Ẩn nút trên giao diện là chưa đủ. |

Mức kiểm chứng phụ thuộc vào điều đã hứa và hậu quả nếu sai, không phụ thuộc số dòng code hay số agent tham gia.
