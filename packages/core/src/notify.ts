import { execFile } from "node:child_process";
import { and, desc, eq, isNull } from "drizzle-orm";
import { nowIso, type Tx } from "./db/client";
import { notifications, type Notification } from "./db/schema";
import { getSettings } from "./settings";

/**
 * Notifications (SPEC section 5): a row the dashboard shows + a macOS desktop notification.
 * Email (Resend) arrives in M3.
 */

export interface NotifyInput {
  kind: "blocked_no_harness" | "all_cooling_down" | "job_failed" | "approval_waiting" | "info";
  title: string;
  body?: string;
  link?: string;
  /** While an unread notification with this key exists, a new one is not created. */
  dedupeKey?: string;
}

export function notify(db: Tx, input: NotifyInput): Notification | undefined {
  if (input.dedupeKey) {
    const open = db
      .select()
      .from(notifications)
      .where(and(eq(notifications.dedupeKey, input.dedupeKey), isNull(notifications.readAt)))
      .get();
    if (open) return undefined;
  }
  const row = db
    .insert(notifications)
    .values({ kind: input.kind, title: input.title, body: input.body ?? "", link: input.link ?? null, dedupeKey: input.dedupeKey ?? null, createdAt: nowIso() })
    .returning()
    .get();
  if (getSettings(db).notifications.desktop) desktopNotify(input.title, input.body ?? "");
  return row;
}

function appleScriptString(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]+/g, " ")}"`;
}

/** Best effort; never throws. Disabled in tests. */
export function desktopNotify(title: string, body: string): void {
  if (process.env.OE_TEST || process.env.OE_NO_DESKTOP_NOTIFY) return;
  try {
    if (process.platform === "darwin") {
      execFile("osascript", ["-e", `display notification ${appleScriptString(body.slice(0, 200))} with title ${appleScriptString(`Opportunity Engine: ${title}`.slice(0, 120))}`], () => {});
    } else if (process.platform === "linux") {
      execFile("notify-send", [`Opportunity Engine: ${title}`, body.slice(0, 200)], () => {});
    }
  } catch {
    // ignore
  }
}

export function listNotifications(db: Tx, opts: { unreadOnly?: boolean; limit?: number } = {}): Notification[] {
  const q = db.select().from(notifications);
  return (opts.unreadOnly ? q.where(isNull(notifications.readAt)) : q).orderBy(desc(notifications.id)).limit(opts.limit ?? 50).all();
}

export function markNotificationRead(db: Tx, id: number | "all"): void {
  const q = db.update(notifications).set({ readAt: nowIso() });
  if (id === "all") q.where(isNull(notifications.readAt)).run();
  else q.where(eq(notifications.id, id)).run();
}
