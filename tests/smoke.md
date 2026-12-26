# Smoke test — pkd `/kd` (chạy trên bench thật)

Sau `migrate → build --app pkd → restart → refresh`, đăng nhập user có role
`Sales Dashboard` (và `Channel Manager` cho Trưng bày), mở `/kd` trên **mobile**.

## Chuẩn bị dữ liệu
- [ ] PKD Settings: đã chọn 3 Customer Group (NPP / MT / Du lịch).
- [ ] `[VERIFY]` UOM thùng: `BOX_UOMS = ("Thùng","Box")` trong `pkd/api/utils.py` khớp site.
- [ ] Ngày Tết lấy từ BC Settings › Ngày mùng 1 Tết (app bc, nguồn duy nhất); `TET_DATES` (2015–2035, theo âm lịch Việt Nam UTC+7 — vd Tết 2030 là 02/02, không phải 03/02 của lịch Trung Quốc) trong `pkd/api/utils.py` chỉ là dự phòng khi site chưa cài bc hoặc năm chưa khai.

## 13 route
| # | Route | Kỳ vọng |
|---|---|---|
| 1 | `#/` Tổng quan | KPI×4, 3 thẻ kênh, 5 hàng đợi (badge count), donut mix; thẻ Tết nếu trong cửa sổ |
| 2 | `#/npp` | NPP còn mua hàng, mua đủ nhóm hàng, cột 12 tháng, nhóm khách + biến động, Pareto, NPP mua chưa đủ 3 nhóm, quá nhịp, công nợ theo tuổi nợ |
| 3 | `#/mt` | bảng chuỗi (3 tháng gần nhất / tháng này), bấm chuỗi → từng siêu thị (ẩn nếu hoá đơn thiếu địa chỉ giao), im lặng |
| 4 | `#/dulich` | theo khu vực (hoặc cảnh báo khách chưa ghi khu vực), khách mới, đơn thứ hai, khách quen im lặng, 12 tháng |
| 5 | `#/them` | menu 7 mục, Administrator thêm mục Quản trị người dùng |
| 6 | `#/trungbay` | chương trình + rank NPP/NVBH; empty nếu chưa cài salep / thiếu Channel Manager |
| 7 | `#/tet` | biểu đồ 4 mùa theo D-N, thẻ tiến độ, MT chưa đơn; tháng 5–10 chưa bán hàng Tết: câu nói rõ + nút xem mùa trước |
| 8 | `#/chitieu` | ma trận 12×3 + đèn; bấm ô → hộp nhập → lưu → bảng cập nhật; tháng chưa tới ghi "chưa tới", không chấm phần trăm |
| 9 | `#/khampha` | filter → bảng + bar top15 (có dòng ngay cả khi Nhóm hàng để "Tất cả"); nút Tải CSV ra file |
| 10 | `#/khach/<id>` | hồ sơ + nhãn + 12 tháng + mã hàng + tuổi nợ + 20 HĐ (mở từ mọi bảng/hàng đợi, kể cả khách có dấu "/" trong mã) |
| 11 | `#/lichsu` | Lịch sử bán hàng: 5 tab, ô chọn kênh; chưa nạp số cũ → một khung nói rõ vì sao |
| 12 | `#/congno` | Công nợ: 4 số tổng, mỗi kênh một bảng khách, nợ nhiều đứng trước; chọn kênh, lọc Quá hạn / Trả trước, tìm không dấu |
| 13 | `#/congno/<mã>` | công nợ, tuổi nợ, hoá đơn còn nợ, sổ chi tiết 90 ngày (đổi được kỳ); mở bằng cách bấm một khách ở `#/congno` |

