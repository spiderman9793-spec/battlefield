import './style.css';
import { ARSessionManager } from './ar/ARSessionManager.js';
import { SoundEngine } from './audio/SoundEngine.js';
import { ClientGameplayController } from './gameplay/ClientGameplayController.js';
import { NetworkClient } from './net/NetworkClient.js';
import { RenderPipeline } from './render/RenderPipeline.js';
import { HudOverlay } from './ui/HudOverlay.js';

const appEl = document.querySelector('#app');
appEl.innerHTML = `
  <div class="viewport-shell">
    <video id="camera-bg" class="camera-bg hidden" autoplay playsinline muted></video>
    <canvas id="ar-canvas"></canvas>
    <div id="hud-mount"></div>
  </div>
`;

const videoEl = document.querySelector('#camera-bg');
const canvasEl = document.querySelector('#ar-canvas');
const hudMount = document.querySelector('#hud-mount');

const net = new NetworkClient();
const ar = new ARSessionManager();
ar.setVideoElement(videoEl);
const render = new RenderPipeline(canvasEl);
const sound = new SoundEngine();
const hud = new HudOverlay(hudMount);
const game = new ClientGameplayController({ ar, render, net, sound, hud });

ar.bindInputHandlers(canvasEl);
ar.onModeFallback = (msg) => hud.showToast(msg);

// Wire HUD callbacks
hud.setCallbacks({
  onCreateRoom: async ({ gameMode, displayName, markerColorHex, loadout, preferCamera }) => {
    sound.ensureContext();
    const res = await ar.startSession({
      gameMode,
      preferCamera,
      renderer: render.renderer,
      domOverlayRoot: hudMount
    });
    render.setCameraVideoSource(ar.videoEl, ar.hasLiveCamera);
    if (res?.cameraError) {
      hud.showToast(res.cameraError, 'error');
    }
    if (ar.hasLiveCamera && gameMode !== 'SOLO_PVE') {
      game.personTracker.init();
    }
    net.send('ROOM_CREATE_REQ', {
      gameMode,
      displayName,
      markerColorHex,
      arMode: ar.arMode,
      loadout,
      discoverableNearby: true,
      botCount: gameMode === 'SOLO_PVE' ? 0 : 2
    });
  },
  onJoinRoom: async ({ roomCode, displayName, loadout }) => {
    sound.ensureContext();
    const res = await ar.startSession({
      gameMode: 'FFA_PVP',
      preferCamera: hud.webcamEnabled,
      renderer: render.renderer,
      domOverlayRoot: hudMount
    });
    render.setCameraVideoSource(ar.videoEl, ar.hasLiveCamera);
    if (res?.cameraError) {
      hud.showToast(res.cameraError, 'error');
    }
    if (ar.hasLiveCamera) {
      game.personTracker.init();
    }
    net.send('ROOM_JOIN_REQ', {
      roomCode,
      displayName,
      arMode: ar.arMode,
      loadout
    });
  },
  onScanNearby: () => {
    net.send('DISCOVER_NEARBY_REQ', {});
  },
  onLeaveRoom: () => {
    ar.stopSession();
    render.setCameraVideoSource(null, false);
    net.send('ROOM_LEAVE_REQ', { reason: 'USER_EXIT' });
    net.roomCode = null;
    game.roomState = null;
    hud.showScreen('HOME');
  },
  onAddBot: () => net.send('BOT_ADD_REQ', {}),
  onRemoveBot: () => net.send('BOT_REMOVE_REQ', {}),
  onTeamSelect: (targetTeamId) => net.send('TEAM_SELECT_REQ', { targetTeamId, requestedMarkerColorHex: null }),
  onUpdateLoadout: (requestedLoadout) => {
    game.loadout = requestedLoadout;
    render.setViewmodelLoadout(requestedLoadout);
    if (net.roomCode) {
      net.send('LOADOUT_UPDATE_REQ', { requestedLoadout });
    }
  },
  onUpdateArmoryRules: (armoryRules) => net.send('ARMORY_RULES_UPDATE_REQ', { armoryRules }),
  onStartMatch: () => {
    sound.ensureContext();
    net.send('MATCH_START_REQ', { skipCalibrationIfReady: true });
  },
  onRematch: () => net.send('REMATCH_REQ', {}),
  onWebcamToggle: async (enable) => {
    const active = await ar.toggleDesktopWebcam(enable);
    render.setCameraVideoSource(ar.videoEl, active);
    if (active && game.roomState?.matchConfig?.gameMode !== 'SOLO_PVE') {
      game.personTracker.init();
    }
    if (enable && !active) {
      hud.showToast(ar.lastCameraError || 'Camera unavailable or permission denied', 'error');
    }
  },
  onRecenter: () => {
    const yawOffsetRad = ar.recenter();
    net.send('PLAYER_CALIBRATE_REQ', {
      arMode: ar.arMode,
      rawHeadingRad: ar.rawYawRad,
      eyeHeightM: 1.55,
      setAsRoomOrigin: false
    });
    hud.showToast(`Match-Forward Recentered (${(yawOffsetRad * 57.3).toFixed(0)}°)`);
  },
  onFire: (down) => game.setFiring(down),
  onAdsToggle: () => game.setAds(!game.isAds),
  onDeployGadget: (slot) => game.deployGadget(slot),
  onReload: () => game.triggerReloadOrVent(),
  onUiClick: () => sound.playUiClick(),
  onPauseChanged: (paused) => {
    if (paused) {
      game.setFiring(false);
      ar.exitPointerLock();
    }
  },
  onSettingsChange: ({ musicVol, sfxVol, muted, sensitivity, fovDeg }) => {
    sound.setMusicVolume(musicVol);
    sound.setSfxVolume(sfxVol);
    sound.setMuted(muted);
    ar.lookSensitivity = sensitivity;
    render.setBaseFov(fovDeg);
  }
});

