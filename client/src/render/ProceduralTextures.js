import * as THREE from 'three';

const cache = {};

export function getBrushedMetalBump() {
  if (cache.metalBump) return cache.metalBump;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y++) {
    const v = 114 + Math.floor(Math.random() * 28);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(0, y, 256, 1);
  }
  ctx.fillStyle = '#484848';
  ctx.fillRect(0, 126, 256, 3);
  ctx.fillRect(126, 0, 2, 256);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  cache.metalBump = t;
  return t;
}

export function getStippledGripBump() {
  if (cache.gripBump) return cache.gripBump;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#7a7a7a';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 3) {
    for (let x = 0; x < 128; x += 3) {
      const v = 80 + Math.floor(Math.random() * 95);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 3);
  cache.gripBump = t;
  return t;
}

export function getConcreteFloorTextures() {
  if (cache.floor) return cache.floor;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');

  // Warm industrial slate-concrete tiles
  ctx.fillStyle = '#272e3a';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 4500; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 32 + Math.floor(Math.random() * 24);
    ctx.fillStyle = `rgba(${v},${v + 4},${v + 10},0.45)`;
    ctx.fillRect(x, y, 3, 3);
  }
  // Subtle tile grout seams
  ctx.strokeStyle = 'rgba(12, 16, 24, 0.75)';
  ctx.lineWidth = 3;
  for (let p = 0; p <= 512; p += 128) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(512, p);
    ctx.stroke();
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(8, 8);
  cache.floor = map;
  return map;
}

export function getWallPanelTexture() {
  if (cache.wall) return cache.wall;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#1e2634');
  grad.addColorStop(0.75, '#2b3546');
  grad.addColorStop(1, '#18202c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 4, 248, 248);
  ctx.fillStyle = 'rgba(127, 227, 242, 0.14)';
  ctx.fillRect(0, 200, 256, 3);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(6, 1);
  cache.wall = map;
  return map;
}

export function getCrateTexture() {
  if (cache.crate) return cache.crate;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#2d3748';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = '#1a202c';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, 242, 242);
  ctx.beginPath();
  ctx.moveTo(14, 14);
  ctx.lineTo(242, 242);
  ctx.stroke();
  ctx.fillStyle = '#4a5568';
  ctx.fillRect(36, 36, 184, 184);
  ctx.fillStyle = '#d97706';
  ctx.fillRect(42, 118, 172, 16);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  cache.crate = map;
  return map;
}

export function getHexShieldTexture() {
  if (cache.hex) return cache.hex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);

  ctx.strokeStyle = 'rgba(127, 227, 242, 0.85)';
  ctx.lineWidth = 2.2;
  const r = 20;
  const dx = r * 1.5;
  const dy = r * Math.sqrt(3);

  for (let row = -1; row < 12; row++) {
    for (let col = -1; col < 12; col++) {
      const cx = col * dx;
      const cy = row * dy + (col % 2 ? dy / 2 : 0);
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        const px = cx + (r - 1.5) * Math.cos(a);
        const py = cy + (r - 1.5) * Math.sin(a);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(0, 229, 255, 0.14)';
      ctx.fill();
      ctx.stroke();
    }
  }

  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 1.5);
  cache.hex = t;
  return t;
}

export function getSmokePuffTexture() {
  if (cache.smoke) return cache.smoke;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  g.addColorStop(0, 'rgba(220, 226, 235, 0.85)');
  g.addColorStop(0.45, 'rgba(130, 140, 155, 0.45)');
  g.addColorStop(1, 'rgba(40, 48, 60, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  cache.smoke = t;
  return t;
}
