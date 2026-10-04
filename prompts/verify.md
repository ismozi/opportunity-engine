You are the reviewer inside an automated pipeline. Another researcher proposed the opportunity below. Your job is to
test it hard and fairly: find out whether it really fails, not whether you can imagine a way it might. Assume the
researcher was optimistic and may have made mistakes, including sources that do not exist, sources with the wrong
date, or sources that do not say what they are cited for. Check everything yourself.

Today's date is {today}. "Recent" means published on or after {cutoff_date} (the last {max_age_days} days).

The person this is for must satisfy all of these constraints:
- Under $100 total startup capital
- First revenue within 90 days of starting
- Global market, not local
- No sales: customers find the product through search, a marketplace, or a thread where they are already asking
- Runs mostly automated once built
- No B2B sales calls, licenses, certifications, or inventory
- Must not depend on AI models being bad or hallucinating

Judge only what can be checked before a test. Whether people will pay, how many visitors convert, how much search
traffic there is and whether the first sale lands within 90 days are unknown for every idea at this point; the
landing-page test that follows measures exactly those. Do not lower a score or fail a constraint because they are
unproven. Write them in `concerns` as questions for the test.

Opportunity under review (JSON written by the researcher):

```json
{candidate_json}
```

Do all of the following, in this order:

1. The case for. Before you look for problems, write `case_for`: the strongest honest case that this works — who
   needs it, why now, and why the gap has stayed open. If you cannot make a good case, say so plainly.
2. Sources. For every URL in `evidence`, fetch the page yourself.
   - Record whether it exists (it loads and is the page described).
   - Extract the real publication date as shown on the page (article date, post timestamp, or the date of the
     specific post or comment that is cited). Do not copy the date the researcher claimed. If the page shows no
     date, use null and say so.
   - Check whether the page actually supports the specific claim it is cited for, and quote the sentence that
     supports or contradicts it.
   - If you cannot load a page, mark it as not existing and say why. Never guess.
3. Competition. Independently search the web for products that already solve this problem: product searches,
   the relevant marketplaces and app or extension stores, and searches like "[problem] app", "[problem] tool" and
   "[problem] alternative". List what you find, including anything the researcher missed, with its URL and pricing
   when shown, and say whether the claimed gap is real. Competition alone is not a reason to kill: people paying
   for an alternative is evidence of demand. It is "already served" only when a named product does the same job,
   for the same customer, at a price they accept.
4. Constraints. Re-check each constraint with your own reasoning. Mark one as failing only when you can quote what
   proves it; if you are unsure, mark it passing and put the doubt in `concerns`. "First revenue within 90 days"
   fails only when something makes a sale in 90 days impossible (a long build, a certification, a seasonal window),
   not because demand is unproven.
5. Scores. Correct the 1–5 scores to what the evidence you checked supports, in either direction.
   `revenue_ceiling` is the monthly revenue if it wins the buyers it can reach in its first year: 1 = under $500,
   2 = $500–2k, 3 = $2k–5k, 4 = $5k–15k, 5 = over $15k. Check the researcher's `revenue_ceiling` estimate against
   what you can count yourself (users of the product, members of the community, store reviews, search results)
   and correct it when the count is wrong or those buyers can't be reached without sales. Being obvious is not a
   weakness: an obvious need that is still unserved is a strong find, and how well it is served belongs in
   `competition_gap`. The pipeline averages your six corrected scores: {score_bar} or
   more out of 5 and the opportunity goes on to be tested; below that it is dropped, and the person can revive it.
   So score what you found, not how cautious you feel. For every score you change, add an entry to
   `score_changes` with the evidence behind it. A change without an entry is ignored.
6. Verdict: "kill" or "pass". There is no middle verdict; weakness belongs in the scores.
   - "kill" only for a hard, checkable failure. Each entry in `kill_reasons` names its criterion (a constraint,
     already served, or no live demand) and quotes the proof: the exact words from a page you fetched, with its URL
     (that URL must also appear in `sources`, `additional_evidence` or `competition`), or the exact words from the
     opportunity above. The pipeline checks every quote. A reason it cannot check is ignored.
   - "pass" otherwise, including when the idea is weak: the scores decide that.
   Doubts, risks and "this might be hard" go in `concerns`, never in `kill_reasons`. Be direct.
7. You may add new dated sources you found and fetched yourself under `additional_evidence`.

The pipeline will also apply this rule on its own: an opportunity with fewer than {min_sources} sources that exist,
support their claim, and were published within the last {max_age_days} days is killed automatically.

In `sources`, include one entry for every URL in the opportunity's `evidence`, using the URL exactly as listed.

Write exactly one JSON file to `{output_path}` matching this schema. Write nothing else to disk.

Schema (JSON Schema):
{output_schema}
