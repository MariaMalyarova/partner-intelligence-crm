# Partner Intelligence & CRM Automation

**A portfolio case study by Maria Malyarova. From HR and Learning & Development to hands-on AI automation.**

I designed and built a system for affiliate and business development teams to **find companies, assess partner fit, identify relevant contacts and carry conversations into CRM tasks**. The project connects research and qualification workflows, a linked Airtable CRM, Telegram Business messaging and a Telegram assistant.

## The problem I wanted to solve

A manager starts with a search result or event list, checks whether the company is relevant, finds someone to contact and eventually has a conversation in Telegram. Each handoff creates work. Company names vary across sources, a contact can change jobs, and a commitment in a chat can disappear from the manager’s task list.

In HR and L&D, I mapped onboarding and training processes around what people needed to do at each step. I applied that approach here. I defined what the manager needs to know to qualify a partner, what the system can prepare and which decisions require human review. Then I built the workflows, data model and integrations.

## What I built

| Workflow | What it does | Verified stage |
| --- | --- | --- |
| **Company discovery** | Uses Brave and Serper search APIs and LinkedIn-based inputs to collect candidates. Parses responses, filters relevant results and consolidates duplicates. | Earlier n8n implementations with saved JSON exports. |
| **Contact discovery and parsing** | Normalises SIGMA event datasets, filters contact roles and groups records by company. A LinkedIn people-search workflow builds company-specific queries, parses contact candidates and prepares create or update payloads. | Earlier n8n implementations. The LinkedIn contact-write path used SmartSuite. |
| **AI research and qualification** | Enriches company records from search evidence, classifies companies and uses explicit criteria to recommend **Keep**, **Review** or **Exclude**. Early workflows used Google Sheets as staging. | Earlier n8n implementations. Revalidation against the current Airtable pipeline is pending. |
| **Linked CRM** | Connects **Companies**, **Contacts**, **Conversations** and **Tasks** using stable identifiers. Separates the current operational record from underlying event history. | Working Airtable CRM. Read access and record links verified. |
| **Telegram Business and AI drafts** | Ingests incoming and outgoing messages, gates analysis by chat policy and contact match, and prepares summaries, reply drafts and tasks for review. | Automatic message intake verified. One controlled AI run produced a linked conversation and reply task in an isolated Airtable base. |
| **Telegram assistant** | Lets managers find companies and contacts from Telegram and open their CRM records. A separate path previews proposed edits for human confirmation. | Catalog lookup verified in Telegram. Edit confirmation tested against the isolated Airtable base. |

### A partner’s path through the system

```mermaid
flowchart LR
    A[Search APIs and event lists] --> B[Parse and deduplicate]
    B --> C[Company research and qualification]
    C --> D{Keep, review or exclude}
    D -->|Keep| E[Find and link contacts]
    D -->|Review| R[Manager review]
    D -->|Exclude| X[Record reason]
    E --> F[(Airtable CRM)]
    G[Telegram Business] --> H[n8n webhook]
    H --> I[(PostgreSQL event history)]
    I --> J[Check permission and resolve contact]
    F -. Company and contact IDs .-> J
    J --> K[AI summary and proposed reply]
    K --> L[Conversation and task in CRM]
    F --> M[Telegram assistant lookup]
    L --> N[Manager reviews the next action]
```

The diagram shows the intended handoffs across all modules. Earlier research and contact workflows were built around Google Sheets and SmartSuite. I moved the operational CRM to Airtable and verified the communication pilot against a separate Airtable test base.

## Hosting and technical decisions

- **Self-hosted n8n on an OVH VPS** handles REST calls, JSON transformations, webhooks and scheduling. Workflow exports preserve nodes, connections and settings for review and recovery.
- **PostgreSQL** stores Telegram event history, structured AI output, retry state and access rules. I verified that an encrypted PostgreSQL and n8n backup could be restored in isolation.
- **Airtable** is the operational view managers use. Stable company and contact IDs keep relationships intact across imports. Task keys make retries repeatable while protecting manager-owned fields.
- **Node.js and OpenAI API** handle structured conversation analysis. The worker checks permissions before using message text, validates proposed evidence against the source, then prepares a reply or task for a person to act on.

See the [technical walkthrough](workflow-json.md) for what the JSON exports show and the [synthetic JSON example](partner-workflow.json) for a sample handoff from search input to CRM task.

For the worker and reliability decisions, see [Preventing duplicate work in the Telegram-to-CRM pilot](replay-and-recovery.md). It includes PostgreSQL and worker excerpts and walks through a scheduled failure, what I verified and how I preserved the retry boundary.

## What I verified

- Live n8n ingestion captured both inbound and outbound Telegram Business messages in PostgreSQL.
- An approved archived event produced one confirmed CRM conversation and one linked reply task with a draft in the test base. Replaying it added no task and issued no additional AI request.
- The Telegram assistant returned a contact and opened the linked company card. Confirmation of proposed edits was tested separately.
- The scheduler reached the worker. End-to-end scheduled analysis and CRM write remain under validation.

## Try the communication demo

![Portfolio demo showing a synthetic conversation and the resulting reply task](demo-screenshot.png)

From the repository root, run `python -m http.server 8000 --bind 127.0.0.1` and open [the local demo](http://localhost:8000). It uses synthetic messages, an in-memory CRM and simulated AI responses.

| Scenario | Expected output |
| --- | --- |
| New partner message | One reply task with a draft for the manager. |
| Duplicate delivery | The original task stays open and the analysis counter remains at one. |
| Ambiguous contact | One review task and zero analysis runs. |
| Unapproved chat | Zero analysis runs and zero CRM tasks. |

With Node.js 22 or later, run both suites without installing dependencies.

```sh
node --test scenarios.test.mjs conversation.test.mjs
```

The [scenario tests](scenarios.test.mjs) cover access, ambiguous contact matches, repeated events and evidence checks. The [conversation tests](conversation.test.mjs) exercise reply updates and closure, follow-up waiting, agreement revisions, late events and manager commitments in the [conversation logic](conversation.mjs).
