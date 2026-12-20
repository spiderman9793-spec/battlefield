/**
 * C-CV: VisionWorker (Dedicated Web Worker)
 * Zero DOM / Zero Network. Runs on-device Gray-World WB + Team Marker HSV ROI + Pinhole Range.
 * Never transmits raw camera pixels over the network.
 */

function hexToRgb(hex) {
  const clean = (hex || '#00E5FF').replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function colorDistSq(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr + dg * dg + db * db;
}

self.onmessage = (ev) => {
  const { frameId, tsMs, width, height, buffer, rosterColors } = ev.data || {};
  if (!buffer) return;

  const t0 = performance.now();
  const data = new Uint8ClampedArray(buffer);
  const targets = (rosterColors || []).map((t) => ({
    playerId: t.playerId,
    rgb: hexToRgb(t.markerColorHex)
  }));

  // 1. Gray-World White-Balance Normalization gain estimation (sampled stride 8)
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let samples = 0;
  for (let y = 0; y < height; y += 8) {
    for (let x = 0; x < width; x += 8) {
      const idx = (y * width + x) * 4;
      sumR += data[idx];
      sumG += data[idx + 1];
      sumB += data[idx + 2];
      samples++;
    }
  }
  const avgR = sumR / Math.max(1, samples) || 128;
  const avgG = sumG / Math.max(1, samples) || 128;
  const avgB = sumB / Math.max(1, samples) || 128;
  const avgGray = (avgR + avgG + avgB) / 3;
  const gainR = Math.min(1.5, Math.max(0.65, avgGray / Math.max(1, avgR)));
  const gainG = Math.min(1.5, Math.max(0.65, avgGray / Math.max(1, avgG)));
  const gainB = Math.min(1.5, Math.max(0.65, avgGray / Math.max(1, avgB)));

  // 2. Scan central 60% ROI for high-confidence marker color clusters
  const detections = [];
  if (targets.length > 0) {
    for (const tgt of targets) {
      let minX = width;
      let maxX = 0;
      let minY = height;
      let maxY = 0;
      let count = 0;

      for (let y = Math.floor(height * 0.12); y < Math.floor(height * 0.88); y += 4) {
        for (let x = Math.floor(width * 0.15); x < Math.floor(width * 0.85); x += 4) {
          const idx = (y * width + x) * 4;
          const r = Math.min(255, data[idx] * gainR);
          const g = Math.min(255, data[idx + 1] * gainG);
          const b = Math.min(255, data[idx + 2] * gainB);

          if (colorDistSq(r, g, b, tgt.rgb[0], tgt.rgb[1], tgt.rgb[2]) < 4200) {
            count++;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      if (count >= 14) {
        const bw = Math.max(0.08, (maxX - minX) / width);
        const bh = Math.max(0.18, ((maxY - minY) / height) * 2.2);
        const bx = Math.max(0, Math.min(1 - bw, minX / width));
        const by = Math.max(0, Math.min(1 - bh, minY / height - bh * 0.25));
        const pinholeRangeM = Math.max(1.2, Math.min(35.0, 0.55 / Math.max(0.05, bh * 0.35)));
        detections.push({
          playerId: tgt.playerId,
          bboxNorm: { x: bx, y: by, w: bw, h: bh },
          markerColorConfidence: Math.min(1, count / 80),
          detectedMarkerRgb: tgt.rgb,
          pinholeRangeM: Number(pinholeRangeM.toFixed(1))
        });
      }
    }
  }

  const inferenceMs = Number((performance.now() - t0).toFixed(2));
  self.postMessage(
    { frameId, tsMs, detections, inferenceMs, buffer },
    [buffer]
  );
};
