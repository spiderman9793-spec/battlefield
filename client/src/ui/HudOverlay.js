import {
  ATTACHMENT_CATALOG,
  ENEMY_ARCHETYPES,
  GADGET_CATALOG,
  SUPPLY_DROP_CATALOG,
  UPGRADE_TIERS,
  WEAPON_CATALOG,
  computeWeaponStats,
  createDefaultLoadout
} from '../shared/catalog.js';

const WEAPON_RARITY = {
  blaster_pulse_rifle: { label: 'UNCOMMON', cls: 'rar-uncommon' },
  blaster_scatter_shotgun: { label: 'EPIC', cls: 'rar-epic' },
  blaster_precision_rail: { label: 'LEGENDARY', cls: 'rar-legendary' },
  blaster_rapid_smg: { label: 'RARE', cls: 'rar-rare' }
};

function weaponSvg(weaponId) {
  if (weaponId === 'blaster_precision_rail') {
    return `<svg viewBox="0 0 180 64" class="gun-svg"><path d="M14 26h146v8H96l-8 10H64l-4 14H42l4-18H18z" fill="#94a3b8"/><rect x="54" y="14" width="38" height="9" rx="2" fill="#e2e8f0"/><rect x="112" y="29" width="46" height="3" fill="#7fe3f2"/></svg>`;
  }
  if (weaponId === 'blaster_scatter_shotgun') {
    return `<svg viewBox="0 0 180 64" class="gun-svg"><path d="M16 28h128v11H96l-10 8H58l-8 12H32l6-16H16z" fill="#94a3b8"/><rect x="88" y="37" width="40" height="7" rx="2" fill="#334155"/><rect x="46" y="19" width="26" height="7" rx="2" fill="#cbd5e1"/></svg>`;
  }
  if (weaponId === 'blaster_rapid_smg') {
    return `<svg viewBox="0 0 180 64" class="gun-svg"><path d="M36 24h92v11H98l-6 18H78l4-18H64l-6 16H42l4-18H36z" fill="#cbd5e1"/><rect x="64" y="15" width="22" height="7" rx="2" fill="#334155"/></svg>`;
  }
  return `<svg viewBox="0 0 180 64" class="gun-svg"><path d="M18 27h128v9H104l-9 18H80l5-18H62l-5 15H41l5-16H18z" fill="#cbd5e1"/><rect x="56" y="16" width="30" height="8" rx="2" fill="#475569"/><rect x="108" y="29" width="36" height="3" fill="#7fe3f2"/></svg>`;
}

export class HudOverlay {
  constructor(rootEl) {
    this.rootEl = rootEl;
    this.callbacks = {};
    this.screen = 'HOME';
    this.gunsmithOpen = false;
    this.scoreboardOpen = false;
    this.pauseOpen = false;
    this.settingsOpen = false;
    this.reducedFlash = localStorage.getItem('ra_reduced_flash') === '1';
    this.webcamEnabled = false;
    this.lBucks = Number(localStorage.getItem('ra_credits') ?? 150);
    this.careerKills = Number(localStorage.getItem('ra_kills') ?? 0);
    this.careerMatches = Number(localStorage.getItem('ra_matches') ?? 0);
    this.audioMuted = localStorage.getItem('ra_muted') === '1';
    this.musicVol = Number(localStorage.getItem('ra_music_vol') ?? 0.35);
    this.sfxVol = Number(localStorage.getItem('ra_sfx_vol') ?? 0.75);
    this.sensitivity = Number(localStorage.getItem('ra_sens') ?? 1.0);
    this.fovDeg = Number(localStorage.getItem('ra_fov') ?? 65);
    this.displayName = localStorage.getItem('ra_name') || 'Vanguard-' + Math.floor(10 + Math.random() * 89);
    this.markerColor = '#7FE3F2';
    this.localLoadout = createDefaultLoadout();
    this.nearbyRooms = [];
    this.roomState = null;
    this.selfId = null;

    this._renderBaseDOM();
    this._bindEvents();
  }

  setCallbacks(cbs) {
    this.callbacks = cbs;
  }

