import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { VIDEO_FILE_NAME, type VideoCircle, type VideoFeedback } from "@oe/core";
import { FFMPEG_HINT, ffmpegPath, videosDir } from "./render";

/** Outline the same normalized ellipse the reviewer drew, on the actual encoded source frame. */
export function circleOnFrame(frame: Buffer, circle: VideoCircle): Buffer {
  const png = PNG.sync.read(frame);
  const cx = (circle.x + circle.width / 2) * png.width;
  const cy = (circle.y + circle.height / 2) * png.height;
  const rx = circle.width * png.width / 2;
  const ry = circle.height * png.height / 2;
  const steps = Math.ceil(2 * Math.PI * Math.max(rx, ry) * 2);
  for (const radius of [2, 1]) for (let i = 0; i <= steps; i++) {
    const a = i / steps * Math.PI * 2;
    const x = Math.round(cx + rx * Math.cos(a));
    const y = Math.round(cy + ry * Math.sin(a));
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      if (x + dx < 0 || y + dy < 0 || x + dx >= png.width || y + dy >= png.height) continue;
      const at = ((y + dy) * png.width + x + dx) * 4;
      // High contrast outline, readable over light and dark material.
      const edge = radius === 2;
      png.data[at] = edge ? 0 : 80;
      png.data[at + 1] = edge ? 0 : 220;
      png.data[at + 2] = edge ? 0 : 255;
      png.data[at + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

/** No browser/client image is trusted: stills come from the exact source MP4, with feedback burned onto copies. */
export function placeFeedbackFrames(workdir: string, source: { file: string; durationSec: number }, notes: readonly VideoFeedback[]): string[] {
  if (!VIDEO_FILE_NAME.test(source.file)) throw new Error("Invalid source video filename");
  const mp4 = path.join(videosDir(), source.file);
  if (!existsSync(mp4)) return [];
  const dir = path.join(workdir, "feedback");
  mkdirSync(dir, { recursive: true });
  const frames: string[] = [];
  for (const [i, note] of notes.entries()) {
    const at = Math.min(note.at_sec, Math.max(0, source.durationSec - 0.05));
    const r = spawnSync(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-ss", String(at), "-i", mp4, "-frames:v", "1", "-vf", "scale=540:-2", "-f", "image2pipe", "-vcodec", "png", "-"], { maxBuffer: 8 * 1024 * 1024, timeout: 10_000 });
    if (r.error || r.status !== 0 || !r.stdout.length) throw new Error(`Couldn't extract feedback frame at ${note.at_sec}s: ${r.error ? FFMPEG_HINT : r.stderr.toString().slice(0, 300)}`);
    const file = `feedback/note-${i + 1}.png`;
    writeFileSync(path.join(workdir, file), note.circle ? circleOnFrame(r.stdout, note.circle) : r.stdout);
    chmodSync(path.join(workdir, file), 0o444);
    frames.push(file);
  }
  return frames;
}
