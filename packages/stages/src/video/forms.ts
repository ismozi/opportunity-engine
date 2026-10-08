/**
 * Film forms: the visual languages a pitch film can be made in. The Video prompt gets the whole catalog, a hand of
 * three dealt for this film (never a form the last films used), and the recent films to stay away from. The agent
 * picks the form that suits this product and its people (or invents one) and makes it its own: a form is a starting
 * idea, never a template. Distilled from what makes code-made motion films stop people scrolling: one strong formal
 * idea held from the first frame to the end card, a world that belongs to the product, sound that lands on the
 * picture. When real runs converge on a look, add a new form here rather than tightening the old ones.
 */

export interface FilmForm {
  id: string;
  name: string;
  /** The formal idea, in a sentence or two. */
  idea: string;
  /** Products and people it tends to suit. */
  fits: string;
  /** How to build it on the runtime. */
  build: string;
  /** What the soundtrack does. */
  sound: string;
  /** The way it goes wrong. */
  trap: string;
}

export const FILM_FORMS: readonly FilmForm[] = [
  {
    id: "continuous-zoom",
    name: "One continuous zoom",
    idea: "The camera never cuts: it dives through nested worlds, each one hidden inside an object of the last (a window, a screen, a pupil, the counter of a letter), or pulls out from a detail to the whole picture.",
    fits: "products about scale, journeys, getting from a mess to an overview, or from one moment to a whole life.",
    build: "One camera transform with exponential scale (scale = Math.pow(k, t)) toward a fixed point; each world is a layer at its own depth; swap a layer out only when the next fills the frame; spend about the same time per tenfold zoom so the speed feels constant.",
    sound: "a continuous rising bed (riser, swell, a pad that keeps climbing) with a hit as each world arrives; the end card is where it finally resolves.",
    trap: "worlds that don't connect: each one must come out of the previous one, or it's just cuts with zooms.",
  },
  {
    id: "one-shape",
    name: "One shape, never cut",
    idea: "A single element morphs through the product's states (a button, a card, a pin, a bubble, a timer, the end card), changing size, corner radius and color on springs while its content swaps; a pointer drives every change.",
    fits: "apps with a clear flow of a few screens or gestures; anything whose promise is that something becomes simple.",
    build: "OE.springs for width, height, radius and color per state change; content enters after the container starts to morph and leaves before the next morph (each text its own in and out); the camera reframes so each state fills the frame; a small overshoot at most.",
    sound: "one crisp interface sound per change on a 120 BPM grid (OE.grid), over a minimal pulse or none; every morph lands on a beat.",
    trap: "bouncy easing and overlapping text in mid-morph; it must feel precise, not playful.",
  },
  {
    id: "type-architecture",
    name: "Typographic architecture",
    idea: "The words physically build the argument: a heavy word becomes a beam, a weight, a wall, an opening, a floor, and the last line stands on what the earlier words built.",
    fits: "products about pressure and relief, rules, effort, building something up, or saying a hard thing plainly.",
    build: "big type in HTML or SVG; the letters themselves do the structural work (a word bends a baseline, a counter becomes a window); each line is readable before it turns into structure; one moment of complete stillness before the turn.",
    sound: "sparse and structural: low thuds, creaks, a held string note, silence as punctuation, one resolving chord when the floor is complete.",
    trap: "drawings behind the text instead of the letters doing the work.",
  },
  {
    id: "street-poster",
    name: "Street-poster kinetic type",
    idea: "Scream type slams in on the beat in a strict two- or three-ink palette, with print misregistration on impact frames, wipes through the letterforms and hard smash pans: a poster that moves.",
    fits: "bold, urgent, or defiant products; people who are fed up; anything with a sharp one-line truth.",
    build: "per-letter springs (OE.split + OE.spring) staggered by a 16th note; on hits only, two copies offset 2–4 px in the other inks; camera punch-ins of about 1.0 → 1.08 and horizontal smash pans on the grid; at most five words per slam.",
    sound: "hard drums from S.pattern, an 808 (S.bass808), stabs (S.stab), a hit on every slam, the music muffled (S.muffle) until the drop.",
    trap: "too many words per slam and soft gradients; it must stay flat, loud and graphic.",
  },
  {
    id: "paper-theatre",
    name: "Paper cut-out theatre",
    idea: "Flat cut-paper layers with torn edges and soft shadows slide on rails like a toy stage, or silhouettes play behind a backlit paper screen.",
    fits: "warm, family, memory, craft, local, or children's products; anything tender.",
    build: "SVG shapes with a paper grain (feTurbulence) and drop shadows; parallax layers; motion stepped on twos (OE.steps(t, 12)) for a handmade feel; a slight wobble (OE.boil) on the cut edges.",
    sound: "music box (S.musicBox), plucked strings, paper rustles (S.paper) on every move, a little room tone.",
    trap: "smooth 30 fps vector motion, which kills the handmade feel.",
  },
  {
    id: "ink-doodle",
    name: "Hand-drawn ink and pencil",
    idea: "Lines draw themselves, doodles boil, arrows and circles annotate, words get crossed out and rewritten by hand: a notebook that explains itself.",
    fits: "learning, music, writing, planning, hobbies; people who take notes; anything that changes something written.",
    build: "SVG paths drawn with OE.draw; Caveat for the handwriting; OE.boil for line jitter at 8 fps; a paper or graph background; the text is short and the drawings do the explaining.",
    sound: "pencil scribbles (S.scribble) on every stroke, pops, a light plucked melody, maybe a whistle-like lead.",
    trap: "a slideshow of handwritten sentences; the drawing is the story.",
  },
  {
    id: "halftone-collage",
    name: "Halftone xerox collage",
    idea: "Photocopied cut-outs, halftone dots, tape, stamps and newspaper type, misaligned on purpose, animated like stop-motion: a zine come alive.",
    fits: "indie, underground, activist, music, nostalgia, or anything about paperwork and documents.",
    build: "SVG patterns for halftone dots, feTurbulence grain, cut-outs with white borders and hard shadows, rotated stickers; everything moves on twos; a stamp or tape lands on each beat.",
    sound: "lo-fi drums, tape hiss (S.crackle), stamp hits (S.thud), paper (S.paper), a bass line with attitude.",
    trap: "a clean vector look with a texture laid on top; it needs real roughness.",
  },
  {
    id: "pixel-sprite",
    name: "Pixel-art sprite story",
    idea: "A tiny character in a low-resolution world lives the problem and finds the way out, like a level of an old handheld game.",
    fits: "retro tech, old devices and formats, games, hobbyists, nostalgia; anything playful.",
    build: "a canvas at a low logical resolution (e.g. 180×320) scaled up with imageSmoothingEnabled = false and image-rendering: pixelated; a fixed palette of about 16 colors; positions rounded to whole pixels; poses at 8–12 fps; Silkscreen for labels.",
    sound: "chip leads and arpeggios (S.chip, S.arp with the chip instrument), coin and zap effects, a square-wave bass.",
    trap: "smooth sub-pixel motion and gradients; every pixel sits on the grid.",
  },
  {
    id: "silent-short",
    name: "A wordless short with a character",
    idea: "A small character (an object with eyes, an animal, a figure in silhouette) wants something, hits the problem, finds the turn and gets the payoff; the sound tells half the story; one recurring visual anchor carries it.",
    fits: "products with an emotional core; everyday frustrations that anyone recognises without words.",
    build: "an SVG character rigged with transforms: anticipation, squash and stretch, overlap, follow-through; simple sets; a camera that frames the acting; words only on the end card (and one line at most before it).",
    sound: "foley for every action (S.thud, S.boing, S.pop, S.glass), a small theme that changes key at the turn.",
    trap: "a story that needs captions to make sense: then it isn't this form.",
  },
  {
    id: "sound-machine",
    name: "The machine that plays the song",
    idea: "A visible contraption (marbles, dominoes, levers, a marble run, bouncing letters) plays the score: every note comes from a visible collision, and the machine assembles the product's promise.",
    fits: "products about automation, flow, routines, chain reactions, or things that finally fit together.",
    build: "trajectories computed from t (parabolas and arcs, never accumulated physics); one list of collision times that both the picture and the score read, so each hit is exactly on its note.",
    sound: "every collision a pitched note (S.glass, S.pluck, S.musicBox, S.keys), adding up to a melody, then a groove when the machine completes.",
    trap: "notes that don't land on the visible hits; the sync is the whole trick.",
  },
  {
    id: "data-poem",
    name: "A data poem",
    idea: "One true number or mechanism from the research, made beautiful and felt: dots that are people, a line that is a year, a map that fills, a pile that grows. Simulate the real thing rather than drawing a picture of it.",
    fits: "products whose problem is big but invisible, or whose research has a striking real figure.",
    build: "canvas or SVG; counts, dates and proportions taken only from the research and the page (never invented, never rounded up); one idea per scene with the number set huge.",
    sound: "sparse piano or strings, a tick per element that thickens into a texture as the numbers grow.",
    trap: "an invented or dressed-up number; if the research has none, choose another form.",
  },
  {
    id: "title-sequence",
    name: "Main title sequence",
    idea: "The product is treated as a prestige series and this is its opening titles: slow, moody close-ups of its world (textures, objects, light, hands), type set like credits, a build to the title card.",
    fits: "products with gravity: legal, health, money, care, craft, or anything people take seriously.",
    build: "macro abstractions in SVG or canvas (an object in extreme close-up, light sweeping across it), slow drifts and rack-focus blurs, letterspaced credit type, a hard cut to the title.",
    sound: "a drone and a pulse (S.strings, S.bass), a low motif, one big hit on the title.",
    trap: "generic 'cinematic' shapes; every close-up must be an object from these people's world.",
  },
  {
    id: "assembly",
    name: "The recipe",
    idea: "The product is put together in front of us from its ingredients: each one (a feature as a physical thing from the people's world) drops in with its label and its amount, until the finished thing stands complete.",
    fits: "products that combine several things into one, kits, routines, recipes, plans, packs.",
    build: "a vertical stack or a container in the middle of the frame; ingredients fall in on springs with labels snapping beside them; the pile settles and becomes the product.",
    sound: "each ingredient its own sound (a pour, a clink, a thud), and the groove adds one layer per ingredient.",
    trap: "ingredients drawn as generic icons instead of things these people would recognise.",
  },
  {
    id: "split-life",
    name: "Two lives, side by side",
    idea: "The same moment lived twice at once, in two halves of the frame: without the product and with it. The halves move in step, then the 'with' side breaks away.",
    fits: "products that save time, stress or mistakes in a routine people repeat.",
    build: "two panes with the same choreography; a seam that slides as one side wins; the same objects in both, one side going wrong.",
    sound: "two versions of one melody, one sour and one sweet, panned left and right, resolving into one at the end card.",
    trap: "showing the product as if it works today: the 'with' side is what it would do.",
  },
  {
    id: "chaos-cut",
    name: "Meme-speed cut",
    idea: "Cuts every third of a second, stickers, zoom punches, word-by-word captions, drawn reactions and a running gag: fast and funny, made for people who live online.",
    fits: "young audiences, creators, games, anything with a sense of humour and an absurd everyday pain.",
    build: "a cut list on a fast grid (140 BPM and up), each cut a new composition in one consistent sticker style; a running joke that pays off at the end card.",
    sound: "punchy drums, snaps (S.snap), boings, glitches (S.glitch), a record-scratch stop before the punchline.",
    trap: "noise without a joke; it still needs one clear idea a viewer can repeat.",
  },
  {
    id: "interface-stage",
    name: "The interface as a stage",
    idea: "The product's own surface (its screen, a chat, a map, a document, a terminal) is the whole world: the camera flies over it and into details while a pointer performs, with the precision of a launch film.",
    fits: "tools whose value shows in one gesture on one surface.",
    build: "the interface built in HTML at a large scale, one continuous space with camera transforms, springs and typing; sample content clearly labelled as an example.",
    sound: "soft interface sounds (S.tick, S.pop, S.typewriter) on a beat grid over a clean pulse.",
    trap: "a slideshow of screens; it must move through one space.",
  },
  {
    id: "mosaic",
    name: "Tiles that flock",
    idea: "Everything is made of tiles (pixels, beads, stitches, letters, cards) that lift, flip, flock and click back into new pictures: the problem dissolves into the way out.",
    fits: "products that sort, organise, translate or turn chaos into order.",
    build: "a grid of elements or canvas cells, each with its own delayed spring toward its place in the next picture (targets computed from simple shapes or text); flips on a stagger.",
    sound: "clicks and clacks building a rhythm, a glassy pad, a chord when the picture locks.",
    trap: "random scatter that never lands on a picture.",
  },
  {
    id: "retro-broadcast",
    name: "Retro broadcast",
    idea: "A lovingly made period piece (a late-night TV ad, a public-service film, a game show on a curved screen) wrapping a modern product.",
    fits: "products with a nostalgic audience or a sense of humour about the past.",
    build: "scanlines and chroma offset with CSS and SVG filters, a slight barrel curve, era-true type from the font list, tracking glitches on cuts.",
    sound: "era synths, a jingle with a hook, organ or stabs, tape wobble.",
    trap: "mocking the people; the joke is on the era, never on them.",
  },
];

