import { createCanvas, loadImage, type Image, type SKRSContext2D } from "@napi-rs/canvas";

/** Images generees localement (cartes de bienvenue et de rang), dans la DA Nocturne. */

async function fetchImage(url: string | null | undefined): Promise<Image | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    return await loadImage(Buffer.from(await res.arrayBuffer()));
  } catch {
    return null;
  }
}

function roundRect(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function hex(color: number): string {
  return `#${color.toString(16).padStart(6, "0")}`;
}

function fitText(ctx: SKRSContext2D, text: string, maxWidth: number, startSize: number, weight = "bold"): void {
  let size = startSize;
  do {
    ctx.font = `${weight} ${size}px sans-serif`;
    size -= 2;
  } while (ctx.measureText(text).width > maxWidth && size > 12);
}

async function background(ctx: SKRSContext2D, w: number, h: number, imageUrl: string | null | undefined, accent: number): Promise<void> {
  const bg = await fetchImage(imageUrl);
  if (bg) {
    const scale = Math.max(w / bg.width, h / bg.height);
    ctx.drawImage(bg, (w - bg.width * scale) / 2, (h - bg.height * scale) / 2, bg.width * scale, bg.height * scale);
    ctx.fillStyle = "rgba(22,23,26,0.55)";
    ctx.fillRect(0, 0, w, h);
  } else {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#16171a");
    g.addColorStop(1, "#23262c");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w * 0.78, h * 0.1, 10, w * 0.78, h * 0.1, w * 0.6);
    glow.addColorStop(0, `${hex(accent)}33`);
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  }
}

async function avatarCircle(ctx: SKRSContext2D, url: string, x: number, y: number, r: number, ring: number): Promise<void> {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r + 5, 0, Math.PI * 2);
  ctx.fillStyle = hex(ring);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.clip();
  const img = await fetchImage(url);
  if (img) ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
  else {
    ctx.fillStyle = "#2c2f36";
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.restore();
}

export interface WelcomeCardInput {
  avatarUrl: string;
  title: string;
  username: string;
  subtitle: string;
  backgroundUrl?: string | null;
  accent: number;
}

export async function renderWelcomeCard(input: WelcomeCardInput): Promise<Buffer> {
  const w = 1024;
  const h = 400;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  await background(ctx, w, h, input.backgroundUrl, input.accent);
  await avatarCircle(ctx, input.avatarUrl, w / 2, 135, 85, input.accent);
  ctx.textAlign = "center";
  ctx.fillStyle = "#ececee";
  fitText(ctx, input.title.toUpperCase(), w - 120, 34);
  ctx.fillText(input.title.toUpperCase(), w / 2, 275);
  ctx.fillStyle = hex(input.accent);
  fitText(ctx, input.username, w - 160, 44);
  ctx.fillText(input.username, w / 2, 328);
  ctx.fillStyle = "#8e939b";
  ctx.font = "24px sans-serif";
  ctx.fillText(input.subtitle, w / 2, 370);
  return canvas.toBuffer("image/png");
}

export interface RankCardInput {
  avatarUrl: string;
  username: string;
  level: number;
  rank: number;
  current: number;
  needed: number;
  totalXp: number;
  prestige: number;
  accent: number;
  backgroundUrl?: string | null;
}

export async function renderRankCard(input: RankCardInput): Promise<Buffer> {
  const w = 934;
  const h = 282;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  await background(ctx, w, h, input.backgroundUrl, input.accent);
  ctx.fillStyle = "rgba(28,30,35,0.75)";
  roundRect(ctx, 20, 20, w - 40, h - 40, 16);
  ctx.fill();
  await avatarCircle(ctx, input.avatarUrl, 140, h / 2, 82, input.accent);

  ctx.textAlign = "left";
  ctx.fillStyle = "#ececee";
  fitText(ctx, input.username, 380, 40);
  ctx.fillText(input.username, 260, 120);

  ctx.textAlign = "right";
  ctx.fillStyle = "#8e939b";
  ctx.font = "22px sans-serif";
  const prestige = input.prestige > 0 ? `  ✦ ${input.prestige}` : "";
  ctx.fillText(`RANG #${input.rank}   NIVEAU`, w - 150, 80);
  ctx.fillStyle = hex(input.accent);
  ctx.font = "bold 56px sans-serif";
  ctx.fillText(String(input.level), w - 60, 84);
  if (prestige) {
    ctx.font = "bold 22px sans-serif";
    ctx.fillText(`PRESTIGE${prestige}`, w - 60, 120);
  }

  const barX = 260;
  const barY = 160;
  const barW = w - barX - 60;
  const barH = 34;
  ctx.fillStyle = "#2c2f36";
  roundRect(ctx, barX, barY, barW, barH, barH / 2);
  ctx.fill();
  const ratio = Math.max(0, Math.min(1, input.current / input.needed));
  if (ratio > 0) {
    ctx.fillStyle = hex(input.accent);
    roundRect(ctx, barX, barY, Math.max(barH, barW * ratio), barH, barH / 2);
    ctx.fill();
  }
  ctx.textAlign = "right";
  ctx.fillStyle = "#8e939b";
  ctx.font = "20px sans-serif";
  ctx.fillText(`${input.current.toLocaleString("fr-FR")} / ${input.needed.toLocaleString("fr-FR")} XP`, w - 60, barY + barH + 34);
  ctx.textAlign = "left";
  ctx.fillText(`${input.totalXp.toLocaleString("fr-FR")} XP au total`, barX, barY + barH + 34);
  return canvas.toBuffer("image/png");
}
