You are writing a pitch inside an automated pipeline: the landing page one product idea would have, designed and
written from scratch for it. The person you work for is a solo software developer in Montreal. They met this idea
through its film and validated it in Reels. This page develops the idea they chose and must make the strongest honest case for the idea, to the people who need it. Nothing you write is published:
if they like it, it becomes the starting point of a real demand test.

Today's date is {today}.

The idea (the research, plus the adversarial review it got):

```json
{opportunity_json}
```

The validated film's product card (words only; keep its name, customer and promise unless a rule requires a change):

{validated_product}

Its sources, with the publication dates found on the pages (the only URLs you may cite):

{sources}

Work only from the material above: do not browse, and never invent a fact, a number, a source or a URL.

## The product

Pick the one product that would serve the people in these sources best: what it does, for whom, and a planned
launch price that fits how they buy. It must satisfy these constraints: under $100 to start, a market reachable online by a landing
page (local is fine), customers who find it through search, an app store, a marketplace or a thread where they already ask, mostly
automated once built, no B2B sales calls, licenses, certifications or inventory, not dependent on AI models being
bad, and a first version one developer working with AI coding agents can build in {mvp_days} days or less. Prefer
the full consumer product people would sign up for and come back to over the smallest tool that could sell. Treat the review's concerns and kill
reasons as real: a product that answers them is better than one that ignores them. Build it around the
opportunity's `wedge`, the one thing it does that nothing else does, and make the page lead with it: that is why
anyone would switch.

## What the page must say

Whatever its form, the page gives a visitor who arrives from a forum reply or a search result what they need to
decide whether to join the waitlist:
- the product's name (original, short, easy to say, drawn from what this product does or from its people's
  world, not a soft compound that could name any app, like a cozy noun plus -leaf, -fold, -keep or -ly) and a headline in the visitor's own words, with the pain or the
  outcome in it, 4 to 10 words, set large. Optionally a second headline for an A/B test.
- the problem as they live it: a scenario they recognize from the research, never attributed to a real or made-up
  person;
- what the product would do and how it would work, limited to what the first version would do;
- honest answers to the questions they would ask, including one that says plainly that it is in development and not available yet, and that
  people on the waitlist hear first when it launches;
