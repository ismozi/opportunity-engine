// The sound design over the generated track: the film's own foley (S.sample) on the picture's hits, the track
// muffled until the drop. The cut list comes from film.js (window.CUTS), which reads it from OE.music.
OE.score(async (ctx, S) => {
  const T = window.CUTS;
  const beat = 60 / (OE.music ? OE.music.bpm : 96);
  const has = (name) => name in OE.sounds;

  if (!OE.music) {
    // No track: a small church-piano score from the kit, so the film is never silent.
    const chords = [["G3", "B3", "D4"], ["D3", "F#3", "A3"], ["E3", "G3", "B3"], ["C3", "E3", "G3"]];
    for (let i = 0; i * 2 * beat < T.drop; i++) for (const n of chords[i % 4]) S.keys(i * 2 * beat, n, { gain: 0.1, wet: 0.5 });
    const up = [["A3", "C#4", "E4"], ["E3", "G#3", "B3"], ["F#3", "A3", "C#4"], ["D3", "F#3", "A3"]];
    for (let i = 0; T.clamp + i * 2 * beat < 20; i++) S.pad(T.clamp + i * 2 * beat, 2 * beat, up[i % 4], { gain: 0.08 });
    S.pattern(T.clamp, 60 / beat, "x...x...x...x...", (t) => S.kick(t), { bars: 3 });
  }

  // Heard through the wall until the capo clamps.
  S.muffle(0, 700);
  S.unmuffle(T.clamp, 0.08);

  if (has("page-turn")) S.sample(0.15, "page-turn", { gain: 0.7, pan: -0.2 });
  S.scribble(0.15, 0.6, { gain: 0.5 });
  S.scribble(0.95, 0.7, { gain: 0.5 });
  for (let i = 0; i < 4; i++) S.scribble(T.pressure + 0.5 + i * 2 * beat, 0.45, { gain: 0.45 });
  for (let x = T.pressure; x < T.drop - 0.8; x += beat) S.tick(x, { gain: 0.25, pitch: 2400 });

  // The gathering: a riser out of near silence, then the clamp.
  S.riser(T.drop - 0.4, T.clamp - T.drop + 0.4, { gain: 0.35 });
  if (has("boom")) S.sample(T.clamp, "boom", { gain: 0.9 });
  else S.impact(T.clamp);
  if (has("clamp")) S.sample(T.clamp, "clamp", { gain: 1 });
  else S.snap(T.clamp);
  S.duck(T.clamp, { depth: 0.6, release: 0.5 });
  for (let i = 0; i < 6; i++) S.tick(T.clamp + 0.05 + i * (beat / 4), { gain: 0.3, pitch: 1800 + i * 160 });

  // The end card: a whoosh up, the capo again on the name (higher, quieter), and the boom's tail under it.
  S.whoosh(T.end - 0.3, 0.6, { gain: 0.4 });
  if (has("clamp")) S.sample(T.end + 0.25, "clamp", { gain: 0.5, rate: 1.2, pan: 0.2, wet: 0.3 });
  else S.pop(T.end + 0.25, { pitch: 520, gain: 0.25 });
  if (has("boom")) S.sample(T.end + 0.25, "boom", { gain: 0.3, offset: 0.6, fadeIn: 0.2 });
});