  _renderBaseDOM() {
    this.rootEl.innerHTML = `
      <div id="hud-overlay-root" class="hud-root">
        <div id="flash-overlay" class="flash-overlay"></div>
        <div id="damage-vignette" class="damage-vignette"></div>
        <div id="respawn-overlay" class="respawn-overlay hidden">
          <div class="respawn-card">
            <div class="respawn-title">SYSTEMS OFFLINE</div>
            <div class="respawn-sub">RECONSTRUCTING RIG...</div>
          </div>
        </div>

        <div id="toast-stack" class="toast-stack"></div>
        <div id="wave-banner" class="wave-banner hidden"></div>
        <div id="streak-banner" class="streak-banner hidden"></div>
        <div id="floating-layer" class="floating-layer"></div>
        <div id="edge-indicators" class="floating-layer"></div>
        <div id="tag-card-stack" class="tag-card-stack"></div>

        <!-- MINIMAL REAL ARENA HOME SCREEN -->
        <section id="screen-home" class="modal-screen">
          <div class="home-shell">
            <header class="lwar-navbar">
              <div class="lwar-brand">
                <div class="lwar-icon">⌖</div>
                <span class="lwar-title">REAL <b>ARENA</b></span>
              </div>
              <div class="lwar-nav-pills">
                <span id="transport-badge" class="nav-status-pill">CONNECTING</span>
                <span id="ar-cap-badge" class="nav-status-pill muted">AR READY</span>
                <span id="home-lbucks-badge" class="lbucks-pill" title="Career Earnings &amp; Eliminations">⚡ ${this.lBucks} A-CREDITS</span>
                <button id="btn-open-settings-home" class="btn btn-ghost btn-sm" title="Audio &amp; Controls">⚙</button>
                <button id="btn-open-gunsmith-home" class="btn btn-teal btn-sm">GUNS / ARMORY</button>
              </div>
            </header>

            <div class="lwar-hero">
              <div>
                <h1 class="hero-display">PLAY IN YOUR <span>REAL ROOM.</span></h1>
                <p class="hero-sub">Point your phone at real opponents or battle AR quadcopter drones. No vests, no arena, just Chrome.</p>
              </div>
              <div class="hero-profile-strip">
                <input id="input-callsign" type="text" maxlength="20" value="${this.displayName}" placeholder="Callsign" />
                <input id="input-color" type="color" value="${this.markerColor}" title="Team/Marker Color" />
                <label class="min-toggle"><input id="toggle-webcam" type="checkbox" /><span>AR Cam</span></label>
                <label class="min-toggle"><input id="toggle-reduced-flash" type="checkbox" ${this.reducedFlash ? 'checked' : ''} /><span>Safe Flash</span></label>
              </div>
            </div>

            <div class="mode-cards">
              <button class="mode-card mode-solo" data-create-mode="SOLO_PVE">
                <div class="mode-badge badge-amber">SOLO • 1P</div>
                <h3>SOLO DRONES</h3>
                <p>Waves of quadcopters &amp; bosses invade your room.</p>
              </button>
              <button class="mode-card mode-ffa" data-create-mode="FFA_PVP">
                <div class="mode-badge badge-red">2–4 PLAYERS</div>
                <h3>FREE FOR ALL</h3>
                <p>Real-human camera target lock &amp; face-to-face laser tag.</p>
              </button>
              <button class="mode-card mode-teams" data-create-mode="TEAMS_PVP">
                <div class="mode-badge badge-indigo">3v3 SQUADS</div>
                <h3>TEAM BATTLE</h3>
                <p>Two squads in one room with gadgets &amp; Supply Drops.</p>
              </button>
            </div>

            <div class="lwar-bottom-row">
              <div class="panel minimal-panel">
                <div class="panel-head-min">
                  <span>JOIN SQUAD CODE</span>
                  <button id="btn-scan-nearby" class="btn-link">↻ SCAN NEARBY</button>
                </div>
                <div class="join-box">
                  <input id="input-squad-code" type="text" maxlength="4" placeholder="ABCD" />
                  <button id="btn-join-code" class="btn btn-teal">JOIN</button>
                </div>
                <div id="nearby-list" class="nearby-list">
                  <div class="empty-note">Tap Scan to find rooms on your Wi-Fi or share your 4-letter code.</div>
                </div>
              </div>

              <div class="panel minimal-panel loadout-card-min">
                <div class="panel-head-min">
                  <span>EQUIPPED BLASTER</span>
                  <span id="home-rarity-pill" class="rarity-pill rar-uncommon">UNCOMMON</span>
                </div>
                <div id="home-gun-preview" class="home-gun-preview"></div>
                <div class="armory-cta">
                  <div>
                    <div class="armory-cta-title" id="home-weapon-label">GEPARD Pulse Rifle</div>
                    <div class="armory-cta-sub" id="home-gadget-label">Frag Grenade • Cooldown Device</div>
                  </div>
                  <button id="btn-open-gunsmith-quick" class="btn btn-ghost btn-sm">CUSTOMIZE</button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- LOBBY SCREEN -->
        <section id="screen-lobby" class="modal-screen hidden">
          <div class="lobby-shell">
            <header class="lwar-navbar">
              <div>
                <div class="lobby-mode-tag" id="lobby-mode-tag">FREE FOR ALL</div>
                <h2 style="margin:2px 0 0">SQUAD CODE <span id="lobby-code" class="code-pill">ABCD</span></h2>
              </div>
              <div class="lobby-actions">
                <button id="btn-copy-invite" class="btn btn-ghost btn-sm">COPY LINK</button>
                <button id="btn-open-gunsmith-lobby" class="btn btn-ghost btn-sm">GUNSMITH</button>
                <button id="btn-leave-lobby" class="btn btn-danger btn-sm">EXIT</button>
              </div>
            </header>

            <div class="lobby-grid">
              <div class="panel minimal-panel">
                <div class="panel-head-min">
                  <span>SQUAD ROSTER</span>
                  <div id="bot-controls" class="bot-controls">
                    <button id="btn-add-bot" class="btn btn-ghost btn-sm">+ AI BOT</button>
                    <button id="btn-rem-bot" class="btn btn-ghost btn-sm">− BOT</button>
                  </div>
                </div>
                <div id="lobby-roster" class="roster-list"></div>
                <div id="team-switch-bar" class="team-switch-bar hidden">
                  <button id="btn-join-alpha" class="btn btn-alpha">ALPHA</button>
                  <button id="btn-join-bravo" class="btn btn-bravo">BRAVO</button>
                </div>
              </div>

              <div class="panel minimal-panel">
                <div class="panel-head-min"><span>MATCH RULES</span></div>
                <div class="form-row">
                  <label>Armory Preset
                    <select id="select-armory-preset">
                      <option value="STANDARD_OPEN">Standard Open (Gunsmith On)</option>
                      <option value="BALANCED_TIER_CAP">Balanced Tier Cap (T1 Max)</option>
                      <option value="NO_UPGRADES">Attachments Only</option>
                      <option value="STOCK_ONLY">Even Footing (Stock Parity)</option>
                    </select>
                  </label>
                </div>
                <div class="toggles-row">
                  <label class="min-toggle"><input id="rule-explosives" type="checkbox" checked /><span>Grenades</span></label>
                  <label class="min-toggle"><input id="rule-tacticals" type="checkbox" checked /><span>Field Kit</span></label>
                </div>
                <div class="lobby-start-box">
                  <button id="btn-start-match" class="btn btn-go btn-lg">PLAY NOW</button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- ULTRA-MINIMAL IN-MATCH LIGHT WARS AR HUD (Matching Official Screenshots) -->
        <section id="screen-match" class="match-hud hidden">
          <div class="hud-top-bar">
            <!-- Top-Left: Circular Pause || + Timer + Slim Vertical White Health Bar -->
            <div class="hud-top-left">
              <div class="lwar-hp-col">
                <div class="lwar-pause-row">
                  <button id="btn-hud-exit" class="hud-pause-btn" title="Exit Match">||</button>
                  <span id="hud-timer" class="lwar-timer">05:00</span>
                </div>
                <div class="lwar-vbar-wrap">
                  <b id="val-hp" class="lwar-hp-num">500</b>
                  <div class="lwar-vbar-track"><div id="bar-hp" class="lwar-vbar-fill" style="height:100%"></div></div>
                </div>
                <div id="buff-pills" class="buff-pills"></div>
              </div>
            </div>

            <!-- Top-Center: Single Minimal Wave / Mode Pill + Boss Bar -->
            <div class="hud-top-center">
              <div class="lwar-wave-pill" id="hud-mode-chip">WAVE 1</div>
              <div class="lwar-sub-pill hidden" id="hud-lives-chip">♥ 3</div>
              <div class="lwar-sub-pill hidden" id="hud-team-score-chip">
                <span class="txt-alpha">0</span> : <span class="txt-bravo">0</span>
              </div>
              <div class="lwar-sub-pill hidden" id="hud-cv-status">🎯 SCAN</div>
              <div id="hud-boss-bar" class="boss-bar hidden">
                <div class="boss-label" id="boss-label">BOSS</div>
                <div class="boss-track"><div id="boss-fill" class="boss-fill"></div></div>
              </div>
            </div>

            <!-- Top-Right: Compact Radar + Minimal Icon Buttons -->
            <div class="hud-top-right">
              <canvas id="ar-radar" class="ar-radar" width="96" height="96"></canvas>
              <div class="hud-icon-col">
                <button id="btn-hud-cam" class="hud-circle-sm" title="Toggle Rear Camera" aria-label="Camera">
                  <svg viewBox="0 0 24 24" class="hud-svg"><path d="M4 7h3l2-2h6l2 2h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="13" r="3.5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>
                </button>
                <button id="btn-hud-recenter" class="hud-circle-sm" title="Recenter (C)" aria-label="Recenter">
                  <svg viewBox="0 0 24 24" class="hud-svg"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>
                </button>
                <button id="btn-hud-board" class="hud-circle-sm" title="Standings (Tab)" aria-label="Standings">
                  <svg viewBox="0 0 24 24" class="hud-svg"><path d="M4 7h16M4 12h16M4 17h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
                </button>
                <button id="btn-hud-audio" class="hud-circle-sm" title="Mute / Unmute Audio" aria-label="Audio">
                  <svg viewBox="0 0 24 24" class="hud-svg"><path d="M11 5L6 9H2v6h4l5 4V5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
                </button>
              </div>
            </div>
          </div>

          <!-- Center Minimal Reticle + Directional Damage Arc -->
          <div id="crosshair-wrap" class="crosshair-wrap">
            <div id="dir-damage-arc" class="dir-damage-arc"></div>
            <div class="ads-ring"></div>
            <div class="tick tick-t"></div>
            <div class="tick tick-r"></div>
            <div class="tick tick-b"></div>
            <div class="tick tick-l"></div>
            <div class="center-dot"></div>
            <div id="hit-marker" class="hit-marker"></div>
          </div>

          <div id="no-ammo-alert" class="no-ammo-alert hidden">NO AMMO</div>
          <div id="hud-overheat-badge" class="overheat-pill hidden">OVERHEATED</div>

          <!-- Right-Edge Slim Vertical Segmented Ammo Rail -->
          <div class="lwar-ammo-rail">
            <div id="val-ammo-rail" class="lwar-ammo-count">30 / 30</div>
            <div class="lwar-ammo-track"><div id="bar-ammo-rail" class="lwar-ammo-fill" style="height:100%"></div></div>
          </div>

          <!-- Supply Drop Claim Ring -->
          <div id="drop-claim-ring" class="drop-claim-ring hidden">
            <div class="drop-claim-label" id="drop-claim-label">CLAIMING DROP...</div>
            <div class="drop-claim-bar"><div id="drop-claim-fill" class="drop-claim-fill"></div></div>
          </div>

          <!-- Bottom Minimal Translucent SVG Ring Controls -->
          <div class="hud-bottom-bar">
            <div class="lwar-thumb-col">
              <div class="lwar-gadget-row">
                <button id="btn-touch-exp" class="hud-circle-sm gadget-circle" title="Explosive [Q]" aria-label="Frag Grenade">
                  <svg viewBox="0 0 24 24" class="hud-svg"><rect x="9" y="3" width="6" height="3" rx="1" fill="none" stroke="currentColor" stroke-width="1.7"/><ellipse cx="12" cy="14" rx="5.5" ry="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7 12h10M7 16h10" stroke="currentColor" stroke-width="1.3"/></svg>
                  <span id="lbl-exp" class="badge-count">1</span>
                </button>
                <button id="btn-touch-tac" class="hud-circle-sm gadget-circle" title="Tactical [F]" aria-label="Tactical Gadget">
                  <svg viewBox="0 0 24 24" class="hud-svg"><path d="M12 2v20M4.9 6l14.2 12M19.1 6L4.9 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
                  <span id="lbl-tac" class="badge-count">1</span>
                </button>
              </div>
              <button id="btn-touch-ads" class="lwar-ring-btn aim-btn" title="Aim / ADS (RMB / E)" aria-label="Aim">
                <svg viewBox="0 0 36 36" class="ring-svg"><circle cx="18" cy="18" r="10" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M18 3v6M18 27v6M3 18h6M27 18h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="18" cy="18" r="2.2" fill="currentColor"/></svg>
              </button>
            </div>

            <div class="lwar-thumb-col right">
              <div class="lwar-reload-row">
                <span id="val-heat" class="heat-chip">0%</span>
                <button id="btn-touch-reload" class="hud-circle-sm" title="Reload / Vent [R]" aria-label="Reload">
                  <svg viewBox="0 0 24 24" class="hud-svg"><path d="M20 12a8 8 0 1 1-2.34-5.66L20 8.5M20 4v4.5h-4.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </button>
              </div>
              <button id="btn-touch-fire" class="lwar-ring-btn fire-btn" title="Fire (LMB / Space)" aria-label="Fire">
                <svg viewBox="0 0 36 36" class="ring-svg"><path d="M18 4l3.5 9.5L31 14l-7 6.2L26 30l-8-5-8 5 2-9.8-7-6.2 9.5-.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="18" cy="18" r="3" fill="currentColor"/></svg>
              </button>
            </div>
          </div>

          <!-- Scoreboard Drawer -->
          <div id="scoreboard-overlay" class="scoreboard-overlay hidden">
            <div class="scoreboard-card">
              <h3>STANDINGS</h3>
              <table class="standings-table">
                <thead><tr><th>#</th><th>OPERATIVE</th><th>K</th><th>D</th><th>A</th><th>ACC</th><th>SCORE</th></tr></thead>
                <tbody id="scoreboard-body"></tbody>
              </table>
            </div>
          </div>
        </section>

        <!-- GUNSMITH ARMORY MODAL (Clean Navy Cards + Rarity Badges) -->
        <section id="modal-gunsmith" class="modal-screen hidden">
          <div class="gunsmith-shell">
            <header class="lwar-navbar">
              <h2 style="margin:0">ARMORY &amp; GUNSMITH</h2>
              <button id="btn-close-gunsmith" class="btn btn-go btn-sm">✓ DONE</button>
            </header>
            <div class="gunsmith-grid">
              <div class="panel minimal-panel">
                <div class="panel-head-min"><span>PRIMARY BLASTER</span></div>
                <div id="gs-weapons" class="gs-weapon-list"></div>

                <div class="panel-head-min" style="margin-top:12px"><span>FIELD KIT</span></div>
                <div class="form-row">
                  <label>Grenade [Q]
                    <select id="gs-explosive">
                      <option value="frag_grenade">Frag Grenade</option>
                      <option value="micro_rocket">Micro Rocket</option>
                    </select>
                  </label>
                  <label>Tactical [F]
                    <select id="gs-tactical">
                      <option value="cooldown_device">Cooldown Device</option>
                      <option value="flash_bang">Flash Bang</option>
                    </select>
                  </label>
                </div>
              </div>

              <div class="panel minimal-panel">
                <div class="panel-head-min"><span>ATTACHMENTS</span></div>
                <div id="gs-attachments" class="gs-slots"></div>
              </div>

              <div class="panel minimal-panel">
                <div class="panel-head-min"><span>UPGRADES &amp; STATS</span></div>
                <div id="gs-upgrades" class="gs-upgrades"></div>
                <div class="panel-head-min" style="margin-top:12px"><span>TELEMETRY</span></div>
                <div id="gs-stats-preview" class="gs-stats"></div>
              </div>
            </div>
          </div>
        </section>

        <!-- PAUSE MENU MODAL -->
        <section id="modal-pause" class="modal-screen hidden">
          <div class="pause-shell">
            <div class="podium-banner">MATCH PAUSED</div>
            <h2 style="margin:6px 0 14px">TACTICAL MENU</h2>
            <div class="pause-btn-col">
              <button id="btn-pause-resume" class="btn btn-go btn-lg">RESUME MATCH</button>
              <button id="btn-pause-settings" class="btn btn-teal">⚙ AUDIO &amp; CONTROLS</button>
              <button id="btn-pause-armory" class="btn btn-ghost">GUNS / ARMORY</button>
              <button id="btn-pause-exit" class="btn btn-danger">EXIT TO LOBBY</button>
            </div>
          </div>
        </section>

        <!-- SETTINGS MODAL -->
        <section id="modal-settings" class="modal-screen hidden">
          <div class="settings-shell">
            <header class="lwar-navbar">
              <h2 style="margin:0">AUDIO &amp; GAMEPLAY SETTINGS</h2>
              <button id="btn-close-settings" class="btn btn-go btn-sm">✓ SAVE</button>
            </header>
            <div class="settings-list">
              <div class="setting-row">
                <label>Music Volume <b id="lbl-music-vol">${Math.round(this.musicVol * 100)}%</b></label>
                <input id="rng-music-vol" type="range" min="0" max="100" value="${Math.round(this.musicVol * 100)}" />
              </div>
              <div class="setting-row">
                <label>SFX Volume <b id="lbl-sfx-vol">${Math.round(this.sfxVol * 100)}%</b></label>
                <input id="rng-sfx-vol" type="range" min="0" max="100" value="${Math.round(this.sfxVol * 100)}" />
              </div>
              <div class="setting-row">
                <label>Aim Sensitivity <b id="lbl-sens">${this.sensitivity.toFixed(1)}×</b></label>
                <input id="rng-sens" type="range" min="4" max="22" value="${Math.round(this.sensitivity * 10)}" />
              </div>
              <div class="setting-row">
                <label>Camera FOV <b id="lbl-fov">${this.fovDeg}°</b></label>
                <input id="rng-fov" type="range" min="55" max="85" value="${this.fovDeg}" />
              </div>
              <div class="toggles-row" style="margin-top:8px">
                <label class="min-toggle"><input id="chk-mute-all" type="checkbox" ${this.audioMuted ? 'checked' : ''} /><span>Mute All Audio</span></label>
                <label class="min-toggle"><input id="chk-safe-flash" type="checkbox" ${this.reducedFlash ? 'checked' : ''} /><span>Reduced Optical Flash</span></label>
              </div>
            </div>
          </div>
        </section>

        <!-- TOP 3 PODIUM END-OF-MATCH MODAL -->
        <section id="modal-podium" class="modal-screen hidden">
          <div class="podium-shell">
            <div class="podium-banner" id="podium-reason">MATCH COMPLETE</div>
            <h2>TOP 3 PODIUM</h2>
            <div id="podium-reward" class="podium-reward hidden"></div>
            <div id="podium-cards" class="podium-cards"></div>
            <table class="standings-table" style="margin-top:14px">
              <thead><tr><th>#</th><th>OPERATIVE</th><th>K</th><th>D</th><th>A</th><th>ACC</th><th>SCORE</th></tr></thead>
              <tbody id="podium-table-body"></tbody>
            </table>
            <div class="podium-actions">
              <button id="btn-podium-rematch" class="btn btn-go btn-lg">PLAY AGAIN</button>
              <button id="btn-podium-gunsmith" class="btn btn-teal">ARMORY</button>
              <button id="btn-podium-leave" class="btn btn-ghost">HOME</button>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  _bindEvents() {
    const q = (sel) => this.rootEl.querySelector(sel);

    q('#input-callsign').addEventListener('input', (e) => {
      this.displayName = e.target.value.trim() || 'Operative';
      localStorage.setItem('ra_name', this.displayName);
    });
    q('#input-color').addEventListener('input', (e) => {
      this.markerColor = e.target.value;
    });
    q('#toggle-webcam').addEventListener('change', (e) => {
      this.webcamEnabled = e.target.checked;
      this.callbacks.onWebcamToggle?.(this.webcamEnabled);
    });
    q('#toggle-reduced-flash').addEventListener('change', (e) => {
      this.reducedFlash = e.target.checked;
      localStorage.setItem('ra_reduced_flash', this.reducedFlash ? '1' : '0');
      const chk = q('#chk-safe-flash');
      if (chk) chk.checked = this.reducedFlash;
    });

    q('#btn-open-settings-home').addEventListener('click', () => {
      this.callbacks.onUiClick?.();
      this.openSettings(true);
    });
    q('#btn-close-settings').addEventListener('click', () => {
      this.callbacks.onUiClick?.();
      this.openSettings(false);
    });
    q('#btn-pause-resume').addEventListener('click', () => {
      this.callbacks.onUiClick?.();
      this.openPause(false);
    });
    q('#btn-pause-settings').addEventListener('click', () => {
      this.callbacks.onUiClick?.();
      this.openSettings(true);
    });
    q('#btn-pause-armory').addEventListener('click', () => {
      this.callbacks.onUiClick?.();
      this.openPause(false);
      this.openGunsmith(true);
    });
    q('#btn-pause-exit').addEventListener('click', () => {
      this.callbacks.onUiClick?.();
      this.openPause(false);
      this.callbacks.onLeaveRoom?.();
    });

    const pushSettings = () => {
      this.musicVol = Number(q('#rng-music-vol').value) / 100;
      this.sfxVol = Number(q('#rng-sfx-vol').value) / 100;
      this.sensitivity = Number(q('#rng-sens').value) / 10;
      this.fovDeg = Number(q('#rng-fov').value);
      this.audioMuted = q('#chk-mute-all').checked;
      this.reducedFlash = q('#chk-safe-flash').checked;
      localStorage.setItem('ra_reduced_flash', this.reducedFlash ? '1' : '0');
      localStorage.setItem('ra_sens', String(this.sensitivity));
      localStorage.setItem('ra_fov', String(this.fovDeg));
      q('#toggle-reduced-flash').checked = this.reducedFlash;

      q('#lbl-music-vol').textContent = `${Math.round(this.musicVol * 100)}%`;
      q('#lbl-sfx-vol').textContent = `${Math.round(this.sfxVol * 100)}%`;
      q('#lbl-sens').textContent = `${this.sensitivity.toFixed(1)}×`;
      q('#lbl-fov').textContent = `${this.fovDeg}°`;

      this._syncAudioIcon();
      this.callbacks.onSettingsChange?.({
        musicVol: this.musicVol,
        sfxVol: this.sfxVol,
        muted: this.audioMuted,
        sensitivity: this.sensitivity,
        fovDeg: this.fovDeg
      });
    };

    q('#rng-music-vol').addEventListener('input', pushSettings);
    q('#rng-sfx-vol').addEventListener('input', pushSettings);
    q('#rng-sens').addEventListener('input', pushSettings);
    q('#rng-fov').addEventListener('input', pushSettings);
    q('#chk-mute-all').addEventListener('change', pushSettings);
    q('#chk-safe-flash').addEventListener('change', pushSettings);

    q('#btn-hud-audio').addEventListener('click', (e) => {
      e.stopPropagation();
      this.audioMuted = !this.audioMuted;
      q('#chk-mute-all').checked = this.audioMuted;
      this._syncAudioIcon();
      this.callbacks.onSettingsChange?.({
        musicVol: this.musicVol,
        sfxVol: this.sfxVol,
        muted: this.audioMuted,
        sensitivity: this.sensitivity,
        fovDeg: this.fovDeg
      });
    });
    this._syncAudioIcon();

    for (const btn of this.rootEl.querySelectorAll('[data-create-mode]')) {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-create-mode');
        this.callbacks.onCreateRoom?.({
          gameMode: mode,
          displayName: this.displayName,
          markerColorHex: this.markerColor,
          loadout: this.localLoadout,
          preferCamera: this.webcamEnabled
        });
      });
    }

    q('#btn-join-code').addEventListener('click', () => {
      const code = q('#input-squad-code').value.trim().toUpperCase();
      if (code.length === 4) {
        this.callbacks.onJoinRoom?.({
          roomCode: code,
          displayName: this.displayName,
          loadout: this.localLoadout
        });
      } else {
        this.showToast('Enter a 4-letter squad code (e.g. ABCD)', 'error');
      }
    });

    q('#btn-scan-nearby').addEventListener('click', () => this.callbacks.onScanNearby?.());
    q('#btn-open-gunsmith-home').addEventListener('click', () => this.openGunsmith(true));
    q('#btn-open-gunsmith-quick').addEventListener('click', () => this.openGunsmith(true));
    q('#btn-open-gunsmith-lobby').addEventListener('click', () => this.openGunsmith(true));
    q('#btn-close-gunsmith').addEventListener('click', () => this.openGunsmith(false));

    q('#btn-copy-invite').addEventListener('click', () => {
      const code = this.roomState?.roomCode || '';
      const url = `${location.origin}?room=${code}`;
      navigator.clipboard?.writeText(url).catch(() => {});
      this.showToast(`Invite copied: ${url}`);
    });

    q('#btn-leave-lobby').addEventListener('click', () => this.callbacks.onLeaveRoom?.());
    q('#btn-add-bot').addEventListener('click', () => this.callbacks.onAddBot?.());
    q('#btn-rem-bot').addEventListener('click', () => this.callbacks.onRemoveBot?.());
    q('#btn-join-alpha').addEventListener('click', () => this.callbacks.onTeamSelect?.('TEAM_ALPHA'));
    q('#btn-join-bravo').addEventListener('click', () => this.callbacks.onTeamSelect?.('TEAM_BRAVO'));

    const pushRules = () => {
      this.callbacks.onUpdateArmoryRules?.({
        rulePreset: q('#select-armory-preset').value,
        allowExplosives: q('#rule-explosives').checked,
        allowTacticalGadgets: q('#rule-tacticals').checked
      });
    };
    q('#select-armory-preset').addEventListener('change', pushRules);
    q('#rule-explosives').addEventListener('change', pushRules);
    q('#rule-tacticals').addEventListener('change', pushRules);
    q('#btn-start-match').addEventListener('click', () => this.callbacks.onStartMatch?.());

    q('#btn-hud-cam').addEventListener('click', () => {
      this.webcamEnabled = !this.webcamEnabled;
      q('#toggle-webcam').checked = this.webcamEnabled;
      this.callbacks.onWebcamToggle?.(this.webcamEnabled);
    });
    q('#btn-hud-recenter').addEventListener('click', () => this.callbacks.onRecenter?.());
    q('#btn-hud-board').addEventListener('click', () => {
      this.scoreboardOpen = !this.scoreboardOpen;
      q('#scoreboard-overlay').classList.toggle('hidden', !this.scoreboardOpen);
    });
    q('#btn-hud-exit').addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onUiClick?.();
      this.openPause(!this.pauseOpen);
    });

    const fireBtn = q('#btn-touch-fire');
    fireBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.callbacks.onFire?.(true);
    });
    window.addEventListener('pointerup', () => this.callbacks.onFire?.(false));

    q('#btn-touch-ads').addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.callbacks.onAdsToggle?.();
    });
    q('#btn-touch-exp').addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onDeployGadget?.('EXPLOSIVE');
    });
    q('#btn-touch-tac').addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onDeployGadget?.('TACTICAL');
    });
    q('#btn-touch-reload').addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onReload?.();
    });

    q('#btn-podium-rematch').addEventListener('click', () => {
      q('#modal-podium').classList.add('hidden');
      this.callbacks.onRematch?.();
    });
    q('#btn-podium-gunsmith').addEventListener('click', () => {
      q('#modal-podium').classList.add('hidden');
      this.openGunsmith(true);
    });
    q('#btn-podium-leave').addEventListener('click', () => {
      q('#modal-podium').classList.add('hidden');
      this.callbacks.onLeaveRoom?.();
    });

    this._renderGunsmith();
    this._updateHomeLoadoutSummary();
  }

  setStatusBadges({ transport, arCapability, isMobile }) {
    if (transport) {
      this.rootEl.querySelector('#transport-badge').textContent =
        transport === 'WSS' ? '● ONLINE' : '● LOCAL AR';
    }
    if (arCapability) {
      this.rootEl.querySelector('#ar-cap-badge').textContent = arCapability;
    }
    if (isMobile) {
      this.webcamEnabled = true;
      const cb = this.rootEl.querySelector('#toggle-webcam');
      if (cb) cb.checked = true;
    }
  }

  updateNearbyRooms(rooms) {
    this.nearbyRooms = rooms || [];
    const list = this.rootEl.querySelector('#nearby-list');
    if (this.nearbyRooms.length === 0) {
      list.innerHTML = `<div class="empty-note">No nearby squads active. Tap a mode above to host.</div>`;
      return;
    }
    list.innerHTML = this.nearbyRooms
      .map(
        (r) => `
      <div class="nearby-item">
        <div>
          <b>${r.roomCode}</b> • ${r.hostDisplayName} (${r.gameMode})
          <div class="nearby-sub">${r.playerCount}/${r.maxPlayers} players • ${r.rulePreset}</div>
        </div>
        <button class="btn btn-teal btn-sm" data-join-nearby="${r.roomCode}">JOIN</button>
      </div>`
      )
      .join('');
    for (const b of list.querySelectorAll('[data-join-nearby]')) {
      b.addEventListener('click', () => {
        this.callbacks.onJoinRoom?.({
          roomCode: b.getAttribute('data-join-nearby'),
          displayName: this.displayName,
          loadout: this.localLoadout
        });
      });
    }
  }

  showScreen(screenName) {
    this.screen = screenName;
    this.rootEl.querySelector('#screen-home').classList.toggle('hidden', screenName !== 'HOME');
    this.rootEl.querySelector('#screen-lobby').classList.toggle('hidden', screenName !== 'LOBBY');
    this.rootEl.querySelector('#screen-match').classList.toggle('hidden', screenName !== 'MATCH');
    if (screenName !== 'MATCH') {
      this.rootEl.querySelector('#modal-podium').classList.add('hidden');
      this.rootEl.querySelector('#modal-pause').classList.add('hidden');
      this.pauseOpen = false;
      this.rootEl.querySelector('#scoreboard-overlay').classList.add('hidden');
      this.rootEl.querySelector('#floating-layer').innerHTML = '';
      this.rootEl.querySelector('#edge-indicators').innerHTML = '';
      this.rootEl.querySelector('#tag-card-stack').innerHTML = '';
      this.rootEl.querySelector('#wave-banner').classList.add('hidden');
      this.rootEl.querySelector('#streak-banner').classList.add('hidden');
      this.scoreboardOpen = false;
    }
  }

  openPause(open) {
    this.pauseOpen = !!open;
    this.rootEl.querySelector('#modal-pause').classList.toggle('hidden', !this.pauseOpen);
    this.callbacks.onPauseChanged?.(this.pauseOpen);
  }

  openSettings(open) {
    this.settingsOpen = !!open;
    this.rootEl.querySelector('#modal-settings').classList.toggle('hidden', !this.settingsOpen);
  }

  _syncAudioIcon() {
    const btn = this.rootEl.querySelector('#btn-hud-audio');
    if (btn) btn.classList.toggle('cam-off-alert', this.audioMuted);
  }

  awardLBucks(bucksDelta = 0, killsDelta = 0, matchesDelta = 0) {
    this.lBucks += bucksDelta;
    this.careerKills += killsDelta;
    this.careerMatches += matchesDelta;
    localStorage.setItem('ra_credits', String(this.lBucks));
    localStorage.setItem('ra_kills', String(this.careerKills));
    localStorage.setItem('ra_matches', String(this.careerMatches));
    const badge = this.rootEl.querySelector('#home-lbucks-badge');
    if (badge) badge.textContent = `⚡ ${this.lBucks} A-CREDITS`;
  }

  showStreakBanner(text, streakCount) {
    const el = this.rootEl.querySelector('#streak-banner');
    if (!el) return;
    el.textContent = `🔥 ${text} (${streakCount} STREAK)`;
    el.className = 'streak-banner active';
    clearTimeout(this._streakTimer);
    this._streakTimer = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  showDirectionalDamage(attackerPos, playerPos, playerYawRad) {
    const arc = this.rootEl.querySelector('#dir-damage-arc');
    if (!arc || !attackerPos || !playerPos) return;
    const dx = attackerPos[0] - playerPos.x;
    const dz = attackerPos[2] - playerPos.z;
    const worldAngle = Math.atan2(dx, -dz);
    const relDeg = ((worldAngle - (playerYawRad || 0)) * 180) / Math.PI;
    arc.style.setProperty('--arc-deg', `${relDeg.toFixed(0)}deg`);
    arc.classList.add('active');
    clearTimeout(this._arcTimer);
    this._arcTimer = setTimeout(() => arc.classList.remove('active'), 480);
  }

  onRoomUpdated(roomState, selfId) {
    this.roomState = roomState;
    this.selfId = selfId;
    if (!roomState) {
      this.showScreen('HOME');
      return;
    }

    if (roomState.phase === 'LOBBY') {
      this.showScreen('LOBBY');
      this.rootEl.querySelector('#lobby-code').textContent = roomState.roomCode;
      this.rootEl.querySelector('#lobby-mode-tag').textContent = roomState.matchConfig.gameMode.replace('_', ' ');

      const isSolo = roomState.matchConfig.gameMode === 'SOLO_PVE';
      const isTeams = roomState.matchConfig.gameMode === 'TEAMS_PVP';
      this.rootEl.querySelector('#bot-controls').classList.toggle('hidden', isSolo);
      this.rootEl.querySelector('#team-switch-bar').classList.toggle('hidden', !isTeams);

      const me = roomState.players.find((p) => p.playerId === selfId);
      const isHost = !!me?.isHost;
      this.rootEl.querySelector('#btn-start-match').disabled = !isHost;
      this.rootEl.querySelector('#select-armory-preset').disabled = !isHost;
      this.rootEl.querySelector('#rule-explosives').disabled = !isHost;
      this.rootEl.querySelector('#rule-tacticals').disabled = !isHost;

      this.rootEl.querySelector('#lobby-roster').innerHTML = roomState.players
        .map(
          (p) => `
        <div class="roster-item">
          <span class="color-dot" style="background:${p.markerColorHex}"></span>
          <div class="roster-name">
            <b>${p.displayName}</b> ${p.isHost ? '<span class="tag-host">HOST</span>' : ''} ${p.isBot ? '<span class="tag-bot">BOT</span>' : ''}
            <div class="roster-sub">${WEAPON_CATALOG[p.loadout.primaryWeaponId]?.displayName || p.loadout.primaryWeaponId}</div>
          </div>
          <span class="roster-team">${p.teamId === 'NONE' ? 'READY' : p.teamId.replace('TEAM_', '')}</span>
        </div>`
        )
        .join('');
    } else if (roomState.phase === 'ACTIVE') {
      this.showScreen('MATCH');
    }
  }

  onPhaseChanged(payload) {
    if (payload.newPhase === 'ACTIVE') {
      this.showScreen('MATCH');
      this.rootEl.querySelector('#modal-podium').classList.add('hidden');
    }
  }

  onLoadoutAck(payload) {
    this.localLoadout = payload.acceptedLoadout;
    this._renderGunsmith();
    this._updateHomeLoadoutSummary();
  }

  _updateHomeLoadoutSummary() {
    const wId = this.localLoadout.primaryWeaponId;
    const w = WEAPON_CATALOG[wId];
    const rar = WEAPON_RARITY[wId] || { label: 'COMMON', cls: 'rar-common' };
    const e = GADGET_CATALOG[this.localLoadout.explosiveGadgetId]?.displayName || 'None';
    const t = GADGET_CATALOG[this.localLoadout.tacticalGadgetId]?.displayName || 'None';
    this.rootEl.querySelector('#home-weapon-label').textContent = w?.displayName || 'GEPARD Pulse Rifle';
    this.rootEl.querySelector('#home-gadget-label').textContent = `${e} • ${t}`;
    const pill = this.rootEl.querySelector('#home-rarity-pill');
    if (pill) {
      pill.textContent = rar.label;
      pill.className = `rarity-pill ${rar.cls}`;
    }
    const prev = this.rootEl.querySelector('#home-gun-preview');
    if (prev) prev.innerHTML = weaponSvg(wId);
  }

  openGunsmith(open) {
    this.gunsmithOpen = open;
    this.rootEl.querySelector('#modal-gunsmith').classList.toggle('hidden', !open);
    if (open) {
      this._renderGunsmith();
    } else {
      this.callbacks.onUpdateLoadout?.(this.localLoadout);
      this._updateHomeLoadoutSummary();
    }
  }

  _renderGunsmith() {
    const gsWeapons = this.rootEl.querySelector('#gs-weapons');
    const gsAtts = this.rootEl.querySelector('#gs-attachments');
    const gsUpg = this.rootEl.querySelector('#gs-upgrades');
    const gsStats = this.rootEl.querySelector('#gs-stats-preview');

    gsWeapons.innerHTML = Object.values(WEAPON_CATALOG)
      .map((w) => {
        const rar = WEAPON_RARITY[w.weaponId] || { label: 'COMMON', cls: 'rar-common' };
        return `
      <button class="gs-weapon-btn ${this.localLoadout.primaryWeaponId === w.weaponId ? 'active' : ''}" data-gs-weapon="${w.weaponId}">
        <div class="gs-w-row">
          <div>
            <div class="gs-w-name">${w.displayName}</div>
            <span class="rarity-pill ${rar.cls}">${rar.label}</span>
          </div>
          ${weaponSvg(w.weaponId)}
        </div>
      </button>`;
      })
      .join('');
    for (const b of gsWeapons.querySelectorAll('[data-gs-weapon]')) {
      b.addEventListener('click', () => {
        this.localLoadout.primaryWeaponId = b.getAttribute('data-gs-weapon');
        for (const [slot, attId] of Object.entries(this.localLoadout.attachments)) {
          if (attId && !ATTACHMENT_CATALOG[attId]?.compatibleWeapons.includes(this.localLoadout.primaryWeaponId)) {
            this.localLoadout.attachments[slot] = null;
          }
        }
        this._renderGunsmith();
        this.callbacks.onUpdateLoadout?.(this.localLoadout);
      });
    }

    const slots = ['OPTIC', 'BARREL', 'CORE_BATTERY', 'COOLING_SHROUD', 'GRIP'];
    gsAtts.innerHTML = slots
      .map((slot) => {
        const opts = Object.values(ATTACHMENT_CATALOG).filter(
          (a) => a.slot === slot && a.compatibleWeapons.includes(this.localLoadout.primaryWeaponId)
        );
        const cur = this.localLoadout.attachments[slot] || '';
        return `
        <label class="gs-slot-row">
          <span>${slot.replace('_', ' ')}</span>
          <select data-gs-slot="${slot}">
            <option value="">Factory (Stock)</option>
            ${opts.map((o) => `<option value="${o.attachmentId}" ${cur === o.attachmentId ? 'selected' : ''}>${o.displayName}</option>`).join('')}
          </select>
        </label>`;
      })
      .join('');
    for (const sel of gsAtts.querySelectorAll('[data-gs-slot]')) {
      sel.addEventListener('change', () => {
        const slot = sel.getAttribute('data-gs-slot');
        this.localLoadout.attachments[slot] = sel.value || null;
        this._renderGunsmith();
        this.callbacks.onUpdateLoadout?.(this.localLoadout);
      });
    }

    gsUpg.innerHTML = Object.entries(UPGRADE_TIERS)
      .map(([key, def]) => {
        const tier = this.localLoadout.upgradeTiers[key] || 0;
        const pct = Math.round(def.tiers[tier] * 100);
        return `
        <div class="gs-upg-row">
          <span>${def.label} (+${pct}%)</span>
          <div class="tier-pills">
            ${[0, 1, 2, 3]
              .map(
                (t) =>
                  `<button class="tier-btn ${tier === t ? 'active' : ''}" data-upg-key="${key}" data-upg-val="${t}">T${t}</button>`
              )
              .join('')}
          </div>
        </div>`;
      })
      .join('');
    for (const btn of gsUpg.querySelectorAll('[data-upg-key]')) {
      btn.addEventListener('click', () => {
        this.localLoadout.upgradeTiers[btn.getAttribute('data-upg-key')] = Number(btn.getAttribute('data-upg-val'));
        this._renderGunsmith();
        this.callbacks.onUpdateLoadout?.(this.localLoadout);
      });
    }

    const expSel = this.rootEl.querySelector('#gs-explosive');
    const tacSel = this.rootEl.querySelector('#gs-tactical');
    expSel.value = this.localLoadout.explosiveGadgetId || 'frag_grenade';
    tacSel.value = this.localLoadout.tacticalGadgetId || 'cooldown_device';
    expSel.onchange = () => {
      this.localLoadout.explosiveGadgetId = expSel.value;
      this.callbacks.onUpdateLoadout?.(this.localLoadout);
    };
    tacSel.onchange = () => {
      this.localLoadout.tacticalGadgetId = tacSel.value;
      this.callbacks.onUpdateLoadout?.(this.localLoadout);
    };

    const st = computeWeaponStats(this.localLoadout);
    const rpm = Math.round(60000 / st.fireIntervalMs);
    gsStats.innerHTML = `
      <div><span>DAMAGE</span><b>${st.damagePerPellet}${st.pelletsPerShot > 1 ? ' × ' + st.pelletsPerShot : ''}</b></div>
      <div><span>FIRE RATE</span><b>${rpm} RPM</b></div>
      <div><span>MAG</span><b>${st.maxAmmoCharge}</b></div>
      <div><span>RELOAD</span><b>${(st.reloadDurationMs / 1000).toFixed(1)}s</b></div>
      <div><span>AIM SPREAD</span><b>${st.adsSpreadDeg}°</b></div>
    `;
  }

  showHitMarker(outcome) {
    const el = this.rootEl.querySelector('#hit-marker');
    el.className = 'hit-marker active ' + outcome.toLowerCase();
    clearTimeout(this._hmTimer);
    this._hmTimer = setTimeout(() => {
      el.className = 'hit-marker';
    }, 180);
  }

  spawnFloatingDamage(amount, isCrit, outcome, norm) {
    const layer = this.rootEl.querySelector('#floating-layer');
    const node = document.createElement('span');
    node.className = `dmg-float ${isCrit ? 'crit' : ''} ${outcome === 'HIT_SHIELD' ? 'shield' : ''}`;
    node.textContent = outcome === 'HIT_SHIELD' && amount === 0 ? 'SHIELDED' : `-${amount}`;
    const px = Math.max(0.1, Math.min(0.9, norm[0])) * window.innerWidth;
    const py = Math.max(0.1, Math.min(0.85, norm[1])) * window.innerHeight;
    node.style.left = `${px}px`;
    node.style.top = `${py}px`;
    layer.appendChild(node);
    setTimeout(() => node.remove(), 680);
  }

  showTagCard(card) {
    const stack = this.rootEl.querySelector('#tag-card-stack');
    const el = document.createElement('div');
    el.className = 'tag-card';
    el.innerHTML = `TARGET DOWN • <b>${card.victimName.toUpperCase()}</b> ${card.isHeadshot ? '<span class="tc-crit">CRIT</span>' : ''}`;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }

  showBanner(text, kind = 'wave') {
    const el = this.rootEl.querySelector('#wave-banner');
    el.textContent = text;
    el.className = `wave-banner ${kind}`;
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  showToast(text, kind = 'info') {
    const stack = this.rootEl.querySelector('#toast-stack');
    const el = document.createElement('div');
    el.className = `toast-item ${kind}`;
    el.textContent = text;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 2800);
  }

  triggerFlashBang(intensity, durationMs) {
    const el = this.rootEl.querySelector('#flash-overlay');
    const capped = Math.min(0.85, intensity);
    el.className = `flash-overlay ${this.reducedFlash ? 'reduced' : 'optical'}`;
    el.style.opacity = String(capped);
    el.style.transition = 'none';
    requestAnimationFrame(() => {
      el.style.transition = `opacity ${durationMs}ms ease-out`;
      el.style.opacity = '0';
    });
  }

  flashDamageVignette() {
    const el = this.rootEl.querySelector('#damage-vignette');
    el.classList.add('active');
    clearTimeout(this._dmgTimer);
    this._dmgTimer = setTimeout(() => el.classList.remove('active'), 240);
  }

  setDropClaimProgress(pct, dropType) {
    const ring = this.rootEl.querySelector('#drop-claim-ring');
    if (pct <= 0 || !dropType) {
      ring.classList.add('hidden');
      return;
    }
    ring.classList.remove('hidden');
    const def = SUPPLY_DROP_CATALOG[dropType];
    this.rootEl.querySelector('#drop-claim-label').textContent = `CLAIMING ${def?.label || dropType}...`;
    this.rootEl.querySelector('#drop-claim-fill').style.width = `${Math.round(pct * 100)}%`;
  }

  updateLeaderboard(entries) {
    const tbody = this.rootEl.querySelector('#scoreboard-body');
    tbody.innerHTML = (entries || [])
      .map(
        (e) => `
      <tr class="${e.playerId === this.selfId ? 'self-row' : ''}">
        <td>${e.rank}</td>
        <td>${e.displayName}</td>
        <td>${e.kills}</td>
        <td>${e.deaths}</td>
        <td>${e.assists}</td>
        <td>${e.accuracyPct}%</td>
        <td><b>${e.score}</b></td>
      </tr>`
      )
      .join('');
  }

  showPodium(summary, rewardLBucks = 0) {
    const modal = this.rootEl.querySelector('#modal-podium');
    modal.classList.remove('hidden');
    this.rootEl.querySelector('#podium-reason').textContent = `${summary.endReason.replace(/_/g, ' ')} • ${summary.matchDurationActualSec}s`;
    const rw = this.rootEl.querySelector('#podium-reward');
    if (rw) {
      if (rewardLBucks > 0) {
        rw.classList.remove('hidden');
        rw.textContent = `+${rewardLBucks} A-CREDITS EARNED • TOTAL: ⚡ ${this.lBucks}`;
      } else {
        rw.classList.add('hidden');
      }
    }

    const slots = [
      { label: '1ST • MVP', medal: '🥇', entry: summary.top3Podium?.first, cls: 'gold' },
      { label: '2ND', medal: '🥈', entry: summary.top3Podium?.second, cls: 'silver' },
      { label: '3RD', medal: '🥉', entry: summary.top3Podium?.third, cls: 'bronze' }
    ].filter((s) => s.entry);

    this.rootEl.querySelector('#podium-cards').innerHTML = slots
      .map(
        (s) => `
      <div class="podium-card ${s.cls}">
        <div class="podium-medal">${s.medal}</div>
        <div class="podium-rank">${s.label}</div>
        <div class="podium-name">${s.entry.displayName}</div>
        <div class="podium-score">${s.entry.score} PTS</div>
        <div class="podium-kda">${s.entry.kills}K / ${s.entry.deaths}D • ${s.entry.accuracyPct}%</div>
      </div>`
      )
      .join('');

    this.rootEl.querySelector('#podium-table-body').innerHTML = (summary.leaderboard || [])
      .map(
        (e) => `
      <tr class="${e.playerId === this.selfId ? 'self-row' : ''}">
        <td>${e.rank}</td>
        <td>${e.displayName}</td>
        <td>${e.kills}</td>
        <td>${e.deaths}</td>
        <td>${e.assists}</td>
        <td>${e.accuracyPct}%</td>
        <td><b>${e.score}</b></td>
      </tr>`
      )
      .join('');
  }

  tick(state) {
    if (this.screen !== 'MATCH' || !state.roomState) return;
    const {
      selfPlayer,
      roomState,
      pveEntities,
      activeDrops,
      cvDetections = [],
      personTrackerStatus = 'IDLE',
      hasLiveCamera = false,
      ammoCharge,
      maxAmmo,
      heatPct,
      isOverheated,
      isReloading,
      isAds,
      spreadDeg,
      render,
      pose
    } = state;

    this._drawRadar(pose, selfPlayer, roomState, pveEntities, activeDrops);

    const camBtn = this.rootEl.querySelector('#btn-hud-cam');
    if (camBtn) camBtn.classList.toggle('cam-off-alert', !hasLiveCamera);

    const cvChip = this.rootEl.querySelector('#hud-cv-status');
    if (cvChip) {
      const isPvp = roomState.matchConfig.gameMode !== 'SOLO_PVE';
      cvChip.classList.toggle('hidden', !isPvp);
      if (isPvp) {
        cvChip.textContent = !hasLiveCamera
          ? '📷 TAP CAM'
          : personTrackerStatus === 'READY'
            ? `🎯 ${cvDetections.length} TARGET`
            : '⏳ AI';
      }
    }

    if (roomState.endsAtServerMs) {
      const rem = Math.max(0, Math.ceil((roomState.endsAtServerMs - Date.now()) / 1000));
      const mm = String(Math.floor(rem / 60)).padStart(2, '0');
      const ss = String(rem % 60).padStart(2, '0');
      this.rootEl.querySelector('#hud-timer').textContent = `${mm}:${ss}`;
    }

    const mode = roomState.matchConfig.gameMode;
    const modeChip = this.rootEl.querySelector('#hud-mode-chip');
    const livesChip = this.rootEl.querySelector('#hud-lives-chip');
    const teamChip = this.rootEl.querySelector('#hud-team-score-chip');

    if (mode === 'SOLO_PVE') {
      modeChip.textContent = `WAVE ${roomState.waveNumber || 1}`;
      livesChip.classList.remove('hidden');
      livesChip.textContent = `♥ ${selfPlayer?.livesRemaining ?? 3} • ${selfPlayer?.score ?? 0}`;
      teamChip.classList.add('hidden');
    } else if (mode === 'TEAMS_PVP') {
      modeChip.textContent = `TEAMS • ${selfPlayer?.kills ?? 0}K`;
      livesChip.classList.add('hidden');
      teamChip.classList.remove('hidden');
      teamChip.innerHTML = `<span class="txt-alpha">${roomState.teamScores.TEAM_ALPHA}</span> : <span class="txt-bravo">${roomState.teamScores.TEAM_BRAVO}</span>`;
    } else {
      modeChip.textContent = `FFA • ${selfPlayer?.kills ?? 0} KILLS`;
      livesChip.classList.add('hidden');
      teamChip.classList.add('hidden');
    }

    const boss = pveEntities.find((e) => e.archetypeId === 'boss_dreadnought');
    const bossBar = this.rootEl.querySelector('#hud-boss-bar');
    if (boss) {
      bossBar.classList.remove('hidden');
      this.rootEl.querySelector('#boss-fill').style.width = `${Math.max(0, Math.min(100, (boss.hp / boss.maxHp) * 100))}%`;
      const gens = boss.shieldGenerators?.filter((g) => g.active).length || 0;
      this.rootEl.querySelector('#boss-label').textContent = gens > 0 ? `BOSS SHIELDS (${gens})` : `BOSS CORE (${boss.hp})`;
    } else {
      bossBar.classList.add('hidden');
    }

    this.rootEl.querySelector('#respawn-overlay').classList.toggle('hidden', selfPlayer?.combatState !== 'RESPAWNING');

    const cw = this.rootEl.querySelector('#crosshair-wrap');
    cw.classList.toggle('ads', isAds);
    cw.style.setProperty('--gap', `${Math.round(5 + spreadDeg * 2.8)}px`);
    this.rootEl.querySelector('#btn-touch-ads')?.classList.toggle('ads-active', isAds);

    if (selfPlayer) {
      const hpPct = Math.max(0, (selfPlayer.hp / selfPlayer.maxHp) * 100);
      this.rootEl.querySelector('#bar-hp').style.height = `${hpPct}%`;
      this.rootEl.querySelector('#val-hp').textContent = String(selfPlayer.hp);
      this.rootEl.querySelector('#lbl-exp').textContent = String(selfPlayer.explosiveCharges);
      this.rootEl.querySelector('#lbl-tac').textContent = String(selfPlayer.tacticalCharges);
      this.rootEl.querySelector('#buff-pills').innerHTML = (selfPlayer.activeEffects || [])
        .map((ef) => `<span class="buff-pill">${ef.effectType.replace('_', ' ')}</span>`)
        .join('');
    }

    this.rootEl.querySelector('#hud-overheat-badge').classList.toggle('hidden', !isOverheated);
    const ammoPct = Math.max(0, (ammoCharge / Math.max(1, maxAmmo)) * 100);
    const railFill = this.rootEl.querySelector('#bar-ammo-rail');
    const railTxt = this.rootEl.querySelector('#val-ammo-rail');
    const noAmmoEl = this.rootEl.querySelector('#no-ammo-alert');
    if (railFill && railTxt) {
      railFill.style.height = `${ammoPct}%`;
      railFill.classList.toggle('empty', ammoCharge === 0);
      railTxt.textContent = isReloading ? 'RELOAD' : `${ammoCharge}/${maxAmmo}`;
      railTxt.classList.toggle('empty', ammoCharge === 0);
    }
    if (noAmmoEl) noAmmoEl.classList.toggle('hidden', ammoCharge > 0 || isReloading);
    const heatChip = this.rootEl.querySelector('#val-heat');
    if (heatChip) {
      heatChip.textContent = `${Math.round(heatPct)}%`;
      heatChip.classList.toggle('hot', heatPct >= 65);
    }

    const edgeEl = this.rootEl.querySelector('#edge-indicators');
    const markers = [];

    for (const det of cvDetections) {
      const b = det.bboxNorm;
      const leftPx = b.x * window.innerWidth;
      const topPx = b.y * window.innerHeight;
      const wPx = b.w * window.innerWidth;
      const hPx = b.h * window.innerHeight;
      const locked = 0.5 >= b.x - 0.04 && 0.5 <= b.x + b.w + 0.04 && 0.5 >= b.y - 0.04 && 0.5 <= b.y + b.h + 0.04;
      markers.push(
        `<div class="human-target-box ${locked ? 'locked' : ''}" style="left:${leftPx}px;top:${topPx}px;width:${wPx}px;height:${hPx}px">
          <div class="target-tri">▼</div>
          <div class="human-tag">${locked ? 'LOCKED' : 'HUMAN'} • ${det.pinholeRangeM}m</div>
        </div>`
      );
    }

    for (const drop of activeDrops) {
      const p = render.projectWorldToNorm([drop.posM[0], 1.3, drop.posM[2]]);
      const def = SUPPLY_DROP_CATALOG[drop.dropType];
      const cx = Math.max(0.06, Math.min(0.94, p.inFront ? p.x : 1 - p.x)) * window.innerWidth;
      const cy = Math.max(0.12, Math.min(0.84, p.inFront ? p.y : 0.84)) * window.innerHeight;
      markers.push(
        `<div class="world-pill drop-pill" style="left:${cx}px;top:${cy}px;border-color:${def?.color || '#7FE3F2'}">📦 ${def?.label || 'SUPPLY'}</div>`
      );
    }

    let offLeft = false;
    let offRight = false;
    for (const ent of pveEntities) {
      const p = render.projectWorldToNorm([ent.posM[0], ent.posM[1] + 0.65, ent.posM[2]]);
      if (p.inFront && p.x > 0.04 && p.x < 0.96 && p.y > 0.05 && p.y < 0.95) {
        const pct = Math.max(0, Math.round((ent.hp / ent.maxHp) * 100));
        markers.push(
          `<div class="enemy-hp-tag" style="left:${p.x * window.innerWidth}px;top:${p.y * window.innerHeight}px">
            <div class="target-tri">▼</div>
            <div class="ehp-bar"><div style="width:${pct}%"></div></div>
          </div>`
        );
      } else {
        const sx = p.inFront ? p.x : 1 - p.x;
        if (sx < 0.5) offLeft = true;
        else offRight = true;
      }
    }
    if (offLeft) markers.push(`<div class="edge-arrow edge-left">◄</div>`);
    if (offRight) markers.push(`<div class="edge-arrow edge-right">►</div>`);
    edgeEl.innerHTML = markers.join('');
  }

  _drawRadar(pose, selfPlayer, roomState, pveEntities, activeDrops) {
    const canvas = this.rootEl.querySelector('#ar-radar');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const maxR = w * 0.45;
    const rangeM = 12;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
    ctx.beginPath();
    ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, maxR, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55);
    ctx.closePath();
    ctx.fill();

    const px = pose?.position?.x || 0;
    const pz = pose?.position?.z || 0;
    const yaw = pose?.calibratedYawRad || 0;
    const cosY = Math.cos(-yaw);
    const sinY = Math.sin(-yaw);

    const projectBlip = (wx, wz) => {
      const dx = wx - px;
      const dz = wz - pz;
      const rx = dx * cosY - dz * sinY;
      const rz = dx * sinY + dz * cosY;
      const dist = Math.hypot(rx, rz);
      const scale = Math.min(1, dist / rangeM) * (maxR - 5);
      const ang = Math.atan2(rx, -rz);
      return [cx + Math.sin(ang) * scale, cy - Math.cos(ang) * scale];
    };

    for (const d of activeDrops || []) {
      const [bx, by] = projectBlip(d.posM[0], d.posM[2]);
      ctx.fillStyle = '#34D399';
      ctx.fillRect(bx - 2.5, by - 2.5, 5, 5);
    }

    for (const e of pveEntities || []) {
      const [bx, by] = projectBlip(e.posM[0], e.posM[2]);
      ctx.fillStyle = e.archetypeId === 'boss_dreadnought' ? '#A855F7' : '#FF5E4D';
      ctx.beginPath();
      ctx.arc(bx, by, e.archetypeId === 'boss_dreadnought' ? 4.5 : 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const p of roomState?.players || []) {
      if (p.playerId === this.selfId || p.combatState === 'RESPAWNING' || p.combatState === 'ELIMINATED') continue;
      if (!p.pose?.local_pos_m) continue;
      const [bx, by] = projectBlip(p.pose.local_pos_m[0], p.pose.local_pos_m[2]);
      const isAlly = roomState.matchConfig.gameMode === 'TEAMS_PVP' && p.teamId === selfPlayer?.teamId;
      ctx.fillStyle = isAlly ? '#7FE3F2' : '#FF5E4D';
      ctx.beginPath();
      ctx.arc(bx, by, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 4.5);
    ctx.lineTo(cx + 3.5, cy + 3.5);
    ctx.lineTo(cx - 3.5, cy + 3.5);
    ctx.closePath();
    ctx.fill();
  }
}
