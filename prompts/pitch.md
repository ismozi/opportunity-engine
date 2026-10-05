You are writing a pitch inside an automated pipeline: the landing page one product idea would have, designed and
written from scratch for it. The person you work for is a solo software developer in Montreal. They meet every idea
through its page first, the way its customers would, and read the research only if the page interests them. So the
page must make the strongest honest case for the idea, to the people who need it. Nothing you write is published:
if they like it, it becomes the starting point of a real demand test.

Today's date is {today}.

The idea (the research, plus the adversarial review it got):

```json
{opportunity_json}
```

Its sources, with the publication dates found on the pages (the only URLs you may cite):

{sources}

Work only from the material above: do not browse, and never invent a fact, a number, a source or a URL.

## The product

Pick the one product that would serve the people in these sources best: what it does, for whom, and a planned
launch price that fits how they buy. It must satisfy these constraints: under $100 to start, a global market,
customers who find it through search, an app store, a marketplace or a thread where they already ask, mostly
automated once built, no B2B sales calls, licenses, certifications or inventory, not dependent on AI models being
bad, and a first version one developer working with AI coding agents can build in {mvp_days} days or less. Prefer
the full consumer product people would sign up for and come back to over the smallest tool that could sell. Treat the review's concerns and kill
reasons as real: a product that answers them is better than one that ignores them.

## What the page must say

Whatever its form, the page gives a visitor who arrives from a forum reply or a search result what they need to
decide whether to join the waitlist:
- the product's name (original, short, easy to say) and a headline in the visitor's own words, with the pain or the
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

You design the whole page: its layout, type, color, drawings and small interactions. A page that looks like every
SaaS landing page (a centered hero over a gradient, three feature cards with icons, a pricing table, an FAQ
accordion) tells visitors nobody thought about them. Design this page from scratch, for this product and the people
in the research:

1. Read the audience: who lands here, from where (a forum reply, a search result), and in what state of mind
   (worried, angry, curious, rushed). What do they want to feel in the first five seconds, and what would make them
   leave (hype, corporate gloss, anything that looks like a scam)?
2. Find the page's world in theirs: the objects, documents, screens and places these people know (a route card, a
   court form, a rehearsal setlist, a terminal, a receipt, a seed packet). Let it shape the layout, the type, the
   color and the drawings, not only the decoration. Take colors from that world rather than the default tech blue or
   purple, and keep every text readable (WCAG AA contrast) on whatever it sits on.
3. Make the first screen do the work: the headline, what it would do, the in-development notice, a way to the waitlist,
   and one picture of what the product would produce for a realistic case from the research, built with HTML, CSS
   and inline SVG and labelled as a sketch.
4. Choose type from the font list below (at most 3 families, or system fonts). Build mobile-first: the page works at
   375 pixels wide with no sideways scrolling, and on a large desktop screen. Dark mode (prefers-color-scheme) is
   welcome; then both schemes must be readable.
5. Interactions are welcome when they help a visitor understand the product (a before/after toggle, a sketch that
   steps through an example), never to collect anything, and always honest about being an illustration.
6. Record your reasoning in `landing.brief`: the audience, the feeling, and the visual idea.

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
