import crypto from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";

/** Sans caracteres ambigus (0/O, 1/I/L...). */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function randomCode(length = 6): string {
  let code = "";
  for (let i = 0; i < length; i++) code += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return code;
}

/** Comparaison tolerante : casse et espaces ignores. */
export function codeMatches(expected: string, input: string): boolean {
  return expected.toUpperCase() === input.replace(/\s+/g, "").toUpperCase();
}

/** Image de captcha generee localement : fond nuit, lettres argentees deformees, bruit. */
export function renderCaptcha(code: string): Buffer {
  const width = 300;
  const height = 110;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  const rand = (min: number, max: number) => min + Math.random() * (max - min);

  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, "#16171a");
  bg.addColorStop(1, "#23262c");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = `rgba(200,204,212,${rand(0.05, 0.25)})`;
    ctx.fillRect(rand(0, width), rand(0, height), 2, 2);
  }

  const step = (width - 40) / code.length;
  for (let i = 0; i < code.length; i++) {
    ctx.save();
    ctx.translate(26 + i * step + rand(-4, 4), height / 2 + rand(-8, 8));
    ctx.rotate(rand(-0.4, 0.4));
    ctx.font = `bold ${Math.round(rand(38, 48))}px sans-serif`;
    const shade = Math.round(rand(180, 232));
    ctx.fillStyle = `rgb(${shade},${shade + 4},${shade + 12})`;
    ctx.textBaseline = "middle";
    ctx.fillText(code[i], 0, 0);
    ctx.restore();
  }

  for (let i = 0; i < 5; i++) {
    ctx.strokeStyle = `rgba(200,204,212,${rand(0.25, 0.5)})`;
    ctx.lineWidth = rand(1, 2.5);
    ctx.beginPath();
    ctx.moveTo(rand(0, width / 3), rand(0, height));
    ctx.bezierCurveTo(rand(0, width), rand(0, height), rand(0, width), rand(0, height), rand((2 * width) / 3, width), rand(0, height));
    ctx.stroke();
  }
  return canvas.toBuffer("image/png");
}
