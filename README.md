# VIRTUAL CITY — game thế giới mở trên bản đồ 3D thật

Lái xe máy, ô tô, đi bộ quanh **Hồ Gươm, Hà Nội**: đường phố theo bản đồ thật, cảnh hồ vẽ lại như thật.

## Chạy

```powershell
npm install
npm run dev
```

Mở http://localhost:5173

## Bản đồ

Hiện có một khu vực: **Hồ Gươm (Hồ Hoàn Kiếm), Hà Nội**. Bấm **Chơi** là vào, không cần key, chạy được cả khi không có mạng (dữ liệu trong `public/data/hoankiem.json`).

- Đường phố theo bản đồ OpenStreetMap thật; có xe máy, ô tô chạy theo mạng đường và người đi bộ.
- Cảnh hồ được vẽ lại theo ảnh tham khảo: nước hồ xanh ngọc phản chiếu bờ hồ, Tháp Rùa đúng kích thước thật (6,28 × 4,54 m, cao 8,8 m, cửa vòm gothic), cầu Thê Húc đỏ son, đền Ngọc Sơn, Tháp Bút, cây cổ thụ, liễu rủ, gò đảo có lau sậy.
- Nhà cửa có gờ tầng, bồn nước inox trên mái, vết ố, rêu mốc theo thời gian.
- Rơi xuống hồ thì được đưa về bờ.

Code cho các địa điểm khác và ảnh 3D Google (`src/worlds/real.js`, token trong `.env.local`) vẫn giữ lại để mở rộng sau.

## Điều khiển

| Phím | Tác dụng |
|---|---|
| W A S D / mũi tên | lái xe / đi bộ |
| Chuột, lăn chuột | xoay camera, zoom |
| F | lên / xuống xe, lấy xe máy / ô tô AI |
| Space | phanh tay (drift) · nhảy |
| Shift | nitro · chạy |
| H / L | còi / đèn pha |
| R | đặt lại xe khi kẹt / lật |
| C | đổi góc camera (gần / xa / nắp capo) |
| P | ẩn HUD để chụp ảnh |
| Esc | tạm dừng |

## Cấu trúc

- `src/worlds/real.js` — Google 3D Tiles, đặt vị trí đã chọn làm gốc toạ độ (+Z = Bắc, +X = Tây)
- `src/worlds/offline.js` — thành phố tự sinh, người đi bộ
- `src/vehicle.js` — vật lý xe (bám đường bằng raycast lên bản đồ 3D, trượt/drift, va chạm tường)
- `src/character.js`, `src/camera.js`, `src/traffic.js`, `src/audio.js` (âm thanh tổng hợp, không cần file)
- `src/physics.js` — raycast tăng tốc BVH trên mesh của bản đồ

## Giới hạn

- Toà nhà OSM không có độ cao thì được ước lượng (3–5 tầng); mặt tiền dùng texture vẽ bằng code, không phải ảnh chụp.
- Cảnh hồ khá nặng (cây lá dày, mặt nước phản chiếu); máy yếu có thể giật.

Dữ liệu bản đồ © OpenStreetMap contributors, ODbL.

