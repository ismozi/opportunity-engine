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
  /** What it can't be made without: generated images, or a music track (dealt only when the film has them). */
  needs?: ReadonlyArray<"images" | "music">;
}

export const FILM_FORMS: readonly FilmForm[] = [
  {
    id: "depth-diorama",
    name: "A painted world in depth",
    idea: "One generated key visual of these people's world, given depth: the camera flies into the picture as if it were a real place, past foreground layers, and the world breathes with the music. The product appears inside that world, not on top of it.",
    fits: "products about a place, a mood or an inner life (a commute, a kitchen at 2 a.m., a stadium, a mind); anything where 'imagine being there' is the hook.",
    build: "a krea-2 or krea-2-large image with depth: true (and a cutout of the subject as its own layer in front); oe/fx.js imagePlane with the depth map, the camera pushing and orbiting on beat-timed springs, uAmount riding OE.music.bass(t); a second image of the same world (style_of) for the turn; post with bloom, grain and a little chroma.",
    sound: "a track with a long intro and a clear drop where the camera breaks through to the product; generated foley from that world (rain on glass, a crowd, a kettle) under the music.",
    trap: "a slow Ken Burns pan over a pretty picture; the camera must travel and the depth must be felt.",
    needs: ["images"],
  },
  {
    id: "disintegration",
    name: "Picture to dust and back",
    idea: "The problem is a picture that holds, then shatters into thousands of particles on the hit, the particles swirl, and they re-form as the product's answer (the same subject, changed, or the product itself).",
    fits: "products that break a bad habit, dissolve a mess, replace an old way; any before and after with one violent turn.",
    build: "two generated images in one style (style_of), each with a cutout; oe/fx.js particles of the first, uDisperse driven to 1 on the strongest hit (OE.music.hits) with uStagger from the point of impact, uDisperse of the second from 1 to 0 as it gathers; the camera orbits during the swirl; bloom on the dust.",
    sound: "tension held under a muffle, a generated shatter or whoosh on the hit with the music ducked, the drop as the new picture assembles.",
    trap: "particles as decoration everywhere; it is one event, timed to one hit.",
    needs: ["images"],
  },
  {
    id: "audio-sculpture",
    name: "The song is the set",
    idea: "The soundtrack is the landscape: its spectrogram is carved into a terrain or a canyon the camera flies over, and one object from these people's world stands in it, reacting to the kick. You see the music.",
    fits: "products about rhythm, focus, energy, noise and quiet, routines; people for whom sound matters (music, sport, sleep, study).",
    build: "oe/fx.js spectrumTerrain (canyon: true for a valley of the lows) with mesh.update(t), the camera low over it; a generated object as an imagePlane or particles hovering at the horizon, scaled by OE.music.pulse; post with bloom and grain; the product reveal on the drop where the terrain explodes into peaks.",
    sound: "a track with a strong, varied spectrum (sub drops, silences, a bright top line) and a real silence before the drop, so the landscape has valleys.",
    trap: "a music visualiser with a logo; the object and the product must be the subject, the terrain their world.",
    needs: ["music"],
  },
  {
    id: "bullet-time",
    name: "Beat freeze",
    idea: "On every beat the moment freezes while the camera keeps moving around it, and each freeze relights the whole scene in a new colour: the problem examined from every side, then the product unfreezes time.",
    fits: "products about a decisive moment, a split second, a mistake you replay, reflexes, attention.",
    build: "OE.freeze(t, OE.music.downbeats, 0.4) for the subject's time while the camera uses the real t; a 3D or depth scene (imagePlane with depth, or particles) so the orbit shows parallax; post tint/duotone switching per freeze; the freezes stop when the product arrives.",
    sound: "a driving track with clear downbeats; a reverse-cymbal or tape-stop sample into each freeze, a hit when time restarts.",
    trap: "freezing a flat picture (no depth, no orbit) looks like a stutter, not bullet time.",
    needs: ["music"],
  },
  {
    id: "machine-vision",
    name: "The machine sees it",
    idea: "We watch a scene from these people's lives through a vision system: boxes snap onto things, coordinates tick, labels lock, lines connect what matters, until the system finds what the product finds.",
    fits: "products that notice, track, detect, organise or read something for you; anything with an AI wedge that should feel precise, not magic.",
    build: "a generated photographic scene (krea-2-large); HTML boxes and mono labels (real words, readable: they are text) that spring onto regions on the beat, dashed connector lines in SVG, a dithered or halftone post pass, quick crop-ins on the region being read; the end card keeps the boxes.",
    sound: "dry clicks and data blips on every lock (generated or kit ticks), a pulse underneath, a bigger tone when the key thing is found.",
    trap: "fake numbers presented as results; the labels name things in the picture, never invented stats.",
    needs: ["images"],
  },
  {
    id: "impact-frames",
    name: "Impact frames",
    idea: "An illustrated character from the product's world in key-frame poses that cut on the beat against flat colour fields, with speed lines, sunbursts and smears; each hit knocks pieces off into particles.",
    fits: "playful, energetic, competitive or youthful products; sport, games, creativity, anything with a hero moment.",
    build: "three or four krea-2 images of one character in one style (style_of on the first), each with a cutout; hard cuts on downbeats between flat or pattern backgrounds (CSS or SVG), a 2–3 frame white flash and a camera shake on each impact, particles from the cutout on the biggest hit.",
    sound: "a high-energy track with hard drums; generated swooshes and impacts on every cut, a crowd or a shout-free cheer on the finale.",
    trap: "a slideshow of pretty frames; every cut must be an impact with motion in and out of it.",
    needs: ["images"],
  },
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
    build: "SVG paths drawn with OE.draw for arrows, circles, underlines, crossings-out and simple shapes; Caveat for the handwriting; OE.boil for line jitter at 8 fps; a paper or graph background; the text is short and the drawings do the explaining. Any figure (a hand, a face, an animal, a detailed object) is a generated ink-line image with a cutout, revealed by a mask as if drawn, never a path you draw yourself; without images, keep to marks and simple shapes.",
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
    build: "a simple geometric character (an object with eyes, a shape) rigged in SVG with transforms, or a generated character's cutout poses: anticipation, squash and stretch, overlap, follow-through; simple sets; a camera that frames the acting; words only on the end card (and one line at most before it). Never a detailed figure drawn in code.",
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
    trap: "ingredients as generic icons, or drawn in code, instead of generated cutouts of things these people would recognise.",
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
    idea: "Cuts every third of a second, stickers, zoom punches, word-by-word captions, reaction stickers and a running gag: fast and funny, made for people who live online.",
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
    id: "object-study",
    name: "One object, explored like a planet",
    idea: "A single object from these people's world, and nothing else, for the whole film: the camera orbits it, falls into it and travels along it from a wide view to extreme macro, focus pulling as it goes, until its surface becomes a landscape. The product is what the object turns out to hold, or what it becomes on the last push.",
    fits: "products built around one thing people handle every day (a key, a receipt, a pill, a string of messages, a ball); anything whose world fits in a hand.",
    build: "one shader (oe/fx.js shader): the object as a raymarched form of simple primitives (beads on strings, rings, tiles, cells) with depth of field from the focus distance and a single light; the camera path one continuous spring-eased move per section; post with grain or a dither for a monochrome stipple, or soft gloss for colour. Or a generated cutout in imagePlane layers at real depths.",
    sound: "the object's own sound, magnified: a hum that rises with the zoom, a tick or a bead-click on each beat, the room disappearing as the camera goes in, one deep hit when the surface opens.",
    trap: "a pretty screensaver that never arrives anywhere; the push must end on the product, and the object must be theirs, not a generic sphere.",
  },
  {
    id: "lens-on-flat",
    name: "A camera films a flat world",
    idea: "Something flat from their world (a screen, a form, a ticket, a poster, a bank statement) is drawn exactly in 2D, then filmed by a virtual camera with real optics: perspective, a focus that hunts and locks, refraction, a chromatic split, the screen's pixel grid up close. A tracker or the focus finds the one thing that matters on it, and the product is what the camera locks onto.",
    fits: "products about reading, finding or catching something on a screen or a page (a clause, a charge, an error, a deadline); people who stare at screens or paperwork.",
    build: "a 2D canvas drawn from t in OE.onFrame (shapes, glyph-like marks, a grid, never words: words stay HTML) passed as a channel to oe/fx.js shader, which casts each pixel's ray at a tilted plane, blurs by distance from the focus, splits RGB on a lock and shows an LED or pixel grid near focus; HTML words placed on top in step with the camera (CSS 3D transforms with the same matrix) and blurred with CSS filter when out of focus.",
    sound: "a hum under the room, a click per mark the camera passes, a panned beep on each lock, a riser into the turn, a chime and a sub hit on the product.",
    trap: "a phone mockup floating in space; the camera is inside the screen's world, and the optics must be felt (focus, depth, the grid).",
  },
  {
    id: "metamorphosis",
    name: "One material becomes another",
    idea: "The problem's material turns into the answer's: fur into fire, ink into smoke, a pile of paper into water, static into a clear tone. One transformation, held long enough to be hypnotic, timed to the music, and the product is the moment the new material settles.",
    fits: "products that turn a mess into order, fear into calm, noise into signal; anything whose before and after are two textures.",
    build: "oe/fx.js shader with the first material as a channel (a generated image or a canvas you draw): a domain warp from oeFbm moving along the luminance gradient, the warp's strength a spring through the turn, a palette map at the end; or particles from a cutout. One continuous change, not a cut.",
    sound: "the two materials heard: the first one's texture (crackle, rustle, hiss) bending into the second's (a roar, a pour, a pure tone), the change on the drop.",
    trap: "a filter preset over a still; the material must move like what it is becoming.",
  },
  {
    id: "living-poster",
    name: "A poster that breathes",
    idea: "A strict typographic poster (a Swiss grid, a few words in corners, one big title) whose one image is alive: made of dots, pixels, threads or tiles that drift, bloom and re-form with the music. The poster is the end card from the first frame; the film is its image waking up and the words arriving in their places.",
    fits: "products with a confident, design-literate audience; ideas whose promise fits in a title and a few small lines.",
    build: "a fixed HTML poster grid (the type) over a canvas or oe/fx.js shader drawing the image as a dot or pixel matrix from a generated image or a shape you build (each cell's size and colour from the source, offset by OE.noise and the spectrum); the image changes once, at the turn, into the product's answer.",
    sound: "a sparse electronic piece with room: each cell a tiny tick, swells under the bloom, one low note for the title.",
    trap: "a static poster with a slight wobble; the image must perform, and the type must stay disciplined.",
  },
  {
    id: "liquid-light",
    name: "Liquid light",
    idea: "The picture is light refracted through liquid glass: luminance becomes a surface, colours split as they bend, and the image melts, swirls and re-forms on the music. Something from their world surfaces from the liquid and clears into the product's answer.",
    fits: "products about feeling, calm, clarity, sleep, focus, beauty; moments that are more mood than mechanism.",
    build: "oe/fx.js shader: a height field from oeFbm (or the luminance of a channel), its gradient as the refraction normal, the three colour channels sampled at different refraction strengths, a slow swirl in polar coordinates, then the field flattening (a spring) so the source image resolves; post with a little bloom.",
    sound: "a glassy, wet sound world: pads through a filter that opens with the swirl, droplets on beats, the track clearing into a clean chord as the image resolves.",
    trap: "a lava-lamp loop that says nothing; something from their world must emerge and the resolve must be the turn.",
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

/** What a film can use: the forms it can be made in. */
export interface FilmMeans {
  images: boolean;
  music: boolean;
}

export const formsFor = (means: FilmMeans, forms: readonly FilmForm[] = FILM_FORMS): FilmForm[] => forms.filter((f) => (f.needs ?? []).every((n) => means[n]));

/** A form id from output.json: a catalog id, or "own: <name>" for a form of the agent's own. */
export const formOf = (id: string): FilmForm | undefined => FILM_FORMS.find((f) => f.id === id.trim().toLowerCase());

/**
 * Three forms dealt for a film: a shuffle seeded by the job (so a retry gets the same hand), leaving out the forms the
 * recent films used, so a run of films doesn't settle into one look.
 */
export function dealForms(seed: number, recent: readonly string[], n = 3, means: FilmMeans = { images: false, music: false }): FilmForm[] {
  const used = new Set(recent.map((r) => r.trim().toLowerCase()));
  const all = formsFor(means);
  const pool = all.filter((f) => !used.has(f.id));
  const deck = (pool.length >= n ? pool : [...all]).slice();
  const rand = seeded(seed);
  shuffle(deck, rand);
  // A film that has generated media is dealt at least one form made for it, so the new means get used (in a hand
  // of two or more: a single dealt form is left to chance, so one form doesn't follow every film).
  const hand = deck.slice(0, n);
  if (n >= 2 && (means.images || means.music) && !hand.some((f) => f.needs?.length)) {
    const extra = deck.find((f) => f.needs?.length);
    if (extra) hand[n - 1] = extra;
  }
  return hand;
}

/** A seeded random generator (mulberry32): the same job gets the same hand on a retry. */
function seeded(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let r = Math.imul(a ^ (a >>> 15), 1 | a);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(deck: T[], rand: () => number): T[] {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return deck;
}

/**
 * Wild cards: places to steal a film from that are not product films (other disciplines, other media, other moods).
 * Two are dealt per film next to one form from the catalog, so the concepts don't all start inside the catalog: the
 * catalog kept films varied, and it also kept every film a version of one of its entries. Add to the list freely; a
 * wild card is a direction to look in, never a recipe.
 */
export const WILD_CARDS: readonly string[] = [
  "an album cover for these people's life, alive for twenty seconds",
  "a scientific instrument's readout of the problem (an oscilloscope, a seismograph, a microscope slide, a weather radar)",
  "a type specimen: one typeface, its letters doing what the product does",
  "a generative art piece on a gallery wall: a rule, a seed, emergence, and the product as the rule that changes",
  "the main title sequence of a cult film about these people",
  "a music video for one sound from their week",
  "a nature-documentary shot of an everyday object of theirs, as if it were a rare animal",
  "a museum's conservation scan (x-ray, infrared, raking light) of an object from their world",
  "a perfume ad's sensuality for something completely mundane",
  "one unbroken gesture in extreme slow motion (a pour, a tear, a fold, a drop)",
  "a perfect loop: the last frame flows back into the first",
  "a video game's attract mode, playing itself",
  "an architectural fly-through of something tiny",
  "a weather forecast for a feeling",
  "a sound you can see: the waveform, the groove or the vibration is the picture",
  "a stage lighting cue sheet: one bare stage, and light alone tells the story",
  "a demoscene intro: everything computed, nothing loaded, showing off to other coders",
  "a single drawing that redraws itself, line by line, into something else",
];

/** Two wild cards for a film, seeded by its job (the same on a retry). */
export function dealWildCards(seed: number, n = 2): string[] {
  return shuffle([...WILD_CARDS], seeded(seed * 7 + 3)).slice(0, n);
}
