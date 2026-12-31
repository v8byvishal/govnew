# Smart Search and safety rules

## What Smart Search does
Smart Search retrieves evidence; it never decides money. It searches:
the CGHS catalogue (code and description), your approved mappings, the
current bill's own pages, and approved reference documents such as this
help text.

## What Smart Search never does
- It never invents a CGHS rate. Rates shown come only from the three
  ward workbooks, with the workbook name and row as evidence.
- It never adds, merges or changes a bill line automatically. Every
  suggestion needs your click after you verify description, quantity
  and ward rate.
- Similar names are not assumed to be the same medicine or item. Brand,
  strength and formulation words in the query are matched literally in
  the evidence snippet so you can judge the difference.
- Codes US001-US004 are "Unlisted" in the workbooks (no numeric CGHS
  rate). Smart Search flags them; do not add them at an invented rate.

## Why an item may need manual review
An item needs manual review when there is no exact code for its
description, when the hospital rate differs from the workbook rate,
when a row was edited by hand, or when two candidate codes score
closely. The red flag and the "Pehle:" history on the bill line show
exactly what changed.

## Privacy
Document search is scoped to the current bill's document id only.
Another patient's bill is never searched into this claim. Mappings
store item names and codes only - no patient names, bill numbers or IP
numbers. Everything runs offline on this computer; no text is sent to
any external service.

## Remembering a mapping
"Is naam ke liye yaad rakhein" stores your explicit decision that a
typed name corresponds to a code. Future searches surface it as a
suggestion with its date - still requiring your confirmation each time.
