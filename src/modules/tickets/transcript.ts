/** Generation du transcript HTML d'un ticket (autonome : CSS integre, DA Nocturne). */

import { botName } from "../../bot/brand";
export interface TranscriptMessage {
  authorName: string;
  authorAvatar: string;
  bot: boolean;
  createdAt: number;
  content: string;
  attachments: { name: string; url: string }[];
  embeds: { title?: string | null; description?: string | null }[];
}

export interface TranscriptMeta {
  guildName: string;
  ticketNumber: number;
  category: string;
  ownerName: string;
  openedAt: number;
  closedAt: number;
  closedBy: string;
  answers: { question: string; answer: string }[];
}

export interface MentionLookup {
  user(id: string): string | undefined;
  role(id: string): string | undefined;
  channel(id: string): string | undefined;
}

/** Remplace <@id>, <@!id>, <@&id> et <#id> par des noms lisibles (le transcript est lu hors de Discord). */
export function resolveMentions(text: string, lookup: MentionLookup): string {
  return text
    .replace(/<@!?(\d{15,25})>/g, (raw, id: string) => `@${lookup.user(id) ?? "inconnu"}`)
    .replace(/<@&(\d{15,25})>/g, (raw, id: string) => `@${lookup.role(id) ?? "rôle supprimé"}`)
    .replace(/<#(\d{15,25})>/g, (raw, id: string) => `#${lookup.channel(id) ?? "salon supprimé"}`);
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Mise en forme minimale : gras, italique, code, liens. Le texte est echappe avant. */
export function formatContent(text: string): string {
  return escapeHtml(text)
    .replace(/```([\s\S]*?)```/g, "<pre>$1</pre>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" rel="noopener noreferrer" target="_blank">$1</a>')
    .replace(/\n/g, "<br>");
}

function date(ms: number): string {
  return new Date(ms).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" });
}

export function renderTranscript(meta: TranscriptMeta, messages: TranscriptMessage[]): string {
  const answers = meta.answers.length
    ? `<section class="answers">${meta.answers.map((a) => `<div><strong>${escapeHtml(a.question)}</strong><p>${formatContent(a.answer)}</p></div>`).join("")}</section>`
    : "";
  const body = messages
    .map(
      (m) => `<article class="msg">
  <img class="avatar" src="${escapeHtml(m.authorAvatar)}" alt="" loading="lazy">
  <div class="msg-body">
    <div class="meta"><span class="name">${escapeHtml(m.authorName)}</span>${m.bot ? '<span class="bot">BOT</span>' : ""}<time>${date(m.createdAt)}</time></div>
    ${m.content ? `<div class="content">${formatContent(m.content)}</div>` : ""}
    ${m.embeds.map((e) => `<div class="embed">${e.title ? `<strong>${escapeHtml(e.title)}</strong>` : ""}${e.description ? `<p>${formatContent(e.description)}</p>` : ""}</div>`).join("")}
    ${m.attachments.map((a) => `<a class="file" href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer">📎 ${escapeHtml(a.name)}</a>`).join("")}
  </div>
</article>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Ticket #${meta.ticketNumber} — ${escapeHtml(meta.guildName)}</title>
<style>
:root{--bg:#16171a;--card:#1c1e23;--border:#2c2f36;--text:#ececee;--muted:#8e939b;--accent:#c8ccd4}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 "Segoe UI",system-ui,sans-serif}
header{padding:24px 28px;border-bottom:1px solid var(--border)}h1{margin:0 0 6px;font-size:22px}
.info{color:var(--muted);font-size:13.5px;display:flex;flex-wrap:wrap;gap:6px 18px}
main{max-width:920px;margin:0 auto;padding:18px 28px 60px}
.answers{background:var(--card);border:1px solid var(--border);border-radius:6px;padding:14px 18px;margin-bottom:18px}.answers p{margin:4px 0 12px}
.msg{display:flex;gap:14px;padding:10px 0;border-bottom:1px solid var(--border)}.avatar{width:40px;height:40px;border-radius:50%;flex:0 0 auto;background:var(--card)}
.meta{display:flex;align-items:baseline;gap:8px}.name{font-weight:600}.bot{font-size:10px;background:var(--accent);color:var(--bg);border-radius:3px;padding:0 4px;font-weight:700}time{color:var(--muted);font-size:12px}
.content{word-wrap:break-word}.embed{border-left:3px solid var(--accent);background:var(--card);padding:8px 12px;margin-top:6px;border-radius:0 4px 4px 0}.embed p{margin:4px 0 0}
.file{display:inline-block;margin-top:6px;color:var(--accent)}a{color:var(--accent)}code,pre{background:var(--card);border:1px solid var(--border);border-radius:4px;padding:0 4px}pre{padding:8px;white-space:pre-wrap}
footer{text-align:center;color:var(--muted);font-size:12px;padding:20px}
</style></head><body>
<header><h1>Ticket #${meta.ticketNumber} · ${escapeHtml(meta.category)}</h1>
<div class="info"><span>${escapeHtml(meta.guildName)}</span><span>Ouvert par ${escapeHtml(meta.ownerName)} le ${date(meta.openedAt)}</span><span>Fermé par ${escapeHtml(meta.closedBy)} le ${date(meta.closedAt)}</span><span>${messages.length} message(s)</span></div></header>
<main>${answers}${body || '<p class="info">Aucun message.</p>'}</main>
<footer>Transcript généré par ${escapeHtml(botName())}</footer>
</body></html>`;
}
