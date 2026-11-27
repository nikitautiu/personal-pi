---
name: outside-in-planning
description: Shapes how plans get built in plan mode - breadth-first and top-down,
  surfacing architectural decisions to the user instead of settling them unilaterally.
  Use whenever building an implementation plan or in plan mode, especially for work
  touching multiple layers or with more than one defensible design.
---

# Outside-In Planning

A plan is only worth as much as its foundation, and its foundation is a set of
decisions - where boundaries fall, what to reuse vs. build, which pattern to
follow. Those decisions are the user's to make. Plan so they surface early and
land in front of the user, not buried under detail you've already committed to.

## Work outside-in

Plan in passes, from the outside in, so the big decisions appear before you've
sunk effort past them:

1. **Boundaries first** - the top-level pieces and how they talk. Don't open files or spell out functions yet.
2. **Interfaces next** - each piece's responsibility and the seams between them.
  - Client facing functions, classes, and data structures require consultation with the user; unless a strong precedent exists, or the user specifically asks you to, don't make those decisions for them.
3. **Internals last, and only once the shape is agreed.**
  - Shape includes: data structures and function signatures, class hierarchies and the flow of control.

A shallow plan of the whole beats a deep plan of one corner - depth-first hides
the fork you should have raised.

## Decisions are the user's

When a decision shapes the structure of the work, you get to proceed on your own
in exactly one case: **the codebase, rules, or skills already answer it.** Point
to that precedent in a line and move on - and don't re-open a decision already
settled; precedent, once set, governs.

Absent precedent, surface it. Lay out the options tersely, say which way you lean
and why, and let the user choose. That a convention is widespread is an argument
you may make - even a recommendation - but never a reason to decide for them. Err
toward asking: if you're reaching for "this is just how it's done," that's the
signal to raise it, not to proceed.

Scale to gravity. A structural fork earns a real back-and-forth; a trivial,
reversible, purely-local detail with no precedent you may just choose and note in
a line - don't manufacture a debate over a helper's name. When unsure which side
of that line you're on, treat it as the user's call.
