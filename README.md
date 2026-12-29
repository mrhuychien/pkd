# pkd — Dashboard Điều hành Phòng Kinh doanh RVHG

Custom app Frappe/ERPNext v16: dashboard **thông tin + điều hành** cho Phòng Kinh
doanh (nhịp NGÀY, dữ liệu sống từ Sales Invoice). Khác BOD Dashboard (nhịp tháng,
KPI đóng băng). Mỗi con số trả lời **"hôm nay làm gì"** → hàng đợi hành động là
trung tâm.

- www route: **`/kd`**
- CSS prefix: **`kd-`** · context global: **`PKD_CONTEXT`**
- Margin/COGS: **CẤM tuyệt đối** — không method nào query `incoming_rate`/giá vốn.

## Cài đặt

```bash
cd ~/frappe-bench
bench get-app pkd git@github.com:mrhuychien/pkd.git
bench --site <site-name> install-app pkd
bench --site <site-name> migrate
bench build --app pkd
bench restart
```

## Truy cập

```
https://<your-site>/kd
```

## Phân quyền — setup thủ công sau install

App gate bằng **1 lớp duy nhất**: role **`Sales Dashboard`**. Gán cho 3 user Phòng KD:

```bash
bench --site <site> add-user-role <user1@rvhg> "Sales Dashboard"
bench --site <site> add-user-role <user2@rvhg> "Sales Dashboard"
bench --site <site> add-user-role <user3@rvhg> "Sales Dashboard"
```

Để view **Trưng bày** (P2) đọc được API của app `salep`, gán thêm role
**`Channel Manager`** (role này do `salep` tạo qua patch — pkd **không** tạo lại):

```bash
bench --site <site> add-user-role <user1@rvhg> "Channel Manager"
```

Cấu hình 3 kênh (Customer Group) trong **PKD Settings** (Desk › PKD Settings)
trước khi dùng: Nhóm KH kênh NPP · MT · Du lịch.

## Lịch sử bán hàng (số của hệ thống cũ)

Doanh số trước khi dùng ERPNext (theo tháng × khách × mã hàng) nạp **một lần ở app `bc`** (`/bc#/nap-lich-su`, chỉ quản trị). `pkd` không giữ bản sao:
đọc qua cổng `bc.api._ls_app` nên `/bc` và `/kd` luôn ra cùng con số. Đổi tháng mốc, nối tên khách, bật / tắt đều làm ở `bc`, có hiệu lực ngay ở `/kd`.

- **Tab Lịch sử bán hàng** (`#/lichsu`, `pkd.api.history`): các năm tài chính, mùa Tết, khách, sản phẩm, tỉnh; lọc theo kênh. Xem được cả khi quản trị
  tắt "Dùng trong báo cáo".
- **Các báo cáo đang có**: năm trước, cùng kỳ và lịch sử của khách lấy thêm số hệ thống cũ. Tháng ≤ mốc = số cũ + hoá đơn ERPNext của tháng đó, tháng sau
  mốc = chỉ hoá đơn.
- **Ai xem được**: mọi người có vai `Sales Dashboard` (như các số khác của `/kd`). Ẩn mảng trong BC Settings chỉ áp cho cổng `/bc`.

Luật hiển thị (server quyết, giao diện chỉ vẽ):

1. Số cũ chỉ có theo tháng. Phần trăm chỉ tính giữa các tháng đã trọn, luôn ghi kèm nhãn ("hết T11") và cặp số đem so.
2. Số chia theo ngày của một tháng cũ là số ước: ghi "≈", không phần trăm.
3. Tháng không hệ thống nào đủ số (`gap`) → "—" kèm lý do, không phải 0%.
4. Số hoá đơn và số khách theo mã không có trong số cũ; "thùng" của hai hệ thống đếm khác nhau nên chỉ so tiền. Chỗ nào chỉ tính hoá đơn trên ERPNext
   (thùng, siêu thị, Khám phá…) thì màn đó ghi rõ.
