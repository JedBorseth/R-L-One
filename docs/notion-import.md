# Moving the sales CRM out of Notion

Before RL One, sales kept its pipeline in Notion: the **Sales CRM** database on the R&L Pipeline
page, one row per company, with a page of notes each. It comes across in two steps, each only
reading what the one before wrote.

1. **Pull.** [`tools/notion-export/pull.py`](../tools/notion-export/pull.py) reads the database
   and every company's page through the Notion API and writes them to a directory. Notion's own
   workspace export renders every page and file and takes hours; the API returns 100 rows a
   request, so a couple of thousand companies and their pages take about 15 minutes.
2. **Import.** `pnpm import:notion --input <dir>` ([`apps/server/src/import-notion.ts`](../apps/server/src/import-notion.ts),
   [`notion-import/`](../apps/server/src/notion-import)) loads it into an RL One database and
   prints what it created, matched and added. Where every company went is written to
   `import-report.json` in the same directory.

The export names real companies, people and what was said to them. Keep it outside any
repository (both steps refuse a directory inside a git checkout), never commit it, and keep it
after the import: it is the copy of what Notion held.

## Pulling

Notion needs an **internal integration** with read access: notion.so/profile/integrations →
New integration → Internal, capabilities "Read content" only. Copy its secret, then on the
R&L Pipeline page open **•••** → **Connections** and add the integration. Put the secret in a
file readable only by you and run

```sh
NOTION_TOKEN_FILE=<that file> python3 -I tools/notion-export/pull.py ~/rl-one-notion-export/<date>
```

It only reads, at Notion's pace (about three requests a second, backing off when asked). Pages
already written are skipped, so a run that stops carries on when run again.

## What the import does with each company

| Notion | RL One |
| --- | --- |
| Company Name | The account's name. A new account gets a code in the house style: the initials of the first three words (or the first letters of a shorter name) and the lowest free number, `ZQB001` |
| Status | The account's **Stage** ([departures](departures.md#pipeline-stage)): Lead, Qualified, Quoted, Follow up, Not a fit, Lost. Available and no status are Lead. Owned means a customer: no stage |
| Account Holder | The rep: the rep code whose name matches (Sam is Samuel). A second holder goes in the notes |
| Contact | One contact per name ("Jane Doe, Sam Roe & Lee"). With one name, the row's email and phone are theirs too |
| Email, Phone, Address | The account's own. An address that is only a town is the city |
| Last Contact | A logged contact on that day, unless the page already has an entry that day |
| Added | When the account was created |
| The page: History of interactions | One logged contact per dated entry ("2026-05-20 - sent samples"), logged by "Notion import". Lines before the first date make an entry on the last contact date |
| The page: Background info, Action items | The account notes, under "From the Notion CRM", with the website, a second account holder and any expected close |

### An account already in RL One

Each company is looked for among the accounts already there, in this order, and only a match to
exactly one account counts:

1. the same name, ignoring case, punctuation and words like Ltd, Inc, Mfg and Group;
2. the same name ignoring spaces and anything in brackets, or a bracketed name of its own
   ("Q-Pac (Quillon Pacific)");
3. the same company email domain or website (not gmail.com, telus.net and the like), and the
   names share a distinctive word, or the company is marked Owned. Sister companies share an
   accounts inbox, so a lead with only the domain in common comes in as a new prospect, listed
   to check;
4. one name is the other with words added ("Quill Express Canada" and "Quill Express").

A matched account gains what it lacks: a blank phone, email or address, a stage if it is a
prospect without one, the contacts it does not have, the history as logged contacts and the
notes. Its rep becomes Notion's account holder, because sales keeps Notion up to date on who
looks after whom. Its phone, email and address stay as they are: they came from the old system,
invoices are emailed to the account's email and deliveries go to its address, and Notion's are
often a buyer's. Where Notion's differ, the account's note gives them ("Email in Notion: …").
Matches made by steps 2 to 4 are listed under "To
check", with every Owned company that matched nothing (it came in as a prospect, to merge with
its account by hand).

### Running it again

Every row the import adds is recorded in `notion_import_keys`, with the company's Notion page:
a second run on the same or a newer export adds only what is new and places each company in the
account it chose the first time, even after the account's code has changed. Nothing it added
is ever updated from Notion again; only the rep is set again, to the account holder.

## Loading production

Production's database is Neon (see [ci.md](ci.md#production)). After the migration that adds
the stage is deployed:

1. Make a backup branch of production in Neon (`backup-before-notion-import-<date>`).
2. `DATABASE_URL=<production URL> pnpm import:notion --input <dir> --dry-run --confirm-remote <host>`
   and read the report.
3. The same without `--dry-run`.
4. Hand "To check" in the report to sales: Owned companies that matched no account, and leads
   that share a domain with one.
