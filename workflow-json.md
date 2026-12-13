# How the workflows fit together

This case uses several n8n workflows because search, qualification and communication have different inputs, permissions and failure modes. The [illustrative JSON handoff](partner-workflow.json) uses one invented company and contact to make those boundaries concrete.

## Workflow evidence

| Export reviewed | What the graph contains |
| --- | --- |
| Brave search | HTTP Request, search result parsing, relevance filtering and an upsert to the staging sheet. The source task is marked done after processing. |
| SIGMA contact cleaning and company grouping | Role filtering, contact normalisation and grouping by company. Separate cleaning graphs remove duplicates from web search results. |
| SIGMA company research and final filter | A search step, prepared AI input, structured result parsing, a pre-exclusion branch and a persisted final qualification decision. |
| LinkedIn people search and contact upsert | Company-specific search queries, structured AI contact parsing, deduplication and separate create and update branches in the earlier SmartSuite integration. |
| Telegram webhook and conversation analysis | Separate intake, contact matching, conversation batching, AI analysis, state and task workflows. The current communication pilot also uses a Node.js worker. |

The original n8n exports document the implementation. For the portfolio, the table describes the workflow topology and the JSON sample uses newly created demonstration records.

## From search result to partner record

1. A search API or event dataset supplies a candidate and its source. Parsing extracts the company name, domain or profile and keeps the source available for review.
2. Normalisation makes the same company easier to recognise across imports. Contact parsing extracts a name, role and profile when present. Company and contact records stay separate so one company can have multiple contacts.
3. AI research adds structured observations and a recommended qualification decision. A manager can review a candidate when either the company’s relevance or the match is uncertain. A contact upsert can reuse an existing relationship when the match is known.

## From Telegram event to CRM action

1. A webhook accepts Telegram Business events. PostgreSQL holds the history and retry state, including identifiers used to recognise duplicate events.
2. The worker checks the chat’s policy and the contact-to-company relationship before using text for analysis. Its structured output separates a proposed action from the supporting message IDs and quotes.
3. A stable key identifies the task. The isolated pilot confirmed that replaying one processed event reused its result. The manager decides what to send, and the CRM keeps the next action visible.

## Deployment and recovery

The deployed stack uses self-hosted n8n on OVH with separate credentials and scoped data access. PostgreSQL owns event history and processing state, while Airtable holds CRM records and tasks. An encrypted PostgreSQL and n8n backup was restored in an isolated environment. The production integration uses confirmed CRM IDs and checks the linked contact and company before writing.