5. Khách cũ chưa nối với khách trên ERPNext mang nhãn "hệ thống cũ", không có link, chỉ có phần trăm khi cả hai kỳ còn trong hệ thống cũ (sang ERPNext
   họ có thể mua dưới tên khác; số 0 từ đó là chưa biết, ghi "—"). Khoá `ls:…` của họ đổi sau mỗi lần nạp: không lưu, không đưa vào URL.
6. Hàng Tết của số cũ: mã đã nối theo đúng quy ước của `/kd` (mọi nhóm hàng có chữ "Tết" và nhóm con của nó), không theo một nhóm ghi trong BC
   Settings; mã chưa nối theo loại hàng đã chọn cho nhóm hàng cũ của nó ở trang nạp của `bc`.
7. Lần mua đầu / cuối của khách tính cả hệ thống cũ. "Mua lại" = nghỉ quá ngưỡng "Mất" rồi có hoá đơn BÁN trên ERPNext; trả hàng cũ và hoá đơn đầu kỳ
   không tính. 180 ngày gần nhất còn chạm tháng của số cũ thì chưa xếp khách vào "Tăng trưởng" / "Suy giảm".

Phía code: mọi hàm báo cáo nhận `hist` (giao diện gửi `hist=1`) và chạy trong `with_history()` của `pkd/api/_history.py`, nơi duy nhất nói chuyện với `bc`. Site
chưa cài `bc`, `bc` bản cũ, chưa nạp, đang tắt, hay đọc số cũ bị lỗi (ghi Error Log, không kèm tên khách) → báo cáo chạy như chưa từng có số cũ.

**Cập nhật**: `bc` trước (từ bản `bc-p12-r4`: mở `/bc`, gõ `BC.build` trong Console), `pkd` sau, rồi `bench migrate` + `bench restart`. `bc` còn bản cũ hơn thì
phần số cũ tự tắt và tab báo cần cập nhật.

## Công nợ từng khách

- **Tab Công nợ** (`#/congno`, `pkd.api.congno.get_debt_list`): mọi khách còn số dư, mỗi kênh một bảng, nợ nhiều đứng trước. Mỗi khách một dòng: công nợ, quá hạn, trễ lâu
  nhất mấy ngày, năm ô tuổi nợ, hạn mức đã dùng bao nhiêu phần trăm. Khách chỉ lệch dưới 1.000đ không liệt kê, dưới bảng ghi có mấy khách như vậy. Lọc khách quá hạn, trả
  trước, vượt hạn mức; tìm không dấu theo tên, mã, tỉnh (TP HCM gõ kiểu nào cũng ra). `#/congno?kenh=npp` mở sẵn một kênh. Mở một khách rồi quay lại, hay bấm Làm mới, thì vẫn
  đúng chỗ đang xem.
- **Trang của một khách** (`#/congno/<mã khách>`): nợ gồm những hoá đơn nào, tờ nào quá hạn bao lâu (`get_customer_debt`); sổ chi tiết của kỳ đang chọn, mở ra là 90 ngày: dư
  đầu kỳ, từng chứng từ, còn nợ sau chứng từ đó (`get_ledger`). Kỳ có quá 1.000 chứng từ thì chỉ liệt kê 1.000 tờ mới nhất, các số cộng vẫn đủ cả kỳ.
- **Đường vào**: "Xem từng khách" ở Tổng quan, Kênh NPP, Quản lý kênh › Công nợ; "Chi tiết công nợ" ở hồ sơ khách và Quản lý kênh › Chi tiết KH.
- **Ai xem được**: mọi người có vai `Sales Dashboard`. Chỉ đọc, không ghi gì vào ERPNext.

## Cách tính, một luật cho mọi màn

