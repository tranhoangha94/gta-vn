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
   - **Hồ Gươm (Hồ Hoàn Kiếm)** có sẵn dữ liệu trong `public/data/hoankiem.json` (chạy offline). Có Tháp Rùa, cầu Thê Húc, đền Ngọc Sơn, Tháp Bút, liễu ven hồ, rơi xuống hồ thì được đưa về bờ.
   - Nơi khác: chọn trong danh sách hoặc dán link Google Maps → tải trực tiếp từ Overpass API.
2. **Ảnh 3D thật**: ảnh chụp 3D Google Photorealistic. Cần **Cesium ion token** (đăng ký miễn phí ở ion.cesium.com, không cần thẻ; thêm asset "Google Photorealistic 3D Tiles" từ Asset Depot) hoặc Google Maps API key có bật Map Tiles API.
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
- Độ phủ 3D của Google ở Việt Nam ít hơn Mỹ/Nhật/Châu Âu; nơi không có 3D sẽ chỉ thấy địa hình + ảnh vệ tinh.

Dữ liệu bản đồ © OpenStreetMap contributors, ODbL.