net.onMessage((env) => {
  if (env.type === 'DISCOVER_NEARBY_RES') {
    hud.updateNearbyRooms(env.payload?.nearbyRooms || []);
  }
});

// Canvas & Keyboard Match Controls
let menuMusicStarted = false;
window.addEventListener(
  'pointerdown',
  () => {
    if (!menuMusicStarted) {
      menuMusicStarted = true;
      sound.ensureContext();
      if (hud.screen !== 'MATCH') sound.startMusic('MENU');
    }
  },
  { passive: true }
);

canvasEl.addEventListener('contextmenu', (e) => e.preventDefault());
canvasEl.addEventListener('pointerdown', (e) => {
  if (hud.screen !== 'MATCH' || hud.pauseOpen || hud.settingsOpen || hud.gunsmithOpen) return;
  if (e.button === 0) {
    game.setFiring(true);
    ar.requestPointerLock();
  } else if (e.button === 2) {
    game.setAds(true);
  }
});
window.addEventListener('pointerup', (e) => {
  if (e.button === 0) game.setFiring(false);
  if (e.button === 2) game.setAds(false);
});

window.addEventListener('keydown', (e) => {
  if (hud.screen !== 'MATCH') return;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;

  if (e.code === 'Escape') {
    if (hud.settingsOpen) hud.openSettings(false);
    else if (hud.gunsmithOpen) hud.openGunsmith(false);
    else hud.openPause(!hud.pauseOpen);
    return;
  }
  if (hud.pauseOpen || hud.settingsOpen || hud.gunsmithOpen) return;

  if (e.code === 'Space') {
    e.preventDefault();
    game.setFiring(true);
  } else if (e.code === 'KeyE') {
    game.setAds(!game.isAds);
  } else if (e.code === 'KeyR') {
    game.triggerReloadOrVent();
  } else if (e.code === 'KeyQ') {
    game.deployGadget('EXPLOSIVE');
  } else if (e.code === 'KeyF') {
    game.deployGadget('TACTICAL');
  } else if (e.code === 'KeyC') {
    hud.callbacks.onRecenter?.();
  } else if (e.code === 'Tab') {
    e.preventDefault();
    hud.scoreboardOpen = true;
    hudMount.querySelector('#scoreboard-overlay')?.classList.remove('hidden');
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') game.setFiring(false);
  if (e.code === 'Tab') {
    hud.scoreboardOpen = false;
    hudMount.querySelector('#scoreboard-overlay')?.classList.add('hidden');
  }
});

// Boot Transport & AR Capability Probe
(async () => {
  const [transport, caps] = await Promise.all([net.connect(), ar.probeCapabilities()]);
  const arLabel = caps.webxrSupported
    ? 'WEBXR 6DoF AR READY'
    : caps.isMobile
      ? 'MOBILE CAM + GYRO AR'
      : 'CHROME DESKTOP AR READY';
  hud.setStatusBadges({ transport, arCapability: arLabel, isMobile: caps.isMobile });
  net.send('DISCOVER_NEARBY_REQ', {});

  // Auto-fill ?room=ABCD invite code if present
  const params = new URLSearchParams(location.search);
  const code = params.get('room');
  if (code && /^[A-Za-z]{4}$/.test(code)) {
    const input = document.querySelector('#input-squad-code');
    if (input) input.value = code.toUpperCase();
  }
})();

// Main 60 FPS Loop (WebXR & Standard compatible)
let lastPerf = performance.now();
render.renderer.setAnimationLoop((nowPerf) => {
  const dt = Math.min(0.05, Math.max(0.001, (nowPerf - lastPerf) / 1000));
  lastPerf = nowPerf;
  game.tick(dt, nowPerf / 1000);
});
