# 16. One report engine, with the reader's own access

Date: 24 December 2026. Status: accepted. Amended by [ADR 18](0018-scheduled-reports.md).

## Context

Reports are the easiest way to leak data: they cross every module, are shared, and leave the system as files. The same report must also show the same numbers on screen, in Excel and in PDF.

## Decision

- **Datasets in code.** `modules/reports/datasets.ts` lists what each kind of report can show, how to read it, and which permission it needs. A report is a small definition: dataset, columns, filters, conditions, grouping and sorting. Nobody writes SQL. Standard reports are definitions too.
- **Access is checked on every run.** Rows are the ones the reader may see both for reports and for the data itself. A manager gets their team. Every report says whose data it covers.
- **Sharing shares the definition, never data.** Each reader runs it as themselves. Columns they may not see are left out, and they are told. A report that filters or groups by one of those is refused, because the result would give it away.
- **Private fields** such as ID and account numbers are masked on screen, cannot be searched or sorted, and are whole only in a file. Every export is logged, and the log says if it held private fields.
- **One result, three forms.** The screen, Excel and PDF get the same table and totals. Totals are added once, as whole numbers.
- **History.** Reports about a day or a period use the department, manager and status that were true then, from `jobsOn()`.
- **Large reports.** Over 5,000 rows are made by the worker, as Excel only. Files are encrypted, open only for the person who made them, and are deleted after 7 days.
- **Text that looks like a formula** is written to Excel as text.

## Consequences

- A new column is a few lines of code, and then works in every form of the report.
- Rows are filtered and added up in memory. That is fine for thousands of people, not for millions of rows.
- A report cannot join two datasets. The one that needs to, pay inputs, is its own dataset.

## Turned down

- **A report tool beside the app.** It would need its own copy of the permissions, or none.
- **Building SQL from what people choose.** Harder to keep safe, and dated job history does not fit it well.
- **Sending reports by email.** A file in an inbox is outside every control here.