## Số của hệ thống cũ (đã nạp ở `/bc#/nap-lich-su`)
- [ ] `#/lichsu` khớp `/bc#/lich-su`: bán ra từng năm tài chính, từng mùa Tết.
- [ ] Tổng quan › Kinh doanh chung: "So cùng kỳ (hết T…)" có phần trăm + cặp số; năm trước không còn trống.
- [ ] Khách nghỉ mua từ trước khi dùng ERPNext không còn bị đếm là "khách mới" khi mua lại.
- [ ] Quản lý kênh › Cần xử lý: cuối câu đầu bảng nói còn bao nhiêu khách nghỉ từ hệ thống cũ, bấm vào ra danh sách của đúng kênh.
- [ ] Tắt "Dùng trong báo cáo" ở bc → các màn trở lại như trước, tab `#/lichsu` vẫn xem được.

## Đối chiếu số liệu (Gate 2)
- [ ] Doanh số MTD 1 tháng bất kỳ khớp report chuẩn ERPNext (đã loại `is_opening`).
- [ ] So kỳ cùng số ngày (MTD với tháng trước tới cùng ngày; YoY dịch 12 tháng).
- [ ] Công nợ lấy từ sổ cái: khớp Accounts Receivable của ERPNext, gồm số dư đầu kỳ, bút toán, tiền trả chưa gắn vào hoá đơn. Tuổi nợ tính từ ngày đến hạn.
- [ ] Cùng một khách: công nợ ở `#/khach/<id>`, `#/congno/<mã>`, Quản lý kênh › Chi tiết KH và Công nợ như nhau; tổng nợ kênh ở `#/npp`, `#/congno?kenh=npp`, Tổng quan kênh, Giám sát như nhau.
- [ ] `#/congno/<mã>`: các hoá đơn còn nợ (và dòng "không ứng với hoá đơn nào", nếu có) cộng lại bằng công nợ của khách. Sổ chi tiết chọn "Tất cả": "Còn nợ" cũng ra số đó.
- [ ] Sổ chi tiết của một khách trong một tháng khớp General Ledger của ERPNext (Party là khách đó, cùng khoảng ngày; nhiều công ty thì cộng lại): dư đầu kỳ, dư cuối kỳ. Tăng, Giảm có thể nhỏ hơn: bút toán ghi cả hai bên chỉ lấy phần chênh.
- [ ] Trên điện thoại: thanh dưới bảy mục đọc được chữ. Ở `#/congno` chọn một kênh, cuộn xuống giữa bảng, mở một khách rồi bấm "Tất cả khách" hoặc nút lùi của máy → về đúng kênh, đúng chỗ đang xem.
- [ ] DSO của một kênh như nhau ở `#/npp`, Tổng quan kênh (mọi kỳ đang chọn) và Giám sát.
- [ ] Khách đã ngừng dùng mà còn nợ: có ở Công nợ, Cần xử lý với nhãn "đã ngừng"; bấm vào mở được chi tiết, đổi kỳ vẫn giữ khách đó.
- [ ] Khám phá theo khách: dòng "Tổng" trên bảng khớp doanh số kỳ; bảng quá dài thì tiêu đề ghi "500 dòng đầu trong …", file CSV đủ mọi dòng.
- [ ] Quản lý kênh › Mục tiêu: dán `150.000.000` hoặc gõ `150 tr` → lưu đúng 150 triệu đồng; dán dòng có hai cột số → nêu lý do, không điền.
- [ ] Chỉ tiêu: hai người mở cùng một ô, người lưu sau được báo "vừa được người khác sửa", số của người trước còn nguyên.
- [ ] Không có cột giá vốn/margin ở bất kỳ số nào (grep `incoming_rate` = 0).

## Chặn quyền
- [ ] User KHÔNG có `Sales Dashboard` mở `/kd` → trang 403 (server chặn, không chỉ ẩn nút).
- [ ] Cấp Quản lý kênh: xem được Mục tiêu, Chỉ tiêu nhưng không lưu được.
- [ ] Mở `/kd` trước, mở `/bc` (hoặc Desk) ở thẻ khác, quay lại thẻ `/kd` bấm sang màn khác: vẫn có số, không báo "Tải lại trang".
- [ ] Tài khoản tạo từ `/kd` › Quản trị người dùng mở được Chỉ tiêu, Khám phá, Tết (danh sách nhóm hàng không báo lỗi quyền).
