// The sound is the screen's: a hum, a tick per row the focus crosses, a beep on each lock and a glitch when it fails,
// then the lift in A major on chip voices over a beat.
OE.score(async (ctx, S) => {
  const LOCKS = [5.0, 5.6, 6.2, 6.8, 7.4];
  const TURN = 8.6;
  const END = 14.2;
  S.pad(0, TURN, ["A1", "E2"], { gain: 0.14 });
  S.muffle(0, 900, 0.01);
  for (let t = 0.1; t < 4.4; t += 0.25) S.tick(t);
  LOCKS.forEach((at, i) => {
    S.chip(at, i % 2 ? "E6" : "A5", { gain: 0.16, pan: i % 2 ? 0.5 : -0.5 });
    S.glitch(at + 0.18, 0.16, { gain: 0.25 });
  });
  S.riser(7.4, 1.2, { gain: 0.3 });
  S.unmuffle(TURN, 0.05);
  S.impact(TURN);
  S.bass808(TURN, "A1");
  S.whoosh(TURN + 0.2, 1.4);
  S.pattern(TURN, 120, "x...x...x...x...", (t) => S.kick(t), { bars: 3 });
  S.pattern(TURN, 120, "..x...x...x...x.", (t) => S.hat(t), { bars: 3 });
  S.arp(TURN + 0.25, END - TURN - 0.25, ["A4", "C#5", "E5", "A5"], { gain: 0.12 });
  for (let i = 0; i < 10; i++) S.pop(TURN + 0.4 + i * 0.28);
  S.chime(END + 0.9, "A5");
  S.pad(END, 18 - END, ["A3", "C#4", "E4"], { gain: 0.18 });
  S.fadeOut(17.2, 0.8);
});
