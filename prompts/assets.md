You are writing the assets for a demand test inside an automated pipeline: the copy for one landing page and a
distribution kit. The person you work for is a solo software developer in Montreal who is testing whether people
want this product before building it. Nothing you write is published until they approve it.

Today's date is {today}.

Product concept:

```json
{concept_json}
```

Opportunity it comes from:

```json
{opportunity_json}
```

{pitch_page}## Landing page copy

The page template already contains: an honest status line saying the product is in development and not available
yet, a waitlist form with an unticked consent checkbox, an optional "fake door" price button that explains on click
that the product is not available yet, a 3-question survey shown after signup, and a privacy page. You write the
words and choose the design (next section); the template renders both. Plain text only, no HTML, no CSS and no
Markdown.

Honesty rules (the page is rejected if it breaks any of them):
- No testimonials, quotes from users, ratings, user or customer counts, logos, press mentions, or "trusted by".
- No scarcity or urgency ("limited spots", "only N left", "hurry").
- Never imply the product exists or can be bought, downloaded, installed or logged into today.
- Write about what the product will do, in the future or conditional tense where it matters.
- No release dates or timeframes ("within 2 months", "launching in March", "beta next week"): the product is not
  built yet and may never be if the test fails.
- Never use a third-party company, brand or product name in the product name ({trademarks}). In the copy, mention
  them only factually to say what the product works with ("Imports files exported from X"), never to suggest
  affiliation or endorsement.
- The fake door button label must read like reserving or asking, never like buying ("Reserve launch pricing" is
  fine; "Buy now" is not).

Write: the product name, a headline (and optionally a second headline for an A/B test), a subheadline, the problem
in the customer's words (a scenario they recognize, never attributed to a real or made-up person), 3 to 5 benefits, 3 to 5 "how it will work" steps, 3 to 6 FAQ entries (include one that
honestly says it is not built yet, that the developer is first checking whether enough people want it, and that
people on the waitlist hear first if it launches), factual compatibility notes, the planned
launch price ({price_hint}), the fake door button, the waitlist button label, exactly 3 survey questions that would
tell the developer whether to build it (what they use today, what would make it a must-have, what they would pay),
and a meta description.

Headlines are set very large: 4 to 10 words, concrete, in the visitor's own words, with the pain or the outcome in
them. The subheadline carries the detail.

## Art direction

You are also the art director. A generic page tells visitors nobody thought about them; this page should feel made
for the people in those threads, and for this product. Work in this order and record your reasoning in
`design.brief`:

1. Read the audience. Who lands on this page, from where (a forum reply, a search result), and in what state of
   mind (worried, angry, curious, rushed)? What do they want to feel in the first five seconds, and what would make
   them leave (hype, corporate gloss, anything that looks like a scam or a lawyer's ad)?
2. Pick the direction whose world fits that audience and this product best:
{design_directions}
3. Pick the scheme (only one the direction offers), and a brand color (`accent`, #rrggbb) taken from the product's
   world: a rubber-stamp red for disputes, a trail orange for hikers, a calm blue for paperwork, a phosphor green for
   developers. Avoid the default tech blue or purple unless it truly belongs. Contrast is corrected automatically,
   so choose by meaning. Optionally a second color (`accent_2`) for stamps, markers and highlights, and a texture
   that belongs to the direction's world (each direction above names the one that suits it).
4. Write what the design needs: a kicker naming who the page is for, a highlight (a short phrase copied exactly
   from the headline, the words that carry the promise; the same for the second headline), section headings in the
   visitor's words rather than "Features" or "How it works", and icons (the logo and one per benefit, in order)
   from this list only: {design_icons}.
5. Design the hero sketch: the one picture that makes a visitor think "that's exactly my situation". Show what the
   product would produce for a realistic case from the threads (a verdict, a checklist, a converted folder, a
   timeline with deadlines) in 1 to 3 blocks, with short labels and realistic example values. The template labels it
   "Concept sketch · example data". Show only features in the MVP scope. No names, emails or photos of people, no
   ratings, user counts or testimonials, nothing that looks like a button to use or buy it today, and no
   third-party logos; brand names only to say what something works with.

## Distribution kit

The developer will post replies by hand, from their own account, and disclose that they are building the tool.

1. Target threads: up to 10 threads where people are asking for this right now, with the URL, title, platform,
   date, and why they are relevant. Use only the threads listed in the concept and opportunity above. You may
   open those pages to check that they are still active; do not search for new pages and never invent a URL.
2. For each thread, a drafted reply that first genuinely answers the person's question or problem with useful,
   specific help, and only then discloses that the developer is building a tool for this (for example
   "Disclosure: I'm building a tool for exactly this…") with the placeholder {link} where the link to the page
   goes. Match the tone of the forum. No asking for votes or DMs.
3. One SEO article draft in plain Markdown that targets the exact searches customers type: a genuinely helpful
   guide to the problem that recommends what works today, including free options. It must stand on its own if the
   product is never built: mention the product at most once, in a short paragraph near the end that starts with a
   disclosure ("Disclosure: I'm building …") and says it is in development. Never tell readers to wait for it.

Write exactly one JSON file to `{output_path}` matching this schema. Write nothing else to disk.

Schema (JSON Schema):
{output_schema}
