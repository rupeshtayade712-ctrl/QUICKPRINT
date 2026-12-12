# QUICK — Quick prints. No queue chaos.

One permanent QR code for your entire print queue. Built for local Indian Xerox and print shops.

## Features
- **Shopkeeper Portal (`/login`, `/register`, `/dashboard`)**: Register your shop to get an auto-generated code (e.g. `SHOP101`) and printable QR poster (`Scan. Upload. Collect. Powered by QUICK`). Sign in with Shop Code + Password.
- **Online/Offline Shop Toggle**: Pause or resume customer uploads anytime from the dashboard top bar.
- **Live Queue (`Pending -> Approved -> Printed -> Collected`)**: Real-time updates via Socket.IO (`/quick` namespace) with audio alert, new-order highlight, connection-lost banner, and 10-second polling fallback.
- **Three Order Actions**:
  1. **Edit**: Adjust colour mode, sides, page range, and copies with live INR recalculation and a lazy-loaded preview of the selected PDF pages.
  2. **Approve**: Confirm price and lock the order.
  3. **Print**: Atomic DB transaction prevents double printing and streams only the trimmed page range. Includes an explicit confirmation dialog for Reprints, followed by **Mark Collected** (Cash/UPI) which permanently deletes the uploaded PDF.
- **Customer Mobile Upload (`/s/<shop_code>`) & Live Tracker (`/order/<token>`)**: Drag-and-drop PDF upload (max 20 MB, validated by magic bytes + PDF structure), live INR estimate with double-side discount, live queue position, and "Ready for pickup" alerts.
- **Light & Dark Theme**: System-aware light/dark mode stored in `quick_theme` with pre-paint initialization.

## Local Development
```bash
npm install
npm run dev
```
Open `http://localhost:3000`.

## Run Tests & Checks
```bash
npm test
npm run lint
npm run build
```

## Production Deployment (VPS + Nginx + HTTPS)
1. Configure environment variables:
   - `APP_URL="https://your-domain.example"`
   - `SESSION_SECRET="<64-char random hex>"`
   - `DATABASE_NAME="quick_db"`
2. Build and start:
   ```bash
   npm run build
   NODE_ENV=production npm start
   ```
3. Configure Nginx reverse proxy to `127.0.0.1:3000` with HTTPS (Let's Encrypt) and `Upgrade` / `Connection` WebSocket headers for `/socket.io/`.
