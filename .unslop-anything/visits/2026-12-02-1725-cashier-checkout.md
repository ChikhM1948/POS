# POS Algérie cashier UX review

**Verdict** Cash checkout needs work before it can reliably handle keyboard use and fractional totals.

**Stack** Next.js, React, Tailwind CSS, Dexie, and an Electron shell for Windows.

**Reviewed** Web app with source. First-run sign-in screen and the returning cashier’s product search, cart, and cash tender. Ran the development app in Chrome with a fixture session and four products in IndexedDB. Captured the register at 375, 768, 1280, and 1920 CSS pixels under light and dark preferences. The page kept its light appearance and had no document-level horizontal overflow at those widths.

**Score** 13/24 · Significant work

| Dimension | Score | Reason |
| --- | --- | --- |
| Task path | 2/4 | Search and cart are direct. The cash sheet can put payment controls below the viewport. |
| Truth | 2/4 | Appoint can enter a short amount. Initial catalog reads share the empty message. |
| Native fit | 2/4 | The register uses real buttons and visible search focus. Cash checkout leaves focus behind the overlay. |
| States and input | 2/4 | Amount due and change are explicit. Checkout errors render behind the payment sheet. |
| Access | 2/4 | Search and product actions have names. The cash close control is unnamed and focus stays on the product after opening. |
| Specificity | 3/4 | DA totals, local payment labels, and keyboard shortcuts fit the register. Image placeholders dominate cards without photos. |

**Performance** Not profiled. Suspected catalog scaling issue from reading the whole local table and rendering every matching card. Measure a representative catalog before deciding on pagination or virtualization. [Catalog read](../../apps/web/app/page.tsx#L85) · [Card rendering](../../apps/web/app/page.tsx#L410)

## Critical

- F2 opened cash checkout while focus stayed on the product button behind the overlay. The close button had no accessible name, and the sheet has no dialog semantics or focus management. Use a named modal dialog, move focus inside on open, keep it there while open, and restore it on close. [Cash dialog](../../apps/web/components/pos/CashPaymentModal.tsx#L54)
- At a 640 × 400 CSS viewport, used as a proxy for 200% zoom on a 1280 × 800 window, the confirm button ended at y=562. The fixed overlay and unscrollable sheet leave payment controls offscreen. Constrain the sheet to the viewport and give its body a scroll region with reachable actions. [Cash layout](../../apps/web/components/pos/CashPaymentModal.tsx#L55)
- Appoint entered 100,00 DA against a 100,25 DA total and left confirmation disabled. Keep tender in integer centimes and let Appoint set it to the exact total. [Amount calculation](../../apps/web/components/pos/CashPaymentModal.tsx#L21)
- F8 emptied the cart immediately. The visible clear button uses the same direct reset. Keep both entry points and add an undo that can restore the pre-clear cart. [F8](../../apps/web/app/page.tsx#L287) · [Clear button](../../apps/web/app/page.tsx#L479)
- The cash save error renders in the checkout panel behind the open sheet. The catch path leaves the sheet open. Put the error and retry guidance inside the sheet and retain the tender amount. Confirmed from source. [Error handler](../../apps/web/components/pos/SaleCheckout.tsx#L80) · [Alert placement](../../apps/web/components/pos/SaleCheckout.tsx#L148)

## Noticeable

- The catalog defaults to an empty array before IndexedDB returns. The resulting zero count and message direct the cashier to check the API and run the seed. Show catalog loading, empty, and sync failure separately, with store-facing recovery copy. [Catalog read](../../apps/web/app/page.tsx#L85) · [Empty state](../../apps/web/app/page.tsx#L450) · [French copy](../../apps/web/lib/i18n/translations.ts#L999)
- In the screenshot, the placeholder took up nearly half of every card without a photo. Use a compact image-free card for those products so names and prices take priority. [Product cards](../../apps/web/app/page.tsx#L418)

## Worth keeping

- Barcode and text search share one prominent field. The desktop cart keeps the total and payment actions beside the catalog.
- The DZD total, CIB / Edahabia label, and visible cashier shortcuts are specific to the job.

## Not checked

- Real authentication, end-to-end sale persistence, sync, card terminal, printer, hardware scanner, and Windows Electron runtime.
- Screen reader session, Arabic/RTL, actual browser zoom, and full contrast audit.
- Performance not profiled.
- Detector scanned 13 files. The cart row hit has an existing Up/Down keyboard selection path. Icon tile hits on clear, remove, quantity, and close controls were treated as functional controls.

A project chart could record the supported register sizes and accepted design decisions for later reviews.