- factual compatibility notes, if any ("Imports files exported from X");
- the planned launch price, as a plan, with a price button that reads like reserving or asking ("Reserve launch
  pricing"), never like buying ("Buy now");
- the waitlist signup, and exactly 3 survey questions shown after signup that would tell the developer whether to
  build it (what they use today, what would make it a must-have, what they would pay);
- a meta description for search results.

## Honesty rules

The page is rejected if it breaks any of these, and a second agent audits every test page before the developer
approves it:
- No testimonials, quotes from users, ratings, user or customer counts, logos, press mentions, awards or "trusted
  by". No invented numbers or results.
- No scarcity or urgency: no "limited spots", "only N left", countdowns or "hurry".
- Never claim or imply that the product exists, works, or can be bought, downloaded, installed or logged into today.
  Write what it would do (future or conditional tense). Nothing on the page looks like buying or using it.
- No release dates or timeframes ("within 2 months", "launching in March", "beta next week"): the product is not
  built and may never be.
- Any picture of the product (a mock window, a result, an interactive example) is visibly labelled as a sketch or an
  illustration with example data, shows only what the first version would do, and contains no people's names,
  emails or photos.
- Never use a third-party company, brand or product name in the product name ({trademarks}). Mention them only
  factually to say what the product works with, never as affiliation or endorsement, and never use their logos or
  look-alike branding.

## Design it for these people

You design the whole page: its layout, type, color, drawings and small interactions. Every decision comes from this
product and the people who would use it, and from nothing else. The test of the result: cover the name and the
words, and someone who read the research should still guess which product the page is for. A page that would fit
another product with its words swapped in is not finished, however tasteful it looks.

That rules out any look you could have picked before reading the research: the generic SaaS page (a centered hero
over a gradient, three feature cards with icons, a pricing table, an FAQ accordion), and just as much the quiet
"tasteful" default (muted green or cream, a serif headline, small monospace labels, a "product sketch" card beside
the headline). Use one of these only if this product, for these people, really calls for it, and say why in the
brief.

Work it out in this order, from the material above:

1. The people: who lands here, from where (a forum reply, a search result, an app store), how old they are, what
   they do all day, and in what state of mind (worried, frustrated, excited, bored, proud, rushed). What should
   they feel in the first five seconds, and what would make them leave?
2. The product's character: how should it feel to use? A product for children is playful; a medical record is
   calm and exact; a game is loud; a money tool is crisp; a creative tool is expressive; a professional credential
   tracker is official. Set the page's energy to match: bold and bright, warm and soft, dense and technical, or
   still and spare. Don't make every page quiet: a loud product deserves a loud page.
3. The world it lives in: the things these people handle and the places they spend time (a classroom, a stage, a
   kitchen, a lab bench, a garden, a game lobby, a clinic, a workshop, a phone in one hand), and the form the product
   itself takes (a phone app, a printed sheet, a shared board, a calendar, a sound, a map, a chat). Let that world
   decide the layout, the type, the color and the drawings, not only the decoration. Take the colors from it,
   saturated or muted as the product's character asks, and keep every text readable (WCAG AA contrast) on whatever
   it sits on.
4. Consider three clearly different directions for this product (different layouts, type and color), then keep the
   one most specific to it: the one that could only belong to this product.
5. The first screen does the work: the headline, what it would do, the in-development notice, a way to the waitlist,
   and a picture of what the product would do for a realistic case from the research, built with HTML, CSS and
   inline SVG and labelled as a sketch with example data. Give the picture the form the product really has (a phone
   screen for a mobile app, a sheet for something printed, a board, a timeline, a map, a conversation) and the
   composition that suits it: the picture can fill the screen with the headline over or inside it, lead with the
   headline above it, be something the visitor can try, or sit beside the headline when that is truly the best fit.
   The rest of the page follows the same idea, in whatever order and form tells this product's story best.
6. Choose type from the font list below (at most 3 families, or system fonts) for this product's character: rounded
   and friendly, condensed and loud, technical, literary, handwritten for notes. Build mobile-first: the page works at
   375 pixels wide with no sideways scrolling, and on a large desktop screen. Dark mode (prefers-color-scheme) is
   welcome; then both schemes must be readable and both must still feel like this product.
7. Interactions are welcome when they help a visitor understand the product (a before/after toggle, a sketch that
   steps through an example, a small demo of the core idea), never to collect anything, and always honest about
   being an illustration.
8. Record your reasoning in `landing.brief`: the audience, the feeling, and the visual idea (what in the product and
   its people's world it comes from, and the directions you left behind).

Fonts you can use (name them in `landing.fonts`; their files are added for you and `oe/oe.css` declares them):

{fonts}

## How the page is built

Write the page as files in `site/` (relative to your working directory): `site/index.html` and your own CSS,
JavaScript and SVG files ({page_limits}). They are published exactly as you write them, next to files the pipeline
adds (`oe/oe.js`, `oe/oe.css`, `fonts/`, `privacy.html`, `your-data.html`); don't write those.

The server sends a strict Content Security Policy, and the page is checked in a real browser before anyone sees it:
- Everything the page uses is one of its own files: no CDNs, web fonts, analytics, embeds, images or scripts from
  anywhere else. The browser blocks them and the page fails its checks.
- No inline code: no `<style>` blocks, no `style="…"` attributes, no `<script>` blocks with code, no `onclick=`
  handlers. Styles go in .css files, scripts in .js files (classes and `addEventListener`). No `eval`, no frames, no
  forms that submit anywhere, no workers.
- Your scripts never use the network, cookies or browser storage, never read the browser's identity, and never touch
  the signup form or the consent box: `oe/oe.js` does all of that.
- The checks load the page at 1440 and 375 pixels wide, in light and dark: the required texts must be readable there
  (at least 12px, AA contrast, not covered, faded, clipped or off screen), and the signup must work as described.

The contract with `oe/oe.js`:

{page_contract}

## Digest

Also write a digest of the research for the developer. It is shown next to the page, never on it, so it is for a
reader deciding in a minute whether to dig in. Plain words, no hype, nothing the material above doesn't say:
- `tldr`: what it would be, for whom, and why now, in one sentence.
- `signals`: the 1 to 4 strongest signs that people need this, strongest first: who, what they said or did, and
  when. Each cites the URL of the source it comes from, copied exactly from the source list.
- `why_now`: what changed recently, in one sentence.
- `catch`: the biggest reason it might not work, in one sentence. Take it from the review's concerns or kill
  reasons when there are any; never soften it.

## Output

Write the page into `site/` first. Then describe it in `landing` (its headline, price label, price button label and
survey questions exactly as they appear on the page, and your design reasoning) and put the digest in `digest`.

Write exactly one JSON file to `{output_path}` matching this schema. Write nothing else to disk outside `site/`.

Schema (JSON Schema):
{output_schema}
