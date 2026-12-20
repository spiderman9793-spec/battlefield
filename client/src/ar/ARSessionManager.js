import * as THREE from 'three';

function wrapToPi(rad) {
  let r = rad;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export class ARSessionManager {
  constructor() {
    this.arMode = 'AR_MODE_DESKTOP_FALLBACK';
    this.capabilities = {
      secureContext: window.isSecureContext,
      webxrSupported: false,
      hasCameraApi: !!navigator.mediaDevices?.getUserMedia,
      hasSensors: false,
      isMobile: /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1
    };

    this.videoEl = null;
    this.cameraStream = null;
    this.hasLiveCamera = false;
    this.lastCameraError = null;

    this.xrSession = null;
    this.xrRefSpace = null;

    // Normalized rig pose (right-handed Y-up meters)
    this.position = new THREE.Vector3(0, 1.55, 0);
    this.quaternion = new THREE.Quaternion();
    this.yawOffsetRad = 0;
    this.rawYawRad = 0;
    this.pitchRad = 0;
    this.rollRad = 0;

    // Manual / Desktop / Touch-drag aim + WASD state
    this.desktopYaw = 0;
    this.desktopPitch = 0;
    this.lookSensitivity = Math.max(0.3, Math.min(2.5, Number(localStorage.getItem('ra_sens') || 1.0)));
    this.keysDown = new Set();
    this.pointerLocked = false;
    this.isDragging = false;
    this.activePointerId = null;
    this.lastPointer = { x: 0, y: 0 };

    // Sensor state
    this.sensor = null;
    this.sensorQuat = new THREE.Quaternion();
    this.hasSensorSample = false;
    this._basisQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');

    this.onModeFallback = null;
    this._bound = false;
  }

  setVideoElement(el) {
    this.videoEl = el;
  }

  async probeCapabilities() {
    this.capabilities.secureContext = window.isSecureContext;
    this.capabilities.hasCameraApi = !!navigator.mediaDevices?.getUserMedia;
    this.capabilities.hasSensors =
      'RelativeOrientationSensor' in window ||
      'AbsoluteOrientationSensor' in window ||
      'DeviceOrientationEvent' in window;

    if (navigator.xr?.isSessionSupported) {
      try {
        this.capabilities.webxrSupported = await navigator.xr.isSessionSupported('immersive-ar');
      } catch {
        this.capabilities.webxrSupported = false;
      }
    }
    return this.capabilities;
  }

  /**
   * Call synchronously inside click gesture for iOS Safari motion permission.
   */
  requestMotionGestureIfNeeded() {
    if (typeof window.DeviceOrientationEvent?.requestPermission === 'function') {
      try {
        window.DeviceOrientationEvent.requestPermission().catch(() => {});
      } catch {
        // ignore
      }
    }
  }

  bindInputHandlers(canvasEl) {
    if (this._bound) return;
    this._bound = true;
    this._canvasEl = canvasEl;

    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      this.keysDown.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      this.keysDown.delete(e.code);
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === canvasEl;
    });

    window.addEventListener('pointermove', (e) => {
      const sens = this.lookSensitivity || 1.0;
      if (this.pointerLocked) {
        this.desktopYaw -= e.movementX * 0.0024 * sens;
        this.desktopPitch = Math.max(-1.35, Math.min(1.35, this.desktopPitch - e.movementY * 0.0024 * sens));
      } else if (this.isDragging && (this.activePointerId === null || e.pointerId === this.activePointerId)) {
        const dx = e.clientX - this.lastPointer.x;
        const dy = e.clientY - this.lastPointer.y;
        this.lastPointer = { x: e.clientX, y: e.clientY };
        if (this.arMode === 'AR_MODE_DESKTOP_FALLBACK' || !this.hasSensorSample) {
          this.desktopYaw -= dx * 0.0045 * sens;
          this.desktopPitch = Math.max(-1.35, Math.min(1.35, this.desktopPitch - dy * 0.0045 * sens));
        } else {
          // Fine yaw trim on touch drag even with gyro active
          this.yawOffsetRad = wrapToPi(this.yawOffsetRad - dx * 0.003);
        }
      }
    });

    canvasEl.addEventListener('pointerdown', (e) => {
      if (e.button === 0 || e.button === 2 || e.pointerType === 'touch') {
        this.isDragging = true;
        this.activePointerId = e.pointerId;
        this.lastPointer = { x: e.clientX, y: e.clientY };
      }
    });
    window.addEventListener('pointerup', (e) => {
      if (this.activePointerId === e.pointerId) {
        this.isDragging = false;
        this.activePointerId = null;
      }
    });
    window.addEventListener('pointercancel', () => {
      this.isDragging = false;
      this.activePointerId = null;
    });
  }

  requestPointerLock() {
    if (
      !this.capabilities.isMobile &&
      this._canvasEl &&
      this.arMode === 'AR_MODE_DESKTOP_FALLBACK' &&
      this._canvasEl.requestPointerLock
    ) {
      try {
        Promise.resolve(this._canvasEl.requestPointerLock()).catch(() => {});
      } catch {
        // Ignore if user gesture not active or embedded webview
      }
    }
  }

  exitPointerLock() {
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        // ignore
      }
    }
  }

  async startSession({ gameMode, preferCamera = false, preferWebXR = false, renderer, domOverlayRoot }) {
    this.requestMotionGestureIfNeeded();
    await this.probeCapabilities();
    this.stopSession();

    // Optional Mode A (WebXR immersive-ar) when explicitly enabled & supported
    if (preferWebXR && this.capabilities.webxrSupported && this.capabilities.isMobile && renderer) {
      try {
        const optionalFeatures = ['local-floor', 'camera-access'];
        if (domOverlayRoot) optionalFeatures.push('dom-overlay');
        const sessionInit = {
          requiredFeatures: ['local'],
          optionalFeatures
        };
        if (domOverlayRoot) sessionInit.domOverlay = { root: domOverlayRoot };

        const session = await navigator.xr.requestSession('immersive-ar', sessionInit);
        const hasCameraAccess = session.enabledFeatures?.includes('camera-access');

        if (gameMode !== 'SOLO_PVE' && !hasCameraAccess) {
          await session.end();
          this.onModeFallback?.('Switching to 3DoF AR Camera Mode for PvP Target Tracking');
        } else {
          this.xrSession = session;
          this.arMode = 'AR_MODE_WEBXR';
          renderer.xr.enabled = true;
          await renderer.xr.setSession(session);
          try {
            this.xrRefSpace = await session.requestReferenceSpace('local-floor');
          } catch {
            this.xrRefSpace = await session.requestReferenceSpace('local');
          }
          session.addEventListener('end', () => {
            this.xrSession = null;
          });
          return { arMode: this.arMode, hasLiveCamera: true };
        }
      } catch {
        // Fall through cleanly to Camera+Gyro
      }
    }

    // Mode B (Mobile Rear Camera + Gyro) or Desktop Webcam
    const shouldOpenCam = this.capabilities.isMobile || preferCamera;
    if (shouldOpenCam) {
      await this._acquireRearCamera();
    }

    if (this.capabilities.isMobile) {
      this.arMode = 'AR_MODE_CAMERA_GYRO';
      this.position.set(0, 1.55, 0);
      await this._startOrientationSensors();
    } else {
      this.arMode = 'AR_MODE_DESKTOP_FALLBACK';
      this.position.set(0, 1.55, 0);
      this.desktopYaw = 0;
      this.desktopPitch = 0;
    }

    return { arMode: this.arMode, hasLiveCamera: this.hasLiveCamera, cameraError: this.lastCameraError };
  }

  async _acquireRearCamera() {
    this.lastCameraError = null;
    if (!this.capabilities.hasCameraApi) {
      this.hasLiveCamera = false;
      this.lastCameraError = window.isSecureContext
        ? 'Camera API unavailable in this browser'
        : 'Camera blocked: open via http://localhost:5173 or HTTPS';
      return false;
    }

    const attempts = [
      { video: { facingMode: { exact: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
      { video: { facingMode: { ideal: 'environment' } }, audio: false },
      { video: true, audio: false }
    ];

    let stream = null;
    let lastErr = null;
    for (const constraints of attempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (stream) break;
      } catch (err) {
        lastErr = err;
      }
    }

    if (!stream) {
      this.hasLiveCamera = false;
      this.lastCameraError = lastErr?.name
        ? `${lastErr.name}: ${lastErr.message || 'Camera permission denied or busy'}`
        : 'Could not open rear camera';
      return false;
    }

    this.cameraStream = stream;
    if (this.videoEl) {
      // Remove hidden BEFORE play() so Android Chrome decodes frames immediately
      this.videoEl.classList.remove('hidden');
      this.videoEl.setAttribute('playsinline', 'true');
      this.videoEl.muted = true;
      this.videoEl.srcObject = stream;
      try {
        await this.videoEl.play();
      } catch (err) {
        this.lastCameraError = err?.message || 'Video playback blocked';
      }
    }
    this.hasLiveCamera = true;
    return true;
  }

  async toggleDesktopWebcam(enable) {
    if (!enable) {
      if (this.cameraStream) {
        for (const t of this.cameraStream.getTracks()) t.stop();
        this.cameraStream = null;
      }
      if (this.videoEl) {
        this.videoEl.srcObject = null;
        this.videoEl.classList.add('hidden');
      }
      this.hasLiveCamera = false;
      return false;
    }
    return this._acquireRearCamera();
  }

  async _startOrientationSensors() {
    if ('RelativeOrientationSensor' in window) {
      try {
        const sensor = new window.RelativeOrientationSensor({ frequency: 60, referenceFrame: 'device' });
        sensor.addEventListener('reading', () => {
          const [x, y, z, w] = sensor.quaternion;
          this.sensorQuat.set(x, y, z, w).premultiply(this._basisQuat);
          this.hasSensorSample = true;
        });
        sensor.start();
        this.sensor = sensor;
        return;
      } catch {
        // Fallback to DeviceOrientationEvent
      }
    }

    this._onDeviceOrientation = (ev) => {
      if (ev.alpha == null || ev.beta == null || ev.gamma == null) return;
      const degToRad = Math.PI / 180;
      const alpha = ev.alpha * degToRad;
      const beta = ev.beta * degToRad;
      const gamma = ev.gamma * degToRad;
      const screenAngle = (window.screen?.orientation?.angle || 0) * degToRad;
      const euler = new THREE.Euler(beta, alpha, -gamma, 'YXZ');
      const q = new THREE.Quaternion().setFromEuler(euler);
      q.multiply(this._basisQuat);
      const screenQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -screenAngle);
      q.multiply(screenQ);
      this.sensorQuat.slerp(q, 0.35);
      this.hasSensorSample = true;
    };
    window.addEventListener('deviceorientation', this._onDeviceOrientation);
  }

  recenter() {
    if (this.arMode === 'AR_MODE_DESKTOP_FALLBACK' || !this.hasSensorSample) {
      this.desktopYaw = 0;
      this.desktopPitch = 0;
      this.position.set(0, 1.55, 0);
    } else {
      this.yawOffsetRad = wrapToPi(-this.rawYawRad);
    }
    return this.yawOffsetRad;
  }

  update(dt) {
    if (this.arMode === 'AR_MODE_DESKTOP_FALLBACK' || !this.hasSensorSample) {
      const speed = 3.8 * dt;
      const fwd = new THREE.Vector3(-Math.sin(this.desktopYaw), 0, -Math.cos(this.desktopYaw));
      const right = new THREE.Vector3(Math.cos(this.desktopYaw), 0, -Math.sin(this.desktopYaw));

      if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) this.position.addScaledVector(fwd, speed);
      if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) this.position.addScaledVector(fwd, -speed);
      if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) this.position.addScaledVector(right, speed);
      if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) this.position.addScaledVector(right, -speed);

      const r = Math.hypot(this.position.x, this.position.z);
      if (r > 9.0) {
        this.position.x = (this.position.x / r) * 9.0;
        this.position.z = (this.position.z / r) * 9.0;
      }

      this._euler.set(this.desktopPitch, this.desktopYaw, 0, 'YXZ');
      this.quaternion.setFromEuler(this._euler);
      this.rawYawRad = wrapToPi(this.desktopYaw);
      this.pitchRad = this.desktopPitch;
      this.rollRad = 0;
    } else {
      this._euler.setFromQuaternion(this.sensorQuat, 'YXZ');
      this.rawYawRad = this._euler.y;
      this.pitchRad = Math.max(-1.45, Math.min(1.45, this._euler.x));
      this.rollRad = this._euler.z;
      const yawQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.yawOffsetRad);
      this.quaternion.copy(yawQ).multiply(this.sensorQuat);
    }

    return {
      arMode: this.arMode,
      position: this.position,
      quaternion: this.quaternion,
      calibratedYawRad: wrapToPi(this.rawYawRad + this.yawOffsetRad),
      pitchRad: this.pitchRad,
      rollRad: this.rollRad,
      local_pos_m:
        this.arMode === 'AR_MODE_CAMERA_GYRO'
          ? null
          : [
              Number(this.position.x.toFixed(2)),
              Number(this.position.y.toFixed(2)),
              Number(this.position.z.toFixed(2))
            ]
    };
  }

  stopSession() {
    this.exitPointerLock();
    if (this.xrSession) {
      try {
        this.xrSession.end();
      } catch {
        // ignore
      }
      this.xrSession = null;
    }
    if (this.cameraStream) {
      for (const t of this.cameraStream.getTracks()) t.stop();
      this.cameraStream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
    this.hasLiveCamera = false;
    if (this.sensor) {
      try {
        this.sensor.stop();
      } catch {
        // ignore
      }
      this.sensor = null;
    }
    if (this._onDeviceOrientation) {
      window.removeEventListener('deviceorientation', this._onDeviceOrientation);
      this._onDeviceOrientation = null;
    }
    this.hasSensorSample = false;
  }
}
