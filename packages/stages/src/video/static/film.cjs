#!/usr/bin/env node
// The film studio's command, installed read-only as ./film in a video job's working directory.
//
// It holds no logic and no secrets: it hands its arguments to the pipeline's studio through files in .studio/
// (a request, then the answer), and prints the answer. The studio does the work (renders, frames, generated media,
// the budget) outside the agent's process. No network: it works inside any sandbox that lets the agent write its
// working directory.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DIR = path.join(__dirname, ".studio");
const ALIVE = path.join(DIR, "alive");
/** How long one call waits before handing back (shells often stop a command after 2 minutes). */
const WAIT_SEC = Math.max(5, Number(process.env.FILM_WAIT_SEC) || 100);
const STILL_WORKING = 75;

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * The studio removes `alive` when it stops; while it runs it touches the file every second or so. A long render or
 * another job can hold the worker for a while between touches, so only a long silence counts as stopped.
 */
function aliveNow() {
  try {
    const at = Number(fs.readFileSync(ALIVE, "utf8"));
    return Number.isFinite(at) && at > 0 && Date.now() - at < 120000;
  } catch {
    return false;
  }
}

/** Stopped only when the studio has looked stopped for 5 s in a row: one odd read is never the answer. */
function studioAlive() {
  const until = Date.now() + 5000;
  while (Date.now() < until) {
    if (aliveNow()) return true;
    sleep(250);
  }
  return aliveNow();
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function wait(id) {
  const answer = path.join(DIR, "answers", `${id}.json`);
  const progress = path.join(DIR, "progress", `${id}.txt`);
  const until = Date.now() + WAIT_SEC * 1000;
  while (Date.now() < until) {
    const a = readJson(answer);
    if (a) {
      process.stdout.write(`${String(a.text ?? "").trimEnd()}\n`);
      process.exit(typeof a.exit === "number" ? a.exit : 0);
    }
    if (!studioAlive()) {
      process.stderr.write("The studio is not running (it only runs while the pipeline is running this film's job).\n");
      process.exit(2);
    }
    sleep(250);
  }
  let note = "";
  try {
    note = fs.readFileSync(progress, "utf8").trim().split("\n").pop() || "";
  } catch {}
  process.stdout.write(`Still working on request ${id}${note ? ` (${note})` : ""}.\nRun \`./film wait ${id}\` to keep waiting for its answer.\n`);
  process.exit(STILL_WORKING);
}

const argv = process.argv.slice(2);
if (argv[0] === "wait") {
  if (!argv[1] || !/^[a-z0-9-]+$/.test(argv[1])) {
    process.stderr.write("usage: ./film wait <request id>\n");
    process.exit(2);
  }
  wait(argv[1]);
}
if (!studioAlive()) {
  process.stderr.write("The studio is not running (it only runs while the pipeline is running this film's job).\n");
  process.exit(2);
}
const id = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
fs.mkdirSync(path.join(DIR, "requests"), { recursive: true });
const file = path.join(DIR, "requests", `${id}.json`);
fs.writeFileSync(`${file}.tmp`, JSON.stringify({ id, argv, cwd: process.cwd() }));
fs.renameSync(`${file}.tmp`, file);
wait(id);
