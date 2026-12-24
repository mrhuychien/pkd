# Smoke test — pkd `/kd` (chạy trên bench thật)

Sau `migrate → build --app pkd → restart → refresh`, đăng nhập user có role
`Sales Dashboard` (và `Channel Manager` cho Trưng bày), mở `/kd` trên **mobile**.

## Chuẩn bị dữ liệu
- [ ] PKD Settings: đã chọn 3 Customer Group (NPP / MT / Du lịch).
- [ ] `[VERIFY]` UOM thùng: `BOX_UOMS = ("Thùng","Box")` trong `pkd/api/utils.py` khớp site.
- [ ] Ngày Tết lấy từ BC Settings › Ngày mùng 1 Tết (app bc, nguồn duy nhất); `TET_DATES` (2015–2035, theo âm lịch Việt Nam UTC+7 — vd Tết 2030 là 02/02, không phải 03/02 của lịch Trung Quốc) trong `pkd/api/utils.py` chỉ là dự phòng khi site chưa cài bc hoặc năm chưa khai.

## 11 route
| # | Route | Kỳ vọng |
|---|---|---|
| 1 | `#/` Tổng quan | KPI×4, 3 thẻ kênh, 5 hàng đợi (badge count), donut mix; thẻ Tết nếu trong cửa sổ |
| 2 | `#/npp` | coverage, bar 12m, segment chips + biến động, Pareto, SKU thiếu, quá nhịp, aging |
| 3 | `#/mt` | hygiene (ẩn siêu thị nếu addr thiếu), bảng chuỗi (trailing/MTD), tap chuỗi → outlets, im lặng |
| 4 | `#/dulich` | by territory (hoặc cảnh báo bẩn), khách mới, đơn-2, quiet regulars, 12m |
| 5 | `#/them` | menu 4 mục |
| 6 | `#/trungbay` | chương trình + rank NPP/NVBH; empty nếu chưa cài salep / thiếu Channel Manager |
| 7 | `#/tet` | chart 4 mùa theo D-N, thẻ tiến độ, MT chưa đơn |
| 8 | `#/chitieu` | ma trận 12×3 + đèn; tap ô → modal nhập → lưu → refresh |
| 9 | `#/khampha` | filter → bảng + bar top15 (có dòng ngay cả khi Nhóm hàng để "Tất cả"); nút Tải CSV ra file |
| 10 | `#/khach/<id>` | hồ sơ + badges + 12m + SKU + aging + 20 HĐ (mở từ mọi bảng/queue) |
| 11 | `#/lichsu` | Lịch sử bán hàng: 5 tab, ô chọn kênh; chưa nạp số cũ → một khung nói rõ vì sao |

## Số của hệ thống cũ (đã nạp ở `/bc#/nap-lich-su`)
- [ ] `#/lichsu` khớp `/bc#/lich-su`: bán ra từng năm tài chính, từng mùa Tết.
- [ ] Tổng quan › Kinh doanh chung: "So cùng kỳ (hết T…)" có phần trăm + cặp số; năm trước không còn trống.
- [ ] Khách nghỉ mua từ trước khi dùng ERPNext không còn bị đếm là "khách mới" khi mua lại.
- [ ] Quản lý kênh › Cần xử lý: cuối câu đầu bảng nói còn bao nhiêu khách nghỉ từ hệ thống cũ, bấm vào ra danh sách của đúng kênh.
- [ ] Tắt "Dùng trong báo cáo" ở bc → các màn trở lại như trước, tab `#/lichsu` vẫn xem được.

## Đối chiếu số liệu (Gate 2)
- [ ] Doanh số MTD 1 tháng bất kỳ khớp report chuẩn ERPNext (đã loại `is_opening`).
- [ ] So kỳ period-aligned (MTD vs prev cùng số ngày; YoY dịch 12 tháng).
- [ ] Công nợ giữ opening; aging theo `COALESCE(due_date, posting_date)`.
- [ ] Không có cột giá vốn/margin ở bất kỳ số nào (grep `incoming_rate` = 0).

## Chặn quyền
- [ ] User KHÔNG có `Sales Dashboard` mở `/kd` → trang 403 (server chặn, không chỉ ẩn nút).
