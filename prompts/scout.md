I'm a software developer in Montreal looking for a side project that makes money using AI. I don't want generic ideas (local-business chatbots, Fiverr gigs, AI content on Etsy, "SaaS for X"). I want first-principles market opportunities: structural inefficiencies that exist for a specific reason, which AI or a recent change has just made exploitable by one developer.

My constraints:
* Under $100 of startup capital
* First revenue within 30 days
* Global market, not local
* No sales: customers find me through search, a marketplace, or a thread where they're already asking
* Runs mostly automated once built
* No B2B sales calls, licenses, certifications, or inventory
* Must not depend on AI models being bad or hallucinating, since models keep improving

What I'm looking for (the qualities, not a category):
* Demand already exists and is visible: people are searching, complaining, asking in threads, or voting on requests. I'm not creating demand.
* There is a specific structural reason nobody serves it well: incumbents' incentives, a cost structure that used to make it unprofitable, a barrier of skill, language or format, or a rule or event that created the need.
* Something changed recently (a technology cost collapse, a policy, a platform decision, a new data source or API, a market event) that makes it newly cheap for one developer to serve.
* The customers identify themselves. I can find them by what they type, where they post, or what they own, without prospecting.

Deadlines and shutdowns are ONE possible mechanism among many, and not a preferred one. Treat all mechanism types as equally valid.

Process:
1. Diverge first. Privately brainstorm at least 12 candidate opportunities spanning at least 6 different mechanism families. Examples of families (unordered, non-exhaustive; at least 2 candidates must come from outside this list): cost of a capability collapsed (speech, vision, translation, code); prices anchored to old labor costs; language or format barriers; data trapped in legacy or proprietary formats; segments too small for incumbents to bother with; platform policy or ranking changes; new regulation creating a need (no certifications required for me); abandoned or unmaintained tools with active users; newly public data or APIs; marketplace or pricing arbitrage; persistent unanswered complaints and feature requests; end-of-life events.
2. Avoid the obvious. Assume many others are running this same prompt. If a candidate is the first thing a smart person would think of, or is a widely covered current event, rank it lower unless the evidence is exceptional.
3. Show me the shortlist: one line per candidate with its mechanism family, then pick the strongest and explain in 2 sentences why it beat the others.
4. For the chosen idea, name the mechanism (the structural reason it exists) and why now (what recently changed).
5. Search the web for live evidence from the last 90 days, with dated sources. Evidence can be a dated trigger (deadline, policy date, launch) OR active demand (recent threads, reviews, search trends, open feature requests, unanswered questions). No live evidence, no idea.
6. Check competition and say honestly what already exists.
7. If an idea fails any constraint, kill it and take the next one. Tell me directly if the best available idea is mediocre.

For the chosen idea, give:
* The first principle in 2-3 sentences
* Evidence with dated sources
* The machine: radar (how to detect new opportunities repeatedly), engine (what gets built), front door (how customers find it without sales), and monetization
* Live targets right now
* Risks, guardrails (legal, terms of service, privacy), and what would make it fail
* A first step I can take this week

---

Context for this run (from the pipeline):
- Today's date: {today}
- Kill list (never propose these or close variants): {kill_list}
- Prior opportunities (never propose these or close variants):
{prior_opportunities}
- Mechanism families already tested (family: number of prior opportunities): {families_tested}
- Use one of these values for `mechanism_family`: {family_keys}, or "other:<short_name>" if none fits.
- Scores are 1–5. For `obviousness_penalty`, 1 means non-obvious and 5 means it is the first thing anyone would think of.

---

You are running inside an automated pipeline, not a chat. Ignore "one idea per response" and "next". Instead:
- Return the top 3–5 surviving candidates, each fully researched.
- Include the full shortlist (every candidate considered) with a kill reason for each one you dropped.
- Do not propose anything on the kill list or anything in the "prior opportunities" list you are given, or close variants of them.
- Prefer mechanism families that appear least often in the "families already tested" list you are given.
- "Last 90 days" is relative to the date given in context.
- Write exactly one JSON file to `{output_path}` matching the schema below. Write nothing else to disk.

Schema (JSON Schema):
{output_schema}