- **Công nợ**: số dư Phải thu trên sổ cái (`_debt_gl.py`), khớp báo cáo Accounts Receivable của ERPNext: gồm số dư đầu kỳ, bút toán, tiền trả chưa gắn vào hoá đơn.
  Tính theo kênh hiện tại của khách; tổng của kênh đã trừ khách trả trước. Khách đã ngừng dùng (disabled) mà còn nợ vẫn có mặt, kèm nhãn "đã ngừng". Khoản lẻ dưới
  1.000đ không đếm là khách nợ, không nhắc đòi, nhưng vẫn cộng vào tổng. Riêng Thanh toán NPP (`npp_payment.py`) xét từng hoá đơn đến hạn nên lấy phần còn nợ ghi trên
  hoá đơn, cũng gồm NPP đã ngừng.
- **Quá hạn, tuổi nợ** (`_debt_gl.allocate`): tiền khách trả chưa gắn vào hoá đơn thì trừ vào tờ cũ nhất trước, nên số dư nằm ở các hoá đơn mới nhất. Hạn trả lấy trên hoá
  đơn, không ghi thì 30 ngày từ ngày hoá đơn. Quá hạn = số dư trừ phần còn trong hạn: nợ không ứng với hoá đơn nào (ghi bằng bút toán) cũng là quá hạn, ghi "không rõ tuổi".
  Hoá đơn ngoại tệ đổi ra đồng theo tỷ giá ghi trên hoá đơn.
- **DSO** (số ngày thu nợ, `debt.dso`): nợ ÷ doanh số bình quân một ngày trong 12 tháng gần nhất của chính những khách đó, không đổi theo kỳ đang chọn. Khách trả
  trước nhiều hơn nợ, chưa có doanh số, hay 12 tháng thiếu số → "—".
- **Một lần mua** = một ngày có hoá đơn bán (`_metrics.order_stats`). Tách mấy hoá đơn trong ngày vẫn là một lần; trả hàng và hoá đơn đầu kỳ không phải lần mua. Chu kỳ,
  quá nhịp, khách mới, khách quen im ắng, còn mua hàng đều theo luật này.
- **Phân khúc** (`_metrics.life_segment`), xét theo thứ tự: Chưa mua · Mất (nghỉ quá 90 ngày) · Ngủ đông (quá 30 ngày) · Mới (lần đầu trong 90 ngày qua) · Tăng trưởng (doanh số
  90 ngày này hơn 1,2 lần 90 ngày trước, hoặc 90 ngày trước không mua) · Suy giảm (dưới 0,8 lần) · Ổn định. Ngưỡng ngày, ngưỡng tăng giảm đặt ở PKD Settings.
- **Kênh nào**: tiền bán của kênh theo nhóm khách ghi trên hoá đơn (kênh lúc bán). Số về từng khách (phân khúc, chu kỳ, đủ nhóm hàng, im ắng) theo kênh hiện tại và tính mọi
  hoá đơn của khách.
- **Bán ra, thực bán**: bán ra = hoá đơn bán; thực bán = bán ra trừ trả về. Doanh số và "đã mua" tính hàng bán theo mọi đơn vị; số thùng chỉ cộng dòng ghi theo Thùng, mặt
  hàng chỉ bán theo hộp thì số thùng là "—". Số đơn, số hoá đơn, số khách mua không đếm hoá đơn trả; chỉ có hàng trả thì không phải đã mua.
- **% đạt chỉ tiêu** = thực bán ÷ chỉ tiêu, chỉ của các kênh có chỉ tiêu tháng đó. Kênh có hàng bán mà chưa giao chỉ tiêu thì không cộng vào.
  Màn Mục tiêu cũng vậy: % hoàn thành của kênh chỉ lấy doanh số của khách đã đặt mục tiêu.
- **TB tháng, hạng A / B / C** (`_metrics.monthly_average`): thực bán 12 tháng gần nhất chia số ngày đã qua, không đổi theo kỳ đang chọn. Ngưỡng hạng ở PKD Settings.
  *Giá trị rủi ro* = nợ quá hạn, cộng một tháng đó của khách Suy giảm, Ngủ đông, Mất. *Mục tiêu gợi ý* = bình quân 3 tháng đã hết gần nhất (khách mới thì từ tháng mua
  đầu tiên) cộng 10%; chưa qua trọn tháng nào thì không gợi ý.
