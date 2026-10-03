import { TONES, type HeroVisual, type VisualBlock } from "@oe/core";
import { esc, icon, oneOf } from "./html";

/**
 * The hero's "concept sketch": what the product would produce, drawn from typed blocks. The label saying it is a
 * concept with example data comes from here, never from the agent.
 */
export const SKETCH_LABEL = "Concept sketch · example data";

const tone = (t: unknown) => `tone-${oneOf(t, TONES, "neutral")}`;
const sr = (text: string) => `<span class="sr">${esc(text)}</span>`;

const CHECK_STATE = {
  done: { cls: "is-done", icon: "circle-check", say: "Done: " },
  todo: { cls: "is-todo", icon: "", say: "To do: " },
  flag: { cls: "is-flag", icon: "triangle-alert", say: "Needs attention: " },
} as const;
const TIME_STATE = { past: "is-past", now: "is-now", next: "is-next", deadline: "is-deadline" } as const;

function ext(name: string): string {
  if (/[/\\]$/.test(name.trim())) return "DIR";
  const m = /\.([a-z0-9]{1,5})$/i.exec(name.trim());
  return m ? m[1]!.toUpperCase() : "FILE";
}

function block(b: VisualBlock): string {
  switch (b.type) {
    case "fields":
      return `<dl class="b b-fields">${b.rows.map((r) => `<div class="row ${tone(r.tone)}"><dt>${esc(r.label)}</dt><dd>${esc(r.value)}</dd></div>`).join("")}</dl>`;
    case "checklist":
      return `<ul class="b b-check">${b.items
        .map((i) => {
          const s = CHECK_STATE[oneOf(i.state, ["done", "todo", "flag"] as const, "todo")];
          return `<li class="${s.cls}"><span class="box" aria-hidden="true">${s.icon ? icon(s.icon) : ""}</span>${sr(s.say)}<span>${esc(i.text)}</span></li>`;
        })
        .join("")}</ul>`;
    case "files": {
      const list = (files: typeof b.from, cls: string) =>
        `<ul class="${cls}">${files.map((f) => `<li><span class="ext" aria-hidden="true">${esc(ext(f.name))}</span><span class="fname">${esc(f.name)}</span>${f.meta ? `<span class="fmeta">${esc(f.meta)}</span>` : ""}</li>`).join("")}</ul>`;
      return `<div class="b b-files">${list(b.from, "files-from")}<span class="files-arrow" aria-hidden="true">${icon("arrow-right")}</span>${sr("becomes")}${list(b.to, "files-to")}</div>`;
    }
    case "timeline":
      return `<ol class="b b-time">${b.events
        .map((e) => `<li class="${TIME_STATE[oneOf(e.state, ["past", "now", "next", "deadline"] as const, "next")]}"><span class="t-dot" aria-hidden="true"></span><span class="t-when">${esc(e.when)}</span><span class="t-label">${esc(e.label)}</span></li>`)
        .join("")}</ol>`;
    case "compare": {
      const side = (s: typeof b.left, cls: string) => `<div class="side ${cls}"><span class="s-label">${esc(s.label)}</span><strong class="s-value">${esc(s.value)}</strong>${s.note ? `<span class="s-note">${esc(s.note)}</span>` : ""}</div>`;
      return `<div class="b b-compare ${tone(b.tone)}">${side(b.left, "side-a")}<span class="vs" aria-hidden="true">vs</span>${side(b.right, "side-b")}${b.verdict ? `<p class="verdict">${esc(b.verdict)}</p>` : ""}</div>`;
    }
    case "meter": {
      const w = Math.round(Math.min(100, Math.max(0, Number(b.value) || 0)) / 5) * 5;
      return `<div class="b b-meter ${tone(b.tone)}"><p class="m-label">${esc(b.label)}</p><div class="m-track" role="img" aria-label="${w} percent"><span class="m-fill w-${w}"></span></div>${b.caption ? `<p class="m-cap">${esc(b.caption)}</p>` : ""}</div>`;
    }
    case "tree":
      return `<ul class="b b-tree">${b.items
        .map((item, i) => {
          const depth = Math.min(3, Math.max(0, Math.trunc(Number(item.depth) || 0)));
          const parent = (b.items[i + 1]?.depth ?? -1) > item.depth;
          return `<li class="d-${depth}${parent ? " is-parent" : ""}">${icon(item.icon, parent ? "folder-open" : "file-text")}<span class="t-label">${esc(item.label)}</span>${item.meta ? `<span class="t-meta">${esc(item.meta)}</span>` : ""}</li>`;
        })
        .join("")}</ul>`;
    case "excerpt":
      return `<div class="b b-excerpt">${b.label ? `<p class="x-label">${esc(b.label)}</p>` : ""}<p class="x-text">${esc(b.text)}</p></div>`;
    case "note":
      return `<p class="b b-note">${icon("sparkles")}<span>${esc(b.text)}</span></p>`;
  }
}

const FRAMES = ["document", "window", "card", "phone"] as const;

export function renderVisual(v: HeroVisual): string {
  const frame = oneOf(v.frame, FRAMES, "card");
  const bar =
    frame === "window"
      ? `<div class="viz-bar" aria-hidden="true"><span class="dots"><i></i><i></i><i></i></span><span class="viz-bar-title">${esc(v.title)}</span></div>`
      : frame === "phone"
        ? `<div class="viz-bar" aria-hidden="true"><span class="notch"></span></div>`
        : "";
  return `<figure class="viz viz-${frame}">
        <div class="viz-frame">
          ${bar}<div class="viz-body">
            <div class="viz-head"><p class="viz-title">${esc(v.title)}</p>${v.meta ? `<p class="viz-meta">${esc(v.meta)}</p>` : ""}</div>
            ${(v.blocks ?? []).map(block).join("\n            ")}
          </div>${v.stamp ? `\n          <span class="viz-stamp ${tone(v.stamp.tone)}">${esc(v.stamp.text)}</span>` : ""}
        </div>
        <figcaption class="viz-cap"><span class="viz-tag">${esc(SKETCH_LABEL)}</span>${v.caption ? ` <span class="viz-caption">${esc(v.caption)}</span>` : ""}</figcaption>
      </figure>`;
}
