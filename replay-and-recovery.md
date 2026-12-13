# Preventing duplicate work in the Telegram-to-CRM pilot

The pilot takes approved Telegram events, creates structured conversation notes and writes the next action to Airtable. An event can arrive twice, two workers can pick it up at the same time, or Airtable can accept a write while the worker loses the response. Each failure needs a different safeguard.

## What protects each handoff

| Failure | Protection in the pilot |
| --- | --- |
| Telegram redelivers an event | PostgreSQL enforces a unique update identifier. Repeated insertion can be ignored without creating a second event row. |
| Two workers are eligible at once | A transaction locks the eligible batch with `FOR UPDATE SKIP LOCKED`. The jobs table has one row per batch. A claim assigns a lease token and expiry. |
| A worker resumes after its lease expires | The write checks the current lease token and expiry under a row lock. The old worker cannot mark the batch complete after another worker has claimed it. |
| Airtable accepts a write but the worker loses the response | The worker stores the analysis and the CRM write plan in PostgreSQL before calling Airtable. A retry loads that plan and upserts using the same task key. |
| The outcome of a paid AI request is unknown | The scheduled pilot reserves its daily request slot before calling the API. An uncertain outcome keeps the slot reserved. Once a write plan has been saved, a CRM retry can reuse it without running analysis again. |

These are safeguards at distinct boundaries. A lease ties database writes to a current claim. The CRM task key controls duplicate records across network retries. A reservation limits the pilot’s spending when an outside request has an uncertain outcome.

## PostgreSQL and worker excerpts

The following excerpts are condensed from the pilot. Table aliases and names are simplified. Eligibility in the deployed query also checks chat policy, account status and the approved processing window.

```sql
-- One job per batch.
batch_id bigint PRIMARY KEY REFERENCES conversation_batches(id)

-- In the claim transaction, lock one eligible batch before creating or renewing its lease.
SELECT batch.id
FROM conversation_batches AS batch
LEFT JOIN conversation_jobs AS job ON job.batch_id = batch.id
WHERE (batch.status = 'held' AND job.batch_id IS NULL)
   OR (batch.status = 'processing'
       AND job.status = 'pending'
       AND job.lease_until <= now()
       AND job.retry_after <= now())
ORDER BY batch.id
LIMIT 1
FOR UPDATE OF batch SKIP LOCKED;

-- The later plan write checks the lease again and locks its job row.
SELECT batch_id
FROM conversation_jobs
WHERE batch_id = $1 AND lease_token = $2
  AND lease_until > now() AND status = 'pending'
FOR UPDATE;
```

In the worker, the saved write plan is the recovery point. The excerpt below shows the branch used for an already matched and approved contact. The full worker also rechecks identity before the CRM write and handles review or access changes.

```js
let projection = job.projection;
if (!projection) {
  const analysis = validateAnalysis(await ai.analyze(messages, prior), messages);
  projection = buildWritePlan(analysis);
  if (!(await saveProjection(job, projection))) return leaseLostOrBlocked();
}

if (!(await assertAllowed(job))) return leaseLostOrBlocked();
await crm.applyProjection(scope, projection, () => assertAllowed(job));
if (!(await finish(job, 'done'))) return { status: 'lease_lost' };
```

`buildWritePlan`, `saveProjection` and `assertAllowed` abbreviate the corresponding operations in the worker. Before preparing the plan, the worker verifies the evidence supplied by the model. A matching quote shows that the words appear in the source. Interpreting those words as a proposal or agreement is a separate judgment. The structured state distinguishes these statuses, and the manager owns the final action.

## What happened when the scheduled run stopped

```mermaid
flowchart LR
    A[n8n Schedule Trigger] --> B[SSH invokes the archive worker]
    B --> C[Worker reports a structured result]
    C --> D{Validate exit code and result}
    D -->|Confirmed projection| E[Report success]
    D -->|Missing or unverified result| F[Stop and investigate]
```

1. **Baseline.** In a controlled run, an approved archived event produced one conversation and one linked task in the test Airtable base. Replaying that event produced no extra AI call or task.
2. **Scheduled attempt.** n8n reached the host and the worker recorded an AI request reservation. The command returned an error and there was no final result record. The available evidence did not establish whether the provider processed or charged for the request.
3. **Containment and checks.** I paused the test schedule and read back the test base. It still contained only the previous confirmed conversation and task. Later checks verified infrastructure access at the time of those checks. I kept the recorded reservation while narrowing down where the run stopped.
4. **Next acceptance check.** The local workflow validator now preserves recognised failure statuses. The remaining check is a scheduled run with a test double that proves the status travels through the whole chain. Scheduled live analysis and CRM write are still under validation.

The n8n result check requires a successful worker exit and a validated result. The following excerpt shows the principal return cases from the workflow’s code node.

```js
if (remote.code !== 0) throw new Error(safeFailureCode(result));
if (result?.status === 'archive_already_processed') {
  return [{ json: { status: result.status } }];
}
if (result?.status !== 'archive_projected' || !validProjectionResult(result)) {
  throw new Error('archive_result_unverified');
}
return [{ json: result }];
```

The simplified validation checks stand in for the actual allowlist of error statuses and the output field checks. The production-facing node returns an explicit set of fields and avoids including arbitrary process output in errors.

## What the public tests cover

The [conversation tests](conversation.test.mjs) exercise the real conversation state logic with synthetic inputs. They cover reply updates and closure, old messages arriving late, the follow-up waiting state, accepted agreement revisions and dated commitments. The [demo tests](scenarios.test.mjs) cover replay, access checks, ambiguous matches and quotes missing from the source. These suites run without external services. Separate pilot tests exercise concurrent batch claims and a lost Airtable response against the worker’s test adapters.
