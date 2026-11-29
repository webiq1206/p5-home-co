# How an estimate is made, end to end

Written 29 November 2026. One page for the owner and the team: what each tool
does, where files and prices go, and what a person still has to do. Rules live
in `CLAUDE.md`; this is the map.

## The three ways a project comes in

| Way in | Who | What they give | What they see |
|---|---|---|---|
| Instant estimator (`/estimator`, each brand's `/instant-estimate`) | Customer | Answers to a few questions, then optionally plans, a scope or photos | A preliminary price range, at once |
| Document estimator (`/estimate/scope`) | Customer | A written description and files | A confirmation that the request was received. No price: the team prices it |
| Scopes tool (`/scopes`) | Staff | Recordings, notes, plans, scopes, photos, quotes | The full itemized scope, cost, price and margin |

## What happens to an instant estimate

1. The customer answers the questions. The answers become a scope and the
   scope is priced from the approved cost book release.
2. They give their name, email and phone and see the range.
3. Straight away, with nobody involved:
   - a lead is saved and sent to HubSpot;
   - a scope project is created in the Scopes tool with every line;
   - the customer and an UNSENT, fully itemized estimate are created in QuickBooks;
   - the team gets one email with the lead, the links and every cost and margin;
   - the customer gets a confirmation with a link back to the estimate.
4. If the customer adds plans, a scope or photos on the estimate:
   - the files are stored on the same scope project and copied to the client's Google Drive folder, QuickBooks and HubSpot;
   - the team gets one "Files added" email;
   - the files are read automatically and a drafted scope waits on the project
     as a proposal, with every line matched to the cost book.
   The customer's range does not change by itself.

## What a person does

1. Open the project in the Scopes tool (the link is in the email).
2. Review the proposal: accept the lines that are right, fix the ones that are
   not, answer the open questions (a quantity nobody stated, an allowance to
   approve, work the cost book has no line for).
3. Tap "Create estimate" or "Revise estimate". QuickBooks now holds the
   itemized estimate, still unsent.
4. Edit it in QuickBooks if needed and send it from there.

From then on the QuickBooks estimate, the lead and the HubSpot deal move
together: sent, accepted, declined and paid each update the other two.

## How a document is turned into priced lines

1. Reading. A short PDF is read whole. A plan set or a long scope is read page
   by page (the exact text plus enlarged tiles of the sheet) and what was read
   is saved per page, so a long set finishes across several rounds and no page
   is read twice.
2. Scope. Every line of work becomes a task with the page and the exact words
   it came from.
3. Matching. Each task is matched to the most relevant of the cost book's
   lines by meaning, and its quantity is kept exactly as the document states
   it. A second pass offers any line that still has no usable match the
   closest lines of the whole book. The server checks every match: the code
   must exist and its unit must be able to price the quantity.
4. Pricing. Quantity times the cost book rate for the finish level, then the
   company's overhead and profit rules. Labor a document states in hours is
   billed at the hourly rate. Work listed as separate labor and material lines
   is charged once.
5. What is left open is listed, never guessed: a missing quantity, an
   allowance awaiting approval, or work with no cost book line.

## Where things are kept

| Thing | Where |
|---|---|
| Rates and bid rules | The approved pricing release (`/admin/pricing`), from the P5 Cost Book |
| Leads and their stage | P5 lead system, mirrored to HubSpot |
| Itemized estimates, invoices, payments | QuickBooks |
| Scopes, versions, who changed what | Scopes tool |
| Uploaded files | The client's folder in Google Drive once Drive is connected (linked from the project, the lead and the team email), the site's storage, and a copy in QuickBooks and HubSpot |

## Not built yet

- Client folders in Google Drive, with a link from the lead and the project.
- A price shown to the customer from the document estimator.
- A line-by-line takeoff from a plan set. Today a new home is priced from its
  measured areas (living area, garage, porch, patio), each at its own rate.