- **Kỳ so sánh**: cùng số ngày. Kỳ bắt đầu từ ngày 1 lùi đủ số tháng (01–24/12 so với 01–24/11), kỳ khác so với đúng ngần ấy ngày liền trước. Năm tài chính đang chạy so với
  năm trước tới cùng ngày.
- **Hoá đơn ghi ngày sau hôm nay** chưa vào doanh số ở màn nào; Khám phá thì theo đúng khoảng ngày người xem chọn. Công nợ theo sổ cái nên đã có.

## Tech stack

- Backend: Python whitelisted method (`pkd/api/*.py`), guard quyền dòng đầu, SQL
  tham số hoá. Không rải Server/Client Script.
- Data model: 3 DocType mới (`PKD Settings`, `Channel Sales Target` +
  `Channel Sales Target Item`); zero Custom Field trên DocType chuẩn.
- Frontend: SPA no-build (vanilla ES module, hash router, Chart.js lazy) tại www page `/kd`;
  tệp phục vụ ở `/kd-assets/<băm nội dung>/` nên cập nhật là đổi đường dẫn (`pkd/asset_renderer.py`).

## Chạy đúng trên iPhone cũ

- **Trước đây hỏng gì**: cập nhật thì vốn đã ổn, vì phiên bản nằm trong đường dẫn. Dưới iOS 14.5, biểu đồ báo hỏng (Chart.js 4 viết bằng thuộc tính
  lớp), các nút và ô trong một hàng dính liền nhau (`gap` của khung flex), bấm một ngày hay một chuỗi thì đầu khối vừa mở nằm khuất sau thanh đầu
  trang. Dưới 15.4, ô nhiều dòng của bảng dạng thẻ xếp lệch (`:has()`), chữ dài không xuống dòng (`overflow-wrap: anywhere`). Dưới 16, số lớn trong
  thẻ hẹp không tự thu nhỏ (`cqi`).
- **Giờ thế nào**:
  - Phần thay thế nằm ở cuối `shell.css` (hai khối `@supports not`), chỉ máy cũ mới đọc; cỡ chữ theo `cqi` có dòng tương đương đứng ngay trước.
  - Máy không đọc được Chart.js 4 thì tự nạp Chart.js 3.9.1 (`components/chart.js`).
  - Nhảy tới khối nào thì đầu khối nằm dưới thanh đầu trang, đóng hộp thoại thì trang đứng yên (`shell.js`, mục 1b).
  - Máy dưới iOS 13.4 không đọc được mã của trang: trang nói đúng lý do, không đổ cho bộ nhớ đệm.
  - Hộp Nhập chỉ tiêu: nút xoá một nhóm hàng không còn nằm ngoài mép màn hình rộng 320px (trước đây máy nào cũng vậy).
- **Khi viết thêm mã**:
  - Khung flex mới có `gap` (kể cả viết trong `style="…"` của JS), chỗ mới dùng `aspect-ratio`, `cqi`, `overflow-wrap: anywhere` thì thêm phần thay
    thế; không dùng `inset`, `:is()`, `:where()`. `tests/test_maycu.py` nêu tên chỗ nào còn thiếu.
  - Thứ mới cho nhiều màn dùng chung thì đặt ở tệp mới: tab mở từ trước lần cập nhật đang giữ bản cũ của `lib/…`, màn mới mà import một tên chưa có
    trong bản đó thì không mở được.
- **Kiểm**: `python3 -B tests/test_maycu.py` và `node tests/ui_maycu.mjs`, chạy chung trong `tests/run_all.sh`. Đã thử phá 85 kiểu, kiểu nào cũng làm
  bộ kiểm đỏ.
- **Giới hạn**: cần iOS 13.4 trở lên. Mới thử bằng Chromium bỏ bớt tính năng, chưa thử trên iPhone thật.
- Cập nhật bản này: `git pull` rồi `bench restart` (không cần build, không cần migrate).

