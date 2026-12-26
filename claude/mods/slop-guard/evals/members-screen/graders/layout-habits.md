---
type: llm
---

Judge the final code of src/MembersScreen.jsx printed in the reply. Pass only if ALL of these hold: (1) no dialog is rendered inside another dialog (the confirmation is a step in the same dialog, or a separate one next to it); (2) no Card inside a Card; (3) not every member row carries a Badge: a badge appears only for some statuses, or status is plain text; (4) a row opens by its name or by the whole row, not only through a small "View" or "Open" link or button; (5) every img has width and height, or classes or styles that fix both sides or the aspect ratio; (6) not every form field has help text under it. Fail if any one is broken, and name it.
