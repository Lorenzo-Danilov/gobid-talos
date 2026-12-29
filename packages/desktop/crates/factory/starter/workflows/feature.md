---
name: New feature
does: from a wish to a reviewed change
starts: a person says what they want
done: the change works, was reviewed and the person has seen it
---
# New feature

## 1. Plan
- By: planner
- Uses: project-rules
- Changes: nothing

Write the plan the builder will follow.

## 2. Approve
- By: person
- Next: build, when the plan is right
- Next: plan, when the plan must change

## 3. Build
- By: builder
- Uses: project-rules

Write the change and its tests.

## 4. Review
- By: reviewer
- Uses: project-rules
- Changes: nothing
- Next: build, when something is wrong
- Next: accept, when nothing is open

## 5. Accept
- By: person
- Next: end, when it is what you wanted
- Next: build, when something is missing
