# INNA XR

A mobile-first indoor navigation prototype that combines WebXR’s QR check-in and shortest-path routing with INNA’s calibrated AR arrows and U328 route recorder.

## Start the prototype

Run `npm ci`, then `npm run dev:phone`. Open the Vite network URL on a phone connected to the same Wi-Fi as the host. For desktop testing on the same machine, open the Vite localhost URL. Allow the host’s firewall to accept the connection if prompted.

Camera access and immersive AR need a secure context. The development server generates a self-signed HTTPS certificate. If the phone does not trust that certificate and blocks camera or AR permissions, serve the app through a trusted HTTPS endpoint. The location selector and map can be tested independently of the camera.

## Test flow

1. Open **Find a room**. Select **Eingang 3. Stock** and **Raum 302**. The map should show a 20 m route with a left turn at **Gang Kreuzung**.
2. Open **Sample QR markers** on a second screen or use the provided PNGs. Scan `entrance_3rd.png` on the test phone. The starting location should update, and the camera should close after the scan.
3. Use **I’m at Gang Kreuzung**, then **I’m at Raum 302** to test check-ins and arrival. Scanning any other mapped marker should reroute from that marker.
4. To test mapped AR, lay out the sample route in a clear test area or replace the sample with surveyed coordinates. Choose **Walk in AR**, confirm the physical floor origin and face the first waypoint. Confirm each corner and the final arrival when within 1.5 m. AR requires immersive WebXR, hit testing, DOM overlay, and access to the A-Frame CDN.
5. Under **Recorded AR routes from U328**, import a previously exported INNA route or record a new one. Save or export the finished route. Recorded routes retain INNA’s original JSON format and browser-local storage.

## Data

`src/graph/map.json` contains the sample third-floor schematic and is bundled at build time. Its rooms and coordinates are placeholders. `public/qr-codes` contains the original markers, each encoding a JSON object with a `node` ID. For an on-site trial, survey the floor, update the sample map, and place or regenerate markers so their IDs match the surveyed nodes.

The map uses manual or QR check-ins. Mapped AR estimates position from the calibrated WebXR session. This prototype covers one floor. The static production build is generated with `npm run build` and written to `dist/`.