/** The catalog as the prompt shows it. */
export function filmFormsText(forms: readonly FilmForm[] = FILM_FORMS): string {
  return forms
    .map((f) => `- **${f.name}** (\`${f.id}\`): ${f.idea}\n  Suits ${f.fits}\n  Build: ${f.build}\n  Sound: ${f.sound}\n  Trap: ${f.trap}`)
    .join("\n");
}

/** A form id from output.json: a catalog id, or "own: <name>" for a form of the agent's own. */
export const formOf = (id: string): FilmForm | undefined => FILM_FORMS.find((f) => f.id === id.trim().toLowerCase());

/**
 * Three forms dealt for a film: a shuffle seeded by the job (so a retry gets the same hand), leaving out the forms the
 * recent films used, so a run of films doesn't settle into one look.
 */
export function dealForms(seed: number, recent: readonly string[], n = 3): FilmForm[] {
  const used = new Set(recent.map((r) => r.trim().toLowerCase()));
  const pool = FILM_FORMS.filter((f) => !used.has(f.id));
  const deck = (pool.length >= n ? pool : [...FILM_FORMS]).slice();
  let a = (seed * 2654435761) >>> 0 || 1;
  const rand = () => {
    a = (a + 0x6d2b79f5) | 0;
    let r = Math.imul(a ^ (a >>> 15), 1 | a);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return deck.slice(0, n);
}
