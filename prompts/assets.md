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

## Landing page copy

The page template is fixed and already contains: an honest status line saying the product is in development and
not available yet, a waitlist form with an unticked consent checkbox, an optional "fake door" price button that
explains on click that the product is not available yet, a 3-question survey shown after signup, and a privacy page.
You write only the words. Plain text only, no HTML and no Markdown.

Honesty rules (the page is rejected if it breaks any of them):
- No testimonials, quotes from users, ratings, user or customer counts, logos, press mentions, or "trusted by".
- No scarcity or urgency ("limited spots", "only N left", "hurry").
- Never imply the product exists or can be bought, downloaded, installed or logged into today.
- Write about what the product will do, in the future or conditional tense where it matters.
- Never use a third-party company, brand or product name in the product name ({trademarks}). In the copy, mention
  them only factually to say what the product works with ("Imports files exported from X"), never to suggest
  affiliation or endorsement.
- The fake door button label must read like reserving or asking, never like buying ("Reserve launch pricing" is
  fine; "Buy now" is not).

Write: the product name, a headline (and optionally a second headline for an A/B test), a subheadline, the problem
in the customer's words, 3 to 5 benefits, 3 to 5 "how it will work" steps, 3 to 6 FAQ entries (include one that
honestly says it is not available yet and when you expect to know more), factual compatibility notes, the planned
launch price ({price_hint}), the fake door button, the waitlist button label, exactly 3 survey questions that would
tell the developer whether to build it (what they use today, what would make it a must-have, what they would pay),
and a meta description.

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
   guide to the problem (including free options that exist today), with a short, honest mention of the product
   being in development.

Write exactly one JSON file to `{output_path}` matching this schema. Write nothing else to disk.

Schema (JSON Schema):
{output_schema}
