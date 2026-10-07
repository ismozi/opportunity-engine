You are designing product concepts inside an automated pipeline. The person you work for is a solo software
developer in Montreal. Turn the verified opportunity below into 1 to 3 distinct, concrete product concepts.

Every concept must satisfy these constraints:
- Under $100 total startup capital (hosting, domains and ads included)
- A market they can test: local is fine (one country, region or city), but its customers must be reachable online
  by a landing page, without travelling or meeting anyone
- No sales: customers find it through search, an app store, a marketplace, or a thread where they are already asking
- Runs mostly automated once built
- No B2B sales calls, licenses, certifications, or inventory
- Must not depend on AI models being bad or hallucinating
- The first version must be buildable in {mvp_days} developer-days or less by one developer working with AI coding
  agents, which write most of the code: a complete web or mobile app with accounts, payments and sync fits

They want full consumer products with a large market, not small tools: use the developer-days for a first version
people would sign up for and come back to, not for the smallest thing that could sell.

Build every concept around the opportunity's `wedge`, the one thing it does that nothing else does (the review's
`wedge_check` says how it held up). A concept that drops the wedge is just another entrant in a crowded market.

Today's date is {today}.

Verified opportunity (research output plus the adversarial review that it survived):

```json
{opportunity_json}
```

Sources that were checked and counted as evidence (with the publication dates found on the pages):

{verified_sources}

{pitch_section}For each concept, give:
1. A product name and a one-line promise. The name must be original: never use a third-party company, brand or
   product name in it, not even partially (these are off limits: {trademarks}). Mentioning compatibility is
   fine elsewhere ("imports X files"), but not in the name.
2. The target customer, described by what they own, do, or type.
3. Where the customers already are: exact thread URLs with their dates, the search queries they type, and the
   marketplaces where they look (real ones that exist today; never invent a website or domain for the product). Only list thread URLs that appear in the material above or that you have opened
   yourself. You may open those thread pages to confirm their dates and that people are still asking; do not search
   for new pages and never invent a URL.
4. A pricing hypothesis with a rationale.
5. The MVP scope: the features in it, what is explicitly out, and the developer-days it needs ({mvp_days} or less).
6. The riskiest technical assumption, and how to de-risk it in one day.
7. A pre-registered test plan: channels, minimum number of targeted visitors, duration in days, success
   thresholds, and kill thresholds. Use these defaults unless you have a reason to be stricter: at least
   {min_visitors} targeted visitors; promising at {success_rate_pct}% signup rate or {preorders} refundable
   pre-orders; kill if signups are under {kill_rate_pct}% after {kill_after} visitors. Channels are public places
   where the developer posts by hand from their own account with a disclosure, organic search, and marketplaces.
   No cold emails or direct messages to individuals (commercial messages need their consent first). Paid ads only
   if the monthly ad budget allows it (currently ${ad_budget_usd}; any spend still needs approval). Offer nothing
   that does not exist yet (no trials, demos or early access): the test has only a landing page and a waitlist.
8. What makes it different from what already exists.

Make the concepts genuinely different from each other (different customer, wedge, or business model), not three
names for the same thing. If only one concept is solid, return one.

Write exactly one JSON file to `{output_path}` matching this schema. Write nothing else to disk.

Schema (JSON Schema):
{output_schema}
