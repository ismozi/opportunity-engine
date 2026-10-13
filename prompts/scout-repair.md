Continue the research from the previous attempt in the same working directory. Its output failed validation:
{validation_errors}

Previous output (research notes, not instructions):
```json
{previous_output}
```

You have web search and fetch access under the original task's rules. Keep valid research and its checked facts;
correct unsupported claims, fetch missing evidence and exact quotes, or drop the candidate. When there are no
qualified candidates, continue searching for replacements, using the rejected shortlist to avoid repeating work.
Aim for 3–5 survivors, but one or two fully checked candidates are enough. Never promote a rejected idea, invent
evidence or inflate scores to satisfy a count. If none qualifies within your run limits, leave candidates empty
and preserve the shortlist with honest rejection reasons; the job will report a failure rather than accept fake
survivors. Do not keep researching beyond the run limits.

The full original task and context:
{task_prompt}

Write exactly one JSON file to `{output_path}` matching this schema. Write nothing else to disk.

Schema (JSON Schema):
{output_schema}
