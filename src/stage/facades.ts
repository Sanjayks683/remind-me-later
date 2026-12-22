import * as THREE from "three";
import { mulberry32 } from "../rules/rng";
import { canvasTexture, fractal, makeNoise } from "./kit";

export type FacadeSet = { map: THREE.Texture; glow: THREE.Texture };

const BAY = 128;
const STOREY = 144;

/** Upper floors: four bays by three storeys of plastered wall, grilles, shades and stains. */
export function upperFacade(seed: number): FacadeSet {
  const rng = mulberry32(seed * 977 + 13);
  const noise = makeNoise(seed + 31, 64);
  const lit: Array<{ x: number; y: number; w: number; h: number; color: string; curtain: number }> = [];
  const map = canvasTexture(BAY * 4, STOREY * 3, (ctx, w, h) => {
    ctx.fillStyle = "#c4bdb2";
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) {
      for (let x = 0; x < w; x += 4) {
        const v = fractal(noise, x / 46, y / 46, 4);
        ctx.fillStyle = v > 0.5 ? `rgba(255,250,238,${(v - 0.5) * 0.42})` : `rgba(52,46,44,${(0.5 - v) * 0.62})`;
        ctx.fillRect(x, y, 4, 4);
      }
    }
    for (let s = 0; s < 3; s += 1) {
      const y = s * STOREY;
      ctx.fillStyle = "rgba(40,36,36,0.35)";
      ctx.fillRect(0, y + STOREY - 7, w, 7);
      ctx.fillStyle = "rgba(255,252,240,0.2)";
      ctx.fillRect(0, y + STOREY - 10, w, 3);
      for (let b = 0; b < 4; b += 1) {
        const x = b * BAY;
        const ww = 58 + rng() * 18;
        const wh = 66 + rng() * 14;
        const wx = x + (BAY - ww) / 2;
        const wy = y + 40;
        const on = rng() < 0.42;
        const cool = rng() < 0.22;
        const color = cool ? "#a9cfe8" : rng() < 0.5 ? "#ffd08a" : "#ffbd6b";

        ctx.fillStyle = "#5b5350";
        ctx.fillRect(wx - 6, wy - 5, ww + 12, wh + 10);
        ctx.fillStyle = on ? color : "#141d27";
        ctx.fillRect(wx, wy, ww, wh);
        if (!on) {
          const g = ctx.createLinearGradient(wx, wy, wx + ww, wy + wh);
          g.addColorStop(0, "rgba(120,160,190,0.32)");
          g.addColorStop(0.5, "rgba(20,30,42,0)");
          ctx.fillStyle = g;
          ctx.fillRect(wx, wy, ww, wh);
        } else {
          lit.push({ x: wx, y: wy, w: ww, h: wh, color, curtain: rng() });
        }
        ctx.strokeStyle = "#2b2a2c";
        ctx.lineWidth = 3;
        for (let k = 1; k < 5; k += 1) {
          ctx.beginPath();
          ctx.moveTo(wx + (ww * k) / 5, wy);
          ctx.lineTo(wx + (ww * k) / 5, wy + wh);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(wx, wy + wh * 0.5);
        ctx.lineTo(wx + ww, wy + wh * 0.5);
        ctx.stroke();

        // Concrete sunshade and the shadow it throws.
        ctx.fillStyle = "rgba(20,18,22,0.55)";
        ctx.fillRect(wx - 12, wy - 6, ww + 24, 13);
        ctx.fillStyle = "#d3ccc0";
        ctx.fillRect(wx - 14, wy - 17, ww + 28, 11);
        ctx.fillStyle = "rgba(44,38,36,0.28)";
        for (let k = 0; k < 4; k += 1) {
          const sx = wx - 8 + rng() * (ww + 16);
          ctx.fillRect(sx, wy + wh + 6, 2 + rng() * 4, 12 + rng() * 26);
        }
        if (rng() < 0.3) {
          ctx.fillStyle = "#e2e0da";
          ctx.fillRect(wx + ww - 26, wy + wh + 8, 40, 24);
          ctx.fillStyle = "#6e7276";
          ctx.beginPath();
          ctx.arc(wx + ww - 10, wy + wh + 20, 9, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.strokeStyle = "#4a4644";
    ctx.lineWidth = 5;
    for (const x of [BAY * 2 - 3, w - 8]) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
  }, { repeat: true });

  const glow = canvasTexture(BAY * 4, STOREY * 3, (ctx, w, h) => {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    for (const l of lit) {
      const g = ctx.createLinearGradient(0, l.y, 0, l.y + l.h);
      g.addColorStop(0, l.color);
      g.addColorStop(1, "#5a3c22");
      ctx.fillStyle = g;
      ctx.fillRect(l.x, l.y, l.w, l.h);
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.fillRect(l.x, l.y, l.w * 0.3 * l.curtain, l.h);
      ctx.fillStyle = "#000";
      for (let k = 1; k < 5; k += 1) ctx.fillRect(l.x + (l.w * k) / 5 - 1.5, l.y, 3, l.h);
      ctx.fillRect(l.x, l.y + l.h * 0.5 - 1.5, l.w, 3);
    }
  }, { repeat: true });
  return { map, glow };
}

const TRADES = ["TAILOR", "SWEETS", "HARDWARE", "MEDICAL", "PHOTOCOPY", "ELECTRICALS", "STATIONERY", "FOOTWEAR", "OPTICALS", "CYCLES", "BANGLES", "KIRANA"];

/** Street level: closed shutters with faded paint. Deliberately no yellow, which means "usable" here. */
export function streetFacade(seed: number): FacadeSet {
  const rng = mulberry32(seed * 421 + 7);
  const noise = makeNoise(seed + 90, 64);
  const shutters = ["#4c6a7d", "#5d7a63", "#7b4a44", "#6b6a78", "#3f5f6d", "#80604c"];
  const bulbs: Array<{ x: number; color: string }> = [];
  const map = canvasTexture(BAY * 4, STOREY, (ctx, w, h) => {
    ctx.fillStyle = "#8a8378";
    ctx.fillRect(0, 0, w, h);
    for (let b = 0; b < 4; b += 1) {
      const x = b * BAY;
      const color = shutters[Math.floor(rng() * shutters.length)];
      ctx.fillStyle = "#4a4541";
      ctx.fillRect(x + 6, 26, BAY - 12, h - 26);
      ctx.fillStyle = color;
      ctx.fillRect(x + 11, 34, BAY - 22, h - 34);
      for (let y = 34; y < h; y += 7) {
        ctx.fillStyle = "rgba(0,0,0,0.34)";
        ctx.fillRect(x + 11, y, BAY - 22, 2.4);
        ctx.fillStyle = "rgba(255,255,255,0.12)";
        ctx.fillRect(x + 11, y + 2.4, BAY - 22, 1.4);
      }
      ctx.fillStyle = "#322e2c";
      ctx.fillRect(x + 4, 4, BAY - 8, 24);
      ctx.fillStyle = "#c8c2b4";
      ctx.font = '600 15px "Mukta", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(TRADES[Math.floor(rng() * TRADES.length)], x + BAY / 2, 21);
      if (rng() < 0.4) bulbs.push({ x: x + BAY / 2, color: rng() < 0.5 ? "#ffce8c" : "#cfe6f5" });
    }
    for (let y = 0; y < h; y += 4) {
      for (let x = 0; x < w; x += 4) {
        const v = fractal(noise, x / 40, y / 30, 4);
        const low = Math.max(0, (y / h - 0.55) * 0.8);
        ctx.fillStyle = `rgba(24,20,20,${Math.max(0, 0.5 - v) * 0.7 + low * 0.5 * v})`;
        ctx.fillRect(x, y, 4, 4);
      }
    }
  }, { repeat: true });
  const glow = canvasTexture(BAY * 4, STOREY, (ctx, w, h) => {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    for (const b of bulbs) {
      const g = ctx.createRadialGradient(b.x, 30, 1, b.x, 34, 62);
      g.addColorStop(0, b.color);
      g.addColorStop(0.12, `${b.color}88`);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(b.x - 64, 24, 128, 100);
    }
  }, { repeat: true });
  return { map, glow };
}

export function roofTexture(): THREE.CanvasTexture {
  const noise = makeNoise(222, 64);
  return canvasTexture(256, 256, (ctx, w, h) => {
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        const v = fractal(noise, x / 24, y / 24, 4);
        const c = 84 + v * 58;
        ctx.fillStyle = `rgb(${c},${c * 0.98},${c * 0.96})`;
        ctx.fillRect(x, y, 2, 2);
      }
    }
    ctx.strokeStyle = "rgba(20,20,24,0.5)";
    ctx.lineWidth = 2;
    for (let i = 0; i <= 4; i += 1) {
      ctx.strokeRect(i * 64, 0, 0.01, h);
      ctx.strokeRect(0, i * 64, w, 0.01);
    }
  }, { repeat: true });
}

/** A hand-painted board: uneven enamel, offset oxide shadow, brush-thick outline. */
export function signTexture(label: string, tone: "open" | "safe"): THREE.CanvasTexture {
  const W = 768;
  const H = 208;
  const noise = makeNoise(label.length * 97 + 3, 64);
  return canvasTexture(W, H, (ctx) => {
    ctx.fillStyle = tone === "safe" ? "#1e6b4a" : "#f2b705";
    ctx.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 3) {
      for (let x = 0; x < W; x += 3) {
        const v = fractal(noise, x / 60, y / 14, 3);
        ctx.fillStyle = v > 0.5 ? `rgba(255,240,190,${(v - 0.5) * 0.35})` : `rgba(120,60,0,${(0.5 - v) * 0.4})`;
        ctx.fillRect(x, y, 3, 3);
      }
    }
    ctx.strokeStyle = tone === "safe" ? "#d8efe2" : "#1d1a16";
    ctx.lineWidth = 9;
    ctx.strokeRect(13, 13, W - 26, H - 26);
    ctx.strokeStyle = "#8a1c12";
    ctx.lineWidth = 4;
    ctx.strokeRect(27, 27, W - 54, H - 54);

    let size = 138;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    do {
      size -= 4;
      ctx.font = `400 ${size}px "Yatra One", Georgia, serif`;
    } while (ctx.measureText(label).width > W - 110 && size > 40);
    const y = H / 2 + size * 0.06;
    ctx.fillStyle = tone === "safe" ? "#0c3a28" : "#8a1c12";
    ctx.fillText(label, W / 2 + 6, y + 6);
    ctx.fillStyle = tone === "safe" ? "#f4fff9" : "#1d1a16";
    ctx.fillText(label, W / 2, y);

    ctx.globalCompositeOperation = "multiply";
    for (let i = 0; i < 26; i += 1) {
      const x = ((i * 0.618) % 1) * W;
      ctx.fillStyle = "rgba(96,58,24,0.22)";
      ctx.fillRect(x, 0, 2 + (i % 4), 18 + ((i * 37) % 60));
    }
    ctx.globalCompositeOperation = "source-over";
  });
}

export type Interior = "tea" | "sim" | "bank" | "cafe" | "home" | "helpline";

export function interiorTexture(kind: Interior): THREE.CanvasTexture {
  const rng = mulberry32(kind.length * 131 + kind.charCodeAt(0));
  return canvasTexture(512, 256, (ctx, w, h) => {
    const wash = (a: string, b: string) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, a);
      g.addColorStop(1, b);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    };
    const shelf = (y: number, colors: string[], tall: number) => {
      ctx.fillStyle = "#4a321f";
      ctx.fillRect(0, y, w, 7);
      for (let x = 8; x < w - 12; ) {
        const bw = 10 + rng() * 16;
        const bh = tall * (0.6 + rng() * 0.4);
        ctx.fillStyle = colors[Math.floor(rng() * colors.length)];
        ctx.fillRect(x, y - bh, bw, bh);
        ctx.fillStyle = "rgba(255,255,255,0.22)";
        ctx.fillRect(x + 1, y - bh, 2.5, bh);
        x += bw + 3;
      }
    };
    if (kind === "tea") {
      wash("#ffcf87", "#b8662a");
      shelf(84, ["#d8c7a2", "#a8432b", "#ece0c0", "#6d8a5a"], 46);
      shelf(158, ["#e9e2cf", "#c88b3a", "#8f3a26", "#dfd3b0"], 46);
    } else if (kind === "sim") {
      wash("#fff0cf", "#e0a45c");
      for (let i = 0; i < 26; i += 1) {
        ctx.fillStyle = ["#a63a2c", "#2f6c8a", "#e8e4d8", "#4e7f5b", "#d9824a"][i % 5];
        ctx.fillRect(10 + (i % 13) * 39, 14 + Math.floor(i / 13) * 84, 32, 70);
        ctx.fillStyle = "rgba(255,255,255,0.65)";
        ctx.fillRect(15 + (i % 13) * 39, 26 + Math.floor(i / 13) * 84, 22, 18);
      }
    } else if (kind === "bank") {
      wash("#e8f3fa", "#9fc0d4");
      for (const x of [58, 206, 354]) {
        ctx.fillStyle = "#24425a";
        ctx.fillRect(x, 40, 100, 200);
        ctx.fillStyle = "#cfeaff";
        ctx.fillRect(x + 18, 62, 64, 44);
        ctx.fillStyle = "#101c27";
        ctx.fillRect(x + 18, 122, 64, 10);
        ctx.fillRect(x + 26, 150, 48, 34);
      }
    } else if (kind === "cafe") {
      wash("#1b3550", "#0f2134");
      for (let i = 0; i < 4; i += 1) {
        const x = 24 + i * 122;
        ctx.fillStyle = "#0a131c";
        ctx.fillRect(x - 6, 74, 104, 82);
        const g = ctx.createLinearGradient(x, 80, x + 92, 150);
        g.addColorStop(0, "#c9f0ff");
        g.addColorStop(1, "#3f9bd0");
        ctx.fillStyle = g;
        ctx.fillRect(x, 80, 92, 68);
        ctx.fillStyle = "rgba(12,40,64,0.75)";
        for (let k = 0; k < 5; k += 1) ctx.fillRect(x + 8, 90 + k * 11, 30 + rng() * 46, 4);
        ctx.fillStyle = "#1c2c3a";
        ctx.fillRect(x + 6, 186, 80, 70);
      }
    } else if (kind === "home") {
      wash("#ffd79a", "#c98545");
      ctx.fillStyle = "#7a4a2c";
      ctx.fillRect(0, 196, w, 60);
      ctx.fillStyle = "#93603b";
      ctx.fillRect(60, 60, 74, 92);
      ctx.fillStyle = "#ffe9c2";
      ctx.fillRect(68, 68, 58, 76);
    } else {
      wash("#fff2d2", "#d99f55");
      ctx.fillStyle = "#8a1c12";
      ctx.fillRect(196, 60, 120, 150);
      ctx.fillStyle = "#1d1a16";
      ctx.fillRect(214, 80, 84, 50);
    }
  });
}
