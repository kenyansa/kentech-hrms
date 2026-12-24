# 14. Claims are locked once sent, and payments are recorded, not made

Date: 24 December 2026. Status: accepted.

## Context

A claim is a request for money. The figures people approved must be the figures that are paid, and one person alone should not be able to approve money and pay it. Companies pay by M-Pesa, bank or cash, outside this system.

## Decision

- **States.** Draft, submitted, returned, rejected, withdrawn, approved, paid. A draft is private to its owner. A claim that was sent can never be deleted, and the database enforces this.
- **Limits warn, they do not block.** Each category can have a limit for an expense, a day and a month. Going over, a missing receipt, a possible duplicate and an old expense are flagged. Flags are saved when the claim is sent, so approvers see what was true then, even if a limit changes.
- **Splitting does not help.** Day and month limits count what the same person claimed elsewhere.
- **Allowing less.** Only an approver for the whole company can lower an amount, with a reason that the employee sees. Approving something over its limit needs a comment. The amount claimed is kept beside the amount allowed.
- **Payment in batches.** Finance puts approved claims in a batch, one payment for each person, pays outside, then records the method, reference and date. The database allows a claim in one live payment at a time, and a reference once.
- **Two people.** Whoever approved a claim, or is paid by it, cannot record its payment. The exception is an owner when nobody else in the company could, which small companies need. The audit log marks it.
- **Mistakes are reversed, not edited.** A reversal keeps the payment, says why, and the claims wait to be paid again.
- **Money is whole cents**, in the currency of the company.

## Consequences

- The system never holds or moves money, so it needs no payment provider. It also cannot prove that money arrived.
- Someone who types a wrong reference has to reverse the payment and record it again.
- One currency for each company. Foreign expenses are converted by the person who claims them.
- The payment file holds full account numbers for those who may see them. Each download is in the audit log.

## Turned down

- **Refusing anything over a limit.** People then split receipts or lose real money, and nobody finds out.
- **Paying through the M-Pesa API.** It needs an agreement with Safaricom for every company, and far stronger controls.
- **Letting Finance edit a claim.** Nobody could tell what the employee had asked for.
