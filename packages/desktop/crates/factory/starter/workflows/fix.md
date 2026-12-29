---
name: Fix
does: from a report to a reviewed fix
starts: something does not work
done: the cause is gone and a test holds it
---
# Fix

## 1. Fix
- By: builder
- Uses: project-rules

Make the problem happen first, then find its cause. Write a test that fails without the fix.

## 2. Review
- By: reviewer
- Uses: project-rules
- Changes: nothing
- Next: fix, when the cause is still there or something else broke
- Next: end, when nothing is open