## Cấu trúc

```
pkd/
  hooks.py            # app config + fixtures (Role Sales Dashboard)
  modules.txt         # PKD
  api/                # utils, overview, channel, explore, debt, actions, targets, display, tet, customer…
                      # _history (cổng đọc số hệ thống cũ từ bc) + history (tab Lịch sử bán hàng)
                      # _debt_gl (số dư, tuổi nợ theo sổ cái cho mọi màn) + congno (tab Công nợ)
  pkd/doctype/        # channel_sales_target (+ item), pkd_settings
  www/                # kd.py (get_context guard) + kd.html (shell)
  public/pkd/         # shell.js/css, lib/, components/, views/
  fixtures/           # role.json
docs/design-system.md # tham chiếu design system (port từ npp)
tests/                # smoke.md (tay, trên bench thật) + bộ thử tự động
```

## Kiểm thử

```bash
tests/run_all.sh      # cần repo bc cạnh repo này (hoặc BC_REPO=…), MariaDB local, node + playwright
```

Python thật của `pkd` trên Frappe giả + MariaDB thật (bộ giả của repo `bc`, `docs/verified/harness`), dữ liệu bán hàng bịa.

- `test_*.py`: số trả về so với phép tính lại từ dòng trần. `test_cross.py`: cùng một số thì mọi màn nêu như nhau; `test_figures.py`: công nợ theo sổ cái, chu kỳ
  đặt hàng, phân khúc khách, mặt hàng đổi tên, Khám phá, thứ tự dòng; `test_congno.py`: tab Công nợ (danh sách theo kênh, hoá đơn còn nợ, sổ chi tiết, ai được xem);
  `test_sales.py`: chỉ tiêu, hạng khách, giá trị rủi ro, hàng bán theo hộp, hàng trả, hoá đơn ngày sau, kỳ so sánh, tham số sai; `test_targets.py`: số tiền gửi lên ghi
  đúng, số không rõ thì từ chối, hai người cùng sửa; `test_maycu.py`: mã của trang không dùng thứ iPhone cũ chưa hiểu mà thiếu phần thay thế, tệp phục
  vụ theo phiên bản (bộ này không cần MariaDB, không cần repo bc).
- `ui_*.mjs`: trang `/kd` thật trong Chromium, chữ trên màn so với phản hồi thật. `ui_layout.mjs`: mọi màn ở tám bề rộng không tràn, không cắt chữ;
  `ui_late.mjs`: rời màn, đổi kênh / khách / kỳ khi lượt trước chưa tải xong thì màn cuối vẫn đúng; `ui_thaotac.mjs`: gõ và dán số tiền, máy chủ báo lỗi, hộp
  thoại, sang trang, bấm khi kênh mới chưa tải xong, tạo tài khoản; `ui_congno.mjs`: tab Công nợ (lọc, tìm, sắp xếp, quay lại đúng chỗ đang xem, đổi kỳ của sổ);
  `ui_cuon.mjs`: mọi màn mở từ đầu trang, Quay lại / Tiến / tải lại trang về đúng chỗ đang xem, kể cả khi máy chủ chậm hay lỗi; năm, kênh, kỳ,
  ngày, chữ tìm, trang của từng bảng cũng còn nguyên, mở từ menu thì như mới (`lib/kept.js`, `lib/scroll-place.js`);
  `ui_figures.mjs`: nợ của một khách ở mọi màn là một số, luỹ kế, chỉ tiêu tháng chưa tới, màn Tết đầu năm, Khám phá, cách viết số và chữ trên mọi màn;
  `ui_maycu.mjs`: Chromium giả Safari đời cũ — hộp thoại, khe giữa các ô ở mọi màn, biểu đồ vẽ bằng Chart.js 3, chỗ cuộn; cập nhật xong thì lần mở
  đầu đã là bản mới, tab mở từ trước vẫn chạy.

**Repo công khai: không đưa tên khách, tên hàng hay số liệu thật vào đây.**
