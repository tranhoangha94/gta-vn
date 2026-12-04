# REAL CITY — game thế giới mở trên bản đồ 3D thật

Lái xe, đi bộ, lấy xe… trên **bản đồ 3D chụp thật của Google (Photorealistic 3D Tiles)**, hoặc trong một thành phố giả lập không cần internet.

## Chạy

```powershell
npm install
npm run dev
```

Mở http://localhost:5173

## Ba chế độ

1. **Bản đồ thật (mặc định, miễn phí, không cần key)**: đường phố, toà nhà, hồ, cây dựng từ dữ liệu **OpenStreetMap** thật. Có ô tô, **xe máy** chạy theo mạng đường thật và người đi bộ.
   - **Hồ Gươm (Hồ Hoàn Kiếm)** có sẵn dữ liệu trong `public/data/hoankiem.json` (chạy offline). Đường phố theo bản đồ; cảnh hồ được vẽ lại theo ảnh tham khảo: nước hồ xanh ngọc phản chiếu bờ hồ, Tháp Rùa đúng kích thước thật (6,28 × 4,54 m, cao 8,8 m, cửa vòm gothic), cầu Thê Húc đỏ son, cây cổ thụ, liễu rủ, gò đảo có lau sậy; nhà cửa có gờ tầng, bồn nước inox và vết ố, rêu mốc theo thời gian.
   - Nơi khác: chọn trong danh sách hoặc dán link Google Maps → tải trực tiếp từ Overpass API.
2. **Ảnh 3D Google**: ảnh chụp 3D Google Photorealistic ở các thành phố lớn có dữ liệu 3D. Người chơi không phải nhập key: game dùng token đặt sẵn trong `.env.local` (`VITE_CESIUM_ION_TOKEN=...`, file này không đưa lên git). Nơi Google chỉ có ảnh vệ tinh phẳng (như Việt Nam) game tự chuyển sang chế độ 1.
3. **Giả lập**: thành phố tự sinh, không cần mạng.

**Chọn đúng chỗ trên Street View:** mở Google Maps / Street View tại nơi muốn chơi → copy URL → dán vào ô "link Google Maps / Street View".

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

- Bản đồ Google là một lớp vỏ ảnh chụp: xe/cây có sẵn trong ảnh là vật cản cứng, không di chuyển được.
- Chế độ ảnh 3D: nơi Google chỉ có ảnh vệ tinh phẳng (như Hồ Gươm) game tự chuyển sang **chế độ kết hợp**: mặt đất, đường, mặt hồ là ảnh vệ tinh thật; toà nhà, Tháp Rùa, cầu Thê Húc, cây, xe AI, người đi bộ dựng từ OpenStreetMap. Nơi có 3D thật (Mỹ, Nhật, Âu) thì không có xe AI/người đi bộ.
- Toà nhà OSM không có độ cao thì được ước lượng (3–5 tầng); mặt tiền dùng texture vẽ bằng code, không phải ảnh chụp.
- Bản build dùng token trong `.env.local` sẽ chứa token trong file JS; nên giới hạn token theo tên miền trên trang Cesium ion.
- Độ phủ 3D của Google ở Việt Nam ít hơn Mỹ/Nhật/Châu Âu; nơi không có 3D sẽ chỉ thấy địa hình + ảnh vệ tinh.

Dữ liệu bản đồ © OpenStreetMap contributors, ODbL.
