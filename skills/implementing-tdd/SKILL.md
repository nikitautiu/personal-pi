---
name: implementing-tdd
description: Drives outside-in test-driven development with red-green-refactor cycles. Use when building a new feature, analysis function, operation, or dagster asset. Invoke when user says "TDD", "write tests first", "outside-in", or starts implementing a new feature.
---

# TDD Workflow

Drive implementation using outside-in TDD. Work in small cycles. NEVER write
production code without a failing test first.

## 1. RED - Write a failing acceptance test

- Identify the outermost public interface being built (function, operation, asset)
- Write ONE acceptance/integration test that exercises the full path
- The test MUST fail - run it with the project's test command to confirm
- Show the failing test to the user for verification before proceeding
- Mock ONLY at system boundaries (external DB, HTTP, filesystem) - NEVER mock internal modules

### When the change breaks an existing test

If the change breaks an existing test - often a full-equality assertion now
missing a field - update that test here in RED, before writing code, so one
implementation drives the whole suite green instead of leaving you to chase a
red the implementation itself caused. Watch it fail for that reason first.
Don't add a separate test the updated assertion already covers. (Brittle
full-equality assertions are a smell of their own.)

## 2. GREEN - Make it pass with minimal code

- Write the simplest code that makes the failing test pass
- Stub or hardcode if it passes - let new tests force generalization
- After each unit, run the tests to confirm green

### Working inward

When the acceptance test needs a new internal component (helper function, analysis function, model):

1. **RED** - Write a unit test for THAT component
2. **GREEN** - Write just enough to pass the unit test
3. **Repeat** - If that component needs further internals, nest another red/green cycle
4. Once all inner components pass, the acceptance test should go green

This is the "outside-in" part: the acceptance test drives what components are
needed. Each component gets its own red/green cycle before wiring up.

## 3. REFACTOR - Clean up while green

- All tests MUST stay green throughout refactoring
- Apply code quality principles (DRY rule-of-three, SRP, dead code removal)
- Run the project's linter and type checker after refactoring
- Before moving on, consider suggesting the user run `/review --fresh` (a helper that has not seen this session reviews the diff)

## 4. REPEAT

- If the feature needs more behavior, go back to step 1 with a new test
- Never accumulate untested code

## Rules

- NEVER write more code than the failing test requires
- NEVER mock internal modules - if a unit is hard to test, treat it as a design smell and refactor
- After each chunk: run tests, lint, check LSP diagnostics
- A cycle should be short enough that reverting is painless
