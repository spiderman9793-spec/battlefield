import { FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision';

/**
 * On-device Real-Human Detector using MediaPipe ObjectDetector (efficientdet_lite0).
 * Runs locally from /mediapipe/wasm + /mediapipe/models with zero external network fetches.
 * Never transmits video pixels off-device.
 */
export class PersonTracker {
  constructor() {
    this.detector = null;
    this.status = 'IDLE'; // 'IDLE' | 'LOADING' | 'READY' | 'FAILED'
    this.errorMsg = null;
    this.lastDetectMs = 0;
    this.detections = [];
    this.lastVideoTime = -1;
  }

  async init() {
    if (this.status === 'READY' || this.status === 'LOADING') return;
    this.status = 'LOADING';
    try {
      const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
      try {
        this.detector = await ObjectDetector.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: '/mediapipe/models/efficientdet_lite0.tflite',
            delegate: 'GPU'
          },
          runningMode: 'VIDEO',
          scoreThreshold: 0.38,
          maxResults: 6,
          categoryAllowlist: ['person']
        });
      } catch {
        // Fallback to CPU XNNPACK delegate if GPU delegate unsupported
        this.detector = await ObjectDetector.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: '/mediapipe/models/efficientdet_lite0.tflite',
            delegate: 'CPU'
          },
          runningMode: 'VIDEO',
          scoreThreshold: 0.38,
          maxResults: 6,
          categoryAllowlist: ['person']
        });
      }
      this.status = 'READY';
    } catch (err) {
      this.status = 'FAILED';
      this.errorMsg = err?.message || 'PersonDetector init failed';
    }
  }

  /**
   * Detects real humans in the live <video> element (throttled to ~12 Hz).
   * Accounts for object-fit: cover cropping so bounding boxes align 1:1 with the screen.
   */
  detect(videoEl, nowMs = performance.now()) {
    if (this.status !== 'READY' || !this.detector || !videoEl || videoEl.readyState < 2) {
      return this.detections;
    }
    if (nowMs - this.lastDetectMs < 75) return this.detections;
    if (videoEl.currentTime === this.lastVideoTime) return this.detections;

    this.lastDetectMs = nowMs;
    this.lastVideoTime = videoEl.currentTime;

    const vw = videoEl.videoWidth || 1;
    const vh = videoEl.videoHeight || 1;
    const sw = window.innerWidth || 1;
    const sh = window.innerHeight || 1;

    // Compute object-fit: cover mapping from raw video frame to screen viewport
    const videoAspect = vw / vh;
    const screenAspect = sw / sh;
    let scaleX = 1;
    let scaleY = 1;
    let offsetX = 0;
    let offsetY = 0;
    if (videoAspect > screenAspect) {
      // Video wider than screen: left/right cropped
      const visibleFrac = screenAspect / videoAspect;
      scaleX = 1 / visibleFrac;
      offsetX = (1 - visibleFrac) / 2;
    } else {
      // Video taller than screen: top/bottom cropped
      const visibleFrac = videoAspect / screenAspect;
      scaleY = 1 / visibleFrac;
      offsetY = (1 - visibleFrac) / 2;
    }

    try {
      const result = this.detector.detectForVideo(videoEl, nowMs);
      const out = [];
      for (let i = 0; i < (result?.detections?.length || 0); i++) {
        const det = result.detections[i];
        const bb = det.boundingBox;
        if (!bb) continue;

        const nxRaw = bb.originX / vw;
        const nyRaw = bb.originY / vh;
        const nwRaw = bb.width / vw;
        const nhRaw = bb.height / vh;

        const nx = Math.max(0, Math.min(1, (nxRaw - offsetX) * scaleX));
        const ny = Math.max(0, Math.min(1, (nyRaw - offsetY) * scaleY));
        const nw = Math.max(0.04, Math.min(1 - nx, nwRaw * scaleX));
        const nh = Math.max(0.08, Math.min(1 - ny, nhRaw * scaleY));

        const score = det.categories?.[0]?.score ?? 0.5;
        const pinholeRangeM = Number(Math.max(1.0, Math.min(30.0, 1.55 / Math.max(0.08, nh))).toFixed(1));

        out.push({
          idx: i,
          bboxNorm: { x: nx, y: ny, w: nw, h: nh },
          confidence: Number(score.toFixed(2)),
          pinholeRangeM
        });
      }
      this.detections = out;
    } catch {
      // Keep last detections if single frame throws
    }
    return this.detections;
  }

  clear() {
    this.detections = [];
  }
}