Nhân vật người chơi ("tổng tài" mặc vest, đeo kính râm) dựa trên ["Indian Man in suit"](https://sketchfab.com/3d-models/indian-man-in-suit-985dd9756d89464b9380414b5b12d8aa) của [ar.jethin](https://sketchfab.com/ar.jethin), giấy phép [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/). Đã chỉnh sửa: hạ tay, bỏ răng, giảm lưới còn 28.000 tam giác, gắn vào bộ xương 21 xương của game và dùng hoạt ảnh đứng/đi/chạy tự làm.

Các model khác (Sketchfab, giấy phép [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/); đã chỉnh sửa: đổi tỉ lệ, giảm lưới, nén texture):
- Tháp Rùa: ["Tháp Rùa - Turtle Tower on Hoan Kiem Lake"](https://sketchfab.com/3d-models/thap-rua-turtle-tower-on-hoan-kiem-lake-a22adcd051914e2e911debf0730cab28) của [minhduc26119931](https://sketchfab.com/minhduc26119931). Texture được làm sáng và ấm màu hơn.
- Cây bóng mát: ["Low-Poly And Realistic Trees For Tropical Areas"](https://sketchfab.com/3d-models/low-poly-and-realistic-trees-for-tropical-areas-538245447f80470c8f8f720d534ee12b) của [Chenuka Wijesundara](https://sketchfab.com/ChenukaWijesundara).
- Cây đa: ["Chinese Banyan (Ficus Microcarpa)"](https://sketchfab.com/3d-models/chinese-banyan-ficus-microcarpa-2a0dbcdf8f5d48f5ad79987c7a8170ce) của [Valery.Li](https://sketchfab.com/Valery.Li).
- Cỏ trên gò Tháp Rùa: ["Realtime Grass"](https://sketchfab.com/3d-models/realtime-grass-07d38555cae844f7abdeace9d19c4777) của [mfhscoobydoo](https://sketchfab.com/mfhscoobydoo). Texture cỏ được loang màu vào phần trong suốt để mép lá không bị đen.
- Liễu ven hồ: ["Willow"](https://sketchfab.com/3d-models/willow-422de2372f3d46dfb314a0cd5da512fe) của [evolveduk](https://sketchfab.com/evolveduk), và ["Willow Tree"](https://sketchfab.com/3d-models/willow-tree-7bd70b487fae4f3eb70d4e69394e97b4) của [vervoortward](https://sketchfab.com/vervoortward). Đã chỉnh sửa: gộp lưới, đặt gốc thân, xoay tán về phía mặt nước; với "Willow Tree", tạo lại kênh trong suốt cho lá và gộp hai texture lá thành một.
- Người đi đường: ["Nathan Animated 003"](https://sketchfab.com/3d-models/nathan-animated-003-walking-3d-man-143a2b1ea5eb4385ae90a73657aca3bc), ["Sophia Animated 003"](https://sketchfab.com/3d-models/sophia-animated-003-animated-3d-woman-dc448c3be0e74f96a55fb475a13433cf), ["Claudia Rigged 002"](https://sketchfab.com/3d-models/claudia-rigged-002-3d-rigged-business-women-c659bd0accab47c6bbe390cf822a2b92), ["Manuel Animated 001"](https://sketchfab.com/3d-models/manuel-animated-001-3d-dancing-man-e65e0fef4e0743868c8d5bff36d61116) và ["Eric Rigged 001"](https://sketchfab.com/3d-models/eric-rigged-001-rigged-3d-business-man-a46bc9f67aaa415bb4f3241eef900e7f) của [Renderpeople](https://sketchfab.com/renderpeople). Đã chỉnh sửa: giảm còn 7.000 tam giác, dùng chung dáng đi của Nathan. Người lái xe máy dùng chính các model này, đặt tư thế ngồi lái ngay trong game.
- Xe máy: ["Honda Spacy"](https://sketchfab.com/3d-models/honda-spacy-2225281a19c74c76a711c673c3b9b35e) của [RusikBBK](https://sketchfab.com/RusikBBK). Đã chỉnh sửa: giảm lưới, bake 15 vật liệu thành một texture, tách bánh xe, đổi màu sơn theo từng xe.
- Ô tô: ["Kiri '86"](https://sketchfab.com/3d-models/kiri-86-low-poly-model-5c17c582ef9549798f694b660feea42a), ["Shvan '92"](https://sketchfab.com/3d-models/shvan-92-low-poly-model-09d718c9cf72401b8534d265a06a803f) và ["Hazer Turbo '81"](https://sketchfab.com/3d-models/hazer-turbo-81-low-poly-model-ef6411864cd24046aad6ae75dbdb7ea7) của [Daniel Zhabotinsky](https://sketchfab.com/DanielZhabotinsky). Đã chỉnh sửa: bỏ logo, giảm lưới phần chi tiết, bake thành một texture, tách thân sơn/kính/bánh để game tự tô màu.
- Rồng (bấm G để hóa rồng): ["Chinese Red Dragon"](https://sketchfab.com/3d-models/chinese-red-dragon-1426132d4ba145829e53f7531ba72412) của Brian Trepanier. Đã chỉnh sửa theo rồng thời Lý: đổi da đỏ sang vàng óng, bỏ sừng và râu xoắn, thêm mào lửa trên mũi (viền hạt, con rồng nhỏ uốn 7 khúc chạm nổi), giảm lưới, gắn 20 xương sống và hoạt ảnh bay uốn lượn.
