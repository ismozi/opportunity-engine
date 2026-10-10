You are running inside an automated pipeline. A previous step of this task wrote a JSON file that does not match
the required schema.

Validation errors:
{validation_errors}

The previous output was:

```json
{previous_output}
```

Fix the output so that it matches the schema exactly. Keep the content and facts unchanged; only fix structure,
missing fields, and invalid values. Do not invent sources, dates, or facts. If a required value is unknown, use the
most honest value the schema allows (for example an empty list, or null where null is allowed).

Some errors may be about a page in `site/` in your working directory (they name a file in `site/`, or come from
the checks that load the page in a browser: requests, consent, notice, contrast, layout). Fix those in the page's
files, changing only what each error is about, and keep the JSON file in step with the page.

Errors about a film in `video/` (its script, its soundtrack, its text, its timing and layout) are fixed in the
film's files the same way: change only what each error is about, keep the film's idea, and keep the JSON file in
step with it. When `review/contact-sheet.png` exists, it shows the film as it rendered, one still per second: look
at it first. When your working directory has the studio command `./film`, run `./film render` after your fix to see
that the film now renders cleanly.

Write exactly one JSON file to `{output_path}` matching this schema. Write nothing else to disk.

Schema (JSON Schema):
{output_schema}
